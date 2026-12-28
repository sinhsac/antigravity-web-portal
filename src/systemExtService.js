'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const config = require('./config');
const mediaGuard = require('./mediaGuard');

const MAX_CHUNK_BYTES = 2 * 1024 * 1024;          // 2 MB per chunk
const MAX_UPLOAD_TOTAL_BYTES = 512 * 1024 * 1024; // 512 MB max upload
const MAX_ZIP_SOURCE_BYTES = 300 * 1024 * 1024;   // 300 MB max folder source

const TMP_UPLOAD_DIR = path.join(config.dataDir, 'tmp_uploads');
const TMP_ZIP_DIR = path.join(config.dataDir, 'tmp_zips');

function pruneStaleTemps() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const dir of [TMP_UPLOAD_DIR, TMP_ZIP_DIR]) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs < cutoff) fs.rmSync(full, { force: true });
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\-() ]+/g, '_').trim();
  return base.slice(0, 120) || 'upload.bin';
}

// ============================================================
// 1. Chunked File Upload & Streaming Read
// ============================================================

function saveUploadedFileChunk({
  uploadId,
  targetDir,
  filename,
  chunkIndex,
  totalChunks,
  dataBase64,
  isChatAttachment = false,
}) {
  const uid = String(uploadId || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(uid)) {
    throw new Error('uploadId không hợp lệ.');
  }
  const idx = Number(chunkIndex);
  const total = Number(totalChunks);
  if (!Number.isInteger(idx) || !Number.isInteger(total) || total < 1 || idx < 0 || idx >= total) {
    throw new Error('Chỉ số chunk không hợp lệ.');
  }

  const raw = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
  const buf = raw ? Buffer.from(raw, 'base64') : Buffer.alloc(0);
  if (buf.length > MAX_CHUNK_BYTES) {
    throw new Error('Kích thước chunk vượt quá giới hạn 2MB.');
  }

  fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
  pruneStaleTemps();
  const partPath = path.join(TMP_UPLOAD_DIR, `${uid}.part`);

  if (idx === 0) {
    fs.writeFileSync(partPath, buf);
  } else {
    if (!fs.existsSync(partPath)) {
      throw new Error('Phiên upload chunk không tồn tại hoặc đã hết hạn.');
    }
    fs.appendFileSync(partPath, buf);
  }

  const curSize = fs.statSync(partPath).size;
  if (curSize > MAX_UPLOAD_TOTAL_BYTES) {
    fs.rmSync(partPath, { force: true });
    throw new Error('Tổng dung lượng file vượt quá giới hạn 512MB.');
  }

  if (idx < total - 1) {
    return {
      done: false,
      uploadId: uid,
      chunkIndex: idx,
      receivedBytes: curSize,
    };
  }

  const safeName = sanitizeFilename(filename);
  let dir = path.resolve(String(targetDir || config.defaultCwd));
  if (isChatAttachment) {
    const candidate = path.join(dir, '.myai-uploads');
    try {
      fs.mkdirSync(candidate, { recursive: true });
      dir = candidate;
    } catch {
      dir = path.join(config.dataDir, 'uploads');
      fs.mkdirSync(dir, { recursive: true });
    }
  } else if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    fs.rmSync(partPath, { force: true });
    throw new Error(`Thư mục đích không tồn tại: ${dir}`);
  }

  const finalName = isChatAttachment ? `${Date.now()}-${safeName}` : safeName;
  const fullPath = path.join(dir, finalName);
  fs.renameSync(partPath, fullPath);

  const result = {
    done: true,
    path: fullPath,
    filename: finalName,
    size: curSize,
    savedAt: new Date().toISOString(),
  };
  if (isChatAttachment) {
    result.mediaCheck = mediaGuard.inspectFile(fullPath);
  }
  return result;
}

// ============================================================
// 2. Pure-Node Zero-Dependency Folder .ZIP Builder (CRC32 + Deflate)
// ============================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dateToDos(d) {
  const year = Math.max(1980, d.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  return { dosDate, dosTime };
}

