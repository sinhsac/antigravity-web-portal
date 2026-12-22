'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
const systemExtService = require('./systemExtService');

const SETTINGS_FILE = path.join(config.p2psyncDataDir, 'web-settings.json');
const MAX_LOGS = 220;

const daemonState = {
  proc: null,
  pid: null,
  running: false,
  startedAt: null,
  lastExitCode: null,
  logs: [], // [{ ts, level, line }]
  stopping: false,
};

let cliQueue = Promise.resolve();
const pendingScanTimers = new Map();

function enqueueCli(task) {
  const run = cliQueue.then(task, task);
  cliQueue = run.catch(() => {});
  return run;
}

function clearPendingScan(folderId) {
  const t = pendingScanTimers.get(folderId);
  if (t) {
    clearTimeout(t);
    pendingScanTimers.delete(folderId);
  }
}

function ensureDirs() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.p2psyncDataDir, { recursive: true });
  fs.mkdirSync(config.p2psyncFoldersDir, { recursive: true });
}

function loadWebSettings() {
  ensureDirs();
  const defaults = {
    autoStartDaemon: true,
    intervalSec: 15,
    autoTrust: true,
    deviceName: config.p2psyncDeviceName,
  };
  if (!fs.existsSync(SETTINGS_FILE)) return defaults;
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
  } catch {
    return defaults;
  }
}

function saveWebSettings(patch = {}) {
  const next = { ...loadWebSettings(), ...patch };
  next.intervalSec = Math.min(Math.max(Number(next.intervalSec || 15), 5), 3600);
  next.autoStartDaemon = Boolean(next.autoStartDaemon);
  next.autoTrust = Boolean(next.autoTrust);
  if (typeof next.deviceName === 'string' && next.deviceName.trim()) {
    next.deviceName = next.deviceName.trim().slice(0, 64);
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function pushDaemonLog(level, rawLine) {
  const line = String(rawLine || '').trim();
  if (!line) return;
  daemonState.logs.push({
    ts: new Date().toISOString(),
    level,
    line: line.slice(0, 600),
  });
  if (daemonState.logs.length > MAX_LOGS) {
    daemonState.logs.splice(0, daemonState.logs.length - MAX_LOGS);
  }
}

function isBinaryAvailable() {
  return fs.existsSync(config.p2psyncBin);
}

function runCli(args, { timeoutMs = 45000, serialize = true } = {}) {
  const execTask = () => {
    ensureDirs();
    if (!isBinaryAvailable()) {
      return Promise.reject(new Error(`Không tìm thấy binary p2psync tại ${config.p2psyncBin}`));
    }
    const settings = loadWebSettings();
    const fullArgs = [
      '--data-dir',
      config.p2psyncDataDir,
      '--device-name',
      settings.deviceName || config.p2psyncDeviceName,
      ...args,
    ];
    return new Promise((resolve, reject) => {
      execFile(
        config.p2psyncBin,
        fullArgs,
        {
          cwd: config.p2psyncFoldersDir,
          timeout: timeoutMs,
          maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, RUST_LOG: 'warn' },
        },
        (err, stdout, stderr) => {
          const outStr = String(stdout || '').trim();
          const errStr = String(stderr || '').trim();
          if (err) {
            const msg = errStr || outStr || err.message;
            return reject(new Error(msg));
          }
          resolve({ stdout: outStr, stderr: errStr });
        }
      );
    });
  };
  return serialize ? enqueueCli(execTask) : execTask();
}

function parseStatusOutput(stdout) {
  const info = {
    deviceId: '',
    deviceName: '',
    peerId: '',
    wanServer: 'sync.hotrogiaiphapso.info:4001',
    trustedPeers: 0,
    openConflicts: 0,
  };
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === 'device id') info.deviceId = val;
    else if (key === 'device name') info.deviceName = val;
    else if (key === 'libp2p peer id') info.peerId = val;
    else if (key === 'wan server') info.wanServer = val;
    else if (key === 'trusted peers') info.trustedPeers = Number(val) || 0;
    else if (key === 'open conflicts') info.openConflicts = Number(val) || 0;
  }
  return info;
}

