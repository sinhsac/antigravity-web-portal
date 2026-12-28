#!/usr/bin/env python3
"""
Media & File Integrity Guard for MyAI PC Agent (Windows / macOS / Linux).

Prevents and diagnoses Gemini / AGY API error:
  INVALID_ARGUMENT (code 400): Unable to process input: the file or media data is empty, corrupted, or malformed.

Three layers:
  1. Upload inspection (`inspect_file` / `inspect_bytes`): validates 0-byte, magic bytes, ZIP/Office structure, and PIL image decoding.
  2. Prompt pre-check (`build_prompt_media_guard`): scans media file paths mentioned in a prompt before spawning `agy` and warns AGY not to read corrupted files.
  3. Post-mortem diagnosis (`diagnose_media_400`): when AGY emits the 400 media error, inspects recent `read_file` paths from live events + `transcript.jsonl` to pinpoint the exact broken file.
"""

from __future__ import annotations

import io
import json
import os
import re
import zipfile
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

try:
    from PIL import Image as _PILImage  # type: ignore
except Exception:
    _PILImage = None


IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".heic", ".heif", ".bmp", ".ico", ".tif", ".tiff"}
DOC_EXTS = {".pdf", ".docx", ".pptx", ".xlsx", ".odt", ".odp", ".ods", ".doc", ".ppt", ".xls"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac"}
VIDEO_EXTS = {".mp4", ".webm"}
MEDIA_EXTS = IMAGE_EXTS | DOC_EXTS | AUDIO_EXTS | VIDEO_EXTS

# Extensions natively supported by AGY read_file image/media pipeline
UNSUPPORTED_IMAGE_EXTS = {".bmp", ".ico", ".tif", ".tiff"}

MEDIA_400_PATTERNS = (
    "file or media data is empty, corrupted, or malformed",
    "unable to process input: the file or media data",
)


def is_media_400_error(text: str) -> bool:
    low = str(text or "").lower()
    if not low:
        return False
    return any(p in low for p in MEDIA_400_PATTERNS)


def _detect_actual_type(head: bytes) -> str:
    if not head:
        return "empty"
    if all(b == 0 for b in head[: min(len(head), 64)]):
        return "all-zero bytes"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "PNG"
    if head.startswith(b"\xff\xd8\xff"):
        return "JPEG"
    if head[:4] == b"RIFF" and len(head) >= 12 and head[8:12] == b"WEBP":
        return "WEBP"
    if head[:4] == b"RIFF" and len(head) >= 12 and head[8:12] == b"WAVE":
        return "WAV"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "GIF"
    if head.startswith(b"BM"):
        return "BMP"
    if head.startswith(b"\x00\x00\x01\x00"):
        return "ICO"
    if head.startswith((b"II*\x00", b"MM\x00*")):
        return "TIFF"
    if b"%PDF-" in head[:1024]:
        return "PDF"
    if head.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")):
        return "ZIP/Office"
    if head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return "OLE2/Encrypted-Office"
    if head.startswith(b"fLaC"):
        return "FLAC"
    if head.startswith(b"OggS"):
        return "OGG"
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return "WEBM/MKV"
    if len(head) >= 8 and head[4:8] == b"ftyp":
        return "ISO-BMFF (MP4/M4A/HEIC)"
    if head.startswith(b"ID3") or (len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0):
        return "MP3/AAC"
    stripped = head.lstrip()[:64].lower()
    if stripped.startswith((b"<!doctype html", b"<html", b"<head", b"<body")):
        return "HTML"
    if stripped.startswith((b"<svg", b"<?xml")):
        return "SVG/XML"
    if stripped.startswith((b"{", b"[")):
        return "JSON/text"
    # Printable ASCII/UTF-8 check
    printable = sum(1 for b in head[:128] if b in (9, 10, 13) or 32 <= b <= 126)
    if head[:128] and printable / min(len(head), 128) > 0.9:
        return "plain text"
    return "unknown binary"


def _verify_image_with_pil(data_or_path: Any, ext: str) -> Optional[str]:
    if _PILImage is None:
        return None
    if ext in (".heic", ".heif"):
        return None
    try:
        with _PILImage.open(data_or_path) as img:
            img.verify()
        # Re-open to verify pixel payload isn't truncated
        if isinstance(data_or_path, io.BytesIO):
            data_or_path.seek(0)
        with _PILImage.open(data_or_path) as img2:
            w, h = img2.size
            if w <= 0 or h <= 0:
                return f"Kích thước ảnh không hợp lệ ({w}x{h})"
            img2.load()
        return None
    except Exception as e:
        return f"Dữ liệu ảnh bị hỏng hoặc bị cắt cụt ({e})"


def inspect_bytes(buf: bytes, filename: str = "") -> Dict[str, Any]:
    """Validate raw bytes against the filename extension (for upload pre-check)."""
    ext = Path(str(filename or "")).suffix.lower()
    size = len(buf or b"")
    is_media = ext in MEDIA_EXTS

    if size == 0:
        return {
            "ok": False,
            "isMedia": is_media,
            "ext": ext,
            "size": 0,
            "detectedType": "empty",
            "reason": "File rỗng (0 bytes).",
        }

    if not is_media:
        return {"ok": True, "isMedia": False, "ext": ext, "size": size, "detectedType": "non-media", "reason": ""}

    head = buf[:2048]
    detected = _detect_actual_type(head)

    if detected == "all-zero bytes":
        return {
            "ok": False,
            "isMedia": True,
            "ext": ext,
            "size": size,
            "detectedType": detected,
            "reason": "File toàn byte 0 (dữ liệu bị hỏng hoặc ghi lỗi).",
        }

    # Image checks
    if ext == ".png":
        if not head.startswith(b"\x89PNG\r\n\x1a\n") or size < 33:
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là .png nhưng dữ liệu thực tế không phải PNG hợp lệ (phát hiện: {detected}).",
            }
        pil_err = _verify_image_with_pil(io.BytesIO(buf), ext)
        if pil_err:
            return {"ok": False, "isMedia": True, "ext": ext, "size": size, "detectedType": detected, "reason": pil_err}

    elif ext in (".jpg", ".jpeg"):
        if not head.startswith(b"\xff\xd8\xff") or size < 16:
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là {ext} nhưng dữ liệu thực tế không phải JPEG hợp lệ (phát hiện: {detected}).",
            }
        pil_err = _verify_image_with_pil(io.BytesIO(buf), ext)
        if pil_err:
            return {"ok": False, "isMedia": True, "ext": ext, "size": size, "detectedType": detected, "reason": pil_err}

    elif ext == ".webp":
        if not (head[:4] == b"RIFF" and len(head) >= 12 and head[8:12] == b"WEBP"):
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là .webp nhưng header không hợp lệ (phát hiện: {detected}).",
            }
        pil_err = _verify_image_with_pil(io.BytesIO(buf), ext)
        if pil_err:
            return {"ok": False, "isMedia": True, "ext": ext, "size": size, "detectedType": detected, "reason": pil_err}

    elif ext == ".gif":
        if not head.startswith((b"GIF87a", b"GIF89a")):
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là .gif nhưng header không hợp lệ (phát hiện: {detected}).",
            }

    elif ext in (".heic", ".heif"):
        if len(head) < 12 or head[4:8] != b"ftyp":
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là {ext} nhưng không đúng định dạng HEIC/HEIF (phát hiện: {detected}).",
            }

    elif ext in UNSUPPORTED_IMAGE_EXTS:
        return {
            "ok": False,
            "isMedia": True,
            "ext": ext,
            "size": size,
            "detectedType": detected,
            "reason": f"Định dạng ảnh {ext} không được AGY read_file hỗ trợ trực tiếp (chỉ hỗ trợ PNG/JPEG/WEBP/HEIC; nên chuyển sang PNG/JPG trước).",
        }

    elif ext == ".pdf":
        if b"%PDF-" not in head[:1024] or size < 64:
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là .pdf nhưng thiếu header %PDF- hợp lệ (phát hiện: {detected}).",
            }

    elif ext in (".docx", ".xlsx", ".pptx", ".odt", ".odp", ".ods"):
        if head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"File {ext} đang ở định dạng OLE2 (thường do bị đặt mật khẩu/mã hóa Office) nên AGY không thể đọc trực tiếp.",
            }
        if not head.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")):
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là {ext} nhưng không phải cấu trúc ZIP/Office hợp lệ (phát hiện: {detected}).",
            }
        try:
            with zipfile.ZipFile(io.BytesIO(buf)) as zf:
                if not zf.namelist():
                    return {
                        "ok": False,
                        "isMedia": True,
                        "ext": ext,
                        "size": size,
                        "detectedType": detected,
                        "reason": f"File {ext} rỗng cấu trúc bên trong.",
                    }
        except Exception as e:
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"File {ext} bị hỏng cấu trúc ZIP ({e}).",
            }

    elif ext == ".wav":
        if not (head[:4] == b"RIFF" and len(head) >= 12 and head[8:12] == b"WAVE"):
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là .wav nhưng header không hợp lệ (phát hiện: {detected}).",
            }

    elif ext == ".flac":
        if not head.startswith(b"fLaC"):
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là .flac nhưng header không hợp lệ (phát hiện: {detected}).",
            }

    elif ext in (".ogg", ".opus"):
        if not head.startswith(b"OggS"):
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là {ext} nhưng header Ogg không hợp lệ (phát hiện: {detected}).",
            }

    elif ext in (".mp4", ".m4a"):
        if len(head) < 12 or head[4:8] != b"ftyp":
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là {ext} nhưng thiếu box ftyp hợp lệ (phát hiện: {detected}).",
            }

    elif ext == ".webm":
        if not head.startswith(b"\x1a\x45\xdf\xa3"):
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là .webm nhưng header EBML không hợp lệ (phát hiện: {detected}).",
            }

    elif ext == ".mp3":
        valid_mp3 = head.startswith(b"ID3") or (len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0)
        if not valid_mp3:
            return {
                "ok": False,
                "isMedia": True,
                "ext": ext,
                "size": size,
                "detectedType": detected,
                "reason": f"Đuôi là .mp3 nhưng header không hợp lệ (phát hiện: {detected}).",
            }

    return {"ok": True, "isMedia": True, "ext": ext, "size": size, "detectedType": detected, "reason": ""}


