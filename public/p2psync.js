(() => {
  'use strict';

  const STORAGE_TOKEN_KEY = 'myai_jwt_token';
  const STORAGE_THEME_KEY = 'myai_theme';
  const CHUNK_SIZE = 1.5 * 1024 * 1024;
  const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp']);

  const $ = (id) => document.getElementById(id);

  const state = {
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || '',
    overview: null,
    activeTab: 'folders',
    selectedFolderId: '',
    currentSubpath: '',
    parentSubpath: '',
    currentEntries: [],
    previewFile: null, // { subpath, name, content, objectUrl }
    poller: null,
  };

  const els = {
    hljsTheme: $('hljs-theme'),
    btnTheme: $('btn-p2p-theme'),
    daemonBadge: $('p2p-daemon-badge'),
    btnDaemonToggle: $('btn-p2p-daemon-toggle'),
    btnSyncAll: $('btn-p2p-sync-all'),
    btnRefresh: $('btn-p2p-refresh'),
    btnOpenJoin: $('btn-open-join-modal'),
    btnOpenAdd: $('btn-open-add-modal'),
    btnColJoin: $('btn-col-join'),
    btnColAdd: $('btn-col-add'),
    btnEmptyJoin: $('btn-empty-join'),
    btnEmptyAdd: $('btn-empty-add'),

    topoDeviceName: $('topo-device-name'),
    topoDaemonDot: $('topo-daemon-dot'),
    topoPeerId: $('topo-peer-id'),
    topoLink1: $('topo-link-1'),
    topoLink2: $('topo-link-2'),
    topoRelayNode: $('topo-relay-node'),
    topoWanServer: $('topo-wan-server'),
    topoPeerCount: $('topo-peer-count'),
    topoPeerSub: $('topo-peer-sub'),
    statFolders: $('stat-folders'),
    statFiles: $('stat-files'),
    statBytes: $('stat-bytes'),
    statPeersConf: $('stat-peers-conf'),

    paneFolders: $('pane-folders'),
    panePeers: $('pane-peers'),
    paneConfig: $('pane-config'),
    foldersList: $('p2p-folders-list'),
    dropzone: $('p2p-dropzone'),
    dropOverlay: $('p2p-drop-overlay'),
    explorerEmpty: $('p2p-explorer-empty'),
    explorerActive: $('p2p-explorer-active'),
    expFolderName: $('exp-folder-name'),
    btnCopyFolderId: $('btn-copy-folder-id'),
    expFolderIdShort: $('exp-folder-id-short'),
    expLocalPath: $('exp-local-path'),
    uploadInput: $('p2p-upload-input'),
    btnExpUpload: $('btn-exp-upload'),
    btnExpMkdir: $('btn-exp-mkdir'),
    btnExpZip: $('btn-exp-zip'),
    btnExpScan: $('btn-exp-scan'),
    btnExpSync: $('btn-exp-sync'),
    uploadProgress: $('p2p-upload-progress'),
    uploadLabel: $('p2p-upload-label'),
    uploadPct: $('p2p-upload-pct'),
    uploadFill: $('p2p-upload-fill'),
    btnExpUp: $('btn-exp-up'),
    expBreadcrumbs: $('exp-breadcrumbs'),
    expFilter: $('exp-filter'),
    btnExpRefresh: $('btn-exp-refresh'),
    expFileList: $('exp-file-list'),
    expPreview: $('exp-preview'),
    expPreviewName: $('exp-preview-name'),
    btnPreviewCopy: $('btn-preview-copy'),
    btnPreviewDownload: $('btn-preview-download'),
    btnPreviewClose: $('btn-preview-close'),
    expPreviewImgWrap: $('exp-preview-img-wrap'),
    expPreviewImg: $('exp-preview-img'),
    expPreviewCodeWrap: $('exp-preview-code-wrap'),
    expPreviewCode: $('exp-preview-code'),

    peersList: $('p2p-peers-list'),
    conflictsList: $('p2p-conflicts-list'),
    eventsList: $('p2p-events-list'),

    configForm: $('p2p-config-form'),
    cfgWanServer: $('cfg-wan-server'),
    btnTestWan: $('btn-test-wan'),
    cfgDeviceName: $('cfg-device-name'),
    cfgInterval: $('cfg-interval'),
    cfgAutoTrust: $('cfg-auto-trust'),
    cfgAutoStart: $('cfg-auto-start'),
    btnResetWan: $('btn-reset-wan'),
    cfgTestOutput: $('cfg-test-output'),
    btnDaemonRestart: $('btn-daemon-restart'),
    btnLogsRefresh: $('btn-logs-refresh'),
    daemonLogs: $('p2p-daemon-logs'),

    dlgAdd: $('dlg-add-folder'),
    formAdd: $('form-add-folder'),
    addName: $('add-name'),
    addPath: $('add-path'),
    dlgJoin: $('dlg-join-folder'),
    formJoin: $('form-join-folder'),
    joinFolderId: $('join-folder-id'),
    joinName: $('join-name'),
    joinPath: $('join-path'),
    toasts: $('pg-toasts'),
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
    div.className = `pg-toast pg-toast-${type}`;
    div.textContent = msg;
    els.toasts.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s';
      setTimeout(() => div.remove(), 260);
    }, 3200);
  }

  function formatBytes(n) {
    const v = Number(n || 0);
    if (v < 1024) return `${v} B`;
    if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
    if (v < 1024 * 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(2)} MB`;
    return `${(v / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function timeAgo(iso) {
    if (!iso) return '—';
    const diff = Math.max(0, Date.now() - new Date(iso).getTime());
    const sec = Math.floor(diff / 1000);
    if (sec < 60) return 'vừa xong';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}p trước`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}g trước`;
    return `${Math.floor(hr / 24)}n trước`;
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
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#121722' : '#ffffff');
  }

  async function apiFetch(url, options = {}) {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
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

  function copyText(text, msg = 'Đã copy!') {
    navigator.clipboard?.writeText(String(text || ''));
    showToast(msg, 'success');
  }

  function fileIcon(name, isDir) {
    if (isDir) return '📁';
    const ext = String(name || '').toLowerCase().split('.').pop();
    if (IMAGE_EXTS.has(ext)) return '🖼';
    if (['zip', 'tar', 'gz', '7z', 'rar'].includes(ext)) return '📦';
    if (['mp4', 'mkv', 'mov', 'webm'].includes(ext)) return '🎬';
    if (['mp3', 'wav', 'flac', 'm4a'].includes(ext)) return '🎵';
    if (['pdf'].includes(ext)) return '📕';
    if (['js', 'ts', 'py', 'rs', 'go', 'php', 'html', 'css', 'json', 'sh'].includes(ext)) return '💻';
    if (['md', 'txt', 'log'].includes(ext)) return '📝';
    return '📄';
  }

  // ============================================================
  // Overview & Visualizer Rendering
  // ============================================================

  async function loadOverview({ silent = false } = {}) {
    try {
      const data = await apiFetch('/api/p2psync/overview');
      state.overview = data;
      renderOverview();

      // Auto-select first folder if none selected or selected folder was deleted
      const exists = (data.folders || []).some((f) => f.folderId === state.selectedFolderId);
      if (!exists) {
        if (data.folders?.length > 0) {
          await selectFolder(data.folders[0].folderId, '');
        } else {
          state.selectedFolderId = '';
          els.explorerActive.classList.add('hidden');
          els.explorerEmpty.classList.remove('hidden');
        }
      }
    } catch (err) {
      if (!silent) showToast('Lỗi tải P2PSync: ' + err.message, 'error');
    }
  }

  function renderOverview() {
    const ov = state.overview;
    if (!ov) return;

    const running = Boolean(ov.daemon?.running);
    els.daemonBadge.className = `pill ${running ? 'pill-green' : 'pill-muted'}`;
    els.daemonBadge.textContent = running ? `● Daemon Live (PID ${ov.daemon.pid})` : '○ Daemon dừng';
    els.btnDaemonToggle.textContent = running ? '■ Dừng Daemon' : '▶ Bật Daemon';

    // Topology diagram
    els.topoDeviceName.textContent = ov.identity?.deviceName || 'myai-portal';
    els.topoDaemonDot.className = `topo-dot ${running ? 'topo-dot-on' : 'topo-dot-off'}`;
    const pid = ov.identity?.peerId || '';
    els.topoPeerId.textContent = pid ? `Peer: ${pid.slice(0, 12)}…${pid.slice(-6)}` : 'Peer ID: chưa khởi tạo';
    els.topoPeerId.dataset.full = pid;
    els.topoWanServer.textContent = ov.wanServer || 'sync.hotrogiaiphapso.info:4001';
    els.topoLink1.classList.toggle('active', running);
    els.topoLink2.classList.toggle('active', running && (ov.summary?.peerCount || 0) > 0);
    els.topoPeerCount.textContent = String(ov.summary?.peerCount || 0);
    els.topoPeerSub.textContent =
      ov.peers?.length > 0
        ? ov.peers.slice(0, 3).map((p) => p.deviceName).join(', ')
        : 'Kết nối qua Folder ID trên PC / Android';

    // Stats
    els.statFolders.textContent = String(ov.summary?.folderCount || 0);
    els.statFiles.textContent = String(ov.summary?.totalFiles || 0);
    els.statBytes.textContent = formatBytes(ov.summary?.totalBytes || 0);
    els.statPeersConf.textContent = `${ov.summary?.trustedPeers || 0} / ${ov.summary?.openConflicts || 0}`;

    // Config inputs (only overwrite if user isn't actively typing in them)
    if (document.activeElement !== els.cfgWanServer) els.cfgWanServer.value = ov.wanServer || '';
    if (document.activeElement !== els.cfgDeviceName) els.cfgDeviceName.value = ov.settings?.deviceName || ov.identity?.deviceName || '';
    if (document.activeElement !== els.cfgInterval) els.cfgInterval.value = String(ov.settings?.intervalSec || 15);
    els.cfgAutoTrust.checked = Boolean(ov.settings?.autoTrust);
    els.cfgAutoStart.checked = Boolean(ov.settings?.autoStartDaemon);

    renderFoldersList(ov.folders || []);
    renderPeersAndConflicts(ov);
    renderDaemonLogs(ov.daemon?.logs || []);
  }

  function renderFoldersList(folders) {
    els.foldersList.innerHTML = '';
    if (!folders.length) {
      els.foldersList.innerHTML = '<div class="muted" style="font-size:12.5px;padding:12px 4px;">Chưa có thư mục đồng bộ nào. Bấm <b>🔗 Join ID</b> hoặc <b>＋ Tạo</b> để bắt đầu.</div>';
      return;
    }

    for (const f of folders) {
      const card = document.createElement('div');
      card.className = `p2p-folder-card${f.folderId === state.selectedFolderId ? ' active' : ''}`;
      card.innerHTML = `
        <div class="p2p-fc-top">
          <span class="p2p-fc-name">📂 ${escapeHtml(f.name)}</span>
          <div style="display:flex;gap:4px;align-items:center;">
            ${f.openConflicts ? `<span class="pill pill-amber">⚠ ${f.openConflicts}</span>` : ''}
            <button type="button" class="btn btn-danger btn-xs btn-del-folder" title="Gỡ / Xóa thư mục này">🗑</button>
          </div>
        </div>
        <div class="p2p-fc-meta">
          <span>${f.fileCount} file</span>
          <span>• ${formatBytes(f.totalBytes)}</span>
          <span>• ${f.peers?.length || 0} peer</span>
        </div>
        <div class="p2p-fc-id-row">
          <button type="button" class="p2p-id-chip btn-copy-id" title="Copy Folder ID đầy đủ">${escapeHtml(f.folderId.slice(0, 13))}… 📋</button>
          <span class="muted" style="font-size:10.5px;">${f.lastScannedAt ? timeAgo(f.lastScannedAt) : 'chưa quét'}</span>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        selectFolder(f.folderId, '');
      });
      card.querySelector('.btn-copy-id').addEventListener('click', (e) => {
        e.stopPropagation();
        copyText(f.folderId, `Đã copy Folder ID của "${f.name}"!`);
      });
      card.querySelector('.btn-del-folder').addEventListener('click', async (e) => {
        e.stopPropagation();
        const sure = confirm(`Gỡ thư mục "${f.name}" khỏi P2PSync?`);
        if (!sure) return;
        const delDisk = confirm(`Bạn có muốn XÓA LUÔN toàn bộ file cục bộ tại:\n${f.localPath}\n\n• OK = Xóa cả file trên ổ đĩa\n• Cancel = Chỉ gỡ khỏi P2PSync, giữ nguyên file`);
        try {
          await apiFetch(`/api/p2psync/folders/${encodeURIComponent(f.folderId)}?deleteFiles=${delDisk ? '1' : '0'}`, {
            method: 'DELETE',
          });
          showToast(delDisk ? `Đã xóa thư mục "${f.name}" và dữ liệu cục bộ` : `Đã gỡ "${f.name}" khỏi P2PSync`, 'info');
          if (state.selectedFolderId === f.folderId) {
            state.selectedFolderId = '';
          }
          await loadOverview();
        } catch (err) {
          showToast('Lỗi xóa thư mục: ' + err.message, 'error');
        }
      });

      els.foldersList.appendChild(card);
    }
  }

  function renderPeersAndConflicts(ov) {
    // Peers
    els.peersList.innerHTML = '';
    const peers = ov.peers || [];
    if (!peers.length) {
      els.peersList.innerHTML = '<div class="muted" style="font-size:13px;">Chưa phát hiện thiết bị Peer nào. Hãy chia sẻ <b>Folder ID</b> cho máy khác và bật Daemon để tự động khám phá qua <code>sync.hotrogiaiphapso.info:4001</code>.</div>';
    } else {
      for (const p of peers) {
        const row = document.createElement('div');
        row.className = 'item-card';
        row.innerHTML = `
          <div class="item-info">
            <div class="item-title">
              <span>💻 ${escapeHtml(p.deviceName)}</span>
              <span class="pill ${p.trusted ? 'pill-green' : 'pill-amber'}">${p.trusted ? 'Đã tin cậy' : 'Chưa tin cậy'}</span>
            </div>
            <div class="item-sub">Device: ${escapeHtml(p.deviceId)}</div>
            ${p.peerId ? `<div class="item-sub">Peer ID: ${escapeHtml(p.peerId)}</div>` : ''}
            <div class="item-sub">Hoạt động gần nhất: ${timeAgo(p.lastSeenAt)}</div>
          </div>
          <div class="item-actions">
            <button type="button" class="btn ${p.trusted ? 'btn-ghost' : 'btn-primary'} btn-xs btn-trust-peer">
              ${p.trusted ? 'Gỡ tin cậy' : '✓ Tin cậy'}
            </button>
          </div>
        `;
        row.querySelector('.btn-trust-peer').addEventListener('click', async () => {
          try {
            await apiFetch(`/api/p2psync/peers/${encodeURIComponent(p.deviceId)}/trust`, {
              method: 'POST',
              body: { trusted: !p.trusted },
            });
            showToast(`Đã cập nhật trạng thái tin cậy cho ${p.deviceName}`, 'success');
            await loadOverview();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        els.peersList.appendChild(row);
      }
    }

    // Conflicts
    els.conflictsList.innerHTML = '';
    const conflicts = ov.conflicts || [];
    if (!conflicts.length) {
      els.conflictsList.innerHTML = '<div class="muted" style="font-size:13px;">✓ Không có xung đột chỉnh sửa nào.</div>';
    } else {
      for (const c of conflicts) {
        const row = document.createElement('div');
        row.className = 'item-card';
        row.innerHTML = `
          <div class="item-info">
            <div class="item-title">
              <span>⚠️ ${escapeHtml(c.relativePath)}</span>
              <span class="pill ${c.resolved ? 'pill-green' : 'pill-amber'}">${c.resolved ? 'Đã xử lý' : 'Đang mở'}</span>
            </div>
            <div class="item-sub">Thư mục: ${escapeHtml(c.folderName)} • ${timeAgo(c.createdAt)}</div>
          </div>
          ${!c.resolved ? '<button type="button" class="btn btn-primary btn-xs btn-resolve-conf">✓ Đã xử lý</button>' : ''}
        `;
        row.querySelector('.btn-resolve-conf')?.addEventListener('click', async () => {
          try {
            await apiFetch(`/api/p2psync/conflicts/${encodeURIComponent(c.conflictId)}/resolve`, { method: 'POST' });
            showToast('Đã đánh dấu xử lý xung đột!', 'success');
            await loadOverview();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        els.conflictsList.appendChild(row);
      }
    }

    // Sync Events
    els.eventsList.innerHTML = '';
    const events = ov.recentEvents || [];
    if (!events.length) {
      els.eventsList.innerHTML = '<div class="muted" style="font-size:13px;">Chưa có sự kiện đồng bộ nào được ghi nhận.</div>';
    } else {
      for (const ev of events.slice(0, 15)) {
        const row = document.createElement('div');
        row.className = 'log-row';
        row.innerHTML = `
          <span class="log-lvl log-lvl-info">#${ev.seq}</span>
          <div style="flex:1;min-width:0;">
            <div><strong>${escapeHtml(ev.folderName)}</strong> <span class="muted">• ${timeAgo(ev.createdAt)}</span></div>
            <div class="muted" style="font-size:11px;font-family:var(--font-mono);">Origin: ${escapeHtml(ev.originDeviceId?.slice(0, 12) || '')}…</div>
          </div>
        `;
        els.eventsList.appendChild(row);
      }
    }
  }

  function renderDaemonLogs(logs) {
    els.daemonLogs.innerHTML = '';
    if (!logs.length) {
      els.daemonLogs.innerHTML = '<div class="muted">Chưa có nhật ký daemon. Hãy bấm ▶ Bật Daemon ở góc trên.</div>';
      return;
    }
    for (const l of logs.slice(-100)) {
      const div = document.createElement('div');
      div.className = `p2p-log-line ${l.level === 'warn' ? 'p2p-log-warn' : l.level === 'error' ? 'p2p-log-error' : ''}`;
      const t = l.ts ? new Date(l.ts).toLocaleTimeString('vi-VN') : '';
      div.innerHTML = `<span class="p2p-log-ts">[${escapeHtml(t)}]</span>${escapeHtml(l.line)}`;
      els.daemonLogs.appendChild(div);
    }
    els.daemonLogs.scrollTop = els.daemonLogs.scrollHeight;
  }

  // ============================================================
  // Folder Explorer (Browse, Upload, Download, Preview, CRUD)
  // ============================================================

  async function selectFolder(folderId, subpath = '') {
    state.selectedFolderId = folderId;
    state.currentSubpath = subpath;
    closePreview();
    renderFoldersList(state.overview?.folders || []);
    els.explorerEmpty.classList.add('hidden');
    els.explorerActive.classList.remove('hidden');
    els.expFileList.innerHTML = '<div class="muted" style="padding:24px;text-align:center;">Đang đọc thư mục...</div>';

    try {
      const data = await apiFetch(
        `/api/p2psync/folders/${encodeURIComponent(folderId)}/files?subpath=${encodeURIComponent(subpath)}`
      );
      state.currentSubpath = data.subpath || '';
      state.parentSubpath = data.parentSubpath || '';
      state.currentEntries = data.entries || [];

      els.expFolderName.textContent = data.folder.name;
      els.expFolderIdShort.textContent = `${data.folder.folderId.slice(0, 18)}…`;
      els.btnCopyFolderId.dataset.id = data.folder.folderId;
      els.expLocalPath.textContent = data.folder.localPath;

      renderBreadcrumbs(data.folder.name, state.currentSubpath);
      renderFileEntries();
    } catch (err) {
      els.expFileList.innerHTML = `<div class="alert-err" style="margin:10px;">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderBreadcrumbs(rootName, subpath) {
    els.expBreadcrumbs.innerHTML = '';
    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = `p2p-crumb${!subpath ? ' active' : ''}`;
    rootBtn.textContent = `📂 ${rootName}`;
    rootBtn.addEventListener('click', () => selectFolder(state.selectedFolderId, ''));
    els.expBreadcrumbs.appendChild(rootBtn);

    const parts = subpath ? subpath.split('/').filter(Boolean) : [];
    let acc = '';
    parts.forEach((part, idx) => {
      const sep = document.createElement('span');
      sep.className = 'muted';
      sep.textContent = '›';
      els.expBreadcrumbs.appendChild(sep);
      acc = acc ? `${acc}/${part}` : part;
      const target = acc;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `p2p-crumb${idx === parts.length - 1 ? ' active' : ''}`;
      btn.textContent = part;
      btn.addEventListener('click', () => selectFolder(state.selectedFolderId, target));
      els.expBreadcrumbs.appendChild(btn);
    });
  }

  function renderFileEntries() {
    const q = els.expFilter.value.trim().toLowerCase();
    const list = q
      ? state.currentEntries.filter((e) => e.name.toLowerCase().includes(q))
      : state.currentEntries;

    els.expFileList.innerHTML = '';
    if (!list.length) {
      els.expFileList.innerHTML = `<div class="muted" style="padding:28px;text-align:center;">${q ? 'Không tìm thấy file khớp từ khóa.' : 'Thư mục trống — kéo thả file vào đây hoặc bấm ⬆ Upload!'}</div>`;
      return;
    }

    for (const entry of list) {
      const row = document.createElement('div');
      row.className = `p2p-file-row${entry.isDir ? ' is-dir' : ''}`;
      const badge = entry.hasConflict || entry.isConflictCopy
        ? '<span class="pill pill-amber">⚠ Conflict</span>'
        : entry.indexed
          ? '<span class="pill pill-green">✓ Indexed</span>'
          : '<span class="pill pill-muted">Mới</span>';

      row.innerHTML = `
        <span class="p2p-file-ico">${fileIcon(entry.name, entry.isDir)}</span>
        <div class="p2p-file-main">
          <div class="p2p-file-name">${escapeHtml(entry.name)}</div>
          <div class="p2p-file-meta">
            <span>${entry.isDir ? 'Thư mục' : formatBytes(entry.size)}</span>
            <span>• ${timeAgo(entry.mtime)}</span>
            ${!entry.isDir ? badge : ''}
          </div>
        </div>
        <div class="p2p-file-acts">
          ${!entry.isDir ? '<button type="button" class="btn btn-secondary btn-xs btn-dl" title="Tải về">⬇</button>' : '<button type="button" class="btn btn-ghost btn-xs btn-zip-sub" title="Tải ZIP thư mục con">📦</button>'}
          <button type="button" class="btn btn-ghost btn-xs btn-ren" title="Đổi tên">✎</button>
          <button type="button" class="btn btn-danger btn-xs btn-del" title="Xóa">🗑</button>
        </div>
      `;

      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (entry.isDir) {
          selectFolder(state.selectedFolderId, entry.relPath);
        } else {
          openPreview(entry);
        }
      });

      row.querySelector('.btn-dl')?.addEventListener('click', (e) => {
        e.stopPropagation();
        downloadEntry(entry.relPath, entry.name);
      });
      row.querySelector('.btn-zip-sub')?.addEventListener('click', (e) => {
        e.stopPropagation();
        downloadZip(entry.relPath, `${entry.name}.zip`);
      });
      row.querySelector('.btn-ren')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const nextName = prompt(`Đổi tên "${entry.name}" thành:`, entry.name);
        if (!nextName || !nextName.trim() || nextName.trim() === entry.name) return;
        try {
          await apiFetch(`/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/rename`, {
            method: 'POST',
            body: { subpath: entry.relPath, newName: nextName.trim() },
          });
          showToast(`Đã đổi tên thành "${nextName.trim()}"`, 'success');
          await selectFolder(state.selectedFolderId, state.currentSubpath);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      row.querySelector('.btn-del')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm(`Xóa "${entry.name}"? Thay đổi sẽ đồng bộ sang các máy P2PSync khác.`)) return;
        try {
          await apiFetch(`/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/delete`, {
            method: 'POST',
            body: { subpath: entry.relPath },
          });
          showToast(`Đã xóa "${entry.name}"`, 'info');
          await selectFolder(state.selectedFolderId, state.currentSubpath);
          loadOverview({ silent: true });
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      els.expFileList.appendChild(row);
    }
  }

  function closePreview() {
    if (state.previewFile?.objectUrl) URL.revokeObjectURL(state.previewFile.objectUrl);
    state.previewFile = null;
    els.expPreview.classList.add('hidden');
  }

  async function openPreview(entry) {
    closePreview();
    const ext = String(entry.name || '').toLowerCase().split('.').pop();
    const isImg = IMAGE_EXTS.has(ext);
    state.previewFile = { subpath: entry.relPath, name: entry.name, content: '', objectUrl: null };
    els.expPreviewName.textContent = entry.name;
    els.expPreview.classList.remove('hidden');
    els.expPreviewImgWrap.classList.toggle('hidden', !isImg);
    els.expPreviewCodeWrap.classList.toggle('hidden', isImg);
    els.btnPreviewCopy.classList.toggle('hidden', isImg);

    if (isImg) {
      try {
        const res = await fetch(
          `/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/download?subpath=${encodeURIComponent(entry.relPath)}`,
          { headers: { Authorization: `Bearer ${state.token}` } }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        state.previewFile.objectUrl = url;
        els.expPreviewImg.src = url;
      } catch (err) {
        showToast('Không xem được ảnh: ' + err.message, 'error');
      }
      return;
    }

    els.expPreviewCode.textContent = 'Đang đọc file...';
    try {
      const data = await apiFetch(
        `/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/preview?subpath=${encodeURIComponent(entry.relPath)}`
      );
      state.previewFile.content = data.content || '';
      els.expPreviewCode.className = '';
      els.expPreviewCode.textContent = data.content + (data.truncated ? '\n\n... [rút gọn 256KB đầu]' : '');
      if (window.hljs && state.previewFile.content.length < 120000) {
        try {
          window.hljs.highlightElement(els.expPreviewCode);
        } catch {
          // ignore
        }
      }
    } catch (err) {
      els.expPreviewCode.textContent = 'Lỗi đọc file: ' + err.message;
    }
  }

  async function downloadEntry(subpath, filename) {
    try {
      const res = await fetch(
        `/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/download?subpath=${encodeURIComponent(subpath)}`,
        { headers: { Authorization: `Bearer ${state.token}` } }
      );
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      showToast('Lỗi tải file: ' + err.message, 'error');
    }
  }

  async function downloadZip(subpath, zipName) {
    showToast('Đang nén thư mục thành ZIP...', 'info');
    try {
      const res = await fetch(
        `/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/zip?subpath=${encodeURIComponent(subpath)}`,
        { headers: { Authorization: `Bearer ${state.token}` } }
      );
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = zipName || 'p2psync-folder.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      showToast('Lỗi tải ZIP: ' + err.message, 'error');
    }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || '').replace(/^data:[^;]+;base64,/, ''));
      r.onerror = () => reject(new Error('Không đọc được chunk'));
      r.readAsDataURL(blob);
    });
  }

  async function uploadFiles(fileList) {
    if (!state.selectedFolderId) return;
    const files = Array.from(fileList || []);
    if (!files.length) return;

    els.uploadProgress.classList.remove('hidden');
    let okCount = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
        const uploadId = `p2p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

        for (let idx = 0; idx < totalChunks; idx++) {
          const pct = Math.round(((idx + 0.5) / totalChunks) * 100);
          els.uploadLabel.textContent = `⬆ (${i + 1}/${files.length}) ${file.name}`;
          els.uploadPct.textContent = `${pct}%`;
          els.uploadFill.style.width = `${pct}%`;

          const slice = file.slice(idx * CHUNK_SIZE, Math.min(file.size, (idx + 1) * CHUNK_SIZE));
          const dataBase64 = await blobToBase64(slice);
          await apiFetch(`/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/upload-chunk`, {
            method: 'POST',
            body: {
              uploadId,
              subpath: state.currentSubpath,
              filename: file.name,
              chunkIndex: idx,
              totalChunks,
              dataBase64,
            },
          });
        }
        okCount++;
      }
      els.uploadPct.textContent = '100%';
      els.uploadFill.style.width = '100%';
      showToast(`Đã upload ${okCount} file và tự động quét đồng bộ P2P!`, 'success');
      await selectFolder(state.selectedFolderId, state.currentSubpath);
      setTimeout(() => loadOverview({ silent: true }), 1200);
    } catch (err) {
      showToast('Lỗi upload: ' + err.message, 'error');
    } finally {
      setTimeout(() => els.uploadProgress.classList.add('hidden'), 600);
    }
  }

  // ============================================================
  // Event Bindings
  // ============================================================

  els.btnTheme.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(cur === 'light' ? 'dark' : 'light');
  });

  document.querySelectorAll('.sub-tab[data-p2ptab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.p2ptab;
      document.querySelectorAll('.sub-tab[data-p2ptab]').forEach((b) => b.classList.toggle('active', b === btn));
      els.paneFolders.classList.toggle('hidden', state.activeTab !== 'folders');
      els.panePeers.classList.toggle('hidden', state.activeTab !== 'peers');
      els.paneConfig.classList.toggle('hidden', state.activeTab !== 'config');
    });
  });

  els.topoPeerId.addEventListener('click', () => {
    const full = els.topoPeerId.dataset.full;
    if (full) copyText(full, 'Đã copy libp2p Peer ID!');
  });
  els.topoRelayNode.addEventListener('click', async () => {
    showToast('Đang kiểm tra kết nối WAN Relay Server...', 'info');
    try {
      const r = await apiFetch('/api/p2psync/config/test', { method: 'POST', body: {} });
      showToast('WAN Server OK!', 'success');
      els.cfgTestOutput.textContent = r.output;
      els.cfgTestOutput.classList.remove('hidden');
    } catch (err) {
      showToast('WAN Server lỗi: ' + err.message, 'error');
    }
  });

  els.btnRefresh.addEventListener('click', () => loadOverview());
  els.btnLogsRefresh.addEventListener('click', () => loadOverview());

  els.btnDaemonToggle.addEventListener('click', async () => {
    const running = Boolean(state.overview?.daemon?.running);
    els.btnDaemonToggle.disabled = true;
    try {
      await apiFetch('/api/p2psync/daemon', { method: 'POST', body: { action: running ? 'stop' : 'start' } });
      showToast(running ? 'Đã dừng P2PSync Daemon' : 'Đã khởi chạy P2PSync Daemon!', 'success');
      await loadOverview();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.btnDaemonToggle.disabled = false;
    }
  });

  els.btnDaemonRestart.addEventListener('click', async () => {
    try {
      await apiFetch('/api/p2psync/daemon', { method: 'POST', body: { action: 'restart' } });
      showToast('Đã khởi động lại P2PSync Daemon', 'success');
      await loadOverview();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.btnSyncAll.addEventListener('click', async () => {
    els.btnSyncAll.disabled = true;
    els.btnSyncAll.textContent = '⏳ Đang sync...';
    try {
      await apiFetch('/api/p2psync/sync', { method: 'POST', body: {} });
      showToast('Đã đồng bộ P2P hoàn tất!', 'success');
      await loadOverview();
      if (state.selectedFolderId) await selectFolder(state.selectedFolderId, state.currentSubpath);
    } catch (err) {
      showToast('Lỗi đồng bộ: ' + err.message, 'error');
    } finally {
      els.btnSyncAll.disabled = false;
      els.btnSyncAll.textContent = '🔄 Sync ngay';
    }
  });

  // Add / Join folder modals
  const openAdd = () => {
    els.addName.value = '';
    els.addPath.value = '';
    els.dlgAdd.classList.remove('hidden');
    els.addName.focus();
  };
  const openJoin = () => {
    els.joinFolderId.value = '';
    els.joinName.value = '';
    els.joinPath.value = '';
    els.dlgJoin.classList.remove('hidden');
    els.joinFolderId.focus();
  };
  [els.btnOpenAdd, els.btnColAdd, els.btnEmptyAdd].forEach((b) => b?.addEventListener('click', openAdd));
  [els.btnOpenJoin, els.btnColJoin, els.btnEmptyJoin].forEach((b) => b?.addEventListener('click', openJoin));
  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => $(el.dataset.closeModal)?.classList.add('hidden'));
  });

  els.formAdd.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/p2psync/folders/add', {
        method: 'POST',
        body: { name: els.addName.value.trim(), localPath: els.addPath.value.trim() },
      });
      els.dlgAdd.classList.add('hidden');
      showToast(`Đã tạo thư mục "${res.name}"! Folder ID đã sẵn sàng chia sẻ.`, 'success');
      await loadOverview();
      if (res.folderId) await selectFolder(res.folderId, '');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.formJoin.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/p2psync/folders/join', {
        method: 'POST',
        body: {
          folderId: els.joinFolderId.value.trim(),
          name: els.joinName.value.trim(),
          localPath: els.joinPath.value.trim(),
        },
      });
      els.dlgJoin.classList.add('hidden');
      showToast(`Đã kết nối Folder ID "${res.name}" và đang đồng bộ từ P2P client!`, 'success');
      await loadOverview();
      if (res.folderId) await selectFolder(res.folderId, '');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Folder explorer controls
  els.btnCopyFolderId.addEventListener('click', () => {
    const id = els.btnCopyFolderId.dataset.id;
    if (id) copyText(id, 'Đã copy Folder ID (UUID)!');
  });
  els.btnExpUpload.addEventListener('click', () => els.uploadInput.click());
  els.uploadInput.addEventListener('change', () => {
    uploadFiles(els.uploadInput.files);
    els.uploadInput.value = '';
  });
  els.btnExpMkdir.addEventListener('click', async () => {
    const name = prompt('Nhập tên thư mục con mới:');
    if (!name || !name.trim()) return;
    try {
      await apiFetch(`/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/mkdir`, {
        method: 'POST',
        body: { subpath: state.currentSubpath, name: name.trim() },
      });
      showToast(`Đã tạo thư mục "${name.trim()}"`, 'success');
      await selectFolder(state.selectedFolderId, state.currentSubpath);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
  els.btnExpZip.addEventListener('click', () => {
    const name = `${els.expFolderName.textContent || 'folder'}.zip`;
    downloadZip(state.currentSubpath, name);
  });
  els.btnExpScan.addEventListener('click', async () => {
    try {
      await apiFetch(`/api/p2psync/folders/${encodeURIComponent(state.selectedFolderId)}/scan`, { method: 'POST' });
      showToast('Đã quét cập nhật chỉ mục thư mục!', 'success');
      await selectFolder(state.selectedFolderId, state.currentSubpath);
      loadOverview({ silent: true });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
  els.btnExpSync.addEventListener('click', async () => {
    try {
      await apiFetch('/api/p2psync/sync', { method: 'POST', body: { folderId: state.selectedFolderId } });
      showToast('Đã đồng bộ thư mục với các Peer!', 'success');
      await selectFolder(state.selectedFolderId, state.currentSubpath);
      loadOverview({ silent: true });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
  els.btnExpUp.addEventListener('click', () => {
    if (state.selectedFolderId) selectFolder(state.selectedFolderId, state.parentSubpath || '');
  });
  els.btnExpRefresh.addEventListener('click', () => {
    if (state.selectedFolderId) selectFolder(state.selectedFolderId, state.currentSubpath);
  });
  els.expFilter.addEventListener('input', renderFileEntries);

  // Preview actions
  els.btnPreviewClose.addEventListener('click', closePreview);
  els.btnPreviewCopy.addEventListener('click', () => {
    if (state.previewFile) copyText(state.previewFile.content, 'Đã copy nội dung file!');
  });
  els.btnPreviewDownload.addEventListener('click', () => {
    if (state.previewFile) downloadEntry(state.previewFile.subpath, state.previewFile.name);
  });

  // Drag & Drop upload
  let dragDepth = 0;
  els.dropzone.addEventListener('dragenter', (e) => {
    if (!state.selectedFolderId) return;
    e.preventDefault();
    dragDepth++;
    els.dropOverlay.classList.remove('hidden');
  });
  els.dropzone.addEventListener('dragover', (e) => {
    if (state.selectedFolderId) e.preventDefault();
  });
  els.dropzone.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
  });
  els.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');
    if (state.selectedFolderId && e.dataTransfer?.files?.length) {
      uploadFiles(e.dataTransfer.files);
    }
  });

  // Config form
  els.configForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/p2psync/config', {
        method: 'PUT',
        body: {
          wanServer: els.cfgWanServer.value.trim(),
          deviceName: els.cfgDeviceName.value.trim(),
          intervalSec: Number(els.cfgInterval.value || 15),
          autoTrust: els.cfgAutoTrust.checked,
          autoStartDaemon: els.cfgAutoStart.checked,
        },
      });
      showToast('Đã lưu cấu hình P2PSync!', 'success');
      await loadOverview();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.btnResetWan.addEventListener('click', async () => {
    try {
      await apiFetch('/api/p2psync/config', { method: 'PUT', body: { clearServer: true } });
      showToast('Đã khôi phục WAN Server mặc định (sync.hotrogiaiphapso.info:4001)', 'success');
      await loadOverview();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.btnTestWan.addEventListener('click', async () => {
    els.cfgTestOutput.classList.remove('hidden');
    els.cfgTestOutput.textContent = 'Đang kiểm tra kết nối tới WAN Coordinator Server...';
    try {
      const r = await apiFetch('/api/p2psync/config/test', {
        method: 'POST',
        body: { wanServer: els.cfgWanServer.value.trim() },
      });
      els.cfgTestOutput.textContent = r.output || 'Kết nối thành công!';
      showToast('Kết nối WAN Server thành công!', 'success');
    } catch (err) {
      els.cfgTestOutput.textContent = 'Lỗi: ' + err.message;
      showToast('Kiểm tra thất bại: ' + err.message, 'error');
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
    try {
      await apiFetch('/api/auth/me');
      await loadOverview();
      state.poller = setInterval(() => {
        if (!document.hidden) loadOverview({ silent: true });
      }, 10000);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  boot();
})();
