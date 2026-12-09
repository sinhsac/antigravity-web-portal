#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

echo "=== Cài đặt MyAI PC Agent (macOS Menu Bar + Background LaunchAgent) ==="
if ! command -v python3 >/dev/null 2>&1; then
  echo "[LỖI] Không tìm thấy python3. Hãy cài Python 3 (brew install python)."
  exit 1
fi

if [[ ! -d ".venv" ]]; then
  python3 -m venv .venv
fi

./.venv/bin/pip install --upgrade pip -q
./.venv/bin/pip install -r requirements.txt -q

PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$PLIST_DIR/info.hotrogiaiphapso.myai-agent.plist"
mkdir -p "$PLIST_DIR" "$HOME/.myai-agent"

cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>info.hotrogiaiphapso.myai-agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>${DIR}/.venv/bin/python3</string>
    <string>${DIR}/tray_app.py</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${DIR}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${HOME}/.myai-agent/launchd-out.log</string>
  <key>StandardErrorPath</key>
  <string>${HOME}/.myai-agent/launchd-err.log</string>
</dict>
</plist>
EOF

launchctl unload "$PLIST_PATH" 2>/dev/null || true
launchctl load "$PLIST_PATH"

echo "[OK] MyAI Agent đã chạy ngầm trên thanh Menu Bar và tự khởi chạy khi đăng nhập!"
echo "Mở http://127.0.0.1:43120 hoặc bấm icon AGY trên Menu Bar để ghép nối."
