'use strict';

const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const config = require('./config');
const agentKeyStore = require('./agentKeyStore');
const notifyService = require('./notifyService');

const MAX_BUFFERED_EVENTS = 8000;
const RECENT_RUN_TTL_MS = 90 * 1000;
const DISCONNECT_GRACE_MS = 10 * 60 * 1000; // Keep remote runs alive for 10 min while PC auto-reconnects
const MAX_EVENT_LOG = 300;
const HANDSHAKE_TIMEOUT_MS = 12000;
const HEARTBEAT_STALE_MS = 65000;

// Connected remote agents indexed by agentId (e.g. "remote:<keyId>")
const connectedAgents = new Map();
// Active & recently finished remote chat runs indexed by runId (decoupled from browser SSE)
const remoteRuns = new Map();
const recentRemoteRuns = new Map();
// Active remote PTY terminal sessions indexed by sessionId
const remotePtySessions = new Map();
// Run completion hooks (for Prompt Queue & Scheduled Cron)
const runFinishedHooks = new Set();
// Extended Agent connect/disconnect hooks (for dynamic MCP enable/disable)
const extendedBindingHooks = new Set();

function onExtendedBindingChanged(fn) {
  extendedBindingHooks.add(fn);
}

function notifyExtendedBindingChange(parentAgentId, enabled) {
  const pid = String(parentAgentId || '').trim();
  if (!pid) return;
  for (const fn of extendedBindingHooks) {
    try {
      fn({ parentAgentId: pid, enabled: Boolean(enabled) });
    } catch {
      // ignore
    }
  }
}

function sendControlMessage(agentId, msg) {
  const agent = connectedAgents.get(agentId);
  if (!agent) return false;
  return safeSend(agent.ws, msg);
}
// Rolling server-side event log for remote agents
const eventLogs = [];

// Track debounced offline notifications so brief <15s Wi-Fi blips never spam Telegram
const offlineNotifyTimers = new Map();

function recordEvent({ level = 'info', agentId = null, agentName = '', ownerUserId = null, ownerUsername = '', action = '', message = '' }) {
  eventLogs.unshift({
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    level,
    agentId,
    agentName,
    ownerUserId,
    ownerUsername,
    action,
    message,
  });
  if (eventLogs.length > MAX_EVENT_LOG) {
    eventLogs.length = MAX_EVENT_LOG;
  }
}

function getEventsForUser(user, { agentId = '', limit = 100 } = {}) {
  const uid = String(user.id || user.sub || user.username);
  const filtered = eventLogs.filter((e) => {
    if (!e.ownerUserId && !e.ownerUsername) return false;
    if (e.ownerUserId !== uid && e.ownerUsername !== user.username) return false;
    if (agentId && e.agentId !== agentId) return false;
    return true;
  });
  return filtered.slice(0, Math.min(Math.max(Number(limit) || 100, 1), MAX_EVENT_LOG));
}

function safeSend(ws, obj) {
  if (!ws || ws.readyState !== 1) return false;
  try {
    ws.send(JSON.stringify(obj));
    return true;
  } catch {
    return false;
  }
}

function emitRemoteRunEvent(runState, eventName, payload) {
  const entry = {
    seq: ++runState.seq,
    event: eventName,
    payload,
  };
  if (
    runState.events.length < MAX_BUFFERED_EVENTS ||
    eventName === 'done' ||
    eventName === 'result' ||
    eventName === 'error' ||
    eventName === 'media_guard_warning' ||
    eventName === 'media_guard_diag'
  ) {
    runState.events.push(entry);
  }
  for (const listener of runState.subscribers) {
    try {
      listener(entry);
    } catch {
      // ignore broken subscriber
    }
  }
}

function finalizeRemoteRun(runState, donePayload) {
  if (runState.finished) return;
  runState.finished = true;
  if (runState.graceTimer) {
    clearTimeout(runState.graceTimer);
    runState.graceTimer = null;
  }
  runState.lastStatusText = donePayload?.aborted ? 'Đã dừng' : 'Hoàn tất';
  remoteRuns.delete(runState.runId);
  recentRemoteRuns.set(runState.runId, runState);
  setTimeout(() => recentRemoteRuns.delete(runState.runId), RECENT_RUN_TTL_MS).unref?.();
  emitRemoteRunEvent(runState, 'done', donePayload || { runId: runState.runId, conversationId: runState.conversationId, exitCode: 0, aborted: false });
  runState.subscribers.clear();
  for (const hook of runFinishedHooks) {
    try {
      hook({
        agentId: runState.agentId,
        runId: runState.runId,
        conversationId: runState.conversationId,
        aborted: Boolean(donePayload?.aborted || runState.aborted),
        exitCode: donePayload?.exitCode ?? 0,
        finalResponse: runState.finalResponse || '',
      });
    } catch {
      // ignore
    }
  }
}

function onRemoteRunFinished(fn) {
  runFinishedHooks.add(fn);
}