def inspect_file(file_path: str | Path) -> Dict[str, Any]:
    """Validate an existing file on disk without loading huge files into RAM."""
    p = Path(str(file_path or ""))
    ext = p.suffix.lower()
    is_media = ext in MEDIA_EXTS

    if not p.exists():
        return {"ok": True, "exists": False, "isMedia": is_media, "path": str(p), "reason": ""}
    if not p.is_file():
        return {"ok": True, "exists": True, "isMedia": False, "path": str(p), "reason": ""}

    # Detect Microsoft Office temporary lock files (~$filename.docx)
    if p.name.startswith("~$") and ext in DOC_EXTS:
        return {
            "ok": False,
            "exists": True,
            "isMedia": True,
            "path": str(p),
            "ext": ext,
            "size": p.stat().st_size,
            "detectedType": "office-lock-file",
            "reason": "Đây là file khóa tạm của Microsoft Office (~$...), không phải tài liệu thật.",
        }

    try:
        size = p.stat().st_size
    except OSError as e:
        return {
            "ok": False,
            "exists": True,
            "isMedia": is_media,
            "path": str(p),
            "ext": ext,
            "size": -1,
            "detectedType": "unreadable",
            "reason": f"Không đọc được thông tin file ({e}).",
        }

    if size == 0:
        return {
            "ok": False,
            "exists": True,
            "isMedia": is_media,
            "path": str(p),
            "ext": ext,
            "size": 0,
            "detectedType": "empty",
            "reason": "File rỗng (0 bytes).",
        }

    if not is_media:
        return {"ok": True, "exists": True, "isMedia": False, "path": str(p), "ext": ext, "size": size, "reason": ""}

    try:
        # For images & office docs up to 25MB, verify full structure; larger files check header only
        if size <= 25 * 1024 * 1024 and (ext in IMAGE_EXTS or ext in (".docx", ".xlsx", ".pptx", ".odt", ".odp", ".ods")):
            raw = p.read_bytes()
            res = inspect_bytes(raw, p.name)
        else:
            with p.open("rb") as f:
                head = f.read(4096)
            res = inspect_bytes(head, p.name)
            res["size"] = size
        res["exists"] = True
        res["path"] = str(p)
        return res
    except PermissionError:
        return {
            "ok": False,
            "exists": True,
            "isMedia": True,
            "path": str(p),
            "ext": ext,
            "size": size,
            "detectedType": "locked",
            "reason": "File đang bị phần mềm khác khóa (PermissionError) — hãy đóng Word/Excel/trình xem ảnh rồi thử lại.",
        }
    except OSError as e:
        return {
            "ok": False,
            "exists": True,
            "isMedia": True,
            "path": str(p),
            "ext": ext,
            "size": size,
            "detectedType": "io-error",
            "reason": f"Lỗi đọc file trên ổ đĩa ({e}).",
        }


