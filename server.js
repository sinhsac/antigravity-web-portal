'use strict';

const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const config = require('./src/config');
const auth = require('./src/auth');
const cloudSync = require('./src/cloudSync');
const agyService = require('./src/agyService');
const systemService = require('./src/systemService');
const agentKeyStore = require('./src/agentKeyStore');
const agentHub = require('./src/agentHub');
const notifyService = require('./src/notifyService');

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

app.use(express.json({ limit: '22mb' }));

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
  // Default to 'local' for admin; non-admin defaults to their first online remote agent
  if (auth.isAdminUser(req.user)) return 'local';
  const remoteList = agentHub.listAgentsForUser(req.user);
  const firstOnline = remoteList.find((a) => a.online);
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

// ============================================================
// Public Health & Auth Proxy (hotrogiaiphapso.info JWT API)
// ============================================================

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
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
        error: 'Truy cập bị từ chối: Hệ thống nội bộ này hiện chỉ cho phép tài khoản quyền admin.',
      });
    }

    const check = await auth.verifyToken(token, { bypassCache: true });
    if (!check.valid) {
      auth.callAuthApi('/logout', { method: 'POST', token }).catch(() => {});
      return res.status(check.status || 403).json({ error: check.error });
    }

    cloudSync.pullCloudMetadata(token).catch(() => {});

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
      cwd: config.defaultCwd,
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
  const { key, plainKey } = agentKeyStore.createKey({
    name: name || 'PC Agent',
    user: req.user,
    authToken: req.authToken,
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

// Direct pairing endpoint for PC Agent Clients using hotrogiaiphapso.info credentials
app.post('/api/agent-keys/pair', loginLimiter, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const name = String(req.body?.name || '').trim() || 'PC Agent';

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

    // Always revoke temporary login JWT immediately after pairing so PC only keeps its scoped Agent Key
    auth.invalidateTokenCache(tempToken);
    auth.callAuthApi('/logout', { method: 'POST', token: tempToken }).catch(() => {});

    if (!check.valid) {
      return res.status(check.status || 403).json({ error: check.error });
    }

    const { key, plainKey } = agentKeyStore.createKey({
      name,
      user: check.user,
    });

    agentHub.recordEvent({
      level: 'info',
      ownerUserId: String(check.user.id || check.user.username),
      ownerUsername: check.user.username,
      action: 'agent_paired',
      message: `PC Agent "${key.name}" ghép nối trực tiếp qua hotrogiaiphapso.info (${check.user.username})`,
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

app.get('/api/preferences', auth.requireAuth, (_req, res) => {
  const meta = cloudSync.loadLocalMeta();
  res.json({
    preferences: meta.preferences,
    quickPrompts: meta.quickPrompts,
  });
});

app.put('/api/preferences', auth.requireAuth, (req, res) => {
  const meta = cloudSync.loadLocalMeta();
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
  cloudSync.saveLocalMeta(meta);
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
  const result = await cloudSync.pullCloudMetadata(req.authToken);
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

app.patch('/api/conversations/:id', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  const id = req.params.id;
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid conversation ID' });
  }
  const patch = {};
  if (typeof req.body?.title === 'string') patch.title = req.body.title.trim().slice(0, 200);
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
  res.json({ conversation: updated });
});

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

  const {
    prompt,
    conversationId,
    model,
    mode,
    effort,
    cwd,
    disableSlashCommands,
  } = req.body || {};

  if (!prompt || !String(prompt).trim()) {
    return res.status(400).json({ error: 'Prompt không được để trống.' });
  }

  if (target.type === 'remote') {
    let run;
    try {
      run = await agentHub.startRemoteChatRun(target.id, {
        prompt: String(prompt),
        conversationId: conversationId || '',
        model: model || '',
        mode: mode || config.defaultMode,
        effort: effort || '',
        cwd: cwd || target.agent.defaultCwd || '',
        disableSlashCommands: Boolean(disableSlashCommands),
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message });
    }
    return pipeSubscriberToSse(res, (listener) => agentHub.subscribeToRemoteRun(target.id, run.runId, listener));
  }

  let run;
  try {
    run = agyService.startChatRun({
      prompt: String(prompt),
      conversationId: conversationId || '',
      model: model || config.defaultModel,
      mode: mode || config.defaultMode,
      effort: effort || config.defaultEffort,
      cwd: cwd || config.defaultCwd,
      disableSlashCommands: Boolean(disableSlashCommands),
      authToken: req.authToken,
    });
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

  const { runId, conversationId } = req.body || {};
  if (target.type === 'remote') {
    const stopped = await agentHub.stopRemoteRun(target.id, { runId, conversationId });
    return res.json({ stopped });
  }

  let stopped = false;
  if (runId) stopped = agyService.stopRunById(String(runId));
  if (!stopped && conversationId) stopped = agyService.stopConversationRun(String(conversationId));
  res.json({ stopped });
});

app.post('/api/chat/upload', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { filename, dataBase64, cwd } = req.body || {};
    if (target.type === 'remote') {
      const result = await agentHub.callRpc(
        target.id,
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
// Direct Machine Interaction: System Stats, Quick Shell, Files (Agent-Aware)
// ============================================================

app.get('/api/system/info', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    if (target.type === 'remote') {
      const info = await agentHub.callRpc(target.id, 'get_system_info', {}, 20000);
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
    const { command, cwd } = req.body || {};
    if (target.type === 'remote') {
      const result = await agentHub.callRpc(target.id, 'exec_shell', { command, cwd }, 70000);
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
      const data = await agentHub.callRpc(target.id, 'list_files', { path: dir }, 15000);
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
      const data = await agentHub.callRpc(target.id, 'read_file_preview', { path: filePath }, 15000);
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
      const data = await agentHub.callRpc(target.id, 'write_file_content', { path: filePath, content }, 20000);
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
      const data = await agentHub.callRpc(
        target.id,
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

app.get('/api/system/file-download', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const filePath = String(req.query.path || '');
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'download_file', { path: filePath }, 30000);
      const buf = Buffer.from(String(data.dataBase64 || ''), 'base64');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(data.filename || 'file')}"`);
      return res.send(buf);
    }
    const file = systemService.readFileForDownload(filePath);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return res.send(file.buffer);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/system/file-mkdir', auth.requireAuth, async (req, res) => {
  const target = resolveTargetAgent(req, res);
  if (!target) return;
  try {
    const { dir, name } = req.body || {};
    if (target.type === 'remote') {
      const data = await agentHub.callRpc(target.id, 'mkdir_path', { dir, name }, 15000);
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
      const data = await agentHub.callRpc(target.id, 'create_file', { dir, name, content: content || '' }, 15000);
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
      const data = await agentHub.callRpc(target.id, 'rename_path', { oldPath, newPath }, 15000);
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
      const data = await agentHub.callRpc(target.id, 'delete_path', { path: targetPath }, 15000);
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
      const data = await agentHub.callRpc(target.id, 'search_files', { dir, q }, 25000);
      return res.json(data);
    }
    res.json(systemService.searchFiles(dir || config.defaultCwd, q));
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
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

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Create HTTP server & attach WebSocket Agent Hub at /agent/ws
const server = http.createServer(app);
agentHub.attachWebSocketServer(server);

server.listen(config.port, config.host, () => {
  console.log(`[myai] Listening on http://${config.host}:${config.port} (WS Hub: /agent/ws)`);
  console.log(`[myai] Auth API: ${config.authApiBase} (local: ADMIN-ONLY, allowRemoteUsers: ${config.allowRemoteUsers})`);
  console.log(`[myai] AGY binary: ${config.agyBin}`);
});