function findRemoteRun(agentId, runIdOrConvId) {
  if (!runIdOrConvId) return null;
  const checkMap = (map) => {
    if (map.has(runIdOrConvId)) {
      const r = map.get(runIdOrConvId);
      if (!agentId || r.agentId === agentId) return r;
    }
    for (const r of map.values()) {
      if (r.conversationId === runIdOrConvId && (!agentId || r.agentId === agentId)) {
        return r;
      }
    }
    return null;
  };
  return checkMap(remoteRuns) || checkMap(recentRemoteRuns);
}

function subscribeToRemoteRun(agentId, runIdOrConvId, listener) {
  const run = findRemoteRun(agentId, runIdOrConvId);
  if (!run) return null;
  for (const entry of run.events) {
    try {
      listener(entry);
    } catch {
      return { run, unsubscribe: () => {} };
    }
  }
  if (run.finished) {
    return { run, unsubscribe: () => {} };
  }
  run.subscribers.add(listener);
  return {
    run,
    unsubscribe: () => run.subscribers.delete(listener),
  };
}

function listActiveRemoteRuns(agentId = null) {
  const out = [];
  for (const r of remoteRuns.values()) {
    if (agentId && r.agentId !== agentId) continue;
    out.push({
      runId: r.runId,
      agentId: r.agentId,
      conversationId: r.conversationId,
      promptPreview: String(r.prompt || '').slice(0, 80),
      cwd: r.cwd,
      model: r.model,
      startedAt: r.startedAt,
      lastStatusText: r.lastStatusText,
      subscriberCount: r.subscribers.size,
    });
  }
  return out;
}

function canUserAccessAgent(agent, user) {
  if (!agent || !user) return false;
  const uid = String(user.id || user.sub || user.username);
  return agent.ownerUserId === uid || agent.ownerUsername === user.username;
}

function getAgentForUser(agentId, user) {
  const agent = connectedAgents.get(agentId);
  if (!agent) return null;
  if (!canUserAccessAgent(agent, user)) return null;
  return agent;
}

function findExtendedAgentForMcp({ parentAgentId, ownerUserId = null, ownerUsername = null, allowAdminLocal = false }) {
  const pid = String(parentAgentId || '').trim();
  let exactMatch = null;
  let fallbackOwnerExt = null;
  let fallbackCount = 0;

  for (const agent of connectedAgents.values()) {
    if (agent.agentType !== 'extended') continue;
    const ownerOk = allowAdminLocal
      ? agent.ownerRole === 'admin'
      : (ownerUserId && agent.ownerUserId === ownerUserId) || (ownerUsername && agent.ownerUsername === ownerUsername);
    if (!ownerOk) continue;

    if (pid && agent.parentAgentId === pid) {
      if (!exactMatch || String(agent.connectedAt || '') > String(exactMatch.connectedAt || '')) {
        exactMatch = agent;
      }
    }
    fallbackCount++;
    if (!fallbackOwnerExt || String(agent.connectedAt || '') > String(fallbackOwnerExt.connectedAt || '')) {
      fallbackOwnerExt = agent;
    }
  }
  if (exactMatch) return exactMatch;
  if (fallbackCount === 1) return fallbackOwnerExt;
  return null;
}

function getExtendedAgentForParent(parentAgentId, user) {
  const pid = String(parentAgentId || '').trim();
  if (!pid || !user) return null;
  let best = null;
  for (const agent of connectedAgents.values()) {
    if (agent.agentType !== 'extended') continue;
    if (agent.parentAgentId !== pid) continue;
    if (!canUserAccessAgent(agent, user)) continue;
    if (!best || String(agent.connectedAt || '') > String(best.connectedAt || '')) {
      best = agent;
    }
  }
  return best;
}

function summarizeAttachedExtended(extAgent) {
  if (!extAgent) return null;
  return {
    id: extAgent.agentId,
    keyId: extAgent.keyId,
    name: extAgent.name,
    hostname: extAgent.hostname,
    platform: extAgent.platform,
    defaultCwd: extAgent.defaultCwd,
    agentVersion: extAgent.agentVersion || '',
    buildCommit: extAgent.buildCommit || '',
    capabilities: Array.isArray(extAgent.capabilities) ? extAgent.capabilities : [],
    online: true,
    metrics: extAgent.metrics || null,
  };
}

