#!/usr/bin/env python3
"""
Cross-platform PyInstaller builder for MyAI PC Agent.
Produces standalone executables with zero Python dependency on end-user machines:
  - Windows: dist/MyAI-Agent.exe  (silent systray app with AGY icon)
  - macOS:   dist/MyAI-Agent.app  (Menu Bar app with LSUIElement=true)
  - Linux:   dist/MyAI-Agent      (standalone ELF binary, systray + headless fallback)

Usage:
    pip install -r requirements.txt pyinstaller
    python3 build-binary.py
"""

from __future__ import annotations

import os
import plistlib
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent
BUILD_ASSETS = ROOT / "build_assets"


def generate_icons() -> Path:
    BUILD_ASSETS.mkdir(exist_ok=True)
    size = 256
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([12, 12, 244, 244], radius=56, fill=(37, 99, 235, 255))
    draw.polygon([(128, 52), (66, 196), (98, 196), (110, 164), (146, 164), (158, 196), (190, 196)], fill=(255, 255, 255, 255))
    draw.polygon([(128, 94), (114, 138), (142, 138)], fill=(37, 99, 235, 255))
    draw.ellipse([166, 166, 242, 242], fill=(255, 255, 255, 255))
    draw.ellipse([176, 176, 232, 232], fill=(6, 182, 212, 255))

    png_path = BUILD_ASSETS / "icon.png"
    img.save(png_path, format="PNG")

    if sys.platform.startswith("win"):
        ico_path = BUILD_ASSETS / "icon.ico"
        img.save(ico_path, format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
        return ico_path

    if sys.platform == "darwin":
        icns_path = BUILD_ASSETS / "icon.icns"
        try:
            img.save(icns_path, format="ICNS")
            return icns_path
        except Exception:
            return png_path

    return png_path


def main() -> int:
    os.chdir(ROOT)
    icon_path = generate_icons()

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--name",
        "MyAI-Agent",
        "--hidden-import",
        "websockets",
        "--hidden-import",
        "websockets.legacy",
        "--hidden-import",
        "websockets.legacy.client",
        "--hidden-import",
        "PIL",
        "--hidden-import",
        "pystray",
        "--hidden-import",
        "agent_ext",
        "--hidden-import",
        "media_guard",
    ]

    if sys.platform.startswith("win"):
        cmd += [
            "--onefile",
            "--windowed",
            "--icon",
            str(icon_path),
            "--hidden-import",
            "pystray._win32",
        ]
    elif sys.platform == "darwin":
        cmd += [
            "--windowed",
            "--icon",
            str(icon_path),
            "--hidden-import",
            "pystray._darwin",
        ]
    else:
        cmd += [
            "--onefile",
            "--hidden-import",
            "pystray._xorg",
            "--hidden-import",
            "pystray._appindicator",
            "--hidden-import",
            "pystray._gtk",
        ]

    cmd.append("tray_app.py")
    print("Building MyAI-Agent:", " ".join(cmd))
    rc = subprocess.call(cmd)
    if rc != 0:
        return rc

    # On macOS, set LSUIElement=true so MyAI-Agent lives cleanly in the Menu Bar (no Dock clutter)
    if sys.platform == "darwin":
        plist_path = ROOT / "dist" / "MyAI-Agent.app" / "Contents" / "Info.plist"
        if plist_path.exists():
            with plist_path.open("rb") as f:
                plist = plistlib.load(f)
            plist["LSUIElement"] = True
            plist["CFBundleIdentifier"] = "info.hotrogiaiphapso.myai-agent"
            plist["NSHighResolutionCapable"] = True
            with plist_path.open("wb") as f:
                plistlib.dump(plist, f)
            print("Patched Info.plist with LSUIElement=true")

    print("Build finished successfully! Check ./dist/")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
