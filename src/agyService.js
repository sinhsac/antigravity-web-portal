'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
const cloudSync = require('./cloudSync');
const notifyService = require('./notifyService');
const mediaGuard = require('./mediaGuard');

const CONVERSATION_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
const ALLOWED_MODES = new Set(['dangerously-skip-permissions', 'auto', 'accept-edits', 'plan']);
const ALLOWED_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

// Active agy child processes indexed by runId (decoupled from HTTP connections so they keep running in background)
const activeRuns = new Map();
// Recently finished runs kept briefly (90s) so clients re-attaching right as a turn ends still receive final events
const recentRuns = new Map();
const localRunFinishedHooks = new Set();
const MAX_BUFFERED_EVENTS = 8000;
const RECENT_RUN_TTL_MS = 90 * 1000;

function countTranscriptLines(conversationId) {
  if (!conversationId || !CONVERSATION_ID_RE.test(conversationId)) return 0;
  const logsDir = path.join(config.agyDataDir, 'brain', conversationId, '.system_generated', 'logs');
  const fullPath = path.join(logsDir, 'transcript_full.jsonl');
  const compactPath = path.join(logsDir, 'transcript.jsonl');
  const target = fs.existsSync(fullPath) ? fullPath : compactPath;
  if (!fs.existsSync(target)) return 0;
  try {
    const content = fs.readFileSync(target, 'utf8');
    return content.split('\n').filter((l) => l.trim().length > 0).length;
  } catch {
    return 0;
  }
}

function getActiveRunByConversation(conversationId) {
  if (!conversationId) return null;
  for (const run of activeRuns.values()) {
    if (run.conversationId === conversationId) return run;
  }
  return null;
}

function findRun(runIdOrConvId) {
  if (!runIdOrConvId) return null;
  if (activeRuns.has(runIdOrConvId)) return activeRuns.get(runIdOrConvId);
  for (const run of activeRuns.values()) {
    if (run.conversationId === runIdOrConvId) return run;
  }
  if (recentRuns.has(runIdOrConvId)) return recentRuns.get(runIdOrConvId);
  for (const run of recentRuns.values()) {
    if (run.conversationId === runIdOrConvId) return run;
  }
  return null;
}

// Caches
let modelsCache = { data: null, expiresAt: 0 };

function buildAgyEnv() {
  const home = os.homedir();
  const localBin = path.dirname(config.agyBin);
  const currentPath = process.env.PATH || '/usr/local/bin:/usr/bin:/bin';
  const pathParts = currentPath.split(':');
  if (!pathParts.includes(localBin)) {
    pathParts.unshift(localBin);
  }
  return {
    ...process.env,
    HOME: home,
    PATH: pathParts.join(':'),
    NO_COLOR: '1',
    TERM: 'dumb',
  };
}

function stripAnsiAndSpinners(str) {
  return String(str || '')
    .replace(/\x1B\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\r[^\n]*\r/g, '\n')
    .replace(/\r/g, '\n');
}

function execAgy(args, { timeoutMs = 30000, cwd = config.defaultCwd } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      config.agyBin,
      args,
      {
        cwd,
        env: buildAgyEnv(),
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error(stderr?.trim() || err.message));
        }
        resolve({ stdout: stripAnsiAndSpinners(stdout), stderr: stripAnsiAndSpinners(stderr) });
      }
    );
  });
}

async function getModels({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && modelsCache.data && modelsCache.expiresAt > now) {
    return modelsCache.data;
  }

  const { stdout } = await execAgy(['models'], { timeoutMs: 25000 });
  const models = [];
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.includes('Fetching available models')) continue;
    const match = line.match(/^([a-z0-9._-]+)(?:\t+|\s{2,})(.+)$/i);
    if (match) {
      models.push({ id: match[1].trim(), label: match[2].trim() });
    }
  }

  if (models.length > 0) {
    modelsCache = { data: models, expiresAt: now + 10 * 60 * 1000 };
  }
  return models;
}