function readDbSnapshot() {
  const dbPath = path.join(config.p2psyncDataDir, 'p2psync.db');
  const snapshot = {
    folders: [],
    peers: [],
    conflicts: [],
    recentEvents: [],
    transfers: [],
  };
  if (!fs.existsSync(dbPath)) return snapshot;

  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });

    const folderRows = db
      .prepare('SELECT folder_id, folder_name, local_path, created_at, enabled FROM folders ORDER BY created_at DESC')
      .all();

    const fileStatsStmt = db.prepare(`
      SELECT
        COUNT(CASE WHEN f.deleted = 0 AND f.file_type = 0 THEN 1 END) AS file_count,
        COUNT(CASE WHEN f.deleted = 0 AND f.file_type = 1 THEN 1 END) AS dir_count,
        COALESCE(SUM(CASE WHEN f.deleted = 0 AND f.file_type = 0 THEN COALESCE(fv.file_size, 0) ELSE 0 END), 0) AS total_bytes,
        MAX(f.last_scanned_at) AS last_scanned_at
      FROM files f
      LEFT JOIN file_versions fv ON fv.version_id = f.current_version_id
      WHERE f.folder_id = ?
    `);

    const conflictCountStmt = db.prepare(
      'SELECT COUNT(*) AS cnt FROM conflicts WHERE folder_id = ? AND status = 0'
    );

    const peerLinksStmt = db.prepare(`
      SELECT pf.device_id, pf.last_sync_at, d.device_name, d.peer_id, d.trusted
      FROM peer_folders pf
      LEFT JOIN devices d ON d.device_id = pf.device_id
      WHERE pf.folder_id = ?
    `);

    for (const f of folderRows) {
      const stats = fileStatsStmt.get(f.folder_id) || {};
      const cRow = conflictCountStmt.get(f.folder_id) || {};
      const peerLinks = peerLinksStmt.all(f.folder_id) || [];
      const existsOnDisk = fs.existsSync(f.local_path);
      snapshot.folders.push({
        folderId: f.folder_id,
        name: f.folder_name,
        localPath: f.local_path,
        createdAt: f.created_at ? new Date(Number(f.created_at) * 1000).toISOString() : null,
        enabled: Boolean(f.enabled),
        existsOnDisk,
        fileCount: Number(stats.file_count || 0),
        dirCount: Number(stats.dir_count || 0),
        totalBytes: Number(stats.total_bytes || 0),
        lastScannedAt: stats.last_scanned_at ? new Date(Number(stats.last_scanned_at) * 1000).toISOString() : null,
        openConflicts: Number(cRow.cnt || 0),
        peers: peerLinks.map((p) => ({
          deviceId: p.device_id,
          deviceName: p.device_name || p.device_id?.slice(0, 8),
          peerId: p.peer_id || '',
          trusted: Boolean(p.trusted),
          lastSyncAt: p.last_sync_at ? new Date(Number(p.last_sync_at) * 1000).toISOString() : null,
        })),
      });
    }

    const peerRows = db
      .prepare('SELECT device_id, peer_id, device_name, last_seen_at, created_at, trusted FROM devices ORDER BY last_seen_at DESC, created_at DESC')
      .all();
    snapshot.peers = peerRows.map((p) => ({
      deviceId: p.device_id,
      peerId: p.peer_id || '',
      deviceName: p.device_name || 'unknown',
      trusted: Boolean(p.trusted),
      lastSeenAt: p.last_seen_at ? new Date(Number(p.last_seen_at) * 1000).toISOString() : null,
      createdAt: p.created_at ? new Date(Number(p.created_at) * 1000).toISOString() : null,
    }));

    const confRows = db
      .prepare(`
        SELECT c.conflict_id, c.folder_id, f.folder_name, c.relative_path, c.status, c.created_at, c.resolved_at
        FROM conflicts c
        LEFT JOIN folders f ON f.folder_id = c.folder_id
        ORDER BY c.status ASC, c.created_at DESC
        LIMIT 100
      `)
      .all();
    snapshot.conflicts = confRows.map((c) => ({
      conflictId: c.conflict_id,
      folderId: c.folder_id,
      folderName: c.folder_name || c.folder_id,
      relativePath: c.relative_path,
      status: Number(c.status || 0),
      resolved: Number(c.status || 0) !== 0,
      createdAt: c.created_at ? new Date(Number(c.created_at) * 1000).toISOString() : null,
      resolvedAt: c.resolved_at ? new Date(Number(c.resolved_at) * 1000).toISOString() : null,
    }));

    const evRows = db
      .prepare(`
        SELECT e.event_id, e.folder_id, f.folder_name, e.origin_device_id, e.sequence_number, e.event_type, e.created_at
        FROM sync_events e
        LEFT JOIN folders f ON f.folder_id = e.folder_id
        ORDER BY e.created_at DESC
        LIMIT 40
      `)
      .all();
    snapshot.recentEvents = evRows.map((e) => ({
      eventId: e.event_id,
      folderId: e.folder_id,
      folderName: e.folder_name || e.folder_id?.slice(0, 8),
      originDeviceId: e.origin_device_id,
      seq: Number(e.sequence_number || 0),
      eventType: Number(e.event_type || 0),
      createdAt: e.created_at ? new Date(Number(e.created_at) * 1000).toISOString() : null,
    }));

    const txRows = db
      .prepare('SELECT job_id, peer_id, folder_id, direction, status, total_bytes, transferred_bytes, updated_at FROM transfer_jobs ORDER BY updated_at DESC LIMIT 20')
      .all();
    snapshot.transfers = txRows.map((t) => ({
      jobId: t.job_id,
      peerId: t.peer_id,
      folderId: t.folder_id,
      direction: t.direction,
      status: Number(t.status || 0),
      totalBytes: Number(t.total_bytes || 0),
      transferredBytes: Number(t.transferred_bytes || 0),
      updatedAt: t.updated_at ? new Date(Number(t.updated_at) * 1000).toISOString() : null,
    }));
  } catch (err) {
    pushDaemonLog('warn', `Đọc SQLite p2psync.db lỗi: ${err.message}`);
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
  return snapshot;
}