function buildZipBufferFromDir(rootDir) {
  const resolved = path.resolve(String(rootDir || ''));
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Thư mục không tồn tại: ${resolved}`);
  }

  const skipDirs = new Set(['.git', 'node_modules', '__pycache__', '.venv', '.cache']);
  const filesToZip = [];
  let totalRawBytes = 0;

  const walk = (curDir) => {
    const entries = fs.readdirSync(curDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(curDir, ent.name);
      if (ent.isDirectory()) {
        if (!skipDirs.has(ent.name)) walk(full);
      } else if (ent.isFile()) {
        const st = fs.statSync(full);
        totalRawBytes += st.size;
        if (totalRawBytes > MAX_ZIP_SOURCE_BYTES) {
          throw new Error('Thư mục lớn hơn giới hạn nén 300MB (đã tự bỏ qua node_modules/.git/.venv).');
        }
        const rel = path.relative(resolved, full).split(path.sep).join('/');
        filesToZip.push({ full, rel, mtime: st.mtime });
      }
    }
  };
  walk(resolved);

  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const item of filesToZip) {
    const rawData = fs.readFileSync(item.full);
    const nameBuf = Buffer.from(item.rel, 'utf8');
    const crc = crc32(rawData);
    const compressed = zlib.deflateRawSync(rawData, { level: 6 });
    const useDeflate = compressed.length < rawData.length;
    const payload = useDeflate ? compressed : rawData;
    const method = useDeflate ? 8 : 0;
    const { dosDate, dosTime } = dateToDos(item.mtime || new Date());

    // Local file header (30 bytes + filename)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(rawData.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    localChunks.push(lh, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(payload.length, 20);
    ch.writeUInt32LE(rawData.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);

    centralChunks.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + payload.length;
  }

  const centralSize = centralChunks.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(filesToZip.length, 8);
  eocd.writeUInt16LE(filesToZip.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const safeBase = path.basename(resolved).replace(/[^\w.\-()]+/g, '_') || 'folder';
  return {
    filename: `${safeBase}.zip`,
    fileCount: filesToZip.length,
    buffer: Buffer.concat([...localChunks, ...centralChunks, eocd]),
  };
}

// ============================================================
// 3. Git Status, Unified Diff, Commit/Push & Safe Discard
// ============================================================

function execGit(args, cwd, timeoutMs = 20000) {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, HOME: os.homedir(), TERM: 'dumb', NO_COLOR: '1' },
      },
      (err, stdout, stderr) => {
        resolve({
          exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || (err ? err.message : '')),
        });
      }
    );
  });
}

async function gitStatus(cwdPath = config.defaultCwd) {
  const cwd = path.resolve(String(cwdPath || config.defaultCwd));
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    throw new Error(`Thư mục không tồn tại: ${cwd}`);
  }
  const top = await execGit(['rev-parse', '--show-toplevel'], cwd, 8000);
  if (top.exitCode !== 0) {
    return { isRepo: false, cwd, files: [] };
  }
  const repoRoot = path.resolve(top.stdout.trim());
  const st = await execGit(['status', '--porcelain=v1', '-b', '-uall'], repoRoot, 12000);
  const lines = st.stdout.split(/\r?\n/).filter(Boolean);

  let branch = 'HEAD';
  let ahead = 0;
  let behind = 0;
  const files = [];

  lines.forEach((line, idx) => {
    if (idx === 0 && line.startsWith('## ')) {
      const hdr = line.slice(3).trim();
      branch = hdr.split('...')[0].split(' ')[0].trim();
      const ma = hdr.match(/ahead\s+(\d+)/);
      const mb = hdr.match(/behind\s+(\d+)/);
      if (ma) ahead = Number(ma[1]);
      if (mb) behind = Number(mb[1]);
      return;
    }
    if (line.length < 4) return;
    const xy = line.slice(0, 2);
    let relPath = line.slice(3).trim();
    if (relPath.includes(' -> ')) {
      relPath = relPath.split(' -> ').pop().trim();
    }
    relPath = relPath.replace(/^"+|"+$/g, '');
    const untracked = xy === '??';
    const staged = xy[0] !== ' ' && xy[0] !== '?';
    const unstaged = xy[1] !== ' ' && xy[1] !== '?';
    files.push({
      path: relPath,
      xy,
      status: untracked ? 'U' : xy.trim() || 'M',
      staged,
      unstaged,
      untracked,
    });
  });

  return {
    isRepo: true,
    root: repoRoot,
    branch,
    ahead,
    behind,
    clean: files.length === 0,
    files: files.slice(0, 300),
  };
}

function assertInsideRepo(repoRoot, relPath) {
  const target = path.resolve(repoRoot, relPath);
  if (target !== repoRoot && !target.startsWith(repoRoot + path.sep)) {
    throw new Error('Đường dẫn file nằm ngoài Git repository.');
  }
  return target;
}

async function gitDiff(cwdPath = config.defaultCwd, filePath = '') {
  const info = await gitStatus(cwdPath);
  if (!info.isRepo) throw new Error('Thư mục hiện tại không nằm trong Git repository.');
  const repoRoot = info.root;

  if (filePath) {
    const rel = String(filePath).trim();
    const target = assertInsideRepo(repoRoot, rel);
    const entry = info.files.find((f) => f.path === rel);
    if (entry?.untracked && fs.existsSync(target) && fs.statSync(target).isFile()) {
      const raw = fs.readFileSync(target).subarray(0, 256 * 1024).toString('utf8');
      const lines = raw.split(/\r?\n/);
      const plus = lines.map((l) => `+${l}`).join('\n');
      return {
        root: repoRoot,
        path: rel,
        diff: `--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${lines.length} @@\n${plus}`,
      };
    }
    let res = await execGit(['diff', 'HEAD', '--', rel], repoRoot, 15000);
    if (!res.stdout.trim()) res = await execGit(['diff', '--', rel], repoRoot, 15000);
    if (!res.stdout.trim()) res = await execGit(['diff', '--cached', '--', rel], repoRoot, 15000);
    return { root: repoRoot, path: rel, diff: res.stdout.slice(0, 400000) };
  }

  let res = await execGit(['diff', 'HEAD'], repoRoot, 15000);
  if (!res.stdout.trim()) res = await execGit(['diff'], repoRoot, 15000);
  return { root: repoRoot, path: '', diff: res.stdout.slice(0, 400000) };
}

async function gitCommit(cwdPath, { message, files = null, push = false } = {}) {
  const msg = String(message || '').trim();
  if (!msg) throw new Error('Vui lòng nhập commit message.');
  const info = await gitStatus(cwdPath);
  if (!info.isRepo) throw new Error('Không phải Git repository.');
  const repoRoot = info.root;

  let addRes;
  if (Array.isArray(files) && files.length > 0) {
    for (const rel of files) assertInsideRepo(repoRoot, String(rel));
    addRes = await execGit(['add', '--', ...files.map(String)], repoRoot, 15000);
  } else {
    addRes = await execGit(['add', '-A'], repoRoot, 15000);
  }
  if (addRes.exitCode !== 0) {
    throw new Error(`git add lỗi: ${addRes.stderr.trim() || addRes.stdout.trim()}`);
  }

  const cRes = await execGit(['commit', '-m', msg], repoRoot, 25000);
  if (cRes.exitCode !== 0) {
    throw new Error(cRes.stderr.trim() || cRes.stdout.trim() || 'git commit thất bại.');
  }

  let pushOut = '';
  if (push) {
    const pRes = await execGit(['push'], repoRoot, 45000);
    if (pRes.exitCode !== 0) {
      throw new Error(`Đã commit nhưng git push lỗi: ${pRes.stderr.trim() || pRes.stdout.trim()}`);
    }
    pushOut = `${pRes.stdout}\n${pRes.stderr}`.trim();
  }

  return {
    ok: true,
    root: repoRoot,
    pushed: Boolean(push),
    output: [cRes.stdout.trim(), pushOut].filter(Boolean).join('\n'),
  };
}

async function gitDiscard(cwdPath, filePath) {
  const rel = String(filePath || '').trim();
  if (!rel) throw new Error('Thiếu đường dẫn file cần hoàn tác.');
  const info = await gitStatus(cwdPath);
  if (!info.isRepo) throw new Error('Không phải Git repository.');
  const repoRoot = info.root;
  const target = assertInsideRepo(repoRoot, rel);
  if (target === repoRoot) throw new Error('Đường dẫn không hợp lệ.');

  const entry = info.files.find((f) => f.path === rel);
  if (entry?.untracked) {
    fs.rmSync(target, { recursive: true, force: true });
    return { discarded: rel, untrackedRemoved: true };
  }

  await execGit(['reset', 'HEAD', '--', rel], repoRoot, 10000);
  const co = await execGit(['checkout', '--', rel], repoRoot, 10000);
  if (co.exitCode !== 0) {
    throw new Error(co.stderr.trim() || 'Không thể hoàn tác file.');
  }
  return { discarded: rel, untrackedRemoved: false };
}

// ============================================================
// 4. Local Interactive PTY Sessions (Zero C++ Addon via Python3 PTY Bridge)
// ============================================================

const PY_PTY_HELPER = `
import os, sys, pty, json, base64, struct, fcntl, termios, threading

cols = int(sys.argv[1]) if len(sys.argv) > 1 else 100
rows = int(sys.argv[2]) if len(sys.argv) > 2 else 28
shell = os.environ.get("SHELL") or ("/bin/bash" if os.path.exists("/bin/bash") else "/bin/sh")

master_fd, slave_fd = pty.openpty()
fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
pid = os.fork()
if pid == 0:
    os.setsid()
    os.dup2(slave_fd, 0)
    os.dup2(slave_fd, 1)
    os.dup2(slave_fd, 2)
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)
    if slave_fd > 2:
        os.close(slave_fd)
    os.close(master_fd)
    os.execv(shell, [shell, "-i"])

