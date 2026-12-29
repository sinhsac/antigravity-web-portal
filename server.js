'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const config = require('./src/config');
const auth = require('./src/auth');
const cloudSync = require('./src/cloudSync');
const agyService = require('./src/agyService');
const systemService = require('./src/systemService');
const systemExtService = require('./src/systemExtService');
const agentKeyStore = require('./src/agentKeyStore');
const agentHub = require('./src/agentHub');
const bridgeService = require('./src/bridgeService');
const mcpExtendedServer = require('./src/mcpExtendedServer');
const workspaceJail = require('./src/workspaceJail');
const notifyService = require('./src/notifyService');
const queueAndCron = require('./src/queueAndCronService');
const p2psyncService = require('./src/p2psyncService');

const app = express();
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use((_req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  next();
});

app.use('/preview', express.raw({ type: '*/*', limit: '16mb' }));
app.use((req, res, next) => {
  if (req.path.startsWith('/preview/')) return next();
  return express.json({ limit: '22mb' })(req, res, next);
});

// Strict rate limit on login & pairing endpoints
const loginLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Quá nhiều lần đăng nhập. Vui lòng thử lại sau ít phút.' },
});

// ============================================================
// Helper: Resolve Target Agent ('local' vs 'remote:<keyId>')
// ============================================================

function getRequestedAgentId(req) {
  const raw =
    req.headers['x-agent-id'] ||
    req.query?.agentId ||
    req.body?.agentId ||
    '';
  const clean = String(raw).trim();
  if (clean) return clean;
  // Default to 'local' for admin; non-admin defaults to their first online primary agent (or any online agent)
  if (auth.isAdminUser(req.user)) return 'local';
  const remoteList = agentHub.listAgentsForUser(req.user);
  const firstPrimary = remoteList.find((a) => a.online && a.agentType !== 'extended');
  const firstOnline = firstPrimary || remoteList.find((a) => a.online);
  return firstOnline ? firstOnline.id : '';
}

function resolveTargetAgent(req, res) {
  const agentId = getRequestedAgentId(req);

  if (!agentId) {
    res.status(400).json({
      error: 'Bạn chưa có PC Agent nào đang kết nối. Hãy mở mục "Agents & Keys" để tạo key và kết nối máy tính của bạn.',
      code: 'NO_AGENT_CONNECTED',
    });
    return null;
  }

  if (agentId === 'local') {
    if (!auth.isAdminUser(req.user)) {
      res.status(403).json({
        error: 'Máy chủ trung tâm (Local Server) chỉ dành riêng cho tài khoản admin. Hãy chọn PC Agent của bạn.',
      });
      return null;
    }
    return { type: 'local', id: 'local' };
  }

  const remote = agentHub.getAgentForUser(agentId, req.user);
  if (!remote) {
    res.status(503).json({
      error: 'PC Agent đã chọn hiện đang offline hoặc bạn không có quyền truy cập máy này.',
      code: 'AGENT_OFFLINE',
      agentId,
    });
    return null;
  }

  return { type: 'remote', id: remote.agentId, agent: remote };
}

/**
 * Call an RPC on a remote agent. When the target is an Extended Agent, strictly enforce
 * the workspace jail on all path parameters and clamp returned paths/workspaces to defaultCwd.
 */
async function callTargetRpc(target, method, rawParams = {}, timeoutMs = 30000) {
  const isExt = target.type === 'remote' && target.agent?.agentType === 'extended';
  const jailRoot = isExt ? String(target.agent.defaultCwd || '').trim() : '';
  const safeParams = isExt
    ? workspaceJail.sanitizeExtendedRpcParams(jailRoot, method, rawParams)
    : rawParams;
  const data = await agentHub.callRpc(target.id, method, safeParams, timeoutMs);
  return isExt ? workspaceJail.clampExtendedResponse(jailRoot, method, data) : data;
}

// ============================================================
// Public Health & Auth Proxy (hotrogiaiphapso.info JWT API)
// ============================================================

const PORTAL_VERSION = '1.6.0';

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    version: PORTAL_VERSION,
    allowRemoteUsers: config.allowRemoteUsers,
  });
});

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' });
  }

  try {
    const upstream = await auth.callAuthApi('/login', {
      method: 'POST',
      body: { username, password },
    });

    if (!upstream.ok || !upstream.data?.token) {
      return res.status(upstream.status || 401).json({
        error: upstream.data?.error || 'Sai tên đăng nhập hoặc mật khẩu.',
        retry_after: upstream.data?.retry_after,
      });
    }

    const { token, expires_in, user } = upstream.data;
    if (!auth.isPortalUserAllowed(user)) {
      auth.callAuthApi('/logout', { method: 'POST', token }).catch(() => {});
      return res.status(403).json({
        error: config.allowRemoteUsers
          ? 'Truy cập bị từ chối: Tài khoản chưa được kích hoạt hoặc đã bị khóa.'
          : 'Truy cập bị từ chối: Hệ thống nội bộ này hiện chỉ cho phép tài khoản quyền admin.',
      });
    }

    const check = await auth.verifyToken(token, { bypassCache: true });
    if (!check.valid) {
      auth.callAuthApi('/logout', { method: 'POST', token }).catch(() => {});
      return res.status(check.status || 403).json({ error: check.error });
    }

    cloudSync.pullCloudMetadata(token, check.user).catch(() => {});

    return res.json({
      token,
      expires_in,
      user: check.user,
      authApiBase: config.authApiBase,
    });
  } catch (err) {
    return res.status(502).json({
      error: `Không thể kết nối tới dịch vụ Auth (${config.authApiBase}): ${err.message}`,
    });
  }
});

app.get('/api/auth/me', auth.requireAuth, (req, res) => {
  const isAdmin = auth.isAdminUser(req.user);
  res.json({
    user: req.user,
    isAdmin,
    allowRemoteUsers: config.allowRemoteUsers,
    authApiBase: config.authApiBase,
    cloudSyncEnabled: config.enableCloudSync,
    defaults: {
      model: config.defaultModel,
      mode: config.defaultMode,
      effort: config.defaultEffort,
      cwd: isAdmin ? config.defaultCwd : '',
      agentId: isAdmin ? 'local' : '',
    },
  });
});

app.post('/api/auth/logout', auth.requireAuth, async (req, res) => {
  auth.invalidateTokenCache(req.authToken);
  try {
    await auth.callAuthApi('/logout', { method: 'POST', token: req.authToken });
  } catch {
    // ignore
  }
  res.json({ message: 'Đã đăng xuất và thu hồi phiên JWT thành công.' });
});