function getClientConfigJson() {
  const cfgPath = path.join(config.p2psyncDataDir, 'config.json');
  if (!fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } catch {
    return {};
  }
}

async function getOverview() {
  ensureDirs();
  const available = isBinaryAvailable();
  const webSettings = loadWebSettings();
  let statusInfo = {
    deviceId: '',
    deviceName: webSettings.deviceName,
    peerId: '',
    wanServer: 'sync.hotrogiaiphapso.info:4001',
    trustedPeers: 0,
    openConflicts: 0,
  };

  if (available) {
    try {
      const { stdout } = await runCli(['status'], { timeoutMs: 12000 });
      statusInfo = { ...statusInfo, ...parseStatusOutput(stdout) };
    } catch (err) {
      statusInfo.error = err.message;
    }
  }

  const dbSnap = readDbSnapshot();
  const clientCfg = getClientConfigJson();

  // Exclude self device from remote peers list if present
  const remotePeers = dbSnap.peers.filter((p) => p.deviceId !== statusInfo.deviceId);

  return {
    available,
    binaryPath: config.p2psyncBin,
    dataDir: config.p2psyncDataDir,
    foldersRoot: config.p2psyncFoldersDir,
    identity: {
      deviceId: statusInfo.deviceId,
      deviceName: statusInfo.deviceName || webSettings.deviceName,
      peerId: statusInfo.peerId,
    },
    wanServer: statusInfo.wanServer || (Array.isArray(clientCfg.coordinator_servers) && clientCfg.coordinator_servers[0]) || 'sync.hotrogiaiphapso.info:4001',
    customServers: Array.isArray(clientCfg.coordinator_servers) ? clientCfg.coordinator_servers : [],
    settings: webSettings,
    daemon: {
      running: daemonState.running,
      pid: daemonState.pid,
      startedAt: daemonState.startedAt,
      lastExitCode: daemonState.lastExitCode,
      logs: daemonState.logs.slice(-120),
    },
    folders: dbSnap.folders,
    peers: remotePeers,
    conflicts: dbSnap.conflicts,
    recentEvents: dbSnap.recentEvents,
    transfers: dbSnap.transfers,
    summary: {
      folderCount: dbSnap.folders.length,
      totalFiles: dbSnap.folders.reduce((s, f) => s + f.fileCount, 0),
      totalBytes: dbSnap.folders.reduce((s, f) => s + f.totalBytes, 0),
      peerCount: remotePeers.length,
      trustedPeers: remotePeers.filter((p) => p.trusted).length,
      openConflicts: dbSnap.conflicts.filter((c) => !c.resolved).length,
    },
  };
}