function listAgentsForUser(user) {
  const keys = agentKeyStore.listKeysForUser(user);
  const result = [];
  const seenKeyIds = new Set();

  for (const agent of connectedAgents.values()) {
    if (!canUserAccessAgent(agent, user)) continue;
    seenKeyIds.add(agent.keyId);
    const attachedExt = agent.agentType !== 'extended' ? getExtendedAgentForParent(agent.agentId, user) : null;
    result.push({
      id: agent.agentId,
      keyId: agent.keyId,
      name: agent.name,
      hostname: agent.hostname,
      platform: agent.platform,
      arch: agent.arch,
      osRelease: agent.osRelease,
      user: agent.osUser,
      defaultCwd: agent.defaultCwd,
      agentVersion: agent.agentVersion || '',
      buildCommit: agent.buildCommit || '',
      agentType: agent.agentType || 'primary',
      parentAgentId: agent.parentAgentId || '',
      attachedExtended: summarizeAttachedExtended(attachedExt),
      capabilities: Array.isArray(agent.capabilities) ? agent.capabilities : [],
      agyVersion: agent.agyVersion,
      ownerUsername: agent.ownerUsername,
      online: true,
      connectedAt: agent.connectedAt,
      lastHeartbeatAt: agent.lastHeartbeatAt,
      activeRuns: listActiveRemoteRuns(agent.agentId).length,
      metrics: agent.metrics || null,
    });
  }

  // Also include paired-but-currently-offline keys that have connected before
  for (const k of keys) {
    if (seenKeyIds.has(k.id)) continue;
    if (!k.lastAgentInfo) continue;
    result.push({
      id: k.lastAgentInfo.agentId || `remote:${k.id}`,
      keyId: k.id,
      name: k.name || k.lastAgentInfo.name || k.lastAgentInfo.hostname || 'PC Agent',
      hostname: k.lastAgentInfo.hostname || '',
      platform: k.lastAgentInfo.platform || 'unknown',
      arch: k.lastAgentInfo.arch || '',
      osRelease: '',
      user: k.lastAgentInfo.user || '',
      defaultCwd: k.lastAgentInfo.defaultCwd || '',
      agentVersion: k.lastAgentInfo.agentVersion || '',
      buildCommit: k.lastAgentInfo.buildCommit || '',
      agentType: k.lastAgentInfo.agentType || k.agentType || 'primary',
      parentAgentId: k.lastAgentInfo.parentAgentId || k.parentAgentId || '',
      attachedExtended: null,
      capabilities: Array.isArray(k.lastAgentInfo.capabilities) ? k.lastAgentInfo.capabilities : [],
      agyVersion: '',
      ownerUsername: k.ownerUsername,
      online: false,
      connectedAt: null,
      lastHeartbeatAt: k.lastUsedAt,
      activeRuns: 0,
      metrics: null,
    });
  }

  result.sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
  return result;
}

function callRpc(agentId, method, params = {}, timeoutMs = 45000) {
  const agent = connectedAgents.get(agentId);
  if (!agent || agent.ws.readyState !== 1) {
    const err = new Error('PC Agent hiện đang offline hoặc đã mất kết nối.');
    err.statusCode = 503;
    return Promise.reject(err);
  }

  const reqId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      agent.pendingRpcs.delete(reqId);
      const err = new Error(`PC Agent "${agent.name}" không phản hồi sau ${Math.round(timeoutMs / 1000)}s (${method}).`);
      err.statusCode = 504;
      reject(err);
    }, timeoutMs);

    agent.pendingRpcs.set(reqId, {
      resolve: (data) => {
        clearTimeout(timer);
        resolve(data);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });

    const sent = safeSend(agent.ws, {
      type: 'rpc_req',
      reqId,
      method,
      params,
    });
    if (!sent) {
      clearTimeout(timer);
      agent.pendingRpcs.delete(reqId);
      const err = new Error('Không gửi được lệnh tới PC Agent (socket đã đóng).');
      err.statusCode = 503;
      reject(err);
    }
  });
}

async function startRemoteChatRun(agentId, options) {
  const agent = connectedAgents.get(agentId);
  if (!agent || agent.ws.readyState !== 1) {
    const err = new Error('PC Agent hiện đang offline.');
    err.statusCode = 503;
    throw err;
  }

  const conversationId = options.conversationId || null;

  // Clear any active runs already marked aborted/stale for this conversation before starting a new turn
  if (conversationId) {
    for (const r of Array.from(remoteRuns.values())) {
      if (r.agentId === agentId && r.conversationId === conversationId) {
        if (r.aborted || r.interrupted) {
          finalizeRemoteRun(r, {
            runId: r.runId,
            conversationId: r.conversationId,
            exitCode: 130,
            aborted: true,
          });
        } else {
          const err = new Error('Cuộc trò chuyện này đang chạy một lượt khác trên PC Agent. Hãy bấm Dừng (■) trước khi gửi lượt mới.');
          err.statusCode = 409;
          throw err;
        }
      }
    }
  }

  const runId = crypto.randomUUID();
  const runState = {
    runId,
    agentId,
    prompt: String(options.prompt || ''),
    conversationId: options.conversationId || null,
    cwd: options.cwd || agent.defaultCwd || '',
    model: options.model || '',
    startedAt: new Date().toISOString(),
    lastStatusText: `Đang gửi tới ${agent.name}...`,
    aborted: false,
    finished: false,
    seq: 0,
    lastPcSeq: 0,
    graceTimer: null,
    events: [],
    subscribers: new Set(),
  };

  remoteRuns.set(runId, runState);
  emitRemoteRunEvent(runState, 'run_started', {
    runId,
    agentId,
    conversationId: runState.conversationId,
    prompt: runState.prompt,
    model: runState.model,
    cwd: runState.cwd,
    startedAt: runState.startedAt,
  });

  try {
    const res = await callRpc(
      agentId,
      'start_chat_run',
      {
        runId,
        prompt: runState.prompt,
        conversationId: runState.conversationId || '',
        model: options.model || '',
        mode: options.mode || 'dangerously-skip-permissions',
        effort: options.effort || '',
        cwd: options.cwd || '',
        disableSlashCommands: Boolean(options.disableSlashCommands),
      },
      20000
    );

    if (res?.conversationId) {
      runState.conversationId = res.conversationId;
    }
    recordEvent({
      level: 'info',
      agentId,
      agentName: agent.name,
      ownerUserId: agent.ownerUserId,
      ownerUsername: agent.ownerUsername,
      action: 'chat_start',
      message: `Bắt đầu chat: "${runState.prompt.slice(0, 70)}"`,
    });
    return runState;
  } catch (err) {
    emitRemoteRunEvent(runState, 'error', { error: err.message });
    finalizeRemoteRun(runState, {
      runId,
      conversationId: runState.conversationId,
      exitCode: 1,
      aborted: false,
      stderr: err.message,
    });
    throw err;
  }
}

