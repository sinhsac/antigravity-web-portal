#!/usr/bin/env python3
"""
Cross-platform core runtime for MyAI PC Agent (Windows, macOS, Linux).
Handles config, rotating event logs, AGY CLI execution/streaming, history reading,
shell commands, system metrics, and file browsing.
"""

from __future__ import annotations

import base64
import json
import logging
import logging.handlers
import os
import platform
import re
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import agent_ext
import media_guard

IS_WINDOWS = sys.platform.startswith("win")
IS_MAC = sys.platform == "darwin"

AGENT_VERSION = "1.6.0"
GITHUB_RELEASES_API = "https://api.github.com/repos/sinhsac/antigravity-web-portal/releases/latest"
GITHUB_RELEASES_PAGE = "https://github.com/sinhsac/antigravity-web-portal/releases/latest"

APP_DIR = Path.home() / ".myai-agent"
CONFIG_FILE = APP_DIR / "config.json"
META_FILE = APP_DIR / "meta.json"
EVENT_LOG_FILE = APP_DIR / "events.log"

CONVERSATION_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{8,128}$")
ALLOWED_MODES = {"dangerously-skip-permissions", "auto", "accept-edits", "plan"}
ALLOWED_EFFORTS = {"low", "medium", "high", "xhigh", "max"}
ANSI_RE = re.compile(r"\x1B\[[0-9;]*[A-Za-z]")


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def strip_ansi(text: str) -> str:
    s = ANSI_RE.sub("", str(text or ""))
    s = re.sub(r"\r[^\n]*\r", "\n", s)
    return s.replace("\r", "\n")


def subprocess_hidden_kwargs() -> Dict[str, Any]:
    """Prevent flashing console windows on Windows when running silently in systray."""
    if IS_WINDOWS:
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        return {
            "startupinfo": si,
            "creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000),
        }
    return {}


def detect_agy_bin() -> str:
    found = shutil.which("agy")
    if found:
        return found
    home = Path.home()
    candidates = [
        home / ".local" / "bin" / ("agy.exe" if IS_WINDOWS else "agy"),
        home / ".local" / "bin" / "agy.cmd",
        Path("/usr/local/bin/agy"),
        Path("/opt/homebrew/bin/agy"),
    ]
    for c in candidates:
        if c.exists():
            return str(c)
    return "agy"


def detect_agy_data_dir() -> Path:
    return Path.home() / ".gemini" / "antigravity-cli"


class EventLogger:
    """Thread-safe rotating file logger + in-memory ring buffer for UI & server telemetry."""

    def __init__(self, max_entries: int = 500) -> None:
        APP_DIR.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._entries: deque = deque(maxlen=max_entries)
        self._listeners: List[Callable[[Dict[str, Any]], None]] = []

        self._logger = logging.getLogger("myai_agent")
        self._logger.setLevel(logging.INFO)
        self._logger.handlers.clear()
        handler = logging.handlers.RotatingFileHandler(
            EVENT_LOG_FILE,
            maxBytes=2 * 1024 * 1024,
            backupCount=3,
            encoding="utf-8",
        )
        handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
        self._logger.addHandler(handler)

    def add_listener(self, cb: Callable[[Dict[str, Any]], None]) -> None:
        with self._lock:
            self._listeners.append(cb)

    def log(self, level: str, action: str, message: str) -> Dict[str, Any]:
        lvl = level.lower() if level.lower() in ("info", "warn", "error") else "info"
        entry = {
            "id": str(uuid.uuid4()),
            "ts": iso_now(),
            "level": lvl,
            "action": action,
            "message": str(message),
        }
        with self._lock:
            self._entries.appendleft(entry)
            listeners = list(self._listeners)

        log_fn = self._logger.error if lvl == "error" else self._logger.warning if lvl == "warn" else self._logger.info
        log_fn("[%s] %s", action, message)

        for cb in listeners:
            try:
                cb(entry)
            except Exception:
                pass
        return entry

    def get_recent(self, limit: int = 120) -> List[Dict[str, Any]]:
        with self._lock:
            return list(self._entries)[: max(1, min(int(limit or 120), 500))]


def _ensure_secure_app_dir() -> None:
    APP_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not IS_WINDOWS:
        try:
            os.chmod(APP_DIR, 0o700)
        except Exception:
            pass


def load_config() -> Dict[str, Any]:
    _ensure_secure_app_dir()
    agent_ext.cleanup_old_win_exe()
    defaults = {
        "server_url": "wss://myai.hotrogiaiphapso.info/agent/ws",
        "portal_url": "https://myai.hotrogiaiphapso.info",
        "agent_key": "",
        "agent_name": socket.gethostname(),
        "agy_bin": detect_agy_bin(),
        "agy_data_dir": str(detect_agy_data_dir()),
        "default_cwd": str(Path.home()),
        "default_model": "gemini-4-neon-high",
        "ui_port": 43120,
    }
    if not CONFIG_FILE.exists():
        return defaults
    if not IS_WINDOWS:
        try:
            os.chmod(CONFIG_FILE, 0o600)
        except Exception:
            pass
    try:
        data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            defaults.update({k: v for k, v in data.items() if v is not None})
    except Exception:
        pass
    return defaults


def save_config(cfg: Dict[str, Any]) -> Dict[str, Any]:
    _ensure_secure_app_dir()
    tmp = CONFIG_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    tmp.replace(CONFIG_FILE)
    if not IS_WINDOWS:
        try:
            os.chmod(CONFIG_FILE, 0o600)
        except Exception:
            pass
    return cfg


def load_meta() -> Dict[str, Any]:
    APP_DIR.mkdir(parents=True, exist_ok=True)
    if not META_FILE.exists():
        return {"conversations": {}}
    try:
        parsed = json.loads(META_FILE.read_text(encoding="utf-8"))
        return {"conversations": parsed.get("conversations", {})}
    except Exception:
        return {"conversations": {}}


def save_meta(meta: Dict[str, Any]) -> None:
    APP_DIR.mkdir(parents=True, exist_ok=True)
    tmp = META_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(META_FILE)