// ============================================================
// Daemon Lifecycle Management
// ============================================================

function startDaemon() {
  ensureDirs();
  if (!isBinaryAvailable()) {
    throw new Error(`Không tìm thấy binary p2psync tại ${config.p2psyncBin}`);
  }
  if (daemonState.running && daemonState.proc) {
    return { running: true, pid: daemonState.pid, startedAt: daemonState.startedAt };
  }

  const settings = loadWebSettings();
  const args = [
    '--data-dir',
    config.p2psyncDataDir,
    '--device-name',
    settings.deviceName || config.p2psyncDeviceName,
    'daemon',
    '--interval',
    String(settings.intervalSec || 15),
  ];
  if (settings.autoTrust) args.push('--auto-trust');

  daemonState.stopping = false;
  const child = spawn(config.p2psyncBin, args, {
    cwd: config.p2psyncFoldersDir,
    env: { ...process.env, RUST_LOG: 'info' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  daemonState.proc = child;
  daemonState.pid = child.pid;
  daemonState.running = true;
  daemonState.startedAt = new Date().toISOString();
  daemonState.lastExitCode = null;
  pushDaemonLog('info', `Khởi chạy p2psync daemon (PID ${child.pid}, interval ${settings.intervalSec}s)`);

  const handleStream = (stream, level) => {
    let buf = '';
    stream.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const l of lines) pushDaemonLog(level, l);
    });
    stream.on('end', () => {
      if (buf.trim()) pushDaemonLog(level, buf);
    });
  };
  handleStream(child.stdout, 'info');
  handleStream(child.stderr, 'info');

  child.on('exit', (code, signal) => {
    const wasThis = daemonState.proc === child;
    if (wasThis) {
      daemonState.proc = null;
      daemonState.pid = null;
      daemonState.running = false;
      daemonState.lastExitCode = code;
    }
    pushDaemonLog(code === 0 || daemonState.stopping ? 'info' : 'warn', `p2psync daemon dừng (code=${code}, signal=${signal || 'none'})`);
  });

  child.on('error', (err) => {
    pushDaemonLog('error', `Lỗi chạy p2psync daemon: ${err.message}`);
  });

  return { running: true, pid: child.pid, startedAt: daemonState.startedAt };
}

async function stopDaemon() {
  if (!daemonState.proc) {
    daemonState.running = false;
    daemonState.pid = null;
    return { running: false };
  }
  daemonState.stopping = true;
  const child = daemonState.proc;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
  daemonState.proc = null;
  daemonState.pid = null;
  daemonState.running = false;
  return { running: false };
}

async function restartDaemon() {
  await stopDaemon();
  return startDaemon();
}

function initP2PSyncEngine() {
  try {
    if (!isBinaryAvailable()) return;
    const settings = loadWebSettings();
    const snap = readDbSnapshot();
    if (settings.autoStartDaemon && snap.folders.length > 0) {
      startDaemon();
    }
  } catch (err) {
    console.warn('[p2psync] Auto-start skipped:', err.message);
  }
}

// Clean up daemon child on parent server exit
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (daemonState.proc) {
      try {
        daemonState.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  });
}

// ============================================================
// Folder CRUD (Create, Join by Folder ID, Delete)
// ============================================================

function sanitizeFolderSlug(name) {
  return String(name || 'shared')
    .trim()
    .replace(/[^\w.\-\u00C0-\u1EF9 ]+/g, '_')
    .replace(/\s+/g, '-')
    .slice(0, 64) || 'shared';
}

