'use strict';

const crypto = require('crypto');
const config = require('./config');

// Short-lived in-memory JWT verification cache (30 seconds)
const CACHE_TTL_MS = 30 * 1000;
const tokenCache = new Map();
let lastAdminToken = '';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function pruneCache() {
  const now = Date.now();
  for (const [k, v] of tokenCache.entries()) {
    if (v.expiresAt <= now) tokenCache.delete(k);
  }
  if (tokenCache.size > 200) {
    const firstKey = tokenCache.keys().next().value;
    if (firstKey) tokenCache.delete(firstKey);
  }
}

function isAdminUser(user) {
  if (!user || typeof user !== 'object') return false;
  if (user.status && String(user.status).toLowerCase() !== 'active') return false;
  return String(user.role || '').trim().toLowerCase() === 'admin';
}

function isPortalUserAllowed(user) {
  if (!user || typeof user !== 'object') return false;
  if (user.status && String(user.status).toLowerCase() !== 'active') return false;
  if (isAdminUser(user)) return true;
  return Boolean(config.allowRemoteUsers);
}

const isUserAllowed = isPortalUserAllowed;

async function callAuthApi(endpoint, { method = 'GET', token = null, body = null, timeoutMs = 12000 } = {}) {
  const url = `${config.authApiBase}${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;
  const headers = {
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyToken(token, { bypassCache = false } = {}) {
  if (!token || typeof token !== 'string' || token.length < 16) {
    return { valid: false, status: 401, error: 'Missing or invalid authorization token' };
  }

  const key = hashToken(token);
  const now = Date.now();
  if (!bypassCache) {
    const cached = tokenCache.get(key);
    if (cached && cached.expiresAt > now) {
      return { valid: true, user: cached.user };
    }
  }

  let result;
  try {
    result = await callAuthApi('/me', { method: 'GET', token });
  } catch (err) {
    return {
      valid: false,
      status: 502,
      error: `Không thể kết nối tới Auth API (${config.authApiBase}): ${err.message}`,
    };
  }

  if (!result.ok || !result.data || !result.data.username) {
    tokenCache.delete(key);
    return {
      valid: false,
      status: result.status === 401 ? 401 : 401,
      error: result.data?.error || 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
    };
  }

  const user = result.data;
  if (!isPortalUserAllowed(user)) {
    tokenCache.delete(key);
    return {
      valid: false,
      status: 403,
      error: config.allowRemoteUsers
        ? 'Truy cập bị từ chối: Tài khoản của bạn chưa được kích hoạt hoặc đã bị khóa.'
        : 'Truy cập bị từ chối: Hệ thống nội bộ chỉ cho phép duy nhất tài khoản quyền admin.',
    };
  }

  pruneCache();
  tokenCache.set(key, { user, expiresAt: now + CACHE_TTL_MS });
  if (isAdminUser(user)) {
    lastAdminToken = token;
  }
  return { valid: true, user };
}

function getLastAdminToken() {
  return lastAdminToken;
}

function invalidateTokenCache(token) {
  if (!token) return;
  if (token === lastAdminToken) lastAdminToken = '';
  tokenCache.delete(hashToken(token));
}

function extractBearerToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

async function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Vui lòng đăng nhập bằng tài khoản hotrogiaiphapso.info.' });
  }

  const check = await verifyToken(token);
  if (!check.valid) {
    return res.status(check.status || 401).json({ error: check.error });
  }

  req.user = check.user;
  req.authToken = token;
  return next();
}

module.exports = {
  callAuthApi,
  verifyToken,
  getLastAdminToken,
  invalidateTokenCache,
  isAdminUser,
  isPortalUserAllowed,
  isUserAllowed,
  extractBearerToken,
  requireAuth,
};
