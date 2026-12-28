'use strict';

const fs = require('fs');
const path = require('path');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.heic', '.heif', '.bmp', '.ico', '.tif', '.tiff']);
const DOC_EXTS = new Set(['.pdf', '.docx', '.pptx', '.xlsx', '.odt', '.odp', '.ods', '.doc', '.ppt', '.xls']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac']);
const VIDEO_EXTS = new Set(['.mp4', '.webm']);
const MEDIA_EXTS = new Set([...IMAGE_EXTS, ...DOC_EXTS, ...AUDIO_EXTS, ...VIDEO_EXTS]);
const UNSUPPORTED_IMAGE_EXTS = new Set(['.bmp', '.ico', '.tif', '.tiff']);

const MEDIA_400_PATTERNS = [
  'file or media data is empty, corrupted, or malformed',
  'unable to process input: the file or media data',
];

function isMedia400Error(text) {
  const low = String(text || '').toLowerCase();
  if (!low) return false;
  return MEDIA_400_PATTERNS.some((p) => low.includes(p));
}

function detectActualType(head) {
  if (!head || head.length === 0) return 'empty';
  const sampleLen = Math.min(head.length, 64);
  let allZero = true;
  for (let i = 0; i < sampleLen; i++) {
    if (head[i] !== 0) {
      allZero = false;
      break;
    }
  }
  if (allZero) return 'all-zero bytes';

  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'PNG';
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'JPEG';
  if (head.length >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP') return 'WEBP';
  if (head.length >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WAVE') return 'WAV';
  const ascii6 = head.subarray(0, 6).toString('ascii');
  if (ascii6 === 'GIF87a' || ascii6 === 'GIF89a') return 'GIF';
  if (head.length >= 2 && head[0] === 0x42 && head[1] === 0x4d) return 'BMP';
  if (head.length >= 4 && head[0] === 0x00 && head[1] === 0x00 && head[2] === 0x01 && head[3] === 0x00) return 'ICO';
  if (head.subarray(0, 1024).includes(Buffer.from('%PDF-'))) return 'PDF';
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07)) return 'ZIP/Office';
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'OLE2/Encrypted-Office';
  if (head.subarray(0, 4).toString('ascii') === 'fLaC') return 'FLAC';
  if (head.subarray(0, 4).toString('ascii') === 'OggS') return 'OGG';
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'WEBM/MKV';
  if (head.length >= 8 && head.subarray(4, 8).toString('ascii') === 'ftyp') return 'ISO-BMFF (MP4/M4A/HEIC)';
  if (head.subarray(0, 3).toString('ascii') === 'ID3' || (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return 'MP3/AAC';

  const trimmed = head.subarray(0, 128).toString('utf8').trimStart().toLowerCase();
  if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html') || trimmed.startsWith('<head')) return 'HTML';
  if (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml')) return 'SVG/XML';
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'JSON/text';

  let printable = 0;
  const checkLen = Math.min(head.length, 128);
  for (let i = 0; i < checkLen; i++) {
    const b = head[i];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126)) printable++;
  }
  if (checkLen > 0 && printable / checkLen > 0.9) return 'plain text';
  return 'unknown binary';
}

function inspectBuffer(buf, filename = '') {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const size = Buffer.isBuffer(buf) ? buf.length : 0;
  const isMedia = MEDIA_EXTS.has(ext);

  if (size === 0) {
    return { ok: false, isMedia, ext, size: 0, detectedType: 'empty', reason: 'File rỗng (0 bytes).' };
  }
  if (!isMedia) {
    return { ok: true, isMedia: false, ext, size, detectedType: 'non-media', reason: '' };
  }

  const head = buf.subarray(0, Math.min(buf.length, 2048));
  const detected = detectActualType(head);

  if (detected === 'all-zero bytes') {
    return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: 'File toàn byte 0 (dữ liệu bị hỏng hoặc ghi lỗi).' };
  }

  if (ext === '.png') {
    if (detected !== 'PNG' || size < 33) {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là .png nhưng dữ liệu thực tế không phải PNG hợp lệ (phát hiện: ${detected}).` };
    }
    // Check PNG IEND chunk if full buffer is present (not header-only)
    if (size <= 25 * 1024 * 1024 && !buf.includes(Buffer.from('IEND'))) {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: 'Ảnh PNG bị cắt cụt (thiếu chunk kết thúc IEND).' };
    }
  } else if (ext === '.jpg' || ext === '.jpeg') {
    if (detected !== 'JPEG' || size < 16) {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là ${ext} nhưng dữ liệu thực tế không phải JPEG hợp lệ (phát hiện: ${detected}).` };
    }
  } else if (ext === '.webp') {
    if (detected !== 'WEBP') {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là .webp nhưng header không hợp lệ (phát hiện: ${detected}).` };
    }
  } else if (ext === '.gif') {
    if (detected !== 'GIF') {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là .gif nhưng header không hợp lệ (phát hiện: ${detected}).` };
    }
  } else if (ext === '.heic' || ext === '.heif') {
    if (detected !== 'ISO-BMFF (MP4/M4A/HEIC)') {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là ${ext} nhưng không đúng định dạng HEIC/HEIF (phát hiện: ${detected}).` };
    }
  } else if (UNSUPPORTED_IMAGE_EXTS.has(ext)) {
    return {
      ok: false,
      isMedia: true,
      ext,
      size,
      detectedType: detected,
      reason: `Định dạng ảnh ${ext} không được AGY read_file hỗ trợ trực tiếp (chỉ hỗ trợ PNG/JPEG/WEBP/HEIC; nên chuyển sang PNG/JPG trước).`,
    };
  } else if (ext === '.pdf') {
    if (detected !== 'PDF' || size < 64) {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là .pdf nhưng thiếu header %PDF- hợp lệ (phát hiện: ${detected}).` };
    }
  } else if (['.docx', '.xlsx', '.pptx', '.odt', '.odp', '.ods'].includes(ext)) {
    if (detected === 'OLE2/Encrypted-Office') {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `File ${ext} đang ở định dạng OLE2 (thường do đặt mật khẩu/mã hóa Office) nên AGY không thể đọc trực tiếp.` };
    }
    if (detected !== 'ZIP/Office') {
      return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là ${ext} nhưng không phải cấu trúc ZIP/Office hợp lệ (phát hiện: ${detected}).` };
    }
  } else if (ext === '.wav' && detected !== 'WAV') {
    return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là .wav nhưng header không hợp lệ (phát hiện: ${detected}).` };
  } else if (ext === '.flac' && detected !== 'FLAC') {
    return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là .flac nhưng header không hợp lệ (phát hiện: ${detected}).` };
  } else if ((ext === '.ogg' || ext === '.opus') && detected !== 'OGG') {
    return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là ${ext} nhưng header Ogg không hợp lệ (phát hiện: ${detected}).` };
  } else if ((ext === '.mp4' || ext === '.m4a') && detected !== 'ISO-BMFF (MP4/M4A/HEIC)') {
    return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là ${ext} nhưng thiếu box ftyp hợp lệ (phát hiện: ${detected}).` };
  } else if (ext === '.webm' && detected !== 'WEBM/MKV') {
    return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là .webm nhưng header EBML không hợp lệ (phát hiện: ${detected}).` };
  } else if (ext === '.mp3' && detected !== 'MP3/AAC') {
    return { ok: false, isMedia: true, ext, size, detectedType: detected, reason: `Đuôi là .mp3 nhưng header không hợp lệ (phát hiện: ${detected}).` };
  }

  return { ok: true, isMedia: true, ext, size, detectedType: detected, reason: '' };
}

