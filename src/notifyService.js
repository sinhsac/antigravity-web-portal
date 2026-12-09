'use strict';

const config = require('./config');
const cloudSync = require('./cloudSync');
const { callAuthApi, getLastAdminToken } = require('./auth');

const DEFAULT_NOTIFY_CONFIG = {
  hotroPushEnabled: false,
  hotroSchema: 'myai_alerts',
  hotroApiKey: '',
  directWebhookEnabled: false,
  directWebhookUrl: '',
  portalBaseUrl: 'https://myai.hotrogiaiphapso.info',
  notifyOnComplete: true,
  notifyOnError: true,
  notifyOnAgentStatus: true,
};

function sanitizeSchema(raw) {
  const s = String(raw || '').trim();
  if (/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(s)) return s;
  return 'myai_alerts';
}

function getRawConfig() {
  const meta = cloudSync.loadLocalMeta();
  const saved = meta.notifications || {};
  return {
    ...DEFAULT_NOTIFY_CONFIG,
    ...saved,
    hotroSchema: sanitizeSchema(saved.hotroSchema || DEFAULT_NOTIFY_CONFIG.hotroSchema),
  };
}

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 12) return '****';
  return `${s.slice(0, 8)}...${s.slice(-4)}`;
}

function getPublicConfig() {
  const cfg = getRawConfig();
  return {
    hotroPushEnabled: Boolean(cfg.hotroPushEnabled),
    hotroSchema: cfg.hotroSchema,
    hasHotroApiKey: Boolean(cfg.hotroApiKey),
    hotroApiKeyMasked: maskSecret(cfg.hotroApiKey),
    hasCachedAdminToken: Boolean(getLastAdminToken()),
    authApiBase: config.authApiBase,
    directWebhookEnabled: Boolean(cfg.directWebhookEnabled),
    directWebhookUrl: String(cfg.directWebhookUrl || ''),
    portalBaseUrl: String(cfg.portalBaseUrl || 'https://myai.hotrogiaiphapso.info'),
    notifyOnComplete: Boolean(cfg.notifyOnComplete),
    notifyOnError: Boolean(cfg.notifyOnError),
    notifyOnAgentStatus: Boolean(cfg.notifyOnAgentStatus),
  };
}

function updateConfig(patch = {}) {
  const meta = cloudSync.loadLocalMeta();
  const prev = getRawConfig();
  const next = { ...prev };

  if (typeof patch.hotroPushEnabled === 'boolean') next.hotroPushEnabled = patch.hotroPushEnabled;
  if (typeof patch.hotroSchema === 'string' && patch.hotroSchema.trim()) {
    next.hotroSchema = sanitizeSchema(patch.hotroSchema);
  }
  if (typeof patch.hotroApiKey === 'string' && patch.hotroApiKey.trim() && !patch.hotroApiKey.includes('...')) {
    next.hotroApiKey = patch.hotroApiKey.trim();
  }
  if (patch.clearHotroApiKey === true) {
    next.hotroApiKey = '';
  }
  if (typeof patch.directWebhookEnabled === 'boolean') next.directWebhookEnabled = patch.directWebhookEnabled;
  if (typeof patch.directWebhookUrl === 'string') {
    const u = patch.directWebhookUrl.trim();
    if (!u || /^https?:\/\//i.test(u)) {
      next.directWebhookUrl = u;
    }
  }
  if (typeof patch.portalBaseUrl === 'string' && patch.portalBaseUrl.trim()) {
    next.portalBaseUrl = patch.portalBaseUrl.trim().replace(/\/+$/, '');
  }
  if (typeof patch.notifyOnComplete === 'boolean') next.notifyOnComplete = patch.notifyOnComplete;
  if (typeof patch.notifyOnError === 'boolean') next.notifyOnError = patch.notifyOnError;
  if (typeof patch.notifyOnAgentStatus === 'boolean') next.notifyOnAgentStatus = patch.notifyOnAgentStatus;

  meta.notifications = next;
  cloudSync.saveLocalMeta(meta);
  return getPublicConfig();
}