function resolveDefaultLocalPath(name) {
  const slug = sanitizeFolderSlug(name);
  let candidate = path.join(config.p2psyncFoldersDir, slug);
  if (fs.existsSync(candidate)) {
    candidate = path.join(config.p2psyncFoldersDir, `${slug}-${Date.now().toString(36).slice(-4)}`);
  }
  return candidate;
}

async function addFolder({ name, localPath = '' }) {
  ensureDirs();
  const cleanName = String(name || '').trim();
  if (!cleanName || cleanName.length > 80) {
    throw new Error('Tên thư mục là bắt buộc (tối đa 80 ký tự).');
  }
  const targetPath = localPath && String(localPath).trim()
    ? path.resolve(String(localPath).trim())
    : resolveDefaultLocalPath(cleanName);

  fs.mkdirSync(targetPath, { recursive: true });

  const { stdout } = await runCli(['folder', 'add', cleanName, targetPath]);
  const explicitMatch = stdout.match(/Folder ID\s*:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  let folderId = explicitMatch ? explicitMatch[1] : null;
  if (!folderId) {
    const snap = readDbSnapshot();
    const matchedFolder = snap.folders.find((f) => path.resolve(f.localPath) === path.resolve(targetPath));
    folderId = matchedFolder ? matchedFolder.folderId : null;
  }
  if (!folderId) {
    const allUuids = stdout.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi);
    folderId = allUuids ? allUuids[allUuids.length - 1] : null;
  }

  pushDaemonLog('info', `Thêm thư mục mới "${cleanName}" (${folderId || '?'}) tại ${targetPath}`);
  if (daemonState.running) {
    await restartDaemon();
  } else if (loadWebSettings().autoStartDaemon) {
    startDaemon();
  }

  return { folderId, name: cleanName, localPath: targetPath, output: stdout };
}

async function joinFolder({ folderId, name, localPath = '' }) {
  ensureDirs();
  const cleanId = String(folderId || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId)) {
    throw new Error('Folder ID phải là chuỗi UUID hợp lệ (VD: 550e8400-e29b-41d4-a716-446655440000).');
  }
  const cleanName = String(name || '').trim() || `sync-${cleanId.slice(0, 8)}`;
  const targetPath = localPath && String(localPath).trim()
    ? path.resolve(String(localPath).trim())
    : resolveDefaultLocalPath(cleanName);

  fs.mkdirSync(targetPath, { recursive: true });

  const { stdout } = await runCli(['folder', 'join', cleanId, cleanName, targetPath]);
  pushDaemonLog('info', `Kết nối thư mục "${cleanName}" qua Folder ID ${cleanId} tại ${targetPath}`);

  if (daemonState.running) {
    await restartDaemon();
  } else if (loadWebSettings().autoStartDaemon) {
    startDaemon();
  }

  // Trigger a quick background initial sync so files appear right away
  triggerSync(cleanId).catch(() => {});

  return { folderId: cleanId, name: cleanName, localPath: targetPath, output: stdout };
}

async function deleteFolder(folderId, { deleteDiskFiles = false } = {}) {
  clearPendingScan(folderId);
  const folder = getFolderById(folderId);
  if (!folder) {
    throw new Error(`Không tìm thấy thư mục P2PSync với ID: ${folderId}`);
  }
  const { stdout } = await runCli(['folder', 'remove', folder.folderId]);

  let diskDeleted = false;
  if (deleteDiskFiles && folder.localPath && fs.existsSync(folder.localPath)) {
    const resolved = path.resolve(folder.localPath);
    const managedRoot = path.resolve(config.p2psyncFoldersDir);
    // Allow disk deletion safely only if inside managed p2psync-folders OR at least 3 segments deep & not root/home
    const isManaged = resolved.startsWith(managedRoot + path.sep);
    const safeDepth = resolved.split(path.sep).filter(Boolean).length >= 3;
    if (!isManaged && !safeDepth) {
      throw new Error(`Đã gỡ khỏi P2PSync nhưng từ chối xóa dữ liệu ngoài vùng an toàn: ${resolved}`);
    }
    fs.rmSync(resolved, { recursive: true, force: true });
    diskDeleted = true;
  }

  pushDaemonLog('warn', `Đã gỡ thư mục "${folder.name}" (${folder.folderId})${diskDeleted ? ' và xóa file trên đĩa' : ''}`);
  if (daemonState.running) {
    await restartDaemon();
  }

  return { removed: folder.folderId, name: folder.name, diskDeleted, output: stdout };
}