function inspectFile(filePath) {
  const p = String(filePath || '').trim();
  const ext = path.extname(p).toLowerCase();
  const isMedia = MEDIA_EXTS.has(ext);
  if (!p || !fs.existsSync(p)) {
    return { ok: true, exists: false, isMedia, path: p, reason: '' };
  }
  let stat;
  try {
    stat = fs.statSync(p);
  } catch (err) {
    return { ok: false, exists: true, isMedia, path: p, ext, size: -1, detectedType: 'unreadable', reason: `Không đọc được file (${err.message}).` };
  }
  if (!stat.isFile()) {
    return { ok: true, exists: true, isMedia: false, path: p, reason: '' };
  }
  if (path.basename(p).startsWith('~$') && DOC_EXTS.has(ext)) {
    return { ok: false, exists: true, isMedia: true, path: p, ext, size: stat.size, detectedType: 'office-lock-file', reason: 'Đây là file khóa tạm của Microsoft Office (~$...), không phải tài liệu thật.' };
  }
  if (stat.size === 0) {
    return { ok: false, exists: true, isMedia, path: p, ext, size: 0, detectedType: 'empty', reason: 'File rỗng (0 bytes).' };
  }
  if (!isMedia) {
    return { ok: true, exists: true, isMedia: false, path: p, ext, size: stat.size, reason: '' };
  }

  try {
    let buf;
    if (ext === '.png' && stat.size <= 25 * 1024 * 1024) {
      buf = fs.readFileSync(p);
    } else {
      const fd = fs.openSync(p, 'r');
      try {
        buf = Buffer.alloc(Math.min(stat.size, 4096));
        fs.readSync(fd, buf, 0, buf.length, 0);
      } finally {
        fs.closeSync(fd);
      }
    }
    const res = inspectBuffer(buf, path.basename(p));
    res.size = stat.size;
    res.exists = true;
    res.path = p;
    return res;
  } catch (err) {
    return { ok: false, exists: true, isMedia: true, path: p, ext, size: stat.size, detectedType: 'io-error', reason: `Lỗi đọc file (${err.message}).` };
  }
}

