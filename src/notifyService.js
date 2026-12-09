'use strict';

const cloudSync = require('./cloudSync');

const DEFAULT_NOTIFY_CONFIG = {
  telegramEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  portalBaseUrl: 'https://myai.hotrogiaiphapso.info',
  notifyOnComplete: true,
  notifyOnError: true,
  notifyOnAgentStatus: true,
};

function getRawConfig() {
  const meta = cloudSync.loadLocalMeta();
  return {
    ...DEFAULT_NOTIFY_CONFIG,
    ...(meta.notifications || {}),
  };
}

function maskToken(token) {
  const s = String(token || '').trim();
  if (!s) return '';
  if (s.length <= 12) return '****';
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function getPublicConfig() {
  const cfg = getRawConfig();
  return {
    telegramEnabled: Boolean(cfg.telegramEnabled),
    hasBotToken: Boolean(cfg.telegramBotToken),
    telegramBotTokenMasked: maskToken(cfg.telegramBotToken),
    telegramChatId: String(cfg.telegramChatId || ''),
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

  if (typeof patch.telegramEnabled === 'boolean') next.telegramEnabled = patch.telegramEnabled;
  if (typeof patch.telegramBotToken === 'string' && patch.telegramBotToken.trim() && !patch.telegramBotToken.includes('...')) {
    next.telegramBotToken = patch.telegramBotToken.trim();
  }
  if (patch.clearBotToken === true) {
    next.telegramBotToken = '';
  }
  if (typeof patch.telegramChatId === 'string') next.telegramChatId = patch.telegramChatId.trim();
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

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function sendTelegramMessage(htmlText, { overrideToken = null, overrideChatId = null } = {}) {
  const cfg = getRawConfig();
  const token = String(overrideToken || cfg.telegramBotToken || '').trim();
  const chatId = String(overrideChatId || cfg.telegramChatId || '').trim();
  if (!token || !chatId) {
    return { sent: false, error: 'Chưa cấu hình Telegram Bot Token hoặc Chat ID.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText.slice(0, 4000),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { sent: false, error: data.description || `Telegram HTTP ${res.status}` };
    }
    return { sent: true, messageId: data.result?.message_id };
  } catch (err) {
    return { sent: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function notifyRunFinished({ agentName, conversationId, prompt, responsePreview, exitCode, aborted, durationSec }) {
  const cfg = getRawConfig();
  if (!cfg.telegramEnabled || !cfg.telegramBotToken || !cfg.telegramChatId) return;
  const isErr = Boolean(exitCode && exitCode !== 0 && !aborted);
  if (isErr && !cfg.notifyOnError) return;
  if (!isErr && !cfg.notifyOnComplete) return;

  const icon = aborted ? '⏹' : isErr ? '❌' : '✅';
  const title = aborted ? 'Tác vụ AGY đã dừng' : isErr ? `Tác vụ AGY gặp lỗi (exit ${exitCode})` : 'Tác vụ AGY hoàn tất';
  const durStr = durationSec ? ` (${Math.round(durationSec)}s)` : '';
  const link = conversationId ? `${cfg.portalBaseUrl}/c/${encodeURIComponent(conversationId)}` : cfg.portalBaseUrl;
  const promptShort = escapeHtml(String(prompt || '').slice(0, 140));
  const previewShort = escapeHtml(String(responsePreview || '').trim().slice(0, 350));

  const lines = [
    `${icon} <b>${title}${durStr}</b>`,
    `🖥 Máy: <code>${escapeHtml(agentName || 'Local Server')}</code>`,
  ];
  if (promptShort) lines.push(`💬 Yêu cầu: ${promptShort}`);
  if (previewShort) lines.push(`\n${previewShort}`);
  lines.push(`\n🔗 <a href="${escapeHtml(link)}">Mở phiên chat</a>`);

  sendTelegramMessage(lines.join('\n')).catch(() => {});
}

async function notifyAgentStatus({ agentName, online, detail }) {
  const cfg = getRawConfig();
  if (!cfg.telegramEnabled || !cfg.notifyOnAgentStatus || !cfg.telegramBotToken || !cfg.telegramChatId) return;
  const icon = online ? '🟢' : '🔴';
  const stateTxt = online ? 'đã kết nối lại' : 'mất kết nối';
  const msg = `${icon} <b>PC Agent "${escapeHtml(agentName)}" ${stateTxt}</b>\n${escapeHtml(detail || '')}`;
  sendTelegramMessage(msg).catch(() => {});
}

module.exports = {
  getPublicConfig,
  updateConfig,
  sendTelegramMessage,
  notifyRunFinished,
  notifyAgentStatus,
};