// ============================================================
// Scoped File Browser & Operations inside a Synced Folder
// ============================================================

function getFolderById(folderId) {
  const snap = readDbSnapshot();
  return snap.folders.find((f) => f.folderId === String(folderId || '').trim()) || null;
}

function resolveInsideFolder(folderRoot, subPath = '') {
  const root = path.resolve(folderRoot);
  const rel = String(subPath || '').replace(/^[/\\]+/, '');
  const resolved = path.resolve(root, rel);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Đường dẫn không hợp lệ (vượt ra ngoài phạm vi thư mục P2PSync).');
  }
  return { root, resolved, relPath: path.relative(root, resolved).replace(/\\/g, '/') };
}

function getIndexedFilesMap(folderId) {
  const dbPath = path.join(config.p2psyncDataDir, 'p2psync.db');
  const map = new Map();
  if (!fs.existsSync(dbPath)) return map;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare(`
        SELECT f.relative_path, f.deleted, f.last_scanned_at, fv.file_size, fv.modified_at,
               (SELECT COUNT(*) FROM conflicts c WHERE c.folder_id = f.folder_id AND c.relative_path = f.relative_path AND c.status = 0) AS open_conflicts
        FROM files f
        LEFT JOIN file_versions fv ON fv.version_id = f.current_version_id
        WHERE f.folder_id = ? AND f.deleted = 0
      `)
      .all(folderId);
    for (const r of rows) {
      map.set(String(r.relative_path || '').replace(/\\/g, '/'), {
        indexed: true,
        lastScannedAt: r.last_scanned_at ? new Date(Number(r.last_scanned_at) * 1000).toISOString() : null,
        hasConflict: Number(r.open_conflicts || 0) > 0,
      });
    }
  } catch {
    // ignore
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
  return map;
}

function listFolderEntries(folderId, subPath = '') {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  fs.mkdirSync(folder.localPath, { recursive: true });

  const { root, resolved, relPath } = resolveInsideFolder(folder.localPath, subPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('Thư mục con không tồn tại.');
  }

  const idxMap = getIndexedFilesMap(folder.folderId);
  const rawEntries = fs.readdirSync(resolved, { withFileTypes: true });
  const entries = [];

  for (const d of rawEntries) {
    if (d.name === '.p2psync') continue;
    const full = path.join(resolved, d.name);
    const entryRel = path.relative(root, full).replace(/\\/g, '/');
    let size = 0;
    let mtime = null;
    try {
      const st = fs.statSync(full);
      size = st.size;
      mtime = st.mtime.toISOString();
    } catch {
      continue;
    }
    const syncInfo = idxMap.get(entryRel) || { indexed: false, hasConflict: false, lastScannedAt: null };
    entries.push({
      name: d.name,
      relPath: entryRel,
      isDir: d.isDirectory(),
      size,
      mtime,
      indexed: syncInfo.indexed,
      hasConflict: syncInfo.hasConflict,
      isConflictCopy: d.name.includes('.conflict-'),
    });
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const parentRel = relPath ? path.dirname(relPath).replace(/\\/g, '/') : '';
  return {
    folder,
    subpath: relPath,
    parentSubpath: parentRel === '.' ? '' : parentRel,
    entries,
  };
}

function scheduleFolderScan(folderId) {
  clearPendingScan(folderId);
  const timer = setTimeout(() => {
    pendingScanTimers.delete(folderId);
    if (!getFolderById(folderId)) return;
    runCli(['scan', folderId], { timeoutMs: 30000 })
      .then(() => pushDaemonLog('info', `Đã quét thay đổi thư mục ${folderId.slice(0, 8)}...`))
      .catch(() => {});
  }, 450);
  if (typeof timer.unref === 'function') timer.unref();
  pendingScanTimers.set(folderId, timer);
}

function previewFolderFile(folderId, subPath) {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const { resolved, relPath } = resolveInsideFolder(folder.localPath, subPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('File không tồn tại.');
  }
  const stat = fs.statSync(resolved);
  const maxBytes = 256 * 1024;
  const fd = fs.openSync(resolved, 'r');
  try {
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, 0);
    return {
      name: path.basename(resolved),
      relPath,
      size: stat.size,
      truncated: stat.size > maxBytes,
      content: buf.toString('utf8'),
    };
  } finally {
    fs.closeSync(fd);
  }
}