# Regex to extract candidate media file paths from prompts (Windows drive paths, POSIX absolute paths, or quoted paths)
_EXT_ALT = "|".join(sorted(e.lstrip(".") for e in MEDIA_EXTS))
_WIN_PATH_RE = re.compile(rf'(?:[A-Za-z]:\\[^\r\n"\'<>|*?\]\)]+?\.(?:{_EXT_ALT}))(?=$|[\s"\'\]\),;])', re.IGNORECASE)
_POSIX_PATH_RE = re.compile(rf'(?:/[^\r\n"\'<>|*?\]\)\s]+?\.(?:{_EXT_ALT}))(?=$|[\s"\'\]\),;])', re.IGNORECASE)
_QUOTED_PATH_RE = re.compile(rf'["\']([^"\'\r\n]+?\.(?:{_EXT_ALT}))["\']', re.IGNORECASE)
_ATTACH_PATH_RE = re.compile(r'\[Đính kèm file/ảnh trên máy để đọc/xem:\s*([^\]]+)\]')


def extract_media_paths_from_prompt(prompt: str, cwd: str | Path = "") -> List[Path]:
    text = str(prompt or "")
    candidates: List[str] = []
    for regex in (_ATTACH_PATH_RE, _QUOTED_PATH_RE, _WIN_PATH_RE, _POSIX_PATH_RE):
        for m in regex.finditer(text):
            val = (m.group(1) if m.lastindex else m.group(0)).strip()
            if val:
                candidates.append(val)

    base = Path(str(cwd or Path.home())).expanduser()
    resolved_list: List[Path] = []
    seen = set()
    for raw in candidates:
        try:
            p = Path(raw).expanduser()
            if not p.is_absolute():
                p = base / p
            key = str(p)
            if key in seen:
                continue
            seen.add(key)
            if p.exists() and p.is_file():
                resolved_list.append(p)
        except Exception:
            continue
    return resolved_list[:20]