app.get('/api/auth/services', auth.requireAuth, async (req, res) => {
  try {
    const [healthRes, summaryRes, projectsRes] = await Promise.all([
      auth.callAuthApi('/health', { timeoutMs: 6000 }),
      auth.callAuthApi('/dashboard/summary', { token: req.authToken, timeoutMs: 8000 }),
      auth.callAuthApi('/projects', { token: req.authToken, timeoutMs: 8000 }),
    ]);
    res.json({
      authApiBase: config.authApiBase,
      health: healthRes.ok ? healthRes.data : { status: 'error', code: healthRes.status },
      summary: summaryRes.ok ? summaryRes.data : null,
      projects: projectsRes.ok ? projectsRes.data : null,
    });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ============================================================
// Agents & Agent Keys Management (PC Agents over WebSocket)
// ============================================================

app.get('/api/agents', auth.requireAuth, (req, res) => {
  const isAdmin = auth.isAdminUser(req.user);
  const agents = [];

  if (isAdmin) {
    const localExt = agentHub.getExtendedAgentForParent('local', req.user);
    agents.push({
      id: 'local',
      keyId: null,
      name: `Local Server (${os.hostname()})`,
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      user: os.userInfo().username,
      defaultCwd: config.defaultCwd,
      ownerUsername: req.user.username,
      agentType: 'primary',
      parentAgentId: '',
      attachedExtended: agentHub.summarizeAttachedExtended(localExt),
      capabilities: ['agy', 'files', 'shell', 'pty', 'preview'],
      agentVersion: PORTAL_VERSION,
      online: true,
      isLocal: true,
      activeRuns: agyService.listActiveRuns().length,
    });
  }

  const remoteAgents = agentHub.listAgentsForUser(req.user);
  for (const r of remoteAgents) {
    agents.push({ ...r, isLocal: false });
  }

  res.json({
    agents,
    allowRemoteUsers: config.allowRemoteUsers,
    isAdmin,
  });
});

// Cached GitHub latest release info (15 min) for Remote Agent 1-Click Update badges
let releaseCache = { data: null, expiresAt: 0 };

app.get('/api/agents/release-info', auth.requireAuth, async (req, res) => {
  const force = req.query.force === '1';
  const now = Date.now();
  if (!force && releaseCache.data && releaseCache.expiresAt > now) {
    return res.json(releaseCache.data);
  }
  try {
    const ghRes = await fetch('https://api.github.com/repos/sinhsac/antigravity-web-portal/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `MyAI-Portal/${PORTAL_VERSION}` },
      signal: AbortSignal.timeout(8000),
    });
    const body = await ghRes.json().catch(() => ({}));
    const rawAssets = Array.isArray(body.assets) ? body.assets : [];
    const assets = rawAssets.map((a) => ({
      name: String(a.name || ''),
      size: Number(a.size || 0),
      downloadUrl: String(a.browser_download_url || ''),
      updatedAt: String(a.updated_at || ''),
    }));
    const findAsset = (re) => assets.find((a) => re.test(a.name)) || null;
    const apkAsset = findAsset(/MyAI-Extended-android.*\.apk$/i);
    const extendedExeAsset = findAsset(/MyAI-Extended-windows-x64.*\.exe$/i);
    const primaryExeAsset = findAsset(/MyAI-Agent-windows-x64-v.*\.exe$/i) || findAsset(/^MyAI-Agent-windows-x64\.exe$/i);
    const linuxExtendedAsset = findAsset(/MyAI-Extended-linux-x64.*\.tar\.gz$/i);
    const commitMatch = (apkAsset?.name || extendedExeAsset?.name || primaryExeAsset?.name || '').match(/-([0-9a-f]{7,12})\.(?:apk|exe|tar\.gz)$/i);

    const info = {
      latestVersion: String(body.tag_name || `v${PORTAL_VERSION}`),
      commitSha: commitMatch ? commitMatch[1] : String(body.target_commitish || '').slice(0, 7),
      releaseUrl: String(body.html_url || 'https://github.com/sinhsac/antigravity-web-portal/releases/latest'),
      publishedAt: String(body.published_at || ''),
      notesPreview: String(body.body || '').slice(0, 800),
      assets,
      apkAsset,
      extendedExeAsset,
      primaryExeAsset,
      linuxExtendedAsset,
    };
    releaseCache = { data: info, expiresAt: now + 15 * 60 * 1000 };
    res.json(info);
  } catch (err) {
    res.json({
      latestVersion: releaseCache.data?.latestVersion || `v${PORTAL_VERSION}`,
      commitSha: releaseCache.data?.commitSha || '',
      releaseUrl: 'https://github.com/sinhsac/antigravity-web-portal/releases/latest',
      assets: releaseCache.data?.assets || [],
      apkAsset: releaseCache.data?.apkAsset || null,
      extendedExeAsset: releaseCache.data?.extendedExeAsset || null,
      primaryExeAsset: releaseCache.data?.primaryExeAsset || null,
      linuxExtendedAsset: releaseCache.data?.linuxExtendedAsset || null,
      error: err.message,
    });
  }
});

// Direct Extended Agent Tools RPC (Camera, Browser, USB OTG, Files) from Web Portal UI
app.post('/api/extended/rpc', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  if (target.type !== 'remote') {
    return res.status(400).json({ error: 'Vui lòng chọn một Extended Agent (Android / PC B) để gọi công cụ mở rộng.' });
  }
  const method = String(req.body?.method || '').trim();
  const params = req.body?.params && typeof req.body.params === 'object' ? req.body.params : {};
  if (!bridgeService.isAllowedExtendedMethod(method)) {
    return res.status(400).json({ error: `Method "${method}" không được phép trên Extended Agent.` });
  }
  try {
    const timeoutMs = method === 'exec_shell' ? 130000 : (method.startsWith('camera_') || method.startsWith('browser_') ? 65000 : 30000);
    const data = await callTargetRpc(target, method, params, timeoutMs);
    agentHub.recordEvent({
      level: 'info',
      agentId: target.id,
      agentName: target.agent.name,
      ownerUserId: target.agent.ownerUserId,
      ownerUsername: target.agent.ownerUsername,
      action: `extended_${method}`,
      message: `Thực thi ${method} trực tiếp từ Web Portal`,
    });
    res.json({ ok: true, method, data });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

// ============================================================
// Attach Streamable HTTP MCP Server (/api/mcp/extended) for native AGY tool integration
mcpExtendedServer.attachMcpRoutes(app);

// Server-Side Unified Bridge: Primary Agent (A) <-> Extended Agent (B)
// Authenticated by short-lived, run-scoped X-Bridge-Token
// ============================================================

function requireBridgeAuth(req, res, next) {
  const token = String(req.headers['x-bridge-token'] || req.query?.bridgeToken || '').trim();
  const sess = bridgeService.verifyBridgeToken(token);
  if (!sess) {
    return res.status(401).json({ error: 'Bridge Token không hợp lệ hoặc phiên làm việc đã kết thúc.' });
  }
  const extAgent = agentHub.getConnectedAgentById(sess.extendedAgentId);
  if (!extAgent || (extAgent.ownerUserId !== sess.ownerUserId && extAgent.ownerUsername !== sess.ownerUsername)) {
    return res.status(503).json({ error: `Extended Agent "${sess.extendedAgentName}" hiện đang offline.` });
  }
  req.bridgeSession = sess;
  req.extendedAgent = extAgent;
  return next();
}

app.get('/api/bridge/extended/info', requireBridgeAuth, (req, res) => {
  const s = req.bridgeSession;
  const a = req.extendedAgent;
  res.json({
    extendedAgentId: s.extendedAgentId,
    name: a.name,
    platform: a.platform,
    agentType: a.agentType,
    agentVersion: a.agentVersion,
    buildCommit: a.buildCommit,
    capabilities: a.capabilities,
    defaultCwd: s.extendedCwd || a.defaultCwd,
    online: true,
  });
});

app.post('/api/bridge/extended/rpc', requireBridgeAuth, async (req, res) => {
  const method = String(req.body?.method || '').trim();
  const params = req.body?.params && typeof req.body.params === 'object' ? { ...req.body.params } : {};
  if (!bridgeService.isAllowedExtendedMethod(method)) {
    return res.status(400).json({ error: `Method "${method}" không được phép qua Extended Bridge.` });
  }

  const sess = req.bridgeSession;
  const jailRoot = String(req.extendedAgent.defaultCwd || sess.extendedCwd || '').trim();
  if (!params.path && !params.dir && !params.cwd && sess.extendedCwd) {
    if (method === 'list_files') params.path = sess.extendedCwd;
    if (method === 'search_files' || method === 'camera_capture' || method === 'browser_screenshot') params.dir = sess.extendedCwd;
    if (method === 'exec_shell') params.cwd = sess.extendedCwd;
  }

  try {
    const safeParams = workspaceJail.sanitizeExtendedRpcParams(jailRoot, method, params);
    const timeoutMs = method === 'exec_shell' ? 130000 : (method.startsWith('camera_') || method.startsWith('browser_') ? 70000 : 35000);
    const rawData = await agentHub.callRpc(sess.extendedAgentId, method, safeParams, timeoutMs);
    const data = workspaceJail.clampExtendedResponse(jailRoot, method, rawData);
    agentHub.recordEvent({
      level: 'info',
      agentId: sess.extendedAgentId,
      agentName: req.extendedAgent.name,
      ownerUserId: sess.ownerUserId,
      ownerUsername: sess.ownerUsername,
      action: `bridge_${method}`,
      message: `Agent A (${sess.primaryAgentId}) → ${method} trên ${req.extendedAgent.name}`,
    });
    res.json({ ok: true, method, data });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/bridge/extended/download', requireBridgeAuth, async (req, res) => {
  const filePath = String(req.query.path || '').trim();
  if (!filePath) return res.status(400).json({ error: 'Thiếu tham số path.' });
  const agentId = req.bridgeSession.extendedAgentId;
  const jailRoot = String(req.extendedAgent.defaultCwd || '').trim();
  try {
    const safePath = workspaceJail.resolveInsideWorkspace(jailRoot, filePath, { allowRoot: false });
    let offset = 0;
    const chunkLen = 1024 * 1024;
    let headersSent = false;
    while (true) {
      const part = await agentHub.callRpc(agentId, 'read_file_chunk', { path: safePath, offset, length: chunkLen }, 30000);
      const buf = Buffer.from(String(part.dataBase64 || ''), 'base64');
      if (!headersSent) {
        headersSent = true;
        res.setHeader('Content-Type', 'application/octet-stream');
        if (typeof part.totalSize === 'number') res.setHeader('Content-Length', String(part.totalSize));
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(part.filename || 'file')}"`);
      }
      if (buf.length > 0) res.write(buf);
      offset += buf.length;
      if (part.eof || buf.length === 0) break;
    }
    return res.end();
  } catch (err) {
    if (!res.headersSent) res.status(err.statusCode || 400).json({ error: err.message });
    else res.end();
  }
});

app.post('/api/bridge/extended/upload', requireBridgeAuth, async (req, res) => {
  const { dir, filename, dataBase64 } = req.body || {};
  const sess = req.bridgeSession;
  const jailRoot = String(req.extendedAgent.defaultCwd || '').trim();
  try {
    const safeParams = workspaceJail.sanitizeExtendedRpcParams(jailRoot, 'upload_file', {
      targetDir: dir || sess.extendedCwd || req.extendedAgent.defaultCwd || '',
      filename,
      dataBase64,
      isChatAttachment: false,
    });
    const data = await agentHub.callRpc(sess.extendedAgentId, 'upload_file', safeParams, 35000);
    res.status(201).json({ ok: true, data });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/agents/self-update', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  if (target.type === 'local') {
    return res.status(400).json({ error: 'Local Server được cập nhật qua git pull / PM2, tính năng tự cập nhật binary dành cho Remote PC Agents.' });
  }
  try {
    const result = await agentHub.callRpc(target.id, 'self_update', { force: Boolean(req.body?.force) }, 110000);
    agentHub.recordEvent({
      level: 'info',
      agentId: target.id,
      agentName: target.agent.name,
      ownerUserId: target.agent.ownerUserId,
      ownerUsername: target.agent.ownerUsername,
      action: 'remote_self_update',
      message: result?.message || `Kích hoạt tự cập nhật từ xa lên ${result?.targetVersion || 'bản mới'}`,
    });
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/agents/events', auth.requireAuth, async (req, res) => {
  const agentId = String(req.query.agentId || '').trim();
  const limit = Number(req.query.limit || 100);
  const serverEvents = agentHub.getEventsForUser(req.user, { agentId, limit });

  let agentLocalEvents = [];
  if (agentId && agentId !== 'local') {
    const remote = agentHub.getAgentForUser(agentId, req.user);
    if (remote) {
      try {
        const resLogs = await agentHub.callRpc(remote.agentId, 'get_event_logs', { limit }, 8000);
        agentLocalEvents = Array.isArray(resLogs?.events) ? resLogs.events : [];
      } catch {
        // ignore if agent busy
      }
    }
  }

  res.json({
    events: serverEvents,
    agentEvents: agentLocalEvents,
  });
});

app.get('/api/agent-keys', auth.requireAuth, (req, res) => {
  const keys = agentKeyStore.listKeysForUser(req.user);
  const onlineAgents = agentHub.listAgentsForUser(req.user);
  const onlineByKey = new Map(onlineAgents.filter((a) => a.online).map((a) => [a.keyId, a]));

  res.json({
    keys: keys.map((k) => ({
      ...k,
      connectedAgent: onlineByKey.get(k.id) || null,
    })),
  });
});

app.post('/api/agent-keys', auth.requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const agentType = String(req.body?.agentType || '').trim().toLowerCase() === 'extended' ? 'extended' : 'primary';
  const parentAgentId = agentType === 'extended' ? String(req.body?.parentAgentId || '').trim() : '';
  const { key, plainKey } = agentKeyStore.createKey({
    name: name || (agentType === 'extended' ? 'Extended Agent' : 'PC Agent'),
    user: req.user,
    authToken: req.authToken,
    agentType,
    parentAgentId,
  });

  agentHub.recordEvent({
    level: 'info',
    ownerUserId: String(req.user.id || req.user.username),
    ownerUsername: req.user.username,
    action: 'key_created',
    message: `Tạo Agent Key "${key.name}" (${key.prefix}...)`,
  });

  const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'wss' : 'ws';
  const host = req.headers.host || 'myai.hotrogiaiphapso.info';

  res.status(201).json({
    key,
    plainKey,
    wsUrl: `${proto}://${host}/agent/ws`,
  });
});

app.delete('/api/agent-keys/:id', auth.requireAuth, (req, res) => {
  const result = agentKeyStore.revokeKey(req.params.id, req.user);
  if (!result.ok) {
    return res.status(result.status || 400).json({ error: result.error });
  }
  const disconnected = agentHub.disconnectAgentsByKeyId(req.params.id);
  agentHub.recordEvent({
    level: 'warn',
    ownerUserId: String(req.user.id || req.user.username),
    ownerUsername: req.user.username,
    action: 'key_revoked',
    message: `Thu hồi Agent Key "${result.key.name}" (đã ngắt ${disconnected} kết nối)`,
  });
  res.json({ revoked: true, disconnected, key: result.key });
});

// Direct pairing endpoint for PC & Extended Agent Clients using hotrogiaiphapso.info credentials
app.post('/api/agent-keys/pair', loginLimiter, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const agentType = String(req.body?.agentType || '').trim().toLowerCase() === 'extended' ? 'extended' : 'primary';
  const parentAgentId = agentType === 'extended' ? String(req.body?.parentAgentId || '').trim() : '';
  const name = String(req.body?.name || '').trim() || (agentType === 'extended' ? 'Extended Agent' : 'PC Agent');

  if (!username || !password) {
    return res.status(400).json({ error: 'Vui lòng nhập username và password của hotrogiaiphapso.info.' });
  }

  try {
    const upstream = await auth.callAuthApi('/login', {
      method: 'POST',
      body: { username, password },
    });
    if (!upstream.ok || !upstream.data?.token) {
      return res.status(upstream.status || 401).json({
        error: upstream.data?.error || 'Sai thông tin đăng nhập hotrogiaiphapso.info.',
      });
    }

    const tempToken = upstream.data.token;
    const check = await auth.verifyToken(tempToken, { bypassCache: true });

    // Always revoke temporary login JWT immediately after pairing so device only keeps its scoped Agent Key
    auth.invalidateTokenCache(tempToken);
    auth.callAuthApi('/logout', { method: 'POST', token: tempToken }).catch(() => {});

    if (!check.valid) {
      return res.status(check.status || 403).json({ error: check.error });
    }

    const { key, plainKey } = agentKeyStore.createKey({
      name,
      user: check.user,
      agentType,
      parentAgentId,
    });

    agentHub.recordEvent({
      level: 'info',
      ownerUserId: String(check.user.id || check.user.username),
      ownerUsername: check.user.username,
      action: 'agent_paired',
      message: `${agentType === 'extended' ? 'Extended Agent' : 'PC Agent'} "${key.name}" ghép nối trực tiếp${parentAgentId ? ` → gắn vào ${parentAgentId}` : ''} (${check.user.username})`,
    });

    const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'wss' : 'ws';
    const host = req.headers.host || 'myai.hotrogiaiphapso.info';

    return res.status(201).json({
      key,
      plainKey,
      wsUrl: `${proto}://${host}/agent/ws`,
      user: {
        id: check.user.id,
        username: check.user.username,
        role: check.user.role,
      },
    });
  } catch (err) {
    return res.status(502).json({ error: `Không thể kết nối Auth API: ${err.message}` });
  }
});

// ============================================================
// AGY Models, Quota, Settings & Cloud Sync (Agent-Aware)
// ============================================================

app.get('/api/agy/models', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const forceRefresh = req.query.refresh === '1';
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'get_models', { forceRefresh }, 30000);
      return res.json(data);
    }
    const models = await agyService.getModels({ forceRefresh });
    res.json({ models, defaultModel: config.defaultModel });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: `Không thể lấy danh sách model từ agy: ${err.message}` });
  }
});

