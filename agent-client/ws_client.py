#!/usr/bin/env python3
"""
Resilient async WebSocket tunnel client connecting a PC Agent (Win/Mac/Linux)
to the MyAI Web Portal Hub (/agent/ws).
"""

from __future__ import annotations

import asyncio
import json
import os
import platform
import random
import socket
import ssl
import threading
from typing import Any, Callable, Dict, Optional

import websockets

from agent_core import AGENT_VERSION, AgentRuntime, EventLogger, check_for_updates


class AgentWebSocketClient:
    def __init__(
        self,
        runtime: AgentRuntime,
        events: EventLogger,
        on_status_change: Optional[Callable[[str, str], None]] = None,
    ) -> None:
        self.runtime = runtime
        self.events = events
        self.on_status_change = on_status_change

        self.status = "offline"
        self.status_detail = "Đang khởi tạo..."
        self.agent_id: Optional[str] = None
        self.owner_username: Optional[str] = None

        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._ws: Any = None
        self._stop_event = threading.Event()
        self._reconnect_event: Optional[asyncio.Event] = None
        self._thread: Optional[threading.Thread] = None

        self.runtime.set_run_event_sink(self._push_run_event_threadsafe)
        self.runtime.set_pty_event_sink(self._push_pty_event_threadsafe)

    def _set_status(self, status: str, detail: str) -> None:
        self.status = status
        self.status_detail = detail
        if self.on_status_change:
            try:
                self.on_status_change(status, detail)
            except Exception:
                pass

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run_loop, name="myai-ws", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._loop and self._ws:
            asyncio.run_coroutine_threadsafe(self._close_ws(), self._loop)
        if self._loop and self._reconnect_event:
            self._loop.call_soon_threadsafe(self._reconnect_event.set)

    def request_reconnect(self) -> None:
        self.events.log("info", "reconnect", "Yêu cầu kết nối lại tới server...")
        if self._loop and self._ws:
            asyncio.run_coroutine_threadsafe(self._close_ws(), self._loop)
        if self._loop and self._reconnect_event:
            self._loop.call_soon_threadsafe(self._reconnect_event.set)

    async def _close_ws(self) -> None:
        try:
            if self._ws:
                await self._ws.close()
        except Exception:
            pass

    def _push_run_event_threadsafe(self, run_id: str, seq: int, event_name: str, payload: Dict[str, Any]) -> None:
        # Update tray status regardless of WS state (agy runs independently of network!)
        busy = self.runtime.active_run_count() > 0
        if self.status in ("online", "busy"):
            self._set_status(
                "busy" if busy else "online",
                "Đang thực thi AGY..." if busy else f"Online ({self.owner_username or ''})",
            )
        if not self._loop or not self._ws:
            # Event is safely buffered in runtime.events and will auto-replay upon reconnect!
            return
        frame = {"type": "run_event", "runId": run_id, "seq": seq, "event": event_name, "payload": payload}
        try:
            asyncio.run_coroutine_threadsafe(self._safe_send(frame), self._loop)
        except Exception:
            pass

    def _push_pty_event_threadsafe(self, session_id: str, event_name: str, payload: Dict[str, Any]) -> None:
        if not self._loop or not self._ws:
            return
        frame = {"type": "pty_event", "sessionId": session_id, "event": event_name, "payload": payload}
        try:
            asyncio.run_coroutine_threadsafe(self._safe_send(frame), self._loop)
        except Exception:
            pass

    async def _safe_send(self, obj: Dict[str, Any]) -> None:
        ws = self._ws
        if not ws:
            return
        try:
            await ws.send(json.dumps(obj, ensure_ascii=False))
        except Exception:
            pass

    def _run_loop(self) -> None:
        self._loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self._loop)
        self._reconnect_event = asyncio.Event()
        try:
            self._loop.run_until_complete(self._main_loop())
        finally:
            self._loop.close()

    async def _main_loop(self) -> None:
        backoff = 2
        while not self._stop_event.is_set():
            cfg = self.runtime.config
            agent_key = str(cfg.get("agent_key") or "").strip()
            server_url = str(cfg.get("server_url") or "").strip()

            if not agent_key or not server_url:
                self._set_status("unpaired", "Chưa ghép nối — mở Dashboard để nhập Key hoặc đăng nhập")
                self._reconnect_event.clear()
                try:
                    await asyncio.wait_for(self._reconnect_event.wait(), timeout=5.0)
                except asyncio.TimeoutError:
                    pass
                continue

            self._set_status("connecting", f"Đang kết nối tới {server_url}...")
            try:
                ssl_ctx = ssl.create_default_context() if server_url.startswith("wss://") else None
                async with websockets.connect(
                    server_url,
                    ssl=ssl_ctx,
                    max_size=24 * 1024 * 1024,
                    open_timeout=15,
                    ping_interval=15,
                    ping_timeout=20,
                    close_timeout=5,
                ) as ws:
                    self._ws = ws
                    await self._handle_session(ws, cfg)
                    backoff = 2
            except Exception as e:
                busy_note = " (AGY vẫn đang chạy nền trên máy)" if self.runtime.active_run_count() > 0 else ""
                self.events.log("warn", "ws_disconnect", f"Mất kết nối ({e}){busy_note}. Tự kết nối lại sau {backoff}s...")
                self._set_status("offline", f"Đang tự nối lại sau {backoff}s{busy_note}")
            finally:
                self._ws = None

            if self._stop_event.is_set():
                break

            self._reconnect_event.clear()
            delay = float(backoff) + random.uniform(0.0, 0.8)
            try:
                await asyncio.wait_for(self._reconnect_event.wait(), timeout=delay)
                backoff = 2
            except asyncio.TimeoutError:
                backoff = min(backoff * 2, 30)

    async def _handle_session(self, ws: Any, cfg: Dict[str, Any]) -> None:
        runs_snapshot = self.runtime.get_runs_for_reconnect()
        hello = {
            "type": "hello",
            "agentKey": cfg.get("agent_key"),
            "name": cfg.get("agent_name") or socket.gethostname(),
            "hostname": socket.gethostname(),
            "platform": platform.system().lower(),
            "arch": platform.machine(),
            "osRelease": platform.release(),
            "user": os.environ.get("USER") or os.environ.get("USERNAME") or "user",
            "defaultCwd": cfg.get("default_cwd") or "",
            "agentVersion": AGENT_VERSION,
            "agyVersion": await asyncio.to_thread(self.runtime.get_agy_version),
            "activeRuns": [
                {
                    "runId": r["runId"],
                    "conversationId": r.get("conversationId"),
                    "prompt": r.get("prompt", ""),
                    "cwd": r.get("cwd", ""),
                    "model": r.get("model", ""),
                    "startedAt": r.get("startedAt"),
                    "finished": r.get("finished", False),
                }
                for r in runs_snapshot
            ],
        }
        await ws.send(json.dumps(hello, ensure_ascii=False))

        # Wait for welcome or auth_error
        first_raw = await asyncio.wait_for(ws.recv(), timeout=12.0)
        first = json.loads(first_raw)
        if first.get("type") == "auth_error":
            err = first.get("error") or "Xác thực thất bại."
            self.events.log("error", "auth_error", err)
            self._set_status("offline", f"Lỗi xác thực: {err}")
            return
        if first.get("type") != "welcome":
            raise RuntimeError(f"Unexpected handshake response: {first}")

        self.agent_id = first.get("agentId")
        self.owner_username = first.get("ownerUsername")
        self.events.log(
            "info",
            "connected",
            f"Đã kết nối thành công tới Web Portal (Agent: {self.agent_id}, User: {self.owner_username})",
        )
        busy = self.runtime.active_run_count() > 0
        self._set_status(
            "busy" if busy else "online",
            "Đang thực thi AGY..." if busy else f"Online ({self.owner_username})",
        )

        # Seamless replay of any events buffered while offline (or after server restart!)
        server_run_seqs = first.get("activeRunSeqs") or {}
        replayed_count = 0
        for r in self.runtime.get_runs_for_reconnect():
            rid = r["runId"]
            last_acked = int(server_run_seqs.get(rid, 0) or 0)
            # Replay if run is still active OR server already knew about it (meaning it finished while offline!)
            if (not r["finished"]) or (rid in server_run_seqs):
                for ev in r.get("events", []):
                    ev_seq = int(ev.get("seq", 0))
                    if ev_seq > last_acked:
                        await self._safe_send(
                            {
                                "type": "run_event",
                                "runId": rid,
                                "seq": ev_seq,
                                "event": ev["event"],
                                "payload": ev["payload"],
                            }
                        )
                        replayed_count += 1
        if replayed_count > 0:
            self.events.log("info", "replay", f"Đã đồng bộ lại {replayed_count} sự kiện AGY phát sinh khi mất kết nối.")

        hb_task = asyncio.create_task(self._heartbeat_loop(ws))
        try:
            async for raw in ws:
                try:
                    msg = json.loads(raw)
                except Exception:
                    continue
                if msg.get("type") == "rpc_req":
                    asyncio.create_task(self._dispatch_rpc(ws, msg))
                elif msg.get("type") == "mcp_sync":
                    self.runtime.set_extended_mcp_enabled(bool(msg.get("enabled")))
                elif msg.get("type") == "auth_error":
                    err_txt = msg.get("error") or "Key revoked"
                    self.events.log("error", "auth_error", err_txt)
                    if "thu hồi" in err_txt.lower() or "revoked" in err_txt.lower():
                        self.runtime.remove_extended_mcp()
                    break
        finally:
            hb_task.cancel()

    async def _heartbeat_loop(self, ws: Any) -> None:
        while True:
            await asyncio.sleep(20)
            mem = self.runtime._get_memory_stats()
            await self._safe_send(
                {
                    "type": "heartbeat",
                    "metrics": {
                        "memoryPercent": mem.get("usedPercent", 0),
                        "activeRuns": self.runtime.active_run_count(),
                    },
                }
            )

    async def _dispatch_rpc(self, ws: Any, msg: Dict[str, Any]) -> None:
        req_id = msg.get("reqId")
        method = str(msg.get("method") or "")
        params = msg.get("params") or {}
        try:
            data = await asyncio.to_thread(self._execute_rpc_sync, method, params)
            await self._safe_send({"type": "rpc_res", "reqId": req_id, "ok": True, "data": data})
        except Exception as e:
            self.events.log("error", f"rpc:{method}", str(e))
            await self._safe_send({"type": "rpc_res", "reqId": req_id, "ok": False, "error": str(e)})

    def _execute_rpc_sync(self, method: str, params: Dict[str, Any]) -> Any:
        rt = self.runtime
        if method == "get_models":
            return rt.get_models(force_refresh=bool(params.get("forceRefresh")))
        if method == "get_usage":
            return rt.get_usage()
        if method == "list_conversations":
            return rt.list_conversations(q=str(params.get("q") or ""), limit=int(params.get("limit") or 100))
        if method == "get_transcript":
            return rt.get_transcript(str(params.get("conversationId") or ""))
        if method == "get_artifact":
            return rt.get_artifact(str(params.get("conversationId") or ""), str(params.get("name") or ""))
        if method == "update_conversation_meta":
            return rt.update_conversation_meta(str(params.get("conversationId") or ""), params.get("patch") or {})
        if method == "delete_conversation":
            return rt.delete_conversation(str(params.get("conversationId") or ""))
        if method == "start_chat_run":
            res = rt.start_chat_run(params)
            self._set_status("busy", "Đang thực thi AGY...")
            return res
        if method == "stop_chat_run":
            return rt.stop_chat_run(
                run_id=str(params.get("runId") or ""),
                conversation_id=str(params.get("conversationId") or ""),
            )
        if method == "list_active_runs":
            return {"activeRuns": rt.list_active_runs()}
        if method == "get_system_info":
            return rt.get_system_info()
        if method == "exec_shell":
            return rt.exec_shell(str(params.get("command") or ""), str(params.get("cwd") or ""))
        if method == "list_files":
            return rt.list_files(str(params.get("path") or ""))
        if method == "read_file_preview":
            return rt.read_file_preview(str(params.get("path") or ""))
        if method == "write_file_content":
            return rt.write_file_content(str(params.get("path") or ""), str(params.get("content") or ""))
        if method == "upload_file":
            return rt.upload_file(
                str(params.get("targetDir") or ""),
                str(params.get("filename") or "upload.bin"),
                str(params.get("dataBase64") or ""),
                bool(params.get("isChatAttachment")),
            )
        if method == "download_file":
            return rt.download_file(str(params.get("path") or ""))
        if method == "mkdir_path":
            return rt.mkdir_path(str(params.get("dir") or ""), str(params.get("name") or ""))
        if method == "create_file":
            return rt.create_file(str(params.get("dir") or ""), str(params.get("name") or ""), str(params.get("content") or ""))
        if method == "rename_path":
            return rt.rename_path(str(params.get("oldPath") or ""), str(params.get("newPath") or ""))
        if method == "delete_path":
            return rt.delete_path(str(params.get("path") or ""))
        if method == "search_files":
            return rt.search_files(str(params.get("dir") or ""), str(params.get("q") or ""))
        if method == "get_event_logs":
            return {"events": self.events.get_recent(int(params.get("limit") or 120))}
        if method == "check_update":
            return check_for_updates(force=bool(params.get("force")))
        if method == "self_update":
            return rt.self_update(force=bool(params.get("force")))
        if method == "upload_file_chunk":
            return rt.upload_file_chunk(params)
        if method == "read_file_chunk":
            return rt.read_file_chunk(
                str(params.get("path") or ""),
                offset=int(params.get("offset") or 0),
                length=int(params.get("length") or 1048576),
            )
        if method == "create_folder_zip":
            return rt.create_folder_zip(str(params.get("path") or ""))
        if method == "cleanup_temp_file":
            return rt.cleanup_temp_file(str(params.get("path") or ""))
        if method == "git_status":
            return rt.git_status(str(params.get("cwd") or ""))
        if method == "git_diff":
            return rt.git_diff(str(params.get("cwd") or ""), str(params.get("path") or ""))
        if method == "git_commit":
            return rt.git_commit(
                str(params.get("cwd") or ""),
                str(params.get("message") or ""),
                files=params.get("files") if isinstance(params.get("files"), list) else None,
                push=bool(params.get("push")),
            )
        if method == "git_discard":
            return rt.git_discard(str(params.get("cwd") or ""), str(params.get("path") or ""))
        if method == "pty_open":
            return rt.pty_open(
                str(params.get("sessionId") or ""),
                str(params.get("cwd") or ""),
                cols=int(params.get("cols") or 100),
                rows=int(params.get("rows") or 28),
            )
        if method == "pty_write":
            return rt.pty_write(str(params.get("sessionId") or ""), str(params.get("dataBase64") or ""))
        if method == "pty_resize":
            return rt.pty_resize(
                str(params.get("sessionId") or ""),
                cols=int(params.get("cols") or 100),
                rows=int(params.get("rows") or 28),
            )
        if method == "pty_close":
            return rt.pty_close(str(params.get("sessionId") or ""))
        if method == "get_shell_history":
            return rt.get_shell_history(limit=int(params.get("limit") or 200))
        if method == "proxy_http":
            return rt.proxy_local_http(params)
        raise ValueError(f"Unsupported RPC method: {method}")
