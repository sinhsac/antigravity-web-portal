'use strict';

const fs = require('fs');
const path = require('path');
const config = require('./config');
const { callAuthApi } = require('./auth');

const SCHEMA_CONVERSATIONS = 'myai_conversations';
const SCHEMA_PROMPTS = 'myai_quick_prompts';

const DEFAULT_META = {
  conversations: {},
  quickPrompts: [
    {
      id: 'srv-status',
      label: 'Trạng thái Server & PM2',
      prompt: 'Kiểm tra trạng thái server hiện tại: uptime, CPU/RAM/disk usage, danh sách pm2 và các port đang lắng nghe. Tóm tắt ngắn gọn.',
    },
    {
      id: 'apache-logs',
      label: 'Xem lỗi Apache gần nhất',
      prompt: 'Kiểm tra 30 dòng cuối của Apache error log trong /var/log/apache2 (nếu đọc được) và báo cáo nếu có lỗi bất thường.',
    },
    {
      id: 'list-sites',
      label: 'Tổng quan các dự án',
      prompt: 'Liệt kê các thư mục dự án trong /var/www/html/sites/sunbabe/public_html và trạng thái git (nếu có) của chúng.',
    },
    {
      id: 'check-hotro',
      label: 'Kiểm tra hotrogiaiphapso.info',
      prompt: 'Kiểm tra health và cấu hình hiện tại của dự án hotrogiaiphapso.info/php-mongo-jwt-api.',
    },
  ],
  preferences: {
    defaultModel: config.defaultModel,
    defaultMode: config.defaultMode,
    defaultEffort: config.defaultEffort,
    defaultCwd: config.defaultCwd,
  },
};

function ensureDataDir() {
  if (!fs.existsSync(config.dataDir)) {
    fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o750 });
  }
}

function loadLocalMeta() {
  ensureDataDir();
  if (!fs.existsSync(config.metaFile)) {
    return structuredClone(DEFAULT_META);
  }
  try {
    const raw = fs.readFileSync(config.metaFile, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      conversations: parsed.conversations || {},
      quickPrompts: Array.isArray(parsed.quickPrompts) && parsed.quickPrompts.length
        ? parsed.quickPrompts
        : structuredClone(DEFAULT_META.quickPrompts),
      preferences: {
        ...DEFAULT_META.preferences,
        ...(parsed.preferences || {}),
      },
      notifications: parsed.notifications || {},
    };
  } catch {
    return structuredClone(DEFAULT_META);
  }
}