async function stopRemoteRun(agentId, { runId, conversationId } = {}) {
  const matched = [];
  for (const r of remoteRuns.values()) {
    if (agentId && r.agentId !== agentId) continue;
    if ((runId && r.runId === runId) || (conversationId && r.conversationId === conversationId)) {
      matched.push(r);
    }
  }
  for (const r of matched) {
    r.aborted = true;
  }

  let rpcStopped = false;
  try {
    const res = await callRpc(
      agentId,
      'stop_chat_run',
      {
        runId: runId || matched[0]?.runId || '',
        conversationId: conversationId || matched[0]?.conversationId || '',
      },
      6000
    );
    rpcStopped = Boolean(res?.stopped);
  } catch {
    rpcStopped = false;
  }

  if (!rpcStopped) {
    // PC Agent is either offline OR the process already exited/interrupted on PC — purge zombie immediately!
    for (const r of matched) {
      finalizeRemoteRun(r, {
        runId: r.runId,
        conversationId: r.conversationId,
        exitCode: 130,
        aborted: true,
      });
    }
    return matched.length > 0;
  }

  // Even when PC confirmed SIGTERM, guarantee server state unlocks within 2.5s if done frame is delayed
  for (const r of matched) {
    setTimeout(() => {
      if (!r.finished) {
        finalizeRemoteRun(r, {
          runId: r.runId,
          conversationId: r.conversationId,
          exitCode: 130,
          aborted: true,
        });
      }
    }, 2500).unref?.();
  }
  return true;
}

function disconnectAgentsByKeyId(keyId) {
  let count = 0;
  for (const agent of connectedAgents.values()) {
    if (agent.keyId === keyId) {
      safeSend(agent.ws, { type: 'auth_error', error: 'Agent Key đã bị thu hồi từ Web Portal.' });
      try {
        agent.ws.close(4003, 'Key revoked');
      } catch {
        // ignore
      }
      count++;
    }
  }
  return count;
}