app.get('/api/agy/usage', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'get_usage', {}, 30000);
      return res.json(data);
    }
    const usage = await agyService.getUsage();
    res.json(usage);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: `Không thể lấy thông tin quota từ agy: ${err.message}` });
  }
});

app.get('/api/preferences', auth.requireAuth, (req, res) => {
  const meta = cloudSync.loadLocalMeta(req.user);
  res.json({
    preferences: meta.preferences,
    quickPrompts: meta.quickPrompts,
  });
});

app.put('/api/preferences', auth.requireAuth, (req, res) => {
  const meta = cloudSync.loadLocalMeta(req.user);
  if (req.body?.preferences && typeof req.body.preferences === 'object') {
    meta.preferences = { ...meta.preferences, ...req.body.preferences };
  }
  if (Array.isArray(req.body?.quickPrompts)) {
    meta.quickPrompts = req.body.quickPrompts
      .filter((p) => p && p.label && p.prompt)
      .slice(0, 30)
      .map((p, idx) => ({
        id: String(p.id || `qp-${idx + 1}`),
        label: String(p.label).slice(0, 80),
        prompt: String(p.prompt).slice(0, 2000),
      }));
  }
  cloudSync.saveLocalMeta(meta, req.user);
  if (Array.isArray(req.body?.quickPrompts)) {
    cloudSync.syncQuickPromptsToCloud(req.authToken, meta.quickPrompts).catch(() => {});
  }
  res.json({ preferences: meta.preferences, quickPrompts: meta.quickPrompts });
});

// ============================================================
// Notifications: hotrogiaiphapso.info Push Events & Webhooks (Admin-Only)
// ============================================================

app.get('/api/notifications/config', auth.requireAuth, (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được cấu hình thông báo hệ thống.' });
  }
  res.json({ config: notifyService.getPublicConfig() });
});

app.put('/api/notifications/config', auth.requireAuth, (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được cấu hình thông báo hệ thống.' });
  }
  const updated = notifyService.updateConfig(req.body || {});
  res.json({ config: updated });
});

