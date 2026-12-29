'use strict';

const crypto = require('crypto');

const BRIDGE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours max per run
const REVOKE_GRACE_MS = 60 * 1000;        // 60s grace after run ends

// Active run-scoped bridge tokens indexed by sha256(token)
const sessionsByHash = new Map();
const hashByRunId = new Map();
// Active extended workspace selection per primaryAgentId (used by Streamable HTTP MCP server)
const activeContextByPrimary = new Map();

function setActiveExtendedContext(primaryAgentId, ctx) {
  const pid = String(primaryAgentId || '').trim();
  if (!pid) return;
  if (!ctx) {
    activeContextByPrimary.delete(pid);
    return;
  }
  if (ctx.disabled) {
    activeContextByPrimary.set(pid, {
      disabled: true,
      extendedAgentId: '',
      extendedCwd: '',
      updatedAt: Date.now(),
    });
    return;
  }
  if (!ctx.extendedAgentId) {
    activeContextByPrimary.delete(pid);
    return;
  }
  activeContextByPrimary.set(pid, {
    disabled: false,
    extendedAgentId: String(ctx.extendedAgentId).trim(),
    extendedCwd: String(ctx.extendedCwd || '').trim(),
    updatedAt: Date.now(),
  });
}

function getActiveExtendedContext(primaryAgentId) {
  const pid = String(primaryAgentId || '').trim();
  if (!pid) return null;
  const entry = activeContextByPrimary.get(pid);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > BRIDGE_TTL_MS) {
    activeContextByPrimary.delete(pid);
    return null;
  }
  return entry;
}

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
  'browser_list',
  'browser_open',
  'browser_navigate',
  'browser_get_content',
  'browser_action',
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

function buildExtendedPromptContext({ extendedAgent, extendedCwd }) {
  const caps = Array.isArray(extendedAgent.capabilities) && extendedAgent.capabilities.length
    ? extendedAgent.capabilities.join(', ')
    : 'files, browser, camera, usb_otg, shell';
  const ver = [extendedAgent.agentVersion, extendedAgent.buildCommit ? `(${extendedAgent.buildCommit})` : ''].filter(Boolean).join(' ');

  return [
    '',
    '[EXTENDED AGENT WORKSPACE — MCP NATIVE]',
    `Thiết bị đích (Extended Agent B): ${extendedAgent.name} (${extendedAgent.platform || 'unknown'}${ver ? ` • ${ver}` : ''}) | Workspace: ${extendedCwd || '(mặc định của B)'} | Tools: ${caps}.`,
    'Hãy sử dụng trực tiếp các MCP tools `extended_*` (`extended_status`, `extended_list_files`, `extended_read_file`, `extended_write_file`, `extended_file_ops`, `extended_camera_capture`, `extended_browser`, `extended_usb_otg`, `extended_shell`) để thao tác trực tiếp trên thiết bị B.',
  ].join('\n');
}

module.exports = {
  ALLOWED_EXTENDED_METHODS,
  setActiveExtendedContext,
  getActiveExtendedContext,
  createBridgeSession,
  bindRunIdToBridge,
  revokeBridgeByRunId,
  verifyBridgeToken,
  isAllowedExtendedMethod,
  buildExtendedPromptContext,
};
