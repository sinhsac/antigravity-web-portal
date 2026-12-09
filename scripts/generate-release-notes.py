#!/usr/bin/env python3
"""
Generates a rich, structured GitHub Release description (Markdown) for every tag push:
  1. Extracts curated highlights from CHANGELOG.md for the current tag (if present)
  2. Extracts annotated git tag notes (if present)
  3. Automatically groups commits since the previous v* tag by Conventional Commit type
  4. Renders a clear Platform Download & Compatibility table + Quick Upgrade guide
  5. Embeds SHA256SUMS.txt checksums directly in the Release body
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Optional

ROOT = Path(__file__).resolve().parent.parent


def run_git(args: List[str]) -> str:
    res = subprocess.run(["git", *args], cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
    return res.stdout.strip() if res.returncode == 0 else ""


def extract_changelog_section(tag: str) -> str:
    changelog = ROOT / "CHANGELOG.md"
    if not changelog.exists():
        return ""
    text = changelog.read_text(encoding="utf-8", errors="replace")
    ver = tag.lstrip("v")
    # Match "## [v1.3.0]" or "## v1.3.0" or "## [1.3.0]"
    pattern = re.compile(rf"^##\s+\[?v?{re.escape(ver)}\]?(?:\s+-\s+.*)?$", re.MULTILINE)
    m = pattern.search(text)
    if not m:
        return ""
    rest = text[m.end():]
    next_hdr = re.search(r"^##\s+\[?v?\d+\.\d+", rest, re.MULTILINE)
    section = rest[: next_hdr.start()] if next_hdr else rest
    return section.strip().strip("-").strip()


def find_previous_tag(current_tag: str) -> Optional[str]:
    tags_raw = run_git(["tag", "--list", "v*", "--sort=-creatordate"])
    tags = [t.strip() for t in tags_raw.splitlines() if t.strip()]
    for idx, t in enumerate(tags):
        if t == current_tag and idx + 1 < len(tags):
            return tags[idx + 1]
    for t in tags:
        if t != current_tag:
            return t
    return None


def collect_grouped_commits(prev_tag: Optional[str], current_tag: str, repo: str) -> str:
    rev_range = f"{prev_tag}..{current_tag}" if prev_tag else current_tag
    raw = run_git(["log", rev_range, "--no-merges", "--pretty=format:%h|%s"])
    if not raw:
        return ""

    groups: Dict[str, List[str]] = {
        "feat": [],
        "fix": [],
        "sec": [],
        "other": [],
    }

    for line in raw.splitlines():
        if "|" not in line:
            continue
        sha, subj = line.split("|", 1)
        sha = sha.strip()
        subj = subj.strip()
        link = f"[`{sha}`](https://github.com/{repo}/commit/{sha})"
        lower = subj.lower()
        if lower.startswith("feat"):
            groups["feat"].append(f"- {subj} ({link})")
        elif lower.startswith("fix"):
            groups["fix"].append(f"- {subj} ({link})")
        elif lower.startswith(("sec", "perf")):
            groups["sec"].append(f"- {subj} ({link})")
        else:
            groups["other"].append(f"- {subj} ({link})")

    out: List[str] = []
    if groups["feat"]:
        out.extend(["#### 🚀 Tính năng mới (Features)", *groups["feat"], ""])
    if groups["fix"]:
        out.extend(["#### 🐛 Sửa lỗi (Bug Fixes)", *groups["fix"], ""])
    if groups["sec"]:
        out.extend(["#### 🔒 Bảo mật & Hiệu năng (Security & Performance)", *groups["sec"], ""])
    if groups["other"]:
        out.extend(["#### 🛠 Cải tiến kỹ thuật, CI/CD & Tài liệu", *groups["other"], ""])
    return "\n".join(out).strip()


def main() -> int:
    tag = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("GITHUB_REF_NAME") or "").strip()
    sums_file = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("all-assets/SHA256SUMS.txt")
    out_file = Path(sys.argv[3]) if len(sys.argv) > 3 else Path("RELEASE_NOTES.md")
    repo = os.environ.get("GITHUB_REPOSITORY") or "sinhsac/antigravity-web-portal"

    if not tag:
        tag = run_git(["describe", "--tags", "--abbrev=0"]) or "v1.3.0"

    prev_tag = find_previous_tag(tag)
    changelog_sec = extract_changelog_section(tag)
    commits_sec = collect_grouped_commits(prev_tag, tag, repo)
    sums_text = sums_file.read_text(encoding="utf-8", errors="replace").strip() if sums_file.exists() else ""

    lines: List[str] = [
        f"## MyAI PC Agent & Antigravity Web Portal `{tag}`",
        "",
        "Bản phát hành thực thi độc lập (**không cần cài đặt Python**) giúp kết nối máy tính cá nhân / máy chủ (Windows, macOS, Linux x64 & ARM64) có cài `agy` lên **Antigravity Web Portal** qua đường hầm WebSocket bảo mật.",
        "",
    ]

    if changelog_sec:
        lines.extend([changelog_sec, ""])

    if commits_sec:
        lines.extend(
            [
                "<details>",
                f"<summary><b>📜 Danh sách Commit chi tiết ({prev_tag + ' → ' + tag if prev_tag else tag})</b></summary>",
                "",
                commits_sec,
                "",
                "</details>",
                "",
            ]
        )

    lines.extend(
        [
            "---",
            "",
            "### 📦 Tải bộ cài đặt theo Hệ điều hành (Prebuilt Binaries)",
            "",
            "| Hệ điều hành / Kiến trúc | File tải về | Hướng dẫn chạy nhanh |",
            "| --- | --- | --- |",
            "| **Windows 10/11 (x64)** | `MyAI-Agent-windows-x64.exe` | Nhấp đúp chạy trực tiếp — tự ẩn xuống khay System Tray (biểu tượng **AGY**) |",
            "| **macOS (Apple Silicon M1–M4)** | `MyAI-Agent-macos-arm64.zip` | Giải nén `MyAI-Agent.app`, kéo vào `Applications` và mở (chạy gọn trên thanh Menu Bar) |",
            "| **Linux (x86_64 — tương thích mọi CPU 64-bit, không yêu cầu AVX2)** | `MyAI-Agent-linux-x64.tar.gz` | `tar -xzf MyAI-Agent-linux-x64.tar.gz && ./MyAI-Agent` (Desktop Tray hoặc `--headless` trên Server) |",
            "| **Linux (ARM64 — Raspberry Pi / VPS ARM)** | `MyAI-Agent-linux-arm64.tar.gz` | `tar -xzf MyAI-Agent-linux-arm64.tar.gz && ./MyAI-Agent` |",
            "",
            "> **💡 Nâng cấp nhanh 1 chạm (từ bản v1.3.0+):** Mở trang **`/agents`** trên Web Portal → bấm nút **⬆ Cập nhật ngay** cạnh máy cần nâng cấp (hoặc bấm **🔄 Cập nhật** trên Dashboard cục bộ `http://127.0.0.1:43120`). Agent sẽ tự tải bản mới, đối chiếu mã băm SHA-256 và tự khởi động lại.",
            "",
        ]
    )

    if sums_text:
        lines.extend(
            [
                "### 🔐 Mã kiểm tra toàn vẹn `SHA256SUMS.txt`",
                "",
                "```text",
                sums_text,
                "```",
                "",
            ]
        )

    if prev_tag:
        lines.append(f"**So sánh toàn bộ thay đổi mã nguồn:** https://github.com/{repo}/compare/{prev_tag}...{tag}")

    out_file.write_text("\n".join(lines).strip() + "\n", encoding="utf-8")
    print(f"Generated release notes at {out_file} ({out_file.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
