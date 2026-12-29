(() => {
  'use strict';

  const STORAGE_TOKEN_KEY = 'myai_jwt_token';
  const STORAGE_THEME_KEY = 'myai_theme';
  const STORAGE_AGENT_KEY = 'myai_selected_agent';

  const $ = (id) => document.getElementById(id);

  const state = {
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || '',
    agents: [],
    currentAgentId: '',
    workspaceRoot: '',
    currentDir: '',
    parentDir: '',
    entries: [],
    searchMode: false,
    searchResults: [],
    searchQuery: '',
    workspaces: [],
    recentFiles: [],
    activeFile: null, // { path, name, content, size, truncated, isImage, objectUrl }
    isEditing: false,
    isDirty: false,
    isMdPreview: false,
    wordWrap: false,
    shellHistory: [],
    shellHistoryIdx: -1,
    gitStatus: null,
    gitSelectedFile: '',
  };

  const els = {
    hljsTheme: $('hljs-theme'),
    backdrop: $('fm-backdrop'),
    sidebar: $('fm-sidebar'),
    btnMenu: $('btn-fm-menu'),
    btnBackChat: $('btn-back-chat'),
    agentSelect: $('fm-agent-select'),
    btnNewFolder: $('btn-new-folder'),
    btnNewFile: $('btn-new-file'),
    btnUpload: $('btn-upload'),
    btnZipDir: $('btn-zip-dir'),
    btnGitPanel: $('btn-git-panel'),
    btnChatCwd: $('btn-chat-cwd'),
    btnToggleShell: $('btn-toggle-shell'),
    btnMobileAdd: $('btn-mobile-add'),
    btnTheme: $('btn-theme'),
    uploadInput: $('fm-upload-input'),

    workspaces: $('fm-workspaces'),
    extendedSection: $('fm-extended-section'),
    extendedList: $('fm-extended-list'),
    shortcuts: $('fm-shortcuts'),
    recentsSection: $('fm-recents-section'),
    recents: $('fm-recents'),
    hostLabel: $('fm-host-label'),
    diskPct: $('fm-disk-pct'),
    diskFill: $('fm-disk-fill'),
    diskSub: $('fm-disk-sub'),

    btnUp: $('btn-up'),
    breadcrumbs: $('fm-breadcrumbs'),
    pathForm: $('fm-path-form'),
    pathInput: $('fm-path-input'),
    btnCancelPath: $('btn-cancel-path'),
    btnEditPath: $('btn-edit-path'),
    btnCopyPath: $('btn-copy-path'),
    btnRefresh: $('btn-refresh'),

    filterInput: $('fm-filter-input'),
    btnDeepSearch: $('btn-deep-search'),
    sortSelect: $('fm-sort-select'),
    chkHidden: $('chk-hidden'),
    searchBanner: $('fm-search-banner'),
    searchSummary: $('fm-search-summary'),
    btnClearSearch: $('btn-clear-search'),

    dropzone: $('fm-dropzone'),
    dropOverlay: $('fm-drop-overlay'),
    dropTarget: $('fm-drop-target'),
    fileList: $('fm-file-list'),
    countLabel: $('fm-count-label'),
    dirSizeLabel: $('fm-dir-size-label'),

    studio: $('fm-studio'),
    studioEmpty: $('fm-studio-empty'),
    studioActive: $('fm-studio-active'),
    btnEmptyNewFile: $('btn-empty-new-file'),
    btnEmptyUpload: $('btn-empty-upload'),
    btnStudioBack: $('btn-studio-back'),
    fileDirty: $('fm-file-dirty'),
    studioFilename: $('fm-studio-filename'),
    studioLang: $('fm-studio-lang'),
    studioSub: $('fm-studio-sub'),
    btnToggleMd: $('btn-toggle-md'),
    btnToggleWrap: $('btn-toggle-wrap'),
    btnEditFile: $('btn-edit-file'),
    btnSaveFile: $('btn-save-file'),
    btnCancelEdit: $('btn-cancel-edit'),
    btnCopyContent: $('btn-copy-content'),
    btnDownloadFile: $('btn-download-file'),
    btnAskAgy: $('btn-ask-agy'),
    codeView: $('fm-code-view'),
    codeEl: $('fm-code-el'),
    mdView: $('fm-md-view'),
    imageView: $('fm-image-view'),
    imageEl: $('fm-image-el'),
    imageMeta: $('fm-image-meta'),
    editor: $('fm-editor'),
    studioPath: $('fm-studio-path'),
    editorStats: $('fm-editor-stats'),

    shellDrawer: $('fm-shell-drawer'),
    shellCwd: $('fm-shell-cwd'),
    shellOutput: $('fm-shell-output'),
    shellForm: $('fm-shell-form'),
    shellInput: $('fm-shell-input'),
    shellRun: $('fm-shell-run'),
    btnShellClear: $('btn-shell-clear'),
    btnShellClose: $('btn-shell-close'),

    sheet: $('fm-sheet'),
    sheetBackdrop: $('fm-sheet-backdrop'),
    sheetTitle: $('fm-sheet-title'),
    sheetList: $('fm-sheet-list'),
    gitModal: $('fm-git-modal'),
    gitBackdrop: $('fm-git-backdrop'),
    gitBranch: $('fm-git-branch'),
    gitFiles: $('fm-git-files'),
    gitDiffTitle: $('fm-git-diff-title'),
    gitDiff: $('fm-git-diff'),
    gitMsg: $('fm-git-msg'),
    btnGitRefresh: $('btn-git-refresh'),
    btnGitClose: $('btn-git-close'),
    btnGitCommit: $('btn-git-commit'),
    btnGitPush: $('btn-git-push'),
    toasts: $('fm-toasts'),
  };

  // ============================================================
  // Helpers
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
    div.className = `fm-toast fm-toast-${type}`;
    div.textContent = msg;
    els.toasts.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s';
      setTimeout(() => div.remove(), 260);
    }, 3000);
  }

  function formatSize(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const diff = Math.max(0, Date.now() - new Date(iso).getTime());
    const sec = Math.floor(diff / 1000);
    if (sec < 60) return 'vừa xong';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}p trước`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}g trước`;
    const day = Math.floor(hr / 24);
    if (day < 30) return `${day}n trước`;
    return new Date(iso).toLocaleDateString('vi-VN');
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

  function getCurrentAgentObj() {
    return state.agents.find((a) => a.id === state.currentAgentId) || null;
  }

  function isCurrentAgentExtended() {
    return getCurrentAgentObj()?.agentType === 'extended';
  }

  function normalizePathStr(p) {
    const s = String(p || '').trim();
    if (!s) return '';
    if (/^[a-zA-Z]:[\\/]/.test(s)) return s.replace(/\//g, '\\').replace(/\\+$/, '') || s.slice(0, 3);
    return s.length > 1 ? s.replace(/\/+$/, '') : s;
  }

  function isInsideWorkspaceRoot(candidate) {
    if (!state.workspaceRoot) return true;
    const isWin = /^[a-zA-Z]:\\/.test(state.workspaceRoot);
    const sep = isWin ? '\\' : '/';
    const root = normalizePathStr(state.workspaceRoot);
    const cur = normalizePathStr(candidate);
    const rCmp = isWin ? root.toLowerCase() : root;
    const cCmp = isWin ? cur.toLowerCase() : cur;
    return cCmp === rCmp || cCmp.startsWith(rCmp.endsWith(sep) ? rCmp : rCmp + sep);
  }

  const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp']);
  const EXT_MAP = {
    js: { ico: '🟨', lang: 'javascript' },
    mjs: { ico: '🟨', lang: 'javascript' },
    cjs: { ico: '🟨', lang: 'javascript' },
    ts: { ico: '🔷', lang: 'typescript' },
    tsx: { ico: '🔷', lang: 'typescript' },
    jsx: { ico: '⚛️', lang: 'javascript' },
    py: { ico: '🐍', lang: 'python' },
    php: { ico: '🐘', lang: 'php' },
    html: { ico: '🌐', lang: 'xml' },
    htm: { ico: '🌐', lang: 'xml' },
    css: { ico: '🎨', lang: 'css' },
    scss: { ico: '🎨', lang: 'scss' },
    json: { ico: '🧾', lang: 'json' },
    md: { ico: '📝', lang: 'markdown' },
    sh: { ico: '🐚', lang: 'bash' },
    bash: { ico: '🐚', lang: 'bash' },
    yml: { ico: '⚙️', lang: 'yaml' },
    yaml: { ico: '⚙️', lang: 'yaml' },
    conf: { ico: '⚙️', lang: 'apache' },
    ini: { ico: '⚙️', lang: 'ini' },
    env: { ico: '🔑', lang: 'bash' },
    sql: { ico: '🗄️', lang: 'sql' },
    log: { ico: '📜', lang: 'plaintext' },
    txt: { ico: '📄', lang: 'plaintext' },
    zip: { ico: '📦', lang: 'binary' },
    gz: { ico: '📦', lang: 'binary' },
    tar: { ico: '📦', lang: 'binary' },
    pdf: { ico: '📕', lang: 'binary' },
  };

  function getFileMeta(name, isDir = false) {
    if (isDir) return { ico: '📁', ext: 'dir', lang: 'dir', isImage: false };
    const lower = String(name || '').toLowerCase();
    if (lower === '.env' || lower.startsWith('.env.')) return { ico: '🔑', ext: 'env', lang: 'bash', isImage: false };
    if (lower === 'dockerfile') return { ico: '🐳', ext: 'docker', lang: 'dockerfile', isImage: false };
    const dot = lower.lastIndexOf('.');
    const ext = dot >= 0 ? lower.slice(dot + 1) : '';
    if (IMAGE_EXTS.has(ext)) return { ico: '🖼', ext, lang: ext, isImage: true };
    const found = EXT_MAP[ext];
    return {
      ico: found ? found.ico : '📄',
      ext: ext || 'txt',
      lang: found ? found.lang : 'plaintext',
      isImage: false,
    };
  }

  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_THEME_KEY, next);
    els.btnTheme.textContent = next === 'dark' ? '☀️' : '🌙';
    els.hljsTheme.href =
      next === 'dark'
        ? 'https://cdn.jsdelivr.net/npm/highlight.js@11.10.0/styles/github-dark.min.css'
        : 'https://cdn.jsdelivr.net/npm/highlight.js@11.10.0/styles/github.min.css';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', next === 'dark' ? '#121722' : '#ffffff');
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (state.currentAgentId) params.set('agent', state.currentAgentId);
    if (state.currentDir) params.set('path', state.currentDir);
    const next = `/files?${params.toString()}`;
    if (window.location.pathname + window.location.search !== next) {
      try {
        window.history.replaceState({}, '', next);
      } catch {
        // ignore
      }
    }
    const chatParams = new URLSearchParams();
    const cur = getCurrentAgentObj();
    if (cur && cur.agentType === 'extended') {
      const parentId =
        cur.parentAgentId ||
        state.agents.find((a) => a.online && a.id === 'local')?.id ||
        state.agents.find((a) => a.online && a.agentType !== 'extended')?.id ||
        '';
      if (parentId) chatParams.set('agent', parentId);
      chatParams.set('extAgent', cur.id);
      if (state.currentDir) chatParams.set('extCwd', state.currentDir);
    } else {
      if (state.currentAgentId) chatParams.set('agent', state.currentAgentId);
      if (state.currentDir) chatParams.set('cwd', state.currentDir);
    }
    els.btnBackChat.href = `/?${chatParams.toString()}`;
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

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Không thể đọc file'));
      reader.readAsDataURL(file);
    });
  }

  function joinPath(dir, name) {
    const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
    if (!dir) return name;
    if (dir.endsWith(sep)) return dir + name;
    return dir + sep + name;
  }

  // ============================================================
  // Sidebar, Agents & System Info
  // ============================================================

  function closeSidebar() {
    els.sidebar.classList.remove('open');
    els.backdrop.classList.add('hidden');
  }

  function openSheet(title, items) {
    els.sheetTitle.textContent = title;
    els.sheetList.innerHTML = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fm-sheet-item${item.danger ? ' danger' : ''}`;
      btn.innerHTML = `<span>${item.icon || ''}</span><span>${escapeHtml(item.label)}</span>`;
      btn.addEventListener('click', () => {
        closeSheet();
        item.onClick();
      });
      els.sheetList.appendChild(btn);
    }
    els.sheet.classList.remove('hidden');
  }

  function closeSheet() {
    els.sheet.classList.add('hidden');
  }

  function renderExtendedSidebar() {
    if (!els.extendedSection || !els.extendedList) return;
    const onlineExt = state.agents.filter((a) => a.agentType === 'extended' && a.online);
    els.extendedSection.classList.toggle('hidden', onlineExt.length === 0);
    els.extendedList.innerHTML = '';
    for (const ext of onlineExt) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fm-nav-item${state.currentAgentId === ext.id ? ' active' : ''}`;
      btn.title = `${ext.name} — ${ext.defaultCwd || ''}`;
      const ico = platformIcon(ext.platform, false, 'extended');
      const wsShort = ext.defaultCwd ? ext.defaultCwd.split(/[/\\]/).filter(Boolean).pop() : 'Workspace';
      btn.innerHTML = `<span>${ico}</span><span style="display:flex;flex-direction:column;min-width:0;line-height:1.25;"><span>${escapeHtml(ext.name)}</span><small style="opacity:.7;font-size:10.5px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(wsShort || 'Workspace')}</small></span>`;
      btn.addEventListener('click', () => {
        closeSidebar();
        switchToAgent(ext.id);
      });
      els.extendedList.appendChild(btn);
    }
  }

  function syncAgentCapabilitiesUi() {
    const isExt = isCurrentAgentExtended();
    els.btnGitPanel?.classList.toggle('hidden', isExt);
    els.btnZipDir?.classList.toggle('hidden', isExt);
    if (els.btnChatCwd) {
      els.btnChatCwd.textContent = isExt ? '💬 Chat AGY với B' : '💬 Chat tại đây';
    }
  }

  function renderAgentDropdown() {
    // Only show Extended Agents when they are ONLINE (hide disconnected Extended Agents completely!)
    const visibleAgents = state.agents.filter((a) => a.agentType !== 'extended' || a.online);
    els.agentSelect.innerHTML = visibleAgents.length
      ? visibleAgents
          .map((a) => {
            const ico = platformIcon(a.platform, a.isLocal, a.agentType);
            const extTag = a.agentType === 'extended' ? ' [Extended]' : '';
            const label = `${a.online ? '🟢' : '⚪'} ${ico} ${a.name}${extTag}${a.online ? '' : ' (offline)'}`;
            return `<option value="${escapeHtml(a.id)}" ${!a.online ? 'disabled' : ''}>${escapeHtml(label)}</option>`;
          })
          .join('')
      : '<option value="">Không có máy online</option>';
    if (state.currentAgentId) els.agentSelect.value = state.currentAgentId;
    renderExtendedSidebar();
    syncAgentCapabilitiesUi();
  }

  async function switchToAgent(nextAgentId, initialPath = '') {
    if (!nextAgentId || nextAgentId === state.currentAgentId) return;
    if (!checkUnsaved()) {
      els.agentSelect.value = state.currentAgentId;
      return;
    }
    state.currentAgentId = nextAgentId;
    const nextObj = getCurrentAgentObj();
    // Only persist Primary Agents to STORAGE_AGENT_KEY so Chat's Primary Agent A isn't overwritten by Extended B
    if (nextObj && nextObj.agentType !== 'extended') {
      localStorage.setItem(STORAGE_AGENT_KEY, state.currentAgentId);
    }
    state.activeFile = null;
    els.studioActive.classList.add('hidden');
    els.studioEmpty.classList.remove('hidden');
    els.studio.classList.remove('mobile-open');
    renderAgentDropdown();
    await loadSystemContext(initialPath);
  }

  async function loadAgents(preferredAgent) {
    const data = await apiFetch('/api/agents');
    state.agents = data.agents || [];
    const online = state.agents.filter((a) => a.online);
    const chosen =
      online.find((a) => a.id === preferredAgent) ||
      online.find((a) => a.id === state.currentAgentId) ||
      online.find((a) => a.id === localStorage.getItem(STORAGE_AGENT_KEY)) ||
      online.find((a) => a.id === 'local') ||
      online.find((a) => a.agentType !== 'extended') ||
      online[0];

    state.currentAgentId = chosen ? chosen.id : '';
    if (chosen && chosen.agentType !== 'extended') {
      localStorage.setItem(STORAGE_AGENT_KEY, state.currentAgentId);
    }
    renderAgentDropdown();
  }

  let agentsPoller = null;
  async function pollAgentsQuiet() {
    try {
      const prevExtOnline = new Map(
        state.agents.filter((a) => a.agentType === 'extended' && a.online).map((a) => [a.id, a.name])
      );
      const data = await apiFetch('/api/agents');
      const nextAgents = data.agents || [];
      const curStillOnline = nextAgents.some((a) => a.id === state.currentAgentId && a.online);
      const prevCurObj = getCurrentAgentObj();

      state.agents = nextAgents;
      const nextExtOnline = new Map(
        state.agents.filter((a) => a.agentType === 'extended' && a.online).map((a) => [a.id, a.name])
      );

      // Notify if an Extended Agent just connected
      for (const [id, name] of nextExtOnline.entries()) {
        if (!prevExtOnline.has(id)) {
          showToast(`📱 Extended Agent "${name}" đã kết nối — sẵn sàng duyệt file!`, 'success');
        }
      }

      // If currently browsing an Extended Agent that just disconnected -> gracefully fall back to Primary Agent
      if (state.currentAgentId && !curStillOnline && prevCurObj?.agentType === 'extended') {
        const primaryFallback =
          state.agents.find((a) => a.online && a.id === prevCurObj.parentAgentId) ||
          state.agents.find((a) => a.online && a.id === 'local') ||
          state.agents.find((a) => a.online && a.agentType !== 'extended') ||
          state.agents.find((a) => a.online);
        showToast(`📱 Extended Agent "${prevCurObj.name}" đã ngắt kết nối — chuyển về máy chính.`, 'info');
        state.currentAgentId = primaryFallback ? primaryFallback.id : '';
        state.activeFile = null;
        els.studioActive.classList.add('hidden');
        els.studioEmpty.classList.remove('hidden');
        els.studio.classList.remove('mobile-open');
        renderAgentDropdown();
        if (state.currentAgentId) {
          await loadSystemContext('');
        } else {
          els.fileList.innerHTML = '<div class="fm-empty">Không có máy nào đang online.</div>';
        }
        return;
      }

      renderAgentDropdown();
    } catch {
      // ignore transient network blips
    }
  }

  async function loadSystemContext(initialPath = '') {
    try {
      const info = await apiFetch('/api/system/info');
      state.workspaces = info.workspaces || [];
      state.workspaceRoot = isCurrentAgentExtended() ? normalizePathStr(info.defaultCwd || '') : '';
      els.hostLabel.textContent = `${info.user || ''}@${info.hostname || 'server'}`;
      const pct = info.disk?.usePercent || '0%';
      els.diskPct.textContent = pct;
      els.diskFill.style.width = pct;
      els.diskSub.textContent = `Trống ${info.disk?.avail || '?'} / ${info.disk?.size || '?'} • RAM ${info.memory?.usedPercent ?? '?'}%`;

      renderSidebarLists(info);
      let targetDir = initialPath || info.defaultCwd || state.workspaces[0]?.path || '/';
      if (isCurrentAgentExtended() && state.workspaceRoot && !isInsideWorkspaceRoot(targetDir)) {
        targetDir = state.workspaceRoot;
      }
      await loadDirectory(targetDir);
    } catch (err) {
      showToast('Lỗi tải thông tin máy: ' + err.message, 'error');
      if (initialPath) await loadDirectory(initialPath);
    }
  }

  function renderSidebarLists(info) {
    els.workspaces.innerHTML = '';
    for (const w of state.workspaces) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fm-nav-item${state.currentDir === w.path ? ' active' : ''}`;
      btn.title = w.path;
      btn.innerHTML = `<span>📂</span><span>${escapeHtml(w.name)}</span>`;
      btn.addEventListener('click', () => {
        closeSidebar();
        loadDirectory(w.path);
      });
      els.workspaces.appendChild(btn);
    }

    const shortcuts = [];
    const plat = String(info?.platform || '').toLowerCase();
    const isExt = isCurrentAgentExtended();
    if (isExt) {
      // Strictly keep Extended Agent shortcuts inside the configured Workspace root
      if (info?.defaultCwd) {
        const rootClean = normalizePathStr(info.defaultCwd);
        shortcuts.push({ ico: '🏠', label: 'Thư mục gốc Workspace', path: rootClean });
        shortcuts.push({ ico: '📸', label: 'Ảnh chụp Agent', path: joinPath(rootClean, '.myai-captures') });
      }
    } else {
      if (info?.defaultCwd) {
        shortcuts.push({ ico: '🏠', label: 'Thư mục gốc dự án', path: info.defaultCwd });
      }
      if (!plat.includes('win')) {
        shortcuts.push({ ico: '🌐', label: '/etc/apache2', path: '/etc/apache2' });
        shortcuts.push({ ico: '📜', label: '/var/log', path: '/var/log' });
        shortcuts.push({ ico: '🗂', label: 'Root (/)', path: '/' });
      }
    }
    els.shortcuts.innerHTML = '';
    for (const sc of shortcuts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fm-nav-item';
      btn.title = sc.path;
      btn.innerHTML = `<span>${sc.ico}</span><span>${escapeHtml(sc.label)}</span>`;
      btn.addEventListener('click', () => {
        closeSidebar();
        loadDirectory(sc.path);
      });
      els.shortcuts.appendChild(btn);
    }
  }

  function addRecentFile(filePath, name) {
    state.recentFiles = [{ path: filePath, name }, ...state.recentFiles.filter((r) => r.path !== filePath)].slice(0, 8);
    els.recentsSection.classList.toggle('hidden', state.recentFiles.length === 0);
    els.recents.innerHTML = '';
    for (const r of state.recentFiles) {
      const meta = getFileMeta(r.name, false);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fm-nav-item${state.activeFile?.path === r.path ? ' active' : ''}`;
      btn.title = r.path;
      btn.innerHTML = `<span>${meta.ico}</span><span>${escapeHtml(r.name)}</span>`;
      btn.addEventListener('click', () => {
        closeSidebar();
        openFile(r.path, r.name);
      });
      els.recents.appendChild(btn);
    }
  }

  // ============================================================
  // Directory Explorer & Search
  // ============================================================

  async function loadDirectory(dirPath) {
    exitSearchMode(false);
    els.fileList.innerHTML = '<div class="fm-empty">Đang đọc thư mục...</div>';
    try {
      const data = await apiFetch(`/api/system/files?path=${encodeURIComponent(dirPath || '')}`);
      state.currentDir = data.path;
      state.parentDir = data.parent || '/';
      state.entries = data.entries || [];
      els.pathInput.value = data.path;
      els.shellCwd.textContent = data.path;
      els.dropTarget.textContent = data.path;
      const atExtRoot =
        isCurrentAgentExtended() &&
        state.workspaceRoot &&
        normalizePathStr(state.currentDir).toLowerCase() === state.workspaceRoot.toLowerCase();
      els.btnUp.disabled = Boolean(atExtRoot);
      els.btnUp.title = atExtRoot ? 'Đang ở thư mục gốc Workspace cho phép' : 'Lên thư mục cha';
      renderBreadcrumbs(data.path);
      renderEntries();
      syncUrl();
      // Update active workspace highlight
      els.workspaces.querySelectorAll('.fm-nav-item').forEach((btn) => {
        btn.classList.toggle('active', btn.title === state.currentDir);
      });
      refreshGitBadgeQuiet();
    } catch (err) {
      els.fileList.innerHTML = `<div class="fm-empty" style="color:var(--red-text);">Lỗi: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderBreadcrumbs(fullPath) {
    els.breadcrumbs.innerHTML = '';
    const isWin = /^[a-zA-Z]:\\/.test(fullPath);
    const sep = isWin ? '\\' : '/';

    // When browsing an Extended Agent, clamp breadcrumbs strictly to Workspace root and its subfolders
    if (isCurrentAgentExtended() && state.workspaceRoot && isInsideWorkspaceRoot(fullPath)) {
      const root = state.workspaceRoot;
      const cur = normalizePathStr(fullPath);
      const rootLabel = root.split(sep).filter(Boolean).pop() || root;
      const rel = cur.slice(root.length).replace(/^[/\\]+/, '');
      const subParts = rel ? rel.split(sep).filter(Boolean) : [];

      const wsBtn = document.createElement('button');
      wsBtn.type = 'button';
      wsBtn.className = `fm-crumb${subParts.length === 0 ? ' active' : ''}`;
      wsBtn.textContent = `🏠 ${rootLabel}`;
      wsBtn.title = root;
      wsBtn.addEventListener('click', () => loadDirectory(root));
      els.breadcrumbs.appendChild(wsBtn);

      let acc = root;
      subParts.forEach((part, idx) => {
        const s = document.createElement('span');
        s.className = 'fm-crumb-sep';
        s.textContent = '›';
        els.breadcrumbs.appendChild(s);
        acc = joinPath(acc, part);
        const target = acc;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `fm-crumb${idx === subParts.length - 1 ? ' active' : ''}`;
        btn.textContent = part;
        btn.addEventListener('click', () => loadDirectory(target));
        els.breadcrumbs.appendChild(btn);
      });
      els.breadcrumbs.scrollLeft = els.breadcrumbs.scrollWidth;
      return;
    }

    const parts = fullPath.split(sep).filter(Boolean);

    if (!isWin) {
      const rootBtn = document.createElement('button');
      rootBtn.type = 'button';
      rootBtn.className = `fm-crumb${parts.length === 0 ? ' active' : ''}`;
      rootBtn.textContent = '/';
      rootBtn.addEventListener('click', () => loadDirectory('/'));
      els.breadcrumbs.appendChild(rootBtn);
    }

    let acc = isWin ? '' : '';
    parts.forEach((part, idx) => {
      if (idx > 0 || !isWin) {
        const s = document.createElement('span');
        s.className = 'fm-crumb-sep';
        s.textContent = '›';
        els.breadcrumbs.appendChild(s);
      }
      acc = isWin ? (idx === 0 ? `${part}\\` : joinPath(acc, part)) : `${acc}/${part}`;
      const target = acc;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fm-crumb${idx === parts.length - 1 ? ' active' : ''}`;
      btn.textContent = part;
      btn.addEventListener('click', () => loadDirectory(target));
      els.breadcrumbs.appendChild(btn);
    });
    els.breadcrumbs.scrollLeft = els.breadcrumbs.scrollWidth;
  }

  function renderEntries() {
    const showHidden = els.chkHidden.checked;
    const filterQ = state.searchMode ? '' : els.filterInput.value.trim().toLowerCase();
    const sortVal = els.sortSelect.value;

    const source = state.searchMode ? state.searchResults : state.entries;
    let items = source.filter((e) => {
      if (!showHidden && e.name.startsWith('.')) return false;
      if (filterQ && !e.name.toLowerCase().includes(filterQ)) return false;
      return true;
    });

    items.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      if (sortVal === 'name-desc') return b.name.localeCompare(a.name);
      if (sortVal === 'size-desc') return (b.size || 0) - (a.size || 0);
      if (sortVal === 'mtime-desc') return String(b.mtime || '').localeCompare(String(a.mtime || ''));
      return a.name.localeCompare(b.name);
    });

    els.fileList.innerHTML = '';
    const dirs = items.filter((i) => i.isDir).length;
    const files = items.length - dirs;
    const totalBytes = items.filter((i) => !i.isDir).reduce((acc, i) => acc + (i.size || 0), 0);
    els.countLabel.textContent = `${dirs} thư mục • ${files} file`;
    els.dirSizeLabel.textContent = formatSize(totalBytes);

    if (!items.length) {
      els.fileList.innerHTML = `<div class="fm-empty">${filterQ ? 'Không tìm thấy file phù hợp.' : '(Thư mục trống)'}</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const entry of items) {
      const meta = getFileMeta(entry.name, entry.isDir);
      const row = document.createElement('div');
      row.className = `fm-row${entry.isDir ? ' fm-row-dir' : ''}${state.activeFile?.path === entry.path ? ' selected' : ''}`;
      row.innerHTML = `
        <span class="fm-row-ico">${meta.ico}</span>
        <div class="fm-row-main">
          <div class="fm-row-name">${escapeHtml(entry.name)}</div>
          <div class="fm-row-meta">
            <span>${entry.isDir ? 'Thư mục' : formatSize(entry.size)}</span>
            ${entry.mtime ? `<span>• ${timeAgo(entry.mtime)}</span>` : ''}
            ${entry.relPath && entry.relPath !== entry.name ? `<span class="fm-row-rel">• ${escapeHtml(entry.relPath)}</span>` : ''}
          </div>
        </div>
        <div class="fm-row-actions">
          <button type="button" class="fm-row-act-btn fm-desktop-act btn-act-rename" title="Đổi tên">✎</button>
          ${entry.isDir ? '<button type="button" class="fm-row-act-btn fm-desktop-act btn-act-zip" title="Nén &amp; tải thư mục (.zip)">📦</button>' : '<button type="button" class="fm-row-act-btn fm-desktop-act btn-act-dl" title="Tải về">⬇</button>'}
          <button type="button" class="fm-row-act-btn fm-desktop-act danger btn-act-del" title="Xóa">🗑</button>
          <button type="button" class="fm-row-act-btn fm-mobile-only btn-act-more" title="Thao tác">⋯</button>
        </div>
      `;

      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (entry.isDir) {
          loadDirectory(entry.path);
        } else {
          openFile(entry.path, entry.name);
        }
      });

      row.querySelector('.btn-act-rename')?.addEventListener('click', (e) => {
        e.stopPropagation();
        promptRename(entry);
      });
      row.querySelector('.btn-act-dl')?.addEventListener('click', (e) => {
        e.stopPropagation();
        downloadFile(entry.path, entry.name);
      });
      row.querySelector('.btn-act-zip')?.addEventListener('click', (e) => {
        e.stopPropagation();
        downloadFolderZip(entry.path, entry.name);
      });
      row.querySelector('.btn-act-del')?.addEventListener('click', (e) => {
        e.stopPropagation();
        promptDelete(entry);
      });
      row.querySelector('.btn-act-more')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const actions = [];
        if (entry.isDir) {
          actions.push({ icon: '📂', label: 'Mở thư mục', onClick: () => loadDirectory(entry.path) });
          actions.push({ icon: '📦', label: 'Nén & tải thư mục (.zip)', onClick: () => downloadFolderZip(entry.path, entry.name) });
          actions.push({ icon: '💬', label: 'Mở Chat AGY tại đây', onClick: () => openInChat(entry.path) });
        } else {
          actions.push({ icon: '👁', label: 'Xem / Chỉnh sửa', onClick: () => openFile(entry.path, entry.name) });
          actions.push({ icon: '⬇', label: 'Tải về máy', onClick: () => downloadFile(entry.path, entry.name) });
          actions.push({ icon: '💬', label: 'Hỏi AGY về file này', onClick: () => askAgyAboutFile(entry.path) });
        }
        actions.push({ icon: '📋', label: 'Copy đường dẫn', onClick: () => copyText(entry.path, 'Đã copy đường dẫn!') });
        actions.push({ icon: '✎', label: 'Đổi tên', onClick: () => promptRename(entry) });
        actions.push({ icon: '🗑', label: 'Xóa vĩnh viễn', danger: true, onClick: () => promptDelete(entry) });
        openSheet(entry.name, actions);
      });

      frag.appendChild(row);
    }
    els.fileList.appendChild(frag);
  }

  async function runDeepSearch() {
    const q = els.filterInput.value.trim();
    if (!q) {
      showToast('Nhập từ khóa tên file cần tìm sâu.', 'info');
      return;
    }
    els.fileList.innerHTML = '<div class="fm-empty">🔍 Đang tìm kiếm đệ quy trong các thư mục con...</div>';
    try {
      const data = await apiFetch(
        `/api/system/file-search?dir=${encodeURIComponent(state.currentDir)}&q=${encodeURIComponent(q)}`
      );
      state.searchMode = true;
      state.searchQuery = q;
      state.searchResults = data.results || [];
      els.searchSummary.textContent = `🔍 Kết quả "${q}": ${state.searchResults.length} mục${data.truncated ? ' (giới hạn 150)' : ''}`;
      els.searchBanner.classList.remove('hidden');
      renderEntries();
    } catch (err) {
      showToast('Lỗi tìm kiếm: ' + err.message, 'error');
      exitSearchMode(true);
    }
  }

  function exitSearchMode(rerender = true) {
    state.searchMode = false;
    state.searchQuery = '';
    state.searchResults = [];
    els.searchBanner.classList.add('hidden');
    if (rerender) renderEntries();
  }

  // ============================================================
  // File Studio (Code Viewer, Image Viewer, Markdown Preview & Editor)
  // ============================================================

  function checkUnsaved() {
    if (state.isEditing && state.isDirty) {
      return confirm('Bạn có thay đổi chưa lưu. Bạn có chắc muốn rời khỏi file này?');
    }
    return true;
  }

  function setEditMode(editing) {
    state.isEditing = editing;
    if (!editing) {
      state.isDirty = false;
      els.fileDirty.classList.add('hidden');
    }
    const isImg = Boolean(state.activeFile?.isImage);
    els.editor.classList.toggle('hidden', !editing || isImg);
    els.codeView.classList.toggle('hidden', editing || isImg || state.isMdPreview);
    els.mdView.classList.toggle('hidden', editing || isImg || !state.isMdPreview);
    els.btnEditFile.classList.toggle('hidden', editing || isImg);
    els.btnSaveFile.classList.toggle('hidden', !editing);
    els.btnCancelEdit.classList.toggle('hidden', !editing);
    if (editing) {
      els.editor.value = state.activeFile?.content || '';
      updateEditorStats();
      els.editor.focus();
    }
  }

  function updateEditorStats() {
    const val = state.isEditing ? els.editor.value : (state.activeFile?.content || '');
    const lines = val ? val.split('\n').length : 0;
    els.editorStats.textContent = `${lines.toLocaleString()} dòng • ${val.length.toLocaleString()} ký tự`;
  }

  function renderCodePreview() {
    if (!state.activeFile || state.activeFile.isImage) return;
    const meta = getFileMeta(state.activeFile.name, false);
    els.codeEl.className = meta.lang && meta.lang !== 'plaintext' && meta.lang !== 'binary' ? `language-${meta.lang}` : '';
    const displayText =
      state.activeFile.content +
      (state.activeFile.truncated ? '\n\n... [file > 256KB, chỉ hiển thị phần đầu — bấm Tải về để xem toàn bộ]' : '');
    els.codeEl.textContent = displayText;
    if (window.hljs && meta.lang !== 'binary' && displayText.length < 150000) {
      try {
        window.hljs.highlightElement(els.codeEl);
      } catch {
        // ignore
      }
    }
    if (meta.ext === 'md' && window.marked && window.DOMPurify) {
      els.mdView.innerHTML = window.DOMPurify.sanitize(window.marked.parse(state.activeFile.content || ''));
    }
    updateEditorStats();
  }

  async function openFile(filePath, fileName, { autoEdit = false } = {}) {
    if (!checkUnsaved()) return;
    if (state.activeFile?.objectUrl) {
      URL.revokeObjectURL(state.activeFile.objectUrl);
    }

    const name = fileName || filePath.split(/[/\\]/).pop() || 'file';
    const meta = getFileMeta(name, false);

    state.activeFile = { path: filePath, name, content: '', size: 0, truncated: false, isImage: meta.isImage, objectUrl: null };
    state.isMdPreview = false;
    els.studioEmpty.classList.add('hidden');
    els.studioActive.classList.remove('hidden');
    els.studio.classList.add('mobile-open');

    els.studioFilename.textContent = name;
    els.studioLang.textContent = meta.ext;
    els.studioPath.textContent = filePath;
    els.studioSub.textContent = 'Đang tải...';
    els.btnToggleMd.classList.toggle('hidden', meta.ext !== 'md');
    els.btnToggleWrap.classList.toggle('hidden', meta.isImage);
    els.btnCopyContent.classList.toggle('hidden', meta.isImage);
    els.imageView.classList.toggle('hidden', !meta.isImage);
    setEditMode(false);
    addRecentFile(filePath, name);
    renderEntries();

    if (meta.isImage) {
      els.codeView.classList.add('hidden');
      els.mdView.classList.add('hidden');
      els.imageMeta.textContent = 'Đang tải hình ảnh...';
      try {
        const headers = { Authorization: `Bearer ${state.token}` };
        if (state.currentAgentId) headers['X-Agent-Id'] = state.currentAgentId;
        const res = await fetch(`/api/system/file-download?path=${encodeURIComponent(filePath)}`, { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        state.activeFile.objectUrl = url;
        state.activeFile.size = blob.size;
        els.imageEl.src = url;
        els.studioSub.textContent = formatSize(blob.size);
        els.imageEl.onload = () => {
          els.imageMeta.textContent = `${els.imageEl.naturalWidth} × ${els.imageEl.naturalHeight} px • ${formatSize(blob.size)}`;
        };
      } catch (err) {
        els.imageMeta.textContent = 'Không thể tải ảnh: ' + err.message;
      }
      return;
    }

    els.codeEl.textContent = 'Đang đọc file...';
    try {
      const data = await apiFetch(`/api/system/file-preview?path=${encodeURIComponent(filePath)}`);
      state.activeFile.path = data.path || filePath;
      state.activeFile.content = data.content || '';
      state.activeFile.size = data.size || 0;
      state.activeFile.truncated = Boolean(data.truncated);
      els.studioSub.textContent = formatSize(data.size || 0) + (data.truncated ? ' (rút gọn)' : '');
      els.btnEditFile.disabled = Boolean(data.truncated);
      els.btnEditFile.title = data.truncated ? 'File > 256KB không hỗ trợ sửa trực tiếp' : 'Chỉnh sửa file';
      renderCodePreview();
      if (autoEdit && !data.truncated) {
        setEditMode(true);
      }
    } catch (err) {
      els.codeEl.textContent = 'Lỗi đọc file: ' + err.message;
      els.studioSub.textContent = 'Lỗi';
    }
  }

  async function saveActiveFile() {
    if (!state.activeFile?.path || !state.isEditing) return;
    const content = els.editor.value;
    els.btnSaveFile.disabled = true;
    els.btnSaveFile.textContent = 'Đang lưu...';
    try {
      const res = await apiFetch('/api/system/file-save', {
        method: 'POST',
        body: { path: state.activeFile.path, content },
      });
      state.activeFile.content = content;
      state.activeFile.size = res.size ?? content.length;
      els.studioSub.textContent = formatSize(state.activeFile.size);
      state.isDirty = false;
      els.fileDirty.classList.add('hidden');
      renderCodePreview();
      showToast(`Đã lưu ${state.activeFile.name}!`, 'success');
      // Refresh entry size/mtime in list quietly
      loadDirectory(state.currentDir);
    } catch (err) {
      showToast('Lỗi lưu file: ' + err.message, 'error');
    } finally {
      els.btnSaveFile.disabled = false;
      els.btnSaveFile.textContent = '💾 Lưu';
    }
  }

  // ============================================================
  // File CRUD Actions (Mkdir, New File, Rename, Delete, Upload, Download)
  // ============================================================

  async function promptNewFolder() {
    const name = prompt('Nhập tên thư mục mới:');
    if (!name || !name.trim()) return;
    try {
      await apiFetch('/api/system/file-mkdir', {
        method: 'POST',
        body: { dir: state.currentDir, name: name.trim() },
      });
      showToast(`Đã tạo thư mục "${name.trim()}"`, 'success');
      await loadDirectory(state.currentDir);
    } catch (err) {
      showToast('Lỗi tạo thư mục: ' + err.message, 'error');
    }
  }

  async function promptNewFile() {
    const name = prompt('Nhập tên file mới (VD: notes.md, script.sh):');
    if (!name || !name.trim()) return;
    try {
      const res = await apiFetch('/api/system/file-create', {
        method: 'POST',
        body: { dir: state.currentDir, name: name.trim(), content: '' },
      });
      showToast(`Đã tạo file "${name.trim()}"`, 'success');
      await loadDirectory(state.currentDir);
      if (res.path) {
        await openFile(res.path, res.name || name.trim(), { autoEdit: true });
      }
    } catch (err) {
      showToast('Lỗi tạo file: ' + err.message, 'error');
    }
  }

  async function promptRename(entry) {
    const nextName = prompt(`Đổi tên "${entry.name}" thành:`, entry.name);
    if (!nextName || !nextName.trim() || nextName.trim() === entry.name) return;
    const parent = entry.path.slice(0, entry.path.length - entry.name.length).replace(/[/\\]+$/, '') || '/';
    const newPath = joinPath(parent, nextName.trim());
    try {
      await apiFetch('/api/system/file-rename', {
        method: 'POST',
        body: { oldPath: entry.path, newPath },
      });
      showToast(`Đã đổi tên thành "${nextName.trim()}"`, 'success');
      if (state.activeFile?.path === entry.path) {
        state.activeFile.path = newPath;
        state.activeFile.name = nextName.trim();
        els.studioFilename.textContent = nextName.trim();
        els.studioPath.textContent = newPath;
      }
      await loadDirectory(state.currentDir);
    } catch (err) {
      showToast('Lỗi đổi tên: ' + err.message, 'error');
    }
  }

  async function promptDelete(entry) {
    const label = entry.isDir ? `thư mục "${entry.name}" và toàn bộ nội dung bên trong` : `file "${entry.name}"`;
    if (!confirm(`Xóa vĩnh viễn ${label}? Hành động này không thể hoàn tác!`)) return;
    try {
      await apiFetch('/api/system/file-delete', {
        method: 'POST',
        body: { path: entry.path },
      });
      showToast(`Đã xóa "${entry.name}"`, 'info');
      if (state.activeFile?.path === entry.path) {
        state.activeFile = null;
        els.studioActive.classList.add('hidden');
        els.studioEmpty.classList.remove('hidden');
        els.studio.classList.remove('mobile-open');
      }
      await loadDirectory(state.currentDir);
    } catch (err) {
      showToast('Lỗi xóa: ' + err.message, 'error');
    }
  }

  function readBlobAsBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const str = String(reader.result || '');
        const comma = str.indexOf(',');
        resolve(comma >= 0 ? str.slice(comma + 1) : str);
      };
      reader.onerror = () => reject(new Error('Không thể đọc dữ liệu file'));
      reader.readAsDataURL(blob);
    });
  }

  async function uploadSingleFileChunked(file) {
    const CHUNK_SIZE = 1024 * 1024; // 1 MB chunks
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    const uploadId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    for (let idx = 0; idx < totalChunks; idx++) {
      const slice = file.slice(idx * CHUNK_SIZE, Math.min(file.size, (idx + 1) * CHUNK_SIZE));
      const dataBase64 = await readBlobAsBase64(slice);
      const pct = Math.round(((idx + 1) / totalChunks) * 100);
      els.countLabel.textContent = `⬆ Đang tải "${file.name}": ${pct}% (${idx + 1}/${totalChunks})`;
      await apiFetch('/api/system/file-upload-chunk', {
        method: 'POST',
        body: {
          uploadId,
          dir: state.currentDir,
          filename: file.name,
          chunkIndex: idx,
          totalChunks,
          dataBase64,
          isChatAttachment: false,
        },
      });
    }
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let okCount = 0;
    for (const f of files) {
      if (f.size > 512 * 1024 * 1024) {
        showToast(`"${f.name}" lớn hơn giới hạn 512MB, bỏ qua.`, 'error');
        continue;
      }
      try {
        if (f.size <= 2 * 1024 * 1024) {
          const dataBase64 = await readFileAsBase64(f);
          await apiFetch('/api/system/file-upload', {
            method: 'POST',
            body: { dir: state.currentDir, filename: f.name, dataBase64 },
          });
        } else {
          await uploadSingleFileChunked(f);
        }
        okCount++;
      } catch (err) {
        showToast(`Lỗi upload "${f.name}": ${err.message}`, 'error');
      }
    }
    if (okCount > 0) {
      showToast(`Đã upload thành công ${okCount} file!`, 'success');
      await loadDirectory(state.currentDir);
    } else {
      renderEntries();
    }
  }

  async function downloadFolderZip(dirPath, dirName) {
    const target = dirPath || state.currentDir;
    const base = (dirName || target.split(/[/\\]/).filter(Boolean).pop() || 'folder') + '.zip';
    showToast(`📦 Đang nén thư mục "${base}"...`, 'info');
    try {
      const headers = { Authorization: `Bearer ${state.token}` };
      if (state.currentAgentId) headers['X-Agent-Id'] = state.currentAgentId;
      const res = await fetch(`/api/system/folder-zip?path=${encodeURIComponent(target)}`, { headers });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = base;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(`Đã tải "${base}" (${formatSize(blob.size)})!`, 'success');
    } catch (err) {
      showToast('Lỗi nén ZIP: ' + err.message, 'error');
    }
  }

  // ============================================================
  // Git Status, Unified Diff, Commit/Push & Discard Studio
  // ============================================================

  async function refreshGitBadgeQuiet() {
    if (!els.btnGitPanel || !state.currentDir || isCurrentAgentExtended()) return;
    try {
      const st = await apiFetch(`/api/system/git/status?cwd=${encodeURIComponent(state.currentDir)}`);
      state.gitStatus = st;
      if (!st.isRepo) {
        els.btnGitPanel.textContent = '🌿 Git';
      } else {
        const n = (st.files || []).length;
        els.btnGitPanel.textContent = n > 0 ? `🌿 Git (${n})` : `🌿 ${st.branch || 'Git'}`;
      }
    } catch {
      els.btnGitPanel.textContent = '🌿 Git';
    }
  }

  function renderColoredDiff(diffText) {
    if (!diffText || !diffText.trim()) {
      return '<span class="fm-muted-sm">(Không có khác biệt nội dung hoặc file nhị phân)</span>';
    }
    return diffText
      .split('\n')
      .map((line) => {
        const safe = escapeHtml(line);
        if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) {
          return `<span class="diff-hunk">${safe}</span>`;
        }
        if (line.startsWith('+')) return `<span class="diff-add">${safe}</span>`;
        if (line.startsWith('-')) return `<span class="diff-del">${safe}</span>`;
        return `${safe}\n`;
      })
      .join('');
  }

  async function loadGitDiffForFile(relPath) {
    state.gitSelectedFile = relPath || '';
    els.gitFiles.querySelectorAll('.fm-git-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.path === state.gitSelectedFile);
    });
    els.gitDiffTitle.textContent = relPath ? `Diff: ${relPath}` : 'Diff toàn bộ working tree';
    els.gitDiff.textContent = 'Đang tải diff...';
    try {
      const res = await apiFetch(
        `/api/system/git/diff?cwd=${encodeURIComponent(state.currentDir)}&path=${encodeURIComponent(relPath || '')}`
      );
      els.gitDiff.innerHTML = renderColoredDiff(res.diff || '');
    } catch (err) {
      els.gitDiff.textContent = 'Lỗi tải diff: ' + err.message;
    }
  }

  async function openGitModal() {
    els.gitModal.classList.remove('hidden');
    els.gitFiles.innerHTML = '<div class="fm-muted-sm" style="padding:10px;">Đang kiểm tra trạng thái Git...</div>';
    els.gitDiff.innerHTML = '';
    try {
      const st = await apiFetch(`/api/system/git/status?cwd=${encodeURIComponent(state.currentDir)}`);
      state.gitStatus = st;
      if (!st.isRepo) {
        els.gitBranch.textContent = 'Not a repo';
        els.gitFiles.innerHTML = '<div class="fm-muted-sm" style="padding:12px;">Thư mục hiện tại không nằm trong Git repository.</div>';
        els.gitDiffTitle.textContent = state.currentDir;
        return;
      }
      const syncInfo = [st.ahead ? `↑${st.ahead}` : '', st.behind ? `↓${st.behind}` : ''].filter(Boolean).join(' ');
      els.gitBranch.textContent = `${st.branch || 'HEAD'}${syncInfo ? ' ' + syncInfo : ''}`;
      const files = st.files || [];
      refreshGitBadgeQuiet();

      if (!files.length) {
        els.gitFiles.innerHTML = '<div class="fm-muted-sm" style="padding:12px;">✓ Working tree sạch (không có thay đổi).</div>';
        els.gitDiffTitle.textContent = st.root;
        els.gitDiff.innerHTML = '<span class="fm-muted-sm">Không có thay đổi chưa commit.</span>';
        return;
      }

      els.gitFiles.innerHTML = '';
      for (const f of files) {
        const item = document.createElement('div');
        item.className = 'fm-git-item';
        item.dataset.path = f.path;
        item.innerHTML = `
          <span class="fm-git-st">${escapeHtml(f.status)}</span>
          <span class="fm-git-path" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</span>
          <button type="button" class="fm-btn fm-btn-ghost fm-btn-xs btn-git-discard" title="Hoàn tác thay đổi file này">↩</button>
        `;
        item.addEventListener('click', (e) => {
          if (e.target.closest('.btn-git-discard')) return;
          loadGitDiffForFile(f.path);
        });
        item.querySelector('.btn-git-discard').addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!confirm(`Hoàn tác toàn bộ thay đổi chưa lưu của "${f.path}"? Hành động này không thể khôi phục!`)) return;
          try {
            await apiFetch('/api/system/git/discard', {
              method: 'POST',
              body: { cwd: state.currentDir, path: f.path },
            });
            showToast(`Đã hoàn tác "${f.path}"`, 'info');
            await openGitModal();
            await loadDirectory(state.currentDir);
          } catch (err) {
            showToast('Lỗi hoàn tác: ' + err.message, 'error');
          }
        });
        els.gitFiles.appendChild(item);
      }
      await loadGitDiffForFile(files[0].path);
    } catch (err) {
      els.gitFiles.innerHTML = `<div class="fm-muted-sm" style="padding:12px;color:var(--red-text);">${escapeHtml(err.message)}</div>`;
    }
  }

  async function runGitCommit(push = false) {
    const message = els.gitMsg.value.trim();
    if (!message) {
      showToast('Hãy nhập nội dung commit message.', 'error');
      els.gitMsg.focus();
      return;
    }
    els.btnGitCommit.disabled = true;
    els.btnGitPush.disabled = true;
    try {
      const res = await apiFetch('/api/system/git/commit', {
        method: 'POST',
        body: { cwd: state.currentDir, message, push },
      });
      els.gitMsg.value = '';
      showToast(push ? 'Đã Commit & Push thành công!' : 'Đã Commit thành công!', 'success');
      if (res.output) els.gitDiff.textContent = res.output;
      await openGitModal();
      await loadDirectory(state.currentDir);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.btnGitCommit.disabled = false;
      els.btnGitPush.disabled = false;
    }
  }

  async function downloadFile(filePath, fileName) {
    try {
      const headers = { Authorization: `Bearer ${state.token}` };
      if (state.currentAgentId) headers['X-Agent-Id'] = state.currentAgentId;
      const res = await fetch(`/api/system/file-download?path=${encodeURIComponent(filePath)}`, { headers });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName || filePath.split(/[/\\]/).pop() || 'file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      showToast('Lỗi tải file: ' + err.message, 'error');
    }
  }

  function copyText(text, successMsg = 'Đã copy!') {
    navigator.clipboard?.writeText(String(text || ''));
    showToast(successMsg, 'success');
  }

  function openInChat(dirPath, promptText = '') {
    const params = new URLSearchParams();
    const cur = getCurrentAgentObj();
    if (cur && cur.agentType === 'extended') {
      const parentId =
        cur.parentAgentId ||
        state.agents.find((a) => a.online && a.id === 'local')?.id ||
        state.agents.find((a) => a.online && a.agentType !== 'extended')?.id ||
        '';
      if (parentId) params.set('agent', parentId);
      params.set('extAgent', cur.id);
      if (dirPath) params.set('extCwd', dirPath);
    } else {
      if (state.currentAgentId) params.set('agent', state.currentAgentId);
      if (dirPath) params.set('cwd', dirPath);
    }
    if (promptText) params.set('prompt', promptText);
    window.location.href = `/?${params.toString()}`;
  }

  function askAgyAboutFile(filePath) {
    const dir = filePath.replace(/[/\\][^/\\]+$/, '') || state.currentDir;
    const isExt = isCurrentAgentExtended();
    const msg = isExt
      ? `Hãy dùng MCP tool extended_read_file để đọc và phân tích file sau trên thiết bị Extended giúp tôi:\n- \`${filePath}\``
      : `Hãy đọc và phân tích file sau giúp tôi:\n- \`${filePath}\``;
    openInChat(dir, msg);
  }

  // ============================================================
  // Quick Shell Drawer
  // ============================================================

  async function runShell(cmd) {
    const command = String(cmd || '').trim();
    if (!command) return;
    state.shellHistory.push(command);
    state.shellHistoryIdx = state.shellHistory.length;
    els.shellRun.disabled = true;

    const entry = document.createElement('div');
    entry.style.marginBottom = '10px';
    entry.innerHTML = `<div style="color:var(--primary);font-weight:600;">$ ${escapeHtml(command)}</div><div class="fm-muted-sm">Đang chạy...</div>`;
    els.shellOutput.appendChild(entry);
    els.shellOutput.scrollTop = els.shellOutput.scrollHeight;

    try {
      const res = await apiFetch('/api/system/exec', {
        method: 'POST',
        body: { command, cwd: state.currentDir },
      });
      const out = [res.stdout, res.stderr].filter(Boolean).join('\n') || '(không có output)';
      entry.innerHTML = `
        <div style="color:var(--primary);font-weight:600;">$ ${escapeHtml(command)}</div>
        <div style="${res.exitCode !== 0 ? 'color:var(--red-text);' : ''}">${escapeHtml(out)}</div>
        <div class="fm-muted-sm">[exit ${res.exitCode} • ${res.durationMs}ms]</div>
      `;
    } catch (err) {
      entry.innerHTML = `<div style="color:var(--primary);font-weight:600;">$ ${escapeHtml(command)}</div><div style="color:var(--red-text);">${escapeHtml(err.message)}</div>`;
    } finally {
      els.shellRun.disabled = false;
      els.shellOutput.scrollTop = els.shellOutput.scrollHeight;
    }
  }

  // ============================================================
  // Event Bindings
  // ============================================================

  els.btnTheme.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(cur === 'light' ? 'dark' : 'light');
  });

  els.btnMenu.addEventListener('click', () => {
    const open = els.sidebar.classList.toggle('open');
    els.backdrop.classList.toggle('hidden', !open);
  });
  els.backdrop.addEventListener('click', closeSidebar);
  els.sheetBackdrop.addEventListener('click', closeSheet);

  els.agentSelect.addEventListener('change', async () => {
    await switchToAgent(els.agentSelect.value, '');
  });

  els.btnNewFolder.addEventListener('click', promptNewFolder);
  els.btnNewFile.addEventListener('click', promptNewFile);
  els.btnEmptyNewFile.addEventListener('click', promptNewFile);
  els.btnUpload.addEventListener('click', () => els.uploadInput.click());
  els.btnEmptyUpload.addEventListener('click', () => els.uploadInput.click());
  els.uploadInput.addEventListener('change', () => {
    uploadFiles(els.uploadInput.files);
    els.uploadInput.value = '';
  });
  els.btnChatCwd.addEventListener('click', () => openInChat(state.currentDir));
  els.btnZipDir?.addEventListener('click', () => downloadFolderZip(state.currentDir));
  els.btnGitPanel?.addEventListener('click', openGitModal);
  els.btnGitClose?.addEventListener('click', () => els.gitModal.classList.add('hidden'));
  els.gitBackdrop?.addEventListener('click', () => els.gitModal.classList.add('hidden'));
  els.btnGitRefresh?.addEventListener('click', openGitModal);
  els.btnGitCommit?.addEventListener('click', () => runGitCommit(false));
  els.btnGitPush?.addEventListener('click', () => runGitCommit(true));

  els.btnMobileAdd.addEventListener('click', () => {
    const isExt = isCurrentAgentExtended();
    const items = [
      { icon: '📁', label: 'Tạo thư mục mới', onClick: promptNewFolder },
      { icon: '📄', label: 'Tạo file mới', onClick: promptNewFile },
      { icon: '⬆', label: 'Upload file lớn (tối đa 512MB)', onClick: () => els.uploadInput.click() },
    ];
    if (!isExt) {
      items.push({ icon: '📦', label: 'Nén & tải thư mục hiện tại (.zip)', onClick: () => downloadFolderZip(state.currentDir) });
      items.push({ icon: '🌿', label: 'Xem Git Status / Diff / Commit', onClick: openGitModal });
    }
    items.push({ icon: '💬', label: isExt ? 'Chat AGY với thiết bị B' : 'Mở Chat AGY tại thư mục này', onClick: () => openInChat(state.currentDir) });
    openSheet(`Thư mục: ${state.currentDir.split(/[/\\]/).filter(Boolean).pop() || '/'}`, items);
  });

  // Path & Breadcrumbs
  els.btnUp.addEventListener('click', () => {
    if (els.btnUp.disabled) return;
    loadDirectory(state.parentDir || state.workspaceRoot || '/');
  });
  els.btnRefresh.addEventListener('click', () => loadDirectory(state.currentDir));
  els.btnCopyPath.addEventListener('click', () => copyText(state.currentDir, 'Đã copy đường dẫn thư mục!'));
  els.btnEditPath.addEventListener('click', () => {
    els.breadcrumbs.classList.add('hidden');
    els.btnEditPath.classList.add('hidden');
    els.pathForm.classList.remove('hidden');
    els.pathInput.value = state.currentDir;
    els.pathInput.focus();
    els.pathInput.select();
  });
  els.btnCancelPath.addEventListener('click', () => {
    els.pathForm.classList.add('hidden');
    els.breadcrumbs.classList.remove('hidden');
    els.btnEditPath.classList.remove('hidden');
  });
  els.pathForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = els.pathInput.value.trim();
    els.btnCancelPath.click();
    if (p) loadDirectory(p);
  });

  // Filter, Sort & Deep Search
  els.filterInput.addEventListener('input', () => {
    if (!state.searchMode) renderEntries();
  });
  els.filterInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runDeepSearch();
    }
  });
  els.btnDeepSearch.addEventListener('click', runDeepSearch);
  els.btnClearSearch.addEventListener('click', () => {
    els.filterInput.value = '';
    exitSearchMode(true);
  });
  els.sortSelect.addEventListener('change', renderEntries);
  els.chkHidden.addEventListener('change', renderEntries);

  // Drag & Drop Upload
  let dragDepth = 0;
  els.dropzone.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    els.dropOverlay.classList.remove('hidden');
  });
  els.dropzone.addEventListener('dragover', (e) => e.preventDefault());
  els.dropzone.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
  });
  els.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');
    if (e.dataTransfer?.files?.length) uploadFiles(e.dataTransfer.files);
  });

  // Studio Viewer & Editor Events
  els.btnStudioBack.addEventListener('click', () => {
    if (!checkUnsaved()) return;
    setEditMode(false);
    els.studio.classList.remove('mobile-open');
  });
  els.btnEditFile.addEventListener('click', () => setEditMode(true));
  els.btnCancelEdit.addEventListener('click', () => {
    if (!checkUnsaved()) return;
    setEditMode(false);
  });
  els.btnSaveFile.addEventListener('click', saveActiveFile);
  els.btnToggleMd.addEventListener('click', () => {
    state.isMdPreview = !state.isMdPreview;
    els.btnToggleMd.textContent = state.isMdPreview ? '💻 Code' : '👁 MD';
    if (!state.isEditing) {
      els.codeView.classList.toggle('hidden', state.isMdPreview);
      els.mdView.classList.toggle('hidden', !state.isMdPreview);
    }
  });
  els.btnToggleWrap.addEventListener('click', () => {
    state.wordWrap = !state.wordWrap;
    els.codeView.classList.toggle('wrap', state.wordWrap);
    els.editor.style.whiteSpace = state.wordWrap ? 'pre-wrap' : 'pre';
  });
  els.btnCopyContent.addEventListener('click', () => {
    if (!state.activeFile) return;
    copyText(state.isEditing ? els.editor.value : state.activeFile.content, 'Đã copy nội dung file!');
  });
  els.btnDownloadFile.addEventListener('click', () => {
    if (state.activeFile) downloadFile(state.activeFile.path, state.activeFile.name);
  });
  els.btnAskAgy.addEventListener('click', () => {
    if (state.activeFile) askAgyAboutFile(state.activeFile.path);
  });

  els.editor.addEventListener('input', () => {
    state.isDirty = els.editor.value !== (state.activeFile?.content || '');
    els.fileDirty.classList.toggle('hidden', !state.isDirty);
    updateEditorStats();
  });
  els.editor.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveActiveFile();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = els.editor.selectionStart;
      const end = els.editor.selectionEnd;
      els.editor.value = els.editor.value.slice(0, start) + '  ' + els.editor.value.slice(end);
      els.editor.selectionStart = els.editor.selectionEnd = start + 2;
      els.editor.dispatchEvent(new Event('input'));
    }
  });

  // Shell Drawer Events
  els.btnToggleShell.addEventListener('click', () => {
    els.shellDrawer.classList.toggle('hidden');
    if (!els.shellDrawer.classList.contains('hidden')) els.shellInput.focus();
  });
  els.btnShellClose.addEventListener('click', () => els.shellDrawer.classList.add('hidden'));
  els.btnShellClear.addEventListener('click', () => (els.shellOutput.innerHTML = ''));
  els.shellForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const cmd = els.shellInput.value.trim();
    if (!cmd) return;
    els.shellInput.value = '';
    runShell(cmd);
  });
  els.shellInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && state.shellHistory.length > 0) {
      e.preventDefault();
      state.shellHistoryIdx = Math.max(0, state.shellHistoryIdx - 1);
      els.shellInput.value = state.shellHistory[state.shellHistoryIdx] || '';
    } else if (e.key === 'ArrowDown' && state.shellHistory.length > 0) {
      e.preventDefault();
      state.shellHistoryIdx = Math.min(state.shellHistory.length, state.shellHistoryIdx + 1);
      els.shellInput.value = state.shellHistory[state.shellHistoryIdx] || '';
    }
  });
  document.querySelectorAll('.fm-shell-presets .fm-chip').forEach((btn) => {
    btn.addEventListener('click', () => runShell(btn.dataset.cmd));
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.isEditing && state.isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ============================================================
  // Boot
  // ============================================================

  async function boot() {
    applyTheme(localStorage.getItem(STORAGE_THEME_KEY) || 'light');
    if (!state.token) {
      window.location.href = '/';
      return;
    }
    const qp = new URLSearchParams(window.location.search);
    const paramAgent = qp.get('agent') || '';
    const paramPath = qp.get('path') || '';

    try {
      const me = await apiFetch('/api/auth/me');
      if (!me.isAdmin) {
        document.querySelectorAll('a[href="/p2psync"]').forEach((el) => el.classList.add('hidden'));
      }
      await loadAgents(paramAgent);
      if (state.currentAgentId) {
        await loadSystemContext(paramPath);
      } else {
        showToast('Bạn chưa có PC Agent nào đang online. Hãy mở mục Agents & Keys để kết nối PC.', 'info');
      }
      clearInterval(agentsPoller);
      agentsPoller = setInterval(pollAgentsQuiet, 6000);
    } catch (err) {
      showToast('Không thể khởi tạo File Manager: ' + err.message, 'error');
    }
  }

  boot();
})();
