'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const config = require('./src/config');
const auth = require('./src/auth');
const cloudSync = require('./src/cloudSync');
const agyService = require('./src/agyService');
const systemService = require('./src/systemService');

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

app.use(express.json({ limit: '4mb' }));

// Strict rate limit on login endpoint (private admin-only portal)
const loginLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Quá nhiều lần đăng nhập. Vui lòng thử lại sau ít phút.' },
});

// ============================================================
// Public Health & Auth Proxy (hotrogiaiphapso.info JWT API - ADMIN ONLY)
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
    if (!auth.isAdminUser(user)) {
      // Immediately revoke token on upstream if not admin
      auth.callAuthApi('/logout', { method: 'POST', token }).catch(() => {});
      return res.status(403).json({
        error: 'Truy cập bị từ chối: Hệ thống nội bộ này chỉ cho phép duy nhất tài khoản quyền admin.',
      });
    }

    // Double-verify live status & admin role against /me before issuing token
    const check = await auth.verifyToken(token, { bypassCache: true });
    if (!check.valid) {
      auth.callAuthApi('/logout', { method: 'POST', token }).catch(() => {});
      return res.status(check.status || 403).json({ error: check.error });
    }

    // Best-effort background pull of cloud metadata from hotrogiaiphapso.info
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
  res.json({
    user: req.user,
    authApiBase: config.authApiBase,
    cloudSyncEnabled: config.enableCloudSync,
    defaults: {
      model: config.defaultModel,
      mode: config.defaultMode,
      effort: config.defaultEffort,
      cwd: config.defaultCwd,
    },
  });
});

app.post('/api/auth/logout', auth.requireAuth, async (req, res) => {
  auth.invalidateTokenCache(req.authToken);
  try {
    await auth.callAuthApi('/logout', { method: 'POST', token: req.authToken });
  } catch {
    // ignore upstream failure on logout
  }
  res.json({ message: 'Đã đăng xuất và thu hồi phiên JWT thành công.' });
});

// Proxy connected services status from hotrogiaiphapso.info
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
// AGY Models, Quota, Settings & Cloud Sync
// ============================================================

app.get('/api/agy/models', auth.requireAuth, async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1';
    const models = await agyService.getModels({ forceRefresh });
    res.json({ models, defaultModel: config.defaultModel });
  } catch (err) {
    res.status(500).json({ error: `Không thể lấy danh sách model từ agy: ${err.message}` });
  }
});

app.get('/api/agy/usage', auth.requireAuth, async (_req, res) => {
  try {
    const usage = await agyService.getUsage();
    res.json(usage);
  } catch (err) {
    res.status(500).json({ error: `Không thể lấy thông tin quota từ agy: ${err.message}` });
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
  res.json({ preferences: meta.preferences, quickPrompts: meta.quickPrompts });
});

app.post('/api/sync/pull', auth.requireAuth, async (req, res) => {
  const result = await cloudSync.pullCloudMetadata(req.authToken);
  res.json(result);
});

// ============================================================
// Conversations & Full Transcript History
// ============================================================

app.get('/api/conversations', auth.requireAuth, (req, res) => {
  try {
    const q = String(req.query.q || '');
    const limit = Number(req.query.limit || 100);
    const conversations = agyService.listConversations({ q, limit });
    res.json({
      conversations,
      activeRuns: agyService.listActiveRuns(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/conversations/:id', auth.requireAuth, (req, res) => {
  try {
    const data = agyService.getConversationTranscript(req.params.id);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/conversations/:id/artifacts/:name', auth.requireAuth, (req, res) => {
  try {
    const content = agyService.getArtifactContent(req.params.id, req.params.name);
    if (content === null) {
      return res.status(404).json({ error: 'Artifact không tồn tại.' });
    }
    res.json({ name: req.params.name, content });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/conversations/:id', auth.requireAuth, async (req, res) => {
  const id = req.params.id;
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid conversation ID' });
  }
  const patch = {};
  if (typeof req.body?.title === 'string') patch.title = req.body.title.trim().slice(0, 200);
  if (typeof req.body?.pinned === 'boolean') patch.pinned = req.body.pinned;
  if (typeof req.body?.cwd === 'string') patch.cwd = req.body.cwd.trim();
  if (typeof req.body?.model === 'string') patch.model = req.body.model.trim();

  const updated = cloudSync.upsertConversationMeta(id, patch);
  cloudSync.syncConversationToCloud(req.authToken, updated).catch(() => {});
  res.json({ conversation: updated });
});

app.delete('/api/conversations/:id', auth.requireAuth, async (req, res) => {
  try {
    const result = await agyService.deleteConversation(req.params.id, req.authToken);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// Real-Time AGY Streaming Chat (Background-capable SSE + Live Re-Attach)
// ============================================================

function pipeRunToSse(res, runIdOrConvId) {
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

  // Heartbeat every 15s to prevent Apache/proxy idle disconnect during long tool runs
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
    // CRITICAL: Only detach this HTTP subscriber; NEVER kill the background agy process!
    sub?.unsubscribe();
  };

  sub = agyService.subscribeToRun(runIdOrConvId, (entry) => {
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

app.post('/api/chat/stream', auth.requireAuth, (req, res) => {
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

  return pipeRunToSse(res, run.runId);
});

app.post('/api/chat/attach', auth.requireAuth, (req, res) => {
  const { runId, conversationId } = req.body || {};
  const target = runId || conversationId;
  if (!target) {
    return res.status(400).json({ error: 'Cần runId hoặc conversationId để kết nối lại.' });
  }
  const existing = agyService.findRun(String(target));
  if (!existing) {
    return res.status(404).json({ error: 'Không có tác vụ đang chạy cho cuộc trò chuyện này.' });
  }
  return pipeRunToSse(res, existing.runId);
});

app.post('/api/chat/stop', auth.requireAuth, (req, res) => {
  const { runId, conversationId } = req.body || {};
  let stopped = false;
  if (runId) stopped = agyService.stopRunById(String(runId));
  if (!stopped && conversationId) stopped = agyService.stopConversationRun(String(conversationId));
  res.json({ stopped });
});

app.get('/api/chat/active', auth.requireAuth, (_req, res) => {
  res.json({ activeRuns: agyService.listActiveRuns() });
});

// ============================================================
// Direct Machine Interaction: System Stats, Quick Shell, Files
// ============================================================

app.get('/api/system/info', auth.requireAuth, async (_req, res) => {
  try {
    const info = await systemService.getSystemInfo();
    res.json(info);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/system/exec', auth.requireAuth, async (req, res) => {
  try {
    const { command, cwd } = req.body || {};
    const result = await systemService.runShellCommand(command, cwd);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/system/files', auth.requireAuth, (req, res) => {
  try {
    const dir = String(req.query.path || config.defaultCwd);
    res.json(systemService.listDirectory(dir));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/system/file-preview', auth.requireAuth, (req, res) => {
  try {
    const filePath = String(req.query.path || '');
    res.json(systemService.readFilePreview(filePath));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================
// Static Frontend (SPA)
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

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Start server
app.listen(config.port, config.host, () => {
  console.log(`[myai] Listening on http://${config.host}:${config.port}`);
  console.log(`[myai] Auth API: ${config.authApiBase} (STRICT ADMIN-ONLY ENFORCED)`);
  console.log(`[myai] AGY binary: ${config.agyBin}`);
});