app.post('/api/notifications/auto-key', auth.requireAuth, async (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được tạo API Key đồng bộ sự kiện.' });
  }
  try {
    const cfg = notifyService.getPublicConfig();
    const schema = String(req.body?.schema || cfg.hotroSchema || 'myai_alerts').trim() || 'myai_alerts';
    const portalHost = (cfg.portalBaseUrl || 'https://myai.hotrogiaiphapso.info').replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    const apiRes = await auth.callAuthApi('/api-keys', {
      method: 'POST',
      token: req.authToken,
      body: {
        name: `MyAI Portal (${schema})`,
        allowed_domains: [portalHost, '*'],
        allowed_schemas: [schema],
        scopes: ['collect'],
      },
    });
    if (!apiRes.ok) {
      return res.status(apiRes.status || 502).json({
        error: apiRes.data?.error || `Không thể tạo Public API Key trên hotrogiaiphapso.info (HTTP ${apiRes.status})`,
      });
    }
    const rawKey = apiRes.data?.data?.key || apiRes.data?.key || '';
    if (!rawKey) {
      return res.status(502).json({ error: 'hotrogiaiphapso.info không trả về key đầy đủ.' });
    }
    const updated = notifyService.updateConfig({
      hotroPushEnabled: true,
      hotroSchema: schema,
      hotroApiKey: rawKey,
    });
    res.status(201).json({ ok: true, config: updated, keyName: apiRes.data?.data?.name || 'MyAI Portal' });
  } catch (err) {
    res.status(502).json({ error: `Lỗi kết nối hotrogiaiphapso.info: ${err.message}` });
  }
});

app.post('/api/notifications/test', auth.requireAuth, async (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được gửi sự kiện thử.' });
  }
  const cfg = notifyService.getPublicConfig();
  const body = req.body || {};
  const useHotro = body.hotroPushEnabled !== undefined ? Boolean(body.hotroPushEnabled) : cfg.hotroPushEnabled;
  const useDirect = body.directWebhookEnabled !== undefined ? Boolean(body.directWebhookEnabled) : cfg.directWebhookEnabled;

  if (!useHotro && !useDirect) {
    return res.status(400).json({ error: 'Hãy bật ít nhất 1 kênh (Push Event hotrogiaiphapso.info hoặc Webhook trực tiếp).' });
  }

  const testEvent = {
    event_type: 'myai.test',
    severity: 'info',
    title: '✅ Kiểm thử Push Event từ MyAI Portal thành công!',
    agent_name: 'MyAI Portal',
    summary: `Kiểm thử bởi ${req.user.username} lúc ${new Date().toLocaleString('vi-VN')}`,
    portal_url: cfg.portalBaseUrl,
    source_app: 'myai.hotrogiaiphapso.info',
    timestamp: new Date().toISOString(),
  };

  const results = await notifyService.dispatchAlert(testEvent, {
    forceChannels: { hotro: useHotro, direct: useDirect },
    token: req.authToken,
    overrides: {
      hotroApiKey: body.hotroApiKey && !String(body.hotroApiKey).includes('...') ? String(body.hotroApiKey).trim() : null,
      hotroSchema: body.hotroSchema ? String(body.hotroSchema).trim() : null,
      directWebhookUrl: body.directWebhookUrl ? String(body.directWebhookUrl).trim() : null,
    },
  });

  const anySent = Object.values(results).some((r) => r && r.sent);
  if (!anySent) {
    const errMsg = Object.entries(results)
      .map(([k, r]) => `${k}: ${r?.error || 'Thất bại'}`)
      .join(' | ');
    return res.status(400).json({ error: errMsg || 'Gửi sự kiện thử thất bại.', results });
  }
  res.json({ ok: true, results });
});

app.get('/api/notifications/webhooks', auth.requireAuth, async (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được quản lý Webhooks.' });
  }
  try {
    const [hooksRes, delivRes] = await Promise.all([
      auth.callAuthApi('/webhooks', { method: 'GET', token: req.authToken }),
      auth.callAuthApi('/webhooks/deliveries?limit=15', { method: 'GET', token: req.authToken }),
    ]);
    if (!hooksRes.ok) {
      return res.status(hooksRes.status || 502).json({ error: hooksRes.data?.error || 'Không tải được danh sách Webhooks.' });
    }
    res.json({
      webhooks: hooksRes.data?.data || [],
      deliveries: delivRes.ok ? (delivRes.data?.data || []) : [],
    });
  } catch (err) {
    res.status(502).json({ error: `Lỗi kết nối hotrogiaiphapso.info: ${err.message}` });
  }
});

app.post('/api/notifications/webhooks', auth.requireAuth, async (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được tạo Webhook.' });
  }
  try {
    const { name, url, schemas } = req.body || {};
    const apiRes = await auth.callAuthApi('/webhooks', {
      method: 'POST',
      token: req.authToken,
      body: {
        name: String(name || '').trim(),
        type: 'http',
        url: String(url || '').trim(),
        schemas: Array.isArray(schemas) && schemas.length ? schemas : null,
      },
    });
    if (!apiRes.ok) {
      return res.status(apiRes.status || 400).json({ error: apiRes.data?.error || 'Tạo Webhook thất bại.' });
    }
    res.status(201).json(apiRes.data);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.patch('/api/notifications/webhooks/:id', auth.requireAuth, async (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được cập nhật Webhook.' });
  }
  if (!/^[a-f0-9]{24}$/.test(req.params.id)) {
    return res.status(400).json({ error: 'Webhook ID không hợp lệ.' });
  }
  try {
    const apiRes = await auth.callAuthApi(`/webhooks/${req.params.id}`, {
      method: 'PATCH',
      token: req.authToken,
      body: req.body || {},
    });
    if (!apiRes.ok) {
      return res.status(apiRes.status || 400).json({ error: apiRes.data?.error || 'Cập nhật Webhook thất bại.' });
    }
    res.json(apiRes.data);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.delete('/api/notifications/webhooks/:id', auth.requireAuth, async (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được xóa Webhook.' });
  }
  if (!/^[a-f0-9]{24}$/.test(req.params.id)) {
    return res.status(400).json({ error: 'Webhook ID không hợp lệ.' });
  }
  try {
    const apiRes = await auth.callAuthApi(`/webhooks/${req.params.id}`, {
      method: 'DELETE',
      token: req.authToken,
    });
    if (!apiRes.ok) {
      return res.status(apiRes.status || 400).json({ error: apiRes.data?.error || 'Xóa Webhook thất bại.' });
    }
    res.json(apiRes.data);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/notifications/webhooks/:id/test', auth.requireAuth, async (req, res) => {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ admin được test Webhook.' });
  }
  if (!/^[a-f0-9]{24}$/.test(req.params.id)) {
    return res.status(400).json({ error: 'Webhook ID không hợp lệ.' });
  }
  try {
    const apiRes = await auth.callAuthApi(`/webhooks/${req.params.id}/test`, {
      method: 'POST',
      token: req.authToken,
    });
    if (!apiRes.ok) {
      return res.status(apiRes.status || 502).json({ error: apiRes.data?.error || apiRes.data?.message || 'Test Webhook thất bại.' });
    }
    res.json(apiRes.data);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/sync/pull', auth.requireAuth, async (req, res) => {
  const result = await cloudSync.pullCloudMetadata(req.authToken, req.user);
  res.json(result);
});

// ============================================================
// Conversations & Full Transcript History (Agent-Aware)
// ============================================================

app.get('/api/conversations', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const q = String(req.query.q || '');
    const limit = Number(req.query.limit || 100);
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'list_conversations', { q, limit }, 25000);
      const activeRuns = agentHub.listActiveRemoteRuns(target.id);
      const activeCids = new Set(activeRuns.map((r) => r.conversationId).filter(Boolean));
      const conversations = (data?.conversations || []).map((c) => ({
        ...c,
        isRunning: Boolean(c.isRunning || activeCids.has(c.id)),
      }));
      return res.json({ conversations, activeRuns });
    }
    const conversations = agyService.listConversations({ q, limit });
    res.json({
      conversations,
      activeRuns: agyService.listActiveRuns(),
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.get('/api/conversations/:id', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'get_transcript', { conversationId: req.params.id }, 30000);
      const activeRun = agentHub.findRemoteRun(target.id, req.params.id);
      if (activeRun && !activeRun.finished) {
        data.isRunning = true;
        data.activeRun = {
          runId: activeRun.runId,
          conversationId: activeRun.conversationId,
          prompt: activeRun.prompt,
          model: activeRun.model,
          cwd: activeRun.cwd,
          startedAt: activeRun.startedAt,
          lastStatusText: activeRun.lastStatusText,
        };
      }
      return res.json(data);
    }
    const data = agyService.getConversationTranscript(req.params.id);
    res.json(data);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/conversations/:id/artifacts/:name', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(
        target.id,
        'get_artifact',
        { conversationId: req.params.id, name: req.params.name },
        15000
      );
      return res.json(data);
    }
    const content = agyService.getArtifactContent(req.params.id, req.params.name);
    if (content === null) {
      return res.status(404).json({ error: 'Artifact không tồn tại.' });
    }
    res.json({ name: req.params.name, content });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

async function handleConversationPatch(req, res) {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  const id = req.params.id;
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid conversation ID' });
  }
  const patch = {};
  if (req.body?.resetTitle === true) {
    patch.title = '';
  } else if (typeof req.body?.title === 'string') {
    patch.title = req.body.title.trim().slice(0, 200);
  }
  if (typeof req.body?.pinned === 'boolean') patch.pinned = req.body.pinned;
  if (typeof req.body?.cwd === 'string') patch.cwd = req.body.cwd.trim();
  if (typeof req.body?.model === 'string') patch.model = req.body.model.trim();

  if (target.type === 'remote') {
    try {
      const data = await agentHub.callRpc(target.id, 'update_conversation_meta', { conversationId: id, patch }, 15000);
      return res.json(data);
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message });
    }
  }

  const updated = cloudSync.upsertConversationMeta(id, patch);
  cloudSync.syncConversationToCloud(req.authToken, updated).catch(() => {});
  const refreshed = agyService.listConversations({ limit: 500 }).find((c) => c.id === id);
  res.json({
    conversation: updated,
    title: refreshed?.title || updated.title || `Session ${id.slice(0, 8)}`,
  });
}