os.close(slave_fd)

def reader():
    try:
        while True:
            try:
                data = os.read(master_fd, 8192)
            except OSError:
                break
            if not data:
                break
            sys.stdout.write(json.dumps({"event": "output", "dataBase64": base64.b64encode(data).decode("ascii")}) + "\\n")
            sys.stdout.flush()
    finally:
        try:
            _, status = os.waitpid(pid, 0)
            code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else 0
        except Exception:
            code = 0
        sys.stdout.write(json.dumps({"event": "exit", "exitCode": code}) + "\\n")
        sys.stdout.flush()
        os._exit(0)

threading.Thread(target=reader, daemon=True).start()

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        cmd = json.loads(line)
        t = cmd.get("type")
        if t == "write":
            os.write(master_fd, base64.b64decode(cmd.get("dataBase64", "")))
        elif t == "resize":
            r = max(8, int(cmd.get("rows", 24)))
            c = max(20, int(cmd.get("cols", 80)))
            fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
        elif t == "close":
            break
    except Exception:
        pass
try:
    os.kill(pid, 15)
except Exception:
    pass
`;

const localPtySessions = new Map();

function emitLocalPty(sess, event, payload) {
  const entry = { event, payload };
  sess.history.push(entry);
  if (sess.history.length > 250) sess.history.shift();
  for (const fn of sess.subscribers) {
    try {
      fn(entry);
    } catch {
      // ignore
    }
  }
}

function openLocalPtySession({ sessionId, cwd = config.defaultCwd, cols = 100, rows = 28 }) {
  const sid = String(sessionId || crypto.randomUUID());
  closeLocalPtySession(sid);

  let workDir = path.resolve(String(cwd || config.defaultCwd));
  if (!fs.existsSync(workDir) || !fs.statSync(workDir).isDirectory()) {
    workDir = os.homedir();
  }

  const env = {
    ...process.env,
    HOME: os.homedir(),
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    PATH: `${path.join(os.homedir(), '.local', 'bin')}:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}`,
  };

  const child = spawn('python3', ['-u', '-c', PY_PTY_HELPER, String(cols || 100), String(rows || 28)], {
    cwd: workDir,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const sess = {
    sessionId: sid,
    child,
    cwd: workDir,
    closed: false,
    lastActivityMs: Date.now(),
    history: [],
    subscribers: new Set(),
  };
  localPtySessions.set(sid, sess);

  let buf = '';
  child.stdout.on('data', (chunk) => {
    sess.lastActivityMs = Date.now();
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.event === 'output') {
          emitLocalPty(sess, 'output', { dataBase64: msg.dataBase64 });
        } else if (msg.event === 'exit') {
          emitLocalPty(sess, 'exit', { exitCode: msg.exitCode ?? 0 });
          closeLocalPtySession(sid);
        }
      } catch {
        // ignore
      }
    }
  });

  child.on('close', (code) => {
    if (!sess.closed) {
      emitLocalPty(sess, 'exit', { exitCode: code ?? 0 });
      closeLocalPtySession(sid);
    }
  });

  return { sessionId: sid, cwd: workDir, mode: 'pty' };
}

function writeLocalPty(sessionId, dataBase64) {
  const sess = localPtySessions.get(sessionId);
  if (!sess || sess.closed) throw new Error('Phiên Live Terminal không tồn tại hoặc đã đóng.');
  sess.lastActivityMs = Date.now();
  sess.child.stdin.write(JSON.stringify({ type: 'write', dataBase64: String(dataBase64 || '') }) + '\n');
  return { ok: true };
}

function resizeLocalPty(sessionId, cols, rows) {
  const sess = localPtySessions.get(sessionId);
  if (!sess || sess.closed) return { ok: false };
  sess.child.stdin.write(JSON.stringify({ type: 'resize', cols: Number(cols || 100), rows: Number(rows || 28) }) + '\n');
  return { ok: true };
}

function closeLocalPtySession(sessionId) {
  const sess = localPtySessions.get(sessionId);
  if (!sess) return { closed: false };
  sess.closed = true;
  localPtySessions.delete(sessionId);
  try {
    sess.child.stdin.write(JSON.stringify({ type: 'close' }) + '\n');
    sess.child.kill();
  } catch {
    // ignore
  }
  sess.subscribers.clear();
  return { closed: true };
}

function subscribeLocalPty(sessionId, listener) {
  const sess = localPtySessions.get(sessionId);
  if (!sess) return null;
  for (const item of sess.history) {
    listener(item);
  }
  if (sess.closed) return { unsubscribe: () => {} };
  sess.subscribers.add(listener);
  return {
    unsubscribe: () => sess.subscribers.delete(listener),
  };
}

// Reap idle local PTY sessions after 30 minutes
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [sid, sess] of localPtySessions.entries()) {
    if (sess.lastActivityMs < cutoff) {
      closeLocalPtySession(sid);
    }
  }
}, 60000).unref?.();

// ============================================================
// 5. Localhost HTTP Port Preview Proxy (127.0.0.1:<port>)
// ============================================================

const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-encoding',
  'content-length',
]);

function proxyLocalHttp({ port, method = 'GET', path: targetPath = '/', headers = {}, bodyBuffer = null }) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    return Promise.reject(new Error('Cổng (port) không hợp lệ (1-65535).'));
  }

  const outHeaders = { Host: `127.0.0.1:${p}`, 'Accept-Encoding': 'identity' };
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = k.toLowerCase();
    if (HOP_HEADERS.has(lk) || lk === 'host' || lk === 'authorization' || lk === 'cookie') continue;
    if (typeof v === 'string') outHeaders[k] = v;
  }
  if (bodyBuffer && bodyBuffer.length > 0) {
    outHeaders['Content-Length'] = bodyBuffer.length;
  }

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: p,
        method: String(method || 'GET').toUpperCase(),
        path: String(targetPath || '/').startsWith('/') ? targetPath : `/${targetPath}`,
        headers: outHeaders,
        timeout: 25000,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total > 16 * 1024 * 1024) {
            req.destroy(new Error('Phản hồi từ localhost vượt quá 16MB.'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const cleanHeaders = {};
          for (const [hk, hv] of Object.entries(res.headers || {})) {
            if (HOP_HEADERS.has(hk.toLowerCase()) || hv === undefined) continue;
            cleanHeaders[hk] = Array.isArray(hv) ? hv.join(', ') : String(hv);
          }
          resolve({
            status: res.statusCode || 200,
            headers: cleanHeaders,
            bodyBuffer: Buffer.concat(chunks),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Quá thời gian chờ phản hồi từ 127.0.0.1:${p}.`));
    });
    req.on('error', (err) => {
      if (err.code === 'ECONNREFUSED') {
        reject(new Error(`Không có ứng dụng nào đang mở cổng 127.0.0.1:${p} trên máy chủ.`));
      } else {
        reject(err);
      }
    });

    if (bodyBuffer && bodyBuffer.length > 0) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}

