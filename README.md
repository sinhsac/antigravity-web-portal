# Antigravity Web Portal (`agy` Web UI & Remote PC Agents)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![PM2 Ready](https://img.shields.io/badge/PM2-Ready-2B037A?logo=pm2&logoColor=white)](https://pm2.keymetrics.io/)
[![Release Binaries](https://img.shields.io/github/v/release/sinhsac/antigravity-web-portal?label=PC%20Agent%20Download&color=2563eb)](https://github.com/sinhsac/antigravity-web-portal/releases/latest)

A self-hosted, mobile-first web chat and remote machine control portal for **Antigravity CLI (`agy`)** — featuring real-time SSE streaming, background runs with live re-attach, **multi-machine Remote PC Agents (Windows `.exe`, macOS `.app`, Linux binary)** with System Tray & Event Logs over WebSocket, quick shell execution, workspace file browser, and JWT authentication powered by **[php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api)**.

---

## Key Features

- **Real-Time Streaming Chat with Rich AGY Cards**
  - Streams Markdown responses with syntax-highlighted code blocks, **1-click Copy full AI reply**, and **Export Conversation to Markdown (`.md`)**.
  - **File & Image Attachments (`📎` / `Ctrl+V` Paste)**: upload screenshots, logs, or large files (chunked up to 128MB in Chat / 512MB in File Manager) directly to the selected machine (`local` or remote PC) so `agy` can inspect them immediately.
  - **Prompt Queue & Scheduled AGY Cron Jobs**: queue follow-up prompts (`⏳`) while `agy` is actively streaming so turns chain automatically, or schedule recurring Cron / Daily / Interval tasks on `/prompts` targeting `local` or any remote PC Agent.
  - **Customizable Quick Prompts**: add/remove reusable prompt templates via modal (`✎ Tùy biến`), persisted locally and synced to cloud metadata.
  - **Command Execution Cards (`run_command`)**: displays an always-visible `$ <command>` preview, exit code badge, duration, and expandable stdout/stderr.
  - **Live Step Checklists (`update_steps`)**: renders an interactive progress bar and status checklist (`done`, `in_progress`, `pending`, `failed`, `skipped`) updated in place.
  - **Compact File/Folder Badges (`read_file`, `edit_file`, `write_file`, `list_dir`, `grep_search`)**: highlights filename, directory path, line range, and red/green inline diff previews on click.
  - Switch **Machine (Agent)**, **Model** (`agy models`), **Mode** (`Full Auto`, `Auto`, `Accept Edits`, `Plan`), **Effort**, and **Workspace (`CWD`)** on the fly.
- **Push Events & Webhooks (`hotrogiaiphapso.info`) & Background Execution**
  - Agent turns run detached on both the local server and remote PCs — locking your phone, closing Safari, or switching chats will **not** cancel an active run.
  - Re-opening `/c/<session-id>` automatically re-attaches (`/api/chat/attach`) and replays buffered progress live.
  - **Push Events & Webhook Alerts (`🔔 Thông báo` tab)**: pushes structured events (`myai_alerts`) directly to `hotrogiaiphapso.info` (stored in Live Event Monitor and dispatched via HMAC-signed Webhooks to Discord, Slack, n8n, ntfy, Zalo Bot, etc. — zero Telegram blocking issues), with **1-click Public API Key provisioning**, built-in Webhook management, and optional Direct Webhook URL.
- **Remote PC Agents over WebSocket (`/agent/ws`)**
  - Connect any home or office PC (Windows, macOS, or Linux) running `agy` to your central web portal over outbound TLS WebSocket — **no port forwarding or public IP required**.
  - Switch between the central `Local Server` and any connected remote PC directly from the web UI; chat history, workspaces, models, Quick Shell, File Browser (View/Edit/Upload/Download), and Chat Attachments automatically route to the selected machine.
  - **Standalone Cross-Platform Client (`agent-client/`)**: prebuilt native binaries (**Windows `.exe`**, **macOS `.app`**, **Linux x64 & ARM64 binaries**) via GitHub Releases — runs silently in the **System Tray / Menu Bar** with **1-click Remote Self-Update (SHA-256 verified)**, **Start with OS** autostart (Windows Registry, macOS LaunchAgent, Linux Desktop/systemd), **HTTP Localhost Port Preview Tunnel (`/preview/:agentId/:port/*`)**, hardened local dashboard (`http://127.0.0.1:43120` with CSRF & DNS-rebinding guards), rotating Event Logs (`~/.myai-agent/events.log`), and automatic `--headless` mode for Linux servers.
- **Multi-User Ready & Revocable Agent Keys**
  - Authenticates against `AUTH_API_BASE` (`/login`, `/me`, `/logout`) via [php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api).
  - **Central server (`local`) is always strictly `admin`-only** ([`src/auth.js`](src/auth.js)).
  - Generate per-PC revocable **Agent Keys (`agyk_...`, SHA-256 hashed)** in the web UI or pair directly from the PC Tray Dashboard using `hotrogiaiphapso.info` credentials (`POST /api/agent-keys/pair`).
  - Set `ALLOW_REMOTE_USERS=true` in `.env` to let other users sign in and control **only** their own paired PCs (strict owner isolation).
- **Dedicated Full-Page File Manager (`/files`) & Mobile-First iOS Safari PWA**
  - **Standalone File Manager Page (`/files`)**: 2-pane IDE-style workspace on Desktop & native single-column Files app on iPhone Safari — supports **Local Server & Remote PC Agents**, clickable breadcrumbs, Workspaces & Quick Bookmarks, recursive search (`🔍 Tìm sâu`), **chunked multi-file Upload (up to 512MB)**, streaming Download, **Download Folder as `.zip` (`📦 Tải ZIP`)**, **built-in Git Status / Unified Diff / Commit & Push / Discard Studio (`🌿 Git`)**, **Create Folder / New File / Rename / Delete**, syntax-highlighted Code Viewer, inline **Image & Markdown Preview**, full **Code Editor (`Ctrl/Cmd+S`)**, embedded **Quick Shell**, and 1-click **"💬 Hỏi AGY"** jump to chat.
  - **Dedicated P2PSync Visualizer & Synced Folder Studio (`/p2psync`)**: integrates directly with the Rust `p2psync` CLI & SQLite database (`p2psync.db`) — visual 3-node P2P topology diagram (Portal ⇄ `sync.hotrogiaiphapso.info:4001` ⇄ Peers), managed `p2psync daemon` Start/Stop/Logs, **Create Folder (generate Folder ID)**, **Join external P2PSync clients by Folder ID**, Delete folder (unlink or wipe disk), **chunked Drag & Drop Upload (up to 512MB)**, streaming Download & `.zip` archive, inline Image/Code preview, subfolder CRUD, Peer Trust & Conflict resolution.
  - **Dedicated Full-Screen Pro Terminal (`/terminal`)**: edge-to-edge multi-tab `xterm.js` Live PTY workspace with iPhone Safari `visualViewport` keyboard pinning, **sticky `CTRL` / `ALT` modifiers**, `TAB`, `ESC`, `HOME`/`END`, `PgUp`/`PgDn`, word-jump & auto-repeating arrow keys, quick mobile symbols, Zen fullscreen mode, and an interactive **Command History drawer** (`GET /api/terminal/history` reading `~/.bash_history`/`~/.zsh_history` + pinned favorites & 1-tap fill/run).
  - **Interactive Live PTY Web Terminal (`⚡ Live PTY` via `xterm.js`)** + Quick Command mode (`>_ Quick Cmd`) or inline `/sh <command>`, **System & AGY Quota Panel**, and **Agent Event Logs**.
  - Crisp light theme (with optional dark toggle), iOS Safari `visualViewport` keyboard pinning, swipe gestures, bottom sheets, and installable PWA (`manifest.webmanifest`).

---

## Architecture Overview

```text
Browser / Mobile PWA (public/)
        │  HTTPS + Bearer JWT + SSE Stream + X-Agent-Id
        ▼
Apache / Nginx Reverse Proxy
  ├── /agent/ws  ──▶ ws://127.0.0.1:3456/agent/ws  (WebSocket Tunnel)
  └── /          ──▶ http://127.0.0.1:3456/        (HTTP + SSE)
        ▼
Node.js + Express Server (server.js)
  ├── src/agyService.js     ──▶ Local Antigravity CLI (`agy`) + Background Runs (Admin-Only)
  ├── src/agentHub.js       ──▶ WebSocket Hub, Remote RPC, Remote Background Runs & Event Logs
  ├── src/agentKeyStore.js  ──▶ SHA-256 Hashed Agent Keys (`agyk_...`) & Per-User Ownership
  ├── src/systemService.js  ──▶ Quick Shell, File Browser (Edit/Upload/Download), CPU/RAM/Disk & PM2
  ├── src/notifyService.js  ──▶ hotrogiaiphapso.info Push Events & Direct Webhook Alerts
  ├── src/auth.js           ──▶ JWT Verification via php-mongo-jwt-api
  └── src/cloudSync.js      ──▶ Optional Conversation, Prompt & Key Metadata Sync
        ▲
        │  Outbound WSS (/agent/ws) + Agent Key (`agyk_...`)
        │
Remote PC Agents (Windows .exe / macOS .app / Linux binary)
  └── Systray + Local Event Log Dashboard (127.0.0.1:43120) + Local `agy` CLI
```

---

## Download & Install Remote PC Agent (Windows / macOS / Linux)

Prebuilt native executables (no Python installation required) are built automatically by [GitHub Actions](.github/workflows/build-agent.yml) and published on **[GitHub Releases](https://github.com/sinhsac/antigravity-web-portal/releases/latest)**:

| Platform | Binary Format | Behavior |
| --- | --- | --- |
| **Windows (x64)** | `MyAI-Agent-windows-x64.exe` | Double-click to run silently in the Windows System Tray |
| **macOS (Apple Silicon)** | `MyAI-Agent-macos-arm64.zip` (`MyAI-Agent.app`) | Runs cleanly in the macOS Menu Bar (`LSUIElement=true`) |
| **Linux (x64)** | `MyAI-Agent-linux-x64.tar.gz` (`MyAI-Agent`) | Baseline `x86-64` (no AVX2 required) — System Tray or `--headless` |
| **Linux (ARM64)** | `MyAI-Agent-linux-arm64.tar.gz` (`MyAI-Agent`) | Raspberry Pi, Orange Pi & ARM64 Linux servers |

### Pairing a PC Agent in 30 Seconds
1. Make sure **Antigravity CLI (`agy`)** is installed and signed in on your PC.
2. Download and launch `MyAI-Agent` for your OS — the **AGY** icon appears in your System Tray / Menu Bar and opens `http://127.0.0.1:43120`.
3. Choose either pairing method:
   - **One-click login**: sign in with your `hotrogiaiphapso.info` username & password → the portal issues a dedicated `agyk_...` key for that PC (your password is never stored).
   - **Manual Agent Key**: open **🤖 Keys** in the Web Portal, create a key, and paste it into the PC Agent dashboard.
4. Your PC immediately appears online in the Web Portal's **Agent Selector**!

For running from source, OS autostart scripts (`install-windows.bat`, `install-macos.sh`, `install-linux.sh`), or building locally with PyInstaller, see [`agent-client/README.md`](agent-client/README.md).

---

## Server Quick Start

### Requirements
- **Node.js** `>= 22.0.0`
- **Antigravity CLI (`agy`)** installed and authenticated on the host machine (for the `local` server agent)
- **JWT Auth Backend** compatible with `/login`, `/me`, `/logout` (such as [php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api))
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
| `PORT` | `3456` | HTTP + WebSocket port Express listens on |
| `HOST` | `127.0.0.1` | Bind interface (keep loopback behind a reverse proxy) |
| `NODE_ENV` | `production` | Runtime environment |
| `AUTH_API_BASE` | — | Base URL of your JWT auth API (e.g. `https://hotrogiaiphapso.info`) |
| `ALLOW_REMOTE_USERS` | `false` | `false` = admin-only portal; `true` = non-admin users can log in and control **only** their own remote PC agents (`local` always stays admin-only) |
| `ENABLE_CLOUD_SYNC` | `true` | Sync conversation & key metadata to `/data/myai_conversations` |
| `AGY_BIN` | `~/.local/bin/agy` | Path to the `agy` CLI binary |
| `AGY_DATA_DIR` | `~/.gemini/antigravity-cli` | Path to Antigravity CLI data/brain directory |
| `DEFAULT_CWD` | — | Default workspace directory for new conversations |
| `WORKSPACES_ROOT` | — | Root directory shown in the workspace file browser |
| `DEFAULT_MODEL` | `gemini-4-neon-high` | Default model selected in the chat UI |
| `DEFAULT_MODE` | `dangerously-skip-permissions` | Default permission mode passed to `agy` |
| `DEFAULT_EFFORT` | *(empty)* | Default reasoning effort level |
| `AGY_TURN_TIMEOUT_SEC` | `0` | Per-turn timeout in seconds (`0` = unlimited) |
| `SHELL_TIMEOUT_MS` | `60000` | Timeout in milliseconds for Quick Terminal commands |

---

## Production Deployment

### Running with PM2

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 logs myai-agy
```

### Apache Reverse Proxy + WebSocket + SSL

Use [`apache/myai.hotrogiaiphapso.info.conf`](apache/myai.hotrogiaiphapso.info.conf) and [`setup-apache.sh`](setup-apache.sh). Make sure `proxy_wstunnel` is enabled and `ProxyPass /agent/ws ws://127.0.0.1:3456/agent/ws` is placed **before** `ProxyPass /`:

```bash
sudo bash setup-apache.sh
```

---

## API Reference

All `/api/*` endpoints (except `/api/health`, `/api/auth/login`, and `/api/agent-keys/pair`) require `Authorization: Bearer <jwt>`. Pass `X-Agent-Id: local` or `X-Agent-Id: remote:<keyId>` to target a specific machine.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service health check |
| `POST` | `/api/auth/login` | Authenticate against `AUTH_API_BASE` |
| `GET` | `/api/auth/me` | Current user profile, role & defaults |
| `POST` | `/api/auth/logout` | Revoke session token upstream |
| `GET` | `/api/auth/services` | Upstream auth & cloud sync service status |
| `WS` | `/agent/ws` | WebSocket tunnel endpoint for Remote PC Agents |
| `GET` | `/api/agents` | List accessible agents (`local` for admin + user's remote PCs) |
| `GET` | `/api/agents/events` | View hub + remote PC event logs |
| `GET` / `POST` | `/api/agent-keys` | List or create revocable Agent Keys (`agyk_...`) |
| `DELETE` | `/api/agent-keys/:id` | Revoke an Agent Key & disconnect live PC socket |
| `POST` | `/api/agent-keys/pair` | Pair a PC Agent directly with `AUTH_API_BASE` credentials |
| `GET` | `/api/agy/models` | Available models from `agy models` on target agent |
| `GET` | `/api/agy/usage` | Usage/quota statistics from `agy usage` on target agent |
| `GET` / `PUT` | `/api/preferences` | Read or update persisted UI preferences |
| `POST` | `/api/sync/pull` | Pull synced conversation metadata from cloud |
| `GET` | `/api/conversations` | List conversations on target agent |
| `GET` | `/api/conversations/:id` | Load full conversation transcript & metadata |
| `GET` | `/api/conversations/:id/artifacts/:name` | View conversation artifact file |
| `PATCH` / `DELETE` | `/api/conversations/:id` | Pin, rename, or delete a conversation |
| `GET` / `PUT` | `/api/notifications/config` | Read or update Push Event & Webhook alert settings (admin) |
| `POST` | `/api/notifications/auto-key` | 1-click create scoped Public API Key on `hotrogiaiphapso.info` (admin) |
| `POST` | `/api/notifications/test` | Send a test Push Event / Direct Webhook notification (admin) |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/notifications/webhooks` | Manage `hotrogiaiphapso.info` Webhooks & view recent deliveries (admin) |
| `POST` | `/api/chat/upload` | Upload image/file attachment (up to 15MB) to target agent workspace |
| `POST` | `/api/chat/stream` | Start an `agy` turn on target agent and stream SSE events |
| `POST` | `/api/chat/attach` | Re-attach SSE stream to an active background run |
| `POST` | `/api/chat/stop` | Stop an active background run |
| `GET` | `/api/chat/active` | List currently running background turns |
| `GET` | `/api/system/info` | CPU, RAM, disk, workspaces & PM2 info on target agent |
| `POST` | `/api/system/exec` | Execute a quick shell command on target agent |
| `GET` | `/api/system/files` | Browse files on target agent |
| `GET` | `/api/system/file-preview` | Preview file contents on target agent |
| `POST` | `/api/system/file-save` | Save edited text file (up to 4MB) on target agent |
| `POST` | `/api/system/file-upload` | Upload a file (up to 15MB) into current directory on target agent |
| `GET` | `/api/system/file-download` | Download a file from target agent |
| `POST` | `/api/system/file-mkdir` | Create a new directory on target agent |
| `POST` | `/api/system/file-create` | Create a new file on target agent |
| `POST` | `/api/system/file-rename` | Rename/move a file or directory on target agent |
| `POST` | `/api/system/file-delete` | Delete a file or directory (with system path guards) on target agent |
| `GET` | `/api/system/file-search` | Recursive filename search inside directory on target agent |

---

## Project Structure

```text
antigravity-web-portal/
├── server.js                      # Express app, REST, SSE & WebSocket Hub router
├── ecosystem.config.cjs           # PM2 process configuration
├── setup-apache.sh                # Apache HTTP + WebSocket (/agent/ws) + SSL script
├── apache/                        # Reverse-proxy Apache config template
├── .github/workflows/
│   └── build-agent.yml            # CI/CD: builds Windows .exe, macOS .app & Linux binary
├── src/
│   ├── config.js                  # Environment loader & defaults
│   ├── auth.js                    # JWT proxy, admin-only local guard & multi-user gate
│   ├── agentKeyStore.js           # SHA-256 hashed Agent Keys (`agyk_...`) & cloud sync
│   ├── agentHub.js                # WebSocket Hub, RPC multiplexer, remote runs & event logs
│   ├── agyService.js              # Local Antigravity CLI runner & background sessions
│   ├── cloudSync.js               # Optional MongoDB metadata sync client
│   ├── notifyService.js           # hotrogiaiphapso.info Push Events & Direct Webhook alerts
│   ├── p2psyncService.js          # P2PSync CLI/SQLite/Daemon integration & folder file ops
│   └── systemService.js           # Quick shell, file browser (edit/upload/download) & telemetry
├── public/
│   ├── index.html                 # Mobile-first iOS Safari PWA chat shell
│   ├── app.js                     # Chat UI, Agent selector, rich tool cards & page nav
│   ├── styles.css                 # Responsive light/dark chat theme
│   ├── files.html                 # Dedicated full-page File Manager (/files)
│   ├── files.js                   # File Explorer, Code/Image/MD Studio, Editor & Shell
│   ├── files.css                  # Responsive Desktop + iOS Safari File Manager theme
│   ├── terminal.html              # Dedicated full-screen Pro PTY Terminal (/terminal)
│   ├── terminal.js                # Multi-tab xterm.js, sticky Ctrl/Alt, auto-repeat & History drawer
│   ├── terminal.css               # Edge-to-edge terminal canvas + Blink/Termius mobile key deck
│   ├── p2psync.html               # Dedicated P2PSync Visualizer & Synced Folder Studio (/p2psync)
│   ├── p2psync.js                 # Topology visualizer, Folder ID join/add/delete, upload/download
│   ├── p2psync.css                # Responsive Desktop + iOS Safari P2PSync theme
│   ├── server.html                # Dedicated Server, PM2, AGY Quota & Cloud Services (/server)
│   ├── agents.html                # Dedicated PC Agents, Keys, Event Logs & Webhooks (/agents, /notifications)
│   ├── prompts.html               # Dedicated Quick Prompts Studio (/prompts)
│   ├── pages.js                   # Shared controller for /server, /agents and /prompts
│   ├── pages.css                  # Shared responsive multi-page theme (Desktop + iOS Safari)
│   ├── manifest.webmanifest       # PWA manifest
│   ├── icon.svg                   # App icon
│   └── robots.txt                 # Disallow search engine indexing
└── agent-client/                  # Cross-platform PC Agent Client (Win/Mac/Linux)
    ├── tray_app.py                # System Tray / Menu Bar app + Start-with-OS menu & headless fallback
    ├── autostart.py               # Cross-platform OS autostart (Win Registry, macOS LaunchAgent, Linux)
    ├── local_ui.py                # Local dashboard (127.0.0.1:43120) & live Event Logs
    ├── ws_client.py               # Resilient WebSocket client & RPC dispatcher
    ├── agent_core.py              # Cross-platform AGY runner, history, shell & rotating logs
    ├── build-binary.py            # PyInstaller builder (.exe / .app / Linux binary)
    ├── install-windows.bat        # Windows background autostart installer
    ├── install-macos.sh           # macOS LaunchAgent installer
    ├── install-linux.sh           # Linux desktop autostart / systemd user service installer
    └── README.md                  # PC Agent documentation
```

---

## Related Projects

- **[php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api)** — Companion PHP + MongoDB Atlas JWT Auth & Dynamic REST API platform used for authentication and conversation/key metadata sync.

---

## License

Released under the [MIT License](LICENSE).