app.patch('/api/conversations/:id', auth.requireAuth, handleConversationPatch);
app.post('/api/conversations/:id/rename', auth.requireAuth, handleConversationPatch);

app.delete('/api/conversations/:id', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'delete_conversation', { conversationId: req.params.id }, 25000);
      return res.json(data);
    }
    const result = await agyService.deleteConversation(req.params.id, req.authToken);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// ============================================================
// Real-Time AGY Streaming Chat (Background-capable SSE + Live Re-Attach)
// ============================================================

function pipeSubscriberToSse(res, subscribeFn) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  const sendSse = (eventName, payload) => {
    if (closed || res.writableEnded) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(`: ping ${Date.now()}\n\n`);
    }
  }, 15000);

  let sub = null;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    sub?.unsubscribe();
  };

  sub = subscribeFn((entry) => {
    sendSse(entry.event, entry.payload);
    if (entry.event === 'done') {
      cleanup();
      if (!res.writableEnded) res.end();
    }
  });

  if (!sub) {
    cleanup();
    sendSse('error', { error: 'Không tìm thấy phiên chạy nào đang hoạt động.' });
    return res.end();
  }

  res.on('close', cleanup);
}

app.post('/api/chat/stream', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;

  if (target.type === 'remote' && target.agent.agentType === 'extended') {
    return res.status(400).json({
      error: `"${target.agent.name}" là Extended Agent (không cài agy). Hãy chọn một máy cài agy làm AI Engine (Agent A) và gắn "${target.agent.name}" ở mục Workspace mở rộng (Agent B).`,
    });
  }

  const {
    prompt,
    conversationId,
    title,
    model,
    mode,
    effort,
    cwd,
    disableSlashCommands,
    extendedAgentId,
    extendedCwd,
    disableExtended,
  } = req.body || {};
  const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 200) : '';

  if (!prompt || !String(prompt).trim()) {
    return res.status(400).json({ error: 'Prompt không được để trống.' });
  }

  let effectivePrompt = String(prompt);
  let bridge = null;
  let extAgent = null;

  if (!disableExtended) {
    if (extendedAgentId && String(extendedAgentId).trim()) {
      const extId = String(extendedAgentId).trim();
      extAgent = agentHub.getAgentForUser(extId, req.user);
      if (!extAgent) {
        return res.status(503).json({
          error: 'Extended Agent đã liên kết hiện đang offline hoặc không thuộc tài khoản của bạn.',
        });
      }
    } else {
      // Auto-attach 1-to-1 Extended Agent B bound to this Primary Agent A!
      extAgent = agentHub.getExtendedAgentForParent(target.id, req.user);
    }
  }

  if (extAgent) {
    const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
    const host = req.headers.host || 'myai.hotrogiaiphapso.info';
    let cleanExtCwd = String(extAgent.defaultCwd || '').trim();
    if (extendedCwd && String(extendedCwd).trim() && cleanExtCwd) {
      try {
        cleanExtCwd = workspaceJail.resolveInsideWorkspace(cleanExtCwd, extendedCwd, { allowRoot: true });
      } catch {
        // Clamp out-of-workspace hint safely back to authoritative workspace root
      }
    }
    bridgeService.setActiveExtendedContext(target.id, {
      extendedAgentId: extAgent.agentId,
      extendedCwd: cleanExtCwd,
    });
    mcpExtendedServer.syncMcpForParentAgent(target.id, true, { immediate: true });
    bridge = bridgeService.createBridgeSession({
      user: req.user,
      primaryAgentId: target.id,
      extendedAgent: extAgent,
      extendedCwd: cleanExtCwd,
      portalBaseUrl: `${proto}://${host}`,
    });
    effectivePrompt = `${effectivePrompt}\n${bridge.promptContext}`;
  } else {
    bridgeService.setActiveExtendedContext(target.id, disableExtended ? { disabled: true } : null);
    mcpExtendedServer.syncMcpForParentAgent(target.id, false, { immediate: Boolean(disableExtended) });
  }

  // Guard: never pass an Extended Agent's workspace path (e.g. Android /storage/emulated/0/...) as Primary Agent A's CWD
  const isPathInsideExt = (candidate) => {
    const s = String(candidate || '').trim();
    if (!s) return false;
    if (/^\/storage\/emulated\//i.test(s) || /^\/sdcard(\/|$)/i.test(s)) return true;
    if (!extAgent?.defaultCwd) return false;
    const r = String(extAgent.defaultCwd).replace(/[/\\]+$/, '');
    return Boolean(r && (s === r || s.startsWith(r + '/') || s.startsWith(r + '\\')));
  };

  if (target.type === 'remote') {
    const safePrimaryCwd = isPathInsideExt(cwd) ? (target.agent.defaultCwd || '') : (cwd || target.agent.defaultCwd || '');
    let run;
    try {
      run = await agentHub.startRemoteChatRun(target.id, {
        prompt: effectivePrompt,
        conversationId: conversationId || '',
        title: cleanTitle,
        model: model || '',
        mode: mode || config.defaultMode,
        effort: effort || '',
        cwd: safePrimaryCwd,
        disableSlashCommands: Boolean(disableSlashCommands),
      });
      if (bridge) bridgeService.bindRunIdToBridge(bridge.tokenHash, run.runId);
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message });
    }
    return pipeSubscriberToSse(res, (listener) => agentHub.subscribeToRemoteRun(target.id, run.runId, listener));
  }

  let safeLocalCwd = String(cwd || config.defaultCwd).trim() || config.defaultCwd;
  if (isPathInsideExt(safeLocalCwd)) {
    safeLocalCwd = config.defaultCwd;
  } else {
    const resolvedCheck = path.resolve(safeLocalCwd);
    if (extAgent && (!fs.existsSync(resolvedCheck) || !fs.statSync(resolvedCheck).isDirectory())) {
      safeLocalCwd = config.defaultCwd;
    }
  }

  let run;
  try {
    run = agyService.startChatRun({
      prompt: effectivePrompt,
      conversationId: conversationId || '',
      title: cleanTitle,
      model: model || config.defaultModel,
      mode: mode || config.defaultMode,
      effort: effort || config.defaultEffort,
      cwd: safeLocalCwd,
      disableSlashCommands: Boolean(disableSlashCommands),
      authToken: req.authToken,
    });
    if (bridge) bridgeService.bindRunIdToBridge(bridge.tokenHash, run.runId);
  } catch (err) {
    return res.status(err.statusCode || 400).json({ error: err.message });
  }

  return pipeSubscriberToSse(res, (listener) => agyService.subscribeToRun(run.runId, listener));
});

app.post('/api/chat/attach', auth.requireAuth, (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;

  const { runId, conversationId } = req.body || {};
  const lookup = runId || conversationId;
  if (!lookup) {
    return res.status(400).json({ error: 'Cần runId hoặc conversationId để kết nối lại.' });
  }

  if (target.type === 'remote') {
    const existing = agentHub.findRemoteRun(target.id, String(lookup));
    if (!existing) {
      return res.status(404).json({ error: 'Không có tác vụ đang chạy trên PC Agent này.' });
    }
    return pipeSubscriberToSse(res, (listener) => agentHub.subscribeToRemoteRun(target.id, existing.runId, listener));
  }

  const existing = agyService.findRun(String(lookup));
  if (!existing) {
    return res.status(404).json({ error: 'Không có tác vụ đang chạy cho cuộc trò chuyện này.' });
  }
  return pipeSubscriberToSse(res, (listener) => agyService.subscribeToRun(existing.runId, listener));
});

app.post('/api/chat/stop', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;

  const { runId, conversationId, stopAll } = req.body || {};
  if (target.type === 'remote') {
    if (stopAll && !runId && !conversationId) {
      const active = agentHub.listActiveRemoteRuns(target.id);
      for (const r of active) {
        await agentHub.stopRemoteRun(target.id, { runId: r.runId, conversationId: r.conversationId });
      }
      return res.json({ stopped: active.length > 0, count: active.length });
    }
    const stopped = await agentHub.stopRemoteRun(target.id, { runId, conversationId });
    return res.json({ stopped });
  }

  let stopped = false;
  if (runId) stopped = agyService.stopRunById(String(runId));
  if (!stopped && conversationId) stopped = agyService.stopConversationRun(String(conversationId));
  if (!stopped && stopAll) {
    for (const r of agyService.listActiveRuns()) {
      if (agyService.stopRunById(r.runId)) stopped = true;
    }
  }
  res.json({ stopped });
});

app.post('/api/chat/upload', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { filename, dataBase64, cwd } = req.body || {};
    if (target.type === 'remote') {
      const result = await callTargetRpc(
        target,
        'upload_file',
        { targetDir: cwd || target.agent.defaultCwd || '', filename, dataBase64, isChatAttachment: true },
        30000
      );
      return res.status(201).json(result);
    }
    const result = systemService.saveUploadedFile({
      targetDir: cwd || config.defaultCwd,
      filename,
      dataBase64,
      isChatAttachment: true,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/chat/active', auth.requireAuth, (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  if (target.type === 'remote') {
    return res.json({ activeRuns: agentHub.listActiveRemoteRuns(target.id) });
  }
  res.json({ activeRuns: agyService.listActiveRuns() });
});