function getDownloadTarget(folderId, subPath) {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const { resolved } = resolveInsideFolder(folder.localPath, subPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('File không tồn tại.');
  }
  const stat = fs.statSync(resolved);
  return { fullPath: resolved, filename: path.basename(resolved), size: stat.size };
}

function buildFolderZip(folderId, subPath = '') {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const { resolved } = resolveInsideFolder(folder.localPath, subPath);
  return systemExtService.buildZipBufferFromDir(resolved);
}

function uploadFileDirect(folderId, { subpath = '', filename, dataBase64 }) {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const { resolved } = resolveInsideFolder(folder.localPath, subpath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('Thư mục đích không tồn tại.');
  }
  const raw = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!raw) throw new Error('Dữ liệu file trống.');
  const buf = Buffer.from(raw, 'base64');
  if (buf.length > 15 * 1024 * 1024) throw new Error('File > 15MB, hãy dùng upload theo chunk.');
  const safeName = path.basename(String(filename || 'upload.bin')).replace(/[^\w.\-() \u00C0-\u1EF9]+/g, '_').trim().slice(0, 150) || 'upload.bin';
  const outPath = path.join(resolved, safeName);
  fs.writeFileSync(outPath, buf);
  scheduleFolderScan(folder.folderId);
  return { filename: safeName, size: buf.length, relPath: path.relative(folder.localPath, outPath).replace(/\\/g, '/') };
}

function uploadFileChunk(folderId, { uploadId, subpath = '', filename, chunkIndex, totalChunks, dataBase64 }) {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const { resolved } = resolveInsideFolder(folder.localPath, subpath);
  const res = systemExtService.saveUploadedFileChunk({
    uploadId,
    targetDir: resolved,
    filename,
    chunkIndex,
    totalChunks,
    dataBase64,
    isChatAttachment: false,
  });
  if (res.done) {
    scheduleFolderScan(folder.folderId);
  }
  return res;
}

function createSubfolder(folderId, { subpath = '', name }) {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const clean = String(name || '').trim();
  if (!clean || clean === '.' || clean === '..' || /[/\\]/.test(clean) || clean.length > 160) {
    throw new Error('Tên thư mục con không hợp lệ.');
  }
  const { resolved } = resolveInsideFolder(folder.localPath, subpath);
  const dest = path.join(resolved, clean);
  if (fs.existsSync(dest)) throw new Error(`Đã tồn tại: ${clean}`);
  fs.mkdirSync(dest, { recursive: false });
  scheduleFolderScan(folder.folderId);
  return { name: clean, relPath: path.relative(folder.localPath, dest).replace(/\\/g, '/') };
}

function renameEntry(folderId, { subpath, newName }) {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const clean = String(newName || '').trim();
  if (!clean || clean === '.' || clean === '..' || /[/\\]/.test(clean) || clean.length > 160) {
    throw new Error('Tên mới không hợp lệ.');
  }
  const { root, resolved } = resolveInsideFolder(folder.localPath, subpath);
  if (resolved === root) throw new Error('Không thể đổi tên thư mục gốc từ đây.');
  if (!fs.existsSync(resolved)) throw new Error('Không tìm thấy mục cần đổi tên.');
  const dest = path.join(path.dirname(resolved), clean);
  if (fs.existsSync(dest)) throw new Error(`Đã tồn tại: ${clean}`);
  fs.renameSync(resolved, dest);
  scheduleFolderScan(folder.folderId);
  return { name: clean, relPath: path.relative(root, dest).replace(/\\/g, '/') };
}

