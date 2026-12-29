#!/usr/bin/env python3
"""
MyAI Extended Agent (Desktop: Windows / Linux / macOS)
------------------------------------------------------
Lightweight device agent for Machine B (does NOT require `agy` CLI installed).
Connects to MyAI Server (/agent/ws) as `agentType: "extended"` and exposes:
  - Workspace & File Manager RPCs (list/read/write/create/mkdir/rename/delete/search/chunk upload & download)
  - Browser Tool (open URL in system browser, HTTP fetch + HTML text extraction, headless Chrome/Edge screenshot)
  - Camera Tool (list & capture via ffmpeg/dshow/v4l2 or OpenCV if present)
  - USB OTG / Serial Tool (list COM/ttyUSB/ttyACM ports & send/receive bytes via pyserial)
  - Shell Command Execution in Workspace
  - Built-in local dashboard on http://127.0.0.1:43125
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import getpass
import hmac
import json
import os
import platform
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from collections import deque
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    import websockets  # type: ignore
except ImportError:
    print("Thiếu thư viện websockets. Cài đặt: pip install -r requirements.txt", file=sys.stderr)
    raise

try:
    import serial  # type: ignore
    import serial.tools.list_ports as serial_list_ports  # type: ignore
except Exception:
    serial = None
    serial_list_ports = None

try:
    import build_info  # type: ignore
    EXTENDED_VERSION = getattr(build_info, "BUILD_VERSION", "1.6.0")
    BUILD_COMMIT = getattr(build_info, "BUILD_COMMIT", "dev")
except Exception:
    EXTENDED_VERSION = "1.6.0"
    BUILD_COMMIT = "dev"

IS_WINDOWS = sys.platform.startswith("win")
IS_MAC = sys.platform == "darwin"

APP_DIR = Path.home() / ".myai-extended-agent"
CONFIG_FILE = APP_DIR / "config.json"
TMP_UPLOADS = APP_DIR / "tmp_uploads"


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def detect_git_commit() -> str:
    if BUILD_COMMIT and BUILD_COMMIT != "dev":
        return BUILD_COMMIT
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=str(Path(__file__).resolve().parent),
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=3,
        ).strip()
        if out:
            return out
    except Exception:
        pass
    return BUILD_COMMIT or "dev"


EFFECTIVE_COMMIT = detect_git_commit()


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._skip = False
        self.parts: List[str] = []

    def handle_starttag(self, tag: str, attrs: Any) -> None:
        if tag.lower() in ("script", "style", "noscript"):
            self._skip = True

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() in ("script", "style", "noscript"):
            self._skip = False

    def handle_data(self, data: str) -> None:
        if not self._skip:
            s = data.strip()
            if s:
                self.parts.append(s)


def default_config() -> Dict[str, Any]:
    return {
        "server_url": "wss://myai.hotrogiaiphapso.info/agent/ws",
        "portal_url": "https://myai.hotrogiaiphapso.info",
        "agent_key": "",
        "agent_name": f"{socket.gethostname()} (Extended)",
        "parent_agent_id": "",
        "workspace_dir": str(Path.home()),
        "ui_port": 43125,
    }


def load_config() -> Dict[str, Any]:
    APP_DIR.mkdir(parents=True, exist_ok=True)
    cfg = default_config()
    if CONFIG_FILE.exists():
        try:
            cfg.update(json.loads(CONFIG_FILE.read_text(encoding="utf-8")))
        except Exception:
            pass
    return cfg


def save_config(cfg: Dict[str, Any]) -> None:
    APP_DIR.mkdir(parents=True, exist_ok=True)
    tmp = CONFIG_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(CONFIG_FILE)
    if not IS_WINDOWS:
        try:
            os.chmod(CONFIG_FILE, 0o600)
        except Exception:
            pass


def mask_key(k: str) -> str:
    s = str(k or "").strip()
    if len(s) <= 12:
        return s[:4] + "..." if s else ""
    return f"{s[:9]}...{s[-4:]}"


def pair_with_portal(portal_url: str, username: str, password: str, name: str, parent_agent_id: str = "") -> Dict[str, Any]:
    base = str(portal_url or "https://myai.hotrogiaiphapso.info").rstrip("/")
    req = urllib.request.Request(
        f"{base}/api/agent-keys/pair",
        data=json.dumps({
            "username": username.strip(),
            "password": password,
            "name": name.strip() or f"{socket.gethostname()} (Extended)",
            "agentType": "extended",
            "parentAgentId": parent_agent_id.strip(),
        }).encode("utf-8"),
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            msg = json.loads(raw).get("error") or raw
        except Exception:
            msg = raw
        raise RuntimeError(msg or f"HTTP {e.code}") from e


class EventBuf:
    def __init__(self, maxlen: int = 200) -> None:
        self._buf: deque = deque(maxlen=maxlen)
        self._lock = threading.Lock()

    def log(self, level: str, action: str, message: str) -> Dict[str, Any]:
        entry = {"ts": iso_now(), "level": level, "action": action, "message": message}
        with self._lock:
            self._buf.appendleft(entry)
        print(f"[{entry['ts']}] [{level.upper()}] {action}: {message}", flush=True)
        return entry

    def recent(self, limit: int = 100) -> List[Dict[str, Any]]:
        with self._lock:
            return list(self._buf)[:limit]


class ExtendedRuntime:
    def __init__(self, cfg: Dict[str, Any], events: EventBuf) -> None:
        self.config = cfg
        self.events = events
        self._upload_lock = threading.Lock()
        self._last_browser_page: Dict[str, Any] = {}

    def workspace_root(self) -> Path:
        raw = self.config.get("workspace_dir") or str(Path.home())
        p = Path(raw).expanduser().resolve()
        if not p.exists():
            p.mkdir(parents=True, exist_ok=True)
        return p

    def resolve_safe_path(self, raw_path: str = "", allow_root: bool = True) -> Path:
        root = self.workspace_root()
        clean = str(raw_path or "").strip()
        if not clean:
            target = root
        else:
            p = Path(clean).expanduser()
            target = (p if p.is_absolute() else (root / p)).resolve()
        try:
            target.relative_to(root)
        except ValueError:
            raise PermissionError(f"Truy cập bị từ chối: Đường dẫn nằm ngoài phạm vi Workspace cho phép ({root}).")
        if target == root and not allow_root:
            raise PermissionError(f"Không được phép thao tác trực tiếp lên thư mục gốc Workspace ({root}).")
        return target

    def capabilities(self) -> List[str]:
        return ["files", "browser", "camera", "usb_otg", "shell"]

    def get_system_info(self) -> Dict[str, Any]:
        root = self.workspace_root()
        workspaces = [{"name": f"{root.name or str(root)} (Workspace)", "path": str(root)}]
        try:
            for d in sorted(root.iterdir(), key=lambda x: x.name.lower()):
                if d.is_dir() and not d.name.startswith("."):
                    workspaces.append({"name": d.name, "path": str(d)})
                    if len(workspaces) >= 35:
                        break
        except Exception:
            pass

        disk = None
        try:
            u = shutil.disk_usage(str(root))
            gb = 1024 ** 3
            disk = {
                "size": f"{u.total / gb:.1f}G",
                "used": f"{u.used / gb:.1f}G",
                "avail": f"{u.free / gb:.1f}G",
                "usePercent": f"{round((u.used / u.total) * 100)}%",
                "mount": str(root.anchor or "/"),
            }
        except Exception:
            pass

        return {
            "hostname": socket.gethostname(),
            "platform": f"{platform.system()} {platform.release()} ({platform.machine()})",
            "user": getpass.getuser(),
            "agentType": "extended",
            "agentVersion": EXTENDED_VERSION,
            "buildCommit": EFFECTIVE_COMMIT,
            "capabilities": self.capabilities(),
            "cpuCount": os.cpu_count() or 1,
            "defaultCwd": str(root),
            "workspaces": workspaces,
            "disk": disk,
            "memory": {},
            "pm2": [],
        }

    # --- Files & Workspace (strictly jailed to workspace_root and its subdirectories) ---
    def list_files(self, dir_path: str = "") -> Dict[str, Any]:
        root = self.workspace_root()
        target = self.resolve_safe_path(dir_path, allow_root=True)
        if not target.exists() or not target.is_dir():
            raise ValueError(f"Thư mục không tồn tại: {target}")
        entries = []
        for entry in target.iterdir():
            try:
                st = entry.stat()
                is_dir = entry.is_dir()
                entries.append({
                    "name": entry.name,
                    "path": str(entry),
                    "isDir": is_dir,
                    "size": 0 if is_dir else st.st_size,
                    "mtime": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
                })
            except Exception:
                continue
        entries.sort(key=lambda x: (not x["isDir"], x["name"].lower()))
        parent = root if target == root else target.parent
        try:
            parent.relative_to(root)
        except ValueError:
            parent = root
        return {"path": str(target), "parent": str(parent), "entries": entries[:500]}

    def read_file_preview(self, file_path: str) -> Dict[str, Any]:
        target = self.resolve_safe_path(file_path, allow_root=False)
        if not target.exists() or not target.is_file():
            raise ValueError("File không tồn tại.")
        size = target.stat().st_size
        max_bytes = 256 * 1024
        with target.open("rb") as f:
            raw = f.read(max_bytes)
        return {"path": str(target), "size": size, "truncated": size > max_bytes, "content": raw.decode("utf-8", errors="replace")}

    def write_file_content(self, file_path: str, content: str) -> Dict[str, Any]:
        target = self.resolve_safe_path(file_path, allow_root=False)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(str(content or ""), encoding="utf-8")
        return {"path": str(target), "size": target.stat().st_size, "savedAt": iso_now()}

    def create_file(self, dir_path: str, name: str, content: str = "") -> Dict[str, Any]:
        base = self.resolve_safe_path(dir_path, allow_root=True)
        clean = str(name or "").strip()
        if not clean or clean in (".", "..") or "/" in clean or "\\" in clean:
            raise ValueError("Tên file không hợp lệ.")
        out = self.resolve_safe_path(str(base / clean), allow_root=False)
        out.write_text(str(content or ""), encoding="utf-8")
        return {"path": str(out), "size": out.stat().st_size}

    def mkdir_path(self, dir_path: str, name: str) -> Dict[str, Any]:
        base = self.resolve_safe_path(dir_path, allow_root=True)
        clean = str(name or "").strip()
        if not clean or clean in (".", "..") or "/" in clean or "\\" in clean:
            raise ValueError("Tên thư mục không hợp lệ.")
        out = self.resolve_safe_path(str(base / clean), allow_root=False)
        out.mkdir(parents=True, exist_ok=True)
        return {"path": str(out)}

    def rename_path(self, old_path: str, new_path: str) -> Dict[str, Any]:
        src = self.resolve_safe_path(old_path, allow_root=False)
        dst = self.resolve_safe_path(new_path, allow_root=False)
        if not src.exists():
            raise ValueError("Đường dẫn nguồn không tồn tại.")
        src.rename(dst)
        return {"oldPath": str(src), "newPath": str(dst)}

    def delete_path(self, target_path: str) -> Dict[str, Any]:
        t = self.resolve_safe_path(target_path, allow_root=False)
        if not t.exists():
            raise ValueError("Đường dẫn không tồn tại.")
        if t.is_dir():
            shutil.rmtree(t)
        else:
            t.unlink()
        return {"deleted": True, "path": str(t)}

    def search_files(self, dir_path: str, query: str) -> Dict[str, Any]:
        root = self.workspace_root()
        base = self.resolve_safe_path(dir_path, allow_root=True)
        q = str(query or "").strip().lower()
        if not q:
            return {"root": str(base), "query": "", "results": [], "truncated": False}
        results = []
        skip = {"node_modules", ".git", "__pycache__", ".venv"}
        queue = deque([(base, 0)])
        scanned = 0
        while queue and len(results) < 150 and scanned < 800:
            cur, depth = queue.popleft()
            scanned += 1
            try:
                it = list(cur.iterdir())
            except Exception:
                continue
            for entry in it:
                try:
                    entry.resolve().relative_to(root)
                except Exception:
                    continue
                if q in entry.name.lower():
                    try:
                        st = entry.stat()
                        results.append({
                            "name": entry.name,
                            "path": str(entry),
                            "relPath": str(entry.relative_to(base)),
                            "isDir": entry.is_dir(),
                            "size": 0 if entry.is_dir() else st.st_size,
                            "mtime": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
                        })
                    except Exception:
                        pass
                if entry.is_dir() and depth < 6 and entry.name not in skip:
                    queue.append((entry, depth + 1))
        return {"root": str(base), "query": q, "results": results, "truncated": len(results) >= 150 or scanned >= 800}

    def upload_file(self, target_dir: str, filename: str, data_base64: str) -> Dict[str, Any]:
        raw_b64 = re.sub(r"^data:[^;]+;base64,", "", str(data_base64 or ""))
        buf = base64.b64decode(raw_b64) if raw_b64 else b""
        safe = re.sub(r"[^\w.\-() ]+", "_", Path(str(filename or "upload.bin")).name).strip()[:120] or "upload.bin"
        dest = self.resolve_safe_path(target_dir, allow_root=True)
        dest.mkdir(parents=True, exist_ok=True)
        out = self.resolve_safe_path(str(dest / safe), allow_root=False)
        out.write_bytes(buf)
        return {"path": str(out), "filename": safe, "size": len(buf), "savedAt": iso_now()}

    def upload_file_chunk(self, params: Dict[str, Any]) -> Dict[str, Any]:
        uid = str(params.get("uploadId") or "")
        idx = int(params.get("chunkIndex") or 0)
        total = int(params.get("totalChunks") or 1)
        raw_b64 = re.sub(r"^data:[^;]+;base64,", "", str(params.get("dataBase64") or ""))
        buf = base64.b64decode(raw_b64) if raw_b64 else b""
        TMP_UPLOADS.mkdir(parents=True, exist_ok=True)
        part = TMP_UPLOADS / f"{re.sub(r'[^a-zA-Z0-9_-]', '', uid)}.part"
        with self._upload_lock:
            with part.open("wb" if idx == 0 else "ab") as f:
                f.write(buf)
            sz = part.stat().st_size
            if idx < total - 1:
                return {"done": False, "uploadId": uid, "chunkIndex": idx, "receivedBytes": sz}
            safe = re.sub(r"[^\w.\-() ]+", "_", Path(str(params.get("filename") or "upload.bin")).name).strip()[:120] or "upload.bin"
            dest = self.resolve_safe_path(str(params.get("targetDir") or ""), allow_root=True)
            dest.mkdir(parents=True, exist_ok=True)
            out = self.resolve_safe_path(str(dest / safe), allow_root=False)
            shutil.move(str(part), str(out))
        return {"done": True, "path": str(out), "filename": safe, "size": sz}

    def read_file_chunk(self, file_path: str, offset: int = 0, length: int = 1048576) -> Dict[str, Any]:
        target = self.resolve_safe_path(file_path, allow_root=False)
        if not target.exists() or not target.is_file():
            raise ValueError("File không tồn tại.")
        total = target.stat().st_size
        off = max(0, int(offset or 0))
        ln = min(max(1, int(length or 1048576)), 2 * 1024 * 1024)
        with target.open("rb") as f:
            f.seek(off)
            chunk = f.read(ln)
        return {
            "filename": target.name,
            "totalSize": total,
            "offset": off,
            "bytesRead": len(chunk),
            "eof": off + len(chunk) >= total,
            "dataBase64": base64.b64encode(chunk).decode("ascii"),
        }

    # --- Browser Tool (Chrome / Edge + Headless Chromium + HTTP Fetch) ---
    def _find_chrome_candidates(self) -> List[Dict[str, str]]:
        candidates = (
            [
                ("Google Chrome", r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
                ("Google Chrome (x86)", r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
                ("Google Chrome", "chrome"),
                ("Microsoft Edge", r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
                ("Microsoft Edge", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
                ("Microsoft Edge", "msedge"),
            ]
            if IS_WINDOWS
            else [
                ("Google Chrome", "google-chrome"),
                ("Google Chrome", "google-chrome-stable"),
                ("Chromium", "chromium"),
                ("Chromium", "chromium-browser"),
                ("Microsoft Edge", "microsoft-edge"),
                ("Brave", "brave-browser"),
            ]
        )
        found: List[Dict[str, str]] = []
        seen_paths = set()
        for name, c in candidates:
            resolved = shutil.which(c) or (c if Path(c).exists() else None)
            if resolved and resolved not in seen_paths:
                seen_paths.add(resolved)
                found.append({"name": name, "path": resolved})
        return found

    def browser_list(self) -> Dict[str, Any]:
        found = self._find_chrome_candidates()
        return {
            "browsers": found,
            "chromeInstalled": len(found) > 0,
            "chromePath": found[0]["path"] if found else "",
            "note": "Hỗ trợ mở bằng Chrome/Edge (engine='chrome'), duyệt & render DOM headless (--dump-dom) và chụp ảnh màn hình.",
        }

    def browser_open(self, params: Any) -> Dict[str, Any]:
        if isinstance(params, str):
            url = params.strip()
            engine = "auto"
        else:
            url = str(params.get("url") or "").strip()
            engine = str(params.get("engine") or "auto").lower()
        if not url.startswith(("http://", "https://")):
            raise ValueError("URL phải bắt đầu bằng http:// hoặc https://")
        if engine == "chrome":
            found = self._find_chrome_candidates()
            if found:
                subprocess.Popen([found[0]["path"], url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                self.events.log("info", "browser_open", f"Mở bằng {found[0]['name']}: {url}")
                return {"opened": True, "mode": "chrome", "browser": found[0]["name"], "url": url}
        opened = webbrowser.open(url)
        self.events.log("info", "browser_open", f"Mở trình duyệt: {url}")
        return {"opened": bool(opened), "mode": "system_browser", "url": url}

    def browser_navigate(self, params: Dict[str, Any]) -> Dict[str, Any]:
        url = str(params.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            raise ValueError("URL phải bắt đầu bằng http:// hoặc https://")
        engine = str(params.get("engine") or "auto").lower()
        if engine == "chrome":
            return self.browser_open({"url": url, "engine": "chrome"})
        max_chars = max(1000, min(60000, int(params.get("maxChars") or 20000)))
        found = self._find_chrome_candidates()
        if found:
            try:
                proc = subprocess.run(
                    [found[0]["path"], "--headless=new", "--disable-gpu", "--dump-dom", url],
                    capture_output=True,
                    text=True,
                    timeout=25,
                )
                if proc.returncode == 0 and proc.stdout:
                    html = proc.stdout
                    title_m = re.search(r"<title[^>]*>(.*?)</title>", html, re.IGNORECASE | re.DOTALL)
                    title = re.sub(r"\s+", " ", title_m.group(1)).strip() if title_m else ""
                    parser = _TextExtractor()
                    parser.feed(html)
                    text = "\n".join(parser.parts)[:max_chars]
                    page = {
                        "navigated": True,
                        "engine": f"headless:{found[0]['name']}",
                        "url": url,
                        "title": title,
                        "text": text,
                        "textLength": len(text),
                    }
                    self._last_browser_page = page
                    return page
            except Exception:
                pass
        fetched = self.browser_fetch({"url": url, "method": "GET"})
        page = {
            "navigated": True,
            "engine": "http_fetch",
            "url": fetched.get("url", url),
            "title": "",
            "text": str(fetched.get("text") or "")[:max_chars],
            "status": fetched.get("status", 200),
        }
        self._last_browser_page = page
        return page

    def browser_get_content(self, params: Dict[str, Any]) -> Dict[str, Any]:
        if params.get("url"):
            return self.browser_navigate(params)
        if self._last_browser_page:
            return self._last_browser_page
        return {"url": "", "title": "", "text": "", "note": "Chưa mở trang nào. Hãy gọi action='navigate' kèm url trước."}

    def browser_action(self, params: Dict[str, Any]) -> Dict[str, Any]:
        op = str(params.get("op") or params.get("action") or "").lower()
        raise RuntimeError(f"Thao tác DOM tương tác '{op}' hiện hỗ trợ đầy đủ trên Android Extended Agent (Chromium WebView). Trên Desktop hãy dùng navigate, fetch, open hoặc screenshot.")

    def browser_fetch(self, params: Dict[str, Any]) -> Dict[str, Any]:
        url = str(params.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            raise ValueError("URL phải bắt đầu bằng http:// hoặc https://")
        method = str(params.get("method") or "GET").upper()
        headers = {"User-Agent": f"MyAI-Extended/{EXTENDED_VERSION}"}
        if isinstance(params.get("headers"), dict):
            for k, v in params["headers"].items():
                headers[str(k)] = str(v)
        body_raw = params.get("body")
        data = body_raw.encode("utf-8") if isinstance(body_raw, str) else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read(2 * 1024 * 1024)
            text = raw.decode("utf-8", errors="replace")
            ctype = resp.headers.get("Content-Type", "")
            extracted = text
            if "html" in ctype.lower():
                parser = _TextExtractor()
                try:
                    parser.feed(text)
                    extracted = "\n".join(parser.parts)[:30000]
                except Exception:
                    extracted = text[:30000]
            return {
                "url": resp.geturl(),
                "status": resp.status,
                "contentType": ctype,
                "text": extracted[:30000],
                "htmlPreview": text[:12000],
            }

    def browser_screenshot(self, params: Dict[str, Any]) -> Dict[str, Any]:
        url = str(params.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            raise ValueError("Cần URL hợp lệ để chụp màn hình trình duyệt.")
        out_dir = self.resolve_safe_path(str(params.get("dir") or ""), allow_root=True) / ".myai-captures"
        out_dir.mkdir(parents=True, exist_ok=True)
        out_file = out_dir / f"browser-{int(time.time() * 1000)}.png"
        found = self._find_chrome_candidates()
        browser_bin = found[0]["path"] if found else None
        if not browser_bin:
            raise RuntimeError("Không tìm thấy Chrome/Edge trên máy B để chụp screenshot headless.")
        subprocess.run(
            [browser_bin, "--headless=new", "--disable-gpu", f"--screenshot={out_file}", "--window-size=1280,800", url],
            timeout=30,
            check=True,
            capture_output=True,
        )
        raw = out_file.read_bytes()
        return {
            "path": str(out_file),
            "size": len(raw),
            "mimeType": "image/png",
            "previewBase64": base64.b64encode(raw).decode("ascii") if len(raw) <= 2 * 1024 * 1024 else "",
        }

    # --- Camera Tool (with configurable resolution & JPEG quality) ---
    def _resolve_camera_target_wh(self, params: Dict[str, Any]) -> tuple[int, int, int, str]:
        quality = str(params.get("quality") or "medium").strip().lower()
        req_w = int(params.get("width") or 0)
        req_h = int(params.get("height") or 0)
        preset_map = {
            "low": (640, 480, 75),
            "medium": (1280, 720, 88),
            "high": (1920, 1080, 93),
            "max": (3840, 2160, 98),
        }
        if req_w > 0 and req_h > 0:
            w, h, def_q = req_w, req_h, 90
            label = f"{req_w}x{req_h}"
        else:
            m = re.match(r"^(\d{2,5})\s*[xX*]\s*(\d{2,5})$", quality)
            if m:
                w, h, def_q = int(m.group(1)), int(m.group(2)), 90
                label = f"{w}x{h}"
            else:
                w, h, def_q = preset_map.get(quality, preset_map["medium"])
                label = quality if quality in preset_map else "medium"
        jpeg_q = int(params.get("jpegQuality") or def_q)
        jpeg_q = max(10, min(100, jpeg_q))
        return w, h, jpeg_q, label

    def camera_list(self) -> Dict[str, Any]:
        cams = []
        if not IS_WINDOWS and Path("/dev").exists():
            for p in sorted(Path("/dev").glob("video*")):
                cams.append({"id": str(p), "name": p.name, "facing": "default"})
        return {
            "cameras": cams,
            "qualityPresets": ["low", "medium", "high", "max"],
            "presets": {"low": "640x480", "medium": "1280x720", "high": "1920x1080", "max": "sensor max (up to 3840x2160)"},
            "note": "Hỗ trợ chọn quality = low|medium|high|max hoặc WxH + jpegQuality (10-100) qua OpenCV/ffmpeg.",
        }

    def camera_capture(self, params: Dict[str, Any]) -> Dict[str, Any]:
        out_dir = self.resolve_safe_path(str(params.get("dir") or ""), allow_root=True) / ".myai-captures"
        out_dir.mkdir(parents=True, exist_ok=True)
        req_w, req_h, jpeg_q, q_label = self._resolve_camera_target_wh(params)
        q_tag = re.sub(r"[^a-zA-Z0-9x]", "", q_label)[:16] or "med"
        out_file = out_dir / f"cam-{q_tag}-{int(time.time() * 1000)}.jpg"
        actual_w, actual_h = req_w, req_h
        try:
            import cv2  # type: ignore
            cam_idx = int(params.get("cameraId") or 0) if str(params.get("cameraId") or "").isdigit() else 0
            cap = cv2.VideoCapture(cam_idx)
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, req_w)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, req_h)
            ok, frame = cap.read()
            cap.release()
            if not ok or frame is None:
                raise RuntimeError("Không đọc được khung hình từ webcam.")
            actual_h, actual_w = frame.shape[:2]
            cv2.imwrite(str(out_file), frame, [int(cv2.IMWRITE_JPEG_QUALITY), jpeg_q])
        except ImportError:
            ff = shutil.which("ffmpeg")
            if not ff:
                raise RuntimeError("Cần cài OpenCV (cv2) hoặc ffmpeg trên PC B để chụp webcam (trên Android hỗ trợ Camera2 gốc).")
            if IS_WINDOWS:
                raise RuntimeError("Trên Windows hãy cài opencv-python để chụp webcam, hoặc dùng Android Extended Agent.")
            qv = str(max(2, min(31, round((100 - jpeg_q) * 29 / 90) + 2)))
            subprocess.run(
                [ff, "-y", "-f", "video4linux2", "-video_size", f"{req_w}x{req_h}", "-i", "/dev/video0", "-frames:v", "1", "-q:v", qv, str(out_file)],
                timeout=15,
                check=True,
                capture_output=True,
            )
        raw = out_file.read_bytes()
        return {
            "path": str(out_file),
            "filename": out_file.name,
            "size": len(raw),
            "width": actual_w,
            "height": actual_h,
            "qualityRequested": q_label,
            "jpegQuality": jpeg_q,
            "mimeType": "image/jpeg",
            "previewBase64": base64.b64encode(raw).decode("ascii") if len(raw) <= 2 * 1024 * 1024 else "",
        }

    # --- USB OTG / Serial Tool ---
    def usb_otg_list(self) -> Dict[str, Any]:
        devices = []
        if serial_list_ports is not None:
            for p in serial_list_ports.comports():
                devices.append({
                    "deviceName": p.device,
                    "port": p.device,
                    "description": p.description,
                    "hwid": p.hwid,
                    "vendorId": p.vid,
                    "productId": p.pid,
                    "manufacturer": p.manufacturer or "",
                    "productName": p.product or "",
                    "hasPermission": True,
                })
        return {"devices": devices, "count": len(devices)}

    def usb_otg_send(self, params: Dict[str, Any]) -> Dict[str, Any]:
        if serial is None:
            raise RuntimeError("Thiếu pyserial trên PC B để giao tiếp cổng Serial/USB.")
        port = str(params.get("deviceName") or params.get("port") or "").strip()
        if not port:
            raise ValueError("Thiếu tên cổng thiết bị (VD: COM3 hoặc /dev/ttyUSB0).")
        baud = int(params.get("baudRate") or 115200)
        timeout_s = max(0.2, min(10.0, float(params.get("readTimeoutMs") or 1500) / 1000.0))
        if params.get("dataHex"):
            payload = bytes.fromhex(str(params["dataHex"]).replace(" ", ""))
        else:
            payload = str(params.get("dataText") or "").encode("utf-8")
        with serial.Serial(port, baudrate=baud, timeout=timeout_s) as ser:
            written = ser.write(payload)
            ser.flush()
            resp = ser.read(4096)
        return {
            "deviceName": port,
            "bytesWritten": written,
            "responseHex": resp.hex(),
            "responseText": resp.decode("utf-8", errors="replace"),
        }

    # --- Shell ---
    def exec_shell(self, command: Any, cwd: str = "") -> Dict[str, Any]:
        if isinstance(command, dict):
            params = command
            cmd = str(params.get("command") or "").strip()
            cwd_val = str(params.get("cwd") or "")
            stdin_val = params.get("stdin") if params.get("stdin") is not None else None
            timeout_sec = max(5, min(120, int(params.get("timeoutSec") or 45)))
            shell_pref = str(params.get("shell") or "auto").strip().lower()
            extra_env = params.get("env") if isinstance(params.get("env"), dict) else {}
        else:
            cmd = str(command or "").strip()
            cwd_val = str(cwd or "")
            stdin_val = None
            timeout_sec = 45
            shell_pref = "auto"
            extra_env = {}

        if not cmd:
            raise ValueError("Lệnh không được để trống.")
        root = self.workspace_root()
        run_cwd = self.resolve_safe_path(cwd_val, allow_root=True)
        if not run_cwd.is_dir():
            run_cwd = root
        t0 = time.time()
        if IS_WINDOWS:
            if shell_pref == "cmd":
                shell_args = ["cmd", "/c", cmd]
                shell_name = "cmd"
            else:
                shell_args = ["powershell", "-NoProfile", "-Command", cmd]
                shell_name = "powershell"
        else:
            if shell_pref == "sh":
                shell_args = ["/bin/sh", "-c", cmd]
                shell_name = "/bin/sh"
            else:
                shell_args = ["/bin/bash", "-lc", cmd]
                shell_name = "/bin/bash"

        env = os.environ.copy()
        env["WORKSPACE"] = str(root)
        for k, v in extra_env.items():
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$", str(k)):
                env[str(k)] = str(v)

        timed_out = False
        try:
            proc = subprocess.run(
                shell_args,
                cwd=str(run_cwd),
                input=str(stdin_val) if stdin_val is not None else None,
                env=env,
                capture_output=True,
                text=True,
                timeout=timeout_sec,
            )
            exit_code = proc.returncode
            stdout = proc.stdout[-64000:]
            stderr = proc.stderr[-32000:]
        except subprocess.TimeoutExpired as te:
            timed_out = True
            exit_code = 124
            stdout = (te.stdout or "")[-64000:] if isinstance(te.stdout, str) else ""
            stderr = ((te.stderr or "") if isinstance(te.stderr, str) else "") + f"\n[Timed out after {timeout_sec}s]"

        return {
            "command": cmd,
            "cwd": str(run_cwd),
            "shell": shell_name,
            "exitCode": exit_code,
            "timedOut": timed_out,
            "stdout": stdout,
            "stderr": stderr,
            "durationMs": int((time.time() - t0) * 1000),
        }

    def dispatch_rpc(self, method: str, params: Dict[str, Any]) -> Any:
        if method == "get_system_info":
            return self.get_system_info()
        if method == "list_files":
            return self.list_files(str(params.get("path") or ""))
        if method == "read_file_preview":
            return self.read_file_preview(str(params.get("path") or ""))
        if method == "write_file_content":
            return self.write_file_content(str(params.get("path") or ""), str(params.get("content") or ""))
        if method == "create_file":
            return self.create_file(str(params.get("dir") or ""), str(params.get("name") or ""), str(params.get("content") or ""))
        if method == "mkdir_path":
            return self.mkdir_path(str(params.get("dir") or ""), str(params.get("name") or ""))
        if method == "rename_path":
            return self.rename_path(str(params.get("oldPath") or ""), str(params.get("newPath") or ""))
        if method == "delete_path":
            return self.delete_path(str(params.get("path") or ""))
        if method == "search_files":
            return self.search_files(str(params.get("dir") or ""), str(params.get("q") or ""))
        if method == "upload_file":
            return self.upload_file(str(params.get("targetDir") or ""), str(params.get("filename") or ""), str(params.get("dataBase64") or ""))
        if method == "upload_file_chunk":
            return self.upload_file_chunk(params)
        if method == "read_file_chunk":
            return self.read_file_chunk(str(params.get("path") or ""), int(params.get("offset") or 0), int(params.get("length") or 1048576))
        if method == "browser_list":
            return self.browser_list()
        if method == "browser_open":
            return self.browser_open(params)
        if method == "browser_navigate":
            return self.browser_navigate(params)
        if method == "browser_get_content":
            return self.browser_get_content(params)
        if method == "browser_action":
            return self.browser_action(params)
        if method == "browser_fetch":
            return self.browser_fetch(params)
        if method == "browser_screenshot":
            return self.browser_screenshot(params)
        if method == "camera_list":
            return self.camera_list()
        if method == "camera_capture":
            return self.camera_capture(params)
        if method == "usb_otg_list":
            return self.usb_otg_list()
        if method == "usb_otg_request_permission":
            return {"granted": True, "note": "Desktop OS không cần popup cấp quyền USB."}
        if method == "usb_otg_send":
            return self.usb_otg_send(params)
        if method == "exec_shell":
            return self.exec_shell(params)
        if method == "get_event_logs":
            return {"events": self.events.recent(int(params.get("limit") or 100))}
        raise ValueError(f"Unsupported Extended RPC method: {method}")


class ExtendedWsClient:
    def __init__(self, runtime: ExtendedRuntime, events: EventBuf) -> None:
        self.runtime = runtime
        self.events = events
        self.status = "offline"
        self.status_detail = "Đang khởi tạo..."
        self.agent_id = ""
        self._stop = threading.Event()
        self._reconnect = threading.Event()

    def request_reconnect(self) -> None:
        self._reconnect.set()

    def start(self) -> None:
        threading.Thread(target=lambda: asyncio.run(self._loop()), daemon=True).start()

    async def _loop(self) -> None:
        backoff = 1.5
        while not self._stop.is_set():
            cfg = self.runtime.config
            key = str(cfg.get("agent_key") or "").strip()
            url = str(cfg.get("server_url") or "").strip()
            if not key or not url:
                self.status = "unpaired"
                self.status_detail = "Chưa ghép nối Agent Key — mở http://127.0.0.1:43125 để ghép nối"
                await asyncio.sleep(1.5)
                continue
            self._reconnect.clear()
            self.status = "connecting"
            self.status_detail = f"Đang kết nối tới {url}..."
            try:
                async with websockets.connect(url, max_size=24 * 1024 * 1024, ping_interval=20, ping_timeout=20) as ws:
                    await ws.send(json.dumps({
                        "type": "hello",
                        "agentKey": key,
                        "agentType": "extended",
                        "parentAgentId": str(cfg.get("parent_agent_id") or "").strip(),
                        "capabilities": self.runtime.capabilities(),
                        "name": cfg.get("agent_name") or f"{socket.gethostname()} (Extended)",
                        "hostname": socket.gethostname(),
                        "platform": "windows" if IS_WINDOWS else ("macos" if IS_MAC else "linux"),
                        "arch": platform.machine(),
                        "osRelease": platform.release(),
                        "user": getpass.getuser(),
                        "defaultCwd": str(self.runtime.workspace_root()),
                        "agentVersion": EXTENDED_VERSION,
                        "buildCommit": EFFECTIVE_COMMIT,
                    }))
                    backoff = 1.5

                    async def hb() -> None:
                        while not self._reconnect.is_set():
                            await asyncio.sleep(20)
                            await ws.send(json.dumps({"type": "heartbeat"}))

                    hb_task = asyncio.create_task(hb())
                    try:
                        async for raw in ws:
                            if self._reconnect.is_set():
                                break
                            msg = json.loads(raw)
                            mtype = msg.get("type")
                            if mtype in ("welcome", "hello_ack"):
                                self.agent_id = msg.get("agentId", "")
                                self.status = "online"
                                self.status_detail = f"Online ({self.agent_id})"
                                self.events.log("info", "connected", f"Kết nối Extended Agent thành công (v{EXTENDED_VERSION}-{EFFECTIVE_COMMIT})")
                            elif mtype == "auth_error":
                                self.status = "offline"
                                self.status_detail = msg.get("error", "Auth error")
                                self.events.log("error", "auth_error", self.status_detail)
                                break
                            elif mtype == "rpc_req":
                                req_id = msg.get("reqId")
                                method = str(msg.get("method") or "")
                                params = msg.get("params") or {}
                                asyncio.create_task(self._handle_rpc(ws, req_id, method, params))
                    finally:
                        hb_task.cancel()
            except Exception as e:
                self.status = "offline"
                self.status_detail = f"Mất kết nối ({e}) — thử lại sau {backoff:.0f}s"
                self.events.log("warn", "disconnected", self.status_detail)
            await asyncio.sleep(backoff)
            backoff = min(backoff * 1.6, 20.0)

    async def _handle_rpc(self, ws: Any, req_id: str, method: str, params: Dict[str, Any]) -> None:
        try:
            data = await asyncio.to_thread(self.runtime.dispatch_rpc, method, params)
            await ws.send(json.dumps({"type": "rpc_res", "reqId": req_id, "ok": True, "data": data}))
        except PermissionError as e:
            await ws.send(json.dumps({"type": "rpc_res", "reqId": req_id, "ok": False, "error": str(e), "statusCode": 403}))
        except Exception as e:
            await ws.send(json.dumps({"type": "rpc_res", "reqId": req_id, "ok": False, "error": str(e), "statusCode": 400}))


UI_HTML = """<!DOCTYPE html>
<html lang="vi"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>MyAI Extended Agent (Device B)</title>
<style>
body{margin:0;font-family:-apple-system,Segoe UI,Inter,sans-serif;background:#f4f7fb;color:#0f172a;padding:18px}
.wrap{max-width:860px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:16px 18px}
.top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
.field{display:flex;flex-direction:column;gap:4px;margin-bottom:10px;font-size:12.5px;font-weight:600}
input{padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13.5px}
.btn{border:none;border-radius:8px;padding:8px 13px;font-weight:600;cursor:pointer;background:#2563eb;color:#fff}
.pill{padding:4px 10px;border-radius:99px;font-size:12px;font-weight:700;background:#e2e8f0}
.st-online{background:#dcfce7;color:#15803d}.st-offline,.st-unpaired{background:#fee2e2;color:#b91c1c}
pre{background:#0f172a;color:#e2e8f0;padding:10px;border-radius:10px;max-height:260px;overflow:auto;font-size:12px}
</style></head><body><div class="wrap">
<div class="card top">
  <div><h2 style="margin:0;">🔗 MyAI Extended Agent (Device B)</h2><div id="sub" style="color:#64748b;font-size:12.5px;"></div></div>
  <span id="pill" class="pill">Đang kiểm tra...</span>
</div>
<div class="grid">
  <div class="card"><h3 style="margin-top:0;">🔐 Ghép nối &amp; gắn vào 1 Agent A</h3>
    <form id="pf">
      <label class="field">Tên đăng nhập (hotrogiaiphapso.info)<input id="pu" required placeholder="Tên đăng nhập"/></label>
      <label class="field">Mật khẩu<input id="pp" type="password" required/></label>
      <label class="field">Agent A ID muốn gắn vào (VD: local hoặc remote:...)<input id="ppid" placeholder="VD: local hoặc remote:..."/></label>
      <label class="field">Tên thiết bị B<input id="pn"/></label>
      <button class="btn" type="submit">Ghép nối &amp; Gắn vào Agent A</button>
      <div id="pm" style="margin-top:8px;font-size:12.5px;"></div>
    </form>
  </div>
  <div class="card"><h3 style="margin-top:0;">⚙ Workspace &amp; Agent Key</h3>
    <form id="cf">
      <label class="field">Server WebSocket URL<input id="cs"/></label>
      <label class="field"><span id="ckl">Agent Key</span><input id="ck" type="password" placeholder="Để trống nếu giữ key cũ"/></label>
      <label class="field">Agent A ID đang gắn vào<input id="cpid" placeholder="local hoặc remote:..."/></label>
      <label class="field">Tên thiết bị B<input id="cn"/></label>
      <label class="field">Thư mục Workspace chia sẻ cho AGY<input id="cw"/></label>
      <button class="btn" type="submit">Lưu &amp; Kết nối lại</button>
      <div id="cm" style="margin-top:8px;font-size:12.5px;"></div>
    </form>
  </div>
</div>
<div class="card"><h3 style="margin-top:0;">📋 Event Logs</h3><pre id="logs">Đang tải...</pre></div>
</div><script>
const T="__TOKEN__"; let loaded=false;
const f=(u,o={})=>fetch(u,{...o,headers:{'X-Local-Token':T,...(o.headers||{})}});
async function ref(){
  const r=await f('/api/status'); if(!r.ok)return; const d=await r.json();
  document.getElementById('sub').textContent=`v${d.version} (${d.commit}) • Gắn vào Agent A: ${d.config.parent_agent_id||'chưa chọn'} • Tools: ${d.capabilities.join(', ')}`;
  const p=document.getElementById('pill'); p.className='pill st-'+d.status; p.textContent='● '+d.statusDetail;
  document.getElementById('ckl').textContent=d.config.has_key?`Agent Key (đã lưu: ${d.config.key_masked})`:'Agent Key (chưa cấu hình)';
  if(!loaded){loaded=true; document.getElementById('cs').value=d.config.server_url||''; document.getElementById('cn').value=d.config.agent_name||''; document.getElementById('pn').value=d.config.agent_name||''; document.getElementById('cw').value=d.config.workspace_dir||''; document.getElementById('cpid').value=d.config.parent_agent_id||''; document.getElementById('ppid').value=d.config.parent_agent_id||'';}
  document.getElementById('logs').textContent=(d.events||[]).map(e=>`[${e.ts}] [${e.level}] ${e.action}: ${e.message}`).join('\\n')||'Chưa có log.';
}
document.getElementById('pf').onsubmit=async e=>{e.preventDefault(); const r=await f('/api/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:pu.value,password:pp.value,name:pn.value,parent_agent_id:ppid.value})}); const d=await r.json(); pm.textContent=r.ok?'Ghép nối & gắn vào Agent A thành công!':(d.error||'Lỗi'); if(r.ok){pp.value='';loaded=false;} setTimeout(ref,500);};
document.getElementById('cf').onsubmit=async e=>{e.preventDefault(); const body={server_url:cs.value,agent_name:cn.value,workspace_dir:cw.value,parent_agent_id:cpid.value}; if(ck.value.trim()) body.agent_key=ck.value.trim(); const r=await f('/api/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); const d=await r.json(); cm.textContent=r.ok?'Đã lưu & kết nối lại!':(d.error||'Lỗi'); if(r.ok) ck.value=''; setTimeout(ref,500);};
ref(); setInterval(ref,2500);
</script></body></html>"""


def start_ui(runtime: ExtendedRuntime, client: ExtendedWsClient, events: EventBuf, port: int) -> ThreadingHTTPServer:
    tok = secrets.token_urlsafe(24)
    html = UI_HTML.replace("__TOKEN__", tok).encode("utf-8")

    class H(BaseHTTPRequestHandler):
        def log_message(self, *args: Any) -> None:
            return

        def _json(self, obj: Any, code: int = 200) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _authed(self) -> bool:
            p = (self.headers.get("X-Local-Token") or "").strip()
            if not p or not hmac.compare_digest(p, tok):
                self._json({"error": "Invalid X-Local-Token"}, 403)
                return False
            return True

        def do_GET(self) -> None:
            if self.path == "/" or self.path.startswith("/?"):
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(html)))
                self.end_headers()
                self.wfile.write(html)
                return
            if not self._authed():
                return
            if self.path.startswith("/api/status"):
                cfg = dict(runtime.config)
                raw_k = str(cfg.pop("agent_key", "") or "")
                cfg["has_key"] = bool(raw_k)
                cfg["key_masked"] = mask_key(raw_k)
                self._json({
                    "version": EXTENDED_VERSION,
                    "commit": EFFECTIVE_COMMIT,
                    "capabilities": runtime.capabilities(),
                    "status": client.status,
                    "statusDetail": client.status_detail,
                    "agentId": client.agent_id,
                    "config": cfg,
                    "events": events.recent(80),
                })
                return
            self.send_response(404)
            self.end_headers()

        def do_POST(self) -> None:
            if not self._authed():
                return
            length = int(self.headers.get("Content-Length", "0") or "0")
            body = json.loads(self.rfile.read(min(length, 256 * 1024)).decode("utf-8") or "{}")
            if self.path == "/api/config":
                for k in ("server_url", "agent_name", "workspace_dir", "parent_agent_id"):
                    if isinstance(body.get(k), str):
                        runtime.config[k] = body[k].strip()
                if isinstance(body.get("agent_key"), str) and body["agent_key"].strip():
                    runtime.config["agent_key"] = body["agent_key"].strip()
                save_config(runtime.config)
                client.request_reconnect()
                self._json({"ok": True})
                return
            if self.path == "/api/pair":
                try:
                    pid = str(body.get("parent_agent_id") or "").strip()
                    res = pair_with_portal(runtime.config.get("portal_url") or "https://myai.hotrogiaiphapso.info", body.get("username", ""), body.get("password", ""), body.get("name", ""), parent_agent_id=pid)
                    runtime.config["agent_key"] = res["plainKey"]
                    if res.get("wsUrl"):
                        runtime.config["server_url"] = res["wsUrl"]
                    if body.get("name"):
                        runtime.config["agent_name"] = body["name"].strip()
                    if pid:
                        runtime.config["parent_agent_id"] = pid
                    save_config(runtime.config)
                    client.request_reconnect()
                    self._json({"ok": True})
                except Exception as e:
                    self._json({"error": str(e)}, 400)
                return
            self.send_response(404)
            self.end_headers()

    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    events.log("info", "ui", f"Extended Agent Dashboard: http://127.0.0.1:{port} (v{EXTENDED_VERSION}-{EFFECTIVE_COMMIT})")
    return srv


def main() -> int:
    ap = argparse.ArgumentParser(description=f"MyAI Extended Agent v{EXTENDED_VERSION} ({EFFECTIVE_COMMIT})")
    ap.add_argument("--server", help="WebSocket URL (e.g. wss://myai.hotrogiaiphapso.info/agent/ws)")
    ap.add_argument("--key", help="Agent Key (agyk_...)")
    ap.add_argument("--name", help="Display name for Device B")
    ap.add_argument("--parent-agent", help="Primary Agent A ID to attach to (e.g. local or remote:...)")
    ap.add_argument("--workspace", help="Workspace directory path on Device B")
    ap.add_argument("--ui-port", type=int, help="Local UI port (default 43125)")
    ap.add_argument("--headless", action="store_true", help="Do not auto-open browser UI")
    ap.add_argument("--version", action="store_true", help="Print build version & commit and exit")
    args = ap.parse_args()

    if args.version:
        print(f"MyAI Extended Agent v{EXTENDED_VERSION} ({EFFECTIVE_COMMIT})")
        return 0

    cfg = load_config()
    changed = False
    if args.server:
        cfg["server_url"] = args.server.strip()
        changed = True
    if args.key:
        cfg["agent_key"] = args.key.strip()
        changed = True
    if args.name:
        cfg["agent_name"] = args.name.strip()
        changed = True
    if args.parent_agent:
        cfg["parent_agent_id"] = args.parent_agent.strip()
        changed = True
    if args.workspace:
        cfg["workspace_dir"] = args.workspace.strip()
        changed = True
    if args.ui_port:
        cfg["ui_port"] = args.ui_port
        changed = True
    if changed:
        save_config(cfg)

    events = EventBuf()
    runtime = ExtendedRuntime(cfg, events)
    client = ExtendedWsClient(runtime, events)
    port = int(cfg.get("ui_port") or 43125)
    start_ui(runtime, client, events, port)
    client.start()

    if not args.headless and not cfg.get("agent_key"):
        try:
            webbrowser.open(f"http://127.0.0.1:{port}")
        except Exception:
            pass

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
