'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const auth = require('./auth');
const agyService = require('./agyService');
const agentHub = require('./agentHub');
const agentKeyStore = require('./agentKeyStore');
const notifyService = require('./notifyService');

const SCHEDULES_FILE = path.join(config.dataDir, 'schedules.json');

// In-memory Prompt Queue: items waiting for an active conversation/run to finish
// Each item: { id, agentId, conversationId, runId, prompt, model, mode, effort, cwd, ownerUserId, ownerUsername, authToken, createdAt }
const promptQueue = [];

// Persisted Scheduled AGY Cron Jobs
let schedules = [];

function loadSchedules() {
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    if (!fs.existsSync(SCHEDULES_FILE)) {
      schedules = [];
      return;
    }
    const parsed = JSON.parse(fs.readFileSync(SCHEDULES_FILE, 'utf8'));
    schedules = Array.isArray(parsed) ? parsed : [];
  } catch {
    schedules = [];
  }
}

function saveSchedules() {
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    const tmp = `${SCHEDULES_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(schedules, null, 2), 'utf8');
    fs.renameSync(tmp, SCHEDULES_FILE);
  } catch {
    // ignore
  }
}

// ============================================================
// 1. Prompt Queue (Auto-chained follow-up turns)
// ============================================================

function canUserAccessQueueItem(item, user) {
  if (!user) return false;
  const uid = String(user.id || user.sub || user.username);
  return item.ownerUserId === uid || item.ownerUsername === user.username;
}

function listQueuedPrompts(user, { agentId = '', conversationId = '' } = {}) {
  return promptQueue
    .filter((it) => {
      if (!canUserAccessQueueItem(it, user)) return false;
      if (agentId && it.agentId !== agentId) return false;
      if (conversationId && it.conversationId && it.conversationId !== conversationId) return false;
      return true;
    })
    .map(({ authToken: _t, ...rest }) => rest);
}

function enqueuePrompt({
  user,
  authToken = null,
  agentId = 'local',
  conversationId = '',
  runId = '',
  prompt,
  model = '',
  mode = '',
  effort = '',
  cwd = '',
}) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Nội dung prompt xếp hàng không được để trống.');
  if (agentId === 'local' && !auth.isAdminUser(user)) {
    throw new Error('Chỉ admin được xếp hàng tác vụ trên Local Server.');
  }
  if (promptQueue.length >= 100) {
    throw new Error('Hàng đợi đã đầy (tối đa 100 tác vụ).');
  }

  const item = {
    id: `q-${crypto.randomUUID().slice(0, 12)}`,
    agentId: String(agentId || 'local'),
    conversationId: String(conversationId || ''),
    runId: String(runId || ''),
    prompt: cleanPrompt,
    model: String(model || ''),
    mode: String(mode || config.defaultMode),
    effort: String(effort || ''),
    cwd: String(cwd || ''),
    ownerUserId: String(user.id || user.sub || user.username),
    ownerUsername: String(user.username || ''),
    authToken,
    createdAt: new Date().toISOString(),
  };
  promptQueue.push(item);
  const { authToken: _t, ...publicItem } = item;
  return publicItem;
}

function removeQueuedPrompt(id, user) {
  const idx = promptQueue.findIndex((it) => it.id === id);
  if (idx === -1) return false;
  if (!canUserAccessQueueItem(promptQueue[idx], user)) {
    const err = new Error('Không có quyền xóa mục hàng đợi này.');
    err.statusCode = 403;
    throw err;
  }
  promptQueue.splice(idx, 1);
  return true;
}

function clearQueuedPromptsForConversation(user, { agentId = '', conversationId = '' } = {}) {
  let removed = 0;
  for (let i = promptQueue.length - 1; i >= 0; i--) {
    const it = promptQueue[i];
    if (!canUserAccessQueueItem(it, user)) continue;
    if (agentId && it.agentId !== agentId) continue;
    if (conversationId && it.conversationId !== conversationId) continue;
    promptQueue.splice(i, 1);
    removed++;
  }
  return removed;
}

async function triggerChatRunInternal({
  agentId,
  prompt,
  conversationId = '',
  model = '',
  mode = '',
  effort = '',
  cwd = '',
  authToken = null,
}) {
  if (agentId === 'local') {
    return agyService.startChatRun({
      prompt,
      conversationId,
      model: model || config.defaultModel,
      mode: mode || config.defaultMode,
      effort: effort || config.defaultEffort,
      cwd: cwd || config.defaultCwd,
      authToken,
    });
  }
  return agentHub.startRemoteChatRun(agentId, {
    prompt,
    conversationId,
    model,
    mode: mode || config.defaultMode,
    effort,
    cwd,
  });
}

function handleAnyRunFinished({ agentId, runId, conversationId, aborted, exitCode, finalResponse }) {
  // Update any schedule tracking this runId
  const sched = schedules.find((s) => s.lastRunId === runId);
  if (sched) {
    sched.lastFinishedAt = new Date().toISOString();
    sched.lastStatus = aborted ? 'aborted' : exitCode === 0 ? 'success' : 'error';
    if (conversationId) sched.lastConversationId = conversationId;
    if (finalResponse) sched.lastPreview = String(finalResponse).slice(0, 300);
    saveSchedules();

    if (sched.notifyOnFinish && sched.ownerRole === 'admin') {
      notifyService.dispatchAlert({
        event_type: 'myai.schedule.done',
        severity: exitCode === 0 ? 'info' : 'error',
        title: `${exitCode === 0 ? '⏰' : '⚠️'} Lịch tự động "${sched.name}" hoàn tất (exit ${exitCode})`,
        agent_name: sched.agentId,
        conversation_id: conversationId || '',
        summary: String(finalResponse || sched.prompt).slice(0, 400),
        timestamp: new Date().toISOString(),
      }).catch(() => {});
    }
  }

  // If user intentionally pressed Stop (aborted), do NOT auto-drain queued follow-up prompts!
  if (aborted) return;

  // Bind newly assigned conversationId to any item that was queued against runId while conversationId was still null
  if (conversationId && runId) {
    for (const item of promptQueue) {
      if (item.agentId === agentId && !item.conversationId && item.runId === runId) {
        item.conversationId = conversationId;
      }
    }
  }

  // Find first matching queued item for this agent + conversation (or runId)
  const nextIdx = promptQueue.findIndex(
    (it) =>
      it.agentId === agentId &&
      ((conversationId && it.conversationId === conversationId) || (runId && it.runId === runId))
  );
  if (nextIdx === -1) return;

  const nextItem = promptQueue.splice(nextIdx, 1)[0];
  setTimeout(async () => {
    try {
      const startedRun = await triggerChatRunInternal({
        agentId: nextItem.agentId,
        prompt: nextItem.prompt,
        conversationId: conversationId || nextItem.conversationId || '',
        model: nextItem.model,
        mode: nextItem.mode,
        effort: nextItem.effort,
        cwd: nextItem.cwd,
        authToken: nextItem.authToken || auth.getLastAdminToken() || null,
      });
      // Update any remaining items queued against the previous runId to point to the new runId/conversationId
      for (const rem of promptQueue) {
        if (rem.agentId === agentId && rem.runId === runId) {
          rem.runId = startedRun.runId;
          if (conversationId) rem.conversationId = conversationId;
        }
      }
      agentHub.recordEvent({
        level: 'info',
        agentId: nextItem.agentId,
        ownerUserId: nextItem.ownerUserId,
        ownerUsername: nextItem.ownerUsername,
        action: 'queue_popped',
        message: `Tự động chạy tiếp prompt trong hàng đợi: "${nextItem.prompt.slice(0, 70)}"`,
      });
    } catch (err) {
      agentHub.recordEvent({
        level: 'error',
        agentId: nextItem.agentId,
        ownerUserId: nextItem.ownerUserId,
        ownerUsername: nextItem.ownerUsername,
        action: 'queue_error',
        message: `Không chạy được prompt hàng đợi: ${err.message}`,
      });
    }
  }, 450).unref?.();
}

// ============================================================
// 2. Scheduled AGY Cron Engine (5-field Cron + Daily HH:MM + Interval)
// ============================================================

function matchCronField(fieldExpr, value, minVal, maxVal) {
  const expr = String(fieldExpr || '*').trim();
  if (expr === '*') return true;

  for (const part of expr.split(',')) {
    const p = part.trim();
    if (!p) continue;
    let step = 1;
    let rangePart = p;
    if (p.includes('/')) {
      const [r, s] = p.split('/');
      rangePart = r;
      step = Math.max(1, parseInt(s, 10) || 1);
    }
    let start = minVal;
    let end = maxVal;
    if (rangePart !== '*') {
      if (rangePart.includes('-')) {
        const [a, b] = rangePart.split('-').map((n) => parseInt(n, 10));
        start = a;
        end = b;
      } else {
        const exact = parseInt(rangePart, 10);
        if (!p.includes('/')) {
          if (value === exact || (maxVal === 6 && exact === 7 && value === 0)) return true;
          continue;
        }
        start = exact;
      }
    }
    if (value >= start && value <= end && (value - start) % step === 0) {
      return true;
    }
  }
  return false;
}

function isValidCronExpr(expr) {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((p) => /^[\d*,/\-]+$/.test(p));
}

function doesCronMatchDate(expr, dateObj) {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const min = dateObj.getMinutes();
  const hr = dateObj.getHours();
  const dom = dateObj.getDate();
  const mon = dateObj.getMonth() + 1;
  const dow = dateObj.getDay();
  return (
    matchCronField(parts[0], min, 0, 59) &&
    matchCronField(parts[1], hr, 0, 23) &&
    matchCronField(parts[2], dom, 1, 31) &&
    matchCronField(parts[3], mon, 1, 12) &&
    matchCronField(parts[4], dow, 0, 6)
  );
}

function canUserAccessSchedule(sched, user) {
  if (!user) return false;
  const uid = String(user.id || user.sub || user.username);
  return sched.ownerUserId === uid || sched.ownerUsername === user.username;
}

function listSchedulesForUser(user) {
  return schedules.filter((s) => canUserAccessSchedule(s, user));
}

function canUserTargetAgentId(agentId, user) {
  if (!user || !agentId) return false;
  if (agentId === 'local') return auth.isAdminUser(user);
  const keys = agentKeyStore.listKeysForUser(user);
  return keys.some((k) => `remote:${k.id}` === agentId || k.lastAgentInfo?.agentId === agentId);
}

function createSchedule(user, body = {}) {
  const name = String(body.name || '').trim().slice(0, 100);
  const prompt = String(body.prompt || '').trim().slice(0, 4000);
  const agentId = String(body.agentId || (auth.isAdminUser(user) ? 'local' : '')).trim();
  if (!name || !prompt) throw new Error('Vui lòng nhập tên lịch và nội dung prompt.');
  if (!agentId) throw new Error('Vui lòng chọn máy thực thi (Agent).');
  if (agentId === 'local' && !auth.isAdminUser(user)) {
    const err = new Error('Chỉ admin được lập lịch chạy trên Local Server.');
    err.statusCode = 403;
    throw err;
  }
  if (!canUserTargetAgentId(agentId, user)) {
    const err = new Error('Bạn không có quyền lập lịch trên PC Agent này.');
    err.statusCode = 403;
    throw err;
  }

  const scheduleType = ['daily', 'interval', 'cron'].includes(body.scheduleType) ? body.scheduleType : 'daily';
  let cronExpr = String(body.cronExpr || '0 7 * * *').trim();
  let dailyTime = String(body.dailyTime || '07:00').trim();
  let intervalMinutes = Math.max(5, Math.min(10080, Number(body.intervalMinutes || 60)));

  if (scheduleType === 'daily') {
    if (!/^\d{2}:\d{2}$/.test(dailyTime)) throw new Error('Giờ chạy hằng ngày phải có định dạng HH:MM (VD: 07:30).');
    const [hh, mm] = dailyTime.split(':').map((n) => parseInt(n, 10));
    cronExpr = `${mm} ${hh} * * *`;
  } else if (scheduleType === 'cron') {
    if (!isValidCronExpr(cronExpr)) {
      throw new Error('Biểu thức Cron 5 trường không hợp lệ (VD: "0 7 * * *" hoặc "*/30 * * * *").');
    }
  }

  const sched = {
    id: `sch-${crypto.randomUUID().slice(0, 12)}`,
    name,
    enabled: body.enabled !== false,
    agentId,
    scheduleType,
    cronExpr,
    dailyTime,
    intervalMinutes,
    prompt,
    cwd: String(body.cwd || '').trim(),
    model: String(body.model || '').trim(),
    mode: String(body.mode || config.defaultMode).trim(),
    notifyOnFinish: body.notifyOnFinish !== false,
    ownerUserId: String(user.id || user.sub || user.username),
    ownerUsername: String(user.username || ''),
    ownerRole: String(user.role || '').toLowerCase(),
    createdAt: new Date().toISOString(),
    lastRunAt: null,
    lastRunMinuteKey: '',
    lastRunId: null,
    lastConversationId: null,
    lastStatus: null,
    lastError: null,
    lastPreview: '',
  };

  schedules.unshift(sched);
  saveSchedules();
  return sched;
}

function updateSchedule(id, user, patch = {}) {
  const sched = schedules.find((s) => s.id === id);
  if (!sched) {
    const err = new Error('Không tìm thấy lịch tự động.');
    err.statusCode = 404;
    throw err;
  }
  if (!canUserAccessSchedule(sched, user)) {
    const err = new Error('Không có quyền sửa lịch này.');
    err.statusCode = 403;
    throw err;
  }

  if (typeof patch.enabled === 'boolean') sched.enabled = patch.enabled;
  if (typeof patch.name === 'string' && patch.name.trim()) sched.name = patch.name.trim().slice(0, 100);
  if (typeof patch.prompt === 'string' && patch.prompt.trim()) sched.prompt = patch.prompt.trim().slice(0, 4000);
  if (typeof patch.cwd === 'string') sched.cwd = patch.cwd.trim();
  if (typeof patch.model === 'string') sched.model = patch.model.trim();
  if (typeof patch.notifyOnFinish === 'boolean') sched.notifyOnFinish = patch.notifyOnFinish;
  if (typeof patch.agentId === 'string' && patch.agentId.trim()) {
    const nextAgentId = patch.agentId.trim();
    if (nextAgentId === 'local' && !auth.isAdminUser(user)) {
      const err = new Error('Chỉ admin được chọn Local Server.');
      err.statusCode = 403;
      throw err;
    }
    if (!canUserTargetAgentId(nextAgentId, user)) {
      const err = new Error('Bạn không có quyền chọn PC Agent này.');
      err.statusCode = 403;
      throw err;
    }
    sched.agentId = nextAgentId;
  }
  if (patch.scheduleType && ['daily', 'interval', 'cron'].includes(patch.scheduleType)) {
    sched.scheduleType = patch.scheduleType;
  }
  if (typeof patch.dailyTime === 'string' && /^\d{2}:\d{2}$/.test(patch.dailyTime.trim())) {
    sched.dailyTime = patch.dailyTime.trim();
    if (sched.scheduleType === 'daily') {
      const [hh, mm] = sched.dailyTime.split(':').map((n) => parseInt(n, 10));
      sched.cronExpr = `${mm} ${hh} * * *`;
    }
  }
  if (patch.intervalMinutes !== undefined) {
    sched.intervalMinutes = Math.max(5, Math.min(10080, Number(patch.intervalMinutes || 60)));
  }
  if (typeof patch.cronExpr === 'string' && sched.scheduleType === 'cron') {
    if (!isValidCronExpr(patch.cronExpr)) throw new Error('Biểu thức Cron không hợp lệ.');
    sched.cronExpr = patch.cronExpr.trim();
  }

  saveSchedules();
  return sched;
}

function deleteSchedule(id, user) {
  const idx = schedules.findIndex((s) => s.id === id);
  if (idx === -1) return false;
  if (!canUserAccessSchedule(schedules[idx], user)) {
    const err = new Error('Không có quyền xóa lịch này.');
    err.statusCode = 403;
    throw err;
  }
  schedules.splice(idx, 1);
  saveSchedules();
  return true;
}

async function runScheduleNow(id, user = null) {
  const sched = schedules.find((s) => s.id === id);
  if (!sched) {
    const err = new Error('Không tìm thấy lịch tự động.');
    err.statusCode = 404;
    throw err;
  }
  if (user && !canUserAccessSchedule(sched, user)) {
    const err = new Error('Không có quyền chạy lịch này.');
    err.statusCode = 403;
    throw err;
  }

  if (sched.agentId === 'local' && sched.ownerRole !== 'admin') {
    const err = new Error('Chỉ admin được chạy lịch trên Local Server.');
    err.statusCode = 403;
    throw err;
  }

  sched.lastRunAt = new Date().toISOString();
  sched.lastStatus = 'running';
  sched.lastError = null;
  saveSchedules();

  try {
    const run = await triggerChatRunInternal({
      agentId: sched.agentId,
      prompt: sched.prompt,
      conversationId: '',
      model: sched.model,
      mode: sched.mode,
      cwd: sched.cwd,
      authToken: sched.agentId === 'local' ? (auth.getLastAdminToken() || null) : null,
    });
    sched.lastRunId = run.runId;
    if (run.conversationId) sched.lastConversationId = run.conversationId;
    saveSchedules();
    agentHub.recordEvent({
      level: 'info',
      agentId: sched.agentId,
      ownerUserId: sched.ownerUserId,
      ownerUsername: sched.ownerUsername,
      action: 'schedule_run',
      message: `Kích hoạt lịch tự động "${sched.name}"`,
    });
    return { ok: true, runId: run.runId, schedule: sched };
  } catch (err) {
    sched.lastStatus = 'error';
    sched.lastError = err.message;
    saveSchedules();
    agentHub.recordEvent({
      level: 'error',
      agentId: sched.agentId,
      ownerUserId: sched.ownerUserId,
      ownerUsername: sched.ownerUsername,
      action: 'schedule_error',
      message: `Lịch "${sched.name}" lỗi: ${err.message}`,
    });
    throw err;
  }
}

function evaluateSchedulesTick() {
  const now = new Date();
  const minKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;

  for (const sched of schedules) {
    if (!sched.enabled) continue;
    if (sched.lastStatus === 'running') continue;
    if (sched.lastRunMinuteKey === minKey) continue;

    let due = false;
    if (sched.scheduleType === 'interval') {
      const lastMs = sched.lastRunAt ? new Date(sched.lastRunAt).getTime() : 0;
      const intervalMs = Math.max(5, Number(sched.intervalMinutes || 60)) * 60 * 1000;
      if (lastMs > 0 && now.getTime() - lastMs >= intervalMs) {
        due = true;
      } else if (lastMs === 0) {
        // Initialize baseline so a newly created interval job waits 1 interval unless manually triggered
        sched.lastRunAt = now.toISOString();
        saveSchedules();
      }
    } else {
      due = doesCronMatchDate(sched.cronExpr, now);
    }

    if (due) {
      sched.lastRunMinuteKey = minKey;
      runScheduleNow(sched.id).catch(() => {});
    }
  }
}

function initQueueAndCronEngine() {
  loadSchedules();
  agyService.onLocalRunFinished(handleAnyRunFinished);
  agentHub.onRemoteRunFinished(handleAnyRunFinished);
  setInterval(evaluateSchedulesTick, 20000).unref?.();
}

module.exports = {
  initQueueAndCronEngine,
  listQueuedPrompts,
  enqueuePrompt,
  removeQueuedPrompt,
  clearQueuedPromptsForConversation,
  listSchedulesForUser,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  runScheduleNow,
};
