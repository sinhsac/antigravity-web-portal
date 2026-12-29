#!/usr/bin/env python3
"""
Builds standalone MyAI Extended Agent executable (Windows .exe / Linux / macOS)
and stamps BUILD_VERSION + BUILD_COMMIT into build_info.py.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VERSION = os.environ.get("BUILD_VERSION", "1.4.0").lstrip("v")


def resolve_commit() -> str:
    env_sha = os.environ.get("BUILD_COMMIT") or os.environ.get("GITHUB_SHA") or ""
    if env_sha:
        return env_sha[:7]
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=str(ROOT), text=True).strip()
    except Exception:
        return "dev"


def main() -> int:
    os.chdir(ROOT)
    commit = resolve_commit()
    (ROOT / "build_info.py").write_text(
        f'BUILD_VERSION = "{VERSION}"\nBUILD_COMMIT = "{commit}"\n',
        encoding="utf-8",
    )
    print(f"Stamped build_info.py: v{VERSION} ({commit})")

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--name",
        "MyAI-Extended",
        "--hidden-import",
        "websockets",
        "--hidden-import",
        "websockets.legacy",
        "--hidden-import",
        "websockets.legacy.client",
        "--hidden-import",
        "serial",
        "--hidden-import",
        "serial.tools.list_ports",
        "--hidden-import",
        "build_info",
        "extended_agent.py",
    ]
    print("Running:", " ".join(cmd))
    return subprocess.call(cmd)


if __name__ == "__main__":
    raise SystemExit(main())
