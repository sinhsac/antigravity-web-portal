'use strict';

const crypto = require('crypto');

const BRIDGE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours max per run
const REVOKE_GRACE_MS = 60 * 1000;        // 60s grace after run ends

// Active run-scoped bridge tokens indexed by sha256(token)
const sessionsByHash = new Map();
const hashByRunId = new Map();

const ALLOWED_EXTENDED_METHODS = new Set([
  'get_system_info',
  'list_files',
  'read_file_preview',
  'write_file_content',
  'create_file',
  'mkdir_path',
  'rename_path',
  'delete_path',
  'search_files',
  'upload_file',
  'download_file',
  'read_file_chunk',
  'exec_shell',
  'camera_list',
  'camera_capture',
  'browser_open',
  'browser_fetch',
  'browser_eval',
  'browser_screenshot',
  'usb_otg_list',
  'usb_otg_request_permission',
  'usb_otg_send',
  'get_event_logs',
]);

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function pruneExpired() {
  const now = Date.now();
  for (const [h, sess] of sessionsByHash.entries()) {
    if (sess.expiresAt <= now) {
      sessionsByHash.delete(h);
      if (sess.runId && hashByRunId.get(sess.runId) === h) {
        hashByRunId.delete(sess.runId);
      }
    }
  }
}