function handleAgentMessage(agent, msg) {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'heartbeat') {
    agent.lastHeartbeatAt = new Date().toISOString();
    agent.lastHeartbeatMs = Date.now();
    if (msg.metrics) agent.metrics = msg.metrics;
    return;
  }

  if (msg.type === 'rpc_res' && msg.reqId) {
    const pending = agent.pendingRpcs.get(msg.reqId);
    if (!pending) return;
    agent.pendingRpcs.delete(msg.reqId);
    if (msg.ok) {
      pending.resolve(msg.data);
    } else {
      const err = new Error(msg.error || 'Lỗi từ PC Agent.');
      err.statusCode = msg.statusCode || 500;
      pending.reject(err);
    }
    return;
  }

  if (msg.type === 'run_event' && msg.runId) {
    const runState = remoteRuns.get(msg.runId);
    if (!runState || runState.agentId !== agent.agentId) return;

    // Deduplicate replayed events after seamless PC Agent reconnect
    if (typeof msg.seq === 'number' && msg.seq > 0) {
      if (msg.seq <= runState.lastPcSeq) return;
      runState.lastPcSeq = msg.seq;
    }

    if (runState.graceTimer) {
      clearTimeout(runState.graceTimer);
      runState.graceTimer = null;
    }

    const eventName = msg.event || 'agy_event';
    const payload = msg.payload || {};

    const cid =
      payload.conversation_id ||
      payload.step_update?.conversation_id ||
      payload.result?.conversation_id ||
      payload.conversationId;
    if (cid && !runState.conversationId) {
      runState.conversationId = cid;
    }

    if (eventName === 'init') {
      runState.lastStatusText = `${agent.name}: AGY đang xử lý...`;
    } else if (eventName === 'step_update' && payload.step_update) {
      const su = payload.step_update;
      if (su.step_type === 'tool') {
        runState.lastStatusText = `${agent.name}: ${su.state === 'DONE' ? 'xong' : 'đang chạy'} ${su.tool_name || 'tool'}`;
      } else if (su.step_type === 'agent_response') {
        if (su.thinking_delta) runState.lastStatusText = `${agent.name}: đang suy luận...`;
        if (su.text_delta) runState.lastStatusText = `${agent.name}: đang trả lời...`;
      }
    }

    if (eventName === 'result' && payload.result) {
      if (payload.result.response) {
        runState.finalResponse = String(payload.result.response);
      }
      const rStatus = String(payload.result.status || '').toUpperCase();
      if (rStatus === 'INTERRUPTED' || rStatus === 'CANCELLED') {
        runState.interrupted = true;
      }
      // Safety watchdog: once AGY emits final 'result', guarantee run finalizes within 4s even if 'done' is dropped
      setTimeout(() => {
        if (!runState.finished) {
          finalizeRemoteRun(runState, {
            runId: runState.runId,
            conversationId: runState.conversationId,
            exitCode: runState.interrupted ? 130 : 0,
            aborted: Boolean(runState.aborted),
            interrupted: Boolean(runState.interrupted),
          });
        }
      }, 4000).unref?.();
    }

    if (eventName === 'done') {
      recordEvent({
        level: payload.exitCode === 0 ? 'info' : 'warn',
        agentId: agent.agentId,
        agentName: agent.name,
        ownerUserId: agent.ownerUserId,
        ownerUsername: agent.ownerUsername,
        action: 'chat_done',
        message: `Kết thúc phiên chat (exit ${payload.exitCode ?? 0}${payload.aborted ? ', đã dừng' : ''})`,
      });
      const durationSec = (Date.now() - new Date(runState.startedAt).getTime()) / 1000;
      if (agent.ownerRole === 'admin') {
        notifyService.notifyRunFinished({
          agentName: agent.name,
          conversationId: runState.conversationId,
          prompt: runState.prompt,
          responsePreview: runState.finalResponse || payload.stderr || '',
          exitCode: payload.exitCode,
          aborted: payload.aborted,
          durationSec,
        });
      }
      finalizeRemoteRun(runState, payload);
      return;
    }

    emitRemoteRunEvent(runState, eventName, payload);
    return;
  }

  if (msg.type === 'pty_event' && msg.sessionId) {
    const sess = remotePtySessions.get(msg.sessionId);
    if (!sess || sess.agentId !== agent.agentId) return;
    const entry = { event: msg.event || 'output', payload: msg.payload || {} };
    sess.history.push(entry);
    if (sess.history.length > 250) sess.history.shift();
    for (const fn of sess.subscribers) {
      try {
        fn(entry);
      } catch {
        // ignore
      }
    }
    if (msg.event === 'exit') {
      sess.closed = true;
      remotePtySessions.delete(msg.sessionId);
      sess.subscribers.clear();
    }
    return;
  }

  if (msg.type === 'event_log' && msg.entry) {
    recordEvent({
      level: msg.entry.level || 'info',
      agentId: agent.agentId,
      agentName: agent.name,
      ownerUserId: agent.ownerUserId,
      ownerUsername: agent.ownerUsername,
      action: msg.entry.action || 'agent_log',
      message: String(msg.entry.message || '').slice(0, 300),
    });
  }
}

