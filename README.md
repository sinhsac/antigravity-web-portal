# Antigravity Web Portal (`agy` Web UI, Remote PC Agents & Extended Device MCP)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%202025--03--26-6366f1)](src/mcpExtendedServer.js)
[![Android APK](https://img.shields.io/badge/Android-Extended%20Agent%20APK-3DDC84?logo=android&logoColor=white)](https://github.com/sinhsac/antigravity-web-portal/releases/latest)
[![PM2 Ready](https://img.shields.io/badge/PM2-Ready-2B037A?logo=pm2&logoColor=white)](https://pm2.keymetrics.io/)
[![Latest Release](https://img.shields.io/github/v/release/sinhsac/antigravity-web-portal?label=Download%20Binaries&color=2563eb)](https://github.com/sinhsac/antigravity-web-portal/releases/latest)

A self-hosted, mobile-first web portal and multi-device orchestration platform for **Antigravity CLI (`agy`)** — featuring real-time SSE streaming, background runs with live re-attach, **Remote PC Agents** (Windows `.exe`, Linux x64/ARM64, optional macOS `.app`), **Extended Agents (Device B)** for **Android (native Kotlin APK)** and **Desktop** integrated natively via **Streamable HTTP MCP**, a **strict Workspace Jail**, **3-layer Media Guard**, full-page **File Manager (`/files`)**, **Pro PTY Terminal (`/terminal`)**, **P2PSync Studio (`/p2psync`)**, and peer-isolated multi-user JWT authentication powered by **[php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api)**.

---

## Key Features

### 1. Real-Time AGY Streaming Chat & Background Execution
- **Rich Tool & Progress Cards**: renders Markdown with syntax-highlighted code blocks, 1-click Copy & Export to `.md`, collapsible `run_command` cards (command, exit code, duration, stdout/stderr), live `update_steps` progress checklists, and compact file/diff badges.
- **Detached Background Runs**: agent turns run independently on the local server or remote PCs — locking your phone, closing Safari, or switching chats never cancels a running job. Re-opening `/c/<session-id>` automatically re-attaches (`/api/chat/attach`) and replays live progress.
- **Prompt Queue & Cron Scheduler (`/prompts`)**: queue follow-up prompts (`⏳`) while `agy` is streaming, or schedule recurring Cron / Daily / Interval jobs targeting any online Primary Agent.
- **3-Layer Media Guard (`src/mediaGuard.js`, `agent-client/media_guard.py`)**: validates uploaded and referenced images/PDFs/audio/video via magic bytes and structural checks before sending them to Gemini — preventing and diagnosing `INVALID_ARGUMENT (400): file or media data is empty, corrupted, or malformed`.

### 2. Primary Agent (A) + Extended Agent (Device B) over Native MCP
Run `agy` on **Machine A** (your server or PC) while giving it direct, unified control over a workspace and hardware on **Device B** (an **Android phone** or another PC where installing `agy` is impractical):
- **1-to-1 Unified Binding (`Agent A ⟵ Extended Agent B`)**: bind an Android phone or Desktop Extended Agent directly to a Primary Agent (`local` or `remote:<keyId>`).
- **Native Streamable HTTP MCP Server (`/api/mcp/extended`)**:
  - Implements the MCP `2025-03-26` Streamable HTTP protocol and auto-registers `myai-extended` in `agy` on both the Local Server and Remote PC Agents — no `curl` hacks or long tokens injected into prompts.
  - Exposes **9 native MCP tools** to `agy`:
    - `extended_status` — live device model, OS, battery, memory, active workspace & capabilities.
    - `extended_list_files`, `extended_read_file` *(returns PNG/JPG/WEBP/GIF directly as multimodal images)*, `extended_write_file`, `extended_file_ops` *(mkdir, rename, delete, search)*.
    - `extended_camera_capture` — list cameras or capture a photo on Device B and return the image directly into `agy`'s context.
    - `extended_browser` — open URL, HTTP fetch, evaluate JavaScript in Android WebView, or capture a screenshot directly as an image.
    - `extended_usb_otg` — enumerate USB OTG / Serial devices, request Android USB permission, and transmit/receive text or hex payloads.
    - `extended_shell` — execute shell commands inside Device B's workspace.
  - **Automatic MCP Lifecycle Sync**: automatically runs `agy mcp enable myai-extended` when Device B connects and hides tools immediately + runs `agy mcp disable myai-extended` (after a 15-second network-blip debounce) when Device B disconnects.
- **Native Android Extended Agent (`android-extended-agent/`)**:
  - Clean Light-Mode Kotlin app with a 4-tab bottom menu bar (**Home**, **Config**, **Browser WebView**, **Logs**).
  - Storage Access Framework (`OpenDocumentTree`) folder picker to select any workspace directory on the phone.
  - Built-in **Camera2**, **WebView**, **USB OTG Host (`UsbManager`)**, **Foreground Service** with generation-guarded reconnects (`connGen`), and version + Git commit SHA stamping.
- **Desktop Extended Agent (`extended-agent/`)**: lightweight standalone executable for Windows (`.exe`) and Linux (`.tar.gz`) with a local dashboard (`http://127.0.0.1:43125`) — no `agy` CLI required on Device B.

### 3. Defense-in-Depth Workspace Jail (`v1.5.1`)
All file, MCP, Bridge, and File Manager operations on **Extended Agents** are strictly confined to the configured **Workspace root and its subdirectories**:
- **Server & MCP Enforcement (`src/workspaceJail.js`)**: validates every POSIX and Windows path before forwarding any RPC; blocks `..` traversal, prefix spoofing (`/Download` vs `/Download2`), path separators in filenames, and deleting/renaming the workspace root (`HTTP 403`). Always treats the device's configured `defaultCwd` as the authoritative jail root.
- **On-Device Canonical Jail**: both Android (`FileWorkspaceTools.kt`, `CameraTool.kt`, `BrowserTool.kt` via `canonicalPath`) and Desktop B (`extended_agent.py` via `Path.resolve().relative_to(root)`) independently reject any out-of-workspace path or symlink escape.
- **Clamped `/files` UI**: breadcrumbs start at `🏠 <Workspace>`, the **Up (`⬆`)** button is disabled at workspace root, and out-of-workspace shortcuts are hidden.

### 4. Multi-User Peer Isolation & Revocable Agent Keys
- Authenticates via `AUTH_API_BASE` (`/login`, `/me`, `/logout`) using [php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api).
- **Equal Peer Isolation**: every account (`admin` or `user` when `ALLOW_REMOTE_USERS=true`) manages **only** its own paired Primary & Extended Agents, keys, queues, schedules, and cloud metadata.
- **`local` Server Guard**: access to the central host machine (`local`) remains strictly `admin`-only.
- **Revocable Agent Keys (`agyk_...`, SHA-256 hashed)**: create/revoke keys from `/agents` or pair directly from a PC/Android device via `POST /api/agent-keys/pair` (user password is never stored on the client).

### 5. Dedicated Full-Page Studios & Mobile-First PWA
- **File Manager (`/files`)**: 2-pane IDE workspace on Desktop & native single-column app on iOS Safari — supports **Local Server**, **Remote PC Agents**, and **online Extended Agents** (auto-hides/falls back when an Extended Agent disconnects), chunked upload (up to 512 MB), streaming download, folder `.zip` export, built-in **Git Status / Unified Diff / Commit & Push / Discard**, syntax-highlighted Code Viewer & Editor (`Ctrl/Cmd+S`), Image & Markdown preview, Quick Shell, and 1-click **"Ask AGY"**.
- **Pro PTY Terminal (`/terminal`)**: full-screen multi-tab `xterm.js` live PTY terminal with sticky `CTRL`/`ALT` mobile modifiers, arrow auto-repeat, command history drawer, and iOS Safari `visualViewport` keyboard pinning.
- **P2PSync Studio (`/p2psync`)**: visual topology diagram, daemon control, Folder ID create/join/delete, chunked drag-and-drop upload, peer trust & conflict resolution (admin-only).
- **HTTP Localhost Port Preview Tunnel (`/preview/:agentId/:port/*`)**: securely preview dev servers running on `127.0.0.1:<port>` on the local server or any connected Primary PC Agent.
- **Push Events & Webhooks (`/agents` → Notifications)**: push `myai_alerts` events to `hotrogiaiphapso.info` (HMAC-signed webhooks to Discord, Slack, n8n, ntfy, Zalo, etc.) or any Direct Webhook URL.

---

## Architecture Overview

```text
Browser / Mobile PWA (public/)
        │  HTTPS + Bearer JWT + SSE Stream + X-Agent-Id
        ▼
Apache / Nginx Reverse Proxy
  ├── /agent/ws  ──▶ ws://127.0.0.1:3456/agent/ws   (WebSocket Agent Hub)
  └── /          ──▶ http://127.0.0.1:3456/         (REST, SSE & MCP)
        ▼
Node.js + Express Server (server.js)
  ├── src/agyService.js        ──▶ Local `agy` CLI + Background Runs (Admin-Only)
  ├── src/agentHub.js          ──▶ WebSocket Hub, RPC Multiplexer, 1-to-1 Binding & Logs
  ├── src/mcpExtendedServer.js ──▶ Streamable HTTP MCP (/api/mcp/extended) + Lifecycle Sync
  ├── src/workspaceJail.js     ──▶ Strict Workspace Path Jail (POSIX & Windows)
  ├── src/mediaGuard.js        ──▶ 3-Layer Media Integrity & MIME Guard
  ├── src/agentKeyStore.js     ──▶ SHA-256 Agent Keys (`agyk_...`) & Strict Owner Isolation
  ├── src/bridgeService.js     ──▶ Short-Lived Bridge Tokens & Active Extended Context
  ├── src/systemService.js     ──▶ Files, Shell, Telemetry & Chunked Transfers
  ├── src/queueAndCronService.js ─▶ Prompt Queue & Scheduled Cron Engine
  ├── src/notifyService.js     ──▶ Push Events & Webhook Alerts
  ├── src/p2psyncService.js    ──▶ P2PSync Daemon & Synced Folder Manager
  └── src/auth.js / cloudSync.js ─▶ JWT Verification & Per-User Metadata Sync
        ▲                                      ▲
        │ WSS (/agent/ws) + MCP HTTP           │ WSS (/agent/ws) + Workspace Jail
        │                                      │
Primary PC Agents (Agent A)            Extended Agents (Device B — No `agy` needed)
  ├── Windows .exe / Linux / macOS       ├── Android Kotlin APK (Camera2, WebView, USB OTG, Files)
  └── Runs `agy` + Tray + Local UI       └── Windows .exe / Linux Extended Agent (Files, Serial/USB, Shell)
```

---

## Download & Install Agents

Prebuilt binaries stamped with **version + Git commit SHA** (plus QR codes for instant phone installation) are built automatically via [GitHub Actions](.github/workflows/build-agent.yml) and published on **[GitHub Releases](https://github.com/sinhsac/antigravity-web-portal/releases/latest)** and in-app at `/agents` → **Downloads**:

| Role | Platform | Release Artifact | Notes |
| --- | --- | --- | --- |
| **Extended Agent (Device B)** | **Android (APK)** | `MyAI-Extended-android-v<ver>-<sha>.apk` | Scan QR code to install; Camera2, WebView, USB OTG, SAF Workspace picker |
| **Extended Agent (Device B)** | **Windows (x64)** | `MyAI-Extended-windows-x64-v<ver>-<sha>.exe` | Standalone executable + local UI (`127.0.0.1:43125`), no `agy` required |
| **Extended Agent (Device B)** | **Linux (x64)** | `MyAI-Extended-linux-x64-v<ver>-<sha>.tar.gz` | Standalone binary for Linux Device B |
| **Primary Agent (Agent A)** | **Windows (x64)** | `MyAI-Agent-windows-x64-v<ver>-<sha>.exe` | System Tray app (`127.0.0.1:43120`), auto-syncs `myai-extended` MCP |
| **Primary Agent (Agent A)** | **Linux (x64 / ARM64)** | `MyAI-Agent-linux-{x64,arm64}.tar.gz` | System Tray or `--headless` daemon (Raspberry Pi / VPS ready) |
| **Primary Agent (Agent A)** | **macOS (Apple Silicon)** | Opt-in via `workflow_dispatch` (`build_macos: true`) | Keeps tag releases fast without macOS runner queue delays |

### Quick Pairing (30 Seconds)
1. **Primary PC Agent (Agent A)**: install and sign in to `agy` on your PC, launch `MyAI-Agent`, and pair via your `hotrogiaiphapso.info` login or a key from `/agents`.
2. **Extended Agent (Device B — Android or PC)**: install the APK (scan QR code in `/agents` → **Downloads**) or launch `MyAI-Extended`, sign in to load your Primary Agents, select **1 Primary Agent A**, choose a **Workspace folder**, and tap **Connect**.
3. `agy` on Agent A immediately receives the 9 `extended_*` MCP tools, and `/files` automatically shows Device B's jailed Workspace while online.

For running from source, OS autostart scripts, or building locally, see [`agent-client/README.md`](agent-client/README.md).

---

## Server Quick Start

### Requirements
- **Node.js** `>= 22.0.0`
- **Antigravity CLI (`agy`)** installed and authenticated on the host (for the `local` admin agent)
- **JWT Auth Backend** implementing `/login`, `/me`, `/logout` (such as [php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api))
- Optional: **PM2** and **Apache2** (`mod_proxy`, `mod_proxy_http`, `mod_proxy_wstunnel`) with HTTPS

```bash
# 1. Clone the repository
git clone https://github.com/sinhsac/antigravity-web-portal.git
cd antigravity-web-portal

# 2. Install dependencies
npm install

# 3. Configure environment variables
cp .env.example .env
nano .env

# 4. Run in development or production mode
npm run dev
# or
npm start
```

### Environment Variables (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3456` | HTTP, SSE, MCP & WebSocket port |
| `HOST` | `127.0.0.1` | Bind address (keep loopback behind a reverse proxy) |
| `NODE_ENV` | `production` | Runtime environment |
| `AUTH_API_BASE` | — | Base URL of your JWT auth API (e.g. `https://hotrogiaiphapso.info`) |
| `ALLOW_REMOTE_USERS` | `false` | `false` = admin-only; `true` = non-admin users can log in and control only their own paired Primary & Extended Agents (`local` stays admin-only) |
| `ENABLE_CLOUD_SYNC` | `true` | Sync per-user conversation, prompt & key metadata to cloud |
| `AGY_BIN` | `~/.local/bin/agy` | Path to the `agy` CLI binary |
| `AGY_DATA_DIR` | `~/.gemini/antigravity-cli` | Path to Antigravity CLI data/brain directory |
| `DEFAULT_CWD` | — | Default workspace directory for `local` conversations |
| `WORKSPACES_ROOT` | — | Root directory listed in the workspace explorer |
| `DEFAULT_MODEL` | `gemini-4-neon-high` | Default model selected in chat |
| `DEFAULT_MODE` | `dangerously-skip-permissions` | Default permission mode passed to `agy` |
| `DEFAULT_EFFORT` | *(empty)* | Default reasoning effort level |
| `AGY_TURN_TIMEOUT_SEC` | `0` | Per-turn timeout in seconds (`0` = unlimited) |
| `SHELL_TIMEOUT_MS` | `60000` | Timeout in ms for Quick Shell commands |

---

## Production Deployment

### PM2 (with Graceful Auto-Reload)
`server.js` watches backend JS files and restarts cleanly once active `agy` runs reach zero, letting PM2 respawn without interrupting live turns.

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 logs myai-agy
```

### Apache Reverse Proxy + WebSocket + SSL
Use [`apache/myai.hotrogiaiphapso.info.conf`](apache/myai.hotrogiaiphapso.info.conf) and [`setup-apache.sh`](setup-apache.sh). Ensure `proxy_wstunnel` is enabled and `ProxyPass /agent/ws ws://127.0.0.1:3456/agent/ws` is placed **before** `ProxyPass /`:

```bash
sudo bash setup-apache.sh
```

---

## API Reference

All `/api/*` endpoints (except `/api/health`, `/api/auth/login`, `/api/agent-keys/pair`, `/api/mcp/extended`, and `/api/bridge/extended/*`) require `Authorization: Bearer <jwt>`. Pass `X-Agent-Id: local` or `X-Agent-Id: remote:<keyId>` to target a specific agent.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service health & portal version |
| `POST` | `/api/auth/login` | Authenticate against `AUTH_API_BASE` |
| `GET` / `POST` | `/api/auth/me`, `/api/auth/logout` | Current user session & upstream logout |
| `WS` | `/agent/ws` | WebSocket Hub for Primary & Extended Agents |
| `GET` | `/api/agents` | List user's accessible agents (`local` for admin + own remote Primary/Extended) |
| `GET` | `/api/agents/release-info` | Cached latest GitHub Release assets, commit SHA & QR targets |
| `POST` | `/api/agents/self-update` | Trigger SHA-256 verified remote self-update on a Primary PC Agent |
| `GET` | `/api/agents/events` | Hub + remote agent event logs |
| `GET` / `POST` / `DELETE` | `/api/agent-keys`, `/api/agent-keys/:id` | List, create (`primary` or `extended` + `parentAgentId`), or revoke Agent Keys |
| `POST` | `/api/agent-keys/pair` | Pair a Primary or Extended Agent directly with `AUTH_API_BASE` credentials |
| `POST` | `/api/mcp/extended` | Streamable HTTP MCP Server (`2025-03-26`) authenticated via `X-Agent-Key` or loopback `X-Local-Mcp-Token` |
| `POST` | `/api/extended/rpc` | Direct workspace-jailed Extended Agent RPC from Web Portal |
| `GET` / `POST` | `/api/bridge/extended/{info,rpc,download,upload}` | Run-scoped (`X-Bridge-Token`) jailed bridge endpoints |
| `GET` | `/api/agy/models`, `/api/agy/usage` | Models & quota on target agent |
| `GET` / `PATCH` / `DELETE` | `/api/conversations`, `/api/conversations/:id` | List, read transcript/artifacts, update, or delete conversations |
| `POST` | `/api/chat/{stream,attach,stop,upload}` | Streaming chat, live re-attach, stop run, and Media-Guarded attachment upload |
| `GET` / `POST` / `DELETE` | `/api/chat/queue`, `/api/schedules` | Prompt Queue & recurring Cron Jobs |
| `GET` / `POST` | `/api/system/{info,exec,files,file-*}` | System stats, Quick Shell & full File Manager operations (strictly workspace-jailed on Extended Agents) |
| `GET` / `POST` | `/api/system/git/{status,diff,commit,discard}` | Git Studio endpoints (Primary Agents & Local Server) |
| `POST` / `GET` | `/api/terminal/{open,stream,input,resize,close,history}` | Interactive Live PTY Terminal endpoints |
| `ALL` | `/preview/:agentId/:port/*` | Authenticated HTTP Localhost Port Preview Tunnel |
| `GET` / `POST` / `PUT` / `DELETE` | `/api/p2psync/*` | P2PSync overview, daemon, folders, files & peer trust (admin-only) |
| `GET` / `POST` / `PUT` / `PATCH` / `DELETE` | `/api/notifications/*` | Push Events & Webhook management (admin-only) |

---

## Project Structure

```text
antigravity-web-portal/
├── server.js                      # Express app, REST, SSE, MCP mount & WebSocket Hub router
├── ecosystem.config.cjs           # PM2 process configuration
├── setup-apache.sh                # Apache HTTP + WebSocket (/agent/ws) + SSL setup
├── CHANGELOG.md                   # Versioned release notes (auto-attached to GitHub Releases)
├── .github/workflows/
│   └── build-agent.yml            # CI/CD: builds Primary (Win/Linux) + Extended (Android APK/Win/Linux)
├── src/
│   ├── config.js                  # Environment loader (`dotenv` override) & defaults
│   ├── auth.js                    # JWT proxy, admin-only local guard & multi-user gate
│   ├── agentKeyStore.js           # SHA-256 Agent Keys (`primary`/`extended`, `parentAgentId`)
│   ├── agentHub.js                # WebSocket Hub, RPC multiplexer, 1-to-1 binding & event logs
│   ├── mcpExtendedServer.js       # Streamable HTTP MCP Server (/api/mcp/extended) & agy sync
│   ├── workspaceJail.js           # Strict POSIX & Windows Workspace Jail validator
│   ├── bridgeService.js           # Run-scoped bridge tokens & active Extended Agent context
│   ├── mediaGuard.js              # 3-layer media magic-byte & structural integrity validator
│   ├── agyService.js              # Local Antigravity CLI runner & background sessions
│   ├── queueAndCronService.js     # Prompt Queue & Scheduled AGY Cron Jobs
│   ├── systemService.js           # Quick Shell, File Manager & host telemetry
│   ├── systemExtService.js        # Chunked uploads, ZIP, Git Studio, PTY & HTTP Preview proxy
│   ├── p2psyncService.js          # P2PSync CLI/SQLite/Daemon integration
│   ├── notifyService.js           # Push Events & Direct Webhook alerts
│   └── cloudSync.js               # Per-user cloud metadata sync client
├── public/
│   ├── index.html / app.js / styles.css      # Mobile-first PWA Chat UI & Extended Agent controls
│   ├── files.html / files.js / files.css     # Full-page File Manager (Local + Primary + Extended)
│   ├── terminal.html / terminal.js / .css    # Full-screen multi-tab Pro PTY Terminal
│   ├── p2psync.html / p2psync.js / .css      # P2PSync Visualizer & Synced Folder Studio
│   ├── agents.html / server.html / prompts.html / pages.js / pages.css
│   └── qrcode.js / manifest.webmanifest / icon.svg
├── agent-client/                  # Primary PC Agent (Windows .exe / Linux / macOS)
│   ├── agent_core.py              # AGY runner, MCP auto-sync, history, shell & self-update
│   ├── media_guard.py             # Client-side Media Guard for remote PC uploads & turns
│   ├── ws_client.py               # Resilient WebSocket client & RPC dispatcher
│   ├── tray_app.py / local_ui.py / autostart.py / agent_ext.py / build-binary.py
│   └── README.md
├── extended-agent/                # Desktop Extended Agent (Device B — Windows .exe / Linux)
│   ├── extended_agent.py          # Jailed workspace RPCs, Browser, Camera, USB Serial & Shell
│   └── build-extended.py          # PyInstaller builder with version + commit stamping
└── android-extended-agent/        # Native Android Kotlin Extended Agent (Device B APK)
    └── app/src/main/java/info/hotrogiaiphapso/myai/extended/
        ├── MainActivity.kt        # Light UI, 4-tab bottom bar, SAF workspace picker & WebView
        ├── AgentForegroundService.kt # Persistent WebSocket service with connGen guard
        ├── FileWorkspaceTools.kt  # Canonical-path jailed Workspace file & shell tools
        ├── CameraTool.kt          # Camera2 photo capture saved inside Workspace
        ├── BrowserTool.kt         # WebView open, HTTP fetch, JS eval & screenshot
        ├── UsbOtgTool.kt          # Android USB OTG Host (`UsbManager`) enumeration & I/O
        └── ExtendedRpcDispatcher.kt
```

---

## Related Projects

- **[php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api)** — Companion PHP + MongoDB Atlas JWT Auth & Dynamic REST API platform used for authentication and per-user metadata sync.

---

## License

Released under the [MIT License](LICENSE).
