#!/usr/bin/env python3
"""
Build a standalone executable (MyAI-Agent.exe on Windows, MyAI-Agent on macOS/Linux)
using PyInstaller:
    pip install pyinstaller
    python3 build-binary.py
"""

import subprocess
import sys

cmd = [
    sys.executable,
    "-m",
    "PyInstaller",
    "--onefile",
    "--windowed",
    "--name",
    "MyAI-Agent",
    "tray_app.py",
]
print("Running:", " ".join(cmd))
raise SystemExit(subprocess.call(cmd))