async function getUsage() {
  const { stdout } = await execAgy(['usage'], { timeoutMs: 25000 });
  const lines = stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.includes('Fetching usage'));

  const items = [];
  for (const line of lines) {
    if (line === 'Quota:') continue;
    let m = null;
    if (line.includes('\t')) {
      const parts = line.split('\t').map((s) => s.trim());
      if (parts.length >= 3) {
        const pct = Number(String(parts[2]).replace('%', ''));
        if (!Number.isNaN(pct)) {
          items.push({
            group: parts[0],
            window: parts[1],
            remainingPercent: pct,
            resetAt: parts[3] || '',
          });
          continue;
        }
      }
    }
    m = line.match(/^(.+?)\s{2,}(.+?Limit Remaining)\s+(\d+)%\s*(.*)$/i);
    if (m) {
      items.push({
        group: m[1].trim(),
        window: m[2].trim(),
        remainingPercent: Number(m[3]),
        resetAt: m[4].trim(),
      });
    }
  }

  return {
    items,
    raw: lines.join('\n'),
    fetchedAt: new Date().toISOString(),
  };
}

function parseWorkspaceUri(raw) {
  if (!raw) return '';
  let uri = String(raw).trim();
  if (uri.startsWith('[')) {
    try {
      const arr = JSON.parse(uri);
      if (Array.isArray(arr) && arr.length) uri = String(arr[0]);
    } catch {
      // ignore
    }
  }
  if (uri.startsWith('file://')) {
    try {
      return decodeURIComponent(uri.slice(7));
    } catch {
      return uri.slice(7);
    }
  }
  return uri;
}

function getActiveConversationIds() {
  const set = new Set();
  for (const run of activeRuns.values()) {
    if (run.conversationId) set.add(run.conversationId);
  }
  return set;
}

function listConversations({ q = '', limit = 100 } = {}) {
  const meta = cloudSync.loadLocalMeta();
  const activeIds = getActiveConversationIds();
  const dbPath = path.join(config.agyDataDir, 'conversation_summaries.db');
  const convsDir = path.join(config.agyDataDir, 'conversations');
  const map = new Map();

  const hasSavedConversationDb = (cid) =>
    fs.existsSync(path.join(convsDir, `${cid}.db`)) || activeIds.has(cid);

  if (fs.existsSync(dbPath)) {
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare(
          `SELECT conversation_id, title, preview, step_count, last_modified_time,
                  workspace_uris, status, source, parent_conversation_id, not_fully_idle
           FROM conversation_summaries
           WHERE (parent_conversation_id = '' OR parent_conversation_id IS NULL)
             AND killed = 0
           ORDER BY last_modified_time DESC
           LIMIT ?`
        )
        .all(Math.min(Math.max(Number(limit) || 100, 1), 500));

      for (const row of rows) {
        const cid = row.conversation_id;
        if (!cid || !hasSavedConversationDb(cid)) continue;
        const custom = meta.conversations[cid] || {};
        const cwd = custom.cwd || parseWorkspaceUri(row.workspace_uris) || config.defaultCwd;
        map.set(cid, {
          id: cid,
          title: custom.title || row.title || custom.last_prompt?.slice(0, 60) || 'Cuộc trò chuyện mới',
          autoTitle: row.title || '',
          preview: row.preview || custom.last_response_preview || '',
          stepCount: Number(row.step_count || 0),
          lastModified: row.last_modified_time || custom.updated_at || new Date().toISOString(),
          cwd,
          model: custom.model || '',
          status: activeIds.has(cid) ? 'running' : row.status || 'idle',
          pinned: Boolean(custom.pinned),
          isRunning: activeIds.has(cid),
          cloudSynced: Boolean(custom.cloud_doc_id),
        });
      }
    } catch (err) {
      console.error('[agyService] SQLite read error:', err.message);
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  // Also include any conversation .db file in conversations/ not yet indexed in sqlite
  if (fs.existsSync(convsDir)) {
    try {
      for (const entry of fs.readdirSync(convsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.db')) continue;
        const cid = entry.name.slice(0, -3);
        if (!CONVERSATION_ID_RE.test(cid) || map.has(cid)) continue;
        const stat = fs.statSync(path.join(convsDir, entry.name));
        const custom = meta.conversations[cid] || {};
        map.set(cid, {
          id: cid,
          title: custom.title || custom.last_prompt?.slice(0, 60) || `Session ${cid.slice(0, 8)}`,
          autoTitle: '',
          preview: custom.last_response_preview || '',
          stepCount: Number(custom.step_count || 0),
          lastModified: stat.mtime.toISOString(),
          cwd: custom.cwd || config.defaultCwd,
          model: custom.model || '',
          status: activeIds.has(cid) ? 'running' : 'idle',
          pinned: Boolean(custom.pinned),
          isRunning: activeIds.has(cid),
          cloudSynced: Boolean(custom.cloud_doc_id),
        });
      }
    } catch {
      // ignore
    }
  }

  // Also ensure any currently active background run appears in the list even before .db flush
  for (const run of activeRuns.values()) {
    const cid = run.conversationId;
    if (!cid) continue;
    if (map.has(cid)) {
      const existing = map.get(cid);
      existing.isRunning = true;
      existing.status = 'running';
      existing.activeRunId = run.runId;
      existing.lastStatusText = run.lastStatusText;
    } else {
      const custom = meta.conversations[cid] || {};
      map.set(cid, {
        id: cid,
        title: custom.title || run.prompt.slice(0, 60) || `Session ${cid.slice(0, 8)}`,
        autoTitle: '',
        preview: run.lastStatusText || 'Đang chạy ẩn...',
        stepCount: 0,
        lastModified: run.startedAt,
        cwd: run.cwd,
        model: run.model,
        status: 'running',
        pinned: Boolean(custom.pinned),
        isRunning: true,
        activeRunId: run.runId,
        lastStatusText: run.lastStatusText,
        cloudSynced: Boolean(custom.cloud_doc_id),
      });
    }
  }

  let list = Array.from(map.values());
  const query = String(q || '').trim().toLowerCase();
  if (query) {
    list = list.filter(
      (c) =>
        c.title.toLowerCase().includes(query) ||
        c.preview.toLowerCase().includes(query) ||
        c.id.toLowerCase().includes(query) ||
        c.cwd.toLowerCase().includes(query)
    );
  }

  list.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime();
  });

  return list;
}

