'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const config = require('./config');
const mediaGuard = require('./mediaGuard');

function execCmd(bin, args, { cwd = config.defaultCwd, timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    const start = Date.now();
    execFile(
      bin,
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        env: {
          ...process.env,
          HOME: os.homedir(),
          TERM: 'dumb',
          NO_COLOR: '1',
        },
      },
      (err, stdout, stderr) => {
        resolve({
          exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          killed: Boolean(err?.killed),
          stdout: String(stdout || ''),
          stderr: String(stderr || (err && !stderr ? err.message : '')),
          durationMs: Date.now() - start,
        });
      }
    );
  });
}

function listWorkspaces() {
  const root = config.workspacesRoot;
  const items = [{ name: 'public_html (Root)', path: root }];

  if (fs.existsSync(root)) {
    try {
      const entries = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .sort((a, b) => a.name.localeCompare(b.name));

      for (const e of entries) {
        items.push({
          name: e.name,
          path: path.join(root, e.name),
        });
      }
    } catch {
      // ignore
    }
  }

  const home = os.homedir();
  if (home !== root) {
    items.push({ name: `Home (${path.basename(home)})`, path: home });
  }
  return items;
}

async function getSystemInfo() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;

  const [dfRes, pm2Res] = await Promise.all([
    execCmd('df', ['-h', '--output=size,used,avail,pcent,target', '/'], { timeoutMs: 5000 }),
    execCmd('pm2', ['jlist'], { timeoutMs: 6000 }),
  ]);

  let disk = null;
  if (dfRes.exitCode === 0) {
    const lines = dfRes.stdout.trim().split('\n');
    if (lines.length >= 2) {
      const parts = lines[1].trim().split(/\s+/);
      disk = {
        size: parts[0],
        used: parts[1],
        avail: parts[2],
        usePercent: parts[3],
        mount: parts[4] || '/',
      };
    }
  }

  let pm2 = [];
  if (pm2Res.exitCode === 0) {
    try {
      const parsed = JSON.parse(pm2Res.stdout);
      if (Array.isArray(parsed)) {
        pm2 = parsed.map((p) => ({
          id: p.pm_id,
          name: p.name,
          status: p.pm2_env?.status || 'unknown',
          cpu: p.monit?.cpu ?? 0,
          memoryMB: Math.round(((p.monit?.memory || 0) / (1024 * 1024)) * 10) / 10,
          restarts: p.pm2_env?.restart_time ?? 0,
        }));
      }
    } catch {
      // ignore
    }
  }

  return {
    hostname: os.hostname(),
    user: os.userInfo().username,
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(os.uptime()),
    cpuCount: os.cpus().length,
    loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
    memory: {
      totalMB: Math.round(totalMem / (1024 * 1024)),
      usedMB: Math.round(usedMem / (1024 * 1024)),
      freeMB: Math.round(freeMem / (1024 * 1024)),
      usedPercent: Math.round((usedMem / totalMem) * 100),
    },
    disk,
    pm2,
    workspaces: listWorkspaces(),
    defaultCwd: config.defaultCwd,
    timestamp: new Date().toISOString(),
  };
}

async function runShellCommand(command, cwd = config.defaultCwd) {
  const cmd = String(command || '').trim();
  if (!cmd) {
    throw new Error('Lệnh không được để trống.');
  }
  const resolvedCwd = path.resolve(String(cwd || config.defaultCwd));
  if (!fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
    throw new Error(`Thư mục không tồn tại: ${resolvedCwd}`);
  }

  // If restarting this very PM2 service (myai-agy), run detached after 350ms so HTTP response returns cleanly first
  if (/\bpm2\s+(restart|reload)\b/.test(cmd) && /\b(myai-agy|all|3)\b/.test(cmd)) {
    const child = spawn('/bin/bash', ['-lc', `sleep 0.35 && ${cmd}`], {
      cwd: resolvedCwd,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, HOME: os.homedir(), TERM: 'dumb', NO_COLOR: '1' },
    });
    child.unref();
    return {
      command: cmd,
      cwd: resolvedCwd,
      exitCode: 0,
      killed: false,
      stdout: 'Đã lên lịch khởi động lại myai-agy (sau 0.35s). Dịch vụ sẽ online lại ngay lập tức.',
      stderr: '',
      durationMs: 5,
    };
  }

  const res = await execCmd('/bin/bash', ['-lc', cmd], {
    cwd: resolvedCwd,
    timeoutMs: config.shellTimeoutMs,
  });

  return {
    command: cmd,
    cwd: resolvedCwd,
    ...res,
  };
}