def build_prompt_media_guard(prompt: str, cwd: str | Path = "") -> Tuple[str, List[Dict[str, Any]]]:
    """
    Layer 2: Inspect media files referenced in prompt BEFORE spawning `agy`.
    If any file is empty/corrupted/malformed/locked, append a system warning so AGY
    does NOT call read_file on it and instead informs the user immediately.
    """
    # Avoid duplicating guard if prompt already carries one from client upload check
    paths = extract_media_paths_from_prompt(prompt, cwd=cwd)
    if not paths:
        return prompt, []

    bad_files: List[Dict[str, Any]] = []
    for p in paths:
        info = inspect_file(p)
        if not info.get("ok", True):
            bad_files.append(info)

    if not bad_files:
        return prompt, []

    lines = [
        "",
        "[SYSTEM MEDIA GUARD — CẢNH BÁO TỰ ĐỘNG: PHÁT HIỆN FILE HỎNG/RỖNG]",
    ]
    for bf in bad_files:
        lines.append(f"- `{bf['path']}` ({bf.get('size', '?')} bytes): {bf.get('reason', 'File hỏng hoặc sai định dạng')}")
    lines.append(
        "CHỈ THỊ BẮT BUỘC: KHÔNG được gọi tool `read_file` (chế độ ảnh/media) vào các file lỗi liệt kê ở trên "
        "vì API sẽ trả lỗi HTTP 400 INVALID_ARGUMENT làm gián đoạn cuộc trò chuyện. "
        "Hãy báo ngay cho người dùng biết chính xác đường dẫn file bị hỏng và lý do ở trên."
    )
    return prompt + "\n" + "\n".join(lines), bad_files


