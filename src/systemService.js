'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const config = require('./config');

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

module.exports = {
  listWorkspaces,
  getSystemInfo,
  runShellCommand,
  listDirectory,
  readFilePreview,
};
