# Antigravity Web Portal (`agy` Web UI)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![PM2 Ready](https://img.shields.io/badge/PM2-Ready-2B037A?logo=pm2&logoColor=white)](https://pm2.keymetrics.io/)

A self-hosted, mobile-first web chat and remote server control portal for **Antigravity CLI (`agy`)** — featuring real-time SSE streaming, background agent runs with live stream re-attach, quick shell execution, workspace file browser, system & quota monitoring, and admin-only JWT authentication powered by **[php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api)**.

---

## Key Features

- **Real-Time Streaming Chat with Antigravity CLI (`agy`)**
  - Streams Markdown responses with syntax-highlighted code blocks and one-click copy.
  - Renders live **Thinking** blocks and **Tool Calls** (`run_command`, `read_file`, `edit_file`, `write_file`, etc.) as the agent works.
  - Switch **Model** (`agy models`), **Mode** (`Full Auto`, `Auto`, `Accept Edits`, `Plan`), **Effort**, and **Workspace (`CWD`)** on the fly, or abort any turn immediately with **Stop**.
- **Background Execution & Live Stream Re-Attach**
  - Agent turns execute independently on the server — locking your phone, closing the browser tab, or switching conversations will **not** cancel an active run.
  - Re-opening an active conversation automatically re-attaches to the live stream (`/api/chat/attach`) so you never lose output.
- **Unified Conversation History & Optional Cloud Sync**
  - Automatically discovers and resumes local `agy` sessions (`--conversation`) created from either the web portal or SSH/CLI.
  - Pin, rename, search, delete conversations, inspect generated artifacts, and optionally sync metadata to MongoDB via [php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api).
- **Direct Server Control**
  - **Quick Terminal (`>_ Shell`)**: run shell commands directly from the terminal drawer or inline with `/sh <command>`.
  - **Workspace File Browser**: browse directories, preview source files, and switch active `CWD` with a single tap.
  - **System & Quota Panel**: live CPU/RAM/Disk metrics, PM2 process overview, `agy usage` quota tracking, and upstream auth service health.
- **Hardened Admin-Only Security**
  - Authenticates against an external JWT API (`/login`, `/me`, `/logout`) and strictly enforces `role === 'admin'` in code ([`src/auth.js`](src/auth.js)); non-admin or disabled accounts receive `403` and have their token revoked immediately.
  - Protected with `helmet` CSP headers, strict login rate limiting (`express-rate-limit`), `robots.txt`, and `X-Robots-Tag: noindex, nofollow, noarchive`.
- **Mobile-First PWA Experience**
  - Responsive light UI optimized for iOS Safari & Android mobile browsers with installable Web App Manifest (`manifest.webmanifest`).

---

## Architecture Overview

```text
Browser / Mobile PWA (public/)
        │  HTTPS + Bearer JWT + SSE Stream
        ▼
Apache / Nginx Reverse Proxy
        │  ProxyPass -> 127.0.0.1:3456
        ▼
Node.js + Express Server (server.js)
  ├── src/agyService.js    ──▶ Local Antigravity CLI (`agy`) + Background Run Manager
  ├── src/systemService.js ──▶ Quick Shell, File Browser, CPU/RAM/Disk & PM2 Metrics
  ├── src/auth.js          ──▶ Admin-Only JWT Verification (php-mongo-jwt-api)
  └── src/cloudSync.js     ──▶ Optional Conversation Metadata Sync (/data/myai_conversations)
```

---

## Requirements

- **Node.js** `>= 22.0.0`
- **Antigravity CLI (`agy`)** installed and authenticated on the host machine
- **JWT Auth Backend** compatible with `/login`, `/me`, `/logout` (such as [php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api))
- Optional: **PM2** and **Apache2 / Nginx** with HTTPS for production deployment

---