function createBridgeSession({
  user,
  primaryAgentId,
  extendedAgent,
  extendedCwd = '',
  portalBaseUrl = 'https://myai.hotrogiaiphapso.info',
  runId = '',
}) {
  pruneExpired();
  const plainToken = `brg_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashToken(plainToken);
  const now = Date.now();
  const cleanCwd = String(extendedCwd || extendedAgent.defaultCwd || '').trim();
  const cleanBase = String(portalBaseUrl || 'https://myai.hotrogiaiphapso.info').replace(/\/+$/, '');
  const bridgeUrl = `${cleanBase}/api/bridge/extended`;

  const session = {
    tokenHash,
    ownerUserId: String(user.id || user.sub || user.username),
    ownerUsername: String(user.username || ''),
    primaryAgentId: String(primaryAgentId || 'local'),
    extendedAgentId: extendedAgent.agentId,
    extendedAgentName: extendedAgent.name,
    extendedPlatform: extendedAgent.platform || 'unknown',
    extendedCwd: cleanCwd,
    capabilities: Array.isArray(extendedAgent.capabilities) ? extendedAgent.capabilities : ['files'],
    runId: String(runId || ''),
    createdAt: new Date(now).toISOString(),
    expiresAt: now + BRIDGE_TTL_MS,
  };

  sessionsByHash.set(tokenHash, session);
  if (session.runId) {
    hashByRunId.set(session.runId, tokenHash);
  }

  return {
    token: plainToken,
    tokenHash,
    bridgeUrl,
    session,
    promptContext: buildExtendedPromptContext({
      bridgeUrl,
      token: plainToken,
      extendedAgent,
      extendedCwd: cleanCwd,
    }),
  };
}

function bindRunIdToBridge(tokenHash, runId) {
  const sess = sessionsByHash.get(tokenHash);
  if (!sess || !runId) return;
  sess.runId = String(runId);
  hashByRunId.set(sess.runId, tokenHash);
}

function revokeBridgeByRunId(runId) {
  if (!runId) return;
  const h = hashByRunId.get(String(runId));
  if (!h) return;
  hashByRunId.delete(String(runId));
  const sess = sessionsByHash.get(h);
  if (!sess) return;
  sess.expiresAt = Math.min(sess.expiresAt, Date.now() + REVOKE_GRACE_MS);
  setTimeout(() => {
    const cur = sessionsByHash.get(h);
    if (cur && cur.expiresAt <= Date.now()) {
      sessionsByHash.delete(h);
    }
  }, REVOKE_GRACE_MS + 1000).unref?.();
}

function verifyBridgeToken(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean.startsWith('brg_') || clean.length < 30) return null;
  pruneExpired();
  const h = hashToken(clean);
  const sess = sessionsByHash.get(h);
  if (!sess || sess.expiresAt <= Date.now()) {
    sessionsByHash.delete(h);
    return null;
  }
  return sess;
}

function isAllowedExtendedMethod(method) {
  return ALLOWED_EXTENDED_METHODS.has(String(method || '').trim());
}

function buildExtendedPromptContext({ bridgeUrl, token, extendedAgent, extendedCwd }) {
  const caps = Array.isArray(extendedAgent.capabilities) && extendedAgent.capabilities.length
    ? extendedAgent.capabilities.join(', ')
    : 'files, browser, camera, usb_otg, shell';
  const ver = [extendedAgent.agentVersion, extendedAgent.buildCommit ? `(${extendedAgent.buildCommit})` : ''].filter(Boolean).join(' ');

  return [
    '',
    '[EXTENDED AGENT WORKSPACE — LIÊN KẾT THỐNG NHẤT QUA MYAI SERVER]',
    `Thiết bị đích (Extended Agent B): ${extendedAgent.name} | OS: ${extendedAgent.platform || 'unknown'}${ver ? ` | Build: ${ver}` : ''}`,
    `Thư mục Workspace đang chọn trên thiết bị B: ${extendedCwd || '(mặc định của thiết bị B)'}`,
    `Capabilities hỗ trợ trên thiết bị B: ${caps}`,
    `Server Bridge Base URL: ${bridgeUrl}`,
    `Bridge Token (chỉ có hiệu lực trong phiên này, gắn header X-Bridge-Token): ${token}`,
    '',
    'CÁCH THAO TÁC TRỰC TIẾP TRÊN THIẾT BỊ B (dùng run_command gọi curl hoặc python urllib):',
    `1. Gọi RPC hợp nhất: POST ${bridgeUrl}/rpc`,
    `   Header: X-Bridge-Token: ${token}`,
    '   Body JSON: {"method": "<tên_method>", "params": {...}}',
    '   Các method hỗ trợ:',
    '   - Files/Workspace: get_system_info, list_files ({path}), read_file_preview ({path}), write_file_content ({path, content}), create_file ({dir, name, content}), mkdir_path ({dir, name}), rename_path ({oldPath, newPath}), delete_path ({path}), search_files ({dir, q})',
    '   - Browser trên B: browser_open ({url}), browser_fetch ({url, method, headers, body}), browser_eval ({script}), browser_screenshot ({url, dir})',
    '   - Camera trên B: camera_list ({}), camera_capture ({facing: "back"|"front", dir})',
    '   - USB OTG trên B: usb_otg_list ({}), usb_otg_request_permission ({deviceName}), usb_otg_send ({deviceName, dataText|dataHex, readTimeoutMs, baudRate})',
    '   - Shell trên B: exec_shell ({command, cwd})',
    `2. Kéo file / ảnh chụp từ B về máy hiện tại (để dùng read_file xem ảnh trực tiếp):`,
    `   curl -sS -H "X-Bridge-Token: ${token}" "${bridgeUrl}/download?path=<URL_ENCODED_PATH_ON_B>" -o /tmp/from_b_file`,
    `3. Đẩy file từ máy hiện tại lên Workspace trên B:`,
    `   POST ${bridgeUrl}/upload với JSON {"dir": "<dir_on_B>", "filename": "<name>", "dataBase64": "<base64>"}`,
    'QUY TẮC: Mọi thao tác đọc/ghi file, chụp ảnh camera, duyệt web, chạy lệnh OTG cho yêu cầu của người dùng trong lượt này phải hướng tới Workspace trên thiết bị B thông qua Server Bridge ở trên.',
  ].join('\n');
}

module.exports = {
  ALLOWED_EXTENDED_METHODS,
  createBridgeSession,
  bindRunIdToBridge,
  revokeBridgeByRunId,
  verifyBridgeToken,
  isAllowedExtendedMethod,
  buildExtendedPromptContext,
};
