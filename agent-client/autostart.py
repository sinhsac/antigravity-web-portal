#!/usr/bin/env python3
"""
Cross-platform OS autostart manager for MyAI PC Agent (Windows, macOS, Linux).
Works for both standalone PyInstaller executables (.exe / .app / ELF) and Python source runs,
with zero admin/root privileges required.
"""

from __future__ import annotations

import os
import plistlib
import shlex
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List

APP_NAME = "MyAI-Agent"
MAC_LABEL = "info.hotrogiaiphapso.myai-agent"


def _is_windows() -> bool:
    return sys.platform.startswith("win")


def _is_mac() -> bool:
    return sys.platform == "darwin"


def get_launch_command() -> List[str]:
    if getattr(sys, "frozen", False):
        return [str(Path(sys.executable).resolve())]

    tray_script = Path(__file__).resolve().parent / "tray_app.py"
    if _is_windows():
        pyw = Path(sys.executable).with_name("pythonw.exe")
        py_exe = str(pyw) if pyw.exists() else sys.executable
        return [py_exe, str(tray_script)]
    return [sys.executable, str(tray_script)]


def _linux_desktop_file() -> Path:
    return Path.home() / ".config" / "autostart" / "myai-agent.desktop"


def _linux_systemd_file() -> Path:
    return Path.home() / ".config" / "systemd" / "user" / "myai-agent.service"


def _mac_plist_file() -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{MAC_LABEL}.plist"


def _linux_use_desktop() -> bool:
    if _linux_systemd_file().exists():
        return False
    if _linux_desktop_file().exists():
        return True
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def is_enabled() -> bool:
    try:
        if _is_windows():
            import winreg  # type: ignore

            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Run",
                0,
                winreg.KEY_READ,
            ) as key:
                val, _ = winreg.QueryValueEx(key, APP_NAME)
                return bool(val)
        if _is_mac():
            return _mac_plist_file().exists()
        if sys.platform.startswith("linux"):
            return _linux_desktop_file().exists() or _linux_systemd_file().exists()
    except FileNotFoundError:
        return False
    except Exception:
        return False
    return False


def get_status() -> Dict[str, Any]:
    if _is_windows():
        return {
            "supported": True,
            "enabled": is_enabled(),
            "method": "Windows Registry (HKCU\\...\\Run)",
            "os": "windows",
        }
    if _is_mac():
        return {
            "supported": True,
            "enabled": is_enabled(),
            "method": f"macOS LaunchAgent ({_mac_plist_file().name})",
            "os": "macos",
        }
    if sys.platform.startswith("linux"):
        method = "XDG Desktop Autostart" if _linux_use_desktop() else "systemd --user"
        return {
            "supported": True,
            "enabled": is_enabled(),
            "method": method,
            "os": "linux",
        }
    return {"supported": False, "enabled": False, "method": "unsupported", "os": sys.platform}


def set_enabled(enable: bool) -> Dict[str, Any]:
    cmd = get_launch_command()

    if _is_windows():
        import winreg  # type: ignore

        reg_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, reg_path, 0, winreg.KEY_SET_VALUE) as key:
            if enable:
                quoted = " ".join(f'"{part}"' for part in cmd)
                winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, quoted)
            else:
                try:
                    winreg.DeleteValue(key, APP_NAME)
                except FileNotFoundError:
                    pass
        return get_status()

    if _is_mac():
        plist_path = _mac_plist_file()
        if enable:
            plist_path.parent.mkdir(parents=True, exist_ok=True)
            log_dir = Path.home() / ".myai-agent"
            log_dir.mkdir(parents=True, exist_ok=True)
            plist_data = {
                "Label": MAC_LABEL,
                "ProgramArguments": cmd,
                "RunAtLoad": True,
                "KeepAlive": False,
                "StandardOutPath": str(log_dir / "launchd-out.log"),
                "StandardErrorPath": str(log_dir / "launchd-err.log"),
            }
            with plist_path.open("wb") as f:
                plistlib.dump(plist_data, f)
        else:
            if plist_path.exists():
                try:
                    subprocess.run(["launchctl", "unload", str(plist_path)], check=False, capture_output=True)
                except Exception:
                    pass
                plist_path.unlink(missing_ok=True)
        return get_status()

    if sys.platform.startswith("linux"):
        if _linux_use_desktop():
            desktop_path = _linux_desktop_file()
            if enable:
                desktop_path.parent.mkdir(parents=True, exist_ok=True)
                exec_line = " ".join(shlex.quote(p) for p in cmd)
                content = (
                    "[Desktop Entry]\n"
                    "Type=Application\n"
                    "Name=MyAI PC Agent\n"
                    "Comment=Connect local AGY CLI to MyAI Web Portal\n"
                    f"Exec={exec_line}\n"
                    "Terminal=false\n"
                    "X-GNOME-Autostart-enabled=true\n"
                )
                desktop_path.write_text(content, encoding="utf-8")
            else:
                desktop_path.unlink(missing_ok=True)
        else:
            svc_path = _linux_systemd_file()
            if enable:
                svc_path.parent.mkdir(parents=True, exist_ok=True)
                exec_line = " ".join(shlex.quote(p) for p in [*cmd, "--headless"])
                content = (
                    "[Unit]\n"
                    "Description=MyAI PC Agent (AGY WebSocket Tunnel)\n"
                    "After=network-online.target\n\n"
                    "[Service]\n"
                    "Type=simple\n"
                    "Environment=\"PATH=%h/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\"\n"
                    f"ExecStart={exec_line}\n"
                    "Restart=always\n"
                    "RestartSec=5\n\n"
                    "[Install]\n"
                    "WantedBy=default.target\n"
                )
                svc_path.write_text(content, encoding="utf-8")
                subprocess.run(["systemctl", "--user", "daemon-reload"], check=False, capture_output=True)
                subprocess.run(["systemctl", "--user", "enable", "myai-agent.service"], check=False, capture_output=True)
            else:
                subprocess.run(["systemctl", "--user", "disable", "myai-agent.service"], check=False, capture_output=True)
                svc_path.unlink(missing_ok=True)
                subprocess.run(["systemctl", "--user", "daemon-reload"], check=False, capture_output=True)
        return get_status()

    raise RuntimeError(f"Autostart chưa được hỗ trợ trên nền tảng {sys.platform}")