// ============================================================
// Prompt Queue & Scheduled AGY Cron Jobs
// ============================================================

app.get('/api/chat/queue', auth.requireAuth, (req, res) => {
  const agentId = String(req.query.agentId || getRequestedAgentId(req) || '');
  const conversationId = String(req.query.conversationId || '');
  res.json({
    items: queueAndCron.listQueuedPrompts(req.user, { agentId, conversationId }),
  });
});

app.post('/api/chat/queue', auth.requireAuth, (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const item = queueAndCron.enqueuePrompt({
      user: req.user,
      authToken: req.authToken,
      agentId: target.id,
      conversationId: req.body?.conversationId || '',
      runId: req.body?.runId || '',
      prompt: req.body?.prompt || '',
      model: req.body?.model || '',
      mode: req.body?.mode || '',
      effort: req.body?.effort || '',
      cwd: req.body?.cwd || '',
    });
    res.status(201).json({ item });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.delete('/api/chat/queue/:id', auth.requireAuth, (req, res) => {
  try {
    const removed = queueAndCron.removeQueuedPrompt(req.params.id, req.user);
    res.json({ removed });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/chat/queue/clear', auth.requireAuth, (req, res) => {
  const agentId = String(req.body?.agentId || getRequestedAgentId(req) || '');
  const conversationId = String(req.body?.conversationId || '');
  const removed = queueAndCron.clearQueuedPromptsForConversation(req.user, { agentId, conversationId });
  res.json({ removed });
});

app.get('/api/schedules', auth.requireAuth, (req, res) => {
  res.json({ schedules: queueAndCron.listSchedulesForUser(req.user) });
});

app.post('/api/schedules', auth.requireAuth, (req, res) => {
  try {
    const schedule = queueAndCron.createSchedule(req.user, req.body || {});
    res.status(201).json({ schedule });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.patch('/api/schedules/:id', auth.requireAuth, (req, res) => {
  try {
    const schedule = queueAndCron.updateSchedule(req.params.id, req.user, req.body || {});
    res.json({ schedule });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.delete('/api/schedules/:id', auth.requireAuth, (req, res) => {
  try {
    const deleted = queueAndCron.deleteSchedule(req.params.id, req.user);
    res.json({ deleted });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/schedules/:id/run', auth.requireAuth, async (req, res) => {
  try {
    const result = await queueAndCron.runScheduleNow(req.params.id, req.user);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

// ============================================================
// Direct Machine Interaction: System Stats, Quick Shell, Files (Agent-Aware)
// ============================================================

app.get('/api/system/info', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    if (target.type === 'remote') {
      const info = await callTargetRpc(target, 'get_system_info', {}, 20000);
      return res.json(info);
    }
    const info = await systemService.getSystemInfo();
    res.json(info);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.post('/api/system/exec', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { command, cwd, stdin, timeoutSec, shell, env } = req.body || {};
    if (target.type === 'remote') {
      const execParams = { command, cwd };
      if (typeof stdin === 'string') execParams.stdin = stdin;
      if (timeoutSec !== undefined) execParams.timeoutSec = Number(timeoutSec);
      if (shell) execParams.shell = String(shell);
      if (env && typeof env === 'object') execParams.env = env;
      const rpcTimeout = Math.min(135000, Math.max(70000, (Number(timeoutSec || 45) + 15) * 1000));
      const result = await callTargetRpc(target, 'exec_shell', execParams, rpcTimeout);
      agentHub.recordEvent({
        level: 'info',
        agentId: target.id,
        agentName: target.agent.name,
        ownerUserId: target.agent.ownerUserId,
        ownerUsername: target.agent.ownerUsername,
        action: 'shell_exec',
        message: `$ ${String(command || '').slice(0, 80)} (exit ${result?.exitCode ?? '?'})`,
      });
      return res.json(result);
    }
    const result = await systemService.runShellCommand(command, cwd);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/system/files', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const dir = String(req.query.path || '');
    if (target.type === 'remote') {
      const data = await callTargetRpc(target, 'list_files', { path: dir }, 15000);
      return res.json(data);
    }
    res.json(systemService.listDirectory(dir || config.defaultCwd));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/system/file-preview', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const filePath = String(req.query.path || '');
    if (target.type === 'remote') {
      const data = await callTargetRpc(target, 'read_file_preview', { path: filePath }, 15000);
      return res.json(data);
    }
    res.json(systemService.readFilePreview(filePath));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/file-save', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { path: filePath, content } = req.body || {};
    if (target.type === 'remote') {
      const data = await callTargetRpc(target, 'write_file_content', { path: filePath, content }, 20000);
      return res.json(data);
    }
    res.json(systemService.writeFileContent(filePath, content));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/file-upload', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { dir, filename, dataBase64 } = req.body || {};
    if (target.type === 'remote') {
      const data = await callTargetRpc(
        target,
        'upload_file',
        { targetDir: dir || target.agent.defaultCwd || '', filename, dataBase64, isChatAttachment: false },
        30000
      );
      return res.status(201).json(data);
    }
    res.status(201).json(
      systemService.saveUploadedFile({
        targetDir: dir || config.defaultCwd,
        filename,
        dataBase64,
        isChatAttachment: false,
      })
    );
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/file-upload-chunk', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { uploadId, dir, filename, chunkIndex, totalChunks, dataBase64, isChatAttachment } = req.body || {};
    if (target.type === 'remote') {
      const data = await callTargetRpc(
        target,
        'upload_file_chunk',
        {
          uploadId,
          targetDir: dir || target.agent.defaultCwd || '',
          filename,
          chunkIndex,
          totalChunks,
          dataBase64,
          isChatAttachment: Boolean(isChatAttachment),
        },
        45000
      );
      return res.status(data.done ? 201 : 200).json(data);
    }
    const data = systemExtService.saveUploadedFileChunk({
      uploadId,
      targetDir: dir || config.defaultCwd,
      filename,
      chunkIndex,
      totalChunks,
      dataBase64,
      isChatAttachment: Boolean(isChatAttachment),
    });
    res.status(data.done ? 201 : 200).json(data);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/system/file-download', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const filePath = String(req.query.path || '');
    if (target.type === 'remote') {
      // Stream in 1MB chunks via read_file_chunk RPC (with fallback to download_file for v1.2.x agents)
      try {
        let offset = 0;
        const chunkLen = 1024 * 1024;
        let headersSent = false;
        while (true) {
          const part = await callTargetRpc(target, 'read_file_chunk', { path: filePath, offset, length: chunkLen }, 30000);
          const buf = Buffer.from(String(part.dataBase64 || ''), 'base64');
          if (!headersSent) {
            headersSent = true;
            res.setHeader('Content-Type', 'application/octet-stream');
            if (typeof part.totalSize === 'number') res.setHeader('Content-Length', String(part.totalSize));
            res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(part.filename || 'file')}"`);
          }
          if (buf.length > 0) res.write(buf);
          offset += buf.length;
          if (part.eof || buf.length === 0) break;
        }
        return res.end();
      } catch (chunkErr) {
        if (!String(chunkErr.message || '').includes('Unsupported RPC method')) {
          throw chunkErr;
        }
        const data = await callTargetRpc(target, 'download_file', { path: filePath }, 30000);
        const buf = Buffer.from(String(data.dataBase64 || ''), 'base64');
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(data.filename || 'file')}"`);
        return res.send(buf);
      }
    }

    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return res.status(404).json({ error: 'File không tồn tại.' });
    }
    const stat = fs.statSync(resolved);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(path.basename(resolved))}"`);
    const stream = fs.createReadStream(resolved);
    stream.on('error', (err) => {
      if (!res.headersSent) res.status(500).json({ error: err.message });
      else res.destroy();
    });
    return stream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(err.statusCode || 400).json({ error: err.message });
    } else {
      res.end();
    }
  }
});

app.get('/api/system/folder-zip', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  if (target.type === 'remote' && target.agent?.agentType === 'extended') {
    return res.status(403).json({ error: 'Tính năng nén ZIP không được phép trên Extended Agent.' });
  }
  const dirPath = String(req.query.path || '');
  try {
    if (target.type === 'remote') {
      const zipInfo = await agentHub.callRpc(target.id, 'create_folder_zip', { path: dirPath }, 60000);
      try {
        res.setHeader('Content-Type', 'application/zip');
        if (typeof zipInfo.size === 'number') res.setHeader('Content-Length', String(zipInfo.size));
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(zipInfo.filename || 'folder.zip')}"`);
        let offset = 0;
        const chunkLen = 1024 * 1024;
        while (true) {
          const part = await agentHub.callRpc(
            target.id,
            'read_file_chunk',
            { path: zipInfo.zipPath, offset, length: chunkLen },
            30000
          );
          const buf = Buffer.from(String(part.dataBase64 || ''), 'base64');
          if (buf.length > 0) res.write(buf);
          offset += buf.length;
          if (part.eof || buf.length === 0) break;
        }
        return res.end();
      } finally {
        agentHub.callRpc(target.id, 'cleanup_temp_file', { path: zipInfo.zipPath }, 10000).catch(() => {});
      }
    }

    const built = systemExtService.buildZipBufferFromDir(dirPath || config.defaultCwd);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(built.buffer.length));
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(built.filename)}"`);
    return res.send(built.buffer);
  } catch (err) {
    if (!res.headersSent) res.status(err.statusCode || 400).json({ error: err.message });
    else res.end();
  }
});

// ============================================================
// Git Status, Unified Diff, Commit/Push & Safe Discard
// ============================================================

app.get('/api/system/git/status', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const cwd = String(req.query.cwd || '');
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'git_status', { cwd }, 15000);
      return res.json(data);
    }
    res.json(await systemExtService.gitStatus(cwd || config.defaultCwd));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/system/git/diff', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const cwd = String(req.query.cwd || '');
    const filePath = String(req.query.path || '');
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'git_diff', { cwd, path: filePath }, 20000);
      return res.json(data);
    }
    res.json(await systemExtService.gitDiff(cwd || config.defaultCwd, filePath));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/git/commit', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { cwd, message, files, push } = req.body || {};
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(
        target.id,
        'git_commit',
        { cwd, message, files, push: Boolean(push) },
        50000
      );
      return res.json(data);
    }
    res.json(await systemExtService.gitCommit(cwd || config.defaultCwd, { message, files, push: Boolean(push) }));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/git/discard', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { cwd, path: filePath } = req.body || {};
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'git_discard', { cwd, path: filePath }, 15000);
      return res.json(data);
    }
    res.json(await systemExtService.gitDiscard(cwd || config.defaultCwd, filePath));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