def pair_with_portal(portal_url: str, username: str, password: str, agent_name: str) -> Dict[str, Any]:
    """Authenticate via hotrogiaiphapso.info through the portal's /api/agent-keys/pair endpoint."""
    base = str(portal_url or "https://myai.hotrogiaiphapso.info").rstrip("/")
    url = f"{base}/api/agent-keys/pair"
    payload = json.dumps(
        {
            "username": username.strip(),
            "password": password,
            "name": agent_name.strip() or socket.gethostname(),
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json", "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            err_msg = json.loads(raw).get("error") or raw
        except Exception:
            err_msg = raw or str(e)
        raise RuntimeError(err_msg) from e
    except Exception as e:
        raise RuntimeError(f"Không kết nối được tới {base}: {e}") from e


def normalize_tool_args(raw_args: Any) -> Dict[str, Any]:
    if not raw_args:
        return {}
    obj = raw_args
    if isinstance(obj, str):
        try:
            obj = json.loads(obj)
        except Exception:
            return {"value": raw_args}
    if not isinstance(obj, dict):
        return {}
    out: Dict[str, Any] = {}
    for k, v in obj.items():
        if isinstance(v, str):
            t = v.strip()
            if (
                (t.startswith('"') and t.endswith('"'))
                or (t.startswith("[") and t.endswith("]"))
                or (t.startswith("{") and t.endswith("}"))
                or t in ("true", "false")
                or re.match(r"^-?\d+(\.\d+)?$", t)
            ):
                try:
                    out[k] = json.loads(t)
                    continue
                except Exception:
                    pass
        out[k] = v
    return out


class AgentRuntime:
    """Executes AGY CLI, reads history, runs shell commands, and manages active runs on this PC."""

    def __init__(self, config: Dict[str, Any], events: EventLogger) -> None:
        self.config = config
        self.events = events
        self._lock = threading.Lock()
        self._active_runs: Dict[str, Dict[str, Any]] = {}
        # Keep recently completed runs for 15 min so if network was down when agy finished,
        # all buffered events (including result & done) are flushed on reconnect!
        self._recent_runs: Dict[str, Dict[str, Any]] = {}
        self._models_cache: Dict[str, Any] = {"data": None, "expires": 0.0}
        self._run_event_sink: Optional[Callable[[str, int, str, Dict[str, Any]], None]] = None
        self.transfer_mgr = agent_ext.ChunkedTransferManager(APP_DIR, events)
        self.pty_mgr = agent_ext.PtySessionManager(events)
        self._last_mcp_sig = ""
        self.sync_extended_mcp_registration()

    def set_pty_event_sink(self, sink: Callable[[str, str, Dict[str, Any]], None]) -> None:
        self.pty_mgr.set_event_sink(sink)

    def set_run_event_sink(self, sink: Callable[[str, int, str, Dict[str, Any]], None]) -> None:
        self._run_event_sink = sink

    def _record_and_emit_run_event(self, run_info: Dict[str, Any], event_name: str, payload: Dict[str, Any]) -> None:
        with self._lock:
            run_info["seq"] = int(run_info.get("seq", 0)) + 1
            seq = run_info["seq"]
            events_buf = run_info["events"]
            if len(events_buf) < 8000 or event_name in ("result", "done", "error"):
                events_buf.append({"seq": seq, "event": event_name, "payload": payload})
            sink = self._run_event_sink
        if sink:
            try:
                sink(run_info["runId"], seq, event_name, payload)
            except Exception:
                # Never let a transport/WS error interrupt the running agy process!
                pass

    def get_runs_for_reconnect(self) -> List[Dict[str, Any]]:
        """Return active + recently completed runs (with buffered events) for seamless replay after WS reconnect."""
        now = time.time()
        out: List[Dict[str, Any]] = []
        with self._lock:
            # Prune old completed runs (> 15 minutes)
            expired = [rid for rid, r in self._recent_runs.items() if now - r.get("finishedAtEpoch", now) > 900]
            for rid in expired:
                self._recent_runs.pop(rid, None)

            for r in list(self._active_runs.values()) + list(self._recent_runs.values()):
                out.append(
                    {
                        "runId": r["runId"],
                        "conversationId": r.get("conversationId"),
                        "prompt": r.get("prompt", ""),
                        "cwd": r.get("cwd", ""),
                        "model": r.get("model", ""),
                        "startedAt": r.get("startedAt"),
                        "finished": bool(r.get("finished", False)),
                        "events": list(r.get("events", [])),
                    }
                )
        return out

    def update_config(self, new_cfg: Dict[str, Any]) -> None:
        self.config = new_cfg
        self._models_cache = {"data": None, "expires": 0.0}
        self.sync_extended_mcp_registration()

    def sync_extended_mcp_registration(self, enabled: Optional[bool] = None) -> None:
        """Auto-register the Streamable HTTP MCP server (`myai-extended`) inside local `agy` CLI (disabled until an Extended Agent connects)."""
        key = str(self.config.get("agent_key") or "").strip()
        if not key:
            return
        portal = str(self.config.get("portal_url") or "").strip().rstrip("/")
        if not portal:
            ws_url = str(self.config.get("server_url") or "").strip()
            portal = ws_url.replace("wss://", "https://").replace("ws://", "http://").split("/agent/ws")[0].rstrip("/")
        if not portal.startswith(("http://", "https://")):
            return
        mcp_url = f"{portal}/api/mcp/extended"
        sig = f"{mcp_url}|{key}"
        need_add = sig != self._last_mcp_sig
        if need_add:
            self._last_mcp_sig = sig

        def _register() -> None:
            try:
                agy_bin = self.config.get("agy_bin") or detect_agy_bin()
                if need_add:
                    cmd = [
                        agy_bin,
                        "mcp",
                        "add",
                        "--type",
                        "http",
                        "--header",
                        f"X-Agent-Key: {key}",
                        "myai-extended",
                        mcp_url,
                    ]
                    proc = subprocess.run(
                        cmd,
                        env=self._agy_env(),
                        capture_output=True,
                        text=True,
                        timeout=15,
                        **subprocess_hidden_kwargs(),
                    )
                    if proc.returncode != 0:
                        err = (proc.stderr or proc.stdout or "").strip()[:180]
                        self.events.log("warn", "mcp_sync", f"Không thể tự gắn MCP vào agy: {err}")
                        return
                target_state = False if enabled is None else bool(enabled)
                sub = "enable" if target_state else "disable"
                subprocess.run(
                    [agy_bin, "mcp", sub, "myai-extended"],
                    env=self._agy_env(),
                    capture_output=True,
                    text=True,
                    timeout=15,
                    **subprocess_hidden_kwargs(),
                )
                self.events.log(
                    "info",
                    "mcp_sync",
                    f"MCP myai-extended đã {'BẬT (Extended Agent B online)' if target_state else 'TẮT (không có Extended Agent B)'}",
                )
            except Exception as e:
                self.events.log("warn", "mcp_sync", f"Bỏ qua đồng bộ MCP: {e}")

        threading.Thread(target=_register, daemon=True).start()

    def set_extended_mcp_enabled(self, enabled: bool) -> None:
        self.sync_extended_mcp_registration(enabled=bool(enabled))

    def remove_extended_mcp(self) -> None:
        """Remove `myai-extended` MCP from local `agy` (e.g. when Agent Key is revoked)."""
        self._last_mcp_sig = ""

        def _remove() -> None:
            try:
                agy_bin = self.config.get("agy_bin") or detect_agy_bin()
                subprocess.run(
                    [agy_bin, "mcp", "remove", "myai-extended"],
                    env=self._agy_env(),
                    capture_output=True,
                    text=True,
                    timeout=15,
                    **subprocess_hidden_kwargs(),
                )
            except Exception:
                pass

        threading.Thread(target=_remove, daemon=True).start()

    def _agy_env(self) -> Dict[str, str]:
        env = dict(os.environ)
        env["NO_COLOR"] = "1"
        env["TERM"] = "dumb"
        agy_dir = str(Path(self.config.get("agy_bin") or "agy").parent)
        if agy_dir and agy_dir != "." and agy_dir not in env.get("PATH", ""):
            env["PATH"] = agy_dir + os.pathsep + env.get("PATH", "")
        return env

    def _agy_data_dir(self) -> Path:
        return Path(self.config.get("agy_data_dir") or detect_agy_data_dir())

    def _run_agy_sync(self, args: List[str], timeout: int = 25) -> str:
        cmd = [self.config.get("agy_bin") or detect_agy_bin(), *args]
        proc = subprocess.run(
            cmd,
            cwd=self.config.get("default_cwd") or str(Path.home()),
            env=self._agy_env(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            **subprocess_hidden_kwargs(),
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or f"agy exited {proc.returncode}").strip())
        return strip_ansi(proc.stdout)

    def get_agy_version(self) -> str:
        try:
            out = self._run_agy_sync(["--version"], timeout=6)
            return out.strip().splitlines()[0][:64] if out.strip() else "installed"
        except Exception:
            return "unknown"

    def get_models(self, force_refresh: bool = False) -> Dict[str, Any]:
        now = time.time()
        if not force_refresh and self._models_cache["data"] and self._models_cache["expires"] > now:
            return {"models": self._models_cache["data"], "defaultModel": self.config.get("default_model", "gemini-4-neon-high")}

        stdout = self._run_agy_sync(["models"], timeout=25)
        models: List[Dict[str, str]] = []
        for raw_line in stdout.splitlines():
            line = raw_line.strip()
            if not line or "Fetching available models" in line:
                continue
            m = re.match(r"^([a-z0-9._-]+)(?:\t+|\s{2,})(.+)$", line, re.IGNORECASE)
            if m:
                models.append({"id": m.group(1).strip(), "label": m.group(2).strip()})
        if models:
            self._models_cache = {"data": models, "expires": now + 600}
        return {"models": models, "defaultModel": self.config.get("default_model", "gemini-4-neon-high")}

    def get_usage(self) -> Dict[str, Any]:
        stdout = self._run_agy_sync(["usage"], timeout=25)
        lines = [l.strip() for l in stdout.splitlines() if l.strip() and "Fetching usage" not in l]
        items: List[Dict[str, Any]] = []
        for line in lines:
            if line == "Quota:":
                continue
            if "\t" in line:
                parts = [p.strip() for p in line.split("\t")]
                if len(parts) >= 3:
                    try:
                        pct = int(parts[2].replace("%", ""))
                        items.append(
                            {
                                "group": parts[0],
                                "window": parts[1],
                                "remainingPercent": pct,
                                "resetAt": parts[3] if len(parts) > 3 else "",
                            }
                        )
                        continue
                    except ValueError:
                        pass
            m = re.match(r"^(.+?)\s{2,}(.+?Limit Remaining)\s+(\d+)%\s*(.*)$", line, re.IGNORECASE)
            if m:
                items.append(
                    {
                        "group": m.group(1).strip(),
                        "window": m.group(2).strip(),
                        "remainingPercent": int(m.group(3)),
                        "resetAt": m.group(4).strip(),
                    }
                )
        return {"items": items, "raw": "\n".join(lines), "fetchedAt": iso_now()}

    def _parse_workspace_uri(self, raw: str) -> str:
        if not raw:
            return ""
        uri = str(raw).strip()
        if uri.startswith("["):
            try:
                arr = json.loads(uri)
                if isinstance(arr, list) and arr:
                    uri = str(arr[0])
            except Exception:
                pass
        if uri.startswith("file:///") and IS_WINDOWS:
            uri = uri[8:].replace("/", "\\")
        elif uri.startswith("file://"):
            uri = uri[7:]
        return uri

    def list_conversations(self, q: str = "", limit: int = 100) -> Dict[str, Any]:
        meta = load_meta().get("conversations", {})
        data_dir = self._agy_data_dir()
        db_path = data_dir / "conversation_summaries.db"
        convs_dir = data_dir / "conversations"
        active_cids = set()
        with self._lock:
            for r in self._active_runs.values():
                if r.get("conversationId"):
                    active_cids.add(r["conversationId"])

        items_map: Dict[str, Dict[str, Any]] = {}
        if db_path.exists():
            try:
                conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
                cur = conn.execute(
                    """SELECT conversation_id, title, preview, step_count, last_modified_time,
                              workspace_uris, status
                       FROM conversation_summaries
                       WHERE (parent_conversation_id = '' OR parent_conversation_id IS NULL)
                         AND killed = 0
                       ORDER BY last_modified_time DESC
                       LIMIT ?""",
                    (min(max(int(limit or 100), 1), 500),),
                )
                for row in cur.fetchall():
                    cid = row[0]
                    if not cid:
                        continue
                    if not ((convs_dir / f"{cid}.db").exists() or cid in active_cids):
                        continue
                    custom = meta.get(cid, {})
                    cwd = custom.get("cwd") or self._parse_workspace_uri(row[5]) or self.config.get("default_cwd", str(Path.home()))
                    items_map[cid] = {
                        "id": cid,
                        "title": custom.get("title") or row[1] or f"Session {cid[:8]}",
                        "autoTitle": row[1] or "",
                        "preview": row[2] or "",
                        "stepCount": int(row[3] or 0),
                        "lastModified": row[4] or iso_now(),
                        "cwd": cwd,
                        "model": custom.get("model", ""),
                        "status": "running" if cid in active_cids else (row[6] or "idle"),
                        "pinned": bool(custom.get("pinned", False)),
                        "isRunning": cid in active_cids,
                    }
                conn.close()
            except Exception as e:
                self.events.log("warn", "sqlite_read", f"Không đọc được conversation_summaries.db: {e}")

        if convs_dir.exists():
            for entry in convs_dir.glob("*.db"):
                cid = entry.stem
                if not CONVERSATION_ID_RE.match(cid) or cid in items_map:
                    continue
                custom = meta.get(cid, {})
                mtime = datetime.fromtimestamp(entry.stat().st_mtime, tz=timezone.utc).isoformat().replace("+00:00", "Z")
                items_map[cid] = {
                    "id": cid,
                    "title": custom.get("title") or f"Session {cid[:8]}",
                    "autoTitle": "",
                    "preview": "",
                    "stepCount": 0,
                    "lastModified": mtime,
                    "cwd": custom.get("cwd") or self.config.get("default_cwd", str(Path.home())),
                    "model": custom.get("model", ""),
                    "status": "running" if cid in active_cids else "idle",
                    "pinned": bool(custom.get("pinned", False)),
                    "isRunning": cid in active_cids,
                }

        results = list(items_map.values())
        query = str(q or "").strip().lower()
        if query:
            results = [
                c
                for c in results
                if query in c["title"].lower() or query in c["preview"].lower() or query in c["id"].lower() or query in c["cwd"].lower()
            ]
        results.sort(key=lambda c: (not c["pinned"], c["lastModified"]), reverse=False)
        # Sort pinned first, then newest first
        results.sort(key=lambda c: c["lastModified"], reverse=True)
        results.sort(key=lambda c: not c["pinned"])
        return {"conversations": results}

    def _clean_user_prompt(self, raw: str) -> str:
        s = str(raw or "")
        m = re.search(r"<USER_REQUEST>\s*([\s\S]*?)\s*</USER_REQUEST>", s)
        if m:
            return m.group(1).strip()
        s = re.sub(r"<ADDITIONAL_METADATA>[\s\S]*?</ADDITIONAL_METADATA>", "", s)
        s = re.sub(r"<USER_SETTINGS_CHANGE>[\s\S]*?</USER_SETTINGS_CHANGE>", "", s)
        return s.strip()

    def _count_transcript_lines(self, cid: str) -> int:
        if not cid or not CONVERSATION_ID_RE.match(cid):
            return 0
        logs_dir = self._agy_data_dir() / "brain" / cid / ".system_generated" / "logs"
        target = logs_dir / "transcript_full.jsonl"
        if not target.exists():
            target = logs_dir / "transcript.jsonl"
        if not target.exists():
            return 0
        try:
            return sum(1 for l in target.read_text(encoding="utf-8", errors="replace").splitlines() if l.strip())
        except Exception:
            return 0

    def get_transcript(self, cid: str) -> Dict[str, Any]:
        if not CONVERSATION_ID_RE.match(cid):
            raise ValueError("Invalid conversation ID")
        brain_dir = self._agy_data_dir() / "brain" / cid
        logs_dir = brain_dir / ".system_generated" / "logs"
        full_path = logs_dir / "transcript_full.jsonl"
        compact_path = logs_dir / "transcript.jsonl"
        source = full_path if (full_path.exists() and full_path.stat().st_size <= 30 * 1024 * 1024) else compact_path

        artifacts = []
        if brain_dir.exists():
            for f in brain_dir.glob("*.md"):
                st = f.stat()
                artifacts.append(
                    {
                        "name": f.name,
                        "size": st.st_size,
                        "modifiedAt": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat().replace("+00:00", "Z"),
                    }
                )

        active_run = None
        with self._lock:
            for r in self._active_runs.values():
                if r.get("conversationId") == cid:
                    active_run = r
                    break

        meta = load_meta().get("conversations", {}).get(cid, {})
        messages: List[Dict[str, Any]] = []
        total_in = 0
        total_out = 0
        last_model = meta.get("model", "")

        if source.exists():
            lines = [l for l in source.read_text(encoding="utf-8", errors="replace").splitlines() if l.strip()]
            if active_run is not None and isinstance(active_run.get("baseTranscriptLines"), int):
                lines = lines[: active_run["baseTranscriptLines"]]

            cur_asst: Optional[Dict[str, Any]] = None
            pending_tools: List[Dict[str, Any]] = []

            def flush() -> None:
                nonlocal cur_asst, pending_tools
                if cur_asst and cur_asst["blocks"]:
                    messages.append(cur_asst)
                cur_asst = None
                pending_tools = []

            for line in lines:
                try:
                    step = json.loads(line)
                except Exception:
                    continue
                stype = step.get("type")
                if stype == "USER_INPUT":
                    flush()
                    text = self._clean_user_prompt(step.get("content", ""))
                    if text:
                        messages.append(
                            {
                                "id": f"step-{step.get('step_index')}",
                                "role": "user",
                                "text": text,
                                "createdAt": step.get("created_at"),
                                "stepIndex": step.get("step_index"),
                            }
                        )
                elif stype == "PLANNER_RESPONSE":
                    if cur_asst is None:
                        cur_asst = {
                            "id": f"step-{step.get('step_index')}",
                            "role": "assistant",
                            "model": step.get("model") or last_model,
                            "createdAt": step.get("created_at"),
                            "blocks": [],
                            "usage": {"input_tokens": 0, "output_tokens": 0, "cache_read_tokens": 0},
                        }
                    if step.get("model"):
                        last_model = step["model"]
                        cur_asst["model"] = last_model
                    if step.get("input_tokens"):
                        cur_asst["usage"]["input_tokens"] += int(step["input_tokens"])
                        total_in += int(step["input_tokens"])
                    if step.get("output_tokens"):
                        cur_asst["usage"]["output_tokens"] += int(step["output_tokens"])
                        total_out += int(step["output_tokens"])
                    if step.get("cache_read_tokens"):
                        cur_asst["usage"]["cache_read_tokens"] += int(step["cache_read_tokens"])
                    if step.get("thinking") and str(step["thinking"]).strip():
                        cur_asst["blocks"].append({"type": "thinking", "text": str(step["thinking"]), "stepIndex": step.get("step_index")})
                    for tc in step.get("tool_calls") or []:
                        tb = {
                            "type": "tool",
                            "name": tc.get("name") or "tool",
                            "args": normalize_tool_args(tc.get("args") or tc.get("parameters") or {}),
                            "output": "",
                            "status": "done",
                            "stepIndex": step.get("step_index"),
                        }
                        cur_asst["blocks"].append(tb)
                        pending_tools.append(tb)
                    txt = step.get("content") or step.get("response") or ""
                    if txt and str(txt).strip():
                        cur_asst["blocks"].append({"type": "text", "text": str(txt), "stepIndex": step.get("step_index")})
                elif stype == "GENERIC" and cur_asst is not None:
                    out = str(step.get("content") or "")
                    if len(out) > 16000:
                        out = out[:16000] + "\n... [output truncated]"
                    if pending_tools:
                        pending_tools.pop(0)["output"] = out
                    elif out.strip():
                        cur_asst["blocks"].append({"type": "tool", "name": "tool_output", "args": {}, "output": out, "status": "done"})
                elif stype == "CHECKPOINT":
                    flush()
                    messages.append({"id": f"step-{step.get('step_index')}", "role": "system", "text": "Context compacted (Checkpoint)"})
            flush()

        list_match = next((c for c in self.list_conversations(limit=500)["conversations"] if c["id"] == cid), None)
        return {
            "id": cid,
            "title": (list_match or {}).get("title") or meta.get("title") or f"Session {cid[:8]}",
            "cwd": (list_match or {}).get("cwd") or meta.get("cwd") or self.config.get("default_cwd", str(Path.home())),
            "model": last_model or meta.get("model") or self.config.get("default_model", ""),
            "pinned": bool(meta.get("pinned", False)),
            "isRunning": active_run is not None,
            "messages": messages,
            "artifacts": artifacts,
            "stats": {"messageCount": len(messages), "totalInputTokens": total_in, "totalOutputTokens": total_out},
        }

    def get_artifact(self, cid: str, name: str) -> Dict[str, Any]:
        if not CONVERSATION_ID_RE.match(cid):
            raise ValueError("Invalid conversation ID")
        safe = Path(name).name
        if not safe.endswith(".md") or ".." in safe:
            raise ValueError("Invalid artifact name")
        p = self._agy_data_dir() / "brain" / cid / safe
        if not p.exists():
            raise FileNotFoundError("Artifact không tồn tại.")
        return {"name": safe, "content": p.read_text(encoding="utf-8", errors="replace")}

    def update_conversation_meta(self, cid: str, patch: Dict[str, Any]) -> Dict[str, Any]:
        meta = load_meta()
        prev = meta["conversations"].get(cid, {})
        p = dict(patch or {})
        if "title" in p and not str(p.get("title") or "").strip():
            p.pop("title", None)
            prev.pop("title", None)
        prev.update(p)
        prev["updated_at"] = iso_now()
        meta["conversations"][cid] = prev
        save_meta(meta)
        list_match = next((c for c in self.list_conversations(limit=500)["conversations"] if c["id"] == cid), None)
        return {
            "conversation": prev,
            "title": (list_match or {}).get("title") or prev.get("title") or f"Session {cid[:8]}",
        }

    def delete_conversation(self, cid: str) -> Dict[str, Any]:
        if not CONVERSATION_ID_RE.match(cid):
            raise ValueError("Invalid conversation ID")
        self.stop_chat_run(conversation_id=cid)
        try:
            self._run_agy_sync(["conversations", "clean", "-y", cid], timeout=20)
        except Exception:
            if (self._agy_data_dir() / "conversations" / f"{cid}.db").exists():
                raise
        meta = load_meta()
        meta["conversations"].pop(cid, None)
        save_meta(meta)
        self.events.log("info", "delete_conversation", f"Đã xóa phiên {cid[:8]}")
        return {"deleted": True, "id": cid}

    def _kill_run_process_tree(self, proc: subprocess.Popen, force: bool = False) -> None:
        if proc.poll() is not None:
            return
        try:
            if IS_WINDOWS:
                subprocess.run(
                    ["taskkill", "/F" if force else "/T", "/T", "/PID", str(proc.pid)],
                    capture_output=True,
                    timeout=5,
                    **subprocess_hidden_kwargs(),
                )
            else:
                sig = signal.SIGKILL if force else signal.SIGTERM
                try:
                    pgid = os.getpgid(proc.pid)
                    os.killpg(pgid, sig)
                except Exception:
                    if force:
                        proc.kill()
                    else:
                        proc.terminate()
        except Exception:
            pass
        if force:
            for stream in (proc.stdout, proc.stderr):
                if stream:
                    try:
                        stream.close()
                    except Exception:
                        pass

    def start_chat_run(self, params: Dict[str, Any]) -> Dict[str, Any]:
        prompt = str(params.get("prompt") or "").strip()
        if not prompt:
            raise ValueError("Prompt không được để trống.")

        run_id = str(params.get("runId") or uuid.uuid4())
        conv_id = str(params.get("conversationId") or "").strip()
        custom_title = str(params.get("title") or "").strip()[:200]
        if conv_id and not CONVERSATION_ID_RE.match(conv_id):
            raise ValueError("conversationId không hợp lệ.")
        if conv_id and custom_title:
            self.update_conversation_meta(conv_id, {"title": custom_title})

        stale_to_kill: List[subprocess.Popen] = []
        with self._lock:
            for rid, r in list(self._active_runs.items()):
                if conv_id and r.get("conversationId") == conv_id:
                    existing_proc = r.get("proc")
                    if r.get("aborted") or r.get("finished") or (existing_proc is not None and existing_proc.poll() is not None):
                        self._active_runs.pop(rid, None)
                        if existing_proc is not None:
                            stale_to_kill.append(existing_proc)
                    else:
                        raise RuntimeError("Cuộc trò chuyện này đang chạy một lượt khác trên PC.")
        for sp in stale_to_kill:
            self._kill_run_process_tree(sp, force=True)

        cwd = str(params.get("cwd") or self.config.get("default_cwd") or str(Path.home()))
        cwd_path = Path(cwd).expanduser().resolve()
        if not cwd_path.is_dir():
            cwd_path = Path(self.config.get("default_cwd") or str(Path.home())).expanduser().resolve()

        model = str(params.get("model") or self.config.get("default_model") or "")
        mode = str(params.get("mode") or "dangerously-skip-permissions")
        effort = str(params.get("effort") or "")

        # Layer 2: Pre-check any media file paths referenced in prompt so AGY knows if a file is corrupted
        effective_prompt, precheck_bad = media_guard.build_prompt_media_guard(prompt, cwd=cwd_path)

        cmd = [self.config.get("agy_bin") or detect_agy_bin(), "-p", effective_prompt, "--output-format", "stream-json"]
        if conv_id:
            cmd += ["--conversation", conv_id]
        if model and re.match(r"^[a-zA-Z0-9._-]+$", model):
            cmd += ["--model", model]
        model_has_effort = bool(re.search(r"-(low|medium|high|xhigh|max)$", model, re.IGNORECASE))
        if effort in ALLOWED_EFFORTS and not model_has_effort:
            cmd += ["--effort", effort]
        eff_mode = mode if mode in ALLOWED_MODES else "dangerously-skip-permissions"
        if eff_mode == "dangerously-skip-permissions":
            cmd.append("--dangerously-skip-permissions")
        else:
            cmd += ["--mode", eff_mode]
        if params.get("disableSlashCommands"):
            cmd.append("--disable-slash-commands")

        base_lines = self._count_transcript_lines(conv_id) if conv_id else 0

        popen_extra = subprocess_hidden_kwargs()
        if not IS_WINDOWS:
            popen_extra["start_new_session"] = True

        proc = subprocess.Popen(
            cmd,
            cwd=str(cwd_path),
            env=self._agy_env(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            **popen_extra,
        )

        run_info: Dict[str, Any] = {
            "runId": run_id,
            "conversationId": conv_id or None,
            "proc": proc,
            "prompt": prompt,
            "cwd": str(cwd_path),
            "model": model,
            "startedAt": iso_now(),
            "baseTranscriptLines": base_lines,
            "aborted": False,
            "finished": False,
            "seq": 0,
            "events": [],
        }
        with self._lock:
            self._active_runs[run_id] = run_info

        self.events.log("info", "chat_start", f"AGY chạy trên {cwd_path.name}: \"{prompt[:65]}\"")
        if precheck_bad:
            summary = "; ".join(f"{Path(b['path']).name}: {b.get('reason')}" for b in precheck_bad[:3])
            self.events.log("warn", "media_guard", f"Phát hiện file hỏng trước khi chạy AGY: {summary}")
            self._record_and_emit_run_event(
                run_info,
                "media_guard_warning",
                {
                    "files": precheck_bad,
                    "message": "🛡️ Media Guard đã phát hiện file hỏng/rỗng và tự động báo trước cho AGY né read_file:\n"
                    + "\n".join(f"• {b['path']} — {b.get('reason')}" for b in precheck_bad[:5]),
                },
            )

        def pump() -> None:
            stderr_chunks: List[str] = []
            result_reaper_started = False
            live_read_paths: List[str] = []
            saw_media_400 = False

            def _record_live_read_path(su: Dict[str, Any]) -> None:
                if not isinstance(su, dict):
                    return
                tname = str(su.get("tool_name") or (su.get("tool_info") or {}).get("name") or "").lower()
                if "read_file" not in tname:
                    return
                raw_params = (su.get("tool_info") or {}).get("parameters") or su.get("parameters") or su.get("arguments")
                if isinstance(raw_params, str):
                    try:
                        raw_params = json.loads(raw_params)
                    except Exception:
                        raw_params = None
                if isinstance(raw_params, dict):
                    fp = raw_params.get("Path") or raw_params.get("path") or raw_params.get("file_path")
                    if fp and isinstance(fp, str) and fp not in live_read_paths:
                        live_read_paths.append(fp)

            def schedule_post_result_reap() -> None:
                nonlocal result_reaper_started
                if result_reaper_started:
                    return
                result_reaper_started = True

                def _reap_if_hung() -> None:
                    time.sleep(3.0)
                    if not run_info["finished"] and proc.poll() is None:
                        self._kill_run_process_tree(proc, force=True)

                threading.Thread(target=_reap_if_hung, daemon=True).start()

            def read_stderr() -> None:
                nonlocal saw_media_400
                if not proc.stderr:
                    return
                try:
                    for line in proc.stderr:
                        clean = strip_ansi(line)
                        stderr_chunks.append(clean)
                        if media_guard.is_media_400_error(clean):
                            saw_media_400 = True
                        if clean.strip():
                            self._record_and_emit_run_event(run_info, "stderr", {"text": clean})
                except Exception:
                    pass

            t_err = threading.Thread(target=read_stderr, daemon=True)
            t_err.start()

            try:
                if proc.stdout:
                    for raw_line in proc.stdout:
                        line = raw_line.strip()
                        if not line:
                            continue
                        if media_guard.is_media_400_error(line):
                            saw_media_400 = True
                        try:
                            parsed = json.loads(line)
                        except Exception:
                            self._record_and_emit_run_event(run_info, "log", {"line": line})
                            continue

                        cid = (
                            parsed.get("conversation_id")
                            or (parsed.get("step_update") or {}).get("conversation_id")
                            or (parsed.get("result") or {}).get("conversation_id")
                        )
                        if cid and not run_info["conversationId"]:
                            run_info["conversationId"] = cid
                            if custom_title:
                                self.update_conversation_meta(cid, {"title": custom_title})

                        ev_name = parsed.get("event") or "agy_event"
                        if ev_name == "step_update":
                            _record_live_read_path(parsed.get("step_update") or {})
                        self._record_and_emit_run_event(run_info, ev_name, parsed)
                        if ev_name == "result":
                            res_obj = parsed.get("result") or {}
                            res_status = str(res_obj.get("status") or "").upper()
                            if media_guard.is_media_400_error(str(res_obj.get("response") or "") or str(res_obj.get("error") or "")):
                                saw_media_400 = True
                            if res_status in ("INTERRUPTED", "CANCELLED"):
                                run_info["interrupted"] = True
                            schedule_post_result_reap()
            except Exception as e:
                if not run_info["aborted"]:
                    self._record_and_emit_run_event(run_info, "error", {"error": str(e)})
            finally:
                try:
                    exit_code = proc.wait(timeout=2)
                except Exception:
                    self._kill_run_process_tree(proc, force=True)
                    try:
                        exit_code = proc.wait(timeout=1)
                    except Exception:
                        exit_code = 130
                t_err.join(timeout=1.5)

                # Layer 3: Automatic post-mortem diagnosis when 400 media corrupted/empty error occurs
                if saw_media_400 and not run_info["aborted"]:
                    try:
                        diag = media_guard.diagnose_media_400(
                            self._agy_data_dir(),
                            run_info.get("conversationId") or "",
                            prompt=prompt,
                            cwd=cwd_path,
                            live_read_paths=live_read_paths,
                        )
                        self.events.log("warn", "media_guard_400", diag.get("message", "")[:260])
                        self._record_and_emit_run_event(run_info, "media_guard_diag", diag)
                    except Exception:
                        pass
                done_payload = {
                    "runId": run_id,
                    "conversationId": run_info["conversationId"],
                    "exitCode": exit_code,
                    "aborted": run_info["aborted"],
                    "interrupted": bool(run_info.get("interrupted")),
                    "stderr": "".join(stderr_chunks)[-2000:],
                }
                with self._lock:
                    if run_info["finished"]:
                        return
                    run_info["finished"] = True
                    run_info["finishedAtEpoch"] = time.time()
                    self._active_runs.pop(run_id, None)
                    self._recent_runs[run_id] = run_info
                self.events.log(
                    "info" if exit_code == 0 else "warn",
                    "chat_done",
                    f"AGY hoàn tất (exit {exit_code}{', đã dừng' if run_info['aborted'] else ''}{', interrupted' if run_info.get('interrupted') else ''})",
                )
                self._record_and_emit_run_event(run_info, "done", done_payload)

        threading.Thread(target=pump, daemon=True).start()
        return {"runId": run_id, "conversationId": conv_id or None, "startedAt": run_info["startedAt"]}

    def stop_chat_run(self, run_id: str = "", conversation_id: str = "") -> Dict[str, Any]:
        stopped = False
        with self._lock:
            targets = [
                r
                for rid, r in self._active_runs.items()
                if (run_id and rid == run_id) or (conversation_id and r.get("conversationId") == conversation_id)
            ]
        for r in targets:
            r["aborted"] = True
            proc = r["proc"]
            self._kill_run_process_tree(proc, force=False)
            stopped = True

            def _escalate_kill(target_run: Dict[str, Any], target_proc: subprocess.Popen) -> None:
                time.sleep(1.6)
                if not target_run.get("finished") and target_proc.poll() is None:
                    self._kill_run_process_tree(target_proc, force=True)

            threading.Thread(target=_escalate_kill, args=(r, proc), daemon=True).start()
        if stopped:
            self.events.log("warn", "chat_stop", "Đã dừng & giải phóng tiến trình AGY theo yêu cầu.")
        return {"stopped": stopped, "matched": len(targets)}

    def list_active_runs(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [
                {
                    "runId": r["runId"],
                    "conversationId": r["conversationId"],
                    "promptPreview": r["prompt"][:80],
                    "cwd": r["cwd"],
                    "model": r["model"],
                    "startedAt": r["startedAt"],
                }
                for r in self._active_runs.values()
            ]

    def active_run_count(self) -> int:
        with self._lock:
            return len(self._active_runs)

    def get_system_info(self) -> Dict[str, Any]:
        default_cwd = Path(self.config.get("default_cwd") or str(Path.home())).expanduser().resolve()
        workspaces = [{"name": f"{default_cwd.name or str(default_cwd)} (Default)", "path": str(default_cwd)}]
        try:
            for d in sorted(default_cwd.iterdir(), key=lambda x: x.name.lower()):
                if d.is_dir() and not d.name.startswith("."):
                    workspaces.append({"name": d.name, "path": str(d)})
                    if len(workspaces) >= 40:
                        break
        except Exception:
            pass

        disk = None
        try:
            usage = shutil.disk_usage(str(default_cwd))
            gb = 1024 ** 3
            disk = {
                "size": f"{usage.total / gb:.1f}G",
                "used": f"{usage.used / gb:.1f}G",
                "avail": f"{usage.free / gb:.1f}G",
                "usePercent": f"{round((usage.used / usage.total) * 100)}%",
                "mount": str(default_cwd.anchor or "/"),
            }
        except Exception:
            pass

        mem = self._get_memory_stats()
        return {
            "hostname": socket.gethostname(),
            "user": os.environ.get("USER") or os.environ.get("USERNAME") or "user",
            "platform": f"{platform.system()} {platform.release()} ({platform.machine()})",
            "nodeVersion": f"Python {platform.python_version()}",
            "uptimeSeconds": 0,
            "cpuCount": os.cpu_count() or 1,
            "loadAvg": list(os.getloadavg()) if hasattr(os, "getloadavg") else [0, 0, 0],
            "memory": mem,
            "disk": disk,
            "pm2": [],
            "workspaces": workspaces,
            "defaultCwd": str(default_cwd),
            "timestamp": iso_now(),
        }

    def _get_memory_stats(self) -> Dict[str, int]:
        # Pure stdlib memory info on Linux/macOS/Windows without requiring psutil
        try:
            if sys.platform.startswith("linux") and Path("/proc/meminfo").exists():
                info = {}
                for line in Path("/proc/meminfo").read_text().splitlines():
                    parts = line.split(":")
                    if len(parts) == 2:
                        info[parts[0].strip()] = int(parts[1].strip().split()[0])
                total_mb = info.get("MemTotal", 0) // 1024
                avail_mb = info.get("MemAvailable", info.get("MemFree", 0)) // 1024
                used_mb = max(0, total_mb - avail_mb)
                pct = round((used_mb / total_mb) * 100) if total_mb else 0
                return {"totalMB": total_mb, "usedMB": used_mb, "freeMB": avail_mb, "usedPercent": pct}
            if IS_WINDOWS:
                import ctypes

                class MEMORYSTATUSEX(ctypes.Structure):
                    _fields_ = [
                        ("dwLength", ctypes.c_ulong),
                        ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong),
                        ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong),
                        ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong),
                        ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                    ]

                stat = MEMORYSTATUSEX()
                stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
                ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
                total_mb = stat.ullTotalPhys // (1024 * 1024)
                free_mb = stat.ullAvailPhys // (1024 * 1024)
                return {
                    "totalMB": int(total_mb),
                    "usedMB": int(total_mb - free_mb),
                    "freeMB": int(free_mb),
                    "usedPercent": int(stat.dwMemoryLoad),
                }
        except Exception:
            pass
        return {"totalMB": 0, "usedMB": 0, "freeMB": 0, "usedPercent": 0}

    def exec_shell(self, command: str, cwd: str = "") -> Dict[str, Any]:
        cmd_str = str(command or "").strip()
        if not cmd_str:
            raise ValueError("Lệnh không được để trống.")
        work_dir = Path(cwd or self.config.get("default_cwd") or str(Path.home())).expanduser().resolve()
        if not work_dir.is_dir():
            work_dir = Path.home()

        t0 = time.time()
        if IS_WINDOWS:
            args = ["powershell", "-NoProfile", "-NonInteractive", "-Command", cmd_str]
        else:
            shell_bin = "/bin/bash" if Path("/bin/bash").exists() else "/bin/sh"
            args = [shell_bin, "-lc", cmd_str]

        try:
            proc = subprocess.run(
                args,
                cwd=str(work_dir),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=60,
                **subprocess_hidden_kwargs(),
            )
            dur = int((time.time() - t0) * 1000)
            self.events.log("info", "shell_exec", f"$ {cmd_str[:80]} (exit {proc.returncode}, {dur}ms)")
            return {
                "command": cmd_str,
                "cwd": str(work_dir),
                "exitCode": proc.returncode,
                "killed": False,
                "stdout": proc.stdout[:200000],
                "stderr": proc.stderr[:100000],
                "durationMs": dur,
            }
        except subprocess.TimeoutExpired:
            dur = int((time.time() - t0) * 1000)
            self.events.log("warn", "shell_timeout", f"$ {cmd_str[:80]} (timeout)")
            return {
                "command": cmd_str,
                "cwd": str(work_dir),
                "exitCode": 124,
                "killed": True,
                "stdout": "",
                "stderr": "Command timed out after 60s.",
                "durationMs": dur,
            }

    def list_files(self, dir_path: str = "") -> Dict[str, Any]:
        target = Path(dir_path or self.config.get("default_cwd") or str(Path.home())).expanduser().resolve()
        if not target.exists() or not target.is_dir():
            raise ValueError(f"Thư mục không tồn tại: {target}")
        entries = []
        for entry in target.iterdir():
            try:
                st = entry.stat()
                entries.append(
                    {
                        "name": entry.name,
                        "path": str(entry),
                        "isDir": entry.is_dir(),
                        "size": st.st_size,
                        "mtime": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat().replace("+00:00", "Z"),
                    }
                )
            except Exception:
                continue
        entries.sort(key=lambda e: (not e["isDir"], e["name"].lower()))
        return {"path": str(target), "parent": str(target.parent), "entries": entries[:500]}

    def read_file_preview(self, file_path: str) -> Dict[str, Any]:
        target = Path(file_path or "").expanduser().resolve()
        if not target.exists() or not target.is_file():
            raise ValueError("File không tồn tại.")
        max_bytes = 256 * 1024
        size = target.stat().st_size
        with target.open("rb") as f:
            raw = f.read(max_bytes)
        return {
            "path": str(target),
            "size": size,
            "truncated": size > max_bytes,
            "content": raw.decode("utf-8", errors="replace"),
        }

    def write_file_content(self, file_path: str, content: str) -> Dict[str, Any]:
        target = Path(file_path or "").expanduser().resolve()
        data = str(content if content is not None else "")
        if len(data.encode("utf-8")) > 4 * 1024 * 1024:
            raise ValueError("Nội dung vượt quá giới hạn chỉnh sửa 4MB.")
        if not target.parent.exists():
            raise ValueError(f"Thư mục cha không tồn tại: {target.parent}")
        target.write_text(data, encoding="utf-8")
        self.events.log("info", "file_save", f"Đã lưu file: {target.name}")
        return {"path": str(target), "size": target.stat().st_size, "savedAt": iso_now()}

    def upload_file(self, target_dir: str, filename: str, data_base64: str, is_chat_attachment: bool = False) -> Dict[str, Any]:
        raw_b64 = re.sub(r"^data:[^;]+;base64,", "", str(data_base64 or ""))
        if not raw_b64:
            raise ValueError("Dữ liệu file trống.")
        buf = base64.b64decode(raw_b64)
        if len(buf) > 15 * 1024 * 1024:
            raise ValueError("File vượt quá giới hạn 15MB.")
        safe = re.sub(r"[^\w.\-() ]+", "_", Path(str(filename or "upload.bin")).name).strip()[:120] or "upload.bin"
        dest_dir = Path(target_dir or self.config.get("default_cwd") or str(Path.home())).expanduser().resolve()
        if is_chat_attachment:
            cand = dest_dir / ".myai-uploads"
            try:
                cand.mkdir(parents=True, exist_ok=True)
                dest_dir = cand
            except Exception:
                dest_dir = APP_DIR / "uploads"
                dest_dir.mkdir(parents=True, exist_ok=True)
            final_name = f"{int(time.time() * 1000)}-{safe}"
        else:
            if not dest_dir.exists() or not dest_dir.is_dir():
                raise ValueError(f"Thư mục đích không tồn tại: {dest_dir}")
            final_name = safe
        out_path = dest_dir / final_name
        out_path.write_bytes(buf)
        self.events.log("info", "file_upload", f"Nhận file {final_name} ({len(buf)} bytes)")
        res = {"path": str(out_path), "filename": final_name, "size": len(buf), "savedAt": iso_now()}
        if is_chat_attachment:
            media_check = media_guard.inspect_bytes(buf, final_name)
            res["mediaCheck"] = media_check
            if not media_check.get("ok", True):
                self.events.log("warn", "media_guard_upload", f"File đính kèm lỗi: {final_name} — {media_check.get('reason')}")
        return res

    def download_file(self, file_path: str) -> Dict[str, Any]:
        target = Path(file_path or "").expanduser().resolve()
        if not target.exists() or not target.is_file():
            raise ValueError("File không tồn tại.")
        size = target.stat().st_size
        if size > 15 * 1024 * 1024:
            raise ValueError("File lớn hơn 15MB (giới hạn tải qua WebSocket tunnel).")
        raw = target.read_bytes()
        self.events.log("info", "file_download", f"Gửi file tải về: {target.name} ({size} bytes)")
        return {
            "path": str(target),
            "filename": target.name,
            "size": size,
            "dataBase64": base64.b64encode(raw).decode("ascii"),
        }

    def mkdir_path(self, target_dir: str, name: str) -> Dict[str, Any]:
        clean = str(name or "").strip()
        if not clean or clean in (".", "..") or "/" in clean or "\\" in clean or len(clean) > 200:
            raise ValueError("Tên thư mục không hợp lệ.")
        parent = Path(target_dir or self.config.get("default_cwd") or str(Path.home())).expanduser().resolve()
        if not parent.exists() or not parent.is_dir():
            raise ValueError(f"Thư mục cha không tồn tại: {parent}")
        dest = parent / clean
        if dest.exists():
            raise ValueError(f"Đã tồn tại: {clean}")
        dest.mkdir(parents=False, exist_ok=False)
        self.events.log("info", "file_mkdir", f"Tạo thư mục: {dest.name}")
        return {"path": str(dest), "name": clean, "isDir": True, "createdAt": iso_now()}

    def create_file(self, target_dir: str, name: str, content: str = "") -> Dict[str, Any]:
        clean = str(name or "").strip()
        if not clean or clean in (".", "..") or "/" in clean or "\\" in clean or len(clean) > 200:
            raise ValueError("Tên file không hợp lệ.")
        parent = Path(target_dir or self.config.get("default_cwd") or str(Path.home())).expanduser().resolve()
        if not parent.exists() or not parent.is_dir():
            raise ValueError(f"Thư mục cha không tồn tại: {parent}")
        dest = parent / clean
        if dest.exists():
            raise ValueError(f"File đã tồn tại: {clean}")
        dest.write_text(str(content or ""), encoding="utf-8")
        self.events.log("info", "file_create", f"Tạo file mới: {dest.name}")
        return {"path": str(dest), "name": clean, "size": dest.stat().st_size, "createdAt": iso_now()}

    def rename_path(self, old_path: str, new_path: str) -> Dict[str, Any]:
        src = Path(old_path or "").expanduser().resolve()
        dst = Path(new_path or "").expanduser().resolve()
        if not src.exists():
            raise ValueError(f"Không tìm thấy: {src}")
        if dst.exists():
            raise ValueError(f"Đích đến đã tồn tại: {dst}")
        if not dst.parent.exists():
            raise ValueError(f"Thư mục đích không tồn tại: {dst.parent}")
        src.rename(dst)
        self.events.log("info", "file_rename", f"Đổi tên: {src.name} -> {dst.name}")
        return {"oldPath": str(src), "newPath": str(dst), "name": dst.name}

    def delete_path(self, target_path: str) -> Dict[str, Any]:
        target = Path(target_path or "").expanduser().resolve()
        if len(target.parts) <= 2 or target == Path.home().resolve():
            raise ValueError(f"Từ chối xóa đường dẫn hệ thống quan trọng: {target}")
        if not target.exists():
            raise ValueError(f"Không tìm thấy: {target}")
        if target.is_dir():
            shutil.rmtree(target)
        else:
            target.unlink()
        self.events.log("warn", "file_delete", f"Đã xóa: {target.name}")
        return {"deleted": str(target)}

    def search_files(self, root_dir: str, query: str) -> Dict[str, Any]:
        base = Path(root_dir or self.config.get("default_cwd") or str(Path.home())).expanduser().resolve()
        q = str(query or "").strip().lower()
        if not q:
            return {"root": str(base), "query": "", "results": []}
        if not base.exists() or not base.is_dir():
            raise ValueError(f"Thư mục không tồn tại: {base}")
        skip = {"node_modules", ".git", "vendor", "__pycache__", ".venv", "dist", ".cache"}
        results = []
        queue = [(base, 0)]
        scanned = 0
        while queue and len(results) < 150 and scanned < 600:
            cur, depth = queue.pop(0)
            scanned += 1
            try:
                items = list(cur.iterdir())
            except Exception:
                continue
            for entry in items:
                is_dir = entry.is_dir()
                if q in entry.name.lower():
                    try:
                        st = entry.stat()
                        size = st.st_size
                        mtime = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat().replace("+00:00", "Z")
                    except Exception:
                        size, mtime = 0, None
                    results.append(
                        {
                            "name": entry.name,
                            "path": str(entry),
                            "relPath": str(entry.relative_to(base)),
                            "isDir": is_dir,
                            "size": size,
                            "mtime": mtime,
                        }
                    )
                    if len(results) >= 150:
                        break
                if is_dir and depth < 6 and entry.name not in skip:
                    queue.append((entry, depth + 1))
        return {"root": str(base), "query": q, "results": results, "truncated": len(results) >= 150 or scanned >= 600}

    # --- Extended v1.3.0 Capabilities ---

    def self_update(self, force: bool = False) -> Dict[str, Any]:
        return agent_ext.perform_self_update(
            current_version=AGENT_VERSION,
            releases_api_url=GITHUB_RELEASES_API,
            events=self.events,
            parse_semver_fn=_parse_semver,
            force=force,
        )

    def upload_file_chunk(self, params: Dict[str, Any]) -> Dict[str, Any]:
        return self.transfer_mgr.upload_chunk(
            upload_id=str(params.get("uploadId") or ""),
            target_dir=str(params.get("targetDir") or ""),
            filename=str(params.get("filename") or "upload.bin"),
            chunk_index=int(params.get("chunkIndex") or 0),
            total_chunks=int(params.get("totalChunks") or 1),
            data_base64=str(params.get("dataBase64") or ""),
            default_cwd=str(self.config.get("default_cwd") or Path.home()),
            is_chat_attachment=bool(params.get("isChatAttachment")),
        )

    def read_file_chunk(self, file_path: str, offset: int = 0, length: int = 1048576) -> Dict[str, Any]:
        return self.transfer_mgr.read_chunk(file_path, offset=offset, length=length)

    def create_folder_zip(self, dir_path: str) -> Dict[str, Any]:
        return self.transfer_mgr.create_folder_zip(dir_path)

    def cleanup_temp_file(self, temp_path: str) -> Dict[str, Any]:
        return self.transfer_mgr.cleanup_temp(temp_path)

    def git_status(self, cwd: str = "") -> Dict[str, Any]:
        return agent_ext.git_status(cwd or str(self.config.get("default_cwd") or Path.home()))

    def git_diff(self, cwd: str = "", file_path: str = "") -> Dict[str, Any]:
        return agent_ext.git_diff(cwd or str(self.config.get("default_cwd") or Path.home()), file_path)

    def git_commit(self, cwd: str, message: str, files: Optional[List[str]] = None, push: bool = False) -> Dict[str, Any]:
        res = agent_ext.git_commit(cwd or str(self.config.get("default_cwd") or Path.home()), message, files=files, push=push)
        self.events.log("info", "git_commit", f"Git commit{' + push' if push else ''}: {message[:70]}")
        return res

    def git_discard(self, cwd: str, file_path: str) -> Dict[str, Any]:
        res = agent_ext.git_discard(cwd or str(self.config.get("default_cwd") or Path.home()), file_path)
        self.events.log("warn", "git_discard", f"Hoàn tác thay đổi file: {file_path}")
        return res

    def pty_open(self, session_id: str, cwd: str = "", cols: int = 100, rows: int = 28) -> Dict[str, Any]:
        return self.pty_mgr.open_session(session_id, cwd or str(self.config.get("default_cwd") or Path.home()), cols=cols, rows=rows)

    def pty_write(self, session_id: str, data_base64: str) -> Dict[str, Any]:
        return self.pty_mgr.write_input(session_id, data_base64)

    def pty_resize(self, session_id: str, cols: int, rows: int) -> Dict[str, Any]:
        return self.pty_mgr.resize_session(session_id, cols, rows)

    def pty_close(self, session_id: str) -> Dict[str, Any]:
        return self.pty_mgr.close_session(session_id)

    def get_shell_history(self, limit: int = 200) -> Dict[str, Any]:
        return agent_ext.get_shell_history(limit=limit)

    def proxy_local_http(self, params: Dict[str, Any]) -> Dict[str, Any]:
        return agent_ext.proxy_local_http(
            port=int(params.get("port") or 0),
            method=str(params.get("method") or "GET"),
            path_with_query=str(params.get("path") or "/"),
            headers=params.get("headers") if isinstance(params.get("headers"), dict) else {},
            body_base64=str(params.get("bodyBase64") or ""),
        )


def _parse_semver(tag: str) -> tuple:
    nums = [int(x) for x in re.findall(r"\d+", str(tag or ""))[:3]]
    while len(nums) < 3:
        nums.append(0)
    return tuple(nums)


_UPDATE_CACHE: Dict[str, Any] = {"data": None, "expires": 0.0}


def check_for_updates(force: bool = False) -> Dict[str, Any]:
    now = time.time()
    if not force and _UPDATE_CACHE["data"] and _UPDATE_CACHE["expires"] > now:
        return _UPDATE_CACHE["data"]

    result = {
        "currentVersion": f"v{AGENT_VERSION}",
        "latestVersion": f"v{AGENT_VERSION}",
        "hasUpdate": False,
        "releaseUrl": GITHUB_RELEASES_PAGE,
        "publishedAt": "",
        "error": None,
    }
    try:
        req = urllib.request.Request(
            GITHUB_RELEASES_API,
            headers={"Accept": "application/vnd.github+json", "User-Agent": f"MyAI-Agent/{AGENT_VERSION}"},
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        tag = str(data.get("tag_name") or "").strip()
        if tag:
            result["latestVersion"] = tag
            result["releaseUrl"] = str(data.get("html_url") or GITHUB_RELEASES_PAGE)
            result["publishedAt"] = str(data.get("published_at") or "")
            result["hasUpdate"] = _parse_semver(tag) > _parse_semver(AGENT_VERSION)
    except Exception as e:
        result["error"] = str(e)

    _UPDATE_CACHE["data"] = result
    _UPDATE_CACHE["expires"] = now + 1800
    return result