## Quick Start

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
| `PORT` | `3456` | HTTP port Express listens on |
| `HOST` | `127.0.0.1` | Bind interface (keep loopback behind a reverse proxy) |
| `NODE_ENV` | `production` | Runtime environment |
| `AUTH_API_BASE` | — | Base URL of your JWT auth API (e.g. `https://api.example.com`) |
| `ENABLE_CLOUD_SYNC` | `true` | Sync conversation metadata to `/data/myai_conversations` |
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

Update paths in [`ecosystem.config.cjs`](ecosystem.config.cjs) as needed, then start:

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 logs myai-agy
```

### Apache Reverse Proxy + SSL

An example Apache virtual host configuration is provided in [`apache/myai.hotrogiaiphapso.info.conf`](apache/myai.hotrogiaiphapso.info.conf) along with [`setup-apache.sh`](setup-apache.sh). Adapt the domain name and paths to your server, ensure proxy buffering is disabled for SSE endpoints (`/api/chat/stream` and `/api/chat/attach`), and enable TLS with Certbot.

---

## API Reference

All `/api/*` endpoints (except `/api/health` and `/api/auth/login`) require `Authorization: Bearer <admin-jwt>`.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service health check |
| `POST` | `/api/auth/login` | Authenticate admin user against `AUTH_API_BASE` |
| `GET` | `/api/auth/me` | Current admin profile & default configuration |
| `POST` | `/api/auth/logout` | Revoke session token upstream |
| `GET` | `/api/auth/services` | Upstream auth & cloud sync service status |
| `GET` | `/api/agy/models` | Available models from `agy models` |
| `GET` | `/api/agy/usage` | Usage/quota statistics from `agy usage` |
| `GET` / `PUT` | `/api/preferences` | Read or update persisted UI preferences |
| `POST` | `/api/sync/pull` | Pull synced conversation metadata from cloud |
| `GET` | `/api/conversations` | List local + synced conversations |
| `GET` | `/api/conversations/:id` | Load conversation transcript & metadata |
| `GET` | `/api/conversations/:id/artifacts/:name` | View conversation artifact file |
| `PATCH` / `DELETE` | `/api/conversations/:id` | Pin, rename, or delete a conversation |
| `POST` | `/api/chat/stream` | Start an `agy` turn and stream SSE events |
| `POST` | `/api/chat/attach` | Re-attach SSE stream to an active background run |
| `POST` | `/api/chat/stop` | Stop an active background run |
| `GET` | `/api/chat/active` | List currently running background turns |
| `GET` | `/api/system/info` | CPU, RAM, disk, and PM2 process info |
| `POST` | `/api/system/exec` | Execute a quick shell command |
| `GET` | `/api/system/files` | Browse files inside workspaces |
| `GET` | `/api/system/file-preview` | Preview file contents |

---

## Project Structure

```text
antigravity-web-portal/
├── server.js                 # Express app, security headers, REST & SSE endpoints
├── ecosystem.config.cjs      # PM2 process configuration
├── setup-apache.sh           # Apache vhost + SSL helper script
├── apache/                   # Reverse-proxy Apache config template
├── src/
│   ├── config.js             # Environment loader & defaults
│   ├── auth.js               # Admin-only JWT proxy & verification middleware
│   ├── agyService.js         # Antigravity CLI runner, background sessions & SSE broadcaster
│   ├── cloudSync.js          # Optional MongoDB metadata sync client
│   └── systemService.js      # Quick shell, file browser, host & PM2 telemetry
└── public/
    ├── index.html            # Mobile-first PWA shell
    ├── app.js                # Chat UI, live SSE streaming, re-attach & drawers
    ├── styles.css            # Responsive light theme
    ├── manifest.webmanifest  # PWA manifest
    └── robots.txt            # Disallow search engine indexing
```

---

## Related Projects

- **[php-mongo-jwt-api](https://github.com/sinhsac/php-mongo-jwt-api)** — Companion PHP + MongoDB Atlas JWT Auth & Dynamic REST API platform used for authentication and conversation metadata sync.

---

## License

Released under the [MIT License](LICENSE).