function normalizeToolArgs(rawArgs) {
  if (!rawArgs) return {};
  let obj = rawArgs;
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch {
      return { value: rawArgs };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const normalized = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') {
      const trimmed = v.trim();
      // agy transcript.jsonl stores each arg value as a JSON-encoded string (e.g. "\"/path\"", "[{...}]", "5000")
      if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        trimmed === 'true' ||
        trimmed === 'false' ||
        /^-?\d+(\.\d+)?$/.test(trimmed)
      ) {
        try {
          normalized[k] = JSON.parse(trimmed);
          continue;
        } catch {
          // keep original string
        }
      }
    }
    normalized[k] = v;
  }
  return normalized;
}

function summarizeToolStatusText(toolName, rawParams, isDone) {
  const name = String(toolName || 'tool');
  const args = normalizeToolArgs(rawParams);
  if (name === 'run_command') {
    const cmd = String(args.CommandLine || args.command || '').trim();
    const label = args.toolSummary || (cmd ? cmd.slice(0, 60) : 'lệnh');
    return isDone ? `Chạy xong: ${label}` : `Đang chạy: ${label}`;
  }
  if (name === 'update_steps' && Array.isArray(args.steps)) {
    const done = args.steps.filter((s) => s.status === 'done').length;
    return `Tiến độ: ${done}/${args.steps.length} bước hoàn tất`;
  }
  const filePath = args.Path || args.TargetFile || args.AbsolutePath || args.DirectoryPath || args.SearchPath || '';
  if (filePath) {
    const base = path.basename(String(filePath));
    const verbMap = {
      read_file: 'đọc',
      view_file: 'đọc',
      edit_file: 'sửa',
      replace_file_content: 'sửa',
      multi_replace_file_content: 'sửa',
      write_file: 'ghi',
      write_to_file: 'ghi',
      list_dir: 'xem thư mục',
      grep_search: 'tìm trong',
    };
    const verb = verbMap[name] || name;
    return isDone ? `Đã ${verb} ${base}` : `Đang ${verb} ${base}...`;
  }
  return isDone ? `Hoàn tất ${name}` : `Đang chạy ${name}...`;
}

function cleanUserPromptText(raw) {
  if (!raw) return '';
  const str = String(raw);
  const reqMatch = str.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (reqMatch) {
    return reqMatch[1].trim();
  }
  return str
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .trim();
}

