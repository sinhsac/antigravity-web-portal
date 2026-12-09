(() => {
  'use strict';

  const STORAGE_TOKEN_KEY = 'myai_jwt_token';
  const STORAGE_PREFS_KEY = 'myai_ui_prefs';
  const STORAGE_LAST_CONV_KEY = 'myai_last_conv_id';
  const STORAGE_THEME_KEY = 'myai_theme';
  const STORAGE_AGENT_KEY = 'myai_selected_agent';

  const state = {
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || '',
    user: null,
    isAdmin: false,
    agents: [],
    currentAgentId: localStorage.getItem(STORAGE_AGENT_KEY) || '',
    agentsModalTab: 'agents',
    lastCreatedKey: null,
    pollTick: 0,
    conversations: [],
    activeRuns: [],
    currentConvId: null,
    currentConv: null,
    models: [],
    workspaces: [],
    quickPrompts: [],
    systemInfo: null,
    isStreaming: false,
    activeRunId: null,
    streamAbortController: null,
    detachedByNav: false,
    streamStartTime: 0,
    streamTimerInterval: null,
    activeRunsPoller: null,
    termHistory: [],
    termHistoryIdx: -1,
    currentFileDir: '',
    currentPreviewFile: null,
    pendingFiles: [],
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  const els = {
    loginView: $('login-view'),
    appView: $('app-view'),
    loginForm: $('login-form'),
    loginUsername: $('login-username'),
    loginPassword: $('login-password'),
    loginError: $('login-error'),
    loginSubmit: $('login-submit'),

    sidebar: $('sidebar'),
    sidebarBackdrop: $('sidebar-backdrop'),
    controlsBackdrop: $('controls-backdrop'),
    btnToggleSidebar: $('btn-toggle-sidebar'),
    mobileBgBadge: $('mobile-bg-badge'),
    hostBadge: $('host-badge'),
    btnNewChat: $('btn-new-chat'),
    selectAgentSidebar: $('select-agent-sidebar'),
    btnOpenAgents: $('btn-open-agents'),
    searchInput: $('search-input'),
    btnRefreshList: $('btn-refresh-list'),
    activeRunsBanner: $('active-runs-banner'),
    convList: $('conv-list'),
    btnOpenSystem: $('btn-open-system'),
    btnOpenFiles: $('btn-open-files'),
    btnCloudSync: $('btn-cloud-sync'),
    btnToggleTheme: $('btn-toggle-theme'),
    userAvatar: $('user-avatar'),
    userName: $('user-name'),
    userRole: $('user-role'),
    btnLogout: $('btn-logout'),

    currentTitle: $('current-title'),
    btnRenameCurrent: $('btn-rename-current'),
    btnExportMd: $('btn-export-md'),
    currentIdBadge: $('current-id-badge'),
    mobileMetaPill: $('mobile-meta-pill'),
    mobileMetaText: $('mobile-meta-text'),
    btnMobileSettings: $('btn-mobile-settings'),
    btnMobileTerminal: $('btn-mobile-terminal'),
    btnMobileNewChat: $('btn-mobile-new-chat'),
    topbarControls: $('topbar-controls'),
    btnCloseControls: $('btn-close-controls'),
    sheetAgentChips: $('sheet-agent-chips'),
    sheetModeSeg: $('sheet-mode-seg'),
    sheetEffortSeg: $('sheet-effort-seg'),
    btnSheetRename: $('btn-sheet-rename'),
    btnSheetExport: $('btn-sheet-export'),
    btnSheetAgents: $('btn-sheet-agents'),
    btnSheetSystem: $('btn-sheet-system'),
    btnSheetFiles: $('btn-sheet-files'),
    btnSheetTheme: $('btn-sheet-theme'),
    btnScrollBottom: $('btn-scroll-bottom'),
    btnComposerShell: $('btn-composer-shell'),
    btnComposerAgent: $('btn-composer-agent'),
    composerAgentLabel: $('composer-agent-label'),
    modalCodeViewer: $('modal-code-viewer'),
    codeViewerTitle: $('code-viewer-title'),
    codeViewerCode: $('code-viewer-code'),
    btnCodeViewerCopy: $('btn-code-viewer-copy'),
    selectAgent: $('select-agent'),
    selectCwd: $('select-cwd'),
    selectModel: $('select-model'),
    selectMode: $('select-mode'),
    selectEffort: $('select-effort'),
    btnToggleTerminal: $('btn-toggle-terminal'),
    artifactsBar: $('artifacts-bar'),
    hljsTheme: $('hljs-theme'),

    chatScroll: $('chat-scroll'),
    welcomeScreen: $('welcome-screen'),
    welcomeStats: $('welcome-stats'),
    quickPromptsGrid: $('quick-prompts-grid'),
    btnManagePrompts: $('btn-manage-prompts'),
    messagesList: $('messages-list'),

    terminalDrawer: $('terminal-drawer'),
    terminalCwdLabel: $('terminal-cwd-label'),
    terminalOutput: $('terminal-output'),
    terminalForm: $('terminal-form'),
    terminalInput: $('terminal-input'),
    terminalRunBtn: $('terminal-run-btn'),
    btnClearTerminal: $('btn-clear-terminal'),
    btnCloseTerminal: $('btn-close-terminal'),

    streamStatusBar: $('stream-status-bar'),
    streamStatusText: $('stream-status-text'),
    streamTimer: $('stream-timer'),
    chatAttachmentsBar: $('chat-attachments-bar'),
    chatFileInput: $('chat-file-input'),
    btnAttachFile: $('btn-attach-file'),
    composerForm: $('composer-form'),
    promptInput: $('prompt-input'),
    btnSend: $('btn-send'),
    btnStop: $('btn-stop'),

    modalSystem: $('modal-system'),
    modalSystemBody: $('modal-system-body'),
    modalFiles: $('modal-files'),
    btnFileUp: $('btn-file-up'),
    filePathInput: $('file-path-input'),
    btnFileGo: $('btn-file-go'),
    fileUploadInput: $('file-upload-input'),
    btnFileUpload: $('btn-file-upload'),
    btnFileSetCwd: $('btn-file-set-cwd'),
    fileList: $('file-list'),
    filePreviewWrap: $('file-preview-wrap'),
    filePreviewTitle: $('file-preview-title'),
    filePreviewContent: $('file-preview-content'),
    fileEditorTextarea: $('file-editor-textarea'),
    btnFileEdit: $('btn-file-edit'),
    btnFileSave: $('btn-file-save'),
    btnFileCancelEdit: $('btn-file-cancel-edit'),
    btnFileDownload: $('btn-file-download'),
    btnClosePreview: $('btn-close-preview'),
    modalArtifact: $('modal-artifact'),
    artifactModalTitle: $('artifact-modal-title'),
    artifactModalBody: $('artifact-modal-body'),
    modalAgents: $('modal-agents'),
    modalAgentsBody: $('modal-agents-body'),
    modalPrompts: $('modal-prompts'),
    modalPromptsBody: $('modal-prompts-body'),
    toastContainer: $('toast-container'),
  };

  // ============================================================
  // Utilities
  // ============================================================

  function getConversationIdFromUrl() {
    const pathMatch = window.location.pathname.match(/^\/c\/([a-zA-Z0-9_-]{8,128})\/?$/);
    if (pathMatch) return pathMatch[1];
    const qp = new URLSearchParams(window.location.search).get('c');
    if (qp && /^[a-zA-Z0-9_-]{8,128}$/.test(qp)) return qp;
    return null;
  }

  function syncUrlToConversation(id, { replace = false } = {}) {
    const targetUrl = id ? `/c/${encodeURIComponent(id)}` : '/';
    const currentUrl = window.location.pathname + window.location.search;
    if (currentUrl === targetUrl) return;
    try {
      if (replace) {
        window.history.replaceState({ convId: id || null }, '', targetUrl);
      } else {
        window.history.pushState({ convId: id || null }, '', targetUrl);
      }
    } catch {
      // ignore history errors
    }
  }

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
    div.className = `toast toast-${type}`;
    div.textContent = msg;
    els.toastContainer.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s';
      setTimeout(() => div.remove(), 260);
    }, 3200);
  }

  function timeAgo(isoStr) {
    if (!isoStr) return '';
    const diff = Math.max(0, Date.now() - new Date(isoStr).getTime());
    const sec = Math.floor(diff / 1000);
    if (sec < 60) return 'vừa xong';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}p trước`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}g trước`;
    const day = Math.floor(hr / 24);
    if (day < 30) return `${day}n trước`;
    return new Date(isoStr).toLocaleDateString('vi-VN');
  }

  function formatUptime(sec) {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function renderMarkdown(mdText) {
    const raw = String(mdText || '');
    if (window.marked && window.DOMPurify) {
      window.marked.setOptions({ breaks: true, gfm: true });
      const html = window.DOMPurify.sanitize(window.marked.parse(raw));
      const wrap = document.createElement('div');
      wrap.innerHTML = html;

      // Enhance code blocks with highlight.js + copy button
      wrap.querySelectorAll('pre').forEach((pre) => {
        const code = pre.querySelector('code');
        const langClass = code?.className || '';
        const langMatch = langClass.match(/language-([a-z0-9_-]+)/i);
        const lang = langMatch ? langMatch[1] : 'code';

        if (code && window.hljs) {
          try {
            window.hljs.highlightElement(code);
          } catch {
            // ignore
          }
        }

        const container = document.createElement('div');
        container.className = 'code-block-wrap';
        const bar = document.createElement('div');
        bar.className = 'code-block-bar';
        bar.innerHTML = `<span>${escapeHtml(lang)}</span><span class="code-block-actions"><button type="button" class="code-copy-btn code-expand-btn" title="Phóng to toàn màn hình">⛶</button><button type="button" class="code-copy-btn code-do-copy">Copy</button></span>`;
        const rawCodeText = code ? code.textContent : pre.textContent;
        const copyBtn = bar.querySelector('.code-do-copy');
        copyBtn.addEventListener('click', () => {
          navigator.clipboard?.writeText(rawCodeText);
          copyBtn.textContent = 'Copied!';
          setTimeout(() => (copyBtn.textContent = 'Copy'), 1500);
        });
        const expandBtn = bar.querySelector('.code-expand-btn');
        expandBtn.addEventListener('click', () => openCodeViewer(rawCodeText, lang));

        pre.parentNode.insertBefore(container, pre);
        container.appendChild(bar);
        container.appendChild(pre);
      });

      return wrap;
    }

    const fallback = document.createElement('div');
    fallback.style.whiteSpace = 'pre-wrap';
    fallback.textContent = raw;
    return fallback;
  }

  function loadLocalPrefs() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function saveLocalPrefs() {
    const prefs = {
      model: els.selectModel.value,
      mode: els.selectMode.value,
      effort: els.selectEffort.value,
      cwd: els.selectCwd.value,
    };
    localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
  }

  async function apiFetch(url, options = {}) {
    const headers = {
      Accept: 'application/json',
      ...(options.headers || {}),
    };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    if (state.currentAgentId && !headers['X-Agent-Id']) {
      headers['X-Agent-Id'] = state.currentAgentId;
    }
    if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }

    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.includes('/api/auth/login')) {
      handleForceLogout(data.error || 'Phiên đăng nhập đã hết hạn.');
      throw new Error(data.error || 'Unauthorized');
    }
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function scrollToBottom(force = false) {
    const el = els.chatScroll;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (force || nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }

  function autoResizeTextarea() {
    const ta = els.promptInput;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 200) + 'px';
  }

  // ============================================================
  // Auth
  // ============================================================

  function showLogin(errorMsg = '') {
    els.appView.classList.add('hidden');
    els.loginView.classList.remove('hidden');
    if (errorMsg) {
      els.loginError.textContent = errorMsg;
      els.loginError.classList.remove('hidden');
    } else {
      els.loginError.classList.add('hidden');
    }
  }

  function handleForceLogout(msg) {
    detachCurrentStream(true);
    clearInterval(state.activeRunsPoller);
    state.activeRunsPoller = null;
    state.token = '';
    state.user = null;
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    showLogin(msg);
  }

  async function initSession() {
    if (!state.token) {
      showLogin();
      return;
    }
    try {
      const me = await apiFetch('/api/auth/me');
      state.user = me.user;
      state.isAdmin = Boolean(me.isAdmin);
      enterWorkspace(me.defaults);
    } catch (err) {
      showLogin(err.message);
    }
  }

  function platformIcon(p, isLocal = false) {
    if (isLocal) return '🖥';
    const s = String(p || '').toLowerCase();
    if (s.includes('win')) return '🪟';
    if (s.includes('darwin') || s.includes('mac')) return '🍎';
    if (s.includes('linux')) return '🐧';
    return '💻';
  }

  function renderAgentSelectors() {
    const opts = state.agents.length
      ? state.agents
          .map((a) => {
            const ico = platformIcon(a.platform, a.isLocal);
            const dot = a.online ? '🟢' : '⚪';
            const suffix = a.online ? (a.activeRuns ? ` (${a.activeRuns} chạy)` : '') : ' (offline)';
            return `<option value="${escapeHtml(a.id)}" ${!a.online ? 'disabled' : ''}>${dot} ${ico} ${escapeHtml(a.name)}${suffix}</option>`;
          })
          .join('')
      : '<option value="">Chưa có PC Agent online</option>';

    if (els.selectAgentSidebar) {
      els.selectAgentSidebar.innerHTML = opts;
      if (state.currentAgentId) els.selectAgentSidebar.value = state.currentAgentId;
    }
    if (els.selectAgent) {
      els.selectAgent.innerHTML = opts;
      if (state.currentAgentId) els.selectAgent.value = state.currentAgentId;
    }
    if (els.sheetAgentChips) {
      els.sheetAgentChips.innerHTML = '';
      if (!state.agents.length) {
        els.sheetAgentChips.innerHTML = '<span class="muted" style="font-size:12.5px;">Chưa có PC Agent online</span>';
      } else {
        for (const a of state.agents) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `sheet-chip${a.id === state.currentAgentId ? ' active' : ''}`;
          btn.disabled = !a.online;
          const ico = platformIcon(a.platform, a.isLocal);
          const dot = a.online ? '🟢' : '⚪';
          btn.textContent = `${dot} ${ico} ${a.name}${a.activeRuns ? ` (${a.activeRuns})` : ''}`;
          btn.addEventListener('click', () => {
            switchAgent(a.id);
            closeControlsSheet();
          });
          els.sheetAgentChips.appendChild(btn);
        }
      }
    }
    updateMobileMetaPill();
  }

  function syncSheetSegmentedControls() {
    if (els.sheetModeSeg) {
      const curMode = els.selectMode.value;
      els.sheetModeSeg.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.mode === curMode);
      });
    }
    if (els.sheetEffortSeg) {
      const curEffort = els.selectEffort.value || '';
      els.sheetEffortSeg.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', (btn.dataset.effort || '') === curEffort);
      });
    }
  }

  function openCodeViewer(codeText, lang = 'code') {
    if (!els.modalCodeViewer || !els.codeViewerCode) return;
    els.codeViewerTitle.textContent = lang || 'code';
    els.codeViewerCode.className = lang && lang !== 'code' ? `language-${lang}` : '';
    els.codeViewerCode.textContent = String(codeText || '');
    if (window.hljs) {
      try {
        window.hljs.highlightElement(els.codeViewerCode);
      } catch {
        // ignore
      }
    }
    els.codeViewerCode.dataset.raw = String(codeText || '');
    els.modalCodeViewer.classList.remove('hidden');
  }

  async function loadAgents({ keepSelection = true } = {}) {
    try {
      const data = await apiFetch('/api/agents');
      state.agents = data.agents || [];
      const onlineList = state.agents.filter((a) => a.online);
      const stillValid = keepSelection && onlineList.some((a) => a.id === state.currentAgentId);
      if (!stillValid) {
        const preferred = onlineList.find((a) => a.id === 'local') || onlineList[0];
        state.currentAgentId = preferred ? preferred.id : '';
        if (state.currentAgentId) {
          localStorage.setItem(STORAGE_AGENT_KEY, state.currentAgentId);
        }
      }
      renderAgentSelectors();
    } catch {
      // non-fatal
    }
  }

  async function switchAgent(nextAgentId) {
    if (!nextAgentId || nextAgentId === state.currentAgentId) return;
    if (state.isStreaming) {
      detachCurrentStream(false);
    }
    state.currentAgentId = nextAgentId;
    localStorage.setItem(STORAGE_AGENT_KEY, nextAgentId);
    renderAgentSelectors();

    // Clear active conversation view when switching to another machine
    startNewChat({ updateUrl: 'replace' });
    const targetObj = state.agents.find((a) => a.id === nextAgentId);
    showToast(`Đã chuyển sang máy: ${targetObj?.name || nextAgentId}`, 'success');

    await Promise.allSettled([
      loadSystemInfo(targetObj?.defaultCwd || ''),
      loadModels(''),
      loadConversations(),
    ]);
  }

  async function enterWorkspace(defaults = {}) {
    els.loginView.classList.add('hidden');
    els.appView.classList.remove('hidden');

    const u = state.user || {};
    els.userName.textContent = u.username || 'admin';
    els.userRole.textContent = `${u.role || 'admin'} • ${u.plan || 'pro'} • hotrogiaiphapso.info`;
    els.userAvatar.textContent = (u.username || 'A').slice(0, 1).toUpperCase();

    const qp = new URLSearchParams(window.location.search);
    const paramAgent = qp.get('agent') || '';
    const paramCwd = qp.get('cwd') || '';
    const paramPrompt = qp.get('prompt') || '';
    if (paramAgent) {
      state.currentAgentId = paramAgent;
      localStorage.setItem(STORAGE_AGENT_KEY, paramAgent);
    }

    const saved = loadLocalPrefs();
    if (saved.mode || defaults.mode) els.selectMode.value = saved.mode || defaults.mode;
    if (saved.effort || defaults.effort) els.selectEffort.value = saved.effort || defaults.effort;
    syncSheetSegmentedControls();

    // Load available agents FIRST so X-Agent-Id is valid for all subsequent calls
    await loadAgents({ keepSelection: true });

    // Load initial data in parallel for the selected agent
    if (state.currentAgentId) {
      const preferredCwd = paramCwd || (state.currentAgentId === 'local' ? (saved.cwd || defaults.cwd) : '');
      await Promise.allSettled([
        loadSystemInfo(preferredCwd),
        loadModels(saved.model || defaults.model),
        loadPreferences(),
        loadConversations(),
      ]);
    } else {
      await loadPreferences();
      els.convList.innerHTML = '<div class="conv-empty">Chưa có PC Agent nào kết nối. Bấm <b>🤖 Keys</b> để kết nối PC của bạn.</div>';
    }

    // Start lightweight background runs + agent status poller (4s)
    clearInterval(state.activeRunsPoller);
    state.activeRunsPoller = setInterval(pollActiveRuns, 4000);

    // If user jumped here from /files with a target CWD or prompt ("Hỏi AGY về file này"), open clean composer ready to go
    if (paramPrompt || paramCwd) {
      startNewChat({ updateUrl: 'replace' });
      if (paramCwd) {
        if (!Array.from(els.selectCwd.options).some((o) => o.value === paramCwd)) {
          const opt = document.createElement('option');
          opt.value = paramCwd;
          opt.textContent = paramCwd;
          els.selectCwd.prepend(opt);
        }
        els.selectCwd.value = paramCwd;
        els.terminalCwdLabel.textContent = paramCwd;
        updateMobileMetaPill();
        saveLocalPrefs();
      }
      if (paramPrompt) {
        els.promptInput.value = paramPrompt;
        autoResizeTextarea();
        els.promptInput.focus();
      }
      return;
    }

    // Restore exact session from URL (/c/<id>) first, then active background run, then last opened session
    const urlConvId = getConversationIdFromUrl();
    const lastConvId = localStorage.getItem(STORAGE_LAST_CONV_KEY);
    if (urlConvId && state.currentAgentId) {
      await openConversation(urlConvId, { updateUrl: 'replace' });
    } else if (state.activeRuns.length > 0) {
      const preferredRun = state.activeRuns.find((r) => r.conversationId === lastConvId) || state.activeRuns[0];
      if (preferredRun.conversationId) {
        await openConversation(preferredRun.conversationId, { updateUrl: 'replace' });
      } else {
        await attachToStandaloneRun(preferredRun);
      }
    } else if (lastConvId && state.conversations.some((c) => c.id === lastConvId)) {
      await openConversation(lastConvId, { updateUrl: 'replace' });
    }
  }

  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.loginError.classList.add('hidden');
    els.loginSubmit.disabled = true;
    els.loginSubmit.textContent = 'Đang xác thực...';

    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: {
          username: els.loginUsername.value.trim(),
          password: els.loginPassword.value,
        },
      });
      state.token = data.token;
      state.user = data.user;
      localStorage.setItem(STORAGE_TOKEN_KEY, data.token);
      els.loginPassword.value = '';
      await initSession();
      showToast(`Chào mừng ${data.user.username}!`, 'success');
    } catch (err) {
      els.loginError.textContent = err.message;
      els.loginError.classList.remove('hidden');
    } finally {
      els.loginSubmit.disabled = false;
      els.loginSubmit.textContent = 'Đăng nhập vào máy chủ';
    }
  });

  els.btnLogout.addEventListener('click', async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    handleForceLogout('');
    showToast('Đã đăng xuất', 'info');
  });

  // ============================================================
  // Data Loading (Models, System, Preferences, Conversations)
  // ============================================================

  async function loadModels(preferredModel) {
    try {
      const data = await apiFetch('/api/agy/models');
      state.models = data.models || [];
      if (state.models.length > 0) {
        els.selectModel.innerHTML = state.models
          .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
          .join('');
        const target = preferredModel || data.defaultModel;
        if (state.models.some((m) => m.id === target)) {
          els.selectModel.value = target;
        }
        updateMobileMetaPill();
      }
    } catch (err) {
      showToast('Không tải được danh sách model: ' + err.message, 'error');
    }
  }

  function populateCwdSelect(workspaces, preferredCwd) {
    state.workspaces = workspaces || [];
    const options = state.workspaces.map(
      (w) => `<option value="${escapeHtml(w.path)}">${escapeHtml(w.name)}</option>`
    );
    if (preferredCwd && !state.workspaces.some((w) => w.path === preferredCwd)) {
      options.unshift(`<option value="${escapeHtml(preferredCwd)}">${escapeHtml(preferredCwd)}</option>`);
    }
    els.selectCwd.innerHTML = options.join('');
    if (preferredCwd) els.selectCwd.value = preferredCwd;
    els.terminalCwdLabel.textContent = els.selectCwd.value || '';
    updateMobileMetaPill();
  }

  async function loadSystemInfo(preferredCwd) {
    try {
      const info = await apiFetch('/api/system/info');
      state.systemInfo = info;
      els.hostBadge.textContent = `${info.user}@${info.hostname}`;
      populateCwdSelect(info.workspaces, preferredCwd || info.defaultCwd);
      renderWelcomeStats(info);
    } catch {
      // non-fatal
    }
  }

  function renderWelcomeStats(info) {
    if (!info) return;
    const onlinePm2 = (info.pm2 || []).filter((p) => p.status === 'online').length;
    els.welcomeStats.innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Máy chủ</div>
        <div class="stat-value">${escapeHtml(info.hostname)}</div>
        <div class="stat-sub">Uptime ${formatUptime(info.uptimeSeconds)} • ${info.cpuCount} CPU</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">RAM sử dụng</div>
        <div class="stat-value">${info.memory.usedPercent}%</div>
        <div class="stat-sub">${info.memory.usedMB} / ${info.memory.totalMB} MB</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Ổ đĩa (/)</div>
        <div class="stat-value">${escapeHtml(info.disk?.usePercent || 'N/A')}</div>
        <div class="stat-sub">Trống ${escapeHtml(info.disk?.avail || '?')} / ${escapeHtml(info.disk?.size || '?')}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">PM2 Services</div>
        <div class="stat-value">${onlinePm2} / ${(info.pm2 || []).length}</div>
        <div class="stat-sub">Load: ${(info.loadAvg || []).join(' ')}</div>
      </div>
    `;
  }

  async function loadPreferences() {
    try {
      const data = await apiFetch('/api/preferences');
      state.quickPrompts = data.quickPrompts || [];
      renderQuickPrompts();
    } catch {
      // ignore
    }
  }

  function renderQuickPrompts() {
    els.quickPromptsGrid.innerHTML = '';
    for (const qp of state.quickPrompts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-prompt-card';
      btn.innerHTML = `
        <div class="qp-title">${escapeHtml(qp.label)}</div>
        <div class="qp-desc">${escapeHtml(qp.prompt)}</div>
      `;
      btn.addEventListener('click', () => {
        els.promptInput.value = qp.prompt;
        autoResizeTextarea();
        els.promptInput.focus();
      });
      els.quickPromptsGrid.appendChild(btn);
    }
  }

  async function loadConversations() {
    const q = els.searchInput.value.trim();
    try {
      const data = await apiFetch(`/api/conversations?limit=150&q=${encodeURIComponent(q)}`);
      state.conversations = data.conversations || [];
      state.activeRuns = data.activeRuns || [];
      renderActiveRunsBanner();
      renderConversationList();
    } catch (err) {
      els.convList.innerHTML = `<div class="conv-empty">Lỗi tải lịch sử: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function pollActiveRuns() {
    if (!state.token) return;
    state.pollTick++;
    if (state.pollTick % 3 === 0) {
      loadAgents({ keepSelection: true }).catch(() => {});
    }
    if (!state.currentAgentId) return;
    try {
      const prevCount = state.activeRuns.length;
      const prevIds = state.activeRuns.map((r) => r.runId).join(',');
      const data = await apiFetch('/api/chat/active');
      state.activeRuns = data.activeRuns || [];
      renderActiveRunsBanner();
      const nextIds = state.activeRuns.map((r) => r.runId).join(',');
      // Refresh sidebar list whenever background runs start or finish
      if (prevIds !== nextIds || (prevCount > 0 && state.activeRuns.length === 0)) {
        await loadConversations();
      }
    } catch {
      // ignore transient network glitches
    }
  }

  function renderActiveRunsBanner() {
    const hasActive = Boolean(state.activeRuns && state.activeRuns.length);
    els.mobileBgBadge?.classList.toggle('hidden', !hasActive);
    if (!hasActive) {
      els.activeRunsBanner.classList.add('hidden');
      els.activeRunsBanner.innerHTML = '';
      return;
    }
    els.activeRunsBanner.classList.remove('hidden');
    els.activeRunsBanner.innerHTML = `
      <div class="active-runs-title">
        <span class="conv-running-dot"></span>
        <span>Đang chạy ẩn (${state.activeRuns.length})</span>
      </div>
    `;
    for (const run of state.activeRuns) {
      const pill = document.createElement('div');
      pill.className = 'active-run-pill';
      pill.innerHTML = `
        <div class="active-run-info">
          <div class="active-run-prompt">${escapeHtml(run.promptPreview || 'Đang xử lý...')}</div>
          <div class="active-run-status">${escapeHtml(run.lastStatusText || 'Đang chạy...')}</div>
        </div>
        <button type="button" class="icon-btn icon-btn-xs icon-btn-danger btn-stop-bg" title="Dừng tác vụ này">■</button>
      `;
      pill.addEventListener('click', (e) => {
        if (e.target.closest('.btn-stop-bg')) return;
        closeMobileSidebar();
        if (run.conversationId) {
          openConversation(run.conversationId);
        } else {
          attachToStandaloneRun(run);
        }
      });
      pill.querySelector('.btn-stop-bg').addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await apiFetch('/api/chat/stop', {
            method: 'POST',
            body: { runId: run.runId, conversationId: run.conversationId },
          });
          showToast('Đã gửi lệnh dừng tác vụ chạy ẩn', 'info');
          setTimeout(pollActiveRuns, 400);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      els.activeRunsBanner.appendChild(pill);
    }
  }

  function renderConversationList() {
    if (!state.conversations.length) {
      els.convList.innerHTML = '<div class="conv-empty">Chưa có cuộc trò chuyện nào.</div>';
      return;
    }

    els.convList.innerHTML = '';
    for (const c of state.conversations) {
      const item = document.createElement('div');
      item.className = `conv-item${c.id === state.currentConvId ? ' active' : ''}`;
      const shortCwd = (c.cwd || '').split('/').filter(Boolean).pop() || '/';
      item.innerHTML = `
        <div class="conv-item-top">
          ${c.isRunning ? '<span class="conv-running-dot" title="Đang chạy"></span>' : ''}
          <span class="conv-item-title">${c.pinned ? '📌 ' : ''}${escapeHtml(c.title)}</span>
          <span class="conv-item-actions">
            <button class="icon-btn icon-btn-xs btn-pin" title="${c.pinned ? 'Bỏ ghim' : 'Ghim'}">📌</button>
            <button class="icon-btn icon-btn-xs btn-del icon-btn-danger" title="Xóa">🗑</button>
          </span>
        </div>
        <div class="conv-item-meta">
          <span class="conv-item-cwd" title="${escapeHtml(c.cwd)}">/${escapeHtml(shortCwd)}</span>
          <span>${timeAgo(c.lastModified)}</span>
        </div>
      `;

      item.addEventListener('click', (e) => {
        if (e.target.closest('.btn-pin') || e.target.closest('.btn-del')) return;
        openConversation(c.id);
        closeMobileSidebar();
      });

      item.querySelector('.btn-pin').addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await apiFetch(`/api/conversations/${encodeURIComponent(c.id)}`, {
            method: 'PATCH',
            body: { pinned: !c.pinned },
          });
          await loadConversations();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      item.querySelector('.btn-del').addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm(`Xóa vĩnh viễn cuộc trò chuyện "${c.title}"?`)) return;
        try {
          await apiFetch(`/api/conversations/${encodeURIComponent(c.id)}`, { method: 'DELETE' });
          if (state.currentConvId === c.id) {
            startNewChat();
          }
          await loadConversations();
          showToast('Đã xóa cuộc trò chuyện', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      els.convList.appendChild(item);
    }
  }

  function detachCurrentStream(silent = false) {
    if (!state.isStreaming) return;
    state.detachedByNav = true;
    state.streamAbortController?.abort();
    setStreamingUi(false);
    if (!silent) {
      showToast('Tác vụ vẫn tiếp tục chạy ẩn trên máy chủ — mở lại chat để xem tiếp.', 'info');
    }
  }

  function startNewChat({ updateUrl = 'push' } = {}) {
    if (state.isStreaming) {
      detachCurrentStream(false);
    }
    state.currentConvId = null;
    state.currentConv = null;
    localStorage.removeItem(STORAGE_LAST_CONV_KEY);
    if (updateUrl) {
      syncUrlToConversation(null, { replace: updateUrl === 'replace' });
    }
    els.currentTitle.textContent = 'Cuộc trò chuyện mới';
    els.btnRenameCurrent.classList.add('hidden');
    els.btnExportMd?.classList.add('hidden');
    els.btnSheetRename?.classList.add('hidden');
    els.btnSheetExport?.classList.add('hidden');
    els.currentIdBadge.classList.add('hidden');
    els.artifactsBar.classList.add('hidden');
    els.messagesList.innerHTML = '';
    els.messagesList.classList.add('hidden');
    els.welcomeScreen.classList.remove('hidden');
    renderConversationList();
    els.promptInput.focus();
  }

  async function openConversation(id, { updateUrl = 'push' } = {}) {
    // Allow switching freely while another conversation keeps running in background!
    if (state.isStreaming && state.currentConvId === id) {
      return;
    }
    if (state.isStreaming) {
      detachCurrentStream(false);
    }

    try {
      const data = await apiFetch(`/api/conversations/${encodeURIComponent(id)}`);
      state.currentConvId = data.id;
      state.currentConv = data;
      localStorage.setItem(STORAGE_LAST_CONV_KEY, data.id);
      if (updateUrl) {
        syncUrlToConversation(data.id, { replace: updateUrl === 'replace' });
      }

      els.currentTitle.textContent = data.title || `Session ${data.id.slice(0, 8)}`;
      els.btnRenameCurrent.classList.remove('hidden');
      els.btnExportMd?.classList.remove('hidden');
      els.btnSheetRename?.classList.remove('hidden');
      els.btnSheetExport?.classList.remove('hidden');
      els.currentIdBadge.textContent = data.id.slice(0, 8);
      els.currentIdBadge.dataset.fullId = data.id;
      els.currentIdBadge.classList.remove('hidden');

      if (data.cwd) {
        if (!Array.from(els.selectCwd.options).some((o) => o.value === data.cwd)) {
          const opt = document.createElement('option');
          opt.value = data.cwd;
          opt.textContent = data.cwd;
          els.selectCwd.prepend(opt);
        }
        els.selectCwd.value = data.cwd;
        els.terminalCwdLabel.textContent = data.cwd;
      }

      if (data.model && Array.from(els.selectModel.options).some((o) => o.value === data.model)) {
        els.selectModel.value = data.model;
      }
      updateMobileMetaPill();

      renderArtifactsBar(data.id, data.artifacts || []);
      renderMessages(data.messages || []);
      renderConversationList();
      scrollToBottom(true);

      // If this conversation is actively running in background, live-attach & replay progress!
      if (data.activeRun) {
        await attachToRun(data.activeRun);
      }
    } catch (err) {
      showToast('Không thể mở cuộc trò chuyện: ' + err.message, 'error');
    }
  }

  async function attachToStandaloneRun(run) {
    if (state.isStreaming) detachCurrentStream(true);
    state.currentConvId = run.conversationId || null;
    els.currentTitle.textContent = (run.promptPreview || 'Tác vụ đang chạy ẩn').slice(0, 60);
    els.messagesList.innerHTML = '';
    els.welcomeScreen.classList.add('hidden');
    els.messagesList.classList.remove('hidden');
    await attachToRun({
      runId: run.runId,
      conversationId: run.conversationId,
      prompt: run.promptPreview || 'Đang chạy...',
      model: run.model,
      startedAt: run.startedAt,
      lastStatusText: run.lastStatusText,
    });
  }

  function renderArtifactsBar(convId, artifacts) {
    if (!artifacts.length) {
      els.artifactsBar.classList.add('hidden');
      return;
    }
    els.artifactsBar.classList.remove('hidden');
    els.artifactsBar.innerHTML = '<span class="muted">Artifacts:</span>';
    for (const a of artifacts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = `📄 ${a.name}`;
      btn.addEventListener('click', () => openArtifactModal(convId, a.name));
      els.artifactsBar.appendChild(btn);
    }
  }

  async function openArtifactModal(convId, name) {
    els.artifactModalTitle.textContent = name;
    els.artifactModalBody.innerHTML = '<div class="muted">Đang tải...</div>';
    els.modalArtifact.classList.remove('hidden');
    try {
      const data = await apiFetch(`/api/conversations/${encodeURIComponent(convId)}/artifacts/${encodeURIComponent(name)}`);
      els.artifactModalBody.innerHTML = '';
      els.artifactModalBody.appendChild(renderMarkdown(data.content));
    } catch (err) {
      els.artifactModalBody.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  }

  // ============================================================
  // Message Rendering
  // ============================================================

  function renderMessages(messages) {
    els.welcomeScreen.classList.add('hidden');
    els.messagesList.classList.remove('hidden');
    els.messagesList.innerHTML = '';

    for (const msg of messages) {
      if (msg.role === 'user') {
        els.messagesList.appendChild(createUserMessageEl(msg.text));
      } else if (msg.role === 'system') {
        const sys = document.createElement('div');
        sys.className = 'msg-system';
        sys.textContent = msg.text;
        els.messagesList.appendChild(sys);
      } else if (msg.role === 'assistant') {
        els.messagesList.appendChild(createAssistantMessageEl(msg));
      }
    }
  }

  function createUserMessageEl(text) {
    const wrap = document.createElement('div');
    wrap.className = 'msg msg-user';
    const bubble = document.createElement('div');
    bubble.className = 'msg-user-bubble';
    bubble.textContent = text;
    wrap.appendChild(bubble);

    const actions = document.createElement('div');
    actions.className = 'msg-user-actions';
    actions.innerHTML = `
      <button type="button" class="msg-mini-btn btn-copy-user" title="Copy tin nhắn">📋 Copy</button>
      <button type="button" class="msg-mini-btn btn-reuse-user" title="Điền lại vào ô nhập">↻ Dùng lại</button>
    `;
    actions.querySelector('.btn-copy-user').addEventListener('click', (e) => {
      navigator.clipboard?.writeText(text);
      const b = e.currentTarget;
      b.textContent = '✓ Copied';
      setTimeout(() => (b.textContent = '📋 Copy'), 1400);
    });
    actions.querySelector('.btn-reuse-user').addEventListener('click', () => {
      els.promptInput.value = text;
      autoResizeTextarea();
      els.promptInput.focus();
    });
    wrap.appendChild(actions);
    return wrap;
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
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (
          (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
          (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
          (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
          trimmed === 'true' ||
          trimmed === 'false' ||
          /^-?\d+(\.\d+)?$/.test(trimmed)
        ) {
          try {
            out[k] = JSON.parse(trimmed);
            continue;
          } catch {
            // keep string
          }
        }
      }
      out[k] = v;
    }
    return out;
  }

  function splitFilePath(rawPath) {
    const full = String(rawPath || '').trim().replace(/\/+$/, '');
    if (!full) return { fileName: '', dirDisplay: '', fullPath: '' };
    const idx = full.lastIndexOf('/');
    const fileName = idx >= 0 ? full.slice(idx + 1) : full;
    let dir = idx >= 0 ? full.slice(0, idx) || '/' : '.';
    // Shorten standard workspace root prefix for readability on mobile
    const prefixes = [
      '/var/www/html/sites/sunbabe/public_html/',
      '/var/www/html/sites/sunbabe/',
    ];
    for (const p of prefixes) {
      if (dir === p.slice(0, -1)) {
        dir = p.includes('public_html') ? 'public_html/' : '~/';
        break;
      }
      if (dir.startsWith(p)) {
        dir = dir.slice(p.length) + '/';
        break;
      }
    }
    if (!dir.endsWith('/')) dir += '/';
    return { fileName, dirDisplay: dir, fullPath: full };
  }

  function parseCommandExitCode(output) {
    if (!output) return null;
    const m = String(output).match(/Command exited with code\s+(-?\d+)/i);
    return m ? Number(m[1]) : null;
  }

  function formatToolLiveStatus(toolName, rawParams, isDone) {
    const name = String(toolName || 'tool');
    const args = normalizeToolArgs(rawParams);
    if (name === 'run_command') {
      const cmd = String(args.CommandLine || args.command || '').trim();
      const label = args.toolSummary || (cmd ? cmd.slice(0, 55) : 'lệnh');
      return isDone ? `Chạy xong: ${label}` : `Đang chạy lệnh: ${label}`;
    }
    if (name === 'update_steps' && Array.isArray(args.steps)) {
      const done = args.steps.filter((s) => s.status === 'done').length;
      return `Tiến độ: ${done}/${args.steps.length} bước hoàn tất`;
    }
    const fp = args.Path || args.TargetFile || args.AbsolutePath || args.DirectoryPath || args.SearchPath || args.SearchDirectory;
    if (fp) {
      const { fileName, dirDisplay } = splitFilePath(fp);
      const actionMap = {
        read_file: 'đọc file',
        view_file: 'đọc file',
        edit_file: 'sửa file',
        replace_file_content: 'sửa file',
        multi_replace_file_content: 'sửa file',
        write_file: 'ghi file',
        write_to_file: 'ghi file',
        list_dir: 'xem thư mục',
        grep_search: 'tìm trong',
        find_by_name: 'tìm file trong',
      };
      const act = actionMap[name] || name;
      return isDone ? `Đã ${act}: ${fileName} (${dirDisplay})` : `Đang ${act}: ${fileName} (${dirDisplay})...`;
    }
    return isDone ? `Hoàn tất ${name}, đang phân tích...` : `Đang thực thi ${name}...`;
  }

  function summarizeToolArgs(name, args) {
    if (!args || typeof args !== 'object') return '';
    if (args.CommandLine) return String(args.CommandLine);
    if (args.Path) return String(args.Path);
    if (args.query) return String(args.query);
    if (args.Prompt) return String(args.Prompt).slice(0, 80);
    const vals = Object.values(args).filter((v) => typeof v === 'string');
    return vals.length ? vals[0].slice(0, 90) : '';
  }

  function createStepsCardEl(steps, isActive = false) {
    const list = Array.isArray(steps) ? steps : [];
    const total = list.length;
    const doneCount = list.filter((s) => s.status === 'done').length;
    const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

    const card = document.createElement('div');
    card.className = 'steps-card';
    card.dataset.toolType = 'update_steps';

    const header = document.createElement('div');
    header.className = 'steps-header';
    header.innerHTML = `
      <span class="steps-title">📋 Tiến độ thực hiện</span>
      <span class="steps-counter">${doneCount}/${total} xong${pct === 100 ? ' ✓' : ''}</span>
    `;
    card.appendChild(header);

    const track = document.createElement('div');
    track.className = 'steps-progress-track';
    track.innerHTML = `<div class="steps-progress-fill" style="width:${pct}%"></div>`;
    card.appendChild(track);

    const rows = document.createElement('div');
    rows.className = 'steps-list';

    const statusMeta = {
      done: { ico: '✓', label: 'Xong' },
      in_progress: { ico: '<span class="spinner"></span>', label: 'Đang chạy' },
      pending: { ico: '○', label: 'Chờ' },
      failed: { ico: '✕', label: 'Lỗi' },
      skipped: { ico: '–', label: 'Bỏ qua' },
    };

    for (const s of list) {
      const st = statusMeta[s.status] ? s.status : 'pending';
      // If loaded from completed history and a step was still marked in_progress, keep honest label
      const meta = statusMeta[st];
      const row = document.createElement('div');
      row.className = `step-row step-${st}`;
      row.innerHTML = `
        <span class="step-ico">${meta.ico}</span>
        <span class="step-text">${escapeHtml(s.title || '')}</span>
        <span class="step-badge step-badge-${st}">${meta.label}</span>
      `;
      rows.appendChild(row);
    }

    card.appendChild(rows);
    return card;
  }

  function createCommandCardEl(tool, args) {
    const cmd = String(args.CommandLine || args.command || '').trim();
    const summaryTitle = String(args.toolSummary || '').trim();
    const exitCode = tool.status === 'active' ? null : parseCommandExitCode(tool.output);
    const isErr = exitCode !== null && exitCode !== 0;

    const details = document.createElement('details');
    details.className = `tool-block tool-cmd${tool.status === 'active' ? ' tool-active' : ''}${isErr ? ' tool-failed' : ''}`;

    const statusIcon =
      tool.status === 'active'
        ? '<span class="spinner"></span>'
        : isErr
          ? '<span style="color: var(--red);">✕</span>'
          : '<span style="color: var(--green);">✓</span>';

    const exitBadge =
      exitCode !== null
        ? `<span class="tool-meta-chip ${isErr ? 'tool-exit-err' : 'tool-exit-ok'}">exit ${exitCode}</span>`
        : '';
    const durText = tool.durationSeconds ? `<span class="tool-dur">${tool.durationSeconds.toFixed(1)}s</span>` : '';

    const summary = document.createElement('summary');
    summary.innerHTML = `
      <span class="tool-status-ico">${statusIcon}</span>
      <span class="tool-ico-badge tool-pill-cmd" title="Chạy lệnh">$_</span>
      <span class="tool-summary-arg">${escapeHtml(summaryTitle || cmd || 'run_command')}</span>
      ${exitBadge}
      ${durText}
    `;
    details.appendChild(summary);

    // Always-visible command preview strip so user sees EXACTLY what command runs without clicking!
    if (cmd) {
      const preview = document.createElement('div');
      preview.className = 'tool-cmd-preview';
      preview.innerHTML = `<span class="cmd-dollar">$</span><span class="tool-cmd-preview-text">${escapeHtml(cmd)}</span>`;
      details.appendChild(preview);
    }

    const body = document.createElement('div');
    body.className = 'tool-body';
    if (cmd) {
      const lbl = document.createElement('div');
      lbl.className = 'tool-label';
      lbl.textContent = 'Lệnh thực thi';
      const pre = document.createElement('pre');
      pre.className = 'tool-pre';
      pre.textContent = `$ ${cmd}`;
      body.appendChild(lbl);
      body.appendChild(pre);
    }
    if (tool.output) {
      const lbl = document.createElement('div');
      lbl.className = 'tool-label';
      lbl.textContent = 'Kết quả đầu ra';
      const pre = document.createElement('pre');
      pre.className = 'tool-pre';
      pre.textContent = tool.output;
      body.appendChild(lbl);
      body.appendChild(pre);
    }
    details.appendChild(body);
    return details;
  }

  function createFileToolCardEl(tool, args) {
    const name = String(tool.name || '');
    const rawPath =
      args.Path ||
      args.TargetFile ||
      args.AbsolutePath ||
      args.DirectoryPath ||
      args.SearchPath ||
      args.SearchDirectory ||
      '';
    const { fileName, dirDisplay, fullPath } = splitFilePath(rawPath);

    let pillClass = 'tool-pill-read';
    let badgeIco = '📖';
    let badgeTitle = 'Đọc file';
    if (name === 'edit_file' || name === 'replace_file_content' || name === 'multi_replace_file_content' || name === 'sed_file') {
      pillClass = 'tool-pill-edit';
      badgeIco = '✏️';
      badgeTitle = 'Sửa file';
    } else if (name === 'write_file' || name === 'write_to_file') {
      pillClass = 'tool-pill-write';
      badgeIco = '📝';
      badgeTitle = 'Ghi file';
    } else if (name === 'list_dir') {
      pillClass = 'tool-pill-dir';
      badgeIco = '📁';
      badgeTitle = 'Xem thư mục';
    } else if (name === 'grep_search' || name === 'find_by_name') {
      pillClass = 'tool-pill-search';
      badgeIco = '🔍';
      badgeTitle = 'Tìm kiếm';
    }

    const chips = [];
    if (args.StartLine || args.EndLine) {
      chips.push(`L${args.StartLine || 1}-${args.EndLine || 'end'}`);
    }
    const multiCount = Array.isArray(args.Edits)
      ? args.Edits.length
      : Array.isArray(args.ReplacementChunks)
        ? args.ReplacementChunks.length
        : 0;
    if (multiCount > 0) {
      chips.push(`${multiCount}x`);
    }
    if (args.Query || args.Pattern) {
      chips.push(`"${String(args.Query || args.Pattern).slice(0, 32)}"`);
    }

    const details = document.createElement('details');
    details.className = `tool-block tool-file${tool.status === 'active' ? ' tool-active' : ''}`;

    const statusIcon =
      tool.status === 'active'
        ? '<span class="spinner"></span>'
        : '<span style="color: var(--green);">✓</span>';
    const durText = tool.durationSeconds ? `<span class="tool-dur">${tool.durationSeconds.toFixed(1)}s</span>` : '';

    const primaryDisplay = fileName || fullPath || name;
    const chipsHtml = chips.map((c) => `<span class="tool-meta-chip">${escapeHtml(c)}</span>`).join('');

    const summary = document.createElement('summary');
    summary.title = fullPath ? `${badgeTitle}: ${fullPath}` : badgeTitle;
    summary.innerHTML = `
      <span class="tool-status-ico">${statusIcon}</span>
      <span class="tool-ico-badge ${pillClass}" title="${escapeHtml(badgeTitle)}">${badgeIco}</span>
      <span class="tool-main-info">
        <span class="tool-primary-line">
          <span class="tool-file-name">${escapeHtml(primaryDisplay)}</span>
          ${chipsHtml}
        </span>
        ${dirDisplay ? `<span class="tool-file-dir">${escapeHtml(dirDisplay)}</span>` : ''}
      </span>
      ${durText}
    `;
    details.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'tool-body';

    if (fullPath) {
      const lbl = document.createElement('div');
      lbl.className = 'tool-label';
      lbl.textContent = 'Đường dẫn đầy đủ';
      const pre = document.createElement('pre');
      pre.className = 'tool-pre';
      pre.textContent = fullPath;
      body.appendChild(lbl);
      body.appendChild(pre);
    }

    let renderedDetail = false;

    // Nice red/green diff preview for ALL edit variants (edit_file, replace_file_content, multi_replace_file_content)
    if (name === 'edit_file' || name === 'replace_file_content' || name === 'multi_replace_file_content' || name === 'sed_file') {
      let editPairs = [];
      if (Array.isArray(args.Edits)) {
        editPairs = args.Edits.map((e) => ({
          Target: e.Target ?? e.TargetContent,
          Replacement: e.Replacement ?? e.ReplacementContent,
          StartLine: e.StartLine,
          EndLine: e.EndLine,
        }));
      } else if (Array.isArray(args.ReplacementChunks)) {
        editPairs = args.ReplacementChunks.map((e) => ({
          Target: e.TargetContent ?? e.Target,
          Replacement: e.ReplacementContent ?? e.Replacement,
          StartLine: e.StartLine,
          EndLine: e.EndLine,
        }));
      } else if (args.Target !== undefined || args.Replacement !== undefined) {
        editPairs = [{ Target: args.Target, Replacement: args.Replacement, StartLine: args.StartLine, EndLine: args.EndLine }];
      } else if (args.TargetContent !== undefined || args.ReplacementContent !== undefined) {
        editPairs = [{ Target: args.TargetContent, Replacement: args.ReplacementContent, StartLine: args.StartLine, EndLine: args.EndLine }];
      }

      if (editPairs.length > 0) {
        renderedDetail = true;
        const lbl = document.createElement('div');
        lbl.className = 'tool-label';
        lbl.textContent = `Chi tiết thay đổi (${editPairs.length} vùng)`;
        body.appendChild(lbl);

        for (const pair of editPairs.slice(0, 20)) {
          const diffWrap = document.createElement('div');
          diffWrap.className = 'tool-diff-pair';
          if (pair.StartLine || pair.EndLine) {
            const lineTag = document.createElement('div');
            lineTag.className = 'tool-label';
            lineTag.style.padding = '4px 10px 0';
            lineTag.textContent = `Dòng ${pair.StartLine || '?'} - ${pair.EndLine || '?'}`;
            diffWrap.appendChild(lineTag);
          }
          if (pair.Target !== undefined && String(pair.Target).length > 0) {
            const del = document.createElement('pre');
            del.className = 'tool-diff-del';
            const tStr = String(pair.Target);
            del.textContent = `- ${tStr.length > 4000 ? tStr.slice(0, 4000) + '\n... [rút gọn]' : tStr}`;
            diffWrap.appendChild(del);
          }
          if (pair.Replacement !== undefined) {
            const add = document.createElement('pre');
            add.className = 'tool-diff-add';
            const rStr = String(pair.Replacement);
            add.textContent = `+ ${rStr.length > 4000 ? rStr.slice(0, 4000) + '\n... [rút gọn]' : rStr}`;
            diffWrap.appendChild(add);
          }
          body.appendChild(diffWrap);
        }
      }
    } else if (name === 'write_file' || name === 'write_to_file') {
      const writtenContent = args.Content ?? args.CodeContent;
      if (writtenContent !== undefined && String(writtenContent).length > 0) {
        renderedDetail = true;
        const lbl = document.createElement('div');
        lbl.className = 'tool-label';
        lbl.textContent = 'Nội dung ghi vào file';
        const pre = document.createElement('pre');
        pre.className = 'tool-pre';
        const contentStr = String(writtenContent);
        pre.textContent = contentStr.length > 8000 ? contentStr.slice(0, 8000) + '\n... [rút gọn]' : contentStr;
        body.appendChild(lbl);
        body.appendChild(pre);
      }
    }

    // Fallback: always show full parameters JSON if no specialized diff/content was rendered (e.g. sed_file, grep_search, unknown keys)
    if (!renderedDetail && args && Object.keys(args).length > 0) {
      const otherEntries = Object.entries(args).filter(
        ([k]) => !['Path', 'TargetFile', 'AbsolutePath', 'DirectoryPath'].includes(k)
      );
      if (otherEntries.length > 0) {
        const lbl = document.createElement('div');
        lbl.className = 'tool-label';
        lbl.textContent = 'Chi tiết tham số';
        const pre = document.createElement('pre');
        pre.className = 'tool-pre';
        pre.textContent = JSON.stringify(Object.fromEntries(otherEntries), null, 2);
        body.appendChild(lbl);
        body.appendChild(pre);
      }
    }

    if (tool.output) {
      const lbl = document.createElement('div');
      lbl.className = 'tool-label';
      lbl.textContent = 'Kết quả';
      const pre = document.createElement('pre');
      pre.className = 'tool-pre';
      pre.textContent = tool.output;
      body.appendChild(lbl);
      body.appendChild(pre);
    }

    details.appendChild(body);
    return details;
  }

  function createToolBlockEl(tool) {
    const name = String(tool.name || 'tool');
    const args = normalizeToolArgs(tool.args);

    // 1. update_steps -> Interactive Checklist Card
    if (name === 'update_steps' && Array.isArray(args.steps)) {
      return createStepsCardEl(args.steps, tool.status === 'active');
    }

    // 2. run_command -> Command Execution Card with visible `$ command` preview
    if (name === 'run_command') {
      return createCommandCardEl(tool, args);
    }

    // 3. File & directory tools -> File Name + Folder Path card
    const fileTools = new Set([
      'read_file',
      'view_file',
      'edit_file',
      'replace_file_content',
      'multi_replace_file_content',
      'sed_file',
      'write_file',
      'write_to_file',
      'list_dir',
      'grep_search',
      'find_by_name',
    ]);
    if (fileTools.has(name)) {
      return createFileToolCardEl(tool, args);
    }

    // 4. Generic fallback tool card
    const details = document.createElement('details');
    details.className = `tool-block${tool.status === 'active' ? ' tool-active' : ''}`;
    const summary = document.createElement('summary');
    const icon =
      tool.status === 'active'
        ? '<span class="spinner"></span>'
        : '<span style="color: var(--green);">✓</span>';
    const argPreview = summarizeToolArgs(name, args);
    const durText = tool.durationSeconds ? `<span class="tool-dur">${tool.durationSeconds.toFixed(1)}s</span>` : '';

    summary.innerHTML = `
      <span class="tool-status-ico">${icon}</span>
      <span class="tool-pill tool-pill-generic">${escapeHtml(name)}</span>
      <span class="tool-summary-arg">${escapeHtml(argPreview)}</span>
      ${durText}
    `;
    details.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'tool-body';
    if (args && Object.keys(args).length > 0) {
      const lbl = document.createElement('div');
      lbl.className = 'tool-label';
      lbl.textContent = 'Tham số';
      const pre = document.createElement('pre');
      pre.className = 'tool-pre';
      pre.textContent = JSON.stringify(args, null, 2);
      body.appendChild(lbl);
      body.appendChild(pre);
    }
    if (tool.output) {
      const lbl = document.createElement('div');
      lbl.className = 'tool-label';
      lbl.textContent = 'Kết quả';
      const pre = document.createElement('pre');
      pre.className = 'tool-pre';
      pre.textContent = tool.output;
      body.appendChild(lbl);
      body.appendChild(pre);
    }
    details.appendChild(body);
    return details;
  }

  function createThinkingBlockEl(text, open = false) {
    const details = document.createElement('details');
    details.className = 'thinking-block';
    if (open) details.open = true;
    details.innerHTML = `
      <summary>💭 Quá trình suy luận (${text.length} ký tự)</summary>
      <div class="thinking-content"></div>
    `;
    details.querySelector('.thinking-content').textContent = text;
    return details;
  }

  function createAssistantMessageEl(msg) {
    const wrap = document.createElement('div');
    wrap.className = 'msg msg-assistant';

    const fullReplyText = (msg.blocks || [])
      .filter((b) => b.type === 'text' && b.text)
      .map((b) => b.text)
      .join('\n\n')
      .trim();

    const header = document.createElement('div');
    header.className = 'msg-header';
    header.innerHTML = `
      <span class="msg-model-badge">✦ ${escapeHtml(msg.model || 'AGY')}</span>
      <span style="display:inline-flex;align-items:center;gap:8px;">
        ${fullReplyText ? '<button type="button" class="msg-copy-btn" title="Copy toàn bộ nội dung trả lời">📋 Copy</button>' : ''}
        <span>${msg.createdAt ? timeAgo(msg.createdAt) : ''}</span>
      </span>
    `;
    const copyBtn = header.querySelector('.msg-copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(fullReplyText);
        copyBtn.textContent = '✓ Copied';
        setTimeout(() => (copyBtn.textContent = '📋 Copy'), 1500);
      });
    }
    wrap.appendChild(header);

    const blocksWrap = document.createElement('div');
    blocksWrap.className = 'msg-blocks';
    blocksWrap.style.display = 'flex';
    blocksWrap.style.flexDirection = 'column';
    blocksWrap.style.gap = '10px';

    let latestStepsCardEl = null;
    let pendingGroup = [];

    const flushToolGroup = () => {
      if (!pendingGroup.length) return;
      if (pendingGroup.length === 1) {
        blocksWrap.appendChild(pendingGroup[0].el);
      } else {
        const groupDetails = document.createElement('details');
        groupDetails.className = 'tool-group-card';
        const cmdCount = pendingGroup.filter((t) => t.name === 'run_command').length;
        const fileCount = pendingGroup.length - cmdCount;
        const parts = [];
        if (fileCount) parts.push(`${fileCount} file`);
        if (cmdCount) parts.push(`${cmdCount} lệnh`);
        const summary = document.createElement('summary');
        summary.innerHTML = `
          <span style="color:var(--green);font-weight:700;">✓</span>
          <span class="tool-group-title">Đã chạy ${pendingGroup.length} thao tác</span>
          <span class="tool-group-tags">
            ${parts.map((p) => `<span class="tool-meta-chip">${escapeHtml(p)}</span>`).join('')}
          </span>
        `;
        const body = document.createElement('div');
        body.className = 'tool-group-body';
        for (const item of pendingGroup) {
          body.appendChild(item.el);
        }
        groupDetails.appendChild(summary);
        groupDetails.appendChild(body);
        blocksWrap.appendChild(groupDetails);
      }
      pendingGroup = [];
    };

    for (const block of msg.blocks || []) {
      if (block.type === 'thinking') {
        flushToolGroup();
        blocksWrap.appendChild(createThinkingBlockEl(block.text));
      } else if (block.type === 'tool') {
        const el = createToolBlockEl(block);
        // Consolidate multiple update_steps calls within the same turn into one live-updated checklist card
        if (block.name === 'update_steps' && el.dataset.toolType === 'update_steps') {
          flushToolGroup();
          if (latestStepsCardEl) {
            latestStepsCardEl.replaceWith(el);
          } else {
            blocksWrap.appendChild(el);
          }
          latestStepsCardEl = el;
        } else if (block.status !== 'active') {
          pendingGroup.push({ name: block.name, el });
        } else {
          flushToolGroup();
          blocksWrap.appendChild(el);
        }
      } else if (block.type === 'text') {
        flushToolGroup();
        const md = document.createElement('div');
        md.className = 'markdown-body';
        md.appendChild(renderMarkdown(block.text));
        blocksWrap.appendChild(md);
      }
    }
    flushToolGroup();
    wrap.appendChild(blocksWrap);

    if (msg.usage && (msg.usage.input_tokens || msg.usage.output_tokens)) {
      const usage = document.createElement('div');
      usage.className = 'msg-usage';
      usage.innerHTML = `
        <span>In: ${(msg.usage.input_tokens || 0).toLocaleString()}</span>
        <span>Out: ${(msg.usage.output_tokens || 0).toLocaleString()}</span>
        ${msg.usage.cache_read_tokens ? `<span>Cache: ${msg.usage.cache_read_tokens.toLocaleString()}</span>` : ''}
        ${msg.durationSeconds ? `<span>Time: ${msg.durationSeconds.toFixed(1)}s</span>` : ''}
      `;
      wrap.appendChild(usage);
    }

    return wrap;
  }

  // ============================================================
  // Streaming Chat & Inline /sh Command
  // ============================================================

  function setStreamingUi(active, statusText = '', startedAtIso = null) {
    state.isStreaming = active;
    els.btnSend.disabled = active;
    els.btnSend.classList.toggle('hidden', active);
    els.btnStop.classList.toggle('hidden', !active);
    els.streamStatusBar.classList.toggle('hidden', !active);

    if (active) {
      els.streamStatusText.textContent = statusText || 'Đang chạy agy...';
      state.streamStartTime = startedAtIso ? new Date(startedAtIso).getTime() : Date.now();
      const updateTimer = () => {
        const s = Math.max(0, Math.floor((Date.now() - state.streamStartTime) / 1000));
        els.streamTimer.textContent = `${s}s`;
      };
      updateTimer();
      clearInterval(state.streamTimerInterval);
      state.streamTimerInterval = setInterval(updateTimer, 500);
    } else {
      clearInterval(state.streamTimerInterval);
      state.activeRunId = null;
      state.streamAbortController = null;
    }
  }

  async function runInlineShell(command) {
    els.welcomeScreen.classList.add('hidden');
    els.messagesList.classList.remove('hidden');
    els.messagesList.appendChild(createUserMessageEl(`/sh ${command}`));

    const card = document.createElement('div');
    card.className = 'shell-card';
    const cwd = els.selectCwd.value;
    card.innerHTML = `
      <div class="shell-card-header">
        <span>$ ${escapeHtml(command)}</span>
        <span class="muted">Đang chạy...</span>
      </div>
      <pre class="shell-card-body">...</pre>
    `;
    els.messagesList.appendChild(card);
    scrollToBottom(true);

    try {
      const res = await apiFetch('/api/system/exec', {
        method: 'POST',
        body: { command, cwd },
      });
      const hdrRight = card.querySelector('.shell-card-header span:last-child');
      hdrRight.textContent = `exit ${res.exitCode} • ${res.durationMs}ms`;
      hdrRight.style.color = res.exitCode === 0 ? 'var(--green)' : 'var(--red)';
      const body = card.querySelector('.shell-card-body');
      const combined = [res.stdout, res.stderr].filter(Boolean).join('\n').trim() || '(no output)';
      body.textContent = combined;
      if (res.exitCode !== 0) body.classList.add('shell-error');
    } catch (err) {
      card.querySelector('.shell-card-body').textContent = `Error: ${err.message}`;
    }
    scrollToBottom(true);
  }

  async function consumeChatSse(endpoint, requestBody, { prompt, model, startedAt = null, statusText = '' }) {
    els.welcomeScreen.classList.add('hidden');
    els.messagesList.classList.remove('hidden');
    els.messagesList.appendChild(createUserMessageEl(prompt));

    // Create live streaming assistant container
    const assistantWrap = document.createElement('div');
    assistantWrap.className = 'msg msg-assistant';
    const selectedModel = model || els.selectModel.value;
    const header = document.createElement('div');
    header.className = 'msg-header';
    header.innerHTML = `
      <span class="msg-model-badge">✦ ${escapeHtml(selectedModel)}</span>
      <span class="live-badge" style="color: var(--accent);">● Đang trả lời...</span>
    `;
    const blocksWrap = document.createElement('div');
    blocksWrap.style.display = 'flex';
    blocksWrap.style.flexDirection = 'column';
    blocksWrap.style.gap = '10px';
    assistantWrap.appendChild(header);
    assistantWrap.appendChild(blocksWrap);
    els.messagesList.appendChild(assistantWrap);
    scrollToBottom(true);

    const stepNodes = new Map();
    let finalUsage = null;
    let finalDuration = null;
    let newConversationId = state.currentConvId;

    const getOrCreateTextStep = (stepIndex) => {
      let entry = stepNodes.get(`text-${stepIndex}`);
      if (!entry) {
        const el = document.createElement('div');
        el.className = 'markdown-body';
        blocksWrap.appendChild(el);
        entry = { text: '', el };
        stepNodes.set(`text-${stepIndex}`, entry);
      }
      return entry;
    };

    const getOrCreateThinkingStep = (stepIndex) => {
      let entry = stepNodes.get(`think-${stepIndex}`);
      if (!entry) {
        const el = createThinkingBlockEl('', false);
        blocksWrap.appendChild(el);
        entry = { text: '', el };
        stepNodes.set(`think-${stepIndex}`, entry);
      }
      return entry;
    };

    let liveStepsCardEl = null;
    const updateToolStep = (stepIndex, su) => {
      const info = su.tool_info || {};
      const toolName = su.tool_name || info.name || 'tool';
      const toolObj = {
        name: toolName,
        args: info.parameters || {},
        output: info.output || '',
        status: su.state === 'DONE' ? 'done' : 'active',
        durationSeconds: su.duration_seconds || null,
      };
      const newEl = createToolBlockEl(toolObj);

      // Keep a single live-updating checklist card per turn for update_steps
      if (toolName === 'update_steps' && newEl.dataset.toolType === 'update_steps') {
        if (liveStepsCardEl) {
          liveStepsCardEl.replaceWith(newEl);
        } else {
          blocksWrap.appendChild(newEl);
        }
        liveStepsCardEl = newEl;
        return;
      }

      const key = `tool-${stepIndex}`;
      const prev = stepNodes.get(key);
      if (prev) {
        if (prev.el.open) newEl.open = true;
        prev.el.replaceWith(newEl);
      } else {
        blocksWrap.appendChild(newEl);
      }
      stepNodes.set(key, { el: newEl });
    };

    const controller = new AbortController();
    state.detachedByNav = false;
    state.streamAbortController = controller;
    setStreamingUi(true, statusText || 'Đang khởi chạy agy trên máy chủ...', startedAt);

    try {
      const streamHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.token}`,
      };
      if (state.currentAgentId) {
        streamHeaders['X-Agent-Id'] = state.currentAgentId;
      }
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: streamHeaders,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (response.status === 401) {
        handleForceLogout('Phiên đăng nhập đã hết hạn.');
        return;
      }
      if (!response.ok || !response.body) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      const handleSseBlock = (block) => {
        let eventName = 'message';
        const dataLines = [];
        for (const line of block.split('\n')) {
          if (line.startsWith(':')) continue;
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) return;
        let payload;
        try {
          payload = JSON.parse(dataLines.join('\n'));
        } catch {
          return;
        }

        if (eventName === 'run_started') {
          state.activeRunId = payload.runId;
          if (payload.startedAt) {
            state.streamStartTime = new Date(payload.startedAt).getTime();
          }
          pollActiveRuns();
        } else if (eventName === 'init') {
          if (payload.conversation_id) {
            newConversationId = payload.conversation_id;
            state.currentConvId = newConversationId;
            localStorage.setItem(STORAGE_LAST_CONV_KEY, newConversationId);
            syncUrlToConversation(newConversationId, { replace: true });
            els.currentIdBadge.textContent = newConversationId.slice(0, 8);
            els.currentIdBadge.dataset.fullId = newConversationId;
            els.currentIdBadge.classList.remove('hidden');
            els.btnRenameCurrent.classList.remove('hidden');
            els.btnExportMd?.classList.remove('hidden');
            els.btnSheetRename?.classList.remove('hidden');
            els.btnSheetExport?.classList.remove('hidden');
            if (els.currentTitle.textContent === 'Cuộc trò chuyện mới') {
              els.currentTitle.textContent = prompt.slice(0, 60);
            }
            loadConversations();
          }
          if (payload.init?.model) {
            header.querySelector('.msg-model-badge').textContent = `✦ ${payload.init.model}`;
          }
          els.streamStatusText.textContent = 'AGY đã sẵn sàng, đang xử lý...';
        } else if (eventName === 'step_update' && payload.step_update) {
          const su = payload.step_update;
          const idx = su.step_index ?? 0;

          if (su.step_type === 'tool') {
            updateToolStep(idx, su);
            els.streamStatusText.textContent = formatToolLiveStatus(
              su.tool_name || su.tool_info?.name,
              su.tool_info?.parameters,
              su.state === 'DONE'
            );
            scrollToBottom();
          } else if (su.step_type === 'agent_response') {
            if (su.thinking_delta) {
              const tEntry = getOrCreateThinkingStep(idx);
              tEntry.text += su.thinking_delta;
              tEntry.el.querySelector('summary').textContent = `💭 Đang suy luận (${tEntry.text.length} ký tự)`;
              tEntry.el.querySelector('.thinking-content').textContent = tEntry.text;
              els.streamStatusText.textContent = 'Đang suy luận...';
            }
            if (su.text_delta) {
              const entry = getOrCreateTextStep(idx);
              entry.text += su.text_delta;
              entry.el.innerHTML = '';
              entry.el.appendChild(renderMarkdown(entry.text));
              els.streamStatusText.textContent = 'Đang trả lời...';
            }
            scrollToBottom();
          }
        } else if (eventName === 'result' && payload.result) {
          const r = payload.result;
          finalUsage = r.usage || null;
          finalDuration = r.duration_seconds || null;
          if (r.conversation_id) {
            newConversationId = r.conversation_id;
            state.currentConvId = newConversationId;
            localStorage.setItem(STORAGE_LAST_CONV_KEY, newConversationId);
            syncUrlToConversation(newConversationId, { replace: true });
          }
          if (r.status === 'ERROR' && r.error) {
            const errBox = document.createElement('div');
            errBox.className = 'alert alert-error';
            errBox.textContent = r.error;
            blocksWrap.appendChild(errBox);
          }
          if (r.response && !Array.from(stepNodes.keys()).some((k) => k.startsWith('text-'))) {
            const md = document.createElement('div');
            md.className = 'markdown-body';
            md.appendChild(renderMarkdown(r.response));
            blocksWrap.appendChild(md);
          }
        } else if (eventName === 'agent_reconnecting') {
          els.streamStatusText.textContent =
            payload.message || 'PC Agent tạm mất kết nối, đang tự nối lại (AGY vẫn chạy)...';
          showToast('PC Agent tạm mất kết nối — đang tự nối lại, AGY vẫn đang chạy trên PC.', 'info');
        } else if (eventName === 'agent_reconnected') {
          els.streamStatusText.textContent =
            payload.message || 'PC Agent đã kết nối lại — đang đồng bộ tiếp tiến trình AGY...';
          showToast('PC Agent đã kết nối lại thành công!', 'success');
        } else if (eventName === 'error') {
          const errBox = document.createElement('div');
          errBox.className = 'alert alert-error';
          errBox.textContent = payload.error || 'Đã xảy ra lỗi khi chạy agy.';
          blocksWrap.appendChild(errBox);
        } else if (eventName === 'done') {
          if (payload.aborted) {
            const note = document.createElement('div');
            note.className = 'muted';
            note.style.fontSize = '12px';
            note.textContent = '⏹ Đã dừng theo yêu cầu người dùng.';
            blocksWrap.appendChild(note);
          } else if (payload.exitCode && payload.exitCode !== 0 && payload.stderr) {
            const errBox = document.createElement('div');
            errBox.className = 'alert alert-error';
            errBox.textContent = payload.stderr;
            blocksWrap.appendChild(errBox);
          }
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          if (block.trim()) handleSseBlock(block);
        }
      }

      const liveBadge = header.querySelector('.live-badge');
      if (liveBadge) {
        liveBadge.textContent = 'vừa xong';
        liveBadge.style.color = 'var(--text-muted)';
      }

      // Add 1-click Copy full response button on completed live turn
      const streamedFullText = Array.from(stepNodes.entries())
        .filter(([k]) => k.startsWith('text-'))
        .map(([, v]) => v.text)
        .join('\n\n')
        .trim();
      if (streamedFullText && !header.querySelector('.msg-copy-btn')) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'msg-copy-btn';
        copyBtn.textContent = '📋 Copy';
        copyBtn.addEventListener('click', () => {
          navigator.clipboard?.writeText(streamedFullText);
          copyBtn.textContent = '✓ Copied';
          setTimeout(() => (copyBtn.textContent = '📋 Copy'), 1500);
        });
        header.appendChild(copyBtn);
      }
      if (state.currentConvId) {
        els.btnExportMd?.classList.remove('hidden');
      }

      if (finalUsage || finalDuration) {
        const usageEl = document.createElement('div');
        usageEl.className = 'msg-usage';
        usageEl.innerHTML = `
          ${finalUsage?.input_tokens ? `<span>In: ${finalUsage.input_tokens.toLocaleString()}</span>` : ''}
          ${finalUsage?.output_tokens ? `<span>Out: ${finalUsage.output_tokens.toLocaleString()}</span>` : ''}
          ${finalUsage?.cache_read_tokens ? `<span>Cache: ${finalUsage.cache_read_tokens.toLocaleString()}</span>` : ''}
          ${finalDuration ? `<span>Time: ${finalDuration.toFixed(1)}s</span>` : ''}
        `;
        assistantWrap.appendChild(usageEl);
      }
    } catch (err) {
      // If detached because user switched conversations, leave cleanly (server keeps running!)
      if (err.name === 'AbortError' && state.detachedByNav) {
        return;
      }
      if (err.name !== 'AbortError') {
        const errBox = document.createElement('div');
        errBox.className = 'alert alert-error';
        errBox.textContent = `Lỗi kết nối: ${err.message}`;
        blocksWrap.appendChild(errBox);
      }
      const liveBadge = header.querySelector('.live-badge');
      if (liveBadge) {
        liveBadge.textContent = err.name === 'AbortError' ? 'đã dừng' : 'lỗi';
        liveBadge.style.color = 'var(--red)';
      }
    } finally {
      if (!state.detachedByNav) {
        setStreamingUi(false);
        scrollToBottom();
      }
      setTimeout(() => {
        loadConversations();
        pollActiveRuns();
      }, 450);
    }
  }

  async function attachToRun(run) {
    state.activeRunId = run.runId;
    await consumeChatSse(
      '/api/chat/attach',
      { runId: run.runId, conversationId: run.conversationId },
      {
        prompt: run.prompt || 'Đang tiếp tục phiên chạy ẩn...',
        model: run.model,
        startedAt: run.startedAt,
        statusText: run.lastStatusText || 'Đã nối lại phiên chạy ẩn...',
      }
    );
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Không đọc được file: ' + file.name));
      reader.readAsDataURL(file);
    });
  }

  function renderPendingAttachments() {
    if (!els.chatAttachmentsBar) return;
    if (!state.pendingFiles.length) {
      els.chatAttachmentsBar.classList.add('hidden');
      els.chatAttachmentsBar.innerHTML = '';
      return;
    }
    els.chatAttachmentsBar.classList.remove('hidden');
    els.chatAttachmentsBar.innerHTML = '';
    state.pendingFiles.forEach((f, idx) => {
      const chip = document.createElement('span');
      chip.className = 'attach-chip';
      const ico = f.type?.startsWith('image/') ? '🖼' : '📄';
      const kb = Math.max(1, Math.round(f.size / 1024));
      chip.innerHTML = `<span>${ico} ${escapeHtml(f.name)} (${kb}KB)</span><button type="button" title="Bỏ file">✕</button>`;
      chip.querySelector('button').addEventListener('click', () => {
        state.pendingFiles.splice(idx, 1);
        renderPendingAttachments();
      });
      els.chatAttachmentsBar.appendChild(chip);
    });
  }

  function addPendingFiles(fileList) {
    for (const f of Array.from(fileList || [])) {
      if (f.size > 15 * 1024 * 1024) {
        showToast(`File "${f.name}" lớn hơn 15MB, bỏ qua.`, 'error');
        continue;
      }
      if (state.pendingFiles.length >= 6) {
        showToast('Tối đa 6 file đính kèm mỗi lượt.', 'error');
        break;
      }
      state.pendingFiles.push(f);
    }
    renderPendingAttachments();
  }

  async function sendPrompt() {
    let prompt = els.promptInput.value.trim();
    if ((!prompt && !state.pendingFiles.length) || state.isStreaming) return;

    // Built-in /sh instant shell shortcut
    if (prompt.startsWith('/sh ')) {
      const cmd = prompt.slice(4).trim();
      if (cmd) {
        els.promptInput.value = '';
        autoResizeTextarea();
        await runInlineShell(cmd);
        return;
      }
    }

    // Upload any attached images/files to the selected agent first
    if (state.pendingFiles.length > 0) {
      const filesToUpload = state.pendingFiles.slice();
      els.btnSend.disabled = true;
      showToast(`Đang tải ${filesToUpload.length} file đính kèm lên máy...`, 'info');
      const uploadedPaths = [];
      try {
        for (const file of filesToUpload) {
          const dataBase64 = await readFileAsBase64(file);
          const up = await apiFetch('/api/chat/upload', {
            method: 'POST',
            body: {
              filename: file.name,
              dataBase64,
              cwd: els.selectCwd.value,
            },
          });
          uploadedPaths.push(up.path);
        }
        state.pendingFiles = [];
        renderPendingAttachments();
        const attachNote = uploadedPaths.map((p) => `[Đính kèm file/ảnh trên máy để đọc/xem: ${p}]`).join('\n');
        prompt = prompt ? `${prompt}\n\n${attachNote}` : `Hãy đọc và phân tích các file đính kèm sau:\n${attachNote}`;
      } catch (err) {
        els.btnSend.disabled = false;
        showToast('Lỗi upload file đính kèm: ' + err.message, 'error');
        return;
      }
    }

    saveLocalPrefs();
    els.promptInput.value = '';
    autoResizeTextarea();

    await consumeChatSse(
      '/api/chat/stream',
      {
        prompt,
        conversationId: state.currentConvId || '',
        model: els.selectModel.value,
        mode: els.selectMode.value,
        effort: els.selectEffort.value,
        cwd: els.selectCwd.value,
      },
      {
        prompt,
        model: els.selectModel.value,
      }
    );
  }

  els.composerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    sendPrompt();
  });

  els.promptInput.addEventListener('input', autoResizeTextarea);
  els.promptInput.addEventListener('keydown', (e) => {
    const isTouchMobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 900;
    if (e.key === 'Enter' && !e.shiftKey && !isTouchMobile) {
      e.preventDefault();
      sendPrompt();
    }
  });

  els.btnStop.addEventListener('click', async () => {
    try {
      await apiFetch('/api/chat/stop', {
        method: 'POST',
        body: { runId: state.activeRunId, conversationId: state.currentConvId },
      });
    } catch {
      // ignore
    }
    state.streamAbortController?.abort();
  });

  // ============================================================
  // Quick Terminal Drawer
  // ============================================================

  function appendTermEntry(cmd, res) {
    const div = document.createElement('div');
    div.className = 'term-entry';
    div.innerHTML = `<div class="term-cmd-line">$ ${escapeHtml(cmd)}</div>`;
    if (res.stdout) {
      const out = document.createElement('div');
      out.className = 'term-stdout';
      out.textContent = res.stdout;
      div.appendChild(out);
    }
    if (res.stderr) {
      const err = document.createElement('div');
      err.className = 'term-stderr';
      err.textContent = res.stderr;
      div.appendChild(err);
    }
    const meta = document.createElement('div');
    meta.className = 'term-meta';
    meta.textContent = `[exit ${res.exitCode} • ${res.durationMs}ms • ${res.cwd}]`;
    div.appendChild(meta);
    els.terminalOutput.appendChild(div);
    els.terminalOutput.scrollTop = els.terminalOutput.scrollHeight;
  }

  async function execTerminalCmd(cmd) {
    const command = String(cmd || '').trim();
    if (!command) return;
    state.termHistory.unshift(command);
    if (state.termHistory.length > 50) state.termHistory.pop();
    state.termHistoryIdx = -1;

    els.terminalRunBtn.disabled = true;
    try {
      const res = await apiFetch('/api/system/exec', {
        method: 'POST',
        body: { command, cwd: els.selectCwd.value },
      });
      appendTermEntry(command, res);
    } catch (err) {
      appendTermEntry(command, { exitCode: 1, stdout: '', stderr: err.message, durationMs: 0, cwd: els.selectCwd.value });
    } finally {
      els.terminalRunBtn.disabled = false;
      els.terminalInput.focus();
    }
  }

  els.btnToggleTerminal.addEventListener('click', () => {
    els.terminalDrawer.classList.toggle('hidden');
    if (!els.terminalDrawer.classList.contains('hidden')) {
      els.terminalCwdLabel.textContent = els.selectCwd.value;
      els.terminalInput.focus();
    }
  });
  els.btnCloseTerminal.addEventListener('click', () => els.terminalDrawer.classList.add('hidden'));
  els.btnClearTerminal.addEventListener('click', () => (els.terminalOutput.innerHTML = ''));

  els.terminalForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const cmd = els.terminalInput.value;
    els.terminalInput.value = '';
    execTerminalCmd(cmd);
  });

  els.terminalInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && state.termHistory.length) {
      e.preventDefault();
      state.termHistoryIdx = Math.min(state.termHistoryIdx + 1, state.termHistory.length - 1);
      els.terminalInput.value = state.termHistory[state.termHistoryIdx];
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.termHistoryIdx = Math.max(state.termHistoryIdx - 1, -1);
      els.terminalInput.value = state.termHistoryIdx === -1 ? '' : state.termHistory[state.termHistoryIdx];
    }
  });

  document.querySelectorAll('.terminal-presets .chip[data-cmd]').forEach((chip) => {
    chip.addEventListener('click', () => execTerminalCmd(chip.dataset.cmd));
  });

  // ============================================================
  // System, Quota & Services Modal
  // ============================================================

  async function openSystemModal() {
    els.modalSystem.classList.remove('hidden');
    els.modalSystemBody.innerHTML = '<div class="muted">Đang tải trạng thái máy chủ, AGY quota và dịch vụ hotrogiaiphapso.info...</div>';

    const [sysRes, usageRes, srvRes] = await Promise.allSettled([
      apiFetch('/api/system/info'),
      apiFetch('/api/agy/usage'),
      apiFetch('/api/auth/services'),
    ]);

    const sys = sysRes.status === 'fulfilled' ? sysRes.value : null;
    const usage = usageRes.status === 'fulfilled' ? usageRes.value : null;
    const srv = srvRes.status === 'fulfilled' ? srvRes.value : null;

    let html = '<div class="info-grid">';
    if (sys) {
      html += `
        <div class="info-panel">
          <h4>Máy chủ</h4>
          <div class="kv-row"><span>Host</span><span>${escapeHtml(sys.user)}@${escapeHtml(sys.hostname)}</span></div>
          <div class="kv-row"><span>Platform</span><span>${escapeHtml(sys.platform)}</span></div>
          <div class="kv-row"><span>Uptime</span><span>${formatUptime(sys.uptimeSeconds)}</span></div>
          <div class="kv-row"><span>Load Avg</span><span>${(sys.loadAvg || []).join(', ')}</span></div>
          <div class="kv-row"><span>RAM</span><span>${sys.memory.usedMB}/${sys.memory.totalMB} MB (${sys.memory.usedPercent}%)</span></div>
          <div class="kv-row"><span>Disk /</span><span>${escapeHtml(sys.disk?.used || '?')} / ${escapeHtml(sys.disk?.size || '?')} (${escapeHtml(sys.disk?.usePercent || '?')})</span></div>
        </div>
      `;
    }

    if (srv) {
      const h = srv.health || {};
      const sum = srv.summary || {};
      const projCount = Array.isArray(srv.projects?.items) ? srv.projects.items.length : (Array.isArray(srv.projects) ? srv.projects.length : '—');
      html += `
        <div class="info-panel">
          <h4>hotrogiaiphapso.info Services</h4>
          <div class="kv-row"><span>Endpoint</span><span>${escapeHtml(srv.authApiBase)}</span></div>
          <div class="kv-row"><span>API Status</span><span style="color: var(--green);">${escapeHtml(h.status || 'ok')}</span></div>
          <div class="kv-row"><span>User</span><span>${escapeHtml(state.user?.username)} (${escapeHtml(state.user?.role)})</span></div>
          <div class="kv-row"><span>Plan</span><span>${escapeHtml(state.user?.plan || 'business')}</span></div>
          <div class="kv-row"><span>Documents</span><span>${sum.documents ?? sum.total_documents ?? '—'}</span></div>
          <div class="kv-row"><span>Projects</span><span>${projCount}</span></div>
        </div>
      `;
    }
    html += '</div>';

    if (usage && usage.items?.length) {
      html += '<div class="info-panel" style="margin-bottom: 14px;"><h4>AGY Account Quota</h4>';
      for (const item of usage.items) {
        html += `
          <div class="quota-bar-wrap">
            <div class="quota-bar-top">
              <span><strong>${escapeHtml(item.group)}</strong> — ${escapeHtml(item.window)}</span>
              <span><strong>${item.remainingPercent}%</strong> <span class="muted">(${escapeHtml(item.resetAt)})</span></span>
            </div>
            <div class="quota-bar"><div class="quota-bar-fill" style="width: ${Math.min(100, Math.max(0, item.remainingPercent))}%;"></div></div>
          </div>
        `;
      }
      html += '</div>';
    } else if (usage?.raw) {
      html += `<div class="info-panel" style="margin-bottom: 14px;"><h4>AGY Quota</h4><pre class="tool-pre">${escapeHtml(usage.raw)}</pre></div>`;
    }

    if (sys?.pm2?.length) {
      html += '<div class="info-panel"><h4>PM2 Processes</h4>';
      for (const p of sys.pm2) {
        const color = p.status === 'online' ? 'var(--green)' : 'var(--amber)';
        html += `
          <div class="kv-row">
            <span><strong>${escapeHtml(p.name)}</strong> (#${p.id})</span>
            <span><span style="color:${color};">${escapeHtml(p.status)}</span> • ${p.memoryMB}MB • ↺${p.restarts}</span>
          </div>
        `;
      }
      html += '</div>';
    }

    els.modalSystemBody.innerHTML = html;
  }

  // ============================================================
  // File Browser Modal
  // ============================================================

  async function loadFileDir(dirPath) {
    els.filePreviewWrap.classList.add('hidden');
    els.fileList.innerHTML = '<div class="conv-empty">Đang đọc thư mục...</div>';
    try {
      const data = await apiFetch(`/api/system/files?path=${encodeURIComponent(dirPath)}`);
      state.currentFileDir = data.path;
      els.filePathInput.value = data.path;
      els.fileList.innerHTML = '';

      if (!data.entries.length) {
        els.fileList.innerHTML = '<div class="conv-empty">(Thư mục trống)</div>';
        return;
      }

      for (const entry of data.entries) {
        const row = document.createElement('div');
        row.className = 'file-row';
        const sizeLabel = entry.isDir ? 'DIR' : `${(entry.size / 1024).toFixed(1)} KB`;
        row.innerHTML = `
          <span class="file-row-name">${entry.isDir ? '📁' : '📄'} ${escapeHtml(entry.name)}</span>
          <span class="muted" style="font-size: 11.5px; font-family: var(--font-mono);">${sizeLabel}</span>
        `;
        row.addEventListener('click', () => {
          if (entry.isDir) {
            loadFileDir(entry.path);
          } else {
            previewFile(entry.path);
          }
        });
        els.fileList.appendChild(row);
      }
    } catch (err) {
      els.fileList.innerHTML = `<div class="conv-empty">Lỗi: ${escapeHtml(err.message)}</div>`;
    }
  }

  function setFileEditorMode(editing) {
    els.filePreviewContent.classList.toggle('hidden', editing);
    els.fileEditorTextarea.classList.toggle('hidden', !editing);
    els.btnFileEdit.classList.toggle('hidden', editing);
    els.btnFileSave.classList.toggle('hidden', !editing);
    els.btnFileCancelEdit.classList.toggle('hidden', !editing);
  }

  async function previewFile(filePath) {
    state.currentPreviewFile = { path: filePath, content: '', truncated: false };
    setFileEditorMode(false);
    els.filePreviewTitle.textContent = filePath;
    els.filePreviewContent.textContent = 'Đang đọc file...';
    els.filePreviewWrap.classList.remove('hidden');
    try {
      const data = await apiFetch(`/api/system/file-preview?path=${encodeURIComponent(filePath)}`);
      state.currentPreviewFile = { path: data.path || filePath, content: data.content || '', truncated: Boolean(data.truncated) };
      els.filePreviewContent.textContent = data.content + (data.truncated ? '\n\n... [file > 256KB, chỉ hiển thị phần đầu]' : '');
      els.btnFileEdit.disabled = Boolean(data.truncated);
      els.btnFileEdit.title = data.truncated ? 'File > 256KB không hỗ trợ sửa trực tiếp' : 'Chỉnh sửa & lưu file';
    } catch (err) {
      els.filePreviewContent.textContent = 'Lỗi: ' + err.message;
    }
  }

  // ============================================================
  // Misc Event Bindings
  // ============================================================

  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_THEME_KEY, next);
    if (els.btnToggleTheme) {
      els.btnToggleTheme.textContent = next === 'dark' ? '☀️' : '🌙';
      els.btnToggleTheme.title = next === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối';
    }
    if (els.hljsTheme) {
      els.hljsTheme.href =
        next === 'dark'
          ? 'https://cdn.jsdelivr.net/npm/highlight.js@11.10.0/styles/github-dark.min.css'
          : 'https://cdn.jsdelivr.net/npm/highlight.js@11.10.0/styles/github.min.css';
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', next === 'dark' ? '#121722' : '#ffffff');
  }

  function updateMobileMetaPill() {
    const curAgent = state.agents.find((a) => a.id === state.currentAgentId);
    const agentShort = curAgent ? curAgent.name : 'Local';
    const agentIco = curAgent ? platformIcon(curAgent.platform, curAgent.isLocal) : '🖥';
    if (els.composerAgentLabel) {
      els.composerAgentLabel.textContent = `${agentIco} ${agentShort}`;
    }
    if (!els.mobileMetaText) return;
    const agentTag = curAgent && !curAgent.isLocal ? `${agentIco} ${curAgent.name} • ` : '';
    const modelOpt = els.selectModel.options[els.selectModel.selectedIndex];
    const modelName = (modelOpt ? modelOpt.textContent : els.selectModel.value || 'AGY')
      .replace(/\s*\([^)]+\)/, '')
      .trim();
    const cwdVal = els.selectCwd.value || '';
    const shortCwd = cwdVal.split(/[/\\]/).filter(Boolean).pop() || '/';
    els.mobileMetaText.textContent = `${agentTag}${modelName} • /${shortCwd}`;
  }

  // ============================================================
  // Agents, Keys & Event Logs Modal
  // ============================================================

  async function openAgentsModal(tab = 'agents') {
    state.agentsModalTab = tab;
    els.modalAgents.classList.remove('hidden');
    document.querySelectorAll('[data-agent-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.agentTab === tab);
    });
    await renderAgentsModalBody();
  }

  async function renderAgentsModalBody() {
    const tab = state.agentsModalTab;
    els.modalAgentsBody.innerHTML = '<div class="muted">Đang tải...</div>';

    if (tab === 'agents') {
      await loadAgents({ keepSelection: true });
      if (!state.agents.length) {
        els.modalAgentsBody.innerHTML = '<div class="conv-empty">Chưa có máy nào. Hãy sang tab <b>Agent Keys</b> để tạo key và kết nối PC của bạn.</div>';
        return;
      }
      const wrap = document.createElement('div');
      wrap.className = 'agent-card-list';
      for (const a of state.agents) {
        const card = document.createElement('div');
        card.className = `agent-card${a.id === state.currentAgentId ? ' agent-selected' : ''}`;
        const ico = platformIcon(a.platform, a.isLocal);
        const memTxt = a.metrics?.memoryPercent !== undefined ? ` • RAM ${a.metrics.memoryPercent}%` : '';
        card.innerHTML = `
          <div class="agent-card-info">
            <div class="agent-card-title">
              <span>${ico} ${escapeHtml(a.name)}</span>
              <span class="status-pill ${a.online ? 'status-online' : 'status-offline'}">${a.online ? 'Online' : 'Offline'}</span>
              ${a.activeRuns ? `<span class="tool-meta-chip">${a.activeRuns} tác vụ đang chạy</span>` : ''}
            </div>
            <div class="agent-card-sub">
              ${escapeHtml(a.user || '')}@${escapeHtml(a.hostname || '')} • ${escapeHtml(a.platform || '')}${a.arch ? '/' + escapeHtml(a.arch) : ''}${memTxt}
            </div>
            ${a.defaultCwd ? `<div class="agent-card-sub">CWD: ${escapeHtml(a.defaultCwd)}</div>` : ''}
          </div>
          <div style="display:flex;gap:6px;">
            ${
              a.id === state.currentAgentId
                ? '<span class="btn btn-ghost btn-xs">✓ Đang chọn</span>'
                : `<button type="button" class="btn btn-primary btn-xs btn-pick-agent" ${!a.online ? 'disabled' : ''}>Chọn máy này</button>`
            }
          </div>
        `;
        const pickBtn = card.querySelector('.btn-pick-agent');
        if (pickBtn) {
          pickBtn.addEventListener('click', async () => {
            els.modalAgents.classList.add('hidden');
            await switchAgent(a.id);
          });
        }
        wrap.appendChild(card);
      }
      els.modalAgentsBody.innerHTML = '';
      els.modalAgentsBody.appendChild(wrap);
      return;
    }

    if (tab === 'keys') {
      try {
        const data = await apiFetch('/api/agent-keys');
        const keys = data.keys || [];
        els.modalAgentsBody.innerHTML = '';

        const dlBanner = document.createElement('div');
        dlBanner.className = 'agent-card';
        dlBanner.style.marginBottom = '12px';
        dlBanner.innerHTML = `
          <div class="agent-card-info">
            <div class="agent-card-title">⬇ Tải PC Agent (Windows .exe / macOS .app / Linux)</div>
            <div class="agent-card-sub">Chạy ngầm System Tray, xem Event Logs, không cần cài Python hay mở port.</div>
          </div>
          <a href="https://github.com/sinhsac/antigravity-web-portal/releases/latest" target="_blank" rel="noopener" class="btn btn-primary btn-xs" style="text-decoration:none;">
            Tải bản Release ↗
          </a>
        `;
        els.modalAgentsBody.appendChild(dlBanner);

        const form = document.createElement('form');
        form.className = 'key-create-row';
        form.innerHTML = `
          <input id="new-agent-key-name" type="text" placeholder="Tên máy PC (VD: PC nhà Windows, MacBook Pro)..." required />
          <button type="submit" class="btn btn-primary btn-sm">+ Tạo Agent Key</button>
        `;
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const nameInput = form.querySelector('#new-agent-key-name');
          const name = nameInput.value.trim();
          if (!name) return;
          try {
            const created = await apiFetch('/api/agent-keys', {
              method: 'POST',
              body: { name },
            });
            state.lastCreatedKey = created;
            showToast(`Đã tạo Agent Key cho "${name}"`, 'success');
            await renderAgentsModalBody();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        els.modalAgentsBody.appendChild(form);

        if (state.lastCreatedKey?.plainKey) {
          const k = state.lastCreatedKey;
          const secretBox = document.createElement('div');
          secretBox.className = 'key-secret-box';
          secretBox.innerHTML = `
            <div style="font-weight:700;font-size:13px;color:var(--green-text);">🔑 Agent Key vừa tạo (chỉ hiển thị 1 lần duy nhất — hãy copy ngay):</div>
            <div class="key-secret-code">
              <span style="flex:1;">${escapeHtml(k.plainKey)}</span>
              <button type="button" class="btn btn-primary btn-xs btn-copy-plain-key">Copy Key</button>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:6px;">
              Chạy PC Agent Client (Windows / macOS / Linux) với key này hoặc đăng nhập trực tiếp bằng tài khoản <code>hotrogiaiphapso.info</code> trong app Systray:
            </div>
            <pre class="tool-pre" style="margin-top:6px;">python3 tray_app.py --server ${escapeHtml(k.wsUrl)} --key ${escapeHtml(k.plainKey)} --name "${escapeHtml(k.key.name)}"</pre>
          `;
          secretBox.querySelector('.btn-copy-plain-key').addEventListener('click', () => {
            navigator.clipboard?.writeText(k.plainKey);
            showToast('Đã copy Agent Key!', 'success');
          });
          els.modalAgentsBody.appendChild(secretBox);
        }

        if (!keys.length) {
          const empty = document.createElement('div');
          empty.className = 'conv-empty';
          empty.textContent = 'Chưa có Agent Key nào. Tạo một key ở trên để ghép nối PC của bạn.';
          els.modalAgentsBody.appendChild(empty);
          return;
        }

        const list = document.createElement('div');
        list.className = 'agent-card-list';
        for (const k of keys) {
          const card = document.createElement('div');
          card.className = 'agent-card';
          const online = Boolean(k.connectedAgent?.online);
          card.innerHTML = `
            <div class="agent-card-info">
              <div class="agent-card-title">
                <span>🔑 ${escapeHtml(k.name)}</span>
                <span class="status-pill ${online ? 'status-online' : 'status-offline'}">${online ? 'Đang kết nối' : 'Chưa kết nối'}</span>
              </div>
              <div class="agent-card-sub">
                Prefix: ${escapeHtml(k.prefix)}... • Chủ sở hữu: ${escapeHtml(k.ownerUsername)} • Dùng gần nhất: ${k.lastUsedAt ? timeAgo(k.lastUsedAt) : 'chưa dùng'}
              </div>
              ${k.lastAgentInfo ? `<div class="agent-card-sub">Máy: ${escapeHtml(k.lastAgentInfo.hostname || '')} (${escapeHtml(k.lastAgentInfo.platform || '')})</div>` : ''}
            </div>
            <button type="button" class="btn btn-danger btn-xs btn-revoke-key">Thu hồi</button>
          `;
          card.querySelector('.btn-revoke-key').addEventListener('click', async () => {
            if (!confirm(`Thu hồi key "${k.name}" và ngắt kết nối PC đang dùng key này?`)) return;
            try {
              await apiFetch(`/api/agent-keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
              if (state.lastCreatedKey?.key?.id === k.id) state.lastCreatedKey = null;
              showToast('Đã thu hồi Agent Key', 'success');
              await loadAgents({ keepSelection: true });
              await renderAgentsModalBody();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
          list.appendChild(card);
        }
        els.modalAgentsBody.appendChild(list);
      } catch (err) {
        els.modalAgentsBody.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      }
      return;
    }

    if (tab === 'logs') {
      try {
        const agentParam = state.currentAgentId && state.currentAgentId !== 'local' ? `&agentId=${encodeURIComponent(state.currentAgentId)}` : '';
        const data = await apiFetch(`/api/agents/events?limit=100${agentParam}`);
        const serverEvents = data.events || [];
        const agentEvents = data.agentEvents || [];
        const merged = [
          ...serverEvents.map((e) => ({ ...e, src: 'hub' })),
          ...agentEvents.map((e) => ({ ...e, src: 'pc' })),
        ].sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime());

        els.modalAgentsBody.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <span class="muted" style="font-size:12.5px;">Nhật ký sự kiện kết nối, xác thực &amp; thực thi (${merged.length} mục)</span>
            <button type="button" id="btn-refresh-agent-logs" class="btn btn-secondary btn-xs">↻ Tải lại</button>
          </div>
        `;
        els.modalAgentsBody.querySelector('#btn-refresh-agent-logs').addEventListener('click', renderAgentsModalBody);

        if (!merged.length) {
          els.modalAgentsBody.innerHTML += '<div class="conv-empty">Chưa có sự kiện nào được ghi nhận.</div>';
          return;
        }
        const list = document.createElement('div');
        list.className = 'event-log-list';
        for (const ev of merged.slice(0, 150)) {
          const lvl = ['info', 'warn', 'error'].includes(ev.level) ? ev.level : 'info';
          const row = document.createElement('div');
          row.className = 'event-log-row';
          const tStr = ev.ts ? new Date(ev.ts).toLocaleTimeString('vi-VN') : '';
          row.innerHTML = `
            <span class="event-lvl event-lvl-${lvl}">${lvl}</span>
            <div style="flex:1;min-width:0;">
              <div style="font-weight:600;font-size:12px;">
                ${escapeHtml(ev.action || 'event')}
                ${ev.agentName ? `<span class="muted">• ${escapeHtml(ev.agentName)}</span>` : ''}
                <span class="muted" style="float:right;font-family:var(--font-mono);font-size:11px;">${escapeHtml(tStr)}</span>
              </div>
              <div style="color:var(--text-secondary);word-break:break-word;">${escapeHtml(ev.message || '')}</div>
            </div>
          `;
          list.appendChild(row);
        }
        els.modalAgentsBody.appendChild(list);
      } catch (err) {
        els.modalAgentsBody.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      }
      return;
    }

    if (tab === 'notify') {
      try {
        const [cfgRes, whRes] = await Promise.all([
          apiFetch('/api/notifications/config'),
          apiFetch('/api/notifications/webhooks').catch(() => ({ webhooks: [], deliveries: [] })),
        ]);
        const cfg = cfgRes.config || {};
        const webhooks = whRes.webhooks || [];
        const deliveries = whRes.deliveries || [];

        els.modalAgentsBody.innerHTML = `
          <form id="notify-form" class="notify-form">
            <div class="info-panel" style="display:flex;flex-direction:column;gap:10px;">
              <h4>🚀 Push Event lên hotrogiaiphapso.info (Khuyên dùng)</h4>
              <p class="muted" style="margin:0;font-size:12.5px;">
                Đẩy sự kiện trực tiếp vào <code>${escapeHtml(cfg.authApiBase || 'https://hotrogiaiphapso.info')}</code> → tự lưu vào <b>Live Event Monitor</b> và kích hoạt toàn bộ <b>Webhooks</b> (Discord, Slack, n8n, ntfy, Zalo Bot...) không bị chặn tại Việt Nam.
              </p>
              <label class="notify-check">
                <input id="nf-hotro-enabled" type="checkbox" ${cfg.hotroPushEnabled ? 'checked' : ''} />
                <strong>Bật đẩy Push Event lên hotrogiaiphapso.info</strong>
              </label>
              <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(200px, 1fr));gap:8px;">
                <label class="field">
                  <span>Schema sự kiện</span>
                  <input id="nf-schema" type="text" value="${escapeHtml(cfg.hotroSchema || 'myai_alerts')}" placeholder="myai_alerts" />
                </label>
                <label class="field">
                  <span>Public API Key ${cfg.hasHotroApiKey ? `(${escapeHtml(cfg.hotroApiKeyMasked)})` : '(trống = dùng JWT Admin)'}</span>
                  <div style="display:flex;gap:6px;">
                    <input id="nf-apikey" type="password" style="flex:1;min-width:0;" placeholder="${cfg.hasHotroApiKey ? 'Để trống nếu giữ key cũ' : 'ak_... hoặc bấm Tự tạo'}" autocomplete="off" />
                    <button type="button" id="btn-auto-hotro-key" class="btn btn-secondary btn-xs" style="white-space:nowrap;">✨ Tự tạo</button>
                  </div>
                </label>
              </div>
            </div>

            <div class="info-panel" style="display:flex;flex-direction:column;gap:10px;">
              <h4>🔗 Webhook trực tiếp (Tùy chọn: Discord / Slack / ntfy / n8n)</h4>
              <label class="notify-check">
                <input id="nf-direct-enabled" type="checkbox" ${cfg.directWebhookEnabled ? 'checked' : ''} />
                <strong>Gửi thêm trực tiếp tới URL Webhook riêng</strong>
              </label>
              <label class="field">
                <span>Direct Webhook URL</span>
                <input id="nf-direct-url" type="url" value="${escapeHtml(cfg.directWebhookUrl || '')}" placeholder="https://discord.com/api/webhooks/... hoặc https://ntfy.sh/..." />
              </label>
            </div>

            <div class="info-panel" style="display:flex;flex-direction:column;gap:8px;">
              <h4>⚙️ Sự kiện kích hoạt</h4>
              <label class="field">
                <span>Portal Base URL (gắn link mở nhanh phiên chat)</span>
                <input id="nf-url" type="text" value="${escapeHtml(cfg.portalBaseUrl || 'https://myai.hotrogiaiphapso.info')}" />
              </label>
              <label class="notify-check"><input id="nf-done" type="checkbox" ${cfg.notifyOnComplete ? 'checked' : ''} /> Báo khi tác vụ AGY chạy ẩn hoàn tất</label>
              <label class="notify-check"><input id="nf-err" type="checkbox" ${cfg.notifyOnError ? 'checked' : ''} /> Báo khi tác vụ AGY gặp lỗi</label>
              <label class="notify-check"><input id="nf-agent" type="checkbox" ${cfg.notifyOnAgentStatus ? 'checked' : ''} /> Báo khi PC Agent mất kết nối (&gt;15s) / kết nối lại</label>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
                <button type="submit" class="btn btn-primary btn-sm">💾 Lưu cấu hình</button>
                <button type="button" id="btn-test-notify" class="btn btn-secondary btn-sm">📨 Gửi sự kiện thử</button>
              </div>
            </div>
          </form>

          <div class="info-panel" style="margin-top:14px;display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <h4 style="margin:0;">🌐 Webhooks đang cấu hình trên hotrogiaiphapso.info (${webhooks.length})</h4>
              <a href="${escapeHtml(cfg.authApiBase || 'https://hotrogiaiphapso.info')}/dashboard/" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">Mở Dashboard ↗</a>
            </div>

            <form id="add-webhook-form" style="display:flex;gap:6px;flex-wrap:wrap;">
              <input id="wh-name" type="text" required placeholder="Tên Webhook (VD: Discord MyAI)" style="flex:1;min-width:140px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:9px;background:var(--bg-elevated);color:var(--text);font-size:13px;" />
              <input id="wh-url" type="url" required placeholder="https://..." style="flex:2;min-width:190px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:9px;background:var(--bg-elevated);color:var(--text);font-size:13px;" />
              <button type="submit" class="btn btn-primary btn-xs">+ Thêm Webhook</button>
            </form>

            <div id="hotro-webhooks-list" class="agent-card-list"></div>
            ${
              deliveries.length
                ? `
                  <details class="thinking-block" style="margin-top:4px;">
                    <summary>📜 Nhật ký gửi Webhook gần nhất (${deliveries.length})</summary>
                    <div class="event-log-list" style="padding:8px;">
                      ${deliveries
                        .slice(0, 10)
                        .map((d) => {
                          const ok = Boolean(d.success);
                          const tStr = d.created_at ? new Date(d.created_at).toLocaleTimeString('vi-VN') : '';
                          return `
                            <div class="event-log-row">
                              <span class="event-lvl ${ok ? 'event-lvl-info' : 'event-lvl-error'}">${ok ? (d.status_code || 'OK') : (d.status_code || 'ERR')}</span>
                              <div style="flex:1;min-width:0;">
                                <div style="font-weight:600;font-size:12px;">${escapeHtml(d.name || 'Webhook')} <span class="muted">• ${escapeHtml(d.schema || d.event || '')}</span> <span class="muted" style="float:right;">${escapeHtml(tStr)}</span></div>
                                ${d.error ? `<div style="color:var(--red-text);font-size:11.5px;">${escapeHtml(d.error)}</div>` : `<div class="muted" style="font-size:11.5px;">${d.duration_ms || 0}ms</div>`}
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>
                  </details>
                `
                : ''
            }
          </div>
        `;

        const form = els.modalAgentsBody.querySelector('#notify-form');
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const payload = {
              hotroPushEnabled: form.querySelector('#nf-hotro-enabled').checked,
              hotroSchema: form.querySelector('#nf-schema').value.trim() || 'myai_alerts',
              directWebhookEnabled: form.querySelector('#nf-direct-enabled').checked,
              directWebhookUrl: form.querySelector('#nf-direct-url').value.trim(),
              portalBaseUrl: form.querySelector('#nf-url').value.trim(),
              notifyOnComplete: form.querySelector('#nf-done').checked,
              notifyOnError: form.querySelector('#nf-err').checked,
              notifyOnAgentStatus: form.querySelector('#nf-agent').checked,
            };
            const keyVal = form.querySelector('#nf-apikey').value.trim();
            if (keyVal) payload.hotroApiKey = keyVal;
            await apiFetch('/api/notifications/config', { method: 'PUT', body: payload });
            showToast('Đã lưu cấu hình thông báo Push Event & Webhook!', 'success');
            await renderAgentsModalBody();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });

        form.querySelector('#btn-auto-hotro-key').addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'Đang tạo...';
          try {
            const schema = form.querySelector('#nf-schema').value.trim() || 'myai_alerts';
            await apiFetch('/api/notifications/auto-key', { method: 'POST', body: { schema } });
            showToast(`Đã tự tạo & lưu Public API Key trên hotrogiaiphapso.info (schema: ${schema})!`, 'success');
            await renderAgentsModalBody();
          } catch (err) {
            showToast('Không thể tự tạo Key: ' + err.message, 'error');
            btn.disabled = false;
            btn.textContent = '✨ Tự tạo';
          }
        });

        form.querySelector('#btn-test-notify').addEventListener('click', async () => {
          try {
            const res = await apiFetch('/api/notifications/test', {
              method: 'POST',
              body: {
                hotroPushEnabled: form.querySelector('#nf-hotro-enabled').checked,
                hotroSchema: form.querySelector('#nf-schema').value.trim() || 'myai_alerts',
                hotroApiKey: form.querySelector('#nf-apikey').value.trim() || undefined,
                directWebhookEnabled: form.querySelector('#nf-direct-enabled').checked,
                directWebhookUrl: form.querySelector('#nf-direct-url').value.trim() || undefined,
              },
            });
            const parts = [];
            if (res.results?.hotro) {
              parts.push(
                res.results.hotro.sent
                  ? `hotrogiaiphapso.info (${res.results.hotro.schema}: OK)`
                  : `hotrogiaiphapso.info lỗi: ${res.results.hotro.error}`
              );
            }
            if (res.results?.direct) {
              parts.push(res.results.direct.sent ? 'Direct Webhook: OK' : `Direct Webhook lỗi: ${res.results.direct.error}`);
            }
            showToast('Đã gửi thử: ' + parts.join(' | '), 'success');
            setTimeout(() => renderAgentsModalBody(), 600);
          } catch (err) {
            showToast('Lỗi gửi sự kiện thử: ' + err.message, 'error');
          }
        });

        const addWhForm = els.modalAgentsBody.querySelector('#add-webhook-form');
        addWhForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = addWhForm.querySelector('#wh-name').value.trim();
          const url = addWhForm.querySelector('#wh-url').value.trim();
          const schema = form.querySelector('#nf-schema').value.trim() || 'myai_alerts';
          if (!name || !url) return;
          try {
            await apiFetch('/api/notifications/webhooks', {
              method: 'POST',
              body: { name, url, schemas: [schema] },
            });
            showToast(`Đã thêm Webhook "${name}" cho schema ${schema}!`, 'success');
            await renderAgentsModalBody();
          } catch (err) {
            showToast('Lỗi tạo Webhook: ' + err.message, 'error');
          }
        });

        const whListEl = els.modalAgentsBody.querySelector('#hotro-webhooks-list');
        if (!webhooks.length) {
          whListEl.innerHTML = '<div class="muted" style="font-size:12.5px;padding:4px 0;">Chưa có Webhook nào trên hotrogiaiphapso.info. Thêm URL Discord / Slack / n8n / ntfy ở trên để nhận thông báo tự động.</div>';
        } else {
          for (const wh of webhooks) {
            const card = document.createElement('div');
            card.className = 'agent-card';
            const schemaLabel = Array.isArray(wh.schemas) && wh.schemas.length ? wh.schemas.join(', ') : 'tất cả schema';
            const statusText =
              wh.last_status != null ? `Lần cuối: HTTP ${wh.last_status} (${wh.last_success ? 'OK' : 'Lỗi'})` : 'Chưa chạy';
            card.innerHTML = `
              <div class="agent-card-info">
                <div class="agent-card-title">
                  <span>${wh.type === 'telegram' ? '✈️' : '🔗'} ${escapeHtml(wh.name)}</span>
                  <span class="status-pill ${wh.enabled ? 'status-online' : 'status-offline'}">${wh.enabled ? 'Bật' : 'Tắt'}</span>
                </div>
                <div class="agent-card-sub">${escapeHtml(wh.url || wh.telegram_chat_id || '')}</div>
                <div class="agent-card-sub">Schema: ${escapeHtml(schemaLabel)} • ${escapeHtml(statusText)}</div>
              </div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                <button type="button" class="btn btn-secondary btn-xs btn-wh-test">Test</button>
                <button type="button" class="btn btn-ghost btn-xs btn-wh-toggle">${wh.enabled ? 'Tắt' : 'Bật'}</button>
                <button type="button" class="btn btn-danger btn-xs btn-wh-del">Xóa</button>
              </div>
            `;
            card.querySelector('.btn-wh-test').addEventListener('click', async () => {
              try {
                await apiFetch(`/api/notifications/webhooks/${encodeURIComponent(wh.id)}/test`, { method: 'POST' });
                showToast(`Test Webhook "${wh.name}" thành công!`, 'success');
                await renderAgentsModalBody();
              } catch (err) {
                showToast(`Test thất bại: ${err.message}`, 'error');
              }
            });
            card.querySelector('.btn-wh-toggle').addEventListener('click', async () => {
              try {
                await apiFetch(`/api/notifications/webhooks/${encodeURIComponent(wh.id)}`, {
                  method: 'PATCH',
                  body: { enabled: !wh.enabled },
                });
                await renderAgentsModalBody();
              } catch (err) {
                showToast(err.message, 'error');
              }
            });
            card.querySelector('.btn-wh-del').addEventListener('click', async () => {
              if (!confirm(`Xóa Webhook "${wh.name}" khỏi hotrogiaiphapso.info?`)) return;
              try {
                await apiFetch(`/api/notifications/webhooks/${encodeURIComponent(wh.id)}`, { method: 'DELETE' });
                showToast('Đã xóa Webhook', 'info');
                await renderAgentsModalBody();
              } catch (err) {
                showToast(err.message, 'error');
              }
            });
            whListEl.appendChild(card);
          }
        }
      } catch (err) {
        els.modalAgentsBody.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      }
    }
  }

  // ============================================================
  // Quick Prompts Manager & Export Conversation Markdown
  // ============================================================

  function openPromptsModal() {
    els.modalPrompts.classList.remove('hidden');
    renderPromptsManager();
  }

  function renderPromptsManager() {
    els.modalPromptsBody.innerHTML = '';

    const addForm = document.createElement('form');
    addForm.className = 'notify-form';
    addForm.style.marginBottom = '16px';
    addForm.innerHTML = `
      <label class="field"><span>Tên tác vụ nhanh</span><input id="qp-new-label" required placeholder="VD: Deploy Production" /></label>
      <label class="field"><span>Nội dung Prompt gửi cho AGY</span><textarea id="qp-new-prompt" rows="3" required style="padding:9px 11px;border:1px solid var(--border-strong);border-radius:10px;background:var(--bg);color:var(--text);font-family:inherit;font-size:13.5px;" placeholder="Pull code mới, chạy test và restart PM2..."></textarea></label>
      <div><button type="submit" class="btn btn-primary btn-sm">+ Thêm tác vụ nhanh</button></div>
    `;
    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const label = addForm.querySelector('#qp-new-label').value.trim();
      const prompt = addForm.querySelector('#qp-new-prompt').value.trim();
      if (!label || !prompt) return;
      const next = [...state.quickPrompts, { id: `qp-${Date.now()}`, label, prompt }];
      try {
        const res = await apiFetch('/api/preferences', { method: 'PUT', body: { quickPrompts: next } });
        state.quickPrompts = res.quickPrompts || next;
        renderQuickPrompts();
        renderPromptsManager();
        showToast('Đã thêm & đồng bộ tác vụ nhanh!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    els.modalPromptsBody.appendChild(addForm);

    const list = document.createElement('div');
    list.className = 'agent-card-list';
    state.quickPrompts.forEach((qp, idx) => {
      const card = document.createElement('div');
      card.className = 'agent-card';
      card.innerHTML = `
        <div class="agent-card-info">
          <div class="agent-card-title">${escapeHtml(qp.label)}</div>
          <div class="agent-card-sub" style="white-space:pre-wrap;font-family:inherit;">${escapeHtml(qp.prompt)}</div>
        </div>
        <button type="button" class="btn btn-danger btn-xs">Xóa</button>
      `;
      card.querySelector('button').addEventListener('click', async () => {
        const next = state.quickPrompts.filter((_, i) => i !== idx);
        try {
          const res = await apiFetch('/api/preferences', { method: 'PUT', body: { quickPrompts: next } });
          state.quickPrompts = res.quickPrompts || next;
          renderQuickPrompts();
          renderPromptsManager();
          showToast('Đã xóa tác vụ nhanh', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      list.appendChild(card);
    });
    els.modalPromptsBody.appendChild(list);
  }

  async function exportCurrentConversationMarkdown() {
    if (!state.currentConvId) return;
    try {
      const data = await apiFetch(`/api/conversations/${encodeURIComponent(state.currentConvId)}`);
      const lines = [
        `# ${data.title || data.id}`,
        '',
        `- **Conversation ID**: \`${data.id}\``,
        `- **Workspace (CWD)**: \`${data.cwd || ''}\``,
        `- **Model**: \`${data.model || ''}\``,
        `- **Exported At**: ${new Date().toISOString()}`,
        '',
        '---',
        '',
      ];
      for (const msg of data.messages || []) {
        if (msg.role === 'user') {
          lines.push('## 👤 User', '', msg.text || '', '');
        } else if (msg.role === 'assistant') {
          lines.push(`## ✦ Assistant (\`${msg.model || 'AGY'}\`)`, '');
          for (const b of msg.blocks || []) {
            if (b.type === 'text' && b.text) {
              lines.push(b.text, '');
            } else if (b.type === 'tool') {
              const args = normalizeToolArgs(b.args);
              const detail = args.CommandLine || args.Path || args.TargetFile || '';
              lines.push(`> 🔧 **${b.name}**${detail ? `: \`${String(detail).slice(0, 140)}\`` : ''}`, '');
            }
          }
        }
      }
      const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeTitle = String(data.title || data.id).replace(/[^\w\-\u00C0-\u1EF9 ]+/g, '_').trim().slice(0, 60) || 'chat';
      a.download = `${safeTitle}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Đã xuất hội thoại ra file Markdown (.md)', 'success');
    } catch (err) {
      showToast('Lỗi xuất Markdown: ' + err.message, 'error');
    }
  }

  function openControlsSheet() {
    // Dismiss iOS keyboard first so bottom sheet opens smoothly without overlap
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    closeMobileSidebar();
    syncSheetSegmentedControls();
    els.topbarControls?.classList.add('sheet-open');
    els.controlsBackdrop?.classList.remove('hidden');
  }

  function closeControlsSheet() {
    els.topbarControls?.classList.remove('sheet-open');
    els.controlsBackdrop?.classList.add('hidden');
  }

  function closeMobileSidebar() {
    els.sidebar.classList.remove('open');
    els.sidebarBackdrop.classList.add('hidden');
  }

  els.btnToggleSidebar.addEventListener('click', () => {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    closeControlsSheet();
    const open = els.sidebar.classList.toggle('open');
    els.sidebarBackdrop.classList.toggle('hidden', !open);
  });
  els.sidebarBackdrop.addEventListener('click', closeMobileSidebar);

  els.mobileMetaPill?.addEventListener('click', openControlsSheet);
  els.btnMobileSettings?.addEventListener('click', openControlsSheet);
  els.btnCloseControls?.addEventListener('click', closeControlsSheet);
  els.controlsBackdrop?.addEventListener('click', closeControlsSheet);

  els.btnSheetAgents?.addEventListener('click', () => {
    closeControlsSheet();
    openAgentsModal('agents');
  });
  els.btnSheetRename?.addEventListener('click', () => {
    closeControlsSheet();
    els.btnRenameCurrent?.click();
  });
  els.btnSheetExport?.addEventListener('click', () => {
    closeControlsSheet();
    exportCurrentConversationMarkdown();
  });
  els.btnComposerShell?.addEventListener('click', () => {
    closeControlsSheet();
    els.btnToggleTerminal?.click();
  });
  els.btnComposerAgent?.addEventListener('click', openControlsSheet);

  els.sheetModeSeg?.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.selectMode.value = btn.dataset.mode;
      syncSheetSegmentedControls();
      saveLocalPrefs();
    });
  });
  els.sheetEffortSeg?.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.selectEffort.value = btn.dataset.effort || '';
      syncSheetSegmentedControls();
      saveLocalPrefs();
    });
  });
  els.btnCodeViewerCopy?.addEventListener('click', () => {
    const raw = els.codeViewerCode?.dataset.raw || els.codeViewerCode?.textContent || '';
    navigator.clipboard?.writeText(raw);
    els.btnCodeViewerCopy.textContent = '✓ Copied';
    setTimeout(() => (els.btnCodeViewerCopy.textContent = '📋 Copy'), 1400);
  });
  els.btnOpenAgents?.addEventListener('click', () => {
    closeMobileSidebar();
    openAgentsModal('agents');
  });
  document.querySelectorAll('[data-agent-tab]').forEach((btn) => {
    btn.addEventListener('click', () => openAgentsModal(btn.dataset.agentTab));
  });
  els.selectAgentSidebar?.addEventListener('change', () => {
    switchAgent(els.selectAgentSidebar.value);
    closeMobileSidebar();
  });
  els.selectAgent?.addEventListener('change', () => {
    switchAgent(els.selectAgent.value);
    closeControlsSheet();
  });

  els.btnSheetSystem?.addEventListener('click', () => {
    closeControlsSheet();
    openSystemModal();
  });
  function openDedicatedFilesPage() {
    const params = new URLSearchParams();
    if (state.currentAgentId) params.set('agent', state.currentAgentId);
    const cwd = els.selectCwd?.value || '';
    if (cwd) params.set('path', cwd);
    window.location.href = `/files?${params.toString()}`;
  }

  els.btnSheetFiles?.addEventListener('click', () => {
    closeControlsSheet();
    openDedicatedFilesPage();
  });
  els.btnSheetTheme?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(cur === 'light' ? 'dark' : 'light');
  });

  // Floating scroll-to-bottom button
  function updateScrollBottomBtn() {
    if (!els.btnScrollBottom) return;
    const dist = els.chatScroll.scrollHeight - els.chatScroll.scrollTop - els.chatScroll.clientHeight;
    const hidden = els.messagesList.classList.contains('hidden') || dist < 180;
    els.btnScrollBottom.classList.toggle('hidden', hidden);
  }
  els.chatScroll.addEventListener('scroll', updateScrollBottomBtn, { passive: true });
  els.btnScrollBottom?.addEventListener('click', () => {
    els.chatScroll.scrollTo({ top: els.chatScroll.scrollHeight, behavior: 'smooth' });
  });

  // Tap chat area on mobile to smoothly dismiss iOS keyboard
  els.chatScroll.addEventListener('click', (e) => {
    if (window.innerWidth > 900) return;
    if (e.target.closest('button, a, summary, input, textarea, select, pre, code')) return;
    if (document.activeElement === els.promptInput) {
      els.promptInput.blur();
    }
  });

  // Native iOS Safari touch gestures: swipe left to close sidebar, swipe down to close settings sheet
  let touchStartX = 0;
  let touchStartY = 0;
  els.sidebar.addEventListener('touchstart', (e) => {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });
  els.sidebar.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = Math.abs(e.changedTouches[0].clientY - touchStartY);
    if (dx < -65 && dy < 60 && els.sidebar.classList.contains('open')) {
      closeMobileSidebar();
    }
  }, { passive: true });

  let sheetStartY = 0;
  let sheetDragDy = 0;
  els.topbarControls?.addEventListener('touchstart', (e) => {
    if (els.topbarControls.scrollTop <= 0) {
      sheetStartY = e.touches[0].clientY;
      sheetDragDy = 0;
    } else {
      sheetStartY = 0;
    }
  }, { passive: true });
  els.topbarControls?.addEventListener('touchmove', (e) => {
    if (!sheetStartY || !els.topbarControls.classList.contains('sheet-open')) return;
    const dy = e.touches[0].clientY - sheetStartY;
    if (dy > 6) {
      sheetDragDy = dy;
      els.topbarControls.classList.add('dragging');
      els.topbarControls.style.transform = `translateY(${Math.min(dy, 360)}px)`;
    }
  }, { passive: true });
  els.topbarControls?.addEventListener('touchend', () => {
    if (!sheetStartY) return;
    els.topbarControls.classList.remove('dragging');
    els.topbarControls.style.transform = '';
    if (sheetDragDy > 70 && els.topbarControls.classList.contains('sheet-open')) {
      closeControlsSheet();
    }
    sheetStartY = 0;
    sheetDragDy = 0;
  }, { passive: true });

  // iOS Safari Visual Viewport Fix (keeps Topbar pinned & Composer flush above virtual keyboard)
  function initSafariViewportFix() {
    const vv = window.visualViewport;
    if (!vv) return;
    const syncViewport = () => {
      document.documentElement.style.setProperty('--app-height', `${Math.round(vv.height)}px`);
      const keyboardLikelyOpen = window.innerHeight - vv.height > 120;
      document.body.classList.toggle('keyboard-open', keyboardLikelyOpen);
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
      if (keyboardLikelyOpen && !els.messagesList.classList.contains('hidden')) {
        requestAnimationFrame(() => scrollToBottom(false));
      }
    };
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    window.addEventListener('orientationchange', () => setTimeout(syncViewport, 200));
    syncViewport();
  }

  els.btnMobileTerminal?.addEventListener('click', () => {
    closeControlsSheet();
    els.btnToggleTerminal.click();
  });
  els.btnMobileNewChat?.addEventListener('click', () => {
    closeControlsSheet();
    startNewChat();
  });

  els.btnToggleTheme?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(cur === 'light' ? 'dark' : 'light');
  });

  els.btnNewChat.addEventListener('click', () => {
    startNewChat();
    closeMobileSidebar();
  });

  let searchTimer;
  els.searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadConversations(), 220);
  });
  els.btnRefreshList.addEventListener('click', () => loadConversations());

  els.selectCwd.addEventListener('change', () => {
    els.terminalCwdLabel.textContent = els.selectCwd.value;
    updateMobileMetaPill();
    saveLocalPrefs();
  });
  els.selectModel.addEventListener('change', () => {
    updateMobileMetaPill();
    saveLocalPrefs();
  });
  els.selectMode.addEventListener('change', () => {
    syncSheetSegmentedControls();
    saveLocalPrefs();
  });
  els.selectEffort.addEventListener('change', () => {
    syncSheetSegmentedControls();
    saveLocalPrefs();
  });

  els.btnRenameCurrent.addEventListener('click', async () => {
    if (!state.currentConvId) return;
    const next = prompt('Nhập tiêu đề mới cho cuộc trò chuyện:', els.currentTitle.textContent);
    if (!next || !next.trim()) return;
    try {
      await apiFetch(`/api/conversations/${encodeURIComponent(state.currentConvId)}`, {
        method: 'PATCH',
        body: { title: next.trim() },
      });
      els.currentTitle.textContent = next.trim();
      await loadConversations();
      showToast('Đã đổi tên & đồng bộ', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.currentIdBadge.addEventListener('click', () => {
    const full = els.currentIdBadge.dataset.fullId;
    if (full) {
      navigator.clipboard?.writeText(full);
      showToast(`Đã copy ID: ${full}`, 'success');
    }
  });

  els.btnOpenSystem.addEventListener('click', () => {
    closeMobileSidebar();
    openSystemModal();
  });

  els.btnOpenFiles.addEventListener('click', () => {
    closeMobileSidebar();
    openDedicatedFilesPage();
  });

  els.btnFileUp.addEventListener('click', () => {
    const cur = state.currentFileDir || '/';
    const parent = cur.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
    loadFileDir(parent);
  });
  els.btnFileGo.addEventListener('click', () => loadFileDir(els.filePathInput.value.trim()));
  els.filePathInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadFileDir(els.filePathInput.value.trim());
  });
  els.btnFileSetCwd.addEventListener('click', () => {
    if (!state.currentFileDir) return;
    if (!Array.from(els.selectCwd.options).some((o) => o.value === state.currentFileDir)) {
      const opt = document.createElement('option');
      opt.value = state.currentFileDir;
      opt.textContent = state.currentFileDir;
      els.selectCwd.prepend(opt);
    }
    els.selectCwd.value = state.currentFileDir;
    els.terminalCwdLabel.textContent = state.currentFileDir;
    updateMobileMetaPill();
    saveLocalPrefs();
    els.modalFiles.classList.add('hidden');
    showToast(`Đã chuyển CWD sang ${state.currentFileDir}`, 'success');
  });
  els.btnClosePreview.addEventListener('click', () => {
    setFileEditorMode(false);
    els.filePreviewWrap.classList.add('hidden');
  });

  els.btnFileEdit?.addEventListener('click', () => {
    if (!state.currentPreviewFile) return;
    els.fileEditorTextarea.value = state.currentPreviewFile.content || '';
    setFileEditorMode(true);
    els.fileEditorTextarea.focus();
  });

  els.btnFileCancelEdit?.addEventListener('click', () => setFileEditorMode(false));

  els.btnFileSave?.addEventListener('click', async () => {
    if (!state.currentPreviewFile?.path) return;
    const content = els.fileEditorTextarea.value;
    els.btnFileSave.disabled = true;
    try {
      await apiFetch('/api/system/file-save', {
        method: 'POST',
        body: { path: state.currentPreviewFile.path, content },
      });
      state.currentPreviewFile.content = content;
      els.filePreviewContent.textContent = content;
      setFileEditorMode(false);
      showToast('Đã lưu file thành công!', 'success');
    } catch (err) {
      showToast('Lỗi lưu file: ' + err.message, 'error');
    } finally {
      els.btnFileSave.disabled = false;
    }
  });

  els.btnFileDownload?.addEventListener('click', async () => {
    if (!state.currentPreviewFile?.path) return;
    try {
      const headers = { Authorization: `Bearer ${state.token}` };
      if (state.currentAgentId) headers['X-Agent-Id'] = state.currentAgentId;
      const res = await fetch(`/api/system/file-download?path=${encodeURIComponent(state.currentPreviewFile.path)}`, { headers });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = state.currentPreviewFile.path.split(/[/\\]/).pop() || 'file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      showToast('Lỗi tải file: ' + err.message, 'error');
    }
  });

  els.btnFileUpload?.addEventListener('click', () => els.fileUploadInput?.click());
  els.fileUploadInput?.addEventListener('change', async () => {
    const files = Array.from(els.fileUploadInput.files || []);
    els.fileUploadInput.value = '';
    if (!files.length) return;
    for (const f of files) {
      try {
        const dataBase64 = await readFileAsBase64(f);
        await apiFetch('/api/system/file-upload', {
          method: 'POST',
          body: { dir: state.currentFileDir, filename: f.name, dataBase64 },
        });
        showToast(`Đã upload "${f.name}"`, 'success');
      } catch (err) {
        showToast(`Lỗi upload "${f.name}": ${err.message}`, 'error');
      }
    }
    loadFileDir(state.currentFileDir);
  });

  els.btnAttachFile?.addEventListener('click', () => els.chatFileInput?.click());
  els.chatFileInput?.addEventListener('change', () => {
    addPendingFiles(els.chatFileInput.files);
    els.chatFileInput.value = '';
  });
  els.promptInput.addEventListener('paste', (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedFiles = items
      .filter((it) => it.kind === 'file')
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (pastedFiles.length) {
      addPendingFiles(pastedFiles);
    }
  });

  els.btnManagePrompts?.addEventListener('click', openPromptsModal);
  els.btnExportMd?.addEventListener('click', exportCurrentConversationMarkdown);

  els.btnCloudSync.addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/sync/pull', { method: 'POST' });
      await loadConversations();
      showToast(`Đã đồng bộ ${res.synced || 0} bản ghi từ hotrogiaiphapso.info`, 'success');
    } catch (err) {
      showToast('Lỗi đồng bộ: ' + err.message, 'error');
    }
  });

  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => {
      const targetId = el.getAttribute('data-close');
      if (targetId) $(targetId)?.classList.add('hidden');
    });
  });

  window.addEventListener('popstate', () => {
    if (!state.token) return;
    const urlConvId = getConversationIdFromUrl();
    if (urlConvId) {
      openConversation(urlConvId, { updateUrl: false });
    } else {
      startNewChat({ updateUrl: false });
    }
  });

  // Boot (default Light theme + iOS Safari viewport engine)
  initSafariViewportFix();
  applyTheme(localStorage.getItem(STORAGE_THEME_KEY) || 'light');
  initSession();
})();