const EXT_ALT = Array.from(MEDIA_EXTS).map((e) => e.slice(1)).sort().join('|');
const POSIX_PATH_RE = new RegExp(`(?:/[^\\r\\n"'<>|*?\\])\\s]+?\\.(?:${EXT_ALT}))(?=$|[\\s"'\\]),;])`, 'gi');
const QUOTED_PATH_RE = new RegExp(`["']([^"'\\r\\n]+?\\.(?:${EXT_ALT}))["']`, 'gi');
const ATTACH_PATH_RE = /\[Đính kèm file\/ảnh trên máy để đọc\/xem:\s*([^\]]+)\]/g;

function extractMediaPathsFromPrompt(prompt, cwd = '') {
  const text = String(prompt || '');
  const rawList = [];
  for (const re of [ATTACH_PATH_RE, QUOTED_PATH_RE, POSIX_PATH_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const val = (m[1] || m[0] || '').trim();
      if (val) rawList.push(val);
    }
  }
  const seen = new Set();
  const out = [];
  for (const raw of rawList) {
    try {
      const resolved = path.isAbsolute(raw) ? raw : path.resolve(cwd || process.cwd(), raw);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        out.push(resolved);
      }
    } catch {
      // ignore
    }
  }
  return out.slice(0, 20);
}

function buildPromptMediaGuard(prompt, cwd = '') {
  const paths = extractMediaPathsFromPrompt(prompt, cwd);
  if (!paths.length) return { effectivePrompt: prompt, badFiles: [] };

  const badFiles = [];
  for (const p of paths) {
    const info = inspectFile(p);
    if (!info.ok) badFiles.push(info);
  }
  if (!badFiles.length) return { effectivePrompt: prompt, badFiles: [] };

  const lines = [
    '',
    '[SYSTEM MEDIA GUARD — CẢNH BÁO TỰ ĐỘNG: PHÁT HIỆN FILE HỎNG/RỖNG]',
    ...badFiles.map((b) => `- \`${b.path}\` (${b.size ?? '?'} bytes): ${b.reason}`),
    'CHỈ THỊ BẮT BUỘC: KHÔNG được gọi tool `read_file` (chế độ ảnh/media) vào các file lỗi liệt kê ở trên vì API sẽ trả lỗi HTTP 400 INVALID_ARGUMENT làm gián đoạn cuộc trò chuyện. Hãy báo ngay cho người dùng biết chính xác đường dẫn file bị hỏng và lý do ở trên.',
  ];
  return { effectivePrompt: `${prompt}\n${lines.join('\n')}`, badFiles };
}