function deleteEntry(folderId, { subpath }) {
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const { root, resolved, relPath } = resolveInsideFolder(folder.localPath, subpath);
  if (resolved === root || !relPath) throw new Error('Không thể xóa thư mục gốc qua API này.');
  if (!fs.existsSync(resolved)) throw new Error('Không tìm thấy mục cần xóa.');
  fs.rmSync(resolved, { recursive: true, force: false });
  scheduleFolderScan(folder.folderId);
  return { deleted: relPath };
}

// ============================================================
// Sync, Scan, Config, Peers & Conflicts Commands
// ============================================================

async function triggerScan(folderId) {
  clearPendingScan(folderId);
  const folder = getFolderById(folderId);
  if (!folder) throw new Error('Không tìm thấy thư mục P2PSync.');
  const { stdout } = await runCli(['scan', folder.folderId], { timeoutMs: 45000 });
  pushDaemonLog('info', `Scan thủ công "${folder.name}": ${stdout.split('\n')[0] || 'OK'}`);
  return { ok: true, output: stdout };
}

async function triggerSync(folderId = '') {
  const settings = loadWebSettings();
  const args = ['sync'];
  if (settings.autoTrust) args.push('--auto-trust');
  if (folderId) {
    args.push('--folder', String(folderId));
  }
  const { stdout, stderr } = await runCli(args, { timeoutMs: 60000 });
  const summary = [stdout, stderr].filter(Boolean).join('\n');
  pushDaemonLog('info', `Sync hoàn tất${folderId ? ` (${folderId.slice(0, 8)})` : ''}`);
  return { ok: true, output: summary || 'Sync completed' };
}

async function updateConfig({ wanServer, clearServer = false, autoStartDaemon, intervalSec, autoTrust, deviceName }) {
  let cliOutput = '';
  if (clearServer) {
    const r = await runCli(['config', 'clear-server']);
    cliOutput = r.stdout;
  } else if (typeof wanServer === 'string' && wanServer.trim()) {
    const r = await runCli(['config', 'set-server', wanServer.trim()]);
    cliOutput = r.stdout;
  }

  const patch = {};
  if (typeof autoStartDaemon === 'boolean') patch.autoStartDaemon = autoStartDaemon;
  if (intervalSec !== undefined) patch.intervalSec = Number(intervalSec);
  if (typeof autoTrust === 'boolean') patch.autoTrust = autoTrust;
  if (typeof deviceName === 'string' && deviceName.trim()) patch.deviceName = deviceName.trim();
  const saved = saveWebSettings(patch);

  if (daemonState.running) {
    await restartDaemon();
  }

  return { ok: true, settings: saved, output: cliOutput };
}

async function testWanServer(serverAddr = '') {
  const args = ['config', 'test-server'];
  if (serverAddr && String(serverAddr).trim()) {
    args.push(String(serverAddr).trim());
  }
  const { stdout, stderr } = await runCli(args, { timeoutMs: 15000 });
  return { ok: true, output: [stdout, stderr].filter(Boolean).join('\n') };
}

async function setPeerTrust(deviceId, trusted) {
  const id = String(deviceId || '').trim();
  if (!id) throw new Error('Thiếu deviceId.');
  const { stdout } = await runCli(['peer', trusted ? 'trust' : 'untrust', id]);
  return { ok: true, output: stdout };
}

async function resolveConflict(conflictId) {
  const id = String(conflictId || '').trim();
  if (!id) throw new Error('Thiếu conflictId.');
  const { stdout } = await runCli(['conflicts', 'resolve', id]);
  return { ok: true, output: stdout };
}

module.exports = {
  initP2PSyncEngine,
  getOverview,
  startDaemon,
  stopDaemon,
  restartDaemon,
  addFolder,
  joinFolder,
  deleteFolder,
  listFolderEntries,
  previewFolderFile,
  getDownloadTarget,
  buildFolderZip,
  uploadFileDirect,
  uploadFileChunk,
  createSubfolder,
  renameEntry,
  deleteEntry,
  triggerScan,
  triggerSync,
  updateConfig,
  testWanServer,
  setPeerTrust,
  resolveConflict,
};