def extract_read_file_paths_from_transcript(agy_data_dir: Path, conversation_id: str, max_lines: int = 80) -> List[str]:
    if not conversation_id:
        return []
    logs_dir = agy_data_dir / "brain" / conversation_id / ".system_generated" / "logs"
    target = logs_dir / "transcript_full.jsonl"
    if not target.exists():
        target = logs_dir / "transcript.jsonl"
    if not target.exists():
        return []

    try:
        lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
    except Exception:
        return []

    found: List[str] = []
    seen = set()
    for line in reversed(lines[-max_lines:]):
        if "read_file" not in line:
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue

        # Walk JSON recursively to collect any Path / path / file_path under read_file calls
        stack: List[Any] = [obj]
        while stack:
            cur = stack.pop()
            if isinstance(cur, dict):
                tname = str(cur.get("tool_name") or cur.get("name") or "").lower()
                if "read_file" in tname:
                    for key in ("arguments", "parameters", "args", "input"):
                        params = cur.get(key)
                        if isinstance(params, str):
                            try:
                                params = json.loads(params)
                            except Exception:
                                params = None
                        if isinstance(params, dict):
                            p = params.get("Path") or params.get("path") or params.get("file_path")
                            if p and isinstance(p, str) and p not in seen:
                                seen.add(p)
                                found.append(p)
                for v in cur.values():
                    if isinstance(v, (dict, list)):
                        stack.append(v)
            elif isinstance(cur, list):
                for item in cur:
                    if isinstance(item, (dict, list)):
                        stack.append(item)
    return found


def diagnose_media_400(
    agy_data_dir: Path,
    conversation_id: str,
    prompt: str = "",
    cwd: str | Path = "",
    live_read_paths: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """
    Layer 3: When AGY fails with 400 media corrupted/empty error, inspect all candidate files
    (from live tool events, transcript.jsonl, and prompt) and return a structured diagnosis.
    """
    candidates: List[str] = []
    seen = set()

    def _add(p: str) -> None:
        s = str(p or "").strip()
        if s and s not in seen:
            seen.add(s)
            candidates.append(s)

    for p in (live_read_paths or []):
        _add(p)
    for p in extract_read_file_paths_from_transcript(agy_data_dir, conversation_id):
        _add(p)
    for p_obj in extract_media_paths_from_prompt(prompt, cwd=cwd):
        _add(str(p_obj))

    broken: List[Dict[str, Any]] = []
    suspect_docs: List[Dict[str, Any]] = []

    for c in candidates:
        info = inspect_file(c)
        if not info.get("ok", True):
            broken.append(info)
        elif info.get("exists") and info.get("ext") in DOC_EXTS:
            suspect_docs.append(info)

    lines: List[str] = []
    if broken:
        lines.append("🔍 Media Guard phát hiện file bị hỏng/rỗng nghi gây lỗi HTTP 400:")
        for b in broken[:5]:
            lines.append(f"• {b['path']} ({b.get('size', '?')} bytes) — {b.get('reason')}")
        lines.append("👉 Vì dữ liệu lỗi có thể đã lọt vào lịch sử hội thoại, hãy bấm '+ Mới' để tạo chat mới và bỏ qua/sửa file này.")
    elif suspect_docs:
        lines.append("🔍 Media Guard phát hiện AGY vừa đọc tài liệu có thể lỗi khi render ảnh (page_image) trên Windows:")
        for d in suspect_docs[:5]:
            lines.append(f"• {d['path']} ({d.get('size', '?')} bytes)")
        lines.append("👉 Hãy bấm '+ Mới' để tạo chat mới và dặn AGY đọc file bằng chế độ text (`page_text` hoặc Python extract text) thay vì render ảnh.")
    else:
        lines.append("🔍 Lỗi HTTP 400 này xảy ra do một file ảnh/media rỗng hoặc hỏng đã tồn tại trong lịch sử cuộc trò chuyện (hoặc vừa được tool đọc vào).")
        lines.append("👉 Hãy bấm '+ Mới' để mở cuộc trò chuyện mới sạch lịch sử.")

    return {
        "brokenFiles": broken,
        "suspectDocs": suspect_docs,
        "checkedCount": len(candidates),
        "message": "\n".join(lines),
    }