function getConversationTranscript(conversationId) {
  if (!CONVERSATION_ID_RE.test(conversationId)) {
    throw new Error('Invalid conversation ID');
  }

  const brainDir = path.join(config.agyDataDir, 'brain', conversationId);
  const logsDir = path.join(brainDir, '.system_generated', 'logs');
  const compactPath = path.join(logsDir, 'transcript.jsonl');
  const fullPath = path.join(logsDir, 'transcript_full.jsonl');

  const meta = cloudSync.getConversationMeta(conversationId) || {};
  const listMatch = listConversations({ limit: 500 }).find((c) => c.id === conversationId);

  const artifacts = [];
  if (fs.existsSync(brainDir)) {
    try {
      for (const entry of fs.readdirSync(brainDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith('.md')) {
          const full = path.join(brainDir, entry.name);
          const stat = fs.statSync(full);
          artifacts.push({
            name: entry.name,
            size: stat.size,
            modifiedAt: stat.mtime.toISOString(),
          });
        }
      }
    } catch {
      // ignore
    }
  }

  // Prefer full transcript when available (and under 30MB), otherwise compact with selective fallback
  let sourcePath = compactPath;
  if (fs.existsSync(fullPath)) {
    const stat = fs.statSync(fullPath);
    if (stat.size <= 30 * 1024 * 1024) {
      sourcePath = fullPath;
    }
  }

  const activeRun = getActiveRunByConversation(conversationId);

  const messages = [];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let lastModel = meta.model || '';

  if (fs.existsSync(sourcePath)) {
    let lines = fs.readFileSync(sourcePath, 'utf8').split('\n').filter((l) => l.trim().length > 0);
    // While a background turn is actively running, slice transcript to pre-run completed lines
    // so live re-attach replays the active turn cleanly without duplicate messages
    if (activeRun && typeof activeRun.baseTranscriptLines === 'number') {
      lines = lines.slice(0, activeRun.baseTranscriptLines);
    }
    let currentAssistant = null;
    let pendingTools = [];

    const flushAssistant = () => {
      if (currentAssistant && currentAssistant.blocks.length > 0) {
        messages.push(currentAssistant);
      }
      currentAssistant = null;
      pendingTools = [];
    };

    for (const line of lines) {
      if (!line.trim()) continue;
      let step;
      try {
        step = JSON.parse(line);
      } catch {
        continue;
      }

      if (step.type === 'USER_INPUT') {
        flushAssistant();
        const text = cleanUserPromptText(step.content);
        if (text) {
          messages.push({
            id: `step-${step.step_index}`,
            role: 'user',
            text,
            createdAt: step.created_at || null,
            stepIndex: step.step_index,
          });
        }
      } else if (step.type === 'PLANNER_RESPONSE') {
        if (!currentAssistant) {
          currentAssistant = {
            id: `step-${step.step_index}`,
            role: 'assistant',
            model: step.model || lastModel,
            createdAt: step.created_at || null,
            blocks: [],
            usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 },
          };
        }
        if (step.model) {
          lastModel = step.model;
          currentAssistant.model = step.model;
        }
        if (step.input_tokens) {
          currentAssistant.usage.input_tokens += Number(step.input_tokens);
          totalInputTokens += Number(step.input_tokens);
        }
        if (step.output_tokens) {
          currentAssistant.usage.output_tokens += Number(step.output_tokens);
          totalOutputTokens += Number(step.output_tokens);
        }
        if (step.cache_read_tokens) {
          currentAssistant.usage.cache_read_tokens += Number(step.cache_read_tokens);
        }

        if (step.thinking && String(step.thinking).trim()) {
          currentAssistant.blocks.push({
            type: 'thinking',
            text: String(step.thinking),
            stepIndex: step.step_index,
          });
        }

        if (Array.isArray(step.tool_calls) && step.tool_calls.length > 0) {
          for (const tc of step.tool_calls) {
            const toolBlock = {
              type: 'tool',
              name: tc.name || 'tool',
              args: normalizeToolArgs(tc.args || tc.parameters || {}),
              output: '',
              status: 'done',
              stepIndex: step.step_index,
            };
            currentAssistant.blocks.push(toolBlock);
            pendingTools.push(toolBlock);
          }
        }

        const textContent = step.content || step.response || '';
        if (textContent && String(textContent).trim()) {
          currentAssistant.blocks.push({
            type: 'text',
            text: String(textContent),
            stepIndex: step.step_index,
          });
        }
      } else if (step.type === 'GENERIC' && currentAssistant) {
        const out = step.content ? String(step.content) : '';
        if (pendingTools.length > 0) {
          const target = pendingTools.shift();
          target.output = out.length > 16000 ? out.slice(0, 16000) + '\n... [output truncated]' : out;
        } else if (out.trim()) {
          currentAssistant.blocks.push({
            type: 'tool',
            name: 'tool_output',
            args: {},
            output: out.length > 16000 ? out.slice(0, 16000) + '\n... [output truncated]' : out,
            status: 'done',
            stepIndex: step.step_index,
          });
        }
      } else if (step.type === 'CHECKPOINT') {
        flushAssistant();
        messages.push({
          id: `step-${step.step_index}`,
          role: 'system',
          text: 'Context compacted (Checkpoint)',
          createdAt: step.created_at || null,
          stepIndex: step.step_index,
        });
      }
    }

    flushAssistant();
  }

  return {
    id: conversationId,
    title: listMatch?.title || meta.title || `Session ${conversationId.slice(0, 8)}`,
    cwd: listMatch?.cwd || meta.cwd || config.defaultCwd,
    model: lastModel || meta.model || config.defaultModel,
    pinned: Boolean(meta.pinned),
    isRunning: Boolean(activeRun),
    activeRun: activeRun
      ? {
          runId: activeRun.runId,
          conversationId: activeRun.conversationId,
          prompt: activeRun.prompt,
          model: activeRun.model,
          cwd: activeRun.cwd,
          startedAt: activeRun.startedAt,
          lastStatusText: activeRun.lastStatusText,
        }
      : null,
    lastModified: listMatch?.lastModified || meta.updated_at || null,
    messages,
    artifacts,
    stats: {
      messageCount: messages.length,
      totalInputTokens,
      totalOutputTokens,
    },
  };
}