function extractReadFilePathsFromTranscript(agyDataDir, conversationId, maxLines = 80) {
  if (!conversationId) return [];
  const logsDir = path.join(agyDataDir, 'brain', conversationId, '.system_generated', 'logs');
  const fullPath = path.join(logsDir, 'transcript_full.jsonl');
  const compactPath = path.join(logsDir, 'transcript.jsonl');
  const target = fs.existsSync(fullPath) ? fullPath : compactPath;
  if (!fs.existsSync(target)) return [];

  let lines;
  try {
    lines = fs.readFileSync(target, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }

  const found = [];
  const seen = new Set();
  const slice = lines.slice(-maxLines).reverse();
  for (const line of slice) {
    if (!line.includes('read_file')) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const stack = [obj];
    while (stack.length) {
      const cur = stack.pop();
      if (Array.isArray(cur)) {
        for (const it of cur) if (it && typeof it === 'object') stack.push(it);
      } else if (cur && typeof cur === 'object') {
        const tname = String(cur.tool_name || cur.name || '').toLowerCase();
        if (tname.includes('read_file')) {
          for (const k of ['arguments', 'parameters', 'args', 'input']) {
            let params = cur[k];
            if (typeof params === 'string') {
              try { params = JSON.parse(params); } catch { params = null; }
            }
            if (params && typeof params === 'object') {
              const fp = params.Path || params.path || params.file_path;
              if (typeof fp === 'string' && fp && !seen.has(fp)) {
                seen.add(fp);
                found.push(fp);
              }
            }
          }
        }
        for (const v of Object.values(cur)) {
          if (v && typeof v === 'object') stack.push(v);
        }
      }
    }
  }
  return found;
}

function diagnoseMedia400({ agyDataDir, conversationId, prompt = '', cwd = '', liveReadPaths = [] }) {
  const candidates = [];
  const seen = new Set();
  const add = (p) => {
    const s = String(p || '').trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      candidates.push(s);
    }
  };

  for (const p of liveReadPaths) add(p);
  for (const p of extractReadFilePathsFromTranscript(agyDataDir, conversationId)) add(p);
  for (const p of extractMediaPathsFromPrompt(prompt, cwd)) add(p);

  const broken = [];
  const suspectDocs = [];
  for (const c of candidates) {
    const info = inspectFile(c);
    if (!info.ok) broken.push(info);
    else if (info.exists && DOC_EXTS.has(info.ext)) suspectDocs.push(info);
  }

  const lines = [];
  if (broken.length) {
    lines.push('🔍 Media Guard phát hiện file bị hỏng/rỗng nghi gây lỗi HTTP 400:');
    for (const b of broken.slice(0, 5)) {
      lines.push(`• ${b.path} (${b.size ?? '?'} bytes) — ${b.reason}`);
    }
    lines.push("👉 Vì dữ liệu lỗi có thể đã lọt vào lịch sử hội thoại, hãy bấm '+ Mới' để tạo chat mới và bỏ qua/sửa file này.");
  } else if (suspectDocs.length) {
    lines.push('🔍 Media Guard phát hiện AGY vừa đọc tài liệu có thể lỗi khi render ảnh (page_image):');
    for (const d of suspectDocs.slice(0, 5)) {
      lines.push(`• ${d.path} (${d.size ?? '?'} bytes)`);
    }
    lines.push("👉 Hãy bấm '+ Mới' để tạo chat mới và dặn AGY đọc file bằng chế độ text (page_text hoặc Python extract text).");
  } else {
    lines.push('🔍 Lỗi HTTP 400 này xảy ra do một file ảnh/media rỗng hoặc hỏng đã tồn tại trong lịch sử cuộc trò chuyện.');
    lines.push("👉 Hãy bấm '+ Mới' để mở cuộc trò chuyện mới sạch lịch sử.");
  }

  return {
    brokenFiles: broken,
    suspectDocs,
    checkedCount: candidates.length,
    message: lines.join('\n'),
  };
}

module.exports = {
  isMedia400Error,
  inspectBuffer,
  inspectFile,
  buildPromptMediaGuard,
  diagnoseMedia400,
};
