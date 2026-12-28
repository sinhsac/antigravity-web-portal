(() => {
  'use strict';

  const STORAGE_TOKEN_KEY = 'myai_jwt_token';
  const STORAGE_AGENT_KEY = 'myai_selected_agent';
  const STORAGE_FONT_KEY = 'myai_term_font_size';
  const STORAGE_HIST_KEY = 'myai_term_history_v1';
  const STORAGE_PINS_KEY = 'myai_term_pins_v1';

  const BUILTIN_PRESETS = [
    { cmd: 'pm2 list', desc: 'Danh sách dịch vụ PM2' },
    { cmd: 'pm2 logs --lines 50 --nostream', desc: 'Xem 50 dòng log PM2 gần nhất' },
    { cmd: 'git status -sb', desc: 'Trạng thái Git ngắn gọn' },
    { cmd: 'git log --oneline -n 15', desc: '15 commit gần nhất' },
    { cmd: 'df -h / && free -h', desc: 'Kiểm tra ổ đĩa và RAM' },
    { cmd: 'ls -la', desc: 'Liệt kê file chi tiết' },
    { cmd: 'htop', desc: 'Giám sát CPU/RAM trực tiếp' },
    { cmd: 'ss -tulpn', desc: 'Các cổng mạng đang lắng nghe' },
    { cmd: 'tail -n 60 /var/log/apache2/error.log', desc: 'Xem 60 dòng Apache error log' },
    { cmd: 'du -sh * | sort -hr | head -n 15', desc: 'Top 15 thư mục nặng nhất' },
  ];

  const $ = (id) => document.getElementById(id);

  function loadJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  const state = {
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || '',
    agents: [],
    currentAgentId: '',
    initialCwd: '',
    tabs: [], // [{ id, label, agentId, cwd, sessionId, status, paneEl, term, fit, abort, inputChain, lineBuf }]
    activeTabId: null,
    tabCounter: 0,
    fontSize: Number(localStorage.getItem(STORAGE_FONT_KEY) || (window.innerWidth <= 900 ? 12 : 13.5)),
    ctrlState: 'off', // 'off' | 'armed' | 'locked'
    altState: 'off',  // 'off' | 'armed'
    lastCtrlTap: 0,
    isZen: false,
    histTab: 'all',
    remoteHistory: [],
    localHistory: loadJsonStorage(STORAGE_HIST_KEY, []),
    pinnedCommands: loadJsonStorage(STORAGE_PINS_KEY, []),
    cmdbarIdx: -1,
  };

  const els = {
    topbar: $('term-topbar'),
    btnExitZen: $('btn-exit-zen'),
    btnBackChat: $('btn-back-chat'),
    agentSelect: $('term-agent-select'),
    tabsWrap: $('term-tabs'),
    btnNewTab: $('btn-new-tab'),
    statusPill: $('term-status-pill'),
    btnFontDec: $('btn-font-dec'),
    btnFontInc: $('btn-font-inc'),
    btnToggleCmdbar: $('btn-toggle-cmdbar'),
    btnToggleHistory: $('btn-toggle-history'),
    btnReconnectTab: $('btn-reconnect-tab'),
    btnToggleZen: $('btn-toggle-zen'),

    panes: $('term-panes'),
    histBackdrop: $('hist-backdrop'),
    histDrawer: $('hist-drawer'),
    btnHistRefresh: $('btn-hist-refresh'),
    btnHistClose: $('btn-hist-close'),
    histSearch: $('hist-search'),
    histList: $('hist-list'),
    histCount: $('hist-count'),

    cmdbarForm: $('cmdbar-form'),
    cmdbarInput: $('cmdbar-input'),
    cmdbarTabBtn: $('cmdbar-tab-btn'),

    deckRowExtra: $('deck-row-extra'),
    btnModCtrl: $('btn-mod-ctrl'),
    btnModAlt: $('btn-mod-alt'),
    btnCkMore: $('btn-ck-more'),
    btnCkPaste: $('btn-ck-paste'),
    btnCkFontDec: $('btn-ck-font-dec'),
    btnCkFontInc: $('btn-ck-font-inc'),
    toasts: $('term-toasts'),
  };

  // ============================================================
  // Utilities
  // ============================================================

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, type = 'info') {
    const div = document.createElement('div');
    div.className = `term-toast term-toast-${type}`;
    div.textContent = msg;
    els.toasts.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s';
      setTimeout(() => div.remove(), 260);
    }, 2600);
  }

  function platformIcon(p, isLocal = false) {
    if (isLocal) return '🖥';
    const s = String(p || '').toLowerCase();
    if (s.includes('win')) return '🪟';
    if (s.includes('darwin') || s.includes('mac')) return '🍎';
    if (s.includes('linux')) return '🐧';
    return '💻';
  }

  function encodeStrToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function decodeBase64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function unescapeSeq(raw) {
    return String(raw || '')
      .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\t/g, '\t')
      .replace(/\\r/g, '\r')
      .replace(/\\n/g, '\n');
  }

  async function apiFetch(url, options = {}) {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (state.currentAgentId && !headers['X-Agent-Id']) headers['X-Agent-Id'] = state.currentAgentId;
    if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      localStorage.removeItem(STORAGE_TOKEN_KEY);
      window.location.href = '/';
      throw new Error('Unauthorized');
    }
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (state.currentAgentId) params.set('agent', state.currentAgentId);
    if (state.initialCwd) params.set('cwd', state.initialCwd);
    const qs = params.toString();
    try {
      window.history.replaceState({}, '', qs ? `/terminal?${qs}` : '/terminal');
    } catch {
      // ignore
    }
    els.btnBackChat.href = qs ? `/?${qs}` : '/';
  }

  // ============================================================
  // Sticky CTRL / ALT Modifiers
  // ============================================================

  function renderModButtons() {
    els.btnModCtrl.classList.toggle('armed', state.ctrlState === 'armed');
    els.btnModCtrl.classList.toggle('locked', state.ctrlState === 'locked');
    els.btnModCtrl.textContent = state.ctrlState === 'locked' ? 'CTRL*' : 'CTRL';
    els.btnModAlt.classList.toggle('armed', state.altState === 'armed');
  }

  function applyModifiersToInput(data) {
    if (!data) return data;
    if (state.ctrlState !== 'off' && data.length === 1) {
      const ch = data.toUpperCase();
      const code = ch.charCodeAt(0);
      let out = data;
      if (code >= 64 && code <= 95) {
        // @, A-Z, [, \, ], ^, _ -> 0x00..0x1F
        out = String.fromCharCode(code - 64);
      } else if (data === ' ') {
        out = '\x00';
      }
      if (state.ctrlState === 'armed') {
        state.ctrlState = 'off';
        renderModButtons();
      }
      return out;
    }
    if (state.altState === 'armed' && data.length === 1) {
      state.altState = 'off';
      renderModButtons();
      return `\x1b${data}`;
    }
    return data;
  }

  // ============================================================
  // Active Tab & Ordered PTY Input Writer
  // ============================================================

  function getActiveTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  function updateStatusBadge() {
    const tab = getActiveTab();
    if (!tab) {
      els.statusPill.className = 't-status-pill t-status-closed';
      els.statusPill.textContent = '○ Trống';
      return;
    }
    if (tab.status === 'live') {
      els.statusPill.className = 't-status-pill t-status-live';
      els.statusPill.textContent = `● Live (${tab.term.cols}×${tab.term.rows})`;
    } else if (tab.status === 'connecting') {
      els.statusPill.className = 't-status-pill t-status-connecting';
      els.statusPill.textContent = '● Kết nối...';
    } else {
      els.statusPill.className = 't-status-pill t-status-closed';
      els.statusPill.textContent = '○ Đã đóng';
    }
  }

  function recordLocalHistory(cmd) {
    const clean = String(cmd || '').trim();
    if (!clean || clean.length < 2 || clean.length > 500) return;
    state.localHistory = [clean, ...state.localHistory.filter((c) => c !== clean)].slice(0, 150);
    try {
      localStorage.setItem(STORAGE_HIST_KEY, JSON.stringify(state.localHistory));
    } catch {
      // ignore quota
    }
    if (!els.histDrawer.classList.contains('hidden')) {
      renderHistoryList();
    }
  }

  function trackTypedCommand(tab, data) {
    if (!tab || !data) return;
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        const cmd = tab.lineBuf.trim();
        if (cmd) recordLocalHistory(cmd);
        tab.lineBuf = '';
      } else if (ch === '\x7f' || ch === '\b') {
        tab.lineBuf = tab.lineBuf.slice(0, -1);
      } else if (ch === '\x03' || ch === '\x15') {
        tab.lineBuf = '';
      } else if (ch >= ' ' && ch !== '\x7f') {
        if (tab.lineBuf.length < 400) tab.lineBuf += ch;
      }
    }
  }

  function sendRawToActiveTab(rawData, { applyMod = false, track = true } = {}) {
    const tab = getActiveTab();
    if (!tab || !tab.sessionId) return;
    const finalData = applyMod ? applyModifiersToInput(rawData) : rawData;
    if (!finalData) return;
    if (track) trackTypedCommand(tab, finalData);

    const sid = tab.sessionId;
    const aid = tab.agentId;
    const payload = encodeStrToBase64(finalData);
    // Chain writes sequentially so rapid key holds (←←←) arrive in strict order
    tab.inputChain = tab.inputChain
      .then(() =>
        apiFetch('/api/terminal/input', {
          method: 'POST',
          headers: aid ? { 'X-Agent-Id': aid } : {},
          body: { sessionId: sid, dataBase64: payload },
        })
      )
      .catch(() => {});
  }

  function fitActiveTab() {
    const tab = getActiveTab();
    if (!tab || !tab.fit) return;
    try {
      tab.fit.fit();
      updateStatusBadge();
      if (tab.sessionId && tab.status === 'live') {
        apiFetch('/api/terminal/resize', {
          method: 'POST',
          headers: tab.agentId ? { 'X-Agent-Id': tab.agentId } : {},
          body: { sessionId: tab.sessionId, cols: tab.term.cols, rows: tab.term.rows },
        }).catch(() => {});
      }
    } catch {
      // ignore fit errors when hidden
    }
  }

  function renderTabsBar() {
    els.tabsWrap.innerHTML = '';
    for (const tab of state.tabs) {
      const el = document.createElement('div');
      el.className = `term-tab${tab.id === state.activeTabId ? ' active' : ''}`;
      el.innerHTML = `<span>${escapeHtml(tab.label)}</span>${state.tabs.length > 1 ? '<button type="button" class="term-tab-close" title="Đóng tab">✕</button>' : ''}`;
      el.addEventListener('click', (e) => {
        if (e.target.closest('.term-tab-close')) return;
        activateTab(tab.id);
      });
      el.querySelector('.term-tab-close')?.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(tab.id);
      });
      els.tabsWrap.appendChild(el);
    }
  }

  function activateTab(tabId) {
    state.activeTabId = tabId;
    for (const t of state.tabs) {
      t.paneEl.classList.toggle('active', t.id === tabId);
    }
    renderTabsBar();
    updateStatusBadge();
    requestAnimationFrame(() => {
      fitActiveTab();
      const active = getActiveTab();
      active?.term?.focus();
    });
  }

  async function closeTab(tabId) {
    const idx = state.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const [tab] = state.tabs.splice(idx, 1);
    tab.abort?.abort();
    if (tab.sessionId) {
      apiFetch('/api/terminal/close', {
        method: 'POST',
        headers: tab.agentId ? { 'X-Agent-Id': tab.agentId } : {},
        body: { sessionId: tab.sessionId },
      }).catch(() => {});
    }
    try {
      tab.term?.dispose();
    } catch {
      // ignore
    }
    tab.paneEl?.remove();
    if (!state.tabs.length) {
      await createTab();
    } else if (state.activeTabId === tabId) {
      const next = state.tabs[Math.min(idx, state.tabs.length - 1)];
      activateTab(next.id);
    } else {
      renderTabsBar();
    }
  }

  async function createTab({ cwd = '' } = {}) {
    if (!window.Terminal) {
      showToast('Không tải được thư viện xterm.js', 'error');
      return;
    }
    const id = `tab-${++state.tabCounter}`;
    const paneEl = document.createElement('div');
    paneEl.className = 'term-pane';
    els.panes.appendChild(paneEl);

    const term = new window.Terminal({
      cursorBlink: true,
      cursorStyle: 'block',
      fontSize: state.fontSize,
      lineHeight: 1.2,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      scrollback: 5000,
      allowProposedApi: true,
      theme: {
        background: '#0b0f17',
        foreground: '#e6edf7',
        cursor: '#60a5fa',
        selectionBackground: 'rgba(59, 130, 246, 0.35)',
        black: '#1e293b',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#fbbf24',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#e2e8f0',
        brightBlack: '#64748b',
        brightRed: '#fca5a5',
        brightGreen: '#86efac',
        brightYellow: '#fde047',
        brightBlue: '#93c5fd',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#ffffff',
      },
    });

    let fit = null;
    if (window.FitAddon?.FitAddon) {
      fit = new window.FitAddon.FitAddon();
      term.loadAddon(fit);
    }

    const tab = {
      id,
      label: `#${state.tabCounter}`,
      agentId: state.currentAgentId,
      cwd: cwd || state.initialCwd || '',
      sessionId: null,
      status: 'connecting',
      paneEl,
      term,
      fit,
      abort: null,
      inputChain: Promise.resolve(),
      lineBuf: '',
    };

    state.tabs.push(tab);
    activateTab(id);
    term.open(paneEl);
    fit?.fit();

    term.onData((data) => {
      if (state.activeTabId !== tab.id) return;
      sendRawToActiveTab(data, { applyMod: true, track: true });
    });

    await startPtyForTab(tab);
    return tab;
  }

  async function startPtyForTab(tab) {
    tab.abort?.abort();
    if (tab.sessionId) {
      apiFetch('/api/terminal/close', {
        method: 'POST',
        headers: tab.agentId ? { 'X-Agent-Id': tab.agentId } : {},
        body: { sessionId: tab.sessionId },
      }).catch(() => {});
      tab.sessionId = null;
    }

    tab.agentId = state.currentAgentId;
    tab.status = 'connecting';
    updateStatusBadge();
    tab.term.reset();
    tab.fit?.fit();
    tab.term.writeln('\x1b[90m⏳ Đang mở phiên Live PTY...\x1b[0m');

    try {
      const opened = await apiFetch('/api/terminal/open', {
        method: 'POST',
        headers: tab.agentId ? { 'X-Agent-Id': tab.agentId } : {},
        body: {
          cwd: tab.cwd || '',
          cols: tab.term.cols || 90,
          rows: tab.term.rows || 26,
        },
      });
      tab.sessionId = opened.sessionId;
      tab.status = 'live';
      if (opened.cwd) {
        const short = opened.cwd.split(/[/\\]/).filter(Boolean).pop() || '/';
        tab.label = `${short}`;
        renderTabsBar();
      }
      updateStatusBadge();
      tab.term.clear();
      tab.term.focus();

      const ac = new AbortController();
      tab.abort = ac;
      const headers = { Authorization: `Bearer ${state.token}` };
      if (tab.agentId) headers['X-Agent-Id'] = tab.agentId;

      const resp = await fetch(`/api/terminal/stream?sessionId=${encodeURIComponent(tab.sessionId)}`, {
        headers,
        signal: ac.signal,
      });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);

      const reader = resp.body.getReader();
      const dec = new TextDecoder('utf-8');
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let ev = 'message';
          const lines = [];
          for (const l of block.split('\n')) {
            if (l.startsWith('event:')) ev = l.slice(6).trim();
            else if (l.startsWith('data:')) lines.push(l.slice(5).trim());
          }
          if (!lines.length) continue;
          let payload;
          try {
            payload = JSON.parse(lines.join('\n'));
          } catch {
            continue;
          }
          if (ev === 'output' && payload.dataBase64) {
            tab.term.write(decodeBase64ToBytes(payload.dataBase64));
          } else if (ev === 'exit') {
            tab.term.writeln(`\r\n\x1b[33m[Phiên terminal đã kết thúc • exit ${payload.exitCode ?? 0} — bấm ↻ để mở lại]\x1b[0m`);
            tab.status = 'closed';
            tab.sessionId = null;
            updateStatusBadge();
          }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        tab.status = 'closed';
        tab.sessionId = null;
        updateStatusBadge();
        tab.term.writeln(`\r\n\x1b[31mLỗi PTY: ${err.message}\x1b[0m`);
      }
    }
  }

  // ============================================================
  // Command History Panel (Machine Shell History + Session + Pins)
  // ============================================================

  async function loadRemoteHistory() {
    try {
      const data = await apiFetch('/api/terminal/history?limit=250');
      state.remoteHistory = Array.isArray(data.commands) ? data.commands : [];
    } catch {
      state.remoteHistory = [];
    }
    if (!els.histDrawer.classList.contains('hidden')) {
      renderHistoryList();
    }
  }

  function togglePinCommand(cmd) {
    if (state.pinnedCommands.includes(cmd)) {
      state.pinnedCommands = state.pinnedCommands.filter((c) => c !== cmd);
    } else {
      state.pinnedCommands = [cmd, ...state.pinnedCommands].slice(0, 60);
    }
    try {
      localStorage.setItem(STORAGE_PINS_KEY, JSON.stringify(state.pinnedCommands));
    } catch {
      // ignore
    }
    renderHistoryList();
  }

  function getMergedHistoryItems() {
    const tab = state.histTab;
    const q = els.histSearch.value.trim().toLowerCase();
    let list = [];

    if (tab === 'presets') {
      list = BUILTIN_PRESETS.map((p) => ({ cmd: p.cmd, desc: p.desc }));
    } else if (tab === 'pinned') {
      list = state.pinnedCommands.map((cmd) => ({ cmd, desc: 'Đã ghim' }));
    } else if (tab === 'session') {
      list = state.localHistory.map((cmd) => ({ cmd, desc: 'Phiên gần đây' }));
    } else {
      // 'all': pinned -> local session -> remote machine shell history
      const seen = new Set();
      const push = (cmd, desc) => {
        if (!cmd || seen.has(cmd)) return;
        seen.add(cmd);
        list.push({ cmd, desc });
      };
      state.pinnedCommands.forEach((c) => push(c, '⭐ Ghim'));
      state.localHistory.forEach((c) => push(c, 'Gần đây'));
      state.remoteHistory.forEach((c) => push(c, 'Shell history'));
      if (list.length < 6) {
        BUILTIN_PRESETS.forEach((p) => push(p.cmd, p.desc));
      }
    }

    if (q) {
      list = list.filter((it) => it.cmd.toLowerCase().includes(q) || (it.desc || '').toLowerCase().includes(q));
    }
    return list;
  }

  function renderHistoryList() {
    const items = getMergedHistoryItems();
    els.histCount.textContent = `${items.length} lệnh`;
    els.histList.innerHTML = '';

    if (!items.length) {
      els.histList.innerHTML = '<div class="hist-empty">Không tìm thấy lệnh phù hợp.</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of items.slice(0, 180)) {
      const isPinned = state.pinnedCommands.includes(item.cmd);
      const row = document.createElement('div');
      row.className = 'hist-row';
      row.innerHTML = `
        <div class="hist-cmd" title="Chạm để điền lệnh vào Terminal">
          <div>${escapeHtml(item.cmd)}</div>
          ${item.desc ? `<div class="hist-cmd-sub">${escapeHtml(item.desc)}</div>` : ''}
        </div>
        <div class="hist-acts">
          <button type="button" class="hist-act-btn ${isPinned ? 'pinned' : ''}" data-act="pin" title="${isPinned ? 'Bỏ ghim' : 'Ghim lệnh'}">★</button>
          <button type="button" class="hist-act-btn" data-act="fill" title="Điền vào dòng lệnh (chưa Enter)">↵</button>
          <button type="button" class="hist-act-btn run" data-act="run" title="Chạy ngay lập tức">▶</button>
        </div>
      `;

      const fillIntoTerminal = () => {
        if (!els.cmdbarForm.classList.contains('hidden')) {
          els.cmdbarInput.value = item.cmd;
          els.cmdbarInput.focus();
        } else {
          sendRawToActiveTab(item.cmd, { applyMod: false, track: true });
          getActiveTab()?.term?.focus();
        }
        if (window.innerWidth <= 900) closeHistoryDrawer();
      };

      const runNow = () => {
        recordLocalHistory(item.cmd);
        sendRawToActiveTab(`${item.cmd}\r`, { applyMod: false, track: false });
        if (window.innerWidth <= 900) closeHistoryDrawer();
        getActiveTab()?.term?.focus();
      };

      row.querySelector('.hist-cmd').addEventListener('click', fillIntoTerminal);
      row.querySelector('[data-act="fill"]').addEventListener('click', fillIntoTerminal);
      row.querySelector('[data-act="run"]').addEventListener('click', runNow);
      row.querySelector('[data-act="pin"]').addEventListener('click', () => togglePinCommand(item.cmd));
      frag.appendChild(row);
    }
    els.histList.appendChild(frag);
  }

  function openHistoryDrawer() {
    els.histDrawer.classList.remove('hidden');
    if (window.innerWidth <= 900) {
      els.histBackdrop.classList.remove('hidden');
    }
    els.btnToggleHistory.classList.add('active');
    renderHistoryList();
    requestAnimationFrame(fitActiveTab);
  }

  function closeHistoryDrawer() {
    els.histDrawer.classList.add('hidden');
    els.histBackdrop.classList.add('hidden');
    els.btnToggleHistory.classList.remove('active');
    requestAnimationFrame(() => {
      fitActiveTab();
      getActiveTab()?.term?.focus();
    });
  }

  // ============================================================
  // Control Key Deck (No keyboard blur + Press-and-Hold Auto-Repeat!)
  // ============================================================

  function bindControlKey(btn, actionFn, repeatable = false) {
    let delayTimer = null;
    let repeatTimer = null;

    const clearTimers = () => {
      clearTimeout(delayTimer);
      clearInterval(repeatTimer);
      delayTimer = null;
      repeatTimer = null;
    };

    btn.addEventListener('pointerdown', (e) => {
      // CRITICAL for iPhone Safari: preventDefault keeps focus inside xterm so virtual keyboard NEVER drops!
      e.preventDefault();
      actionFn();
      if (repeatable) {
        clearTimers();
        delayTimer = setTimeout(() => {
          repeatTimer = setInterval(actionFn, 65);
        }, 320);
      }
    });

    btn.addEventListener('pointerup', clearTimers);
    btn.addEventListener('pointercancel', clearTimers);
    btn.addEventListener('pointerleave', clearTimers);
  }

  function initControlDeck() {
    document.querySelectorAll('.ck-btn[data-seq]').forEach((btn) => {
      const seq = unescapeSeq(btn.dataset.seq);
      const repeatable = btn.dataset.repeat === '1';
      bindControlKey(btn, () => sendRawToActiveTab(seq, { applyMod: false, track: true }), repeatable);
    });

    document.querySelectorAll('.ck-btn[data-raw]').forEach((btn) => {
      const raw = btn.dataset.raw;
      bindControlKey(btn, () => sendRawToActiveTab(raw, { applyMod: true, track: true }), false);
    });

    bindControlKey(els.btnModCtrl, () => {
      const now = Date.now();
      if (state.ctrlState === 'off') {
        state.ctrlState = 'armed';
        state.altState = 'off';
      } else if (state.ctrlState === 'armed' && now - state.lastCtrlTap < 400) {
        state.ctrlState = 'locked';
      } else {
        state.ctrlState = 'off';
      }
      state.lastCtrlTap = now;
      renderModButtons();
    });

    bindControlKey(els.btnModAlt, () => {
      state.altState = state.altState === 'off' ? 'armed' : 'off';
      if (state.altState === 'armed') state.ctrlState = 'off';
      renderModButtons();
    });

    bindControlKey(els.btnCkMore, () => {
      const hidden = els.deckRowExtra.classList.toggle('hidden');
      els.btnCkMore.classList.toggle('active', !hidden);
      requestAnimationFrame(fitActiveTab);
    });

    els.btnCkPaste.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          sendRawToActiveTab(text, { applyMod: false, track: true });
          showToast('Đã dán vào Terminal', 'success');
        }
      } catch {
        const manual = prompt('Dán nội dung cần gửi vào Terminal:');
        if (manual) sendRawToActiveTab(manual, { applyMod: false, track: true });
      }
      getActiveTab()?.term?.focus();
    });

    const changeFont = (delta) => {
      state.fontSize = Math.min(22, Math.max(9, state.fontSize + delta));
      localStorage.setItem(STORAGE_FONT_KEY, String(state.fontSize));
      for (const t of state.tabs) {
        t.term.options.fontSize = state.fontSize;
      }
      fitActiveTab();
      showToast(`Cỡ chữ Terminal: ${state.fontSize}px`, 'info');
    };
    els.btnFontDec?.addEventListener('click', () => changeFont(-1));
    els.btnFontInc?.addEventListener('click', () => changeFont(1));
    bindControlKey(els.btnCkFontDec, () => changeFont(-1));
    bindControlKey(els.btnCkFontInc, () => changeFont(1));
  }

  // ============================================================
  // Optional Mobile Command Input Bar
  // ============================================================

  els.btnToggleCmdbar.addEventListener('click', () => {
    const hidden = els.cmdbarForm.classList.toggle('hidden');
    els.btnToggleCmdbar.classList.toggle('active', !hidden);
    requestAnimationFrame(() => {
      fitActiveTab();
      if (!hidden) els.cmdbarInput.focus();
      else getActiveTab()?.term?.focus();
    });
  });

  els.cmdbarForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const cmd = els.cmdbarInput.value;
    els.cmdbarInput.value = '';
    state.cmdbarIdx = -1;
    if (cmd.trim()) recordLocalHistory(cmd.trim());
    sendRawToActiveTab(`${cmd}\r`, { applyMod: false, track: false });
  });

  bindControlKey(els.cmdbarTabBtn, () => {
    const partial = els.cmdbarInput.value;
    if (partial) {
      sendRawToActiveTab(`${partial}\t`, { applyMod: false, track: true });
      els.cmdbarInput.value = '';
    } else {
      sendRawToActiveTab('\t', { applyMod: false, track: false });
    }
  });

  els.cmdbarInput.addEventListener('keydown', (e) => {
    const hist = [...state.localHistory, ...state.remoteHistory];
    if (!hist.length) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.cmdbarIdx = Math.min(state.cmdbarIdx + 1, hist.length - 1);
      els.cmdbarInput.value = hist[state.cmdbarIdx] || '';
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.cmdbarIdx = Math.max(state.cmdbarIdx - 1, -1);
      els.cmdbarInput.value = state.cmdbarIdx === -1 ? '' : (hist[state.cmdbarIdx] || '');
    }
  });

  // ============================================================
  // Topbar, Zen Mode & iOS Safari visualViewport Engine
  // ============================================================

  function setZenMode(on) {
    state.isZen = on;
    els.topbar.classList.toggle('hidden', on);
    els.btnExitZen.classList.toggle('hidden', !on);
    requestAnimationFrame(fitActiveTab);
  }

  els.btnToggleZen.addEventListener('click', () => setZenMode(true));
  els.btnExitZen.addEventListener('click', () => setZenMode(false));

  els.btnNewTab.addEventListener('click', () => createTab());
  els.btnReconnectTab.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab) startPtyForTab(tab);
  });

  els.btnToggleHistory.addEventListener('click', () => {
    if (els.histDrawer.classList.contains('hidden')) openHistoryDrawer();
    else closeHistoryDrawer();
  });
  els.btnHistClose.addEventListener('click', closeHistoryDrawer);
  els.histBackdrop.addEventListener('click', closeHistoryDrawer);
  els.btnHistRefresh.addEventListener('click', async () => {
    await loadRemoteHistory();
    showToast('Đã làm mới lịch sử lệnh từ máy', 'success');
  });
  els.histSearch.addEventListener('input', renderHistoryList);
  document.querySelectorAll('.hist-tab[data-htab]').forEach((b) => {
    b.addEventListener('click', () => {
      state.histTab = b.dataset.htab;
      document.querySelectorAll('.hist-tab[data-htab]').forEach((x) => x.classList.toggle('active', x === b));
      renderHistoryList();
    });
  });

  els.agentSelect.addEventListener('change', async () => {
    state.currentAgentId = els.agentSelect.value;
    localStorage.setItem(STORAGE_AGENT_KEY, state.currentAgentId);
    state.initialCwd = '';
    syncUrl();
    loadRemoteHistory();
    const tab = getActiveTab();
    if (tab) {
      tab.cwd = '';
      await startPtyForTab(tab);
    }
  });

  function initViewportResizeEngine() {
    let fitTimer = null;
    const triggerFit = () => {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(fitActiveTab, 80);
    };

    const vv = window.visualViewport;
    if (vv) {
      const sync = () => {
        document.documentElement.style.setProperty('--term-vh', `${Math.round(vv.height)}px`);
        const kbOpen = window.innerHeight - vv.height > 120;
        document.body.classList.toggle('keyboard-open', kbOpen);
        if (window.scrollY !== 0) window.scrollTo(0, 0);
        triggerFit();
      };
      vv.addEventListener('resize', sync);
      vv.addEventListener('scroll', sync);
      sync();
    }
    window.addEventListener('resize', triggerFit);
    window.addEventListener('orientationchange', () => setTimeout(fitActiveTab, 220));
  }

  // Cleanup active PTYs when closing browser tab
  window.addEventListener('beforeunload', () => {
    for (const tab of state.tabs) {
      if (tab.sessionId) {
        fetch('/api/terminal/close', {
          method: 'POST',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${state.token}`,
            ...(tab.agentId ? { 'X-Agent-Id': tab.agentId } : {}),
          },
          body: JSON.stringify({ sessionId: tab.sessionId }),
        }).catch(() => {});
      }
    }
  });

  // ============================================================
  // Boot
  // ============================================================

  async function loadAgents(preferredAgent) {
    const data = await apiFetch('/api/agents');
    state.agents = data.agents || [];
    const online = state.agents.filter((a) => a.online);
    const chosen =
      online.find((a) => a.id === preferredAgent) ||
      online.find((a) => a.id === localStorage.getItem(STORAGE_AGENT_KEY)) ||
      online.find((a) => a.id === 'local') ||
      online[0];

    state.currentAgentId = chosen ? chosen.id : '';
    if (state.currentAgentId) localStorage.setItem(STORAGE_AGENT_KEY, state.currentAgentId);

    els.agentSelect.innerHTML = state.agents.length
      ? state.agents
          .map((a) => {
            const label = `${a.online ? '🟢' : '⚪'} ${platformIcon(a.platform, a.isLocal)} ${a.name}${a.online ? '' : ' (offline)'}`;
            return `<option value="${escapeHtml(a.id)}" ${!a.online ? 'disabled' : ''}>${escapeHtml(label)}</option>`;
          })
          .join('')
      : '<option value="">Không có máy online</option>';
    if (state.currentAgentId) els.agentSelect.value = state.currentAgentId;
    syncUrl();
  }

  async function boot() {
    if (!state.token) {
      window.location.href = '/';
      return;
    }
    const qp = new URLSearchParams(window.location.search);
    const paramAgent = qp.get('agent') || '';
    state.initialCwd = qp.get('cwd') || '';

    initControlDeck();
    initViewportResizeEngine();

    try {
      await apiFetch('/api/auth/me');
      await loadAgents(paramAgent);
      if (state.currentAgentId) {
        loadRemoteHistory();
        await createTab({ cwd: state.initialCwd });
      } else {
        showToast('Bạn chưa có PC Agent nào đang online. Hãy mở mục Agents & Keys để kết nối PC.', 'info');
      }
    } catch (err) {
      showToast('Không thể khởi tạo Terminal: ' + err.message, 'error');
    }
  }

  boot();
})();