function getArtifactContent(conversationId, fileName) {
  if (!CONVERSATION_ID_RE.test(conversationId)) {
    throw new Error('Invalid conversation ID');
  }
  const safeName = path.basename(String(fileName || ''));
  if (!safeName.endsWith('.md') || safeName.includes('..')) {
    throw new Error('Invalid artifact name');
  }
  const filePath = path.join(config.agyDataDir, 'brain', conversationId, safeName);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return fs.readFileSync(filePath, 'utf8');
}

async function deleteConversation(conversationId, authToken) {
  if (!CONVERSATION_ID_RE.test(conversationId)) {
    throw new Error('Invalid conversation ID');
  }

  // Stop any active run for this conversation first
  stopConversationRun(conversationId);

  try {
    await execAgy(['conversations', 'clean', '-y', conversationId], { timeoutMs: 20000 });
  } catch (err) {
    // Fallback: if agy clean fails because it's already gone, ignore
    const brainDir = path.join(config.agyDataDir, 'brain', conversationId);
    if (fs.existsSync(brainDir)) {
      throw err;
    }
  }

  const deletedMeta = cloudSync.deleteConversationMeta(conversationId);
  if (deletedMeta?.cloud_doc_id && authToken) {
    cloudSync.deleteConversationFromCloud(authToken, deletedMeta.cloud_doc_id);
  }
  return { deleted: true, id: conversationId };
}

function killChildTree(child, signalName) {
  if (!child || child.exitCode !== null) return;
  if (process.platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, signalName);
      return;
    } catch {
      // fallback to direct child.kill
    }
  }
  try {
    child.kill(signalName);
  } catch {
    // ignore
  }
}

function stopRunById(runId) {
  const run = activeRuns.get(runId);
  if (!run) return false;
  run.aborted = true;
  killChildTree(run.child, 'SIGINT');

  setTimeout(() => {
    if (!run.finished) killChildTree(run.child, 'SIGTERM');
  }, 1000).unref?.();

  setTimeout(() => {
    if (!run.finished) {
      killChildTree(run.child, 'SIGKILL');
      try {
        run.child.stdout?.destroy();
        run.child.stderr?.destroy();
      } catch {
        // ignore
      }
      if (typeof run.forceFinalize === 'function') {
        run.forceFinalize({
          runId: run.runId,
          conversationId: run.conversationId,
          exitCode: 130,
          signal: 'SIGKILL',
          aborted: true,
          stderr: 'Stopped by user',
        });
      }
    }
  }, 2200).unref?.();

  return true;
}

function stopConversationRun(conversationId) {
  let stopped = false;
  for (const [runId, run] of activeRuns.entries()) {
    if (run.conversationId === conversationId) {
      if (stopRunById(runId)) stopped = true;
    }
  }
  return stopped;
}

