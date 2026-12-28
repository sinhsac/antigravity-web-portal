#!/usr/bin/env python3
"""
Extended capabilities for MyAI PC Agent (v1.3.0+):
  1. SHA-256 verified 1-Click Self-Update (Windows .exe, macOS .app, Linux x64/arm64)
  2. Chunked Large File Upload/Download & Folder .zip Packaging
  3. Git Status, Unified Diff, Commit/Push & Safe File Discard
  4. Interactive Live Terminal (POSIX PTY on Linux/macOS + Subprocess Pipe on Windows)
  5. Loopback HTTP Port Preview Proxy (127.0.0.1:<port> over WebSocket tunnel)
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import json
import os
import platform
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
import zipfile
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import media_guard

IS_WINDOWS = sys.platform.startswith("win")
IS_MAC = sys.platform == "darwin"


def mask_secret_key(raw_key: str) -> str:
    k = str(raw_key or "").strip()
    if not k:
        return ""
    if len(k) <= 12:
        return k[:4] + "..."
    return f"{k[:9]}...{k[-4:]}"


def cleanup_old_win_exe() -> None:
    """Remove leftover .exe.old created during Windows in-place self-update."""
    if not IS_WINDOWS or not getattr(sys, "frozen", False):
        return
    try:
        old_exe = Path(sys.executable).resolve().with_suffix(".exe.old")
        if old_exe.exists():
            old_exe.unlink(missing_ok=True)
    except Exception:
        pass


# ============================================================
# 1. 1-Click Self-Update with SHA-256 Checksum Verification
# ============================================================


def detect_release_asset_name() -> str:
    machine = platform.machine().lower()
    if IS_WINDOWS:
        return "MyAI-Agent-windows-x64.exe"
    if IS_MAC:
        return "MyAI-Agent-macos-arm64.zip"
    if sys.platform.startswith("linux"):
        if machine in ("aarch64", "arm64"):
            return "MyAI-Agent-linux-arm64.tar.gz"
        return "MyAI-Agent-linux-x64.tar.gz"
    raise RuntimeError(f"Nền tảng {sys.platform}/{machine} chưa hỗ trợ tự động cập nhật binary.")


def _download_bytes(url: str, user_agent: str, timeout: int = 60, max_bytes: int = 120 * 1024 * 1024) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": user_agent,
            "Accept": "application/octet-stream, text/plain, */*",
        },
    )
    chunks: List[bytes] = []
    total = 0
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        while True:
            buf = resp.read(256 * 1024)
            if not buf:
                break
            total += len(buf)
            if total > max_bytes:
                raise ValueError("File tải về vượt quá giới hạn an toàn 120MB.")
            chunks.append(buf)
    return b"".join(chunks)


def _parse_sha256sums(text: str) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for line in str(text or "").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) >= 2 and re.fullmatch(r"[a-fA-F0-9]{64}", parts[0]):
            fname = parts[-1].lstrip("*./")
            out[Path(fname).name] = parts[0].lower()
    return out


def perform_self_update(
    current_version: str,
    releases_api_url: str,
    events: Any,
    parse_semver_fn: Callable[[str], tuple],
    force: bool = False,
) -> Dict[str, Any]:
    ua = f"MyAI-Agent/{current_version}"
    req = urllib.request.Request(
        releases_api_url,
        headers={"Accept": "application/vnd.github+json", "User-Agent": ua},
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        rel = json.loads(resp.read().decode("utf-8"))

    tag = str(rel.get("tag_name") or "").strip()
    if not tag:
        raise RuntimeError("Không đọc được phiên bản mới nhất từ GitHub Releases.")

    has_newer = parse_semver_fn(tag) > parse_semver_fn(current_version)
    if not has_newer and not force:
        return {
            "updated": False,
            "restarting": False,
            "currentVersion": f"v{current_version}",
            "targetVersion": tag,
            "message": f"Đang ở phiên bản mới nhất ({tag}).",
        }

    # Source-mode fallback: if running from a git clone, run git pull
    if not getattr(sys, "frozen", False):
        repo_dir = Path(__file__).resolve().parent.parent
        if (repo_dir / ".git").exists():
            events.log("info", "self_update", f"Chạy từ mã nguồn Git — đang kéo bản mới ({tag})...")
            proc = subprocess.run(
                ["git", "pull", "--ff-only"],
                cwd=str(repo_dir),
                capture_output=True,
                text=True,
                timeout=30,
            )
            if proc.returncode != 0:
                raise RuntimeError(f"git pull thất bại: {proc.stderr.strip() or proc.stdout.strip()}")

            def _restart_source() -> None:
                time.sleep(0.8)
                os.execv(sys.executable, [sys.executable, *sys.argv])

            threading.Thread(target=_restart_source, daemon=True).start()
            return {
                "updated": True,
                "restarting": True,
                "currentVersion": f"v{current_version}",
                "targetVersion": tag,
                "message": f"Đã git pull thành công lên {tag}, đang khởi động lại Agent...",
            }
        raise RuntimeError("Agent đang chạy từ script Python lẻ (không phải bản binary hoặc git repo). Hãy tải bản mới từ GitHub Releases.")

    asset_name = detect_release_asset_name()
    assets = rel.get("assets") or []
    asset_map = {str(a.get("name") or ""): str(a.get("browser_download_url") or "") for a in assets}

    if asset_name not in asset_map or not asset_map[asset_name]:
        raise RuntimeError(f"Bản phát hành {tag} chưa có file {asset_name}.")

    events.log("info", "self_update", f"Đang tải bản cập nhật {tag} ({asset_name})...")
    raw_asset = _download_bytes(asset_map[asset_name], ua, timeout=90)
    actual_sha256 = hashlib.sha256(raw_asset).hexdigest().lower()

    verified_sha = False
    sums_url = asset_map.get("SHA256SUMS.txt")
    if sums_url:
        sums_text = _download_bytes(sums_url, ua, timeout=15, max_bytes=256 * 1024).decode("utf-8", errors="replace")
        sums = _parse_sha256sums(sums_text)
        expected = sums.get(asset_name)
        if not expected:
            raise RuntimeError(f"Không tìm thấy mã băm của {asset_name} trong SHA256SUMS.txt.")
        if expected != actual_sha256:
            raise RuntimeError(f"Sai mã kiểm tra SHA-256! Mong đợi {expected[:12]}..., nhận được {actual_sha256[:12]}...")
        verified_sha = True
        events.log("info", "self_update", f"Đã xác thực SHA-256 hợp lệ ({actual_sha256[:16]}...).")

    current_exe = Path(sys.executable).resolve()
    stage_dir = Path(tempfile.mkdtemp(prefix="myai-upd-", dir=str(current_exe.parent)))

    try:
        if IS_WINDOWS:
            staged_bin = stage_dir / "MyAI-Agent.exe"
            staged_bin.write_bytes(raw_asset)
            old_exe = current_exe.with_suffix(".exe.old")
            old_exe.unlink(missing_ok=True)
            current_exe.rename(old_exe)
            staged_bin.replace(current_exe)
        elif IS_MAC:
            zip_path = stage_dir / asset_name
            zip_path.write_bytes(raw_asset)
            with zipfile.ZipFile(zip_path, "r") as zf:
                zf.extractall(stage_dir)
            # Replace executable inside .app/Contents/MacOS/MyAI-Agent or standalone binary
            extracted_bin = stage_dir / "MyAI-Agent.app" / "Contents" / "MacOS" / "MyAI-Agent"
            if not extracted_bin.exists():
                candidates = list(stage_dir.rglob("MyAI-Agent"))
                if not candidates:
                    raise RuntimeError("Không tìm thấy binary MyAI-Agent trong gói .zip.")
                extracted_bin = candidates[0]
            os.chmod(extracted_bin, 0o755)
            os.replace(str(extracted_bin), str(current_exe))
        else:
            tar_path = stage_dir / asset_name
            tar_path.write_bytes(raw_asset)
            with tarfile.open(tar_path, "r:gz") as tf:
                member = next((m for m in tf.getmembers() if Path(m.name).name == "MyAI-Agent" and m.isfile()), None)
                if not member:
                    raise RuntimeError("Không tìm thấy binary MyAI-Agent trong gói .tar.gz.")
                extracted_f = tf.extractfile(member)
                if not extracted_f:
                    raise RuntimeError("Không thể giải nén MyAI-Agent.")
                staged_bin = stage_dir / "MyAI-Agent.new"
                staged_bin.write_bytes(extracted_f.read())
            os.chmod(staged_bin, 0o755)
            os.replace(str(staged_bin), str(current_exe))
    finally:
        shutil.rmtree(stage_dir, ignore_errors=True)

    events.log("info", "self_update", f"Đã nâng cấp thành công lên {tag}! Đang tự khởi động lại...")

    def _restart_binary() -> None:
        time.sleep(0.85)
        if IS_WINDOWS:
            subprocess.Popen([str(current_exe), *sys.argv[1:]], close_fds=True)
            os._exit(0)
        else:
            os.execv(str(current_exe), [str(current_exe), *sys.argv[1:]])

    threading.Thread(target=_restart_binary, daemon=True).start()
    return {
        "updated": True,
        "restarting": True,
        "verifiedSha256": verified_sha,
        "sha256": actual_sha256,
        "currentVersion": f"v{current_version}",
        "targetVersion": tag,
        "message": f"Đã cập nhật lên {tag}{' (SHA-256 OK)' if verified_sha else ''} — Agent đang khởi động lại...",
    }


# ============================================================
# 2. Chunked File Transfer & Folder .ZIP Packaging
# ============================================================

MAX_CHUNK_BYTES = 2 * 1024 * 1024        # 2 MB per chunk frame
MAX_UPLOAD_TOTAL_BYTES = 512 * 1024 * 1024  # 512 MB max file upload
MAX_ZIP_SOURCE_BYTES = 300 * 1024 * 1024    # 300 MB max folder source for zip


class ChunkedTransferManager:
    def __init__(self, app_dir: Path, events: Any) -> None:
        self.tmp_uploads = app_dir / "tmp_uploads"
        self.tmp_zips = app_dir / "tmp_zips"
        self.events = events
        self._lock = threading.Lock()

    def _prune_stale_temps(self) -> None:
        cutoff = time.time() - 1800
        for folder in (self.tmp_uploads, self.tmp_zips):
            if not folder.exists():
                continue
            for p in folder.iterdir():
                try:
                    if p.stat().st_mtime < cutoff:
                        p.unlink(missing_ok=True)
                except Exception:
                    pass

    def upload_chunk(
        self,
        upload_id: str,
        target_dir: str,
        filename: str,
        chunk_index: int,
        total_chunks: int,
        data_base64: str,
        default_cwd: str,
        is_chat_attachment: bool = False,
    ) -> Dict[str, Any]:
        if not re.fullmatch(r"[a-zA-Z0-9_-]{8,80}", str(upload_id or "")):
            raise ValueError("uploadId không hợp lệ.")
        if total_chunks < 1 or chunk_index < 0 or chunk_index >= total_chunks:
            raise ValueError("Chỉ số chunk không hợp lệ.")

        raw_b64 = re.sub(r"^data:[^;]+;base64,", "", str(data_base64 or ""))
        buf = base64.b64decode(raw_b64) if raw_b64 else b""
        if len(buf) > MAX_CHUNK_BYTES:
            raise ValueError("Kích thước chunk vượt quá 2MB.")

        self.tmp_uploads.mkdir(parents=True, exist_ok=True)
        self._prune_stale_temps()
        part_path = self.tmp_uploads / f"{upload_id}.part"

        with self._lock:
            mode = "wb" if chunk_index == 0 else "ab"
            if chunk_index > 0 and not part_path.exists():
                raise ValueError("Phiên upload theo chunk không tồn tại hoặc đã hết hạn.")
            with part_path.open(mode) as f:
                f.write(buf)
            cur_size = part_path.stat().st_size
            if cur_size > MAX_UPLOAD_TOTAL_BYTES:
                part_path.unlink(missing_ok=True)
                raise ValueError("Tổng dung lượng file vượt quá giới hạn 512MB.")

            if chunk_index < total_chunks - 1:
                return {
                    "done": False,
                    "uploadId": upload_id,
                    "chunkIndex": chunk_index,
                    "receivedBytes": cur_size,
                }

            safe = re.sub(r"[^\w.\-() ]+", "_", Path(str(filename or "upload.bin")).name).strip()[:120] or "upload.bin"
            dest_dir = Path(target_dir or default_cwd or str(Path.home())).expanduser().resolve()
            if is_chat_attachment:
                cand = dest_dir / ".myai-uploads"
                cand.mkdir(parents=True, exist_ok=True)
                dest_dir = cand
                final_name = f"{int(time.time() * 1000)}-{safe}"
            else:
                if not dest_dir.exists() or not dest_dir.is_dir():
                    part_path.unlink(missing_ok=True)
                    raise ValueError(f"Thư mục đích không tồn tại: {dest_dir}")
                final_name = safe

            out_path = dest_dir / final_name
            shutil.move(str(part_path), str(out_path))

        self.events.log("info", "file_upload", f"Nhận xong file {final_name} ({cur_size} bytes, {total_chunks} chunks)")
        res: Dict[str, Any] = {
            "done": True,
            "path": str(out_path),
            "filename": final_name,
            "size": cur_size,
        }
        if is_chat_attachment:
            media_check = media_guard.inspect_file(out_path)
            res["mediaCheck"] = media_check
            if not media_check.get("ok", True):
                self.events.log("warn", "media_guard_upload", f"File đính kèm chunk lỗi: {final_name} — {media_check.get('reason')}")
        return res

    def read_chunk(self, file_path: str, offset: int = 0, length: int = 1048576) -> Dict[str, Any]:
        target = Path(file_path or "").expanduser().resolve()
        if not target.exists() or not target.is_file():
            raise ValueError("File không tồn tại.")
        total_size = target.stat().st_size
        safe_offset = max(0, int(offset or 0))
        safe_len = max(1, min(int(length or 1048576), MAX_CHUNK_BYTES))
        with target.open("rb") as f:
            f.seek(safe_offset)
            data = f.read(safe_len)
        eof = (safe_offset + len(data)) >= total_size
        return {
            "path": str(target),
            "filename": target.name,
            "totalSize": total_size,
            "offset": safe_offset,
            "bytesRead": len(data),
            "eof": eof,
            "dataBase64": base64.b64encode(data).decode("ascii"),
        }

    def create_folder_zip(self, dir_path: str) -> Dict[str, Any]:
        target = Path(dir_path or "").expanduser().resolve()
        if not target.exists() or not target.is_dir():
            raise ValueError(f"Thư mục không tồn tại: {target}")

        self.tmp_zips.mkdir(parents=True, exist_ok=True)
        self._prune_stale_temps()

        base_name = re.sub(r"[^\w.\-()]+", "_", target.name).strip("_") or "folder"
        zip_filename = f"{base_name}.zip"
        zip_path = self.tmp_zips / f"{uuid.uuid4().hex}-{zip_filename}"

        skip_dirs = {".git", "node_modules", "__pycache__", ".venv", ".cache"}
        total_raw = 0
        file_count = 0

        try:
            with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for root, dirs, files in os.walk(target):
                    dirs[:] = [d for d in dirs if d not in skip_dirs]
                    for fname in files:
                        fpath = Path(root) / fname
                        if fpath.is_symlink() or not fpath.is_file():
                            continue
                        try:
                            st_size = fpath.stat().st_size
                        except Exception:
                            continue
                        total_raw += st_size
                        if total_raw > MAX_ZIP_SOURCE_BYTES:
                            raise ValueError("Thư mục lớn hơn giới hạn nén 300MB (đã bỏ qua node_modules/.git/.venv).")
                        arcname = str(fpath.relative_to(target))
                        zf.write(fpath, arcname)
                        file_count += 1
        except Exception:
            zip_path.unlink(missing_ok=True)
            raise

        zsize = zip_path.stat().st_size
        self.events.log("info", "folder_zip", f"Đã đóng gói ZIP {target.name} ({file_count} files, {zsize} bytes)")
        return {
            "zipPath": str(zip_path),
            "filename": zip_filename,
            "size": zsize,
            "fileCount": file_count,
        }

    def cleanup_temp(self, temp_path: str) -> Dict[str, Any]:
        target = Path(temp_path or "").resolve()
        zips_root = self.tmp_zips.resolve()
        if zips_root in target.parents and target.exists():
            target.unlink(missing_ok=True)
            return {"cleaned": True}
        return {"cleaned": False}


# ============================================================
# 3. Git Status, Unified Diff, Commit/Push & File Discard
# ============================================================


def _run_git(args: List[str], cwd: Path, timeout: int = 25) -> subprocess.CompletedProcess:
    kwargs: Dict[str, Any] = {}
    if IS_WINDOWS:
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        kwargs["startupinfo"] = si
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        **kwargs,
    )


def git_status(cwd_str: str) -> Dict[str, Any]:
    cwd = Path(cwd_str or str(Path.home())).expanduser().resolve()
    if not cwd.exists() or not cwd.is_dir():
        raise ValueError(f"Thư mục không tồn tại: {cwd}")

    top = _run_git(["rev-parse", "--show-toplevel"], cwd, timeout=8)
    if top.returncode != 0:
        return {"isRepo": False, "cwd": str(cwd), "files": []}

    repo_root = Path(top.stdout.strip()).resolve()
    st = _run_git(["status", "--porcelain=v1", "-b", "-uall"], repo_root, timeout=12)
    lines = st.stdout.splitlines()

    branch = "HEAD"
    ahead = 0
    behind = 0
    files: List[Dict[str, Any]] = []

    for idx, line in enumerate(lines):
        if idx == 0 and line.startswith("## "):
            hdr = line[3:].strip()
            branch = hdr.split("...")[0].split(" ")[0].strip()
            m_ahead = re.search(r"ahead\s+(\d+)", hdr)
            m_behind = re.search(r"behind\s+(\d+)", hdr)
            if m_ahead:
                ahead = int(m_ahead.group(1))
            if m_behind:
                behind = int(m_behind.group(1))
            continue
        if len(line) < 4:
            continue
        xy = line[:2]
        raw_path = line[3:].strip()
        if " -> " in raw_path:
            raw_path = raw_path.split(" -> ")[-1].strip()
        raw_path = raw_path.strip('"')
        untracked = xy == "??"
        staged = xy[0] not in (" ", "?")
        unstaged = xy[1] not in (" ", "?")
        status_code = "U" if untracked else (xy.strip() or "M")
        files.append(
            {
                "path": raw_path,
                "xy": xy,
                "status": status_code,
                "staged": staged,
                "unstaged": unstaged,
                "untracked": untracked,
            }
        )

    return {
        "isRepo": True,
        "root": str(repo_root),
        "branch": branch,
        "ahead": ahead,
        "behind": behind,
        "clean": len(files) == 0,
        "files": files[:300],
    }


def git_diff(cwd_str: str, file_path: str = "") -> Dict[str, Any]:
    info = git_status(cwd_str)
    if not info.get("isRepo"):
        raise ValueError("Thư mục hiện tại không nằm trong Git repository.")
    repo_root = Path(info["root"])

    if file_path:
        rel = str(file_path).strip()
        target = (repo_root / rel).resolve()
        if repo_root != target and repo_root not in target.parents:
            raise ValueError("Đường dẫn file nằm ngoài Git repository.")
        # Check if untracked
        entry = next((f for f in info["files"] if f["path"] == rel), None)
        if entry and entry.get("untracked") and target.is_file():
            raw = target.read_bytes()[:256 * 1024].decode("utf-8", errors="replace")
            plus_lines = "\n".join(f"+{l}" for l in raw.splitlines())
            diff_txt = f"--- /dev/null\n+++ b/{rel}\n@@ -0,0 +1,{len(raw.splitlines())} @@\n{plus_lines}"
            return {"root": str(repo_root), "path": rel, "diff": diff_txt}

        res = _run_git(["diff", "HEAD", "--", rel], repo_root, timeout=15)
        if not res.stdout.strip():
            res = _run_git(["diff", "--", rel], repo_root, timeout=15)
        if not res.stdout.strip():
            res = _run_git(["diff", "--cached", "--", rel], repo_root, timeout=15)
        return {"root": str(repo_root), "path": rel, "diff": res.stdout[:400000]}

    res = _run_git(["diff", "HEAD"], repo_root, timeout=15)
    if not res.stdout.strip():
        res = _run_git(["diff"], repo_root, timeout=15)
    return {"root": str(repo_root), "path": "", "diff": res.stdout[:400000]}


def git_commit(cwd_str: str, message: str, files: Optional[List[str]] = None, push: bool = False) -> Dict[str, Any]:
    msg = str(message or "").strip()
    if not msg:
        raise ValueError("Vui lòng nhập nội dung commit message.")
    info = git_status(cwd_str)
    if not info.get("isRepo"):
        raise ValueError("Thư mục hiện tại không phải Git repository.")
    repo_root = Path(info["root"])

    if files and len(files) > 0:
        for rel in files:
            target = (repo_root / rel).resolve()
            if repo_root != target and repo_root not in target.parents:
                raise ValueError(f"Đường dẫn không hợp lệ: {rel}")
        add_res = _run_git(["add", "--", *files], repo_root, timeout=15)
    else:
        add_res = _run_git(["add", "-A"], repo_root, timeout=15)

    if add_res.returncode != 0:
        raise RuntimeError(f"git add lỗi: {add_res.stderr.strip() or add_res.stdout.strip()}")

    commit_res = _run_git(["commit", "-m", msg], repo_root, timeout=25)
    if commit_res.returncode != 0:
        raise RuntimeError(commit_res.stderr.strip() or commit_res.stdout.strip() or "git commit thất bại.")

    push_out = ""
    if push:
        push_res = _run_git(["push"], repo_root, timeout=45)
        if push_res.returncode != 0:
            raise RuntimeError(f"Đã commit nhưng git push lỗi: {push_res.stderr.strip() or push_res.stdout.strip()}")
        push_out = (push_res.stdout + "\n" + push_res.stderr).strip()

    return {
        "ok": True,
        "root": str(repo_root),
        "pushed": bool(push),
        "output": (commit_res.stdout.strip() + ("\n" + push_out if push_out else "")).strip(),
    }


def git_discard(cwd_str: str, file_path: str) -> Dict[str, Any]:
    rel = str(file_path or "").strip()
    if not rel:
        raise ValueError("Thiếu đường dẫn file cần hoàn tác.")
    info = git_status(cwd_str)
    if not info.get("isRepo"):
        raise ValueError("Không phải Git repository.")
    repo_root = Path(info["root"])
    target = (repo_root / rel).resolve()
    if repo_root == target or repo_root not in target.parents:
        raise ValueError("Đường dẫn file nằm ngoài Git repository.")

    entry = next((f for f in info["files"] if f["path"] == rel), None)
    if entry and entry.get("untracked"):
        if target.is_dir():
            shutil.rmtree(target)
        elif target.exists():
            target.unlink()
        return {"discarded": rel, "untrackedRemoved": True}

    _run_git(["reset", "HEAD", "--", rel], repo_root, timeout=10)
    co = _run_git(["checkout", "--", rel], repo_root, timeout=10)
    if co.returncode != 0:
        raise RuntimeError(co.stderr.strip() or "Không thể hoàn tác file.")
    return {"discarded": rel, "untrackedRemoved": False}


# ============================================================
# 4. Interactive Live Terminal (POSIX PTY + Windows Pipe Shell)
# ============================================================


class PtySessionManager:
    def __init__(self, events: Any) -> None:
        self.events = events
        self._lock = threading.Lock()
        self._sessions: Dict[str, Dict[str, Any]] = {}
        self._event_sink: Optional[Callable[[str, str, Dict[str, Any]], None]] = None

    def set_event_sink(self, sink: Callable[[str, str, Dict[str, Any]], None]) -> None:
        self._event_sink = sink

    def _emit(self, session_id: str, event_name: str, payload: Dict[str, Any]) -> None:
        sink = self._event_sink
        if sink:
            try:
                sink(session_id, event_name, payload)
            except Exception:
                pass

    def open_session(self, session_id: str, cwd_str: str, cols: int = 100, rows: int = 28) -> Dict[str, Any]:
        sid = str(session_id or uuid.uuid4().hex)
        work_dir = Path(cwd_str or str(Path.home())).expanduser().resolve()
        if not work_dir.exists() or not work_dir.is_dir():
            work_dir = Path.home().resolve()

        self.close_session(sid)

        if IS_WINDOWS:
            return self._open_windows_session(sid, work_dir)
        return self._open_posix_pty(sid, work_dir, max(20, int(cols or 100)), max(8, int(rows or 28)))

    def _open_posix_pty(self, sid: str, work_dir: Path, cols: int, rows: int) -> Dict[str, Any]:
        import fcntl
        import pty
        import termios

        master_fd, slave_fd = pty.openpty()
        winsize = struct.pack("HHHH", rows, cols, 0, 0)
        fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, winsize)

        shell_bin = os.environ.get("SHELL") or ("/bin/zsh" if Path("/bin/zsh").exists() else "/bin/bash")
        if not Path(shell_bin).exists():
            shell_bin = "/bin/sh"

        env = dict(os.environ)
        env["TERM"] = "xterm-256color"
        env["COLORTERM"] = "truecolor"
        local_bin = str(Path.home() / ".local" / "bin")
        if local_bin not in env.get("PATH", ""):
            env["PATH"] = f"{local_bin}:{env.get('PATH', '/usr/local/bin:/usr/bin:/bin')}"

        proc = subprocess.Popen(
            [shell_bin, "-i"],
            cwd=str(work_dir),
            stdin=slave_fd,
            stdout=slave_fd,
            stderr=slave_fd,
            env=env,
            start_new_session=True,
            close_fds=True,
        )
        os.close(slave_fd)

        sess = {
            "id": sid,
            "proc": proc,
            "master_fd": master_fd,
            "is_pty": True,
            "closed": False,
            "cwd": str(work_dir),
            "lastActivity": time.time(),
        }
        with self._lock:
            self._sessions[sid] = sess

        def _reader() -> None:
            try:
                while not sess["closed"]:
                    try:
                        chunk = os.read(master_fd, 8192)
                    except OSError:
                        break
                    if not chunk:
                        break
                    sess["lastActivity"] = time.time()
                    self._emit(
                        sid,
                        "output",
                        {"dataBase64": base64.b64encode(chunk).decode("ascii")},
                    )
            finally:
                rc = proc.poll()
                if rc is None:
                    try:
                        proc.terminate()
                        rc = proc.wait(timeout=2)
                    except Exception:
                        rc = -1
                self.close_session(sid)
                self._emit(sid, "exit", {"exitCode": rc if rc is not None else 0})

        threading.Thread(target=_reader, name=f"pty-{sid[:8]}", daemon=True).start()
        self.events.log("info", "pty_open", f"Mở phiên Live Terminal ({shell_bin} tại {work_dir})")
        return {"sessionId": sid, "shell": shell_bin, "cwd": str(work_dir), "mode": "pty"}

    def _open_windows_session(self, sid: str, work_dir: Path) -> Dict[str, Any]:
        shell_bin = "powershell.exe" if shutil.which("powershell.exe") else "cmd.exe"
        args = [shell_bin, "-NoLogo"] if "powershell" in shell_bin.lower() else [shell_bin]
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        proc = subprocess.Popen(
            args,
            cwd=str(work_dir),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            startupinfo=si,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000),
        )
        sess = {
            "id": sid,
            "proc": proc,
            "master_fd": None,
            "is_pty": False,
            "closed": False,
            "cwd": str(work_dir),
            "lastActivity": time.time(),
        }
        with self._lock:
            self._sessions[sid] = sess

        def _win_reader() -> None:
            try:
                assert proc.stdout is not None
                while not sess["closed"]:
                    chunk = proc.stdout.read1(4096) if hasattr(proc.stdout, "read1") else proc.stdout.read(256)
                    if not chunk:
                        break
                    sess["lastActivity"] = time.time()
                    self._emit(sid, "output", {"dataBase64": base64.b64encode(chunk).decode("ascii")})
            finally:
                rc = proc.poll()
                self.close_session(sid)
                self._emit(sid, "exit", {"exitCode": rc if rc is not None else 0})

        threading.Thread(target=_win_reader, name=f"winpty-{sid[:8]}", daemon=True).start()
        self.events.log("info", "pty_open", f"Mở phiên Windows Shell ({shell_bin} tại {work_dir})")
        return {"sessionId": sid, "shell": shell_bin, "cwd": str(work_dir), "mode": "pipe"}

    def write_input(self, session_id: str, data_base64: str) -> Dict[str, Any]:
        with self._lock:
            sess = self._sessions.get(session_id)
        if not sess or sess["closed"]:
            raise ValueError("Phiên Terminal không tồn tại hoặc đã đóng.")
        raw = base64.b64decode(str(data_base64 or ""))
        if not raw:
            return {"ok": True}
        sess["lastActivity"] = time.time()
        if sess["is_pty"]:
            os.write(sess["master_fd"], raw)
        else:
            proc = sess["proc"]
            if proc.stdin:
                # Translate Enter (\r) to \r\n for pipe-backed Windows console
                proc.stdin.write(raw.replace(b"\r", b"\r\n"))
                proc.stdin.flush()
        return {"ok": True}

    def resize_session(self, session_id: str, cols: int, rows: int) -> Dict[str, Any]:
        with self._lock:
            sess = self._sessions.get(session_id)
        if not sess or sess["closed"]:
            return {"ok": False}
        if sess["is_pty"] and sess["master_fd"] is not None:
            import fcntl
            import termios

            winsize = struct.pack("HHHH", max(8, int(rows or 24)), max(20, int(cols or 80)), 0, 0)
            fcntl.ioctl(sess["master_fd"], termios.TIOCSWINSZ, winsize)
        return {"ok": True}

    def close_session(self, session_id: str) -> Dict[str, Any]:
        with self._lock:
            sess = self._sessions.pop(session_id, None)
        if not sess:
            return {"closed": False}
        sess["closed"] = True
        if sess["master_fd"] is not None:
            try:
                os.close(sess["master_fd"])
            except Exception:
                pass
        proc = sess["proc"]
        try:
            if proc.poll() is None:
                proc.terminate()
        except Exception:
            pass
        return {"closed": True}


# ============================================================
# 5. Loopback Localhost HTTP Port Preview Proxy
# ============================================================

HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "content-encoding",
    "content-length",
}


def proxy_local_http(
    port: int,
    method: str = "GET",
    path_with_query: str = "/",
    headers: Optional[Dict[str, str]] = None,
    body_base64: str = "",
) -> Dict[str, Any]:
    p = int(port or 0)
    if p < 1 or p > 65535:
        raise ValueError("Cổng (port) không hợp lệ (1-65535).")

    clean_method = str(method or "GET").upper()
    target_path = str(path_with_query or "/")
    if not target_path.startswith("/"):
        target_path = "/" + target_path

    req_headers: Dict[str, str] = {"Host": f"127.0.0.1:{p}", "Accept-Encoding": "identity"}
    for k, v in (headers or {}).items():
        lk = str(k).lower()
        if lk in HOP_BY_HOP_HEADERS or lk in ("host", "authorization", "cookie"):
            continue
        req_headers[str(k)] = str(v)

    body_bytes = base64.b64decode(body_base64) if body_base64 else None
    if body_bytes is not None:
        req_headers["Content-Length"] = str(len(body_bytes))

    conn = http.client.HTTPConnection("127.0.0.1", p, timeout=25)
    try:
        conn.request(clean_method, target_path, body=body_bytes, headers=req_headers)
        resp = conn.getresponse()
        raw_body = resp.read(16 * 1024 * 1024 + 1)
        if len(raw_body) > 16 * 1024 * 1024:
            raise ValueError("Phản hồi từ localhost vượt quá 16MB.")
        out_headers: Dict[str, str] = {}
        for hk, hv in resp.getheaders():
            if hk.lower() in HOP_BY_HOP_HEADERS:
                continue
            out_headers[hk] = hv
        return {
            "status": resp.status,
            "headers": out_headers,
            "bodyBase64": base64.b64encode(raw_body).decode("ascii"),
        }
    except ConnectionRefusedError as e:
        raise RuntimeError(f"Không có ứng dụng nào đang lắng nghe tại 127.0.0.1:{p} trên máy này.") from e
    finally:
        conn.close()


def get_shell_history(limit: int = 200) -> Dict[str, Any]:
    max_items = min(max(int(limit or 200), 10), 500)
    home = Path.home()
    candidates = [
        home / ".zsh_history",
        home / ".bash_history",
        home / ".sh_history",
    ]
    appdata = os.environ.get("APPDATA")
    if appdata:
        candidates.append(Path(appdata) / "Microsoft" / "Windows" / "PowerShell" / "PSReadLine" / "ConsoleHost_history.txt")

    seen = set()
    commands: List[str] = []
    sources: List[str] = []

    for fp in candidates:
        if not fp.exists() or not fp.is_file():
            continue
        try:
            raw = fp.read_bytes()[-512 * 1024 :].decode("utf-8", errors="replace")
            sources.append(fp.name)
            for line in reversed(raw.splitlines()):
                s = line.strip()
                if not s:
                    continue
                if s.startswith(": ") and ";" in s:
                    s = s.split(";", 1)[1].strip()
                if not s or s.startswith("#") or len(s) > 1000 or s in seen:
                    continue
                seen.add(s)
                commands.append(s)
                if len(commands) >= max_items:
                    break
        except Exception:
            continue
        if len(commands) >= max_items:
            break

    return {"commands": commands, "sources": sources}
