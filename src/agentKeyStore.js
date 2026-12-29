'use strict';

const fs = require('fs');
const crypto = require('crypto');
const config = require('./config');
const { callAuthApi } = require('./auth');

const SCHEMA_AGENT_KEYS = 'myai_agent_keys';

function ensureDataDir() {
  if (!fs.existsSync(config.dataDir)) {
    fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o750 });
  }
}

function hashKey(plainKey) {
  return crypto.createHash('sha256').update(String(plainKey || '')).digest('hex');
}

function loadStore() {
  ensureDataDir();
  if (!fs.existsSync(config.agentKeysFile)) {
    return { keys: [] };
  }
  try {
    const raw = fs.readFileSync(config.agentKeysFile, 'utf8');
    const parsed = JSON.parse(raw);
    return { keys: Array.isArray(parsed.keys) ? parsed.keys : [] };
  } catch {
    return { keys: [] };
  }
}

function saveStore(store) {
  ensureDataDir();
  const tmp = `${config.agentKeysFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, config.agentKeysFile);
}

function sanitizeKeyForClient(rec) {
  return {
    id: rec.id,
    name: rec.name,
    prefix: rec.prefix,
    ownerUserId: rec.ownerUserId,
    ownerUsername: rec.ownerUsername,
    ownerRole: rec.ownerRole,
    agentType: rec.agentType || 'primary',
    parentAgentId: rec.parentAgentId || '',
    createdAt: rec.createdAt,
    lastUsedAt: rec.lastUsedAt || null,
    lastAgentInfo: rec.lastAgentInfo || null,
    revoked: Boolean(rec.revoked),
  };
}

async function syncKeyMetadataToCloud(authToken, rec) {
  if (!config.enableCloudSync || !authToken || !rec?.id) return;
  try {
    await callAuthApi(`/data/${SCHEMA_AGENT_KEYS}`, {
      method: 'POST',
      token: authToken,
      body: {
        key_id: rec.id,
        name: rec.name,
        prefix: rec.prefix,
        owner_username: rec.ownerUsername,
        created_at: rec.createdAt,
        revoked: Boolean(rec.revoked),
      },
      timeoutMs: 6000,
    });
  } catch {
    // Non-fatal
  }
}

function createKey({ name, user, authToken = null, agentType = 'primary', parentAgentId = '' }) {
  const cleanName = String(name || '').trim().slice(0, 80) || (agentType === 'extended' ? 'Extended Agent' : 'My PC Agent');
  const randomHex = crypto.randomBytes(24).toString('hex');
  const plainKey = `agyk_${randomHex}`;
  const id = crypto.randomUUID();
  const cleanType = String(agentType || '').trim().toLowerCase() === 'extended' ? 'extended' : 'primary';
  const rec = {
    id,
    name: cleanName,
    prefix: plainKey.slice(0, 13),
    hash: hashKey(plainKey),
    ownerUserId: String(user.id || user.sub || user.username),
    ownerUsername: String(user.username || 'unknown'),
    ownerRole: String(user.role || 'user').toLowerCase(),
    agentType: cleanType,
    parentAgentId: String(parentAgentId || '').trim().slice(0, 120),
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    lastAgentInfo: null,
    revoked: false,
  };

  const store = loadStore();
  store.keys.unshift(rec);
  saveStore(store);

  if (authToken) {
    syncKeyMetadataToCloud(authToken, rec).catch(() => {});
  }

  return { key: sanitizeKeyForClient(rec), plainKey };
}

function listKeysForUser(user) {
  const store = loadStore();
  const uid = String(user.id || user.sub || user.username);
  return store.keys
    .filter((k) => !k.revoked && (k.ownerUserId === uid || k.ownerUsername === user.username))
    .map(sanitizeKeyForClient);
}

function lookupPlainKey(plainKey) {
  const raw = String(plainKey || '').trim();
  if (!raw.startsWith('agyk_') || raw.length < 30) return null;

  const incomingHashBuf = Buffer.from(hashKey(raw), 'hex');
  const store = loadStore();
  for (const rec of store.keys) {
    if (rec.revoked || !rec.hash) continue;
    const storedBuf = Buffer.from(rec.hash, 'hex');
    if (storedBuf.length === incomingHashBuf.length && crypto.timingSafeEqual(storedBuf, incomingHashBuf)) {
      return sanitizeKeyForClient(rec);
    }
  }
  return null;
}

function verifyPlainKey(plainKey) {
  const raw = String(plainKey || '').trim();
  if (!raw.startsWith('agyk_') || raw.length < 30) return null;

  const incomingHashBuf = Buffer.from(hashKey(raw), 'hex');
  const store = loadStore();
  for (const rec of store.keys) {
    if (rec.revoked || !rec.hash) continue;
    const storedBuf = Buffer.from(rec.hash, 'hex');
    if (storedBuf.length === incomingHashBuf.length && crypto.timingSafeEqual(storedBuf, incomingHashBuf)) {
      rec.lastUsedAt = new Date().toISOString();
      saveStore(store);
      return sanitizeKeyForClient(rec);
    }
  }
  return null;
}

function updateKeyAgentInfo(keyId, agentInfo) {
  const store = loadStore();
  const rec = store.keys.find((k) => k.id === keyId);
  if (!rec) return;
  rec.lastUsedAt = new Date().toISOString();
  if (agentInfo.agentType) rec.agentType = agentInfo.agentType;
  if (agentInfo.parentAgentId !== undefined) rec.parentAgentId = String(agentInfo.parentAgentId || '').trim();
  rec.lastAgentInfo = {
    agentId: agentInfo.agentId,
    name: agentInfo.name,
    hostname: agentInfo.hostname,
    platform: agentInfo.platform,
    arch: agentInfo.arch,
    user: agentInfo.user || agentInfo.osUser || '',
    defaultCwd: agentInfo.defaultCwd,
    agentVersion: agentInfo.agentVersion || '',
    agentType: agentInfo.agentType || 'primary',
    parentAgentId: agentInfo.parentAgentId || '',
    capabilities: Array.isArray(agentInfo.capabilities) ? agentInfo.capabilities : [],
    buildCommit: agentInfo.buildCommit || '',
  };
  saveStore(store);
}

function revokeKey(keyId, user) {
  const store = loadStore();
  const uid = String(user.id || user.sub || user.username);
  const rec = store.keys.find((k) => k.id === keyId && !k.revoked);
  if (!rec) return { ok: false, status: 404, error: 'Không tìm thấy Agent Key.' };
  if (rec.ownerUserId !== uid && rec.ownerUsername !== user.username) {
    return { ok: false, status: 403, error: 'Bạn không có quyền thu hồi Agent Key này.' };
  }
  rec.revoked = true;
  rec.revokedAt = new Date().toISOString();
  saveStore(store);
  return { ok: true, key: sanitizeKeyForClient(rec) };
}

module.exports = {
  createKey,
  listKeysForUser,
  lookupPlainKey,
  verifyPlainKey,
  updateKeyAgentInfo,
  revokeKey,
};
