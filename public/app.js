(() => {
  'use strict';

  const FRONTEND_VERSION = '1.6.0';
  const STORAGE_TOKEN_KEY = 'myai_jwt_token';
  const STORAGE_PREFS_KEY = 'myai_ui_prefs';
  const STORAGE_LAST_CONV_KEY = 'myai_last_conv_id';
  const STORAGE_THEME_KEY = 'myai_theme';
  const STORAGE_AGENT_KEY = 'myai_selected_agent';
  const STORAGE_EXT_AGENT_KEY = 'myai_selected_ext_agent';
  const STORAGE_EXT_CWD_KEY = 'myai_selected_ext_cwd';

  const state = {
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || '',
    user: null,
    isAdmin: false,
    agents: [],
    currentAgentId: localStorage.getItem(STORAGE_AGENT_KEY) || '',
    extendedAgentId: localStorage.getItem(STORAGE_EXT_AGENT_KEY) || '',
    extendedCwd: localStorage.getItem(STORAGE_EXT_CWD_KEY) || '',
    agentsModalTab: 'agents',
    lastCreatedKey: null,
    pollTick: 0,
    conversations: [],
    activeRuns: [],
    currentConvId: null,
    currentConv: null,
    pendingNewTitle: '',
    renameTarget: null,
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
    queuedPrompts: [],
    localFallbackQueue: [],
    recentlyStoppedIds: new Set(),
    termMode: 'pty',
    ptySessionId: null,
    ptyAgentId: null,
    ptyAbort: null,
    xterm: null,
    xtermFit: null,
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
    btnOpenTerminalPage: $('btn-open-terminal-page'),
    btnOpenP2pSync: $('btn-open-p2psync'),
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
    btnSheetTerminal: $('btn-sheet-terminal'),
    btnSheetP2pSync: $('btn-sheet-p2psync'),
    btnSheetTheme: $('btn-sheet-theme'),
    btnScrollBottom: $('btn-scroll-bottom'),
    btnComposerShell: $('btn-composer-shell'),
    btnComposerAgent: $('btn-composer-agent'),
    composerAgentLabel: $('composer-agent-label'),
    modalCodeViewer: $('modal-code-viewer'),
    codeViewerTitle: $('code-viewer-title'),
    codeViewerCode: $('code-viewer-code'),
    btnCodeViewerCopy: $('btn-code-viewer-copy'),
    modalRename: $('modal-rename'),
    renameModalHeading: $('rename-modal-heading'),
    renameForm: $('rename-form'),
    renameInput: $('rename-input'),
    renameHint: $('rename-hint'),
    renameCharCount: $('rename-char-count'),
    btnRenameReset: $('btn-rename-reset'),
    btnRenameSave: $('btn-rename-save'),
    selectAgent: $('select-agent'),
    selectExtAgent: $('select-ext-agent'),
    extBridgeBar: $('ext-bridge-bar'),
    extBridgeLabel: $('ext-bridge-label'),
    inputExtCwd: $('input-ext-cwd'),
    btnExtClear: $('btn-ext-clear'),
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
    xtermContainer: $('xterm-container'),
    drawerPtyKeys: $('drawer-pty-keys'),
    btnTermFullscreen: $('btn-term-fullscreen'),
    btnTermModePty: $('btn-term-mode-pty'),
    btnTermModeCmd: $('btn-term-mode-cmd'),
    btnPtyReconnect: $('btn-pty-reconnect'),
    terminalOutput: $('terminal-output'),
    terminalForm: $('terminal-form'),
    terminalInput: $('terminal-input'),
    terminalRunBtn: $('terminal-run-btn'),
    btnClearTerminal: $('btn-clear-terminal'),
    btnCloseTerminal: $('btn-close-terminal'),

    promptQueueBar: $('prompt-queue-bar'),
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

    modalArtifact: $('modal-artifact'),
    artifactModalTitle: $('artifact-modal-title'),
    artifactModalBody: $('artifact-modal-body'),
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

        const rawCodeText = code ? code.textContent : pre.textContent;
        const lowerLang = String(lang || '').toLowerCase();
        const trimmedCode = String(rawCodeText || '').trim();
        const isRunnableShell =
          ['bash', 'sh', 'shell', 'zsh', 'console', 'terminal', 'cmd', 'powershell', 'ps1'].includes(lowerLang) ||
          trimmedCode.startsWith('/sh ') ||
          trimmedCode.startsWith('$ ');

        const container = document.createElement('div');
        container.className = 'code-block-wrap';
        const bar = document.createElement('div');
        bar.className = 'code-block-bar';
        bar.innerHTML = `<span>${escapeHtml(lang)}</span><span class="code-block-actions">${isRunnableShell ? '<button type="button" class="code-copy-btn code-run-btn" title="Chạy lệnh ngay" aria-label="Chạy lệnh">▶</button>' : ''}<button type="button" class="code-copy-btn code-expand-btn" title="Phóng to toàn màn hình" aria-label="Phóng to">⛶</button><button type="button" class="code-copy-btn code-do-copy">Copy</button></span>`;
        const copyBtn = bar.querySelector('.code-do-copy');
        copyBtn.addEventListener('click', () => {
          navigator.clipboard?.writeText(rawCodeText);
          copyBtn.textContent = 'Copied!';
          setTimeout(() => (copyBtn.textContent = 'Copy'), 1500);
        });
        const expandBtn = bar.querySelector('.code-expand-btn');
        expandBtn.addEventListener('click', () => openCodeViewer(rawCodeText, lang));
        const runBtn = bar.querySelector('.code-run-btn');
        if (runBtn) {
          runBtn.addEventListener('click', async () => {
            const cleanCmd = trimmedCode
              .split('\n')
              .map((line) => line.replace(/^\s*(?:\/sh\s+|\$\s+)/, ''))
              .join('\n')
              .trim();
            if (!cleanCmd) return;
            runBtn.disabled = true;
            runBtn.textContent = '…';
            try {
              await runInlineShell(cleanCmd);
            } finally {
              runBtn.disabled = false;
              runBtn.textContent = '▶';
            }
          });
        }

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

  function syncLoginPortalNotice() {
    fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        const badge = $('login-auth-badge-text');
        const note = $('login-note');
        if (data.allowRemoteUsers) {
          if (badge) badge.innerHTML = 'Xác thực qua <strong>hotrogiaiphapso.info</strong> (Admin &amp; User)';
          if (note) {
            note.innerHTML =
              'Đăng nhập bằng tài khoản <code>hotrogiaiphapso.info</code> — mỗi tài khoản chỉ nhìn thấy và điều khiển các PC Agent kết nối dưới tài khoản của chính mình.';
          }
        } else {
          if (badge) badge.innerHTML = 'Xác thực Admin qua <strong>hotrogiaiphapso.info</strong>';
          if (note) {
            note.innerHTML =
              'Hệ thống nội bộ — chỉ duy nhất tài khoản quyền <strong>admin</strong> trên <code>hotrogiaiphapso.info</code> được phép sử dụng.';
          }
        }
      })
      .catch(() => {});
  }

  function showLogin(errorMsg = '') {
    els.appView.classList.add('hidden');
    els.loginView.classList.remove('hidden');
    syncLoginPortalNotice();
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
      checkBackendVersionMismatch();
    } catch (err) {
      showLogin(err.message);
    }
  }

  function platformIcon(p, isLocal = false, agentType = 'primary') {
    if (isLocal) return '🖥';
    const s = String(p || '').toLowerCase();
    if (s.includes('android')) return '📱';
    if (agentType === 'extended') return '🔗';
    if (s.includes('win')) return '🪟';
    if (s.includes('darwin') || s.includes('mac')) return '🍎';
    if (s.includes('linux')) return '🐧';
    return '💻';
  }

  function platformTag(p, isLocal = false) {
    if (isLocal) return '';
    const s = String(p || '').toLowerCase();
    if (s.includes('android')) return 'Android';
    if (s.includes('win')) return 'Win';
    if (s.includes('darwin') || s.includes('mac')) return 'Mac';
    if (s.includes('linux')) return 'Linux';
    return 'PC';
  }

  function formatAgentOptionText(a) {
    const dot = a.online ? '🟢' : '⚪';
    const ico = platformIcon(a.platform, a.isLocal, a.agentType);
    const extTag = a.agentType === 'extended' ? ' [Ext]' : '';
    const suffix = a.online ? (a.activeRuns ? ` (${a.activeRuns})` : '') : ' (offline)';
    return `${dot} ${ico} ${a.name}${extTag}${suffix}`;
  }

  function renderExtendedBridgeUi() {
    const primaryObj = state.agents.find((a) => a.id === state.currentAgentId);
    const boundExt = primaryObj?.attachedExtended || null;

    // Auto-select 1-to-1 bound Extended Agent B when current Agent A has one attached
    if (boundExt && !state.extendedAgentId) {
      state.extendedAgentId = boundExt.id;
      if (!state.extendedCwd && boundExt.defaultCwd) {
        state.extendedCwd = boundExt.defaultCwd;
      }
    }

    const extList = state.agents.filter((a) => a.agentType === 'extended' || (!a.isLocal && a.id !== state.currentAgentId));
    if (els.selectExtAgent) {
      const opts = ['<option value="">🔗 B: Không liên kết</option>'];
      for (const a of extList) {
        const dot = a.online ? '🟢' : '⚪';
        const ico = platformIcon(a.platform, a.isLocal, a.agentType);
        const isBoundHere = boundExt && boundExt.id === a.id;
        const tag = isBoundHere ? 'Đã gắn vào A' : a.agentType === 'extended' ? 'Extended' : 'PC B';
        opts.push(
          `<option value="${escapeHtml(a.id)}" ${!a.online ? 'disabled' : ''}>${dot} ${ico} ${escapeHtml(a.name)} (${tag})${a.online ? '' : ' offline'}</option>`
        );
      }
      els.selectExtAgent.innerHTML = opts.join('');
      const validExt = extList.find((a) => a.id === state.extendedAgentId && a.online);
      if (!validExt && state.extendedAgentId) {
        state.extendedAgentId = '';
        localStorage.removeItem(STORAGE_EXT_AGENT_KEY);
      }
      els.selectExtAgent.value = state.extendedAgentId || '';
    }

    const activeExt = state.agents.find((a) => a.id === state.extendedAgentId && a.online);
    if (els.extBridgeBar) {
      if (activeExt) {
        els.extBridgeBar.classList.remove('hidden');
        const caps = (activeExt.capabilities || []).join(', ');
        const boundNote = boundExt && boundExt.id === activeExt.id ? ' (1-1)' : '';
        if (els.extBridgeLabel) {
          els.extBridgeLabel.textContent = `🔗 B${boundNote}: ${platformIcon(activeExt.platform, false, activeExt.agentType)} ${activeExt.name}${caps ? ` (${caps})` : ''}`;
        }
        if (els.inputExtCwd && !els.inputExtCwd.value) {
          els.inputExtCwd.value = state.extendedCwd || activeExt.defaultCwd || '';
        }
      } else {
        els.extBridgeBar.classList.add('hidden');
      }
    }
  }

  function renderAgentSelectors() {
    const primaryAgents = state.agents.filter((a) => a.agentType !== 'extended');
    const opts = primaryAgents.length
      ? primaryAgents
          .map(
            (a) =>
              `<option value="${escapeHtml(a.id)}" ${!a.online ? 'disabled' : ''}>${escapeHtml(formatAgentOptionText(a))}</option>`
          )
          .join('')
      : '<option value="">Chưa có Primary Agent online</option>';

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
      if (!primaryAgents.length) {
        els.sheetAgentChips.innerHTML = '<span class="muted" style="font-size:12.5px;">Chưa có Primary Agent online</span>';
      } else {
        for (const a of primaryAgents) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `sheet-chip${a.id === state.currentAgentId ? ' active' : ''}`;
          btn.disabled = !a.online;
          const ico = platformIcon(a.platform, a.isLocal, a.agentType);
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
    renderExtendedBridgeUi();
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
      const primaryOnline = state.agents.filter((a) => a.online && a.agentType !== 'extended');
      const stillValid = keepSelection && primaryOnline.some((a) => a.id === state.currentAgentId);
      if (!stillValid) {
        const preferred = primaryOnline.find((a) => a.id === 'local') || primaryOnline[0];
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
    els.userName.textContent = u.username || 'user';
    els.userRole.textContent = `${u.role || 'user'} • ${u.plan || 'free'} • hotrogiaiphapso.info`;
    els.userAvatar.textContent = (u.username || 'U').slice(0, 1).toUpperCase();

    // Hide admin-only navigation buttons for non-admin users
    els.btnOpenP2pSync?.classList.toggle('hidden', !state.isAdmin);
    els.btnSheetP2pSync?.classList.toggle('hidden', !state.isAdmin);

    const qp = new URLSearchParams(window.location.search);
    const paramAgent = qp.get('agent') || '';
    const paramExtAgent = qp.get('extAgent') || '';
    const paramExtCwd = qp.get('extCwd') || '';
    let paramCwd = qp.get('cwd') || '';
    const paramPrompt = qp.get('prompt') || '';
    if (paramAgent) {
      state.currentAgentId = paramAgent;
      localStorage.setItem(STORAGE_AGENT_KEY, paramAgent);
    }
    if (paramExtAgent) {
      state.extendedAgentId = paramExtAgent;
      localStorage.setItem(STORAGE_EXT_AGENT_KEY, paramExtAgent);
      if (paramExtCwd) {
        state.extendedCwd = paramExtCwd;
        localStorage.setItem(STORAGE_EXT_CWD_KEY, paramExtCwd);
      }
    }

    const saved = loadLocalPrefs();
    if (saved.mode || defaults.mode) els.selectMode.value = saved.mode || defaults.mode;
    if (saved.effort || defaults.effort) els.selectEffort.value = saved.effort || defaults.effort;
    syncSheetSegmentedControls();

    // Load available agents FIRST so X-Agent-Id is valid for all subsequent calls
    await loadAgents({ keepSelection: true });

    // Guard: never let an Extended Agent's path (e.g. Android /storage/emulated/0/...) pollute Primary Agent A's CWD!
    const isExtDevicePath = (p) => {
      const s = String(p || '').trim();
      if (!s) return false;
      if (/^\/storage\/emulated\//i.test(s) || /^\/sdcard(\/|$)/i.test(s)) return true;
      return state.agents.some((a) => {
        if (a.agentType !== 'extended' || !a.defaultCwd) return false;
        const r = String(a.defaultCwd).replace(/[/\\]+$/, '');
        return r && (s === r || s.startsWith(r + '/') || s.startsWith(r + '\\'));
      });
    };
    const paramAgentObj = paramAgent ? state.agents.find((a) => a.id === paramAgent) : null;
    if (paramAgentObj?.agentType === 'extended') {
      state.extendedAgentId = paramAgentObj.id;
      localStorage.setItem(STORAGE_EXT_AGENT_KEY, paramAgentObj.id);
      if (paramCwd) {
        state.extendedCwd = paramCwd;
        localStorage.setItem(STORAGE_EXT_CWD_KEY, paramCwd);
        paramCwd = '';
      }
    } else if (isExtDevicePath(paramCwd)) {
      paramCwd = '';
    }
    const cleanSavedCwd = isExtDevicePath(saved.cwd) ? '' : saved.cwd;

    // Load initial data in parallel for the selected agent
    if (state.currentAgentId) {
      const preferredCwd = paramCwd || (state.currentAgentId === 'local' ? (cleanSavedCwd || defaults.cwd) : '');
      await Promise.allSettled([
        loadSystemInfo(preferredCwd),
        loadModels(saved.model || defaults.model),
        loadPreferences(),
        loadConversations(),
      ]);
      if (isExtDevicePath(saved.cwd)) {
        saveLocalPrefs();
      }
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
      await refreshPromptQueue();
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
            <button class="icon-btn icon-btn-xs btn-rename" title="Đổi tên">✎</button>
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
        if (e.target.closest('.btn-rename') || e.target.closest('.btn-pin') || e.target.closest('.btn-del')) return;
        openConversation(c.id);
        closeMobileSidebar();
      });

      item.querySelector('.btn-rename').addEventListener('click', (e) => {
        e.stopPropagation();
        openRenameModal({ id: c.id, title: c.title || '', isNew: false });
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
    state.pendingNewTitle = '';
    localStorage.removeItem(STORAGE_LAST_CONV_KEY);
    if (updateUrl) {
      syncUrlToConversation(null, { replace: updateUrl === 'replace' });
    }
    els.currentTitle.textContent = 'Cuộc trò chuyện mới';
    els.btnRenameCurrent.classList.remove('hidden');
    els.btnExportMd?.classList.add('hidden');
    els.btnSheetRename?.classList.remove('hidden');
    els.btnSheetExport?.classList.add('hidden');
    els.currentIdBadge.classList.add('hidden');
    els.artifactsBar.classList.add('hidden');
    els.messagesList.innerHTML = '';
    els.messagesList.classList.add('hidden');
    els.welcomeScreen.classList.remove('hidden');
    renderConversationList();
    refreshPromptQueue();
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

      // If this conversation is actively running in background (and wasn't just stopped by user), live-attach!
      if (
        data.activeRun &&
        !state.recentlyStoppedIds.has(data.activeRun.runId) &&
        !state.recentlyStoppedIds.has(data.id)
      ) {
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

    // Always-visible command preview strip with 1-click icon Run button!
    if (cmd) {
      const preview = document.createElement('div');
      preview.className = 'tool-cmd-preview';
      preview.innerHTML = `<span class="cmd-dollar">$</span><span class="tool-cmd-preview-text">${escapeHtml(cmd)}</span><button type="button" class="cmd-run-ico-btn" title="Chạy lại lệnh này" aria-label="Chạy lệnh">▶</button>`;
      const rBtn = preview.querySelector('.cmd-run-ico-btn');
      rBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        rBtn.disabled = true;
        rBtn.textContent = '…';
        try {
          await runInlineShell(cmd);
        } finally {
          rBtn.disabled = false;
          rBtn.textContent = '▶';
        }
      });
      details.appendChild(preview);
    }

    const body = document.createElement('div');
    body.className = 'tool-body';
    if (cmd) {
      const lblRow = document.createElement('div');
      lblRow.style.display = 'flex';
      lblRow.style.alignItems = 'center';
      lblRow.style.justifyContent = 'space-between';
      lblRow.innerHTML = '<span class="tool-label">Lệnh thực thi</span><button type="button" class="cmd-run-ico-btn" title="Chạy lại lệnh này" aria-label="Chạy lệnh">▶</button>';
      const rBtn2 = lblRow.querySelector('.cmd-run-ico-btn');
      rBtn2.addEventListener('click', async () => {
        rBtn2.disabled = true;
        rBtn2.textContent = '…';
        try {
          await runInlineShell(cmd);
        } finally {
          rBtn2.disabled = false;
          rBtn2.textContent = '▶';
        }
      });
      const pre = document.createElement('pre');
      pre.className = 'tool-pre';
      pre.textContent = `$ ${cmd}`;
      body.appendChild(lblRow);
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
    els.btnSend.disabled = false;
    els.btnSend.classList.remove('hidden');
    els.btnSend.classList.toggle('is-queue-mode', active);
    els.btnSend.textContent = active ? '⏳' : '↑';
    els.btnSend.title = active
      ? 'Xếp vào hàng đợi — tự động chạy tiếp ngay khi lượt hiện tại xong'
      : 'Gửi';
    els.promptInput.placeholder = active
      ? 'AGY đang chạy... Nhập tiếp để xếp vào hàng đợi (⏳)'
      : 'Nhắn cho AGY... (gõ /sh <lệnh> hoặc dán ảnh)';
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
          const rStatus = String(r.status || '').toUpperCase();
          if (rStatus === 'ERROR' && r.error) {
            const errBox = document.createElement('div');
            errBox.className = 'alert alert-error';
            errBox.textContent = r.error;
            blocksWrap.appendChild(errBox);
          } else if (rStatus === 'INTERRUPTED' || rStatus === 'CANCELLED') {
            const warnBox = document.createElement('div');
            warnBox.className = 'alert';
            warnBox.style.background = 'rgba(217, 119, 6, 0.12)';
            warnBox.style.border = '1px solid rgba(217, 119, 6, 0.35)';
            warnBox.style.color = 'var(--text)';
            warnBox.textContent = '⚡ Phiên xử lý đã bị ngắt giữa chừng (Interrupted). Bạn có thể gửi tiếp tin nhắn mới ngay bên dưới.';
            blocksWrap.appendChild(warnBox);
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
        } else if (eventName === 'media_guard_warning') {
          const warnBox = document.createElement('div');
          warnBox.className = 'alert alert-error';
          warnBox.style.whiteSpace = 'pre-wrap';
          warnBox.style.background = 'rgba(217,119,6,0.12)';
          warnBox.style.borderColor = 'rgba(217,119,6,0.35)';
          warnBox.style.color = 'inherit';
          warnBox.textContent = payload.message || '🛡️ Media Guard phát hiện file hỏng/rỗng và đã cảnh báo AGY.';
          blocksWrap.appendChild(warnBox);
        } else if (eventName === 'media_guard_diag') {
          blocksWrap.dataset.hasMediaDiag = '1';
          const diagBox = document.createElement('div');
          diagBox.className = 'alert alert-error';
          diagBox.style.whiteSpace = 'pre-wrap';
          diagBox.style.display = 'flex';
          diagBox.style.flexDirection = 'column';
          diagBox.style.gap = '8px';
          const msgEl = document.createElement('div');
          msgEl.textContent = payload.message || '🔍 Phát hiện file media bị rỗng/hỏng gây lỗi HTTP 400.';
          diagBox.appendChild(msgEl);
          const btnNew = document.createElement('button');
          btnNew.type = 'button';
          btnNew.className = 'btn btn-primary btn-xs';
          btnNew.style.alignSelf = 'flex-start';
          btnNew.textContent = '+ Mở cuộc trò chuyện mới';
          btnNew.addEventListener('click', () => startNewChat({ updateUrl: 'push' }));
          diagBox.appendChild(btnNew);
          blocksWrap.appendChild(diagBox);
        } else if (eventName === 'error') {
          const errBox = document.createElement('div');
          errBox.className = 'alert alert-error';
          errBox.textContent = payload.error || 'Đã xảy ra lỗi khi chạy agy.';
          blocksWrap.appendChild(errBox);
        } else if (eventName === 'done') {
          if (payload.interrupted && !payload.aborted) {
            const note = document.createElement('div');
            note.className = 'muted';
            note.style.fontSize = '12px';
            note.textContent = '⚡ Tiến trình AGY đã dừng do gián đoạn (Interrupted) — sẵn sàng nhận lệnh mới.';
            blocksWrap.appendChild(note);
          } else if (payload.aborted) {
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
            if (
              !blocksWrap.dataset.hasMediaDiag &&
              String(payload.stderr).toLowerCase().includes('file or media data is empty, corrupted, or malformed')
            ) {
              const hint = document.createElement('div');
              hint.className = 'alert alert-error';
              hint.style.display = 'flex';
              hint.style.flexDirection = 'column';
              hint.style.gap = '8px';
              const msgEl = document.createElement('div');
              msgEl.textContent =
                '🔍 Lỗi HTTP 400 do file ảnh/PDF/media rỗng hoặc hỏng trong phiên chat này. Hãy mở cuộc trò chuyện mới sạch lịch sử (và cập nhật PC Agent để tự động chỉ đích danh file hỏng).';
              hint.appendChild(msgEl);
              const btnNew = document.createElement('button');
              btnNew.type = 'button';
              btnNew.className = 'btn btn-primary btn-xs';
              btnNew.style.alignSelf = 'flex-start';
              btnNew.textContent = '+ Mở cuộc trò chuyện mới';
              btnNew.addEventListener('click', () => startNewChat({ updateUrl: 'push' }));
              hint.appendChild(btnNew);
              blocksWrap.appendChild(hint);
            }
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
      const wasDetached = state.detachedByNav;
      const wasManuallyStopped =
        (state.activeRunId && state.recentlyStoppedIds.has(state.activeRunId)) ||
        (state.currentConvId && state.recentlyStoppedIds.has(state.currentConvId));
      if (!wasDetached) {
        setStreamingUi(false);
        scrollToBottom();
      }
      setTimeout(async () => {
        await loadConversations();
        await pollActiveRuns();
        await refreshPromptQueue();
        // 1. Drain client-side fallback queue (used when server PM2 hasn't been restarted yet)
        if (!wasDetached && !wasManuallyStopped && !state.isStreaming && state.localFallbackQueue.length > 0) {
          const nextLocal = state.localFallbackQueue.shift();
          renderPromptQueueBar();
          consumeChatSse(
            '/api/chat/stream',
            {
              prompt: nextLocal.prompt,
              conversationId: state.currentConvId || nextLocal.conversationId || '',
              model: nextLocal.model || els.selectModel.value,
              mode: nextLocal.mode || els.selectMode.value,
              effort: nextLocal.effort || els.selectEffort.value,
              cwd: nextLocal.cwd || els.selectCwd.value,
            },
            {
              prompt: nextLocal.prompt,
              model: nextLocal.model || els.selectModel.value,
            }
          );
          return;
        }
        // 2. If server-side queue auto-started the next run on this conversation, attach to it live!
        if (!wasDetached && !wasManuallyStopped && !state.isStreaming && state.currentConvId) {
          const nextRun = (state.activeRuns || []).find(
            (r) => r.conversationId === state.currentConvId && !state.recentlyStoppedIds.has(r.runId)
          );
          if (nextRun) {
            attachToRun(nextRun);
          }
        }
      }, 650);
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
      if (f.size > 128 * 1024 * 1024) {
        showToast(`File "${f.name}" lớn hơn 128MB, bỏ qua.`, 'error');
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

  function readBlobRawBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const s = String(reader.result || '');
        const idx = s.indexOf(',');
        resolve(idx >= 0 ? s.slice(idx + 1) : s);
      };
      reader.onerror = () => reject(new Error('Không đọc được dữ liệu file.'));
      reader.readAsDataURL(blob);
    });
  }

  async function uploadChatAttachmentSmart(file, cwd) {
    if (file.size <= 2 * 1024 * 1024) {
      const dataBase64 = await readFileAsBase64(file);
      return apiFetch('/api/chat/upload', {
        method: 'POST',
        body: { filename: file.name, dataBase64, cwd },
      });
    }
    const CHUNK = 1024 * 1024;
    const totalChunks = Math.ceil(file.size / CHUNK);
    const uploadId = `chatup-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    let lastRes = null;
    for (let i = 0; i < totalChunks; i++) {
      const slice = file.slice(i * CHUNK, Math.min(file.size, (i + 1) * CHUNK));
      const dataBase64 = await readBlobRawBase64(slice);
      lastRes = await apiFetch('/api/system/file-upload-chunk', {
        method: 'POST',
        body: {
          uploadId,
          dir: cwd,
          filename: file.name,
          chunkIndex: i,
          totalChunks,
          dataBase64,
          isChatAttachment: true,
        },
      });
    }
    return lastRes;
  }

  async function refreshPromptQueue() {
    if (!state.token || !els.promptQueueBar) return;
    try {
      const cid = state.currentConvId || '';
      const data = await apiFetch(
        `/api/chat/queue?agentId=${encodeURIComponent(state.currentAgentId || '')}&conversationId=${encodeURIComponent(cid)}`
      );
      state.queuedPrompts = data.items || [];
    } catch {
      state.queuedPrompts = [];
    }
    renderPromptQueueBar();
  }

  function renderPromptQueueBar() {
    if (!els.promptQueueBar) return;
    const serverItems = (state.queuedPrompts || []).map((it) => ({ ...it, isLocalFallback: false }));
    const localItems = (state.localFallbackQueue || []).map((it) => ({ ...it, isLocalFallback: true }));
    const items = [...serverItems, ...localItems];
    if (!items.length) {
      els.promptQueueBar.classList.add('hidden');
      els.promptQueueBar.innerHTML = '';
      return;
    }
    els.promptQueueBar.classList.remove('hidden');
    els.promptQueueBar.innerHTML = `<div style="font-weight:700;color:var(--accent);">⏳ Hàng đợi tiếp theo (${items.length}):</div>`;
    items.forEach((it, idx) => {
      const row = document.createElement('div');
      row.className = 'queue-row';
      row.innerHTML = `
        <span class="queue-text">${idx + 1}. ${escapeHtml(it.prompt)}</span>
        <button type="button" class="btn btn-ghost btn-xs" title="Xóa khỏi hàng đợi">✕</button>
      `;
      row.querySelector('button').addEventListener('click', async () => {
        if (it.isLocalFallback) {
          state.localFallbackQueue = state.localFallbackQueue.filter((x) => x.id !== it.id);
          renderPromptQueueBar();
          return;
        }
        try {
          await apiFetch(`/api/chat/queue/${encodeURIComponent(it.id)}`, { method: 'DELETE' });
          await refreshPromptQueue();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      els.promptQueueBar.appendChild(row);
    });
  }

  async function inspectBrowserAttachment(file) {
    const name = String(file?.name || '');
    const dot = name.lastIndexOf('.');
    const ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
    if (!file || file.size === 0) {
      return { ok: false, reason: 'File rỗng (0 bytes).' };
    }
    const headBuf = new Uint8Array(await file.slice(0, 2048).arrayBuffer());
    const allZero = headBuf.length > 0 && headBuf.subarray(0, Math.min(headBuf.length, 64)).every((b) => b === 0);
    if (allZero) {
      return { ok: false, reason: 'File toàn byte 0 (dữ liệu bị hỏng).' };
    }
    const startsWithBytes = (arr) => arr.length <= headBuf.length && arr.every((v, i) => headBuf[i] === v);
    const ascii = (start, len) => String.fromCharCode(...headBuf.subarray(start, start + len));

    if (['.bmp', '.ico', '.tif', '.tiff'].includes(ext)) {
      return { ok: false, reason: `Định dạng ảnh ${ext} không được AGY hỗ trợ trực tiếp (hãy đổi sang PNG/JPG).` };
    }
    if (ext === '.png' && !startsWithBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      return { ok: false, reason: 'Đuôi .png nhưng header thực tế không phải ảnh PNG hợp lệ.' };
    }
    if ((ext === '.jpg' || ext === '.jpeg') && !startsWithBytes([0xff, 0xd8, 0xff])) {
      return { ok: false, reason: `Đuôi ${ext} nhưng header thực tế không phải ảnh JPEG hợp lệ.` };
    }
    if (ext === '.webp' && !(ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP')) {
      return { ok: false, reason: 'Đuôi .webp nhưng header không hợp lệ.' };
    }
    if (ext === '.pdf') {
      const textHead = new TextDecoder('latin1').decode(headBuf.subarray(0, 1024));
      if (!textHead.includes('%PDF-') || file.size < 64) {
        return { ok: false, reason: 'Đuôi .pdf nhưng thiếu header %PDF- hợp lệ.' };
      }
    }
    if (['.docx', '.xlsx', '.pptx', '.odt', '.odp', '.ods'].includes(ext)) {
      if (startsWithBytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
        return { ok: false, reason: `File ${ext} đang bị mã hóa/đặt mật khẩu (OLE2) nên AGY không đọc được trực tiếp.` };
      }
      if (!startsWithBytes([0x50, 0x4b, 0x03, 0x04])) {
        return { ok: false, reason: `Đuôi ${ext} nhưng không phải cấu trúc ZIP/Office hợp lệ.` };
      }
    }
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) && typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(file);
        const w = bmp.width;
        const h = bmp.height;
        bmp.close?.();
        if (!w || !h) return { ok: false, reason: 'Ảnh có kích thước 0x0 không hợp lệ.' };
      } catch {
        return { ok: false, reason: 'Trình duyệt không giải mã được ảnh (dữ liệu ảnh bị hỏng/cắt cụt).' };
      }
    }
    return { ok: true, reason: '' };
  }

  async function sendPrompt() {
    let prompt = els.promptInput.value.trim();
    if (!prompt && !state.pendingFiles.length) return;

    // Upload any attached images/files to the selected agent first (works both for immediate send & queue!)
    if (state.pendingFiles.length > 0) {
      const filesToUpload = state.pendingFiles.slice();
      els.btnSend.disabled = true;
      showToast(`Đang kiểm tra & tải ${filesToUpload.length} file đính kèm...`, 'info');
      const attachNotes = [];
      try {
        for (const file of filesToUpload) {
          const localCheck = await inspectBrowserAttachment(file);
          if (!localCheck.ok) {
            showToast(`⚠️ File "${file.name}" bị lỗi (${localCheck.reason}) — đã báo cho AGY né read_file.`, 'error');
            attachNotes.push(
              `[CẢNH BÁO FILE HỎNG: File đính kèm "${file.name}" (${file.size} bytes) bị lỗi: ${localCheck.reason} KHÔNG gọi tool read_file vào file này vì sẽ gây lỗi HTTP 400 INVALID_ARGUMENT; hãy báo ngay cho người dùng biết file này bị hỏng.]`
            );
            continue;
          }
          const up = await uploadChatAttachmentSmart(file, els.selectCwd.value);
          if (up?.mediaCheck && up.mediaCheck.ok === false) {
            const reason = up.mediaCheck.reason || 'File media rỗng hoặc hỏng định dạng.';
            showToast(`⚠️ File "${file.name}" bị lỗi (${reason}) — đã báo cho AGY né read_file.`, 'error');
            attachNotes.push(
              `[CẢNH BÁO FILE HỎNG: File đính kèm "${up.path}" (${up.size ?? file.size} bytes) bị lỗi: ${reason} KHÔNG gọi tool read_file vào file này vì sẽ gây lỗi HTTP 400 INVALID_ARGUMENT; hãy báo ngay cho người dùng biết file này bị hỏng.]`
            );
          } else {
            attachNotes.push(`[Đính kèm file/ảnh trên máy để đọc/xem: ${up.path}]`);
          }
        }
        state.pendingFiles = [];
        renderPendingAttachments();
        const attachNote = attachNotes.join('\n');
        prompt = prompt ? `${prompt}\n\n${attachNote}` : `Hãy đọc và phân tích các file đính kèm sau:\n${attachNote}`;
      } catch (err) {
        els.btnSend.disabled = false;
        showToast('Lỗi upload file đính kèm: ' + err.message, 'error');
        return;
      } finally {
        els.btnSend.disabled = false;
      }
    }

    // If AGY is currently busy streaming on this screen, enqueue the follow-up prompt!
    if (state.isStreaming) {
      const queuePayload = {
        prompt,
        conversationId: state.currentConvId || '',
        runId: state.activeRunId || '',
        model: els.selectModel.value,
        mode: els.selectMode.value,
        effort: els.selectEffort.value,
        cwd: els.selectCwd.value,
      };
      try {
        await apiFetch('/api/chat/queue', {
          method: 'POST',
          body: queuePayload,
        });
        els.promptInput.value = '';
        autoResizeTextarea();
        await refreshPromptQueue();
        showToast('⏳ Đã xếp vào hàng đợi — sẽ tự chạy tiếp ngay khi lượt hiện tại hoàn tất!', 'success');
      } catch (err) {
        if (String(err.message || '').includes('404')) {
          // Server PM2 hasn't reloaded new routes yet — gracefully fall back to browser queue!
          state.localFallbackQueue.push({ id: `lfq-${Date.now()}`, ...queuePayload });
          els.promptInput.value = '';
          autoResizeTextarea();
          renderPromptQueueBar();
          showToast('⏳ Đã xếp vào hàng đợi trên trình duyệt (Reload PM2 máy chủ để bật hàng đợi chạy ngầm)!', 'success');
          checkBackendVersionMismatch();
        } else {
          showToast('Không xếp được vào hàng đợi: ' + err.message, 'error');
        }
      }
      return;
    }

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

    saveLocalPrefs();
    els.promptInput.value = '';
    autoResizeTextarea();

    const initialTitle = !state.currentConvId ? (state.pendingNewTitle || '') : '';
    state.pendingNewTitle = '';

    await consumeChatSse(
      '/api/chat/stream',
      {
        prompt,
        conversationId: state.currentConvId || '',
        title: initialTitle,
        model: els.selectModel.value,
        mode: els.selectMode.value,
        effort: els.selectEffort.value,
        cwd: els.selectCwd.value,
        extendedAgentId: state.extendedAgentId || '',
        extendedCwd: (els.inputExtCwd?.value || state.extendedCwd || '').trim(),
        disableExtended: !state.extendedAgentId,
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

  function markStoppedTemporarily(id) {
    if (!id) return;
    state.recentlyStoppedIds.add(id);
    setTimeout(() => state.recentlyStoppedIds.delete(id), 12000);
  }

  els.btnStop.addEventListener('click', async () => {
    const rid = state.activeRunId;
    const cid = state.currentConvId;
    markStoppedTemporarily(rid);
    markStoppedTemporarily(cid);

    // 1. Unlock UI IMMEDIATELY (0ms) so user is never trapped in "waiting for AI" state!
    state.detachedByNav = false;
    state.streamAbortController?.abort();
    setStreamingUi(false);
    showToast('⏹ Đã dừng phiên chạy — bạn có thể gửi tin nhắn mới ngay.', 'info');

    // 2. Kill & purge process/zombie run on Server Hub & PC Agent in background
    try {
      await apiFetch('/api/chat/stop', {
        method: 'POST',
        body: { runId: rid || '', conversationId: cid || '', stopAll: !rid && !cid },
      });
    } catch {
      // ignore
    }
    setTimeout(() => {
      pollActiveRuns();
      loadConversations();
    }, 800);
  });

  async function checkBackendVersionMismatch() {
    if (!state.token || !state.isAdmin) return;
    if ($('pm2-mismatch-banner')) return;
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (data.version === FRONTEND_VERSION) return;

      const bar = document.createElement('div');
      bar.id = 'pm2-mismatch-banner';
      bar.style.cssText =
        'background:rgba(217,119,6,0.14);border-bottom:1px solid rgba(217,119,6,0.35);padding:8px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12.5px;';
      bar.innerHTML = `
        <span>⚠️ <strong>Máy chủ Web Portal vừa cập nhật code mới (v${FRONTEND_VERSION})</strong> nhưng tiến trình PM2 (<code>myai-agy</code>) chưa khởi động lại nên các API mới (Queue, Live PTY, Cron) sẽ báo 404.</span>
        <button type="button" class="btn btn-primary btn-xs" id="btn-reload-portal-pm2">🔄 Khởi động lại PM2 ngay</button>
      `;
      const mainPanel = document.querySelector('.main-panel');
      if (mainPanel) mainPanel.prepend(bar);

      bar.querySelector('#btn-reload-portal-pm2').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = '⏳ Đang khởi động lại myai-agy...';
        try {
          await apiFetch('/api/system/exec', {
            method: 'POST',
            headers: { 'X-Agent-Id': 'local' },
            body: { command: 'pm2 restart myai-agy' },
          });
          showToast('Đã gửi lệnh pm2 restart myai-agy! Trang sẽ tự tải lại sau 2 giây...', 'success');
          setTimeout(() => window.location.reload(), 2200);
        } catch (err) {
          showToast('Lỗi restart PM2: ' + err.message, 'error');
          btn.disabled = false;
          btn.textContent = '🔄 Khởi động lại PM2 ngay';
        }
      });
    } catch {
      // ignore
    }
  }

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

  // ============================================================
  // Interactive Live PTY Terminal (xterm.js) + Quick Command Mode
  // ============================================================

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

  function ensureXtermInitialized() {
    if (state.xterm || !window.Terminal || !els.xtermContainer) return state.xterm;
    const term = new window.Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      theme: {
        background: '#0d1117',
        foreground: '#e6edf7',
        cursor: '#4f8cff',
      },
      scrollback: 3000,
    });
    if (window.FitAddon?.FitAddon) {
      const fit = new window.FitAddon.FitAddon();
      term.loadAddon(fit);
      state.xtermFit = fit;
    }
    term.open(els.xtermContainer);
    state.xtermFit?.fit();

    term.onData((data) => {
      if (!state.ptySessionId) return;
      apiFetch('/api/terminal/input', {
        method: 'POST',
        headers: state.ptyAgentId ? { 'X-Agent-Id': state.ptyAgentId } : {},
        body: { sessionId: state.ptySessionId, dataBase64: encodeStrToBase64(data) },
      }).catch(() => {});
    });

    window.addEventListener('resize', () => {
      if (!els.terminalDrawer.classList.contains('hidden') && state.termMode === 'pty' && state.xtermFit) {
        state.xtermFit.fit();
        if (state.ptySessionId) {
          apiFetch('/api/terminal/resize', {
            method: 'POST',
            headers: state.ptyAgentId ? { 'X-Agent-Id': state.ptyAgentId } : {},
            body: { sessionId: state.ptySessionId, cols: term.cols, rows: term.rows },
          }).catch(() => {});
        }
      }
    });

    state.xterm = term;
    return term;
  }

  async function closeActivePty() {
    const sid = state.ptySessionId;
    const aid = state.ptyAgentId;
    state.ptySessionId = null;
    state.ptyAbort?.abort();
    state.ptyAbort = null;
    if (sid) {
      await apiFetch('/api/terminal/close', {
        method: 'POST',
        headers: aid ? { 'X-Agent-Id': aid } : {},
        body: { sessionId: sid },
      }).catch(() => {});
    }
  }

  async function startLivePtySession() {
    const term = ensureXtermInitialized();
    if (!term) {
      setTerminalMode('cmd');
      return;
    }
    await closeActivePty();
    term.clear();
    state.xtermFit?.fit();

    const targetAgent = state.currentAgentId || 'local';
    const cwd = els.selectCwd.value || '';
    term.writeln(`\x1b[36m● Đang mở phiên Live PTY trên ${targetAgent} (${cwd || '~'})...\x1b[0m`);

    try {
      const opened = await apiFetch('/api/terminal/open', {
        method: 'POST',
        body: { cwd, cols: term.cols || 100, rows: term.rows || 26 },
      });
      const sid = opened.sessionId;
      state.ptySessionId = sid;
      state.ptyAgentId = targetAgent;
      els.terminalCwdLabel.textContent = opened.cwd || cwd;
      term.focus();

      const ctrl = new AbortController();
      state.ptyAbort = ctrl;
      const headers = { Authorization: `Bearer ${state.token}` };
      if (targetAgent) headers['X-Agent-Id'] = targetAgent;
      const resp = await fetch(`/api/terminal/stream?sessionId=${encodeURIComponent(sid)}`, {
        headers,
        signal: ctrl.signal,
      });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);

      const reader = resp.body.getReader();
      const dec = new TextDecoder('utf-8');
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let sep;
        while ((sep = buf.indexOf('\n\n')) !== -1) {
          const blk = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          let ev = 'message';
          const dLines = [];
          for (const l of blk.split('\n')) {
            if (l.startsWith('event:')) ev = l.slice(6).trim();
            else if (l.startsWith('data:')) dLines.push(l.slice(5).trim());
          }
          if (!dLines.length) continue;
          try {
            const payload = JSON.parse(dLines.join('\n'));
            if (ev === 'output' && payload.dataBase64) {
              term.write(decodeBase64ToBytes(payload.dataBase64));
            } else if (ev === 'exit') {
              term.writeln(`\r\n\x1b[33m[Phiên PTY kết thúc — exit ${payload.exitCode ?? 0}]\x1b[0m`);
              state.ptySessionId = null;
            }
          } catch {
            // ignore
          }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        term.writeln(`\r\n\x1b[31mLỗi mở Live PTY: ${err.message}\x1b[0m`);
      }
    }
  }

  function setTerminalMode(mode) {
    state.termMode = mode === 'cmd' ? 'cmd' : 'pty';
    els.btnTermModePty?.classList.toggle('active', state.termMode === 'pty');
    els.btnTermModeCmd?.classList.toggle('active', state.termMode === 'cmd');
    els.btnPtyReconnect?.classList.toggle('hidden', state.termMode !== 'pty');
    document.querySelectorAll('.term-quick-chip').forEach((c) => c.classList.toggle('hidden', state.termMode !== 'cmd'));
    els.xtermContainer?.classList.toggle('hidden', state.termMode !== 'pty');
    els.drawerPtyKeys?.classList.toggle('hidden', state.termMode !== 'pty');
    els.terminalOutput?.classList.toggle('hidden', state.termMode !== 'cmd');
    els.terminalForm?.classList.toggle('hidden', state.termMode !== 'cmd');

    if (state.termMode === 'pty') {
      setTimeout(() => {
        if (!state.ptySessionId || state.ptyAgentId !== (state.currentAgentId || 'local')) {
          startLivePtySession();
        } else {
          state.xtermFit?.fit();
          state.xterm?.focus();
        }
      }, 40);
    } else {
      els.terminalInput?.focus();
    }
  }

  els.btnTermModePty?.addEventListener('click', () => setTerminalMode('pty'));
  els.btnTermModeCmd?.addEventListener('click', () => setTerminalMode('cmd'));
  els.btnPtyReconnect?.addEventListener('click', () => startLivePtySession());

  els.btnToggleTerminal.addEventListener('click', () => {
    els.terminalDrawer.classList.toggle('hidden');
    if (!els.terminalDrawer.classList.contains('hidden')) {
      els.terminalCwdLabel.textContent = els.selectCwd.value;
      setTerminalMode(state.termMode);
    }
  });
  els.btnCloseTerminal.addEventListener('click', () => {
    els.terminalDrawer.classList.add('hidden');
  });
  els.btnClearTerminal.addEventListener('click', () => {
    if (state.termMode === 'pty') state.xterm?.clear();
    else els.terminalOutput.innerHTML = '';
  });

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

  els.selectExtAgent?.addEventListener('change', () => {
    const val = els.selectExtAgent.value || '';
    state.extendedAgentId = val;
    if (val) {
      localStorage.setItem(STORAGE_EXT_AGENT_KEY, val);
      const extObj = state.agents.find((a) => a.id === val);
      state.extendedCwd = extObj?.defaultCwd || '';
      localStorage.setItem(STORAGE_EXT_CWD_KEY, state.extendedCwd);
      if (els.inputExtCwd) els.inputExtCwd.value = state.extendedCwd;
      showToast(`Đã liên kết Extended Workspace (B): ${extObj?.name || val}`, 'success');
    } else {
      localStorage.removeItem(STORAGE_EXT_AGENT_KEY);
      state.extendedCwd = '';
      localStorage.removeItem(STORAGE_EXT_CWD_KEY);
      if (els.inputExtCwd) els.inputExtCwd.value = '';
      showToast('Đã ngắt liên kết Extended Workspace (B).', 'info');
    }
    renderExtendedBridgeUi();
  });

  els.inputExtCwd?.addEventListener('change', () => {
    state.extendedCwd = els.inputExtCwd.value.trim();
    localStorage.setItem(STORAGE_EXT_CWD_KEY, state.extendedCwd);
  });

  els.btnExtClear?.addEventListener('click', () => {
    state.extendedAgentId = '';
    state.extendedCwd = '';
    localStorage.removeItem(STORAGE_EXT_AGENT_KEY);
    localStorage.removeItem(STORAGE_EXT_CWD_KEY);
    if (els.inputExtCwd) els.inputExtCwd.value = '';
    renderExtendedBridgeUi();
    showToast('Đã ngắt liên kết Extended Workspace (B).', 'info');
  });

  // ============================================================
  // Dedicated Pages Navigation (/files, /server, /agents, /prompts)
  // ============================================================

  function openDedicatedPage(pathname, extraParams = {}) {
    const params = new URLSearchParams();
    if (state.currentAgentId) params.set('agent', state.currentAgentId);
    for (const [k, v] of Object.entries(extraParams)) {
      if (v) params.set(k, v);
    }
    const qs = params.toString();
    window.location.href = qs ? `${pathname}?${qs}` : pathname;
  }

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
  // Export Conversation Markdown
  // ============================================================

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
    openDedicatedPage('/agents');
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
    openDedicatedPage('/agents');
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
    openDedicatedPage('/server');
  });
  els.btnSheetFiles?.addEventListener('click', () => {
    closeControlsSheet();
    openDedicatedPage('/files', { path: els.selectCwd?.value || '' });
  });
  els.btnSheetTerminal?.addEventListener('click', () => {
    closeControlsSheet();
    openDedicatedPage('/terminal', { cwd: els.selectCwd?.value || '' });
  });
  els.btnOpenTerminalPage?.addEventListener('click', () => {
    closeMobileSidebar();
    openDedicatedPage('/terminal', { cwd: els.selectCwd?.value || '' });
  });
  els.btnOpenP2pSync?.addEventListener('click', () => {
    closeMobileSidebar();
    window.location.href = '/p2psync';
  });
  els.btnSheetP2pSync?.addEventListener('click', () => {
    closeControlsSheet();
    window.location.href = '/p2psync';
  });
  els.btnTermFullscreen?.addEventListener('click', () => {
    openDedicatedPage('/terminal', { cwd: els.selectCwd?.value || '' });
  });
  document.querySelectorAll('#drawer-pty-keys .drawer-ck[data-pty-seq]').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!state.ptySessionId) return;
      const rawSeq = String(btn.dataset.ptySeq || '')
        .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\t/g, '\t');
      apiFetch('/api/terminal/input', {
        method: 'POST',
        headers: state.ptyAgentId ? { 'X-Agent-Id': state.ptyAgentId } : {},
        body: { sessionId: state.ptySessionId, dataBase64: encodeStrToBase64(rawSeq) },
      }).catch(() => {});
    });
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

  // iOS Safari Visual Viewport Fix (keeps Topbar pinned, Modals above keyboard & Composer flush above virtual keyboard)
  function initSafariViewportFix() {
    const vv = window.visualViewport;
    if (!vv) return;
    const syncViewport = () => {
      document.documentElement.style.setProperty('--app-height', `${Math.round(vv.height)}px`);
      document.documentElement.style.setProperty('--app-offset-top', `${Math.max(0, Math.round(vv.offsetTop))}px`);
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

  function openRenameModal({ id = '', title = '', isNew = false } = {}) {
    state.renameTarget = { id: id || '', isNew: Boolean(isNew || !id) };
    const cleanVal = title === 'Cuộc trò chuyện mới' ? '' : String(title || '');
    els.renameModalHeading.textContent = state.renameTarget.isNew
      ? '✎ Đặt tên cho cuộc hội thoại mới'
      : '✎ Đổi tên cuộc hội thoại';
    els.renameHint.textContent = state.renameTarget.isNew
      ? 'Tên này sẽ được tự động gắn khi bạn gửi tin nhắn đầu tiên.'
      : 'Tên sẽ được lưu trên máy chủ và đồng bộ trong danh sách hội thoại.';
    els.btnRenameReset?.classList.toggle('hidden', state.renameTarget.isNew);
    els.renameInput.value = cleanVal;
    els.renameCharCount.textContent = `${cleanVal.length}/200`;
    els.modalRename.classList.remove('hidden');
    setTimeout(() => {
      els.renameInput.focus();
      els.renameInput.select();
    }, 30);
  }

  function closeRenameModal() {
    els.modalRename?.classList.add('hidden');
    state.renameTarget = null;
  }

  async function submitRename(nextTitle, { resetTitle = false } = {}) {
    const target = state.renameTarget;
    if (!target) return;
    const clean = String(nextTitle || '').trim().slice(0, 200);

    if (target.isNew) {
      state.pendingNewTitle = resetTitle ? '' : clean;
      els.currentTitle.textContent = state.pendingNewTitle || 'Cuộc trò chuyện mới';
      closeRenameModal();
      showToast(
        state.pendingNewTitle
          ? `Đã đặt tên hội thoại mới: "${state.pendingNewTitle}"`
          : 'Sẽ dùng tên tự động cho cuộc hội thoại mới',
        'success'
      );
      return;
    }

    if (!resetTitle && !clean) {
      showToast('Vui lòng nhập tên cuộc hội thoại hoặc bấm "Tên tự động".', 'error');
      els.renameInput.focus();
      return;
    }

    els.btnRenameSave.disabled = true;
    try {
      const res = await apiFetch(`/api/conversations/${encodeURIComponent(target.id)}`, {
        method: 'PATCH',
        body: resetTitle ? { resetTitle: true, title: '' } : { title: clean },
      });
      const resolvedTitle = res?.title || clean || `Session ${target.id.slice(0, 8)}`;
      if (state.currentConvId === target.id) {
        els.currentTitle.textContent = resolvedTitle;
        if (state.currentConv) state.currentConv.title = resolvedTitle;
      }
      closeRenameModal();
      await loadConversations();
      showToast(resetTitle ? 'Đã khôi phục tên tự động' : 'Đã lưu tên cuộc hội thoại', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.btnRenameSave.disabled = false;
    }
  }

  els.renameInput?.addEventListener('input', () => {
    els.renameCharCount.textContent = `${els.renameInput.value.length}/200`;
  });

  els.renameForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    submitRename(els.renameInput.value, { resetTitle: false });
  });

  els.btnRenameReset?.addEventListener('click', () => {
    submitRename('', { resetTitle: true });
  });

  const openCurrentRename = () => {
    if (state.currentConvId) {
      openRenameModal({ id: state.currentConvId, title: els.currentTitle.textContent, isNew: false });
    } else {
      openRenameModal({ id: '', title: state.pendingNewTitle || '', isNew: true });
    }
  };

  els.btnRenameCurrent.addEventListener('click', openCurrentRename);
  els.currentTitle?.addEventListener('click', openCurrentRename);

  els.currentIdBadge.addEventListener('click', () => {
    const full = els.currentIdBadge.dataset.fullId;
    if (full) {
      navigator.clipboard?.writeText(full);
      showToast(`Đã copy ID: ${full}`, 'success');
    }
  });

  els.btnOpenSystem.addEventListener('click', () => {
    closeMobileSidebar();
    openDedicatedPage('/server');
  });

  els.btnOpenFiles.addEventListener('click', () => {
    closeMobileSidebar();
    openDedicatedPage('/files', { path: els.selectCwd?.value || '' });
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

  els.btnManagePrompts?.addEventListener('click', () => openDedicatedPage('/prompts'));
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
