#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

echo "=== Cài đặt MyAI PC Agent (Linux Systray / Headless Background Service) ==="
if ! command -v python3 >/dev/null 2>&1; then
  echo "[LỖI] Không tìm thấy python3."
  exit 1
fi

if [[ ! -d ".venv" ]]; then
  python3 -m venv .venv
fi

./.venv/bin/pip install --upgrade pip -q
./.venv/bin/pip install -r requirements.txt -q

if [[ -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ]]; then
  AUTOSTART_DIR="$HOME/.config/autostart"
  mkdir -p "$AUTOSTART_DIR"
  cat > "$AUTOSTART_DIR/myai-agent.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=MyAI PC Agent
Comment=Connect local AGY CLI to MyAI Web Portal
Exec=${DIR}/.venv/bin/python3 ${DIR}/tray_app.py
Path=${DIR}
Terminal=false
X-GNOME-Autostart-enabled=true
EOF
  echo "[OK] Đã thêm autostart desktop tại $AUTOSTART_DIR/myai-agent.desktop"
  nohup "${DIR}/.venv/bin/python3" "${DIR}/tray_app.py" >/dev/null 2>&1 &
  echo "[OK] Đã khởi chạy MyAI Agent trên System Tray! Mở http://127.0.0.1:43120 để ghép nối."
else
  SVC_DIR="$HOME/.config/systemd/user"
  mkdir -p "$SVC_DIR"
  cat > "$SVC_DIR/myai-agent.service" <<EOF
[Unit]
Description=MyAI PC Agent (AGY WebSocket Tunnel)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${DIR}
ExecStart=${DIR}/.venv/bin/python3 ${DIR}/tray_app.py --headless
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now myai-agent.service
  echo "[OK] Đã cài đặt & chạy dịch vụ nền systemd --user (myai-agent.service) ở chế độ headless!"
  echo "Xem log: tail -f ~/.myai-agent/events.log"
fi
