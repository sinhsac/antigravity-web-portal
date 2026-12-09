#!/usr/bin/env python3
"""
MyAI PC Agent — Cross-Platform Systray + Background Daemon (Windows, macOS, Linux).
Runs silently in the system tray with dynamic status icon, Event Log Dashboard,
and automatic headless fallback on Linux servers without a desktop display.
"""

from __future__ import annotations

import argparse
import os
import signal
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path
from typing import Any

import autostart
from agent_core import (
    AGENT_VERSION,
    EVENT_LOG_FILE,
    IS_MAC,
    IS_WINDOWS,
    AgentRuntime,
    EventLogger,
    check_for_updates,
    load_config,
    save_config,
)
from local_ui import start_local_ui_server
from ws_client import AgentWebSocketClient


def open_path_native(path: Path) -> None:
    try:
        if IS_WINDOWS:
            os.startfile(str(path))  # type: ignore[attr-defined]
        elif IS_MAC:
            subprocess.Popen(["open", str(path)])
        else:
            subprocess.Popen(["xdg-open", str(path)])
    except Exception:
        pass


def build_tray_icon_image(status: str) -> Any:
    from PIL import Image, ImageDraw

    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Crisp blue rounded square badge
    draw.rounded_rectangle([4, 4, 60, 60], radius=14, fill=(37, 99, 235, 255))
    # Stylized 'A' mark in white
    draw.polygon([(32, 14), (18, 48), (25, 48), (28, 40), (36, 40), (39, 48), (46, 48)], fill=(255, 255, 255, 255))
    draw.polygon([(32, 24), (29, 34), (35, 34)], fill=(37, 99, 235, 255))

    dot_colors = {
        "online": (34, 197, 94, 255),      # green
        "busy": (6, 182, 212, 255),        # cyan
        "connecting": (245, 158, 11, 255), # amber
        "offline": (239, 68, 68, 255),     # red
        "unpaired": (239, 68, 68, 255),    # red
    }
    dot_fill = dot_colors.get(status, (148, 163, 184, 255))
    draw.ellipse([40, 40, 62, 62], fill=(255, 255, 255, 255))
    draw.ellipse([43, 43, 59, 59], fill=dot_fill)
    return img