function listActiveRuns() {
  return Array.from(activeRuns.values()).map((r) => ({
    runId: r.runId,
    conversationId: r.conversationId,
    promptPreview: String(r.prompt || '').slice(0, 80),
    cwd: r.cwd,
    model: r.model,
    startedAt: r.startedAt,
    lastStatusText: r.lastStatusText,
    subscriberCount: r.subscribers.size,
  }));
}

function emitRunEvent(runState, eventName, payload) {
  const entry = {
    seq: ++runState.seq,
    event: eventName,
    payload,
  };
  if (runState.events.length < MAX_BUFFERED_EVENTS || eventName === 'done' || eventName === 'result' || eventName === 'error') {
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

/**
 * Subscribe an SSE listener to a running (or recently finished) background run.
 * Immediately replays all buffered events so re-attaching clients see full progress.
 */
function subscribeToRun(runIdOrConvId, listener) {
  const run = findRun(runIdOrConvId);
  if (!run) return null;

  // Replay buffered events synchronously in order
  for (const entry of run.events) {
    try {
      listener(entry);
    } catch {
      return { run, unsubscribe: () => {} };
    }
  }

  // If already completed, no need to keep listening
  if (run.finished) {
    return { run, unsubscribe: () => {} };
  }

  run.subscribers.add(listener);
  return {
    run,
    unsubscribe: () => {
      run.subscribers.delete(listener);
    },
  };
}

/**
 * Start a background-capable agy turn. Process keeps running even if browser closes/switches chat.
 * Only terminates when finished or explicitly stopped via stopRunById / stopConversationRun.
 */
function startChatRun(options) {
  const {
    prompt,
    conversationId = '',
    title = '',
    model = config.defaultModel,
    mode = config.defaultMode,
    effort = config.defaultEffort,
    cwd = config.defaultCwd,
    disableSlashCommands = false,
    authToken = null,
  } = options;
  const customTitle = String(title || '').trim().slice(0, 200);

  if (!prompt || !String(prompt).trim()) {
    throw new Error('Prompt không được để trống.');
  }

  if (conversationId && !CONVERSATION_ID_RE.test(conversationId)) {
    throw new Error('conversationId không hợp lệ.');
  }

  if (conversationId) {
    for (const [rid, r] of Array.from(activeRuns.entries())) {
      if (r.conversationId === conversationId) {
        if (r.aborted || r.finished || r.child?.exitCode !== null) {
          if (typeof r.forceFinalize === 'function') {
            r.forceFinalize({ runId: rid, conversationId, exitCode: 130, aborted: true });
          } else {
            activeRuns.delete(rid);
          }
        } else {
          const err = new Error('Cuộc trò chuyện này đang chạy ẩn một lượt khác. Vui lòng xem tiếp hoặc bấm Dừng (■).');
          err.statusCode = 409;
          throw err;
        }
      }
    }
  }

  const resolvedCwd = path.resolve(String(cwd || config.defaultCwd));
  if (!fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
    throw new Error(`Thư mục làm việc không tồn tại: ${resolvedCwd}`);
  }

  // Snapshot existing transcript lines BEFORE spawning agy (for clean re-attach without duplicates)
  const baseTranscriptLines = conversationId ? countTranscriptLines(conversationId) : 0;

  // Layer 2: Pre-check any media file paths mentioned in prompt so AGY knows if a file is corrupted
  const { effectivePrompt, badFiles: precheckBad } = mediaGuard.buildPromptMediaGuard(String(prompt), resolvedCwd);

  const args = ['-p', effectivePrompt, '--output-format', 'stream-json'];

  if (conversationId) {
    args.push('--conversation', conversationId);
  }
  if (model && /^[a-zA-Z0-9._-]+$/.test(model)) {
    args.push('--model', model);
  }
  const modelHasEmbeddedEffort = /-(low|medium|high|xhigh|max)$/i.test(String(model || ''));
  if (effort && ALLOWED_EFFORTS.has(effort) && !modelHasEmbeddedEffort) {
    args.push('--effort', effort);
  }

  const effectiveMode = ALLOWED_MODES.has(mode) ? mode : config.defaultMode;
  if (effectiveMode === 'dangerously-skip-permissions') {
    args.push('--dangerously-skip-permissions');
  } else {
    args.push('--mode', effectiveMode);
  }

  if (disableSlashCommands) {
    args.push('--disable-slash-commands');
  }
  if (config.agyTurnTimeoutSec > 0) {
    args.push('--print-timeout', `${config.agyTurnTimeoutSec}s`);
  }

  const runId = crypto.randomUUID();
  const child = spawn(config.agyBin, args, {
    cwd: resolvedCwd,
    env: buildAgyEnv(),
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const runState = {
    runId,
    child,
    prompt: String(prompt),
    conversationId: conversationId || null,
    cwd: resolvedCwd,
    model,
    startedAt: new Date().toISOString(),
    lastStatusText: 'Đang khởi chạy agy trên máy chủ...',
    baseTranscriptLines,
    aborted: false,
    finished: false,
    finalResponse: '',
    seq: 0,
    events: [],
    subscribers: new Set(),
  };
  activeRuns.set(runId, runState);

  emitRunEvent(runState, 'run_started', {
    runId,
    conversationId: conversationId || null,
    prompt: String(prompt),
    model,
    cwd: resolvedCwd,
    startedAt: runState.startedAt,
  });

  if (precheckBad.length > 0) {
    emitRunEvent(runState, 'media_guard_warning', {
      files: precheckBad,
      message:
        '🛡️ Media Guard đã phát hiện file hỏng/rỗng và tự động báo trước cho AGY né read_file:\n' +
        precheckBad.slice(0, 5).map((b) => `• ${b.path} — ${b.reason}`).join('\n'),
    });
  }

  let stdoutBuf = '';
  let stderrBuf = '';
  const liveReadPaths = [];
  let sawMedia400 = false;

  const recordLiveReadPath = (su) => {
    if (!su || typeof su !== 'object') return;
    const tname = String(su.tool_name || su.tool_info?.name || '').toLowerCase();
    if (!tname.includes('read_file')) return;
    let params = su.tool_info?.parameters || su.parameters || su.arguments;
    if (typeof params === 'string') {
      try { params = JSON.parse(params); } catch { params = null; }
    }
    if (params && typeof params === 'object') {
      const fp = params.Path || params.path || params.file_path;
      if (typeof fp === 'string' && fp && !liveReadPaths.includes(fp)) {
        liveReadPaths.push(fp);
      }
    }
  };

  const finalizeRun = (donePayload) => {
    if (runState.finished) return;
    runState.finished = true;
    runState.lastStatusText = donePayload.aborted ? 'Đã dừng' : 'Hoàn tất';
    activeRuns.delete(runId);

    // Keep buffered events briefly in recentRuns for late re-attaches
    recentRuns.set(runId, runState);
    setTimeout(() => {
      recentRuns.delete(runId);
    }, RECENT_RUN_TTL_MS).unref?.();

    // Update local + cloud sync metadata
    if (runState.conversationId) {
      const existing = cloudSync.getConversationMeta(runState.conversationId) || {};
      const patch = {
        cwd: resolvedCwd,
        model,
        last_prompt: String(prompt).slice(0, 500),
        last_response_preview: runState.finalResponse.slice(0, 1000) || existing.last_response_preview || '',
      };
      if (customTitle && !existing.title) {
        patch.title = customTitle;
      }
      const updated = cloudSync.upsertConversationMeta(runState.conversationId, patch);
      if (authToken) {
        cloudSync.syncConversationToCloud(authToken, updated);
      }
    }

    emitRunEvent(runState, 'done', donePayload);
    runState.subscribers.clear();

    for (const hook of localRunFinishedHooks) {
      try {
        hook({
          agentId: 'local',
          runId,
          conversationId: runState.conversationId,
          aborted: Boolean(donePayload.aborted),
          exitCode: donePayload.exitCode ?? 0,
          finalResponse: runState.finalResponse || '',
        });
      } catch {
        // ignore
      }
    }

    // Send Telegram notification if enabled (best-effort, non-blocking)
    const durationSec = (Date.now() - new Date(runState.startedAt).getTime()) / 1000;
    notifyService.notifyRunFinished({
      agentName: `Local (${os.hostname()})`,
      conversationId: runState.conversationId,
      prompt: runState.prompt,
      responsePreview: runState.finalResponse || donePayload.stderr || '',
      exitCode: donePayload.exitCode,
      aborted: donePayload.aborted,
      durationSec,
    });
  };

  runState.forceFinalize = finalizeRun;

  const handleParsedLine = (parsed) => {
    const cid =
      parsed.conversation_id ||
      parsed.step_update?.conversation_id ||
      parsed.result?.conversation_id ||
      runState.conversationId;
    if (cid && !runState.conversationId) {
      runState.conversationId = cid;
      const initPatch = {
        cwd: resolvedCwd,
        model,
        last_prompt: String(prompt).slice(0, 500),
      };
      if (customTitle) initPatch.title = customTitle;
      cloudSync.upsertConversationMeta(cid, initPatch);
    }

    if (parsed.event === 'init') {
      runState.lastStatusText = 'AGY đang xử lý...';
    } else if (parsed.event === 'step_update' && parsed.step_update) {
      const su = parsed.step_update;
      if (su.step_type === 'tool') {
        recordLiveReadPath(su);
        runState.lastStatusText = summarizeToolStatusText(
          su.tool_name || su.tool_info?.name,
          su.tool_info?.parameters,
          su.state === 'DONE'
        );
      } else if (su.step_type === 'agent_response') {
        if (su.thinking_delta) runState.lastStatusText = 'Đang suy luận...';
        if (su.text_delta) runState.lastStatusText = 'Đang trả lời...';
      }
    } else if (parsed.event === 'result' && parsed.result) {
      if (parsed.result.response) {
        runState.finalResponse = String(parsed.result.response);
        if (mediaGuard.isMedia400Error(runState.finalResponse)) sawMedia400 = true;
      }
      if (parsed.result.error && mediaGuard.isMedia400Error(parsed.result.error)) {
        sawMedia400 = true;
      }
      const st = String(parsed.result.status || '').toUpperCase();
      if (st === 'INTERRUPTED' || st === 'CANCELLED') {
        runState.interrupted = true;
      }
      // Guarantee run finalizes within 3s after final result even if a grandchild holds stdout/stderr pipe open
      setTimeout(() => {
        if (!runState.finished) {
          killChildTree(child, 'SIGKILL');
          finalizeRun({
            runId,
            conversationId: runState.conversationId,
            exitCode: runState.interrupted ? 130 : 0,
            signal: null,
            aborted: runState.aborted,
            interrupted: Boolean(runState.interrupted),
            stderr: stderrBuf.slice(-2000),
          });
        }
      }, 3000).unref?.();
    }

    emitRunEvent(runState, parsed.event || 'agy_event', parsed);
  };

  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    let nlIndex;
    while ((nlIndex = stdoutBuf.indexOf('\n')) !== -1) {
      const line = stdoutBuf.slice(0, nlIndex).trim();
      stdoutBuf = stdoutBuf.slice(nlIndex + 1);
      if (!line) continue;
      if (mediaGuard.isMedia400Error(line)) sawMedia400 = true;

      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        emitRunEvent(runState, 'log', { line });
        continue;
      }
      handleParsedLine(parsed);
    }
  });

  child.stderr.on('data', (chunk) => {
    const text = stripAnsiAndSpinners(chunk.toString('utf8'));
    stderrBuf += text;
    if (mediaGuard.isMedia400Error(text)) sawMedia400 = true;
    if (text.trim()) {
      emitRunEvent(runState, 'stderr', { text });
    }
  });

  child.on('error', (err) => {
    emitRunEvent(runState, 'error', { error: err.message });
    finalizeRun({
      runId,
      conversationId: runState.conversationId,
      exitCode: 1,
      signal: null,
      aborted: runState.aborted,
      stderr: err.message,
    });
  });

  child.on('close', (code, signal) => {
    if (stdoutBuf.trim()) {
      try {
        handleParsedLine(JSON.parse(stdoutBuf.trim()));
      } catch {
        // ignore
      }
    }
    if (sawMedia400 && !runState.aborted) {
      try {
        const diag = mediaGuard.diagnoseMedia400({
          agyDataDir: config.agyDataDir,
          conversationId: runState.conversationId || '',
          prompt: String(prompt),
          cwd: resolvedCwd,
          liveReadPaths,
        });
        emitRunEvent(runState, 'media_guard_diag', diag);
      } catch {
        // ignore
      }
    }
    finalizeRun({
      runId,
      conversationId: runState.conversationId,
      exitCode: code,
      signal,
      aborted: runState.aborted,
      stderr: stderrBuf.slice(-2000),
    });
  });

  return runState;
}

function onLocalRunFinished(fn) {
  localRunFinishedHooks.add(fn);
}

module.exports = {
  getModels,
  getUsage,
  listConversations,
  getConversationTranscript,
  getArtifactContent,
  deleteConversation,
  startChatRun,
  subscribeToRun,
  findRun,
  stopRunById,
  stopConversationRun,
  listActiveRuns,
  onLocalRunFinished,
};