function saveLocalMeta(meta) {
  ensureDataDir();
  const tmpFile = `${config.metaFile}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(meta, null, 2), { mode: 0o640 });
  fs.renameSync(tmpFile, config.metaFile);
}

function getConversationMeta(conversationId) {
  const meta = loadLocalMeta();
  return meta.conversations[conversationId] || null;
}

function upsertConversationMeta(conversationId, patch) {
  const meta = loadLocalMeta();
  const prev = meta.conversations[conversationId] || {};
  const next = {
    ...prev,
    ...patch,
    conversation_id: conversationId,
    updated_at: new Date().toISOString(),
  };
  meta.conversations[conversationId] = next;
  saveLocalMeta(meta);
  return next;
}

function deleteConversationMeta(conversationId) {
  const meta = loadLocalMeta();
  const existing = meta.conversations[conversationId];
  delete meta.conversations[conversationId];
  saveLocalMeta(meta);
  return existing || null;
}

/**
 * Best-effort sync of conversation metadata & summary to hotrogiaiphapso.info MongoDB API (/data/myai_conversations)
 */
async function syncConversationToCloud(token, record) {
  if (!config.enableCloudSync || !token || !record?.conversation_id) return null;
  try {
    const payload = {
      conversation_id: record.conversation_id,
      title: String(record.title || '').slice(0, 200),
      pinned: Boolean(record.pinned),
      cwd: String(record.cwd || ''),
      model: String(record.model || ''),
      last_prompt: String(record.last_prompt || '').slice(0, 500),
      last_response_preview: String(record.last_response_preview || '').slice(0, 1000),
      step_count: Number(record.step_count || 0),
      host: require('os').hostname(),
      synced_at: new Date().toISOString(),
    };

    if (record.cloud_doc_id) {
      const upd = await callAuthApi(`/data/${SCHEMA_CONVERSATIONS}/${encodeURIComponent(record.cloud_doc_id)}`, {
        method: 'PATCH',
        token,
        body: payload,
        timeoutMs: 8000,
      });
      if (upd.ok) return record.cloud_doc_id;
    }

    // Check if document already exists in MongoDB by conversation_id
    const filter = encodeURIComponent(JSON.stringify({ conversation_id: record.conversation_id }));
    const existing = await callAuthApi(`/data/${SCHEMA_CONVERSATIONS}?limit=1&filter=${filter}`, {
      method: 'GET',
      token,
      timeoutMs: 8000,
    });

    const items = existing.data?.items || existing.data?.data || [];
    if (existing.ok && Array.isArray(items) && items.length > 0) {
      const docId = items[0].id || items[0]._id;
      if (docId) {
        await callAuthApi(`/data/${SCHEMA_CONVERSATIONS}/${encodeURIComponent(docId)}`, {
          method: 'PATCH',
          token,
          body: payload,
          timeoutMs: 8000,
        });
        upsertConversationMeta(record.conversation_id, { cloud_doc_id: docId });
        return docId;
      }
    }

    const created = await callAuthApi(`/data/${SCHEMA_CONVERSATIONS}`, {
      method: 'POST',
      token,
      body: payload,
      timeoutMs: 8000,
    });
    const newId = created.data?.id || created.data?._id || created.data?.item?.id;
    if (created.ok && newId) {
      upsertConversationMeta(record.conversation_id, { cloud_doc_id: newId });
      return newId;
    }
  } catch {
    // Non-fatal: cloud sync should never break local chat operations
  }
  return null;
}

async function deleteConversationFromCloud(token, cloudDocId) {
  if (!config.enableCloudSync || !token || !cloudDocId) return;
  try {
    await callAuthApi(`/data/${SCHEMA_CONVERSATIONS}/${encodeURIComponent(cloudDocId)}`, {
      method: 'DELETE',
      token,
      timeoutMs: 8000,
    });
  } catch {
    // Non-fatal
  }
}

async function pullCloudMetadata(token) {
  if (!config.enableCloudSync || !token) return { synced: 0 };
  try {
    const res = await callAuthApi(`/data/${SCHEMA_CONVERSATIONS}?limit=100&sort=updated_at&order=desc`, {
      method: 'GET',
      token,
      timeoutMs: 10000,
    });
    if (!res.ok) return { synced: 0, error: res.data?.error };
    const items = res.data?.items || res.data?.data || [];
    if (!Array.isArray(items)) return { synced: 0 };

    const meta = loadLocalMeta();
    let synced = 0;
    for (const item of items) {
      const doc = item.data || item;
      const cid = doc.conversation_id;
      if (!cid) continue;
      const local = meta.conversations[cid] || {};
      meta.conversations[cid] = {
        ...local,
        conversation_id: cid,
        title: local.title || doc.title || '',
        pinned: local.pinned !== undefined ? local.pinned : Boolean(doc.pinned),
        cwd: local.cwd || doc.cwd || '',
        model: local.model || doc.model || '',
        cloud_doc_id: item.id || item._id || local.cloud_doc_id,
      };
      synced++;
    }
    saveLocalMeta(meta);

    // Also best-effort pull quickPrompts from MongoDB if present
    try {
      const qpRes = await callAuthApi(`/data/${SCHEMA_PROMPTS}?limit=1&sort=updated_at&order=desc`, {
        method: 'GET',
        token,
        timeoutMs: 8000,
      });
      const qpItems = qpRes.data?.items || qpRes.data?.data || [];
      if (qpRes.ok && Array.isArray(qpItems) && qpItems.length > 0) {
        const doc = qpItems[0].data || qpItems[0];
        if (Array.isArray(doc.quick_prompts) && doc.quick_prompts.length > 0) {
          meta.quickPrompts = doc.quick_prompts;
          saveLocalMeta(meta);
        }
      }
    } catch {
      // ignore
    }

    return { synced };
  } catch (err) {
    return { synced: 0, error: err.message };
  }
}

async function syncQuickPromptsToCloud(token, quickPrompts) {
  if (!config.enableCloudSync || !token || !Array.isArray(quickPrompts)) return;
  try {
    const existing = await callAuthApi(`/data/${SCHEMA_PROMPTS}?limit=1`, {
      method: 'GET',
      token,
      timeoutMs: 8000,
    });
    const items = existing.data?.items || existing.data?.data || [];
    const payload = {
      quick_prompts: quickPrompts,
      synced_at: new Date().toISOString(),
    };
    if (existing.ok && Array.isArray(items) && items.length > 0) {
      const docId = items[0].id || items[0]._id;
      if (docId) {
        await callAuthApi(`/data/${SCHEMA_PROMPTS}/${encodeURIComponent(docId)}`, {
          method: 'PATCH',
          token,
          body: payload,
          timeoutMs: 8000,
        });
        return;
      }
    }
    await callAuthApi(`/data/${SCHEMA_PROMPTS}`, {
      method: 'POST',
      token,
      body: payload,
      timeoutMs: 8000,
    });
  } catch {
    // Non-fatal
  }
}

module.exports = {
  SCHEMA_CONVERSATIONS,
  SCHEMA_PROMPTS,
  loadLocalMeta,
  saveLocalMeta,
  getConversationMeta,
  upsertConversationMeta,
  deleteConversationMeta,
  syncConversationToCloud,
  deleteConversationFromCloud,
  pullCloudMetadata,
  syncQuickPromptsToCloud,
};