// ============================================================
// Interactive Live PTY Terminal (SSE Output + Fast HTTP Input)
// ============================================================

app.post('/api/terminal/open', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { cwd, cols, rows } = req.body || {};
    const sessionId = crypto.randomUUID();
    if (target.type === 'remote') {
      const data = await agentHub.openRemotePtySession(target.id, {
        sessionId,
        cwd: cwd || target.agent.defaultCwd || '',
        cols: Number(cols || 100),
        rows: Number(rows || 28),
      });
      return res.status(201).json(data);
    }
    const data = systemExtService.openLocalPtySession({
      sessionId,
      cwd: cwd || config.defaultCwd,
      cols: Number(cols || 100),
      rows: Number(rows || 28),
    });
    res.status(201).json(data);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/terminal/stream', auth.requireAuth, (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  const sessionId = String(req.query.sessionId || '').trim();
  if (!sessionId) return res.status(400).json({ error: 'Thiếu sessionId.' });

  pipeSubscriberToSse(res, (listener) => {
    if (target.type === 'remote') {
      return agentHub.subscribeRemotePty(target.id, sessionId, (entry) => {
        listener(entry);
        if (entry.event === 'exit') listener({ event: 'done', payload: entry.payload });
      });
    }
    return systemExtService.subscribeLocalPty(sessionId, (entry) => {
      listener(entry);
      if (entry.event === 'exit') listener({ event: 'done', payload: entry.payload });
    });
  });
});