/**
 * Push a structured event to hotrogiaiphapso.info:
 * - Prefers Public API Key (`POST /public/data/{schema}` with `X-API-Key` + `Origin`) so it works 24/7 even after restart
 * - Automatically falls back to Admin JWT (`POST /data/{schema}`) when no API key is configured
 * Both endpoints store the event in MongoDB Live Event Monitor AND trigger all matching Webhooks on hotrogiaiphapso.info!
 */
async function pushHotroEvent(eventData, { overrideApiKey = null, overrideSchema = null, token = null } = {}) {
  const cfg = getRawConfig();
  const schema = sanitizeSchema(overrideSchema || cfg.hotroSchema);
  const apiKey = String(overrideApiKey || cfg.hotroApiKey || '').trim();
  const jwt = String(token || getLastAdminToken() || '').trim();

  if (apiKey) {
    const url = `${config.authApiBase}/public/data/${encodeURIComponent(schema)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-API-Key': apiKey,
          Origin: cfg.portalBaseUrl || 'https://myai.hotrogiaiphapso.info',
        },
        body: JSON.stringify(eventData),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { sent: false, mode: 'public_api_key', schema, error: data.error || `HTTP ${res.status}` };
      }
      return { sent: true, mode: 'public_api_key', schema, documentId: data.id || null };
    } catch (err) {
      return { sent: false, mode: 'public_api_key', schema, error: err.message };
    } finally {
      clearTimeout(timer);
    }
  }

  if (jwt) {
    try {
      const res = await callAuthApi(`/data/${encodeURIComponent(schema)}`, {
        method: 'POST',
        token: jwt,
        body: eventData,
        timeoutMs: 10000,
      });
      if (!res.ok) {
        return { sent: false, mode: 'admin_jwt', schema, error: res.data?.error || `HTTP ${res.status}` };
      }
      return { sent: true, mode: 'admin_jwt', schema, documentId: res.data?.id || res.data?.data?.id || null };
    } catch (err) {
      return { sent: false, mode: 'admin_jwt', schema, error: err.message };
    }
  }

  return {
    sent: false,
    mode: 'none',
    schema,
    error: 'Chưa có Public API Key hoặc phiên đăng nhập Admin để đẩy sự kiện lên hotrogiaiphapso.info.',
  };
}

/**
 * Direct Webhook sender (works seamlessly with Discord, Slack, ntfy, n8n, Make, Zalo Bot, or any custom JSON receiver).
 */
async function sendDirectWebhook(eventData, { overrideUrl = null } = {}) {
  const cfg = getRawConfig();
  const url = String(overrideUrl || cfg.directWebhookUrl || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    return { sent: false, error: 'Chưa cấu hình URL Webhook trực tiếp hợp lệ.' };
  }

  const summaryLine = [
    eventData.title,
    eventData.agent_name ? `Máy: ${eventData.agent_name}` : '',
    eventData.prompt ? `Yêu cầu: ${eventData.prompt}` : '',
    eventData.summary ? `Chi tiết: ${eventData.summary}` : '',
    eventData.portal_url ? `Link: ${eventData.portal_url}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  // Auto-adapt body fields so Discord (content), Slack (text), ntfy & custom webhooks all accept it cleanly
  const payload = {
    content: summaryLine.slice(0, 1900),
    text: summaryLine.slice(0, 1900),
    event: eventData.event_type || 'myai.alert',
    title: eventData.title || 'MyAI Portal Alert',
    message: summaryLine,
    data: eventData,
    timestamp: eventData.timestamp || new Date().toISOString(),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MyAI-Portal-Notifier/1.2',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { sent: false, statusCode: res.status, error: txt.slice(0, 180) || `HTTP ${res.status}` };
    }
    return { sent: true, statusCode: res.status };
  } catch (err) {
    return { sent: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Dispatch an alert event to all enabled channels (non-blocking best-effort).
 */
async function dispatchAlert(eventData, { forceChannels = null, token = null, overrides = {} } = {}) {
  const cfg = getRawConfig();
  const useHotro = forceChannels ? Boolean(forceChannels.hotro) : Boolean(cfg.hotroPushEnabled);
  const useDirect = forceChannels ? Boolean(forceChannels.direct) : Boolean(cfg.directWebhookEnabled && cfg.directWebhookUrl);

  const results = {};
  const jobs = [];

  if (useHotro) {
    jobs.push(
      pushHotroEvent(eventData, {
        overrideApiKey: overrides.hotroApiKey,
        overrideSchema: overrides.hotroSchema,
        token,
      }).then((r) => {
        results.hotro = r;
      })
    );
  }
  if (useDirect) {
    jobs.push(
      sendDirectWebhook(eventData, {
        overrideUrl: overrides.directWebhookUrl,
      }).then((r) => {
        results.direct = r;
      })
    );
  }

  await Promise.allSettled(jobs);
  return results;
}

async function notifyRunFinished({ agentName, conversationId, prompt, responsePreview, exitCode, aborted, durationSec }) {
  const cfg = getRawConfig();
  if (!cfg.hotroPushEnabled && !(cfg.directWebhookEnabled && cfg.directWebhookUrl)) return;
  const isErr = Boolean(exitCode && exitCode !== 0 && !aborted);
  if (isErr && !cfg.notifyOnError) return;
  if (!isErr && !cfg.notifyOnComplete) return;

  const icon = aborted ? '⏹' : isErr ? '❌' : '✅';
  const statusLabel = aborted ? 'aborted' : isErr ? 'error' : 'completed';
  const durStr = durationSec ? ` (${Math.round(durationSec)}s)` : '';
  const title = aborted
    ? `${icon} Tác vụ AGY đã dừng${durStr}`
    : isErr
      ? `${icon} Tác vụ AGY gặp lỗi (exit ${exitCode})${durStr}`
      : `${icon} Tác vụ AGY hoàn tất${durStr}`;

  const link = conversationId ? `${cfg.portalBaseUrl}/c/${encodeURIComponent(conversationId)}` : cfg.portalBaseUrl;

  const eventData = {
    event_type: `agy.run.${statusLabel}`,
    severity: isErr ? 'error' : aborted ? 'warn' : 'info',
    title,
    agent_name: String(agentName || 'Local Server'),
    conversation_id: conversationId || null,
    prompt: String(prompt || '').trim().slice(0, 300),
    summary: String(responsePreview || '').trim().slice(0, 500),
    exit_code: typeof exitCode === 'number' ? exitCode : 0,
    aborted: Boolean(aborted),
    duration_sec: durationSec ? Math.round(durationSec) : 0,
    portal_url: link,
    source_app: 'myai.hotrogiaiphapso.info',
    timestamp: new Date().toISOString(),
  };

  await dispatchAlert(eventData).catch(() => {});
}

async function notifyAgentStatus({ agentName, online, platform, detail }) {
  const cfg = getRawConfig();
  if (!cfg.notifyOnAgentStatus) return;
  if (!cfg.hotroPushEnabled && !(cfg.directWebhookEnabled && cfg.directWebhookUrl)) return;

  const icon = online ? '🟢' : '🔴';
  const title = online ? `${icon} PC Agent đã kết nối lại: ${agentName}` : `${icon} PC Agent mất kết nối: ${agentName}`;

  const eventData = {
    event_type: online ? 'agent.online' : 'agent.offline',
    severity: online ? 'info' : 'warn',
    title,
    agent_name: String(agentName || 'PC Agent'),
    online: Boolean(online),
    platform: String(platform || ''),
    summary: String(detail || (online ? 'Kết nối WebSocket đã khôi phục.' : 'Mất kết nối quá 15 giây.')),
    portal_url: cfg.portalBaseUrl,
    source_app: 'myai.hotrogiaiphapso.info',
    timestamp: new Date().toISOString(),
  };

  await dispatchAlert(eventData).catch(() => {});
}

module.exports = {
  getPublicConfig,
  updateConfig,
  pushHotroEvent,
  sendDirectWebhook,
  dispatchAlert,
  notifyRunFinished,
  notifyAgentStatus,
};
