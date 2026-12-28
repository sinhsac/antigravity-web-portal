#!/usr/bin/env python3
"""
Built-in hardened local Web Dashboard (127.0.0.1:43120) for MyAI PC Agent.
Protected against DNS Rebinding & CSRF via Host/Origin verification, random X-Local-Token,
and masked secret keys (`agyk_...`). Supports 1-Click Self-Update (SHA-256 verified).
"""

from __future__ import annotations

import hmac
import json
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict

import agent_ext
import autostart
from agent_core import (
    AGENT_VERSION,
    EVENT_LOG_FILE,
    AgentRuntime,
    EventLogger,
    check_for_updates,
    pair_with_portal,
    save_config,
)
from ws_client import AgentWebSocketClient

HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>MyAI PC Agent — Systray Dashboard & Event Logs</title>
<style>
  :root {
    --bg:#f4f7fb; --card:#fff; --border:#e2e8f0; --text:#0f172a; --muted:#64748b;
    --primary:#2563eb; --green:#16a34a; --amber:#d97706; --red:#dc2626;
  }
  * { box-sizing:border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,sans-serif; background:var(--bg); color:var(--text); padding:18px; }
  .wrap { max-width:920px; margin:0 auto; display:flex; flex-direction:column; gap:14px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:16px 18px; box-shadow:0 1px 3px rgba(15,23,42,.05); }
  .top { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
  .brand { display:flex; align-items:center; gap:12px; }
  .logo { width:40px; height:40px; border-radius:12px; background:linear-gradient(135deg,#2563eb,#06b6d4); color:#fff; font-weight:800; display:flex; align-items:center; justify-content:center; }
  h1 { margin:0; font-size:17px; }
  h2 { margin:0 0 10px; font-size:14.5px; }
  .muted { color:var(--muted); font-size:12.5px; }
  .pill { display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border-radius:99px; font-size:12px; font-weight:600; }
  .st-online { background:rgba(22,163,74,.12); color:#15803d; }
  .st-busy { background:rgba(2,132,199,.12); color:#0369a1; }
  .st-connecting { background:rgba(217,119,6,.12); color:#b45309; }
  .st-offline, .st-unpaired { background:rgba(220,38,38,.1); color:#b91c1c; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:14px; }
  .field { display:flex; flex-direction:column; gap:4px; margin-bottom:10px; font-size:12.5px; font-weight:600; color:#334155; }
  input { padding:8px 10px; border:1px solid #cbd5e1; border-radius:8px; font-size:13.5px; font-family:inherit; outline:none; }
  input:focus { border-color:var(--primary); }
  .btn { border:1px solid transparent; border-radius:8px; padding:8px 13px; font-size:13px; font-weight:600; cursor:pointer; }
  .btn:disabled { opacity:.6; cursor:not-allowed; }
  .btn-primary { background:var(--primary); color:#fff; }
  .btn-secondary { background:#f1f5f9; color:var(--text); border-color:#cbd5e1; }
  .row { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
  .msg { margin-top:8px; font-size:12.5px; padding:8px 10px; border-radius:8px; display:none; }
  .msg.ok { display:block; background:rgba(22,163,74,.1); color:#15803d; }
  .msg.err { display:block; background:rgba(220,38,38,.1); color:#b91c1c; }
  .logs { max-height:360px; overflow-y:auto; display:flex; flex-direction:column; gap:6px; font-family:ui-monospace,Menlo,Consolas,monospace; font-size:12px; }
  .log-item { padding:7px 9px; border:1px solid var(--border); border-radius:8px; background:#f8fafc; display:flex; gap:8px; align-items:flex-start; }
  .lvl { font-size:10.5px; font-weight:700; padding:1px 6px; border-radius:5px; text-transform:uppercase; flex-shrink:0; }
  .lvl-info { background:rgba(37,99,235,.12); color:#1d4ed8; }
  .lvl-warn { background:rgba(217,119,6,.15); color:#b45309; }
  .lvl-error { background:rgba(220,38,38,.12); color:#b91c1c; }
</style>
</head>
<body>
<div class="wrap">
  <div class="card top">
    <div class="brand">
      <div class="logo">AGY</div>
      <div>
        <h1>MyAI PC Agent</h1>
        <div class="muted" id="sub-info">Đang tải...</div>
      </div>
    </div>
    <div class="row">
      <span id="status-pill" class="pill st-connecting">● Đang kiểm tra...</span>
      <button id="autostart-btn" class="btn btn-secondary" onclick="toggleAutostart()" title="Tự khởi động cùng Windows / macOS / Linux">🚀 Start cùng OS: ...</button>
      <button id="update-btn" class="btn btn-secondary" onclick="checkUpdate(true)">🔄 Cập nhật</button>
      <button class="btn btn-secondary" onclick="reconnect()">↻ Kết nối lại</button>
      <a class="btn btn-primary" id="open-portal-link" href="https://myai.hotrogiaiphapso.info" target="_blank" style="text-decoration:none;">Mở Web Portal ↗</a>
    </div>
  </div>
  <div id="update-banner" class="card" style="display:none;background:rgba(37,99,235,.07);border-color:rgba(37,99,235,.3);">
    <div class="top">
      <div><strong id="update-text">Có phiên bản mới!</strong></div>
      <div class="row">
        <button id="self-update-btn" class="btn btn-primary" onclick="runSelfUpdate()">⬆ Tự cập nhật &amp; Khởi động lại</button>
        <a id="update-link" href="#" target="_blank" class="btn btn-secondary" style="text-decoration:none;">Xem Release ↗</a>
      </div>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <h2>🔐 Ghép nối nhanh bằng tài khoản hotrogiaiphapso.info</h2>
      <p class="muted" style="margin-top:0;">Đăng nhập 1 lần để tự động tạo &amp; lưu Agent Key riêng cho máy này (không lưu mật khẩu trên PC).</p>
      <form id="pair-form">
        <label class="field">Tên đăng nhập (hotrogiaiphapso.info)<input id="p-user" required placeholder="Tên đăng nhập" /></label>
        <label class="field">Mật khẩu<input id="p-pass" type="password" required placeholder="••••••••" /></label>
        <label class="field">Tên hiển thị máy này<input id="p-name" placeholder="PC nhà Windows" /></label>
        <button class="btn btn-primary" type="submit">Ghép nối &amp; Kết nối ngay</button>
        <div id="pair-msg" class="msg"></div>
      </form>
    </div>

    <div class="card">
      <h2>⚙ Cấu hình &amp; Agent Key thủ công</h2>
      <form id="cfg-form">
        <label class="field">Server WebSocket URL<input id="c-server" /></label>
        <label class="field"><span id="c-key-label">Agent Key (agyk_...)</span><input id="c-key" type="password" autocomplete="off" placeholder="Để trống nếu giữ nguyên key đã lưu..." /></label>
        <label class="field">Tên máy (Agent Name)<input id="c-name" /></label>
        <label class="field">Đường dẫn agy CLI<input id="c-agy" /></label>
        <label class="field">Thư mục làm việc mặc định (CWD)<input id="c-cwd" /></label>
        <button class="btn btn-primary" type="submit">Lưu &amp; Kết nối lại</button>
        <div id="cfg-msg" class="msg"></div>
      </form>
    </div>
  </div>

  <div class="card">
    <div class="top" style="margin-bottom:10px;">
      <div>
        <h2 style="margin:0;">📋 Event Logs (Thời gian thực)</h2>
        <div class="muted" id="log-file-path"></div>
      </div>
      <button class="btn btn-secondary" onclick="refreshAll()">↻ Làm mới</button>
    </div>
    <div id="logs" class="logs"><div class="muted">Đang tải...</div></div>
  </div>
</div>

<script>
const LOCAL_TOKEN = "__LOCAL_TOKEN__";
let cfgLoaded = false;
let autostartEnabled = false;
function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function localFetch(url, opts = {}) {
  const headers = Object.assign({'X-Local-Token': LOCAL_TOKEN}, opts.headers || {});
  return fetch(url, Object.assign({}, opts, { headers }));
}
async function toggleAutostart(){
  const btn = document.getElementById('autostart-btn');
  btn.disabled = true;
  try {
    const r = await localFetch('/api/autostart', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ enabled: !autostartEnabled })
    });
    const d = await r.json();
    if (!r.ok) alert(d.error || 'Lỗi bật/tắt tự khởi động');
  } finally {
    btn.disabled = false;
    refreshAll();
  }
}
async function checkUpdate(force){
  const btn = document.getElementById('update-btn');
  if (force) { btn.disabled = true; btn.textContent = 'Đang kiểm tra...'; }
  try {
    const r = await localFetch('/api/update-check' + (force ? '?force=1' : ''));
    const u = await r.json();
    const banner = document.getElementById('update-banner');
    if (u.hasUpdate) {
      banner.style.display = 'block';
      document.getElementById('update-text').textContent = '✨ Đã có bản mới ' + u.latestVersion + ' (hiện tại: ' + u.currentVersion + ')';
      document.getElementById('update-link').href = u.releaseUrl || '#';
    } else if (force) {
      alert(u.error ? ('Không kiểm tra được: ' + u.error) : ('Bạn đang dùng bản mới nhất (' + u.currentVersion + ')!'));
    }
  } finally {
    if (force) { btn.disabled = false; btn.textContent = '🔄 Cập nhật'; }
  }
}
async function runSelfUpdate(){
  const btn = document.getElementById('self-update-btn');
  btn.disabled = true;
  btn.textContent = '⏳ Đang tải & xác thực SHA-256...';
  try {
    const r = await localFetch('/api/self-update', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ force: false })
    });
    const d = await r.json();
    if (!r.ok) {
      alert(d.error || 'Cập nhật thất bại');
      btn.disabled = false;
      btn.textContent = '⬆ Tự cập nhật & Khởi động lại';
      return;
    }
    alert(d.message || 'Đã cập nhật! Agent đang khởi động lại...');
    setTimeout(() => window.location.reload(), 3000);
  } catch (e) {
    alert('Lỗi kết nối: ' + e.message);
    btn.disabled = false;
    btn.textContent = '⬆ Tự cập nhật & Khởi động lại';
  }
}
async function refreshAll(){
  try {
    const r = await localFetch('/api/status');
    if (!r.ok) return;
    const d = await r.json();
    const pill = document.getElementById('status-pill');
    pill.className = 'pill st-' + (d.status || 'offline');
    pill.textContent = '● ' + (d.statusDetail || d.status);
    if (d.autostart) {
      autostartEnabled = Boolean(d.autostart.enabled);
      const abtn = document.getElementById('autostart-btn');
      abtn.textContent = autostartEnabled ? '🚀 Start cùng OS: BẬT' : '🚀 Start cùng OS: TẮT';
      abtn.style.borderColor = autostartEnabled ? '#16a34a' : '#cbd5e1';
      abtn.style.color = autostartEnabled ? '#15803d' : '';
      abtn.title = d.autostart.method || '';
    }
    document.getElementById('sub-info').textContent = 'v' + (d.version || '1.3.0') + ' • ' + (d.agentId || 'Chưa ghép nối') + ' • Active runs: ' + (d.activeRuns || 0);
    document.getElementById('log-file-path').textContent = 'File log: ' + (d.logFile || '');
    if (d.config && d.config.portal_url) {
      document.getElementById('open-portal-link').href = d.config.portal_url;
    }
    if (d.config) {
      const kLabel = document.getElementById('c-key-label');
      kLabel.textContent = d.config.has_agent_key
        ? ('Agent Key (đã lưu: ' + (d.config.agent_key_masked || 'agyk_...') + ')')
        : 'Agent Key (agyk_... — chưa cấu hình)';
      if (!cfgLoaded) {
        cfgLoaded = true;
        document.getElementById('c-server').value = d.config.server_url || '';
        document.getElementById('c-key').value = '';
        document.getElementById('c-name').value = d.config.agent_name || '';
        document.getElementById('p-name').value = d.config.agent_name || '';
        document.getElementById('c-agy').value = d.config.agy_bin || '';
        document.getElementById('c-cwd').value = d.config.default_cwd || '';
      }
    }
    const logsEl = document.getElementById('logs');
    if (!d.events || !d.events.length) {
      logsEl.innerHTML = '<div class="muted">Chưa có sự kiện nào.</div>';
    } else {
      logsEl.innerHTML = d.events.map(e => `
        <div class="log-item">
          <span class="lvl lvl-${esc(e.level)}">${esc(e.level)}</span>
          <div style="flex:1;min-width:0;">
            <div><b>${esc(e.action)}</b> <span class="muted" style="float:right;">${new Date(e.ts).toLocaleTimeString()}</span></div>
            <div style="word-break:break-word;margin-top:2px;">${esc(e.message)}</div>
          </div>
        </div>
      `).join('');
    }
  } catch(e) {}
}
async function reconnect(){
  await localFetch('/api/reconnect', {method:'POST'});
  setTimeout(refreshAll, 500);
}
document.getElementById('cfg-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('cfg-msg');
  msg.className = 'msg';
  const payload = {
    server_url: document.getElementById('c-server').value.trim(),
    agent_name: document.getElementById('c-name').value.trim(),
    agy_bin: document.getElementById('c-agy').value.trim(),
    default_cwd: document.getElementById('c-cwd').value.trim(),
  };
  const keyVal = document.getElementById('c-key').value.trim();
  if (keyVal) payload.agent_key = keyVal;
  const r = await localFetch('/api/config', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body: JSON.stringify(payload)
  });
  const d = await r.json();
  if (r.ok) document.getElementById('c-key').value = '';
  msg.className = 'msg ' + (r.ok ? 'ok' : 'err');
  msg.textContent = r.ok ? 'Đã lưu cấu hình & đang kết nối lại!' : (d.error || 'Lỗi');
  setTimeout(refreshAll, 600);
});
document.getElementById('pair-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('pair-msg');
  msg.className = 'msg';
  const r = await localFetch('/api/pair', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body: JSON.stringify({
      username: document.getElementById('p-user').value.trim(),
      password: document.getElementById('p-pass').value,
      name: document.getElementById('p-name').value.trim(),
    })
  });
  const d = await r.json();
  if (r.ok) {
    document.getElementById('p-pass').value = '';
    cfgLoaded = false;
    msg.className = 'msg ok';
    msg.textContent = 'Ghép nối thành công! Agent Key đã được lưu an toàn và đang kết nối...';
  } else {
    msg.className = 'msg err';
    msg.textContent = d.error || 'Ghép nối thất bại';
  }
  setTimeout(refreshAll, 600);
});
refreshAll();
checkUpdate(false);
setInterval(refreshAll, 2500);
</script>
</body>
</html>
"""


def start_local_ui_server(
    runtime: AgentRuntime,
    ws_client: AgentWebSocketClient,
    events: EventLogger,
    port: int = 43120,
) -> ThreadingHTTPServer:
    local_csrf_token = secrets.token_urlsafe(32)
    rendered_html = HTML_TEMPLATE.replace("__LOCAL_TOKEN__", local_csrf_token).encode("utf-8")
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}", "127.0.0.1", "localhost"}
    allowed_origins = {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _check_host(self) -> bool:
            host = (self.headers.get("Host") or "").strip().lower()
            if host not in allowed_hosts:
                self._send_json({"error": "Blocked invalid Host header (DNS rebinding guard)."}, code=403)
                return False
            return True

        def _check_api_security(self) -> bool:
            if not self._check_host():
                return False
            origin = (self.headers.get("Origin") or "").strip().lower()
            if origin and origin not in allowed_origins:
                self._send_json({"error": "Blocked cross-origin request."}, code=403)
                return False
            provided = (self.headers.get("X-Local-Token") or "").strip()
            if not provided or not hmac.compare_digest(provided, local_csrf_token):
                self._send_json({"error": "Missing or invalid X-Local-Token."}, code=403)
                return False
            return True

        def _send_json(self, obj: Dict[str, Any], code: int = 200) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(min(length, 256 * 1024)) if length > 0 else b"{}"
            try:
                return json.loads(raw.decode("utf-8"))
            except Exception:
                return {}

        def _public_config(self) -> Dict[str, Any]:
            cfg = dict(runtime.config)
            raw_key = str(cfg.pop("agent_key", "") or "")
            cfg["has_agent_key"] = bool(raw_key)
            cfg["agent_key_masked"] = agent_ext.mask_secret_key(raw_key)
            return cfg

        def do_GET(self) -> None:
            if not self._check_host():
                return

            if self.path == "/" or self.path.startswith("/?"):
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Frame-Options", "DENY")
                self.send_header("Content-Length", str(len(rendered_html)))
                self.end_headers()
                self.wfile.write(rendered_html)
                return

            if not self._check_api_security():
                return

            if self.path.startswith("/api/update-check"):
                force = "force=1" in self.path
                self._send_json(check_for_updates(force=force))
                return

            if self.path.startswith("/api/status"):
                self._send_json(
                    {
                        "version": AGENT_VERSION,
                        "status": ws_client.status,
                        "statusDetail": ws_client.status_detail,
                        "agentId": ws_client.agent_id,
                        "ownerUsername": ws_client.owner_username,
                        "activeRuns": runtime.active_run_count(),
                        "logFile": str(EVENT_LOG_FILE),
                        "autostart": autostart.get_status(),
                        "config": self._public_config(),
                        "events": events.get_recent(120),
                    }
                )
                return

            self.send_response(404)
            self.end_headers()

        def do_POST(self) -> None:
            if not self._check_api_security():
                return

            if self.path == "/api/reconnect":
                ws_client.request_reconnect()
                self._send_json({"ok": True})
                return

            if self.path == "/api/self-update":
                body = self._read_json()
                try:
                    res = runtime.self_update(force=bool(body.get("force")))
                    self._send_json(res)
                except Exception as e:
                    events.log("error", "self_update", str(e))
                    self._send_json({"error": str(e)}, code=400)
                return

            if self.path == "/api/autostart":
                body = self._read_json()
                enable = bool(body.get("enabled"))
                try:
                    st = autostart.set_enabled(enable)
                    events.log(
                        "info",
                        "autostart",
                        f"{'Đã bật' if st.get('enabled') else 'Đã tắt'} tự khởi động cùng OS ({st.get('method')})",
                    )
                    self._send_json({"ok": True, "autostart": st})
                except Exception as e:
                    events.log("error", "autostart", str(e))
                    self._send_json({"error": str(e)}, code=400)
                return

            if self.path == "/api/config":
                body = self._read_json()
                cfg = dict(runtime.config)
                for k in ("server_url", "portal_url", "agent_name", "agy_bin", "default_cwd"):
                    if k in body and isinstance(body[k], str):
                        cfg[k] = body[k].strip()
                raw_new_key = str(body.get("agent_key") or "").strip()
                if raw_new_key and "..." not in raw_new_key:
                    cfg["agent_key"] = raw_new_key
                if cfg.get("server_url"):
                    http_base = cfg["server_url"].replace("wss://", "https://").replace("ws://", "http://")
                    if "/agent/ws" in http_base:
                        cfg["portal_url"] = http_base.split("/agent/ws")[0]
                save_config(cfg)
                runtime.update_config(cfg)
                events.log("info", "config_saved", f"Đã cập nhật cấu hình (Agent: {cfg.get('agent_name')})")
                ws_client.request_reconnect()
                self._send_json({"ok": True, "config": self._public_config()})
                return

            if self.path == "/api/pair":
                body = self._read_json()
                username = str(body.get("username") or "").strip()
                password = str(body.get("password") or "")
                name = str(body.get("name") or runtime.config.get("agent_name") or "").strip()
                portal = runtime.config.get("portal_url") or "https://myai.hotrogiaiphapso.info"
                try:
                    res = pair_with_portal(portal, username, password, name)
                    cfg = dict(runtime.config)
                    cfg["agent_key"] = res["plainKey"]
                    if res.get("wsUrl"):
                        cfg["server_url"] = res["wsUrl"]
                    if name:
                        cfg["agent_name"] = name
                    save_config(cfg)
                    runtime.update_config(cfg)
                    events.log("info", "paired", f"Ghép nối thành công qua hotrogiaiphapso.info ({username})")
                    ws_client.request_reconnect()
                    self._send_json({"ok": True, "user": res.get("user")})
                except Exception as e:
                    events.log("error", "pair_failed", str(e))
                    self._send_json({"error": str(e)}, code=400)
                return

            self.send_response(404)
            self.end_headers()

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, name="myai-local-ui", daemon=True).start()
    events.log("info", "local_ui", f"Dashboard cục bộ đang chạy tại http://127.0.0.1:{port}")
    return server