def can_use_systray(force_headless: bool) -> bool:
    if force_headless:
        return False
    if sys.platform.startswith("linux") and not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        return False
    try:
        import pystray  # noqa: F401
        from PIL import Image  # noqa: F401
        return True
    except Exception:
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description="MyAI PC Agent (Windows/macOS/Linux Systray Client)")
    parser.add_argument("--server", help="WebSocket server URL (e.g. wss://myai.hotrogiaiphapso.info/agent/ws)")
    parser.add_argument("--key", help="Agent Key (agyk_...)")
    parser.add_argument("--name", help="Display name for this PC")
    parser.add_argument("--cwd", help="Default working directory")
    parser.add_argument("--agy-bin", help="Path to agy CLI executable")
    parser.add_argument("--ui-port", type=int, help="Local Event Log & Config UI port (default 43120)")
    parser.add_argument("--headless", action="store_true", help="Run without system tray icon (for headless servers)")
    parser.add_argument("--open-ui", action="store_true", help="Open local dashboard in browser on startup")
    parser.add_argument("--enable-autostart", action="store_true", help="Enable starting automatically with OS")
    parser.add_argument("--disable-autostart", action="store_true", help="Disable starting automatically with OS")
    args = parser.parse_args()

    cfg = load_config()
    changed = False
    if args.server:
        cfg["server_url"] = args.server.strip()
        http_base = cfg["server_url"].replace("wss://", "https://").replace("ws://", "http://")
        if "/agent/ws" in http_base:
            cfg["portal_url"] = http_base.split("/agent/ws")[0]
        changed = True
    if args.key:
        cfg["agent_key"] = args.key.strip()
        changed = True
    if args.name:
        cfg["agent_name"] = args.name.strip()
        changed = True
    if args.cwd:
        cfg["default_cwd"] = str(Path(args.cwd).expanduser().resolve())
        changed = True
    if args.agy_bin:
        cfg["agy_bin"] = args.agy_bin.strip()
        changed = True
    if args.ui_port:
        cfg["ui_port"] = args.ui_port
        changed = True
    if changed:
        save_config(cfg)

    events = EventLogger()
    events.log("info", "startup", f"Khởi chạy MyAI PC Agent ({cfg.get('agent_name')})")

    if args.enable_autostart:
        st = autostart.set_enabled(True)
        events.log("info", "autostart", f"Đã bật khởi động cùng OS ({st.get('method')})")
    elif args.disable_autostart:
        st = autostart.set_enabled(False)
        events.log("info", "autostart", f"Đã tắt khởi động cùng OS ({st.get('method')})")

    runtime = AgentRuntime(cfg, events)
    ui_port = int(cfg.get("ui_port") or 43120)
    ui_url = f"http://127.0.0.1:{ui_port}"

    tray_icon_holder = {"icon": None}

    def on_status_change(status: str, detail: str) -> None:
        icon = tray_icon_holder.get("icon")
        if icon is not None:
            try:
                icon.icon = build_tray_icon_image(status)
                icon.title = f"MyAI Agent — {detail}"[:120]
                icon.update_menu()
            except Exception:
                pass

    ws_client = AgentWebSocketClient(runtime, events, on_status_change=on_status_change)
    ui_server = start_local_ui_server(runtime, ws_client, events, port=ui_port)
    ws_client.start()

    # Background startup update check (non-blocking)
    def bg_update_check() -> None:
        time.sleep(8)
        u = check_for_updates(force=False)
        if u.get("hasUpdate"):
            events.log("info", "update_available", f"Đã có bản MyAI Agent mới {u['latestVersion']} (hiện tại {u['currentVersion']}): {u['releaseUrl']}")

    threading.Thread(target=bg_update_check, daemon=True).start()

    if args.open_ui or not cfg.get("agent_key"):
        try:
            webbrowser.open(ui_url)
        except Exception:
            pass

    if can_use_systray(args.headless):
        import pystray

        def status_label(_item: Any) -> str:
            return f"Trạng thái: {ws_client.status_detail}"

        def on_open_dashboard(_icon: Any, _item: Any) -> None:
            webbrowser.open(ui_url)

        def on_open_portal(_icon: Any, _item: Any) -> None:
            webbrowser.open(runtime.config.get("portal_url") or "https://myai.hotrogiaiphapso.info")

        def on_reconnect(_icon: Any, _item: Any) -> None:
            ws_client.request_reconnect()

        def on_open_log(_icon: Any, _item: Any) -> None:
            open_path_native(EVENT_LOG_FILE)

        def on_toggle_autostart(icon: Any, _item: Any) -> None:
            try:
                next_state = not autostart.is_enabled()
                st = autostart.set_enabled(next_state)
                events.log(
                    "info",
                    "autostart",
                    f"{'Đã bật' if st.get('enabled') else 'Đã tắt'} tự khởi động cùng hệ điều hành ({st.get('method')})",
                )
                icon.update_menu()
            except Exception as e:
                events.log("error", "autostart", f"Lỗi cấu hình khởi động cùng OS: {e}")

        def on_check_updates(_icon: Any, _item: Any) -> None:
            def run_chk() -> None:
                u = check_for_updates(force=True)
                if u.get("hasUpdate"):
                    events.log("info", "update_available", f"Phát hiện bản mới {u['latestVersion']} — bắt đầu tự động cập nhật...")
                    try:
                        runtime.self_update(force=False)
                    except Exception as e:
                        events.log("warn", "self_update_fallback", f"Không thể tự cập nhật trực tiếp ({e}), mở trang Release...")
                        webbrowser.open(u.get("releaseUrl") or "https://github.com/sinhsac/antigravity-web-portal/releases/latest")
                else:
                    events.log("info", "update_check", f"Đang dùng bản mới nhất (v{AGENT_VERSION}).")
                    webbrowser.open(ui_url)
            threading.Thread(target=run_chk, daemon=True).start()

        def on_quit(icon: Any, _item: Any) -> None:
            events.log("info", "shutdown", "Đang thoát MyAI PC Agent...")
            ws_client.stop()
            ui_server.shutdown()
            icon.stop()

        menu = pystray.Menu(
            pystray.MenuItem(status_label, None, enabled=False),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("📋 Mở Dashboard & Event Logs", on_open_dashboard, default=True),
            pystray.MenuItem("🌐 Mở Web Portal", on_open_portal),
            pystray.MenuItem(
                "🚀 Khởi động cùng hệ điều hành",
                on_toggle_autostart,
                checked=lambda _item: autostart.is_enabled(),
            ),
            pystray.MenuItem(f"🔄 Kiểm tra cập nhật (v{AGENT_VERSION})", on_check_updates),
            pystray.MenuItem("↻ Kết nối lại ngay", on_reconnect),
            pystray.MenuItem("📄 Mở file events.log", on_open_log),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("✕ Thoát MyAI Agent", on_quit),
        )

        icon = pystray.Icon(
            "myai_agent",
            build_tray_icon_image(ws_client.status),
            f"MyAI Agent — {ws_client.status_detail}",
            menu,
        )
        tray_icon_holder["icon"] = icon
        icon.run()
    else:
        events.log("info", "headless", f"Chạy ở chế độ headless. Dashboard cục bộ: {ui_url}")
        stop_flag = False

        def handle_sig(_sig: Any, _frame: Any) -> None:
            nonlocal stop_flag
            stop_flag = True

        signal.signal(signal.SIGINT, handle_sig)
        signal.signal(signal.SIGTERM, handle_sig)
        while not stop_flag:
            time.sleep(0.5)
        ws_client.stop()
        ui_server.shutdown()


if __name__ == "__main__":
    main()