function listDirectory(dirPath = config.defaultCwd) {
  const resolved = path.resolve(String(dirPath || config.defaultCwd));
  if (!fs.existsSync(resolved)) {
    throw new Error(`Đường dẫn không tồn tại: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Không phải thư mục: ${resolved}`);
  }

  const entries = fs.readdirSync(resolved, { withFileTypes: true }).map((d) => {
    const full = path.join(resolved, d.name);
    let size = 0;
    let mtime = null;
    try {
      const s = fs.statSync(full);
      size = s.size;
      mtime = s.mtime.toISOString();
    } catch {
      // ignore
    }
    return {
      name: d.name,
      path: full,
      isDir: d.isDirectory(),
      size,
      mtime,
    };
  });

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    path: resolved,
    parent: path.dirname(resolved),
    entries: entries.slice(0, 500),
  };
}

function readFilePreview(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  if (!fs.existsSync(resolved)) {
    throw new Error('File không tồn tại.');
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error('Đường dẫn không phải là file.');
  }
  const maxBytes = 256 * 1024;
  const fd = fs.openSync(resolved, 'r');
  try {
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, 0);
    return {
      path: resolved,
      size: stat.size,
      truncated: stat.size > maxBytes,
      content: buf.toString('utf8'),
    };
  } finally {
    fs.closeSync(fd);
  }
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\-() ]+/g, '_').trim();
  return base.slice(0, 120) || 'upload.bin';
}

function writeFileContent(filePath, content) {
  const resolved = path.resolve(String(filePath || ''));
  if (!resolved) throw new Error('Đường dẫn file không hợp lệ.');
  const text = String(content ?? '');
  if (Buffer.byteLength(text, 'utf8') > 4 * 1024 * 1024) {
    throw new Error('Nội dung file vượt quá giới hạn chỉnh sửa 4MB.');
  }
  const parent = path.dirname(resolved);
  if (!fs.existsSync(parent)) {
    throw new Error(`Thư mục cha không tồn tại: ${parent}`);
  }
  fs.writeFileSync(resolved, text, 'utf8');
  const stat = fs.statSync(resolved);
  return {
    path: resolved,
    size: stat.size,
    savedAt: new Date().toISOString(),
  };
}

function saveUploadedFile({ targetDir, filename, dataBase64, isChatAttachment = false }) {
  const raw = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!raw) throw new Error('Dữ liệu file trống.');
  const buf = Buffer.from(raw, 'base64');
  if (buf.length > 15 * 1024 * 1024) {
    throw new Error('File vượt quá giới hạn 15MB.');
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
  } else {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      throw new Error(`Thư mục đích không tồn tại: ${dir}`);
    }
  }
  const finalName = isChatAttachment ? `${Date.now()}-${safeName}` : safeName;
  const fullPath = path.join(dir, finalName);
  fs.writeFileSync(fullPath, buf);
  const result = {
    path: fullPath,
    filename: finalName,
    size: buf.length,
    savedAt: new Date().toISOString(),
  };
  if (isChatAttachment) {
    result.mediaCheck = mediaGuard.inspectBuffer(buf, finalName);
  }
  return result;
}

function readFileForDownload(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  if (!fs.existsSync(resolved)) throw new Error('File không tồn tại.');
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) throw new Error('Đường dẫn không phải là file.');
  if (stat.size > 25 * 1024 * 1024) {
    throw new Error('File lớn hơn 25MB, vui lòng tải bằng công cụ khác.');
  }
  return {
    path: resolved,
    filename: path.basename(resolved),
    size: stat.size,
    buffer: fs.readFileSync(resolved),
  };
}

function validateSafeEntryName(name) {
  const clean = String(name || '').trim();
  if (!clean || clean === '.' || clean === '..' || /[/\\]/.test(clean) || clean.length > 200) {
    throw new Error('Tên file/thư mục không hợp lệ (không được chứa dấu / hoặc \\).');
  }
  return clean;
}

