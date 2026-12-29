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
import urllib.parse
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
    short_sha = (os.environ.get("GITHUB_SHA") or run_git(["rev-parse", "--short", "HEAD"]) or "")[:7]

    asset_names: List[str] = []
    for line in sums_text.splitlines():
        parts = line.strip().split()
        if len(parts) >= 2:
            asset_names.append(parts[-1].lstrip("*./"))

    apk_name = next((n for n in asset_names if n.endswith(".apk")), "")
    ext_win_name = next((n for n in asset_names if "Extended-windows" in n and n.endswith(".exe")), "")
    ext_linux_name = next((n for n in asset_names if "Extended-linux" in n and n.endswith(".tar.gz")), "")
    pri_win_name = next((n for n in asset_names if "Agent-windows-x64-v" in n and n.endswith(".exe")), "MyAI-Agent-windows-x64.exe")

    lines: List[str] = [
        f"## MyAI PC Agent & Extended Android/PC `{tag}` (`{short_sha}`)",
        "",
        "Bản phát hành thực thi độc lập (**không cần cài đặt Python**) gồm cả **Primary PC Agent (máy A cài `agy`)** và **Extended Agent (Android APK / PC B không cài `agy`)** giao tiếp thống nhất qua MyAI Server.",
        "",
    ]

    if apk_name:
        apk_url = f"https://github.com/{repo}/releases/download/{tag}/{apk_name}"
        qr_img = f"https://api.qrserver.com/v1/create-qr-code/?size=220x220&data={urllib.parse.quote(apk_url, safe='')}"
        lines.extend(
            [
                "### 📲 Quét mã QR để tải nhanh Android Extended Agent (`.apk`)",
                "",
                f'<p align="left"><a href="{apk_url}"><img src="{qr_img}" alt="QR Tải Android APK {tag}" width="220" height="220" /></a></p>',
                "",
                f"- **Link tải APK trực tiếp:** [`{apk_name}`]({apk_url})",
                f"- **Phiên bản / Commit:** `{tag}` (`{short_sha}`)",
                "- Cài xong mở app → cấp quyền **All Files & Camera** → ghép nối bằng tài khoản `hotrogiaiphapso.info` (quyền `user` hoặc `admin`).",
                "",
            ]
        )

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
            "| Hệ điều hành / Vai trò | File tải về | Hướng dẫn chạy nhanh |",
            "| --- | --- | --- |",
            f"| **📱 Android (Extended Agent B)** | `{apk_name or 'MyAI-Extended-android.apk'}` | Quét QR ở trên để tải APK — cung cấp Workspace, Files, Browser WebView, Camera & USB OTG cho AGY |",
            f"| **🔗 Windows x64 (Extended Agent B — không cần AGY)** | `{ext_win_name or 'MyAI-Extended-windows-x64.exe'}` | Chạy trực tiếp trên máy B, mở `http://127.0.0.1:43125` để ghép nối & chọn thư mục Workspace |",
            f"| **🔗 Linux x64 (Extended Agent B — không cần AGY)** | `{ext_linux_name or 'MyAI-Extended-linux-x64.tar.gz'}` | Giải nén và chạy `./MyAI-Extended --workspace /path/to/dir` |",
            f"| **🖥 Windows 10/11 x64 (Primary Agent A — có AGY)** | `{pri_win_name}` (và `MyAI-Agent-windows-x64.exe`) | Nhấp đúp chạy trực tiếp — tự ẩn xuống System Tray (biểu tượng **AGY**) |",
            "| **🐧 Linux x86_64 (Primary Agent A)** | `MyAI-Agent-linux-x64.tar.gz` | `tar -xzf MyAI-Agent-linux-x64.tar.gz && ./MyAI-Agent` |",
            "| **🐧 Linux ARM64 (Primary Agent A)** | `MyAI-Agent-linux-arm64.tar.gz` | `tar -xzf MyAI-Agent-linux-arm64.tar.gz && ./MyAI-Agent` |",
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