function getLocalShellHistory(limit = 200) {
  const maxItems = Math.min(Math.max(Number(limit || 200), 10), 500);
  const home = os.homedir();
  const candidates = [
    path.join(home, '.zsh_history'),
    path.join(home, '.bash_history'),
    path.join(home, '.sh_history'),
  ];
  const seen = new Set();
  const commands = [];
  const sources = [];

  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const stat = fs.statSync(file);
      const maxRead = 512 * 1024;
      const fd = fs.openSync(file, 'r');
      let raw = '';
      try {
        const start = Math.max(0, stat.size - maxRead);
        const len = stat.size - start;
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, start);
        raw = buf.toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
      sources.push(path.basename(file));
      const lines = raw.split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--) {
        let line = lines[i].trim();
        if (!line) continue;
        // Strip zsh extended history prefix `: 1700000000:0;cmd`
        if (line.startsWith(': ')) {
          const semi = line.indexOf(';');
          if (semi >= 0) line = line.slice(semi + 1).trim();
        }
        if (!line || line.startsWith('#') || line.length > 1000) continue;
        if (seen.has(line)) continue;
        seen.add(line);
        commands.push(line);
        if (commands.length >= maxItems) break;
      }
    } catch {
      // ignore unreadable history file
    }
    if (commands.length >= maxItems) break;
  }

  return { commands, sources };
}

module.exports = {
  saveUploadedFileChunk,
  buildZipBufferFromDir,
  gitStatus,
  gitDiff,
  gitCommit,
  gitDiscard,
  openLocalPtySession,
  writeLocalPty,
  resizeLocalPty,
  closeLocalPtySession,
  subscribeLocalPty,
  getLocalShellHistory,
  proxyLocalHttp,
};