app.post('/api/terminal/input', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { sessionId, dataBase64 } = req.body || {};
    if (target.type === 'remote') {
      return res.json(await agentHub.writeRemotePty(target.id, String(sessionId || ''), String(dataBase64 || '')));
    }
    res.json(systemExtService.writeLocalPty(String(sessionId || ''), String(dataBase64 || '')));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/terminal/resize', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { sessionId, cols, rows } = req.body || {};
    if (target.type === 'remote') {
      return res.json(await agentHub.resizeRemotePty(target.id, String(sessionId || ''), Number(cols || 100), Number(rows || 28)));
    }
    res.json(systemExtService.resizeLocalPty(String(sessionId || ''), Number(cols || 100), Number(rows || 28)));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/terminal/close', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { sessionId } = req.body || {};
    if (target.type === 'remote') {
      return res.json(await agentHub.closeRemotePtySession(target.id, String(sessionId || '')));
    }
    res.json(systemExtService.closeLocalPtySession(String(sessionId || '')));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/terminal/history', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const limit = Math.min(Math.max(Number(req.query.limit || 200), 10), 500);
    if (target.type === 'remote') {
      try {
        const data = await agentHub.callRpc(target.id, 'get_shell_history', { limit }, 10000);
        return res.json(data);
      } catch {
        // Older PC agent without get_shell_history RPC -> graceful empty list
        return res.json({ commands: [], sources: [] });
      }
    }
    res.json(systemExtService.getLocalShellHistory(limit));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

// ============================================================
// Localhost HTTP Port Preview Tunnel (/preview/:agentId/:port/*)
// ============================================================

function parseCookies(cookieHeader) {
  const out = {};
  for (const part of String(cookieHeader || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

app.post('/api/preview/session', auth.requireAuth, (req, res) => {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader(
    'Set-Cookie',
    `myai_preview_jwt=${encodeURIComponent(req.authToken)}; Path=/preview; HttpOnly; SameSite=Lax; Max-Age=14400${isSecure ? '; Secure' : ''}`
  );
  res.json({ ok: true });
});

app.all(['/preview/:agentId/:port', '/preview/:agentId/:port/*'], async (req, res) => {
  const agentId = String(req.params.agentId || '').trim();
  const port = Number(req.params.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return res.status(400).send('Cổng (port) không hợp lệ (1-65535).');
  }

  // Bootstrap preview cookie if opened with ?__myai_token=<jwt> and redirect cleanly
  if (typeof req.query?.__myai_token === 'string' && req.query.__myai_token.length > 16) {
    const tok = req.query.__myai_token.trim();
    const chk = await auth.verifyToken(tok);
    if (!chk.valid) {
      return res.status(401).send('Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
    }
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader(
      'Set-Cookie',
      `myai_preview_jwt=${encodeURIComponent(tok)}; Path=/preview; HttpOnly; SameSite=Lax; Max-Age=14400${isSecure ? '; Secure' : ''}`
    );
    const cleanUrl = new URL(req.originalUrl, 'http://localhost');
    cleanUrl.searchParams.delete('__myai_token');
    return res.redirect(302, cleanUrl.pathname + cleanUrl.search);
  }

  const cookies = parseCookies(req.headers.cookie);
  const token = auth.extractBearerToken(req) || cookies.myai_preview_jwt || '';
  const check = await auth.verifyToken(token);
  if (!check.valid) {
    return res.status(401).send('Chưa xác thực phiên Preview. Hãy mở cổng từ giao diện MyAI Web Portal.');
  }

  const user = check.user;
  if (agentId === 'local') {
    if (!auth.isAdminUser(user)) {
      return res.status(403).send('Chỉ admin được xem cổng localhost trên Local Server.');
    }
  } else {
    const remote = agentHub.getAgentForUser(agentId, user);
    if (!remote) {
      return res.status(503).send('PC Agent hiện đang offline hoặc bạn không có quyền truy cập.');
    }
  }

  const prefix = `/preview/${encodeURIComponent(agentId)}/${port}`;
  const rawOriginal = req.originalUrl || req.url || prefix;
  let targetPath = rawOriginal.startsWith(prefix) ? rawOriginal.slice(prefix.length) : req.url.replace(/^\/preview\/[^/]+\/\d+/, '');
  if (!targetPath) {
    // Ensure trailing slash on root so relative CSS/JS assets resolve inside /preview/:agentId/:port/
    return res.redirect(302, `${prefix}/`);
  }
  if (!targetPath.startsWith('/')) targetPath = '/' + targetPath;

  const bodyBuf = Buffer.isBuffer(req.body) && req.body.length > 0 ? req.body : null;

  try {
    let upstream;
    if (agentId === 'local') {
      upstream = await systemExtService.proxyLocalHttp({
        port,
        method: req.method,
        path: targetPath,
        headers: req.headers,
        bodyBuffer: bodyBuf,
      });
    } else {
      const rpcRes = await agentHub.callRpc(
        agentId,
        'proxy_http',
        {
          port,
          method: req.method,
          path: targetPath,
          headers: req.headers,
          bodyBase64: bodyBuf ? bodyBuf.toString('base64') : '',
        },
        30000
      );
      upstream = {
        status: Number(rpcRes.status || 200),
        headers: rpcRes.headers || {},
        bodyBuffer: Buffer.from(String(rpcRes.bodyBase64 || ''), 'base64'),
      };
    }

    // Relax Portal's strict CSP for previewed user applications while preventing framing outside self
    res.removeHeader('Content-Security-Policy');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');

    for (const [hk, hv] of Object.entries(upstream.headers || {})) {
      const lk = hk.toLowerCase();
      if (lk === 'content-length' || lk === 'content-security-policy' || lk === 'x-frame-options') continue;
      if (lk === 'location' && typeof hv === 'string' && hv.startsWith('/')) {
        res.setHeader(hk, `${prefix}${hv}`);
      } else {
        res.setHeader(hk, hv);
      }
    }

    let outBody = upstream.bodyBuffer;
    const ctype = String(upstream.headers?.['content-type'] || upstream.headers?.['Content-Type'] || '').toLowerCase();
    if (ctype.includes('text/html') && outBody.length < 4 * 1024 * 1024) {
      // Rewrite root-absolute asset attributes (href="/...", src="/...", action="/...") so SPAs work under /preview/:agentId/:port
      let html = outBody.toString('utf8');
      html = html.replace(/\b(href|src|action)=(["'])\/(?!\/|preview\/)/gi, `$1=$2${prefix}/`);
      outBody = Buffer.from(html, 'utf8');
    }

    res.status(upstream.status || 200).send(outBody);
  } catch (err) {
    res.status(502).send(`Lỗi kết nối tới 127.0.0.1:${port} (${agentId}): ${err.message}`);
  }
});

app.post('/api/system/file-mkdir', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { dir, name } = req.body || {};
    if (target.type === 'remote') {
      const data = await callTargetRpc(target, 'mkdir_path', { dir, name }, 15000);
      return res.status(201).json(data);
    }
    res.status(201).json(systemService.createDirectory(dir || config.defaultCwd, name));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/file-create', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { dir, name, content } = req.body || {};
    if (target.type === 'remote') {
      const data = await callTargetRpc(target, 'create_file', { dir, name, content: content || '' }, 15000);
      return res.status(201).json(data);
    }
    res.status(201).json(systemService.createNewFile(dir || config.defaultCwd, name, content || ''));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/file-rename', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { oldPath, newPath } = req.body || {};
    if (target.type === 'remote') {
      const data = await callTargetRpc(target, 'rename_path', { oldPath, newPath }, 15000);
      return res.json(data);
    }
    res.json(systemService.renamePath(oldPath, newPath));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/file-delete', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { path: targetPath } = req.body || {};
    if (target.type === 'remote') {
      const data = await callTargetRpc(target, 'delete_path', { path: targetPath }, 15000);
      return res.json(data);
    }
    res.json(systemService.deletePath(targetPath));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.get('/api/system/file-search', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const dir = String(req.query.dir || '');
    const q = String(req.query.q || '');
    if (target.type === 'remote') {
      const data = await callTargetRpc(target, 'search_files', { dir, q }, 25000);
      return res.json(data);
    }
    res.json(systemService.searchFiles(dir || config.defaultCwd, q));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

// ============================================================
// P2PSync Visualizer, Folder Manager & Peer Sync (/p2psync, Admin-Only)
// ============================================================

function requireP2PSyncAdmin(req, res, next) {
  if (!auth.isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Chỉ tài khoản admin được phép sử dụng P2PSync trên máy chủ.' });
  }
  return next();
}

app.get('/api/p2psync/overview', auth.requireAuth, requireP2PSyncAdmin, async (_req, res) => {
  try {
    res.json(await p2psyncService.getOverview());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/p2psync/daemon', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    const action = String(req.body?.action || '').toLowerCase();
    if (action === 'start') return res.json(p2psyncService.startDaemon());
    if (action === 'stop') return res.json(await p2psyncService.stopDaemon());
    if (action === 'restart') return res.json(await p2psyncService.restartDaemon());
    return res.status(400).json({ error: 'action phải là start, stop hoặc restart.' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/sync', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    const folderId = String(req.body?.folderId || '').trim();
    res.json(await p2psyncService.triggerSync(folderId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/p2psync/config', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    res.json(await p2psyncService.updateConfig(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/config/test', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    res.json(await p2psyncService.testWanServer(String(req.body?.wanServer || '')));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/folders/add', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    const { name, localPath } = req.body || {};
    res.status(201).json(await p2psyncService.addFolder({ name, localPath }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/folders/join', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    const { folderId, name, localPath } = req.body || {};
    res.status(201).json(await p2psyncService.joinFolder({ folderId, name, localPath }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/p2psync/folders/:folderId', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    const deleteDiskFiles = req.query.deleteFiles === '1' || req.query.deleteFiles === 'true' || req.body?.deleteDiskFiles === true;
    res.json(await p2psyncService.deleteFolder(req.params.folderId, { deleteDiskFiles }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/p2psync/folders/:folderId/files', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const subpath = String(req.query.subpath || '');
    res.json(p2psyncService.listFolderEntries(req.params.folderId, subpath));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/p2psync/folders/:folderId/preview', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const subpath = String(req.query.subpath || '');
    res.json(p2psyncService.previewFolderFile(req.params.folderId, subpath));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/p2psync/folders/:folderId/download', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const subpath = String(req.query.subpath || '');
    const file = p2psyncService.getDownloadTarget(req.params.folderId, subpath);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    fs.createReadStream(file.fullPath).pipe(res);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/p2psync/folders/:folderId/zip', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const subpath = String(req.query.subpath || '');
    const zip = p2psyncService.buildFolderZip(req.params.folderId, subpath);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(zip.filename)}"`);
    res.send(zip.buffer);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/folders/:folderId/upload', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const { subpath, filename, dataBase64 } = req.body || {};
    res.status(201).json(p2psyncService.uploadFileDirect(req.params.folderId, { subpath, filename, dataBase64 }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/folders/:folderId/upload-chunk', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const { uploadId, subpath, filename, chunkIndex, totalChunks, dataBase64 } = req.body || {};
    res.status(201).json(
      p2psyncService.uploadFileChunk(req.params.folderId, { uploadId, subpath, filename, chunkIndex, totalChunks, dataBase64 })
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/folders/:folderId/mkdir', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const { subpath, name } = req.body || {};
    res.status(201).json(p2psyncService.createSubfolder(req.params.folderId, { subpath, name }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/folders/:folderId/rename', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const { subpath, newName } = req.body || {};
    res.json(p2psyncService.renameEntry(req.params.folderId, { subpath, newName }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/folders/:folderId/delete', auth.requireAuth, requireP2PSyncAdmin, (req, res) => {
  try {
    const { subpath } = req.body || {};
    res.json(p2psyncService.deleteEntry(req.params.folderId, { subpath }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/folders/:folderId/scan', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    res.json(await p2psyncService.triggerScan(req.params.folderId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/peers/:deviceId/trust', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    res.json(await p2psyncService.setPeerTrust(req.params.deviceId, Boolean(req.body?.trusted)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/p2psync/conflicts/:conflictId/resolve', auth.requireAuth, requireP2PSyncAdmin, async (req, res) => {
  try {
    res.json(await p2psyncService.resolveConflict(req.params.conflictId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================
// Static Frontend (Dedicated File Manager + Chat SPA)
// ============================================================

const publicDir = path.join(__dirname, 'public');
app.use(
  express.static(publicDir, {
    etag: true,
    maxAge: 0,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
    },
  })
);

app.get(['/files', '/files/*'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'files.html'));
});

app.get(['/server', '/server/*'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'server.html'));
});

app.get(['/agents', '/agents/*', '/notifications', '/notifications/*'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'agents.html'));
});

app.get(['/prompts', '/prompts/*'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'prompts.html'));
});

app.get(['/terminal', '/terminal/*'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'terminal.html'));
});

app.get(['/p2psync', '/p2psync/*'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'p2psync.html'));
});

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Auto-reload under PM2 when server.js or src/*.js changes on disk (e.g. after git pull)
function setupBackendAutoReload() {
  let pendingReload = false;
  let debounceTimer = null;

  const scheduleGracefulExit = () => {
    if (pendingReload) return;
    pendingReload = true;
    const checkIdle = setInterval(() => {
      if (agyService.listActiveRuns().length === 0) {
        clearInterval(checkIdle);
        console.log('[myai] Backend JS files updated on disk — exiting cleanly for PM2 autorestart...');
        setTimeout(() => process.exit(0), 150);
      }
    }, 1500);
    checkIdle.unref?.();
  };

  const onFileChange = (_eventType, filename) => {
    if (filename && !String(filename).endsWith('.js')) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(scheduleGracefulExit, 2500);
    debounceTimer.unref?.();
  };

  try {
    fs.watch(path.join(__dirname, 'server.js'), onFileChange).unref?.();
    fs.watch(path.join(__dirname, 'src'), onFileChange).unref?.();
  } catch {
    // ignore if fs.watch unsupported
  }
}

// Create HTTP server, attach WebSocket Agent Hub at /agent/ws & start Queue/Cron Engine
const server = http.createServer(app);
agentHub.attachWebSocketServer(server);
agentHub.onExtendedBindingChanged(({ parentAgentId, enabled }) => {
  mcpExtendedServer.syncMcpForParentAgent(parentAgentId, enabled);
});
agyService.onLocalRunFinished(({ runId }) => bridgeService.revokeBridgeByRunId(runId));
agentHub.onRemoteRunFinished(({ runId }) => bridgeService.revokeBridgeByRunId(runId));
queueAndCron.initQueueAndCronEngine();
p2psyncService.initP2PSyncEngine();
setupBackendAutoReload();

server.listen(config.port, config.host, () => {
  console.log(`[myai] Listening on http://${config.host}:${config.port} (WS Hub: /agent/ws)`);
  console.log(`[myai] Auth API: ${config.authApiBase} (local: ADMIN-ONLY, allowRemoteUsers: ${config.allowRemoteUsers})`);
  console.log(`[myai] AGY binary: ${config.agyBin}`);
});