function createDirectory(targetDir, name) {
  const parent = path.resolve(String(targetDir || config.defaultCwd));
  if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
    throw new Error(`Thư mục cha không tồn tại: ${parent}`);
  }
  const cleanName = validateSafeEntryName(name);
  const fullPath = path.join(parent, cleanName);
  if (fs.existsSync(fullPath)) {
    throw new Error(`Đã tồn tại: ${cleanName}`);
  }
  fs.mkdirSync(fullPath, { recursive: false });
  return { path: fullPath, name: cleanName, isDir: true, createdAt: new Date().toISOString() };
}

function createNewFile(targetDir, name, content = '') {
  const parent = path.resolve(String(targetDir || config.defaultCwd));
  if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
    throw new Error(`Thư mục cha không tồn tại: ${parent}`);
  }
  const cleanName = validateSafeEntryName(name);
  const fullPath = path.join(parent, cleanName);
  if (fs.existsSync(fullPath)) {
    throw new Error(`File đã tồn tại: ${cleanName}`);
  }
  const text = String(content ?? '');
  fs.writeFileSync(fullPath, text, 'utf8');
  const stat = fs.statSync(fullPath);
  return { path: fullPath, name: cleanName, size: stat.size, createdAt: new Date().toISOString() };
}

function renamePath(oldPath, newPath) {
  const src = path.resolve(String(oldPath || ''));
  const dst = path.resolve(String(newPath || ''));
  if (!src || !dst || src === dst) {
    throw new Error('Đường dẫn nguồn hoặc đích không hợp lệ.');
  }
  if (!fs.existsSync(src)) {
    throw new Error(`Không tìm thấy: ${src}`);
  }
  if (fs.existsSync(dst)) {
    throw new Error(`Đích đến đã tồn tại: ${dst}`);
  }
  const dstParent = path.dirname(dst);
  if (!fs.existsSync(dstParent) || !fs.statSync(dstParent).isDirectory()) {
    throw new Error(`Thư mục đích không tồn tại: ${dstParent}`);
  }
  fs.renameSync(src, dst);
  return { oldPath: src, newPath: dst, name: path.basename(dst) };
}

function deletePath(targetPath) {
  const resolved = path.resolve(String(targetPath || ''));
  const forbidden = new Set(['/', '/root', '/home', '/etc', '/var', '/usr', '/bin', '/sbin', os.homedir()]);
  if (!resolved || forbidden.has(resolved) || resolved.split(path.sep).filter(Boolean).length < 2) {
    throw new Error(`Từ chối xóa đường dẫn hệ thống quan trọng: ${resolved}`);
  }
  if (!fs.existsSync(resolved)) {
    throw new Error(`Không tìm thấy: ${resolved}`);
  }
  fs.rmSync(resolved, { recursive: true, force: false });
  return { deleted: resolved };
}

function searchFiles(rootDir, query, { maxResults = 150 } = {}) {
  const base = path.resolve(String(rootDir || config.defaultCwd));
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { root: base, query: '', results: [] };
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) {
    throw new Error(`Thư mục tìm kiếm không tồn tại: ${base}`);
  }

  const skipDirs = new Set(['node_modules', '.git', 'vendor', '__pycache__', '.venv', 'dist', '.cache']);
  const results = [];
  const queue = [{ dir: base, depth: 0 }];
  const maxDepth = 6;
  let scannedDirs = 0;

  while (queue.length > 0 && results.length < maxResults && scannedDirs < 600) {
    const { dir, depth } = queue.shift();
    scannedDirs++;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of entries) {
      const full = path.join(dir, d.name);
      const isDir = d.isDirectory();
      if (d.name.toLowerCase().includes(q)) {
        let size = 0;
        let mtime = null;
        try {
          const st = fs.statSync(full);
          size = st.size;
          mtime = st.mtime.toISOString();
        } catch {
          // ignore
        }
        results.push({
          name: d.name,
          path: full,
          relPath: path.relative(base, full),
          isDir,
          size,
          mtime,
        });
        if (results.length >= maxResults) break;
      }
      if (isDir && depth < maxDepth && !skipDirs.has(d.name)) {
        queue.push({ dir: full, depth: depth + 1 });
      }
    }
  }

  return { root: base, query: q, results, truncated: results.length >= maxResults || scannedDirs >= 600 };
}

module.exports = {
  listWorkspaces,
  getSystemInfo,
  runShellCommand,
  listDirectory,
  readFilePreview,
  writeFileContent,
  saveUploadedFile,
  readFileForDownload,
  createDirectory,
  createNewFile,
  renamePath,
  deletePath,
  searchFiles,
};