function attachWebSocketServer(httpServer) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 24 * 1024 * 1024,
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/agent/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    const remoteIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';
    let authedAgent = null;

    const handshakeTimer = setTimeout(() => {
      if (!authedAgent) {
        safeSend(ws, { type: 'auth_error', error: 'Handshake timeout (chưa gửi gói tin hello).' });
        ws.close(4000, 'Handshake timeout');
      }
    }, HANDSHAKE_TIMEOUT_MS);

    ws.on('message', (rawBuf) => {
      let msg;
      try {
        msg = JSON.parse(rawBuf.toString('utf8'));
      } catch {
        return;
      }

      if (!authedAgent) {
        if (msg.type !== 'hello') {
          safeSend(ws, { type: 'auth_error', error: 'Gói tin đầu tiên phải là hello.' });
          ws.close(4001, 'Expected hello');
          return;
        }

        const keyRec = agentKeyStore.verifyPlainKey(msg.agentKey);
        if (!keyRec) {
          recordEvent({
            level: 'warn',
            action: 'auth_failed',
            message: `Agent từ ${remoteIp} gửi Agent Key không hợp lệ hoặc đã bị thu hồi.`,
          });
          safeSend(ws, { type: 'auth_error', error: 'Agent Key không hợp lệ hoặc đã bị thu hồi.' });
          ws.close(4001, 'Invalid key');
          return;
        }

        // Respect ALLOW_REMOTE_USERS flag if owner is non-admin
        if (!config.allowRemoteUsers && keyRec.ownerRole !== 'admin') {
          safeSend(ws, { type: 'auth_error', error: 'Hệ thống đang bật chế độ chỉ cho phép admin.' });
          ws.close(4003, 'Admin only');
          return;
        }

        clearTimeout(handshakeTimer);
        const agentId = `remote:${keyRec.id}`;

        // Replace any stale connection for this exact key
        const prev = connectedAgents.get(agentId);
        if (prev && prev.ws !== ws) {
          try {
            prev.ws.close(4002, 'Replaced by newer connection');
          } catch {
            // ignore
          }
        }

        const rawType = String(msg.agentType || keyRec.agentType || '').trim().toLowerCase();
        const agentType = rawType === 'extended' ? 'extended' : 'primary';
        const parentAgentId = agentType === 'extended'
          ? String(msg.parentAgentId || keyRec.parentAgentId || '').trim().slice(0, 120)
          : '';
        const defaultCaps = agentType === 'extended' ? ['files'] : ['agy', 'files', 'shell'];
        const capabilities = Array.isArray(msg.capabilities)
          ? msg.capabilities.map((c) => String(c || '').trim().toLowerCase()).filter(Boolean).slice(0, 20)
          : defaultCaps;

        authedAgent = {
          agentId,
          keyId: keyRec.id,
          ownerUserId: keyRec.ownerUserId,
          ownerUsername: keyRec.ownerUsername,
          ownerRole: keyRec.ownerRole,
          agentType,
          parentAgentId,
          capabilities,
          name: String(msg.name || keyRec.name || msg.hostname || (agentType === 'extended' ? 'Extended Agent' : 'PC Agent')).slice(0, 80),
          hostname: String(msg.hostname || 'unknown').slice(0, 80),
          platform: String(msg.platform || 'unknown').slice(0, 32),
          arch: String(msg.arch || '').slice(0, 24),
          osRelease: String(msg.osRelease || '').slice(0, 64),
          osUser: String(msg.user || '').slice(0, 64),
          defaultCwd: String(msg.defaultCwd || '').slice(0, 260),
          agentVersion: String(msg.agentVersion || '').slice(0, 32),
          buildCommit: String(msg.buildCommit || '').slice(0, 24),
          agyVersion: String(msg.agyVersion || '').slice(0, 64),
          remoteIp: String(remoteIp),
          connectedAt: new Date().toISOString(),
          lastHeartbeatAt: new Date().toISOString(),
          lastHeartbeatMs: Date.now(),
          metrics: msg.metrics || null,
          ws,
          pendingRpcs: new Map(),
        };

        connectedAgents.set(agentId, authedAgent);
        agentKeyStore.updateKeyAgentInfo(keyRec.id, authedAgent);

        // Cancel pending offline alert if PC reconnected within 15s, else notify back online
        if (offlineNotifyTimers.has(agentId)) {
          clearTimeout(offlineNotifyTimers.get(agentId));
          offlineNotifyTimers.delete(agentId);
        } else if (authedAgent.ownerRole === 'admin') {
          notifyService.notifyAgentStatus({
            agentName: authedAgent.name,
            online: true,
            detail: `${authedAgent.platform}/${authedAgent.hostname} (${authedAgent.remoteIp})`,
          });
        }

        // Reconcile active server runs against PC Agent's reported runs (prevents zombie runs after PC restart / interrupt!)
        const pcRunsMap = new Map();
        if (Array.isArray(msg.activeRuns)) {
          for (const pr of msg.activeRuns) {
            if (pr && pr.runId) pcRunsMap.set(String(pr.runId), pr);
          }
        }

        const activeRunSeqs = {};
        for (const run of Array.from(remoteRuns.values())) {
          if (run.agentId !== agentId) continue;
          const pcEntry = pcRunsMap.get(run.runId);

          if (!pcEntry) {
            // PC Agent restarted or lost this run (interrupted!) — finalize immediately so UI never hangs!
            emitRemoteRunEvent(run, 'error', {
              error: `Tiến trình AGY trên "${authedAgent.name}" đã bị ngắt khi Agent khởi động lại (Interrupted). Bạn có thể gửi tiếp tin nhắn mới.`,
            });
            finalizeRemoteRun(run, {
              runId: run.runId,
              conversationId: run.conversationId,
              exitCode: 130,
              aborted: true,
              interrupted: true,
              stderr: 'Agent restarted / run interrupted',
            });
            continue;
          }

          activeRunSeqs[run.runId] = run.lastPcSeq || 0;
          if (run.graceTimer) {
            clearTimeout(run.graceTimer);
            run.graceTimer = null;
          }

          if (pcEntry.finished) {
            // Run finished while offline; PC is about to replay events including 'done'. Force-finalize in 4s if replay misses 'done'.
            setTimeout(() => {
              if (!run.finished) {
                finalizeRemoteRun(run, {
                  runId: run.runId,
                  conversationId: run.conversationId,
                  exitCode: 0,
                  aborted: Boolean(run.aborted),
                });
              }
            }, 4000).unref?.();
          } else {
            run.lastStatusText = `${authedAgent.name}: đã kết nối lại, tiếp tục nhận tiến trình...`;
            emitRemoteRunEvent(run, 'agent_reconnected', {
              agentId,
              agentName: authedAgent.name,
              message: `PC Agent "${authedAgent.name}" đã kết nối lại — đang đồng bộ tiếp tiến trình AGY.`,
            });
          }
        }

        if (Array.isArray(msg.activeRuns)) {
          for (const pcRun of msg.activeRuns) {
            if (!pcRun || !pcRun.runId || pcRun.finished) continue;
            if (remoteRuns.has(pcRun.runId)) continue;
            // Re-hydrate active run (e.g. after server restart while AGY kept running on PC!)
            const rehydrated = {
              runId: String(pcRun.runId),
              agentId,
              prompt: String(pcRun.prompt || 'Đang chạy trên PC...'),
              conversationId: pcRun.conversationId || null,
              cwd: String(pcRun.cwd || authedAgent.defaultCwd || ''),
              model: String(pcRun.model || ''),
              startedAt: pcRun.startedAt || new Date().toISOString(),
              lastStatusText: `${authedAgent.name}: đang chạy AGY (đã tự nối lại)...`,
              aborted: false,
              finished: false,
              seq: 0,
              lastPcSeq: 0,
              graceTimer: null,
              events: [],
              subscribers: new Set(),
            };
            remoteRuns.set(rehydrated.runId, rehydrated);
            emitRemoteRunEvent(rehydrated, 'run_started', {
              runId: rehydrated.runId,
              agentId,
              conversationId: rehydrated.conversationId,
              prompt: rehydrated.prompt,
              model: rehydrated.model,
              cwd: rehydrated.cwd,
              startedAt: rehydrated.startedAt,
            });
            activeRunSeqs[rehydrated.runId] = 0;
          }
        }

        safeSend(ws, {
          type: 'welcome',
          agentId,
          keyId: keyRec.id,
          keyName: keyRec.name,
          ownerUsername: keyRec.ownerUsername,
          serverTime: new Date().toISOString(),
          activeRunSeqs,
        });

        // Dynamic MCP lifecycle sync:
        // - If Extended Agent B connected -> enable MCP on its bound Primary Agent A
        // - If Primary Agent A connected -> push current MCP enabled/disabled state based on whether an Extended Agent B is online for it
        if (authedAgent.agentType === 'extended' && authedAgent.parentAgentId) {
          notifyExtendedBindingChange(authedAgent.parentAgentId, true);
        } else if (authedAgent.agentType !== 'extended') {
          const boundExt = findExtendedAgentForMcp({
            parentAgentId: authedAgent.agentId,
            ownerUserId: authedAgent.ownerUserId,
            ownerUsername: authedAgent.ownerUsername,
            allowAdminLocal: false,
          });
          notifyExtendedBindingChange(authedAgent.agentId, Boolean(boundExt));
        }

        recordEvent({
          level: 'info',
          agentId,
          agentName: authedAgent.name,
          ownerUserId: authedAgent.ownerUserId,
          ownerUsername: authedAgent.ownerUsername,
          action: 'connected',
          message: `PC Agent "${authedAgent.name}" (${authedAgent.platform}/${authedAgent.hostname}) đã kết nối từ ${remoteIp}${Object.keys(activeRunSeqs).length ? ` (đồng bộ ${Object.keys(activeRunSeqs).length} phiên đang chạy)` : ''}`,
        });
        return;
      }

      handleAgentMessage(authedAgent, msg);
    });

    ws.on('close', (code) => {
      clearTimeout(handshakeTimer);
      if (!authedAgent) return;

      const isCurrentSocket = connectedAgents.get(authedAgent.agentId)?.ws === ws;
      if (isCurrentSocket) {
        connectedAgents.delete(authedAgent.agentId);
        // If this was an Extended Agent B, check if its Primary Agent A still has any online Extended Agent B
        if (authedAgent.agentType === 'extended' && authedAgent.parentAgentId) {
          const stillHasExt = findExtendedAgentForMcp({
            parentAgentId: authedAgent.parentAgentId,
            ownerUserId: authedAgent.ownerUserId,
            ownerUsername: authedAgent.ownerUsername,
            allowAdminLocal: authedAgent.parentAgentId === 'local' && authedAgent.ownerRole === 'admin',
          });
          if (!stillHasExt) {
            notifyExtendedBindingChange(authedAgent.parentAgentId, false);
          }
        }
      }

      // Reject in-flight synchronous RPCs on this dropped socket
      for (const pending of authedAgent.pendingRpcs.values()) {
        const err = new Error(`PC Agent "${authedAgent.name}" tạm ngắt kết nối.`);
        err.statusCode = 503;
        pending.reject(err);
      }
      authedAgent.pendingRpcs.clear();

      // Close any open interactive PTY terminal sessions for this dropped socket
      if (isCurrentSocket) {
        for (const [sid, sess] of remotePtySessions.entries()) {
          if (sess.agentId !== authedAgent.agentId) continue;
          const exitEntry = { event: 'exit', payload: { exitCode: -1, reason: 'Agent disconnected' } };
          for (const fn of sess.subscribers) {
            try {
              fn(exitEntry);
            } catch {
              // ignore
            }
          }
          sess.closed = true;
          sess.subscribers.clear();
          remotePtySessions.delete(sid);
        }
      }

      // IMPORTANT: Only put active remote runs into reconnect grace period (DO NOT kill/fail them!).
      // AGY continues running undisturbed on the PC and will replay all missed events on auto-reconnect.
      if (isCurrentSocket) {
        for (const run of remoteRuns.values()) {
          if (run.agentId !== authedAgent.agentId || run.finished) continue;
          run.lastStatusText = `PC "${authedAgent.name}" tạm mất kết nối — đang chờ tự nối lại (AGY vẫn chạy)...`;
          emitRemoteRunEvent(run, 'agent_reconnecting', {
            agentId: authedAgent.agentId,
            agentName: authedAgent.name,
            message: `PC Agent "${authedAgent.name}" tạm mất kết nối, đang tự nối lại — AGY vẫn tiếp tục chạy trên PC.`,
          });
          if (run.graceTimer) clearTimeout(run.graceTimer);
          run.graceTimer = setTimeout(() => {
            if (!run.finished && !connectedAgents.has(authedAgent.agentId)) {
              emitRemoteRunEvent(run, 'error', {
                error: `PC Agent "${authedAgent.name}" không kết nối lại sau ${Math.round(DISCONNECT_GRACE_MS / 60000)} phút.`,
              });
              finalizeRemoteRun(run, {
                runId: run.runId,
                conversationId: run.conversationId,
                exitCode: 1,
                aborted: false,
                stderr: 'Agent reconnect grace timeout',
              });
            }
          }, DISCONNECT_GRACE_MS);
          run.graceTimer.unref?.();
        }
      }

      recordEvent({
        level: 'warn',
        agentId: authedAgent.agentId,
        agentName: authedAgent.name,
        ownerUserId: authedAgent.ownerUserId,
        ownerUsername: authedAgent.ownerUsername,
        action: 'disconnected',
        message: `PC Agent "${authedAgent.name}" tạm ngắt kết nối (code ${code}) — chờ tự động kết nối lại`,
      });

      if (isCurrentSocket && authedAgent.ownerRole === 'admin') {
        const aid = authedAgent.agentId;
        const aname = authedAgent.name;
        const t = setTimeout(() => {
          offlineNotifyTimers.delete(aid);
          if (!connectedAgents.has(aid)) {
            notifyService.notifyAgentStatus({
              agentName: aname,
              online: false,
              detail: `Chưa kết nối lại sau 15 giây (code ${code})`,
            });
          }
        }, 15000);
        t.unref?.();
        offlineNotifyTimers.set(aid, t);
      }
    });

    ws.on('error', () => {
      // handled in close
    });
  });

  // Periodic stale-socket reaper
  const reaper = setInterval(() => {
    const now = Date.now();
    for (const agent of connectedAgents.values()) {
      if (now - agent.lastHeartbeatMs > HEARTBEAT_STALE_MS) {
        try {
          agent.ws.terminate();
        } catch {
          // ignore
        }
      } else {
        try {
          agent.ws.ping();
        } catch {
          // ignore
        }
      }
    }
  }, 25000);
  reaper.unref?.();

  return wss;
}

async function openRemotePtySession(agentId, { sessionId, cwd = '', cols = 100, rows = 28 }) {
  const sid = String(sessionId || crypto.randomUUID());
  const sess = {
    sessionId: sid,
    agentId,
    closed: false,
    history: [],
    subscribers: new Set(),
  };
  remotePtySessions.set(sid, sess);
  try {
    const res = await callRpc(agentId, 'pty_open', { sessionId: sid, cwd, cols, rows }, 15000);
    return { ...res, sessionId: sid };
  } catch (err) {
    remotePtySessions.delete(sid);
    throw err;
  }
}

async function writeRemotePty(agentId, sessionId, dataBase64) {
  return callRpc(agentId, 'pty_write', { sessionId, dataBase64 }, 10000);
}

async function resizeRemotePty(agentId, sessionId, cols, rows) {
  return callRpc(agentId, 'pty_resize', { sessionId, cols, rows }, 10000);
}

async function closeRemotePtySession(agentId, sessionId) {
  const sess = remotePtySessions.get(sessionId);
  if (sess) {
    sess.closed = true;
    sess.subscribers.clear();
    remotePtySessions.delete(sessionId);
  }
  try {
    return await callRpc(agentId, 'pty_close', { sessionId }, 8000);
  } catch {
    return { closed: true };
  }
}

function subscribeRemotePty(agentId, sessionId, listener) {
  const sess = remotePtySessions.get(sessionId);
  if (!sess || (agentId && sess.agentId !== agentId)) return null;
  for (const item of sess.history) {
    listener(item);
  }
  if (sess.closed) return { unsubscribe: () => {} };
  sess.subscribers.add(listener);
  return {
    unsubscribe: () => sess.subscribers.delete(listener),
  };
}

module.exports = {
  attachWebSocketServer,
  recordEvent,
  getEventsForUser,
  getAgentForUser,
  getConnectedAgentById: (agentId) => connectedAgents.get(agentId) || null,
  getExtendedAgentForParent,
  findExtendedAgentForMcp,
  summarizeAttachedExtended,
  listAgentsForUser,
  callRpc,
  startRemoteChatRun,
  stopRemoteRun,
  subscribeToRemoteRun,
  findRemoteRun,
  listActiveRemoteRuns,
  disconnectAgentsByKeyId,
  onRemoteRunFinished,
  onExtendedBindingChanged,
  sendControlMessage,
  openRemotePtySession,
  writeRemotePty,
  resizeRemotePty,
  closeRemotePtySession,
  subscribeRemotePty,
};
