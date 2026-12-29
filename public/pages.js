(() => {
  'use strict';

  const STORAGE_TOKEN_KEY = 'myai_jwt_token';
  const STORAGE_THEME_KEY = 'myai_theme';
  const STORAGE_AGENT_KEY = 'myai_selected_agent';

  const $ = (id) => document.getElementById(id);
  const pageType = document.body.dataset.page || 'server';

  const state = {
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || '',
    user: null,
    isAdmin: false,
    agents: [],
    currentAgentId: '',
    activeTab: 'agents',
    logFilter: 'all',
    lastCreatedKey: null,
    quickPrompts: [],
    schedules: [],
    promptsTab: 'quick',
    previewPort: 3000,
    previewPath: '/',
    releaseInfo: null,
  };

  function parseSemverTuple(v) {
    const m = String(v || '').match(/\d+/g) || [];
    return [Number(m[0] || 0), Number(m[1] || 0), Number(m[2] || 0)];
  }

  function isNewerSemver(latest, current) {
    if (!latest || !current) return false;
    const a = parseSemverTuple(latest);
    const b = parseSemverTuple(current);
    for (let i = 0; i < 3; i++) {
      if (a[i] > b[i]) return true;
      if (a[i] < b[i]) return false;
    }
    return false;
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
    const c = $('pg-toasts');
    if (!c) return;
    const div = document.createElement('div');
    div.className = `pg-toast pg-toast-${type}`;
    div.textContent = msg;
    c.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s';
      setTimeout(() => div.remove(), 260);
    }, 3200);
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

  function formatUptime(sec) {
    const n = Number(sec || 0);
    const d = Math.floor(n / 86400);
    const h = Math.floor((n % 86400) / 3600);
    const m = Math.floor((n % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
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

  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_THEME_KEY, next);
    const btn = $('btn-pg-theme');
    if (btn) btn.textContent = next === 'dark' ? '☀️' : '🌙';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#121722' : '#ffffff');
  }

  function syncNavLinks() {
    const q = state.currentAgentId ? `?agent=${encodeURIComponent(state.currentAgentId)}` : '';
    const back = $('nav-back-chat');
    if (back) back.href = `/${q}`;
    document.querySelectorAll('.pg-nav-link').forEach((a) => {
      const k = a.dataset.nav;
      if (k === 'chat') a.href = `/${q}`;
      else if (k === 'files') a.href = `/files${q}`;
      else if (k === 'terminal') a.href = `/terminal${q}`;
      else if (k === 'server') a.href = `/server${q}`;
      else if (k === 'agents') a.href = `/agents${q}`;
      else if (k === 'prompts') a.href = `/prompts${q}`;
    });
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

  async function loadAgents(preferredAgent = '') {
    const data = await apiFetch('/api/agents');
    state.agents = data.agents || [];
    const online = state.agents.filter((a) => a.online);
    const chosen =
      online.find((a) => a.id === preferredAgent) ||
      online.find((a) => a.id === state.currentAgentId) ||
      online.find((a) => a.id === localStorage.getItem(STORAGE_AGENT_KEY)) ||
      online.find((a) => a.id === 'local') ||
      online[0];

    state.currentAgentId = chosen ? chosen.id : '';
    if (state.currentAgentId) localStorage.setItem(STORAGE_AGENT_KEY, state.currentAgentId);

    const sel = $('pg-agent-select');
    if (sel) {
      sel.innerHTML = state.agents.length
        ? state.agents
            .map((a) => {
              const label = `${a.online ? '🟢' : '⚪'} ${platformIcon(a.platform, a.isLocal)} ${a.name}${a.online ? '' : ' (offline)'}`;
              return `<option value="${escapeHtml(a.id)}" ${!a.online ? 'disabled' : ''}>${escapeHtml(label)}</option>`;
            })
            .join('')
        : '<option value="">Chưa có máy online</option>';
      if (state.currentAgentId) sel.value = state.currentAgentId;
    }
    syncNavLinks();
  }

  // ============================================================
  // PAGE 1: /server — System Telemetry, PM2, AGY Quota & Cloud Services
  // ============================================================

  async function renderServerPage() {
    const root = $('srv-content');
    if (!root) return;
    root.innerHTML = '<div class="pg-card"><div class="muted">Đang tải thông tin máy chủ, AGY Quota &amp; dịch vụ hotrogiaiphapso.info...</div></div>';

    const [sysRes, usageRes, srvRes] = await Promise.allSettled([
      apiFetch('/api/system/info'),
      apiFetch('/api/agy/usage'),
      apiFetch('/api/auth/services'),
    ]);

    const sys = sysRes.status === 'fulfilled' ? sysRes.value : null;
    const usage = usageRes.status === 'fulfilled' ? usageRes.value : null;
    const srv = srvRes.status === 'fulfilled' ? srvRes.value : null;

    if (!sys && !usage && !srv) {
      root.innerHTML = '<div class="alert-err">Không thể tải dữ liệu từ máy đã chọn. Hãy kiểm tra kết nối Agent.</div>';
      return;
    }

    let html = '';

    if (sys) {
      const onlinePm2 = (sys.pm2 || []).filter((p) => p.status === 'online').length;
      html += `
        <div class="pg-grid-4">
          <div class="stat-card">
            <span class="stat-label">Máy chủ</span>
            <span class="stat-value" style="font-size:16px;">${escapeHtml(sys.hostname)}</span>
            <span class="stat-sub">Uptime ${formatUptime(sys.uptimeSeconds)} • ${sys.cpuCount || '?'} CPU</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">RAM sử dụng</span>
            <span class="stat-value">${sys.memory?.usedPercent ?? '?'}%</span>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, sys.memory?.usedPercent || 0)}%"></div></div>
            <span class="stat-sub">${sys.memory?.usedMB ?? '?'} / ${sys.memory?.totalMB ?? '?'} MB</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">Ổ đĩa (/)</span>
            <span class="stat-value">${escapeHtml(sys.disk?.usePercent || 'N/A')}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${escapeHtml(sys.disk?.usePercent || '0%')}"></div></div>
            <span class="stat-sub">Trống ${escapeHtml(sys.disk?.avail || '?')} / ${escapeHtml(sys.disk?.size || '?')}</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">PM2 Services</span>
            <span class="stat-value">${onlinePm2} / ${(sys.pm2 || []).length}</span>
            <span class="stat-sub">Load: ${(sys.loadAvg || []).join(' ') || '—'}</span>
          </div>
        </div>
      `;
    }

    html += '<div class="pg-grid-2">';
    if (sys) {
      html += `
        <section class="pg-card">
          <h2 class="pg-card-title">Thông số hệ thống</h2>
          <div>
            <div class="kv-row"><span>Người dùng / Host</span><span>${escapeHtml(sys.user)}@${escapeHtml(sys.hostname)}</span></div>
            <div class="kv-row"><span>Hệ điều hành</span><span>${escapeHtml(sys.platform)}</span></div>
            <div class="kv-row"><span>Thời gian hoạt động</span><span>${formatUptime(sys.uptimeSeconds)}</span></div>
            <div class="kv-row"><span>Load Average</span><span>${(sys.loadAvg || []).join(', ') || '—'}</span></div>
            <div class="kv-row"><span>Thư mục mặc định</span><span>${escapeHtml(sys.defaultCwd || '')}</span></div>
          </div>
        </section>
      `;
    }

    if (srv) {
      const h = srv.health || {};
      const sum = srv.summary || {};
      const projCount = Array.isArray(srv.projects?.items)
        ? srv.projects.items.length
        : Array.isArray(srv.projects)
          ? srv.projects.length
          : '—';
      html += `
        <section class="pg-card">
          <div class="pg-card-head">
            <h2 class="pg-card-title">Dịch vụ hotrogiaiphapso.info</h2>
            <a href="${escapeHtml(srv.authApiBase)}/dashboard/" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">Mở Dashboard ↗</a>
          </div>
          <div>
            <div class="kv-row"><span>API Endpoint</span><span>${escapeHtml(srv.authApiBase)}</span></div>
            <div class="kv-row"><span>Trạng thái API</span><span style="color:var(--green);">${escapeHtml(h.status || 'ok')}</span></div>
            <div class="kv-row"><span>Tài khoản</span><span>${escapeHtml(state.user?.username)} (${escapeHtml(state.user?.role)})</span></div>
            <div class="kv-row"><span>Gói dịch vụ</span><span>${escapeHtml(state.user?.plan || 'business')}</span></div>
            <div class="kv-row"><span>Documents / Projects</span><span>${sum.documents ?? sum.total_documents ?? '—'} / ${projCount}</span></div>
          </div>
        </section>
      `;
    }
    html += '</div>';

    if (usage && usage.items?.length) {
      html += '<section class="pg-card"><h2 class="pg-card-title">AGY Account Quota</h2>';
      for (const item of usage.items) {
        const pct = Math.min(100, Math.max(0, Number(item.remainingPercent || 0)));
        html += `
          <div class="quota-item">
            <div class="quota-top">
              <span><strong>${escapeHtml(item.group)}</strong> — ${escapeHtml(item.window)}</span>
              <span><strong>${pct}%</strong> <span class="muted">(${escapeHtml(item.resetAt)})</span></span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          </div>
        `;
      }
      html += '</section>';
    } else if (usage?.raw) {
      html += `<section class="pg-card"><h2 class="pg-card-title">AGY Quota</h2><pre class="code-pre">${escapeHtml(usage.raw)}</pre></section>`;
    }

    if (sys?.pm2?.length) {
      html += '<section class="pg-card"><h2 class="pg-card-title">PM2 Processes</h2><div class="item-list">';
      for (const p of sys.pm2) {
        const isOnline = p.status === 'online';
        html += `
          <div class="item-card">
            <div class="item-info">
              <div class="item-title">
                <span>${escapeHtml(p.name)}</span>
                <span class="pill ${isOnline ? 'pill-green' : 'pill-amber'}">${escapeHtml(p.status)}</span>
                <span class="pill pill-muted">#${p.id}</span>
              </div>
              <div class="item-sub">RAM: ${p.memoryMB} MB • CPU: ${p.cpu ?? 0}% • Restarts: ${p.restarts}</div>
            </div>
          </div>
        `;
      }
      html += '</div></section>';
    }

    root.innerHTML = html;
  }

  // ============================================================
  // PAGE 2: /agents — Connected Agents, Keys, Event Logs & Push/Webhooks
  // ============================================================

  function setAgentsTab(tab, pushUrl = true) {
    let valid = ['agents', 'extended', 'downloads', 'preview', 'keys', 'logs', 'notify'].includes(tab) ? tab : 'agents';
    if (valid === 'notify' && !state.isAdmin) valid = 'agents';
    state.activeTab = valid;
    document.querySelectorAll('.sub-tab[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === valid);
    });
    if (pushUrl) {
      const p = new URLSearchParams(window.location.search);
      p.set('tab', valid);
      if (state.currentAgentId) p.set('agent', state.currentAgentId);
      try {
        window.history.replaceState({}, '', `/agents?${p.toString()}`);
      } catch {
        // ignore
      }
    }
    renderAgentsTab();
  }

  async function renderAgentsTab() {
    const root = $('agents-content');
    if (!root) return;
    root.innerHTML = '<div class="pg-card"><div class="muted">Đang tải...</div></div>';

    if (state.activeTab === 'agents') {
      const [, relRes] = await Promise.allSettled([
        loadAgents(state.currentAgentId),
        apiFetch('/api/agents/release-info'),
      ]);
      if (relRes.status === 'fulfilled') state.releaseInfo = relRes.value;
      const latestTag = state.releaseInfo?.latestVersion || '';

      if (!state.agents.length) {
        root.innerHTML = '<div class="pg-card"><div class="muted">Chưa có máy nào. Hãy sang tab <b>🔑 Agent Keys</b> để ghép nối PC của bạn.</div></div>';
        return;
      }
      const card = document.createElement('section');
      card.className = 'pg-card';
      card.innerHTML = `<div class="pg-card-head"><h2 class="pg-card-title">Danh sách máy chủ &amp; PC Agents (${state.agents.length})${latestTag ? ` <span class="pill pill-muted">Release mới nhất: ${escapeHtml(latestTag)}</span>` : ''}</h2><button id="btn-ref-agents" type="button" class="btn btn-secondary btn-xs">↻ Làm mới</button></div><div class="item-list"></div>`;
      card.querySelector('#btn-ref-agents').addEventListener('click', renderAgentsTab);
      const list = card.querySelector('.item-list');

      for (const a of state.agents) {
        const isExt = a.agentType === 'extended';
        const ico = platformIcon(a.platform, a.isLocal, a.agentType);
        const memTxt = a.metrics?.memoryPercent !== undefined ? ` • RAM ${a.metrics.memoryPercent}%` : '';
        const batTxt = a.metrics?.batteryPercent !== undefined ? ` • 🔋 ${a.metrics.batteryPercent}%` : '';
        const ver = a.agentVersion ? (a.agentVersion.startsWith('v') ? a.agentVersion : `v${a.agentVersion}`) : '';
        const commitBadge = a.buildCommit ? `<span class="pill pill-muted">${escapeHtml(a.buildCommit)}</span>` : '';
        const hasUpd = !a.isLocal && !isExt && a.online && latestTag && (!ver || isNewerSemver(latestTag, ver));
        const capsText = isExt && Array.isArray(a.capabilities) && a.capabilities.length ? ` • Tools: ${a.capabilities.join(', ')}` : '';
        const boundExtHtml = !isExt && a.attachedExtended
          ? `<div class="item-sub" style="color:var(--accent);font-weight:600;">⟵ 🔗 Đang gắn Extended (B): ${platformIcon(a.attachedExtended.platform, false, 'extended')} ${escapeHtml(a.attachedExtended.name)} • Workspace: ${escapeHtml(a.attachedExtended.defaultCwd || '')}</div>`
          : '';
        const parentNoteHtml = isExt && a.parentAgentId
          ? `<div class="item-sub" style="color:var(--accent);font-weight:600;">🔗 Gắn vào Agent A: <code>${escapeHtml(a.parentAgentId)}</code></div>`
          : '';
        const row = document.createElement('div');
        row.className = `item-card${a.id === state.currentAgentId ? ' selected' : ''}`;
        row.innerHTML = `
          <div class="item-info">
            <div class="item-title">
              <span>${ico} ${escapeHtml(a.name)}</span>
              <span class="pill ${a.online ? 'pill-green' : 'pill-muted'}">${a.online ? 'Online' : 'Offline'}</span>
              ${isExt ? '<span class="pill pill-blue">Extended (B)</span>' : ''}
              ${ver ? `<span class="pill pill-muted">${escapeHtml(ver)}</span>` : ''}
              ${commitBadge}
              ${hasUpd ? `<span class="pill pill-amber">✨ Có bản mới ${escapeHtml(latestTag)}</span>` : ''}
              ${a.activeRuns ? `<span class="pill pill-blue">${a.activeRuns} tác vụ đang chạy</span>` : ''}
            </div>
            <div class="item-sub">${escapeHtml(a.user || '')}@${escapeHtml(a.hostname || '')} • ${escapeHtml(a.platform || '')}${a.arch ? '/' + escapeHtml(a.arch) : ''}${memTxt}${batTxt}${escapeHtml(capsText)}</div>
            ${a.defaultCwd ? `<div class="item-sub">Workspace: ${escapeHtml(a.defaultCwd)}</div>` : ''}
            ${boundExtHtml}
            ${parentNoteHtml}
          </div>
          <div class="item-actions">
            ${!a.isLocal && !isExt && a.online ? `<button type="button" class="btn ${hasUpd ? 'btn-primary' : 'btn-ghost'} btn-xs btn-self-upd" title="Tải bản mới từ GitHub Release (xác thực SHA-256) và tự khởi động lại Agent">⬆ ${hasUpd ? 'Cập nhật ngay' : 'Cập nhật'}</button>` : ''}
            ${isExt && a.online ? `<button type="button" class="btn btn-secondary btn-xs btn-open-ext-tools" title="Camera, Browser, USB OTG trực tiếp">📱 Tools</button>` : ''}
            ${!isExt && a.online ? `<button type="button" class="btn btn-secondary btn-xs btn-port-preview" title="Xem ứng dụng web đang mở cổng localhost trên máy này">🌐 Port</button>` : ''}
            <a href="/files?agent=${encodeURIComponent(a.id)}" class="btn btn-secondary btn-xs ${!a.online ? 'hidden' : ''}">📁 Files</a>
            ${isExt
              ? `<a href="/?extAgent=${encodeURIComponent(a.id)}&extCwd=${encodeURIComponent(a.defaultCwd || '')}" class="btn btn-primary btn-xs ${!a.online ? 'hidden' : ''}">🔗 Gắn làm Workspace B</a>`
              : `<a href="/?agent=${encodeURIComponent(a.id)}" class="btn btn-primary btn-xs ${!a.online ? 'hidden' : ''}">💬 Mở Chat</a>`
            }
          </div>
        `;
        row.querySelector('.btn-open-ext-tools')?.addEventListener('click', () => {
          state.currentAgentId = a.id;
          localStorage.setItem(STORAGE_AGENT_KEY, a.id);
          if ($('pg-agent-select')) $('pg-agent-select').value = a.id;
          setAgentsTab('extended', true);
        });
        row.querySelector('.btn-self-upd')?.addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          if (!confirm(`Tự động cập nhật PC Agent "${a.name}" lên bản mới nhất (${latestTag || 'GitHub Release'}) và khởi động lại dịch vụ nền?`)) return;
          btn.disabled = true;
          btn.textContent = '⏳ Đang cập nhật...';
          try {
            const res = await apiFetch('/api/agents/self-update', {
              method: 'POST',
              headers: { 'X-Agent-Id': a.id },
              body: { force: !hasUpd },
            });
            showToast(res.message || 'Đã gửi lệnh cập nhật thành công!', 'success');
            setTimeout(() => renderAgentsTab(), 3800);
          } catch (err) {
            showToast(`Lỗi cập nhật "${a.name}": ${err.message}`, 'error');
            btn.disabled = false;
            btn.textContent = '⬆ Cập nhật';
          }
        });
        row.querySelector('.btn-port-preview')?.addEventListener('click', () => {
          state.currentAgentId = a.id;
          localStorage.setItem(STORAGE_AGENT_KEY, a.id);
          if ($('pg-agent-select')) $('pg-agent-select').value = a.id;
          setAgentsTab('preview', true);
        });
        list.appendChild(row);
      }
      root.innerHTML = '';
      root.appendChild(card);
      return;
    }

    if (state.activeTab === 'extended') {
      await loadAgents(state.currentAgentId);
      const extOnline = state.agents.filter((a) => a.online && !a.isLocal);
      if (!extOnline.length) {
        root.innerHTML =
          '<div class="pg-card"><h2 class="pg-card-title">📱 Extended Agent Tools (Camera • Browser • USB OTG)</h2><div class="muted">Chưa có Extended Agent (Android hoặc PC B) nào đang online. Hãy sang tab <b>📲 Tải App &amp; QR</b> để cài APK trên Android hoặc EXE trên PC B rồi kết nối bằng Agent Key của bạn.</div></div>';
        return;
      }
      const selectedExt =
        extOnline.find((a) => a.id === state.currentAgentId && a.agentType === 'extended') ||
        extOnline.find((a) => a.agentType === 'extended') ||
        extOnline.find((a) => a.id === state.currentAgentId) ||
        extOnline[0];

      const card = document.createElement('div');
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.gap = '14px';
      card.innerHTML = `
        <section class="pg-card">
          <div class="pg-card-head">
            <h2 class="pg-card-title">📱 Điều khiển trực tiếp Extended Agent (Thiết bị B)</h2>
            <select id="ext-tool-agent" class="pg-select" style="max-width:280px;">
              ${extOnline
                .map(
                  (a) =>
                    `<option value="${escapeHtml(a.id)}" ${a.id === selectedExt.id ? 'selected' : ''}>${platformIcon(a.platform, false, a.agentType)} ${escapeHtml(a.name)} (${escapeHtml(a.platform)})</option>`
                )
                .join('')}
            </select>
          </div>
          <p class="muted" style="margin:0;font-size:12.5px;">
            Kiểm tra nhanh Camera, Trình duyệt (Browser) và cổng USB OTG trên thiết bị B. Khi chat trên <b>Agent A</b>, chọn thiết bị B ở thanh <b>🔗 Extended Workspace</b> để AGY tự động điều khiển toàn bộ các công cụ này qua Server Bridge.
          </p>
        </section>

        <div class="pg-grid-2" style="align-items:start;">
          <section class="pg-card">
            <h2 class="pg-card-title">📷 Camera Capture</h2>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              <select id="ext-cam-facing" class="pg-select" style="width:140px;">
                <option value="back">Camera sau</option>
                <option value="front">Camera trước</option>
              </select>
              <button type="button" id="btn-ext-cam-list" class="btn btn-secondary btn-xs">Danh sách Camera</button>
              <button type="button" id="btn-ext-cam-cap" class="btn btn-primary btn-xs">📸 Chụp ảnh ngay</button>
            </div>
            <div id="ext-cam-out" style="margin-top:10px;"></div>
          </section>

          <section class="pg-card">
            <h2 class="pg-card-title">🌐 Browser Tool trên thiết bị B</h2>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <input id="ext-br-url" type="url" value="https://hotrogiaiphapso.info" placeholder="https://..." style="flex:1;min-width:180px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg);color:var(--text);font-size:13px;" />
              <button type="button" id="btn-ext-br-open" class="btn btn-secondary btn-xs">Mở URL</button>
              <button type="button" id="btn-ext-br-fetch" class="btn btn-primary btn-xs">Fetch nội dung</button>
              <button type="button" id="btn-ext-br-shot" class="btn btn-secondary btn-xs">Chụp WebView</button>
            </div>
            <pre id="ext-br-out" class="code-pre hidden" style="margin-top:10px;max-height:220px;overflow:auto;"></pre>
          </section>
        </div>

        <section class="pg-card">
          <div class="pg-card-head">
            <h2 class="pg-card-title">🔌 USB OTG / Serial Devices trên thiết bị B</h2>
            <button type="button" id="btn-ext-otg-list" class="btn btn-primary btn-xs">↻ Quét thiết bị USB OTG</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
            <input id="ext-otg-dev" type="text" placeholder="Device Name / COM / /dev/bus/usb/..." style="flex:1;min-width:180px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg);color:var(--text);font-family:var(--font-mono);font-size:12.5px;" />
            <input id="ext-otg-data" type="text" placeholder="Lệnh gửi (UTF-8, VD: AT\\r\\n)" style="flex:1;min-width:180px;padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg);color:var(--text);font-family:var(--font-mono);font-size:12.5px;" />
            <button type="button" id="btn-ext-otg-perm" class="btn btn-secondary btn-xs">Xin quyền USB</button>
            <button type="button" id="btn-ext-otg-send" class="btn btn-primary btn-xs">▶ Gửi lệnh OTG</button>
          </div>
          <pre id="ext-otg-out" class="code-pre hidden" style="margin-top:10px;max-height:260px;overflow:auto;"></pre>
        </section>
      `;

      const callExt = async (method, params = {}) => {
        const aid = card.querySelector('#ext-tool-agent').value;
        return apiFetch('/api/extended/rpc', {
          method: 'POST',
          headers: { 'X-Agent-Id': aid },
          body: { method, params },
        });
      };

      card.querySelector('#btn-ext-cam-list').addEventListener('click', async () => {
        const out = card.querySelector('#ext-cam-out');
        out.innerHTML = '<div class="muted">Đang quét camera...</div>';
        try {
          const r = await callExt('camera_list', {});
          out.innerHTML = `<pre class="code-pre">${escapeHtml(JSON.stringify(r.data, null, 2))}</pre>`;
        } catch (err) {
          out.innerHTML = `<div class="alert-err">${escapeHtml(err.message)}</div>`;
        }
      });

      card.querySelector('#btn-ext-cam-cap').addEventListener('click', async () => {
        const out = card.querySelector('#ext-cam-out');
        const facing = card.querySelector('#ext-cam-facing').value;
        out.innerHTML = '<div class="muted">Đang chụp ảnh từ camera thiết bị B...</div>';
        try {
          const r = await callExt('camera_capture', { facing });
          const d = r.data || {};
          const imgHtml = d.previewBase64
            ? `<img src="data:${escapeHtml(d.mimeType || 'image/jpeg')};base64,${d.previewBase64}" alt="Camera capture" style="max-width:100%;max-height:280px;border-radius:10px;border:1px solid var(--border);margin-bottom:6px;" />`
            : '';
          out.innerHTML = `${imgHtml}<div class="muted" style="font-size:12px;">Đã lưu tại: <code>${escapeHtml(d.path || '')}</code> (${d.size || 0} bytes)</div>`;
        } catch (err) {
          out.innerHTML = `<div class="alert-err">${escapeHtml(err.message)}</div>`;
        }
      });

      const runBrowser = async (method) => {
        const out = card.querySelector('#ext-br-out');
        const url = card.querySelector('#ext-br-url').value.trim();
        out.classList.remove('hidden');
        out.textContent = `Đang chạy ${method}...`;
        try {
          const r = await callExt(method, { url });
          out.textContent = JSON.stringify(r.data, null, 2).slice(0, 6000);
        } catch (err) {
          out.textContent = `Lỗi: ${err.message}`;
        }
      };
      card.querySelector('#btn-ext-br-open').addEventListener('click', () => runBrowser('browser_open'));
      card.querySelector('#btn-ext-br-fetch').addEventListener('click', () => runBrowser('browser_fetch'));
      card.querySelector('#btn-ext-br-shot').addEventListener('click', () => runBrowser('browser_screenshot'));

      card.querySelector('#btn-ext-otg-list').addEventListener('click', async () => {
        const out = card.querySelector('#ext-otg-out');
        out.classList.remove('hidden');
        out.textContent = 'Đang quét thiết bị USB OTG...';
        try {
          const r = await callExt('usb_otg_list', {});
          const devs = r.data?.devices || [];
          if (devs.length && !card.querySelector('#ext-otg-dev').value) {
            card.querySelector('#ext-otg-dev').value = devs[0].deviceName || devs[0].port || '';
          }
          out.textContent = JSON.stringify(r.data, null, 2);
        } catch (err) {
          out.textContent = `Lỗi: ${err.message}`;
        }
      });

      card.querySelector('#btn-ext-otg-perm').addEventListener('click', async () => {
        const out = card.querySelector('#ext-otg-out');
        const deviceName = card.querySelector('#ext-otg-dev').value.trim();
        out.classList.remove('hidden');
        out.textContent = 'Đang yêu cầu quyền USB trên màn hình thiết bị...';
        try {
          const r = await callExt('usb_otg_request_permission', { deviceName });
          out.textContent = JSON.stringify(r.data, null, 2);
        } catch (err) {
          out.textContent = `Lỗi: ${err.message}`;
        }
      });

      card.querySelector('#btn-ext-otg-send').addEventListener('click', async () => {
        const out = card.querySelector('#ext-otg-out');
        const deviceName = card.querySelector('#ext-otg-dev').value.trim();
        const rawText = card.querySelector('#ext-otg-data').value.replace(/\\r/g, '\r').replace(/\\n/g, '\n');
        out.classList.remove('hidden');
        out.textContent = 'Đang gửi dữ liệu qua cổng USB OTG...';
        try {
          const r = await callExt('usb_otg_send', { deviceName, dataText: rawText, readTimeoutMs: 1500 });
          out.textContent = JSON.stringify(r.data, null, 2);
        } catch (err) {
          out.textContent = `Lỗi: ${err.message}`;
        }
      });

      root.innerHTML = '';
      root.appendChild(card);
      return;
    }

    if (state.activeTab === 'downloads') {
      try {
        const rel = await apiFetch('/api/agents/release-info?force=1');
        state.releaseInfo = rel;
        const ver = rel.latestVersion || 'v1.4.0';
        const sha = rel.commitSha ? ` • commit ${rel.commitSha}` : '';
        const apkUrl = rel.apkAsset?.downloadUrl || rel.releaseUrl || 'https://github.com/sinhsac/antigravity-web-portal/releases/latest';
        const apkName = rel.apkAsset?.name || 'MyAI-Extended-android.apk';
        const apkMb = rel.apkAsset?.size ? `${(rel.apkAsset.size / (1024 * 1024)).toFixed(1)} MB` : '';
        const qrSvg = window.MyAIQR ? window.MyAIQR.toSvg(apkUrl, { size: 210, margin: 4 }) : '';

        const fmtAssetBtn = (asset, fallbackLabel) => {
          if (!asset?.downloadUrl) {
            return `<a href="${escapeHtml(rel.releaseUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Mở GitHub Releases (${escapeHtml(fallbackLabel)}) ↗</a>`;
          }
          const mb = asset.size ? ` (${(asset.size / (1024 * 1024)).toFixed(1)} MB)` : '';
          return `<a href="${escapeHtml(asset.downloadUrl)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">⬇ ${escapeHtml(asset.name)}${mb}</a>`;
        };

        root.innerHTML = `
          <section class="pg-card">
            <div class="pg-card-head">
              <h2 class="pg-card-title">📲 Tải ứng dụng &amp; Quét mã QR cho Android (${escapeHtml(ver)}${escapeHtml(sha)})</h2>
              <a href="${escapeHtml(rel.releaseUrl)}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">GitHub Release ↗</a>
            </div>
            <div class="pg-grid-2" style="align-items:center;">
              <div style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:14px;border:1px solid var(--border);border-radius:14px;background:var(--bg);">
                <div style="background:#fff;padding:10px;border-radius:12px;border:1px solid #e2e8f0;line-height:0;">
                  ${qrSvg}
                </div>
                <div style="font-weight:700;font-size:13.5px;text-align:center;">Quét mã QR bằng Camera điện thoại Android</div>
                <div class="muted" style="font-size:12px;text-align:center;word-break:break-all;">${escapeHtml(apkName)} ${apkMb ? `(${apkMb})` : ''}</div>
                <a href="${escapeHtml(apkUrl)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">⬇ Tải trực tiếp file APK</a>
              </div>
              <div style="display:flex;flex-direction:column;gap:12px;">
                <div>
                  <h3 style="margin:0 0 6px;font-size:14.5px;">🤖 Android Extended Agent (Thiết bị B)</h3>
                  <p class="muted" style="margin:0;font-size:12.5px;">
                    Cài APK lên điện thoại Android để cung cấp <b>Workspace thư mục, Trình duyệt WebView, Camera &amp; USB OTG</b> cho AGY (trên máy A) điều khiển thống nhất qua Server. Không cần cài AGY trên điện thoại.
                  </p>
                </div>
                <div>
                  <h3 style="margin:0 0 6px;font-size:14.5px;">💻 Desktop Extended Agent (PC B không cài AGY)</h3>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    ${fmtAssetBtn(rel.extendedExeAsset, 'Windows Extended EXE')}
                    ${rel.linuxExtendedAsset ? fmtAssetBtn(rel.linuxExtendedAsset, 'Linux Extended') : ''}
                  </div>
                </div>
                <div>
                  <h3 style="margin:0 0 6px;font-size:14.5px;">🖥 Primary PC Agent (Máy A có cài AGY CLI)</h3>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    ${fmtAssetBtn(rel.primaryExeAsset, 'Windows PC Agent EXE')}
                  </div>
                </div>
              </div>
            </div>
          </section>
        `;
      } catch (err) {
        root.innerHTML = `<div class="alert-err">Không tải được thông tin Release: ${escapeHtml(err.message)}</div>`;
      }
      return;
    }

    if (state.activeTab === 'preview') {
      await loadAgents(state.currentAgentId);
      const onlineAgents = state.agents.filter((a) => a.online);
      if (!onlineAgents.length) {
        root.innerHTML = '<div class="pg-card"><div class="muted">Chưa có máy nào đang Online để mở Port Preview.</div></div>';
        return;
      }
      const selectedId = onlineAgents.find((a) => a.id === state.currentAgentId)?.id || onlineAgents[0].id;
      const card = document.createElement('section');
      card.className = 'pg-card';
      card.innerHTML = `
        <h2 class="pg-card-title">🌐 Đường hầm xem trước ứng dụng Localhost từ xa (HTTP Port Tunnel)</h2>
        <p class="muted" style="margin:0 0 10px;font-size:12.5px;">
          Truy cập trực tiếp ứng dụng Web / API đang chạy ở <code>127.0.0.1:&lt;port&gt;</code> trên máy chủ hoặc bất kỳ PC Agent nào qua WebSocket bảo mật mà không cần mở port router hay cài VPN.
        </p>
        <form id="port-preview-form" class="preview-toolbar">
          <select id="pv-agent" class="pg-select" style="max-width:240px;">
            ${onlineAgents
              .map(
                (a) =>
                  `<option value="${escapeHtml(a.id)}" ${a.id === selectedId ? 'selected' : ''}>${platformIcon(a.platform, a.isLocal)} ${escapeHtml(a.name)}</option>`
              )
              .join('')}
          </select>
          <input id="pv-port" type="number" min="1" max="65535" value="${Number(state.previewPort || 3000)}" required placeholder="Port (VD: 3000)" style="width:120px;padding:8px 10px;border:1px solid var(--border-strong);border-radius:10px;background:var(--bg);color:var(--text);" />
          <input id="pv-path" type="text" value="${escapeHtml(state.previewPath || '/')}" placeholder="/ (đường dẫn)" style="flex:1;min-width:140px;padding:8px 10px;border:1px solid var(--border-strong);border-radius:10px;background:var(--bg);color:var(--text);font-family:var(--font-mono);" />
          <button type="submit" class="btn btn-primary btn-sm">▶ Xem trực tiếp</button>
          <button type="button" id="btn-pv-newtab" class="btn btn-secondary btn-sm">↗ Mở Tab mới</button>
        </form>
        <div class="port-chips">
          <span class="muted" style="font-size:12px;">Cổng phổ biến:</span>
          <button type="button" class="port-chip" data-port="3000">:3000 (Node/Next)</button>
          <button type="button" class="port-chip" data-port="5173">:5173 (Vite)</button>
          <button type="button" class="port-chip" data-port="8000">:8000 (Python/PHP)</button>
          <button type="button" class="port-chip" data-port="8080">:8080 (Web)</button>
          <button type="button" class="port-chip" data-port="43120">:43120 (Agent UI)</button>
        </div>
        <div id="pv-stage" class="preview-frame-wrap hidden">
          <iframe id="pv-iframe" class="preview-frame" title="Localhost Port Preview"></iframe>
        </div>
      `;

      const buildPreviewUrl = async (withBootToken = false) => {
        const aid = card.querySelector('#pv-agent').value;
        const port = Number(card.querySelector('#pv-port').value || 3000);
        let subPath = card.querySelector('#pv-path').value.trim() || '/';
        if (!subPath.startsWith('/')) subPath = '/' + subPath;
        state.previewPort = port;
        state.previewPath = subPath;
        await apiFetch('/api/preview/session', { method: 'POST' });
        const base = `/preview/${encodeURIComponent(aid)}/${port}${subPath}`;
        if (!withBootToken) return base;
        const sep = base.includes('?') ? '&' : '?';
        return `${base}${sep}__myai_token=${encodeURIComponent(state.token)}`;
      };

      card.querySelectorAll('.port-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          card.querySelector('#pv-port').value = chip.dataset.port;
          card.querySelector('#port-preview-form').requestSubmit();
        });
      });

      card.querySelector('#port-preview-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const url = await buildPreviewUrl(false);
          const stage = card.querySelector('#pv-stage');
          const iframe = card.querySelector('#pv-iframe');
          stage.classList.remove('hidden');
          iframe.src = url;
          showToast(`Đang kết nối cổng :${state.previewPort}...`, 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      card.querySelector('#btn-pv-newtab').addEventListener('click', async () => {
        try {
          const url = await buildPreviewUrl(true);
          window.open(url, '_blank', 'noopener');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      root.innerHTML = '';
      root.appendChild(card);
      return;
    }

    if (state.activeTab === 'keys') {
      try {
        const data = await apiFetch('/api/agent-keys');
        const keys = data.keys || [];
        root.innerHTML = '';

        const createCard = document.createElement('section');
        createCard.className = 'pg-card';
        createCard.innerHTML = `
          <h2 class="pg-card-title">🔑 Tạo Agent Key mới để kết nối PC (Windows / macOS / Linux)</h2>
          <form id="key-create-form" style="display:flex;gap:8px;flex-wrap:wrap;">
            <input id="new-key-name" type="text" required placeholder="Tên máy PC (VD: PC nhà Windows, MacBook Pro)..." style="flex:1;min-width:220px;padding:9px 12px;border:1px solid var(--border-strong);border-radius:10px;background:var(--bg);color:var(--text);font-size:13.5px;" />
            <button type="submit" class="btn btn-primary btn-sm">+ Tạo Agent Key</button>
          </form>
        `;
        createCard.querySelector('#key-create-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = createCard.querySelector('#new-key-name').value.trim();
          if (!name) return;
          try {
            const created = await apiFetch('/api/agent-keys', { method: 'POST', body: { name } });
            state.lastCreatedKey = created;
            showToast(`Đã tạo Agent Key cho "${name}"`, 'success');
            await renderAgentsTab();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        root.appendChild(createCard);

        if (state.lastCreatedKey?.plainKey) {
          const k = state.lastCreatedKey;
          const secretBox = document.createElement('div');
          secretBox.className = 'secret-box';
          secretBox.innerHTML = `
            <div style="font-weight:700;color:var(--green-text);">🔑 Agent Key vừa tạo (chỉ hiển thị 1 lần duy nhất — hãy copy ngay):</div>
            <div class="secret-code">
              <span style="flex:1;">${escapeHtml(k.plainKey)}</span>
              <button type="button" class="btn btn-primary btn-xs btn-copy-key">Copy Key</button>
            </div>
            <div class="muted" style="font-size:12px;">Dán key vào Dashboard cục bộ <code>http://127.0.0.1:43120</code> hoặc chạy CLI:</div>
            <pre class="code-pre">python3 tray_app.py --server ${escapeHtml(k.wsUrl)} --key ${escapeHtml(k.plainKey)} --name "${escapeHtml(k.key.name)}"</pre>
          `;
          secretBox.querySelector('.btn-copy-key').addEventListener('click', () => {
            navigator.clipboard?.writeText(k.plainKey);
            showToast('Đã copy Agent Key!', 'success');
          });
          root.appendChild(secretBox);
        }

        const listCard = document.createElement('section');
        listCard.className = 'pg-card';
        listCard.innerHTML = `<h2 class="pg-card-title">Danh sách Agent Keys (${keys.length})</h2><div class="item-list"></div>`;
        const list = listCard.querySelector('.item-list');
        if (!keys.length) {
          list.innerHTML = '<div class="muted">Chưa có Agent Key nào.</div>';
        } else {
          for (const k of keys) {
            const online = Boolean(k.connectedAgent?.online);
            const row = document.createElement('div');
            row.className = 'item-card';
            row.innerHTML = `
              <div class="item-info">
                <div class="item-title">
                  <span>🔑 ${escapeHtml(k.name)}</span>
                  <span class="pill ${online ? 'pill-green' : 'pill-muted'}">${online ? 'Đang kết nối' : 'Chưa kết nối'}</span>
                </div>
                <div class="item-sub">Prefix: ${escapeHtml(k.prefix)}... • Chủ sở hữu: ${escapeHtml(k.ownerUsername)} • Dùng gần nhất: ${k.lastUsedAt ? timeAgo(k.lastUsedAt) : 'chưa dùng'}</div>
                ${k.lastAgentInfo ? `<div class="item-sub">Máy: ${escapeHtml(k.lastAgentInfo.hostname || '')} (${escapeHtml(k.lastAgentInfo.platform || '')})</div>` : ''}
              </div>
              <button type="button" class="btn btn-danger btn-xs btn-revoke">Thu hồi</button>
            `;
            row.querySelector('.btn-revoke').addEventListener('click', async () => {
              if (!confirm(`Thu hồi key "${k.name}" và ngắt kết nối PC đang dùng key này?`)) return;
              try {
                await apiFetch(`/api/agent-keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
                if (state.lastCreatedKey?.key?.id === k.id) state.lastCreatedKey = null;
                showToast('Đã thu hồi Agent Key', 'success');
                await renderAgentsTab();
              } catch (err) {
                showToast(err.message, 'error');
              }
            });
            list.appendChild(row);
          }
        }
        root.appendChild(listCard);
      } catch (err) {
        root.innerHTML = `<div class="alert-err">${escapeHtml(err.message)}</div>`;
      }
      return;
    }

    if (state.activeTab === 'logs') {
      try {
        const agentParam = state.currentAgentId && state.currentAgentId !== 'local' ? `&agentId=${encodeURIComponent(state.currentAgentId)}` : '';
        const data = await apiFetch(`/api/agents/events?limit=150${agentParam}`);
        const merged = [
          ...(data.events || []).map((e) => ({ ...e, src: 'hub' })),
          ...(data.agentEvents || []).map((e) => ({ ...e, src: 'pc' })),
        ].sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime());

        const filtered = state.logFilter === 'all' ? merged : merged.filter((e) => (e.level || 'info') === state.logFilter);

        const card = document.createElement('section');
        card.className = 'pg-card';
        card.innerHTML = `
          <div class="pg-card-head">
            <h2 class="pg-card-title">Nhật ký sự kiện (${filtered.length}/${merged.length})</h2>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <button type="button" class="btn ${state.logFilter === 'all' ? 'btn-primary' : 'btn-ghost'} btn-xs" data-lf="all">Tất cả</button>
              <button type="button" class="btn ${state.logFilter === 'info' ? 'btn-primary' : 'btn-ghost'} btn-xs" data-lf="info">Info</button>
              <button type="button" class="btn ${state.logFilter === 'warn' ? 'btn-primary' : 'btn-ghost'} btn-xs" data-lf="warn">Warn</button>
              <button type="button" class="btn ${state.logFilter === 'error' ? 'btn-primary' : 'btn-ghost'} btn-xs" data-lf="error">Error</button>
              <button type="button" id="btn-ref-logs" class="btn btn-secondary btn-xs">↻ Tải lại</button>
            </div>
          </div>
          <div class="item-list" id="logs-list"></div>
        `;
        card.querySelectorAll('[data-lf]').forEach((b) => {
          b.addEventListener('click', () => {
            state.logFilter = b.dataset.lf;
            renderAgentsTab();
          });
        });
        card.querySelector('#btn-ref-logs').addEventListener('click', renderAgentsTab);

        const list = card.querySelector('#logs-list');
        if (!filtered.length) {
          list.innerHTML = '<div class="muted">Không có sự kiện nào phù hợp bộ lọc.</div>';
        } else {
          for (const ev of filtered.slice(0, 150)) {
            const lvl = ['info', 'warn', 'error'].includes(ev.level) ? ev.level : 'info';
            const tStr = ev.ts ? new Date(ev.ts).toLocaleString('vi-VN') : '';
            const row = document.createElement('div');
            row.className = 'log-row';
            row.innerHTML = `
              <span class="log-lvl log-lvl-${lvl}">${lvl}</span>
              <div style="flex:1;min-width:0;">
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <strong>${escapeHtml(ev.action || 'event')} ${ev.agentName ? `<span class="muted">• ${escapeHtml(ev.agentName)}</span>` : ''}</strong>
                  <span class="muted" style="font-family:var(--font-mono);font-size:11px;">${escapeHtml(tStr)}</span>
                </div>
                <div style="color:var(--text-secondary);margin-top:2px;word-break:break-word;">${escapeHtml(ev.message || '')}</div>
              </div>
            `;
            list.appendChild(row);
          }
        }
        root.innerHTML = '';
        root.appendChild(card);
      } catch (err) {
        root.innerHTML = `<div class="alert-err">${escapeHtml(err.message)}</div>`;
      }
      return;
    }

    if (state.activeTab === 'notify') {
      try {
        const [cfgRes, whRes] = await Promise.all([
          apiFetch('/api/notifications/config'),
          apiFetch('/api/notifications/webhooks').catch(() => ({ webhooks: [], deliveries: [] })),
        ]);
        const cfg = cfgRes.config || {};
        const webhooks = whRes.webhooks || [];
        const deliveries = whRes.deliveries || [];

        root.innerHTML = `
          <div class="pg-grid-2" style="align-items:start;">
            <form id="notify-form" class="pg-form">
              <section class="pg-card">
                <h2 class="pg-card-title">🚀 Push Event lên hotrogiaiphapso.info</h2>
                <p class="muted" style="margin:0;font-size:12.5px;">
                  Đẩy sự kiện trực tiếp vào <code>${escapeHtml(cfg.authApiBase || 'https://hotrogiaiphapso.info')}</code> → lưu vào <b>Live Event Monitor</b> và tự động gọi toàn bộ <b>Webhooks</b> (Discord, Slack, n8n, ntfy, Zalo Bot...) không lo bị chặn tại VN.
                </p>
                <label class="check-row">
                  <input id="nf-hotro-enabled" type="checkbox" ${cfg.hotroPushEnabled ? 'checked' : ''} />
                  <strong>Bật đẩy Push Event lên hotrogiaiphapso.info</strong>
                </label>
                <label class="field">
                  <span>Schema sự kiện</span>
                  <input id="nf-schema" type="text" value="${escapeHtml(cfg.hotroSchema || 'myai_alerts')}" placeholder="myai_alerts" />
                </label>
                <label class="field">
                  <span>Public API Key ${cfg.hasHotroApiKey ? `(đã lưu: ${escapeHtml(cfg.hotroApiKeyMasked)})` : '(trống = dùng JWT Admin)'}</span>
                  <div style="display:flex;gap:6px;">
                    <input id="nf-apikey" type="password" style="flex:1;min-width:0;" placeholder="${cfg.hasHotroApiKey ? 'Để trống nếu giữ key cũ' : 'ak_... hoặc bấm Tự tạo'}" autocomplete="off" />
                    <button type="button" id="btn-auto-key" class="btn btn-secondary btn-xs">✨ Tự tạo</button>
                  </div>
                </label>
              </section>

              <section class="pg-card">
                <h2 class="pg-card-title">🔗 Webhook trực tiếp (Tùy chọn)</h2>
                <label class="check-row">
                  <input id="nf-direct-enabled" type="checkbox" ${cfg.directWebhookEnabled ? 'checked' : ''} />
                  <strong>Gửi thêm trực tiếp tới URL Webhook riêng</strong>
                </label>
                <label class="field">
                  <span>Direct Webhook URL (Discord / Slack / ntfy / n8n)</span>
                  <input id="nf-direct-url" type="url" value="${escapeHtml(cfg.directWebhookUrl || '')}" placeholder="https://discord.com/api/webhooks/... hoặc https://ntfy.sh/..." />
                </label>
              </section>

              <section class="pg-card">
                <h2 class="pg-card-title">⚙️ Sự kiện kích hoạt</h2>
                <label class="field">
                  <span>Portal Base URL (gắn link mở lại phiên chat)</span>
                  <input id="nf-url" type="text" value="${escapeHtml(cfg.portalBaseUrl || 'https://myai.hotrogiaiphapso.info')}" />
                </label>
                <label class="check-row"><input id="nf-done" type="checkbox" ${cfg.notifyOnComplete ? 'checked' : ''} /> Báo khi tác vụ AGY chạy ẩn hoàn tất</label>
                <label class="check-row"><input id="nf-err" type="checkbox" ${cfg.notifyOnError ? 'checked' : ''} /> Báo khi tác vụ AGY gặp lỗi</label>
                <label class="check-row"><input id="nf-agent" type="checkbox" ${cfg.notifyOnAgentStatus ? 'checked' : ''} /> Báo khi PC Agent mất kết nối (&gt;15s) / kết nối lại</label>
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
                  <button type="submit" class="btn btn-primary btn-sm">💾 Lưu cấu hình</button>
                  <button type="button" id="btn-test-notify" class="btn btn-secondary btn-sm">📨 Gửi sự kiện thử</button>
                </div>
              </section>
            </form>

            <div style="display:flex;flex-direction:column;gap:14px;">
              <section class="pg-card">
                <div class="pg-card-head">
                  <h2 class="pg-card-title">🌐 Webhooks trên hotrogiaiphapso.info (${webhooks.length})</h2>
                  <a href="${escapeHtml(cfg.authApiBase || 'https://hotrogiaiphapso.info')}/dashboard/" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">Dashboard ↗</a>
                </div>
                <form id="add-wh-form" class="pg-form" style="gap:8px;">
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <input id="wh-name" type="text" required placeholder="Tên Webhook (VD: Discord MyAI)" style="flex:1;min-width:140px;padding:8px 10px;border:1px solid var(--border-strong);border-radius:9px;background:var(--bg);color:var(--text);font-size:13px;" />
                    <input id="wh-url" type="url" required placeholder="https://..." style="flex:1.6;min-width:180px;padding:8px 10px;border:1px solid var(--border-strong);border-radius:9px;background:var(--bg);color:var(--text);font-size:13px;" />
                    <button type="submit" class="btn btn-primary btn-xs">+ Thêm</button>
                  </div>
                </form>
                <div id="wh-list" class="item-list"></div>
              </section>

              <section class="pg-card">
                <h2 class="pg-card-title">📜 Nhật ký gửi Webhook gần nhất (${deliveries.length})</h2>
                <div id="deliv-list" class="item-list">
                  ${
                    deliveries.length
                      ? deliveries
                          .slice(0, 12)
                          .map((d) => {
                            const ok = Boolean(d.success);
                            const tStr = d.created_at ? new Date(d.created_at).toLocaleString('vi-VN') : '';
                            return `
                              <div class="log-row">
                                <span class="log-lvl ${ok ? 'log-lvl-info' : 'log-lvl-error'}">${ok ? (d.status_code || 'OK') : (d.status_code || 'ERR')}</span>
                                <div style="flex:1;min-width:0;">
                                  <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                                    <strong>${escapeHtml(d.name || 'Webhook')} <span class="muted">• ${escapeHtml(d.schema || d.event || '')}</span></strong>
                                    <span class="muted" style="font-size:11px;font-family:var(--font-mono);">${escapeHtml(tStr)}</span>
                                  </div>
                                  <div class="muted" style="font-size:11.5px;${d.error ? 'color:var(--red-text);' : ''}">${escapeHtml(d.error || `${d.duration_ms || 0}ms`)}</div>
                                </div>
                              </div>
                            `;
                          })
                          .join('')
                      : '<div class="muted">Chưa có lượt gửi Webhook nào.</div>'
                  }
                </div>
              </section>
            </div>
          </div>
        `;

        const form = root.querySelector('#notify-form');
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
            const k = form.querySelector('#nf-apikey').value.trim();
            if (k) payload.hotroApiKey = k;
            await apiFetch('/api/notifications/config', { method: 'PUT', body: payload });
            showToast('Đã lưu cấu hình thông báo!', 'success');
            await renderAgentsTab();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });

        form.querySelector('#btn-auto-key').addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'Đang tạo...';
          try {
            const schema = form.querySelector('#nf-schema').value.trim() || 'myai_alerts';
            await apiFetch('/api/notifications/auto-key', { method: 'POST', body: { schema } });
            showToast(`Đã tự tạo & lưu Public API Key cho schema ${schema}!`, 'success');
            await renderAgentsTab();
          } catch (err) {
            showToast('Lỗi tạo key: ' + err.message, 'error');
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
            if (res.results?.hotro) parts.push(res.results.hotro.sent ? `hotrogiaiphapso.info: OK` : `hotro lỗi: ${res.results.hotro.error}`);
            if (res.results?.direct) parts.push(res.results.direct.sent ? 'Direct Webhook: OK' : `Direct lỗi: ${res.results.direct.error}`);
            showToast('Đã gửi thử: ' + parts.join(' | '), 'success');
            setTimeout(() => renderAgentsTab(), 600);
          } catch (err) {
            showToast('Lỗi gửi thử: ' + err.message, 'error');
          }
        });

        root.querySelector('#add-wh-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = root.querySelector('#wh-name').value.trim();
          const url = root.querySelector('#wh-url').value.trim();
          const schema = form.querySelector('#nf-schema').value.trim() || 'myai_alerts';
          try {
            await apiFetch('/api/notifications/webhooks', { method: 'POST', body: { name, url, schemas: [schema] } });
            showToast(`Đã thêm Webhook "${name}"!`, 'success');
            await renderAgentsTab();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });

        const whList = root.querySelector('#wh-list');
        if (!webhooks.length) {
          whList.innerHTML = '<div class="muted">Chưa có Webhook nào. Hãy thêm URL Discord / Slack / ntfy / n8n ở trên.</div>';
        } else {
          for (const wh of webhooks) {
            const schemaLabel = Array.isArray(wh.schemas) && wh.schemas.length ? wh.schemas.join(', ') : 'tất cả schema';
            const statusText = wh.last_status != null ? `HTTP ${wh.last_status} (${wh.last_success ? 'OK' : 'Lỗi'})` : 'Chưa chạy';
            const row = document.createElement('div');
            row.className = 'item-card';
            row.innerHTML = `
              <div class="item-info">
                <div class="item-title">
                  <span>${wh.type === 'telegram' ? '✈️' : '🔗'} ${escapeHtml(wh.name)}</span>
                  <span class="pill ${wh.enabled ? 'pill-green' : 'pill-muted'}">${wh.enabled ? 'Bật' : 'Tắt'}</span>
                </div>
                <div class="item-sub">${escapeHtml(wh.url || wh.telegram_chat_id || '')}</div>
                <div class="item-sub">Schema: ${escapeHtml(schemaLabel)} • ${escapeHtml(statusText)}</div>
              </div>
              <div class="item-actions">
                <button type="button" class="btn btn-secondary btn-xs btn-wh-test">Test</button>
                <button type="button" class="btn btn-ghost btn-xs btn-wh-toggle">${wh.enabled ? 'Tắt' : 'Bật'}</button>
                <button type="button" class="btn btn-danger btn-xs btn-wh-del">Xóa</button>
              </div>
            `;
            row.querySelector('.btn-wh-test').addEventListener('click', async () => {
              try {
                await apiFetch(`/api/notifications/webhooks/${encodeURIComponent(wh.id)}/test`, { method: 'POST' });
                showToast(`Test Webhook "${wh.name}" thành công!`, 'success');
                await renderAgentsTab();
              } catch (err) {
                showToast(`Test thất bại: ${err.message}`, 'error');
              }
            });
            row.querySelector('.btn-wh-toggle').addEventListener('click', async () => {
              try {
                await apiFetch(`/api/notifications/webhooks/${encodeURIComponent(wh.id)}`, { method: 'PATCH', body: { enabled: !wh.enabled } });
                await renderAgentsTab();
              } catch (err) {
                showToast(err.message, 'error');
              }
            });
            row.querySelector('.btn-wh-del').addEventListener('click', async () => {
              if (!confirm(`Xóa Webhook "${wh.name}"?`)) return;
              try {
                await apiFetch(`/api/notifications/webhooks/${encodeURIComponent(wh.id)}`, { method: 'DELETE' });
                showToast('Đã xóa Webhook', 'info');
                await renderAgentsTab();
              } catch (err) {
                showToast(err.message, 'error');
              }
            });
            whList.appendChild(row);
          }
        }
      } catch (err) {
        root.innerHTML = `<div class="alert-err">${escapeHtml(err.message)}</div>`;
      }
    }
  }

  // ============================================================
  // PAGE 3: /prompts — Quick Prompts Studio (Add, Edit, Delete, Run)
  // ============================================================

  async function loadAndRenderPrompts() {
    const listEl = $('prompts-list');
    if (!listEl) return;
    try {
      const data = await apiFetch('/api/preferences');
      state.quickPrompts = data.quickPrompts || [];
      renderPromptsList();
    } catch (err) {
      listEl.innerHTML = `<div class="alert-err">${escapeHtml(err.message)}</div>`;
    }
  }

  function resetPromptForm() {
    $('pf-edit-idx').value = '-1';
    $('pf-label').value = '';
    $('pf-prompt').value = '';
    $('prompt-form-heading').textContent = '+ Thêm tác vụ nhanh mới';
    $('pf-cancel').classList.add('hidden');
  }

  function renderPromptsList() {
    const listEl = $('prompts-list');
    const titleEl = $('prompts-count-title');
    if (titleEl) titleEl.textContent = `Danh sách hiện có (${state.quickPrompts.length})`;
    listEl.innerHTML = '';

    if (!state.quickPrompts.length) {
      listEl.innerHTML = '<div class="muted">Chưa có tác vụ nhanh nào. Hãy thêm một mẫu lệnh ở khung bên cạnh!</div>';
      return;
    }

    state.quickPrompts.forEach((qp, idx) => {
      const row = document.createElement('div');
      row.className = 'item-card';
      row.innerHTML = `
        <div class="item-info">
          <div class="item-title">⚡ ${escapeHtml(qp.label)}</div>
          <div class="item-sub" style="font-family:inherit;white-space:pre-wrap;">${escapeHtml(qp.prompt)}</div>
        </div>
        <div class="item-actions">
          <button type="button" class="btn btn-primary btn-xs btn-run-qp">▶ Chạy</button>
          <button type="button" class="btn btn-secondary btn-xs btn-edit-qp">✎ Sửa</button>
          <button type="button" class="btn btn-danger btn-xs btn-del-qp">Xóa</button>
        </div>
      `;
      row.querySelector('.btn-run-qp').addEventListener('click', () => {
        const p = new URLSearchParams();
        if (state.currentAgentId) p.set('agent', state.currentAgentId);
        p.set('prompt', qp.prompt);
        window.location.href = `/?${p.toString()}`;
      });
      row.querySelector('.btn-edit-qp').addEventListener('click', () => {
        $('pf-edit-idx').value = String(idx);
        $('pf-label').value = qp.label;
        $('pf-prompt').value = qp.prompt;
        $('prompt-form-heading').textContent = `✎ Đang sửa: ${qp.label}`;
        $('pf-cancel').classList.remove('hidden');
        $('pf-label').focus();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      row.querySelector('.btn-del-qp').addEventListener('click', async () => {
        if (!confirm(`Xóa tác vụ nhanh "${qp.label}"?`)) return;
        const next = state.quickPrompts.filter((_, i) => i !== idx);
        try {
          const res = await apiFetch('/api/preferences', { method: 'PUT', body: { quickPrompts: next } });
          state.quickPrompts = res.quickPrompts || next;
          resetPromptForm();
          renderPromptsList();
          showToast('Đã xóa tác vụ nhanh', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      listEl.appendChild(row);
    });
  }

  function setPromptsSubTab(tab) {
    state.promptsTab = tab === 'cron' ? 'cron' : 'quick';
    document.querySelectorAll('.sub-tab[data-ptab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.ptab === state.promptsTab);
    });
    $('ptab-quick')?.classList.toggle('hidden', state.promptsTab !== 'quick');
    $('ptab-cron')?.classList.toggle('hidden', state.promptsTab !== 'cron');
    if (state.promptsTab === 'cron') {
      populateCronAgentSelect();
      loadAndRenderSchedules();
    }
  }

  function populateCronAgentSelect() {
    const sel = $('cf-agent');
    if (!sel) return;
    sel.innerHTML = state.agents
      .map(
        (a) =>
          `<option value="${escapeHtml(a.id)}" ${a.id === state.currentAgentId ? 'selected' : ''}>${a.online ? '🟢' : '⚪'} ${platformIcon(a.platform, a.isLocal)} ${escapeHtml(a.name)}</option>`
      )
      .join('');
  }

  async function loadAndRenderSchedules() {
    const listEl = $('cron-list');
    if (!listEl) return;
    try {
      const data = await apiFetch('/api/schedules');
      state.schedules = data.schedules || [];
      renderSchedulesList();
    } catch (err) {
      listEl.innerHTML = `<div class="alert-err">${escapeHtml(err.message)}</div>`;
    }
  }

  function formatScheduleRule(s) {
    if (s.scheduleType === 'daily') return `Hằng ngày lúc ${s.dailyTime || '07:00'}`;
    if (s.scheduleType === 'interval') return `Mỗi ${s.intervalMinutes || 60} phút`;
    return `Cron: ${s.cronExpr}`;
  }

  function renderSchedulesList() {
    const listEl = $('cron-list');
    const titleEl = $('cron-count-title');
    if (!listEl) return;
    if (titleEl) titleEl.textContent = `Lịch đang cấu hình (${state.schedules.length})`;
    listEl.innerHTML = '';

    if (!state.schedules.length) {
      listEl.innerHTML = '<div class="muted">Chưa có lịch chạy tự động nào. Hãy tạo lịch ở biểu mẫu bên trái!</div>';
      return;
    }

    for (const s of state.schedules) {
      const agentObj = state.agents.find((a) => a.id === s.agentId);
      const agentLabel = agentObj ? agentObj.name : s.agentId;
      const stPill =
        s.lastStatus === 'running'
          ? '<span class="pill pill-blue">● Đang chạy</span>'
          : s.lastStatus === 'success'
            ? '<span class="pill pill-green">✓ Thành công</span>'
            : s.lastStatus === 'error'
              ? '<span class="pill pill-amber">⚠ Lỗi</span>'
              : '';
      const row = document.createElement('div');
      row.className = 'item-card';
      row.innerHTML = `
        <div class="item-info">
          <div class="item-title">
            <span>⏰ ${escapeHtml(s.name)}</span>
            <span class="pill ${s.enabled ? 'pill-green' : 'pill-muted'}">${s.enabled ? 'Đang bật' : 'Tạm tắt'}</span>
            ${stPill}
          </div>
          <div class="item-sub"><strong>${escapeHtml(formatScheduleRule(s))}</strong> • Máy: ${escapeHtml(agentLabel)}${s.cwd ? ` • CWD: ${escapeHtml(s.cwd)}` : ''}</div>
          <div class="item-sub" style="font-family:inherit;white-space:pre-wrap;">${escapeHtml(s.prompt)}</div>
          ${s.lastRunAt ? `<div class="item-sub">Chạy gần nhất: ${timeAgo(s.lastRunAt)}${s.lastError ? ` • <span style="color:var(--red-text);">${escapeHtml(s.lastError)}</span>` : ''}</div>` : ''}
          ${s.lastConversationId ? `<div class="item-sub"><a href="/c/${encodeURIComponent(s.lastConversationId)}?agent=${encodeURIComponent(s.agentId)}" style="color:var(--primary);text-decoration:none;font-weight:600;">↗ Xem hội thoại kết quả gần nhất</a></div>` : ''}
        </div>
        <div class="item-actions">
          <button type="button" class="btn btn-primary btn-xs btn-cron-run">▶ Chạy ngay</button>
          <button type="button" class="btn btn-secondary btn-xs btn-cron-toggle">${s.enabled ? 'Tắt' : 'Bật'}</button>
          <button type="button" class="btn btn-danger btn-xs btn-cron-del">Xóa</button>
        </div>
      `;
      row.querySelector('.btn-cron-run').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          await apiFetch(`/api/schedules/${encodeURIComponent(s.id)}/run`, { method: 'POST' });
          showToast(`Đã kích hoạt chạy ngay lịch "${s.name}"!`, 'success');
          await loadAndRenderSchedules();
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
      row.querySelector('.btn-cron-toggle').addEventListener('click', async () => {
        try {
          await apiFetch(`/api/schedules/${encodeURIComponent(s.id)}`, { method: 'PATCH', body: { enabled: !s.enabled } });
          await loadAndRenderSchedules();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      row.querySelector('.btn-cron-del').addEventListener('click', async () => {
        if (!confirm(`Xóa lịch tự động "${s.name}"?`)) return;
        try {
          await apiFetch(`/api/schedules/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
          showToast('Đã xóa lịch tự động', 'info');
          await loadAndRenderSchedules();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      listEl.appendChild(row);
    }
  }

  // ============================================================
  // Common Event Listeners & Boot
  // ============================================================

  $('btn-pg-theme')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(cur === 'light' ? 'dark' : 'light');
  });

  $('pg-agent-select')?.addEventListener('change', () => {
    state.currentAgentId = $('pg-agent-select').value;
    localStorage.setItem(STORAGE_AGENT_KEY, state.currentAgentId);
    syncNavLinks();
    if (pageType === 'server') renderServerPage();
    else if (pageType === 'agents') renderAgentsTab();
  });

  if (pageType === 'server') {
    $('btn-srv-refresh')?.addEventListener('click', renderServerPage);
    $('btn-srv-restart-pm2')?.addEventListener('click', async (e) => {
      if (!confirm('Khởi động lại dịch vụ Web Portal (pm2 restart myai-agy) trên máy chủ trung tâm?')) return;
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await apiFetch('/api/system/exec', {
          method: 'POST',
          headers: { 'X-Agent-Id': 'local' },
          body: { command: 'pm2 restart myai-agy' },
        });
        showToast('Đang khởi động lại myai-agy (PM2)...', 'success');
        setTimeout(() => renderServerPage(), 2200);
      } catch (err) {
        showToast('Lỗi restart PM2: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
    $('btn-srv-sync')?.addEventListener('click', async () => {
      try {
        const res = await apiFetch('/api/sync/pull', { method: 'POST' });
        showToast(`Đã đồng bộ ${res.synced || 0} bản ghi từ hotrogiaiphapso.info`, 'success');
        await renderServerPage();
      } catch (err) {
        showToast('Lỗi đồng bộ: ' + err.message, 'error');
      }
    });
  }

  if (pageType === 'agents') {
    document.querySelectorAll('.sub-tab[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setAgentsTab(btn.dataset.tab, true));
    });
  }

  if (pageType === 'prompts') {
    document.querySelectorAll('.sub-tab[data-ptab]').forEach((btn) => {
      btn.addEventListener('click', () => setPromptsSubTab(btn.dataset.ptab));
    });
    $('cf-type')?.addEventListener('change', () => {
      const t = $('cf-type').value;
      $('cf-daily-wrap')?.classList.toggle('hidden', t !== 'daily');
      $('cf-interval-wrap')?.classList.toggle('hidden', t !== 'interval');
      $('cf-cron-wrap')?.classList.toggle('hidden', t !== 'cron');
    });
    $('btn-ref-cron')?.addEventListener('click', loadAndRenderSchedules);
    $('cron-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/schedules', {
          method: 'POST',
          body: {
            name: $('cf-name').value.trim(),
            agentId: $('cf-agent').value,
            scheduleType: $('cf-type').value,
            dailyTime: $('cf-daily').value,
            intervalMinutes: Number($('cf-interval').value || 60),
            cronExpr: $('cf-cron').value.trim(),
            cwd: $('cf-cwd').value.trim(),
            prompt: $('cf-prompt').value.trim(),
            notifyOnFinish: $('cf-notify').checked,
          },
        });
        $('cf-name').value = '';
        $('cf-prompt').value = '';
        showToast('Đã tạo lịch chạy AGY tự động!', 'success');
        await loadAndRenderSchedules();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('pf-cancel')?.addEventListener('click', resetPromptForm);
    $('prompt-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const idx = Number($('pf-edit-idx').value);
      const label = $('pf-label').value.trim();
      const prompt = $('pf-prompt').value.trim();
      if (!label || !prompt) return;

      const next = state.quickPrompts.slice();
      if (idx >= 0 && idx < next.length) {
        next[idx] = { ...next[idx], label, prompt };
      } else {
        next.push({ id: `qp-${Date.now()}`, label, prompt });
      }
      try {
        const res = await apiFetch('/api/preferences', { method: 'PUT', body: { quickPrompts: next } });
        state.quickPrompts = res.quickPrompts || next;
        resetPromptForm();
        renderPromptsList();
        showToast(idx >= 0 ? 'Đã cập nhật & đồng bộ tác vụ nhanh!' : 'Đã thêm & đồng bộ tác vụ nhanh!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  async function boot() {
    applyTheme(localStorage.getItem(STORAGE_THEME_KEY) || 'light');
    if (!state.token) {
      window.location.href = '/';
      return;
    }
    const qp = new URLSearchParams(window.location.search);
    const paramAgent = qp.get('agent') || '';
    const paramTab = qp.get('tab') || (window.location.pathname.startsWith('/notifications') ? 'notify' : 'agents');

    try {
      const me = await apiFetch('/api/auth/me');
      state.user = me.user;
      state.isAdmin = Boolean(me.isAdmin);

      // Hide admin-only UI elements for regular user accounts
      if (!state.isAdmin) {
        document.querySelectorAll('a[href="/p2psync"]').forEach((el) => el.classList.add('hidden'));
        document.querySelectorAll('.sub-tab[data-tab="notify"]').forEach((el) => el.classList.add('hidden'));
        $('btn-srv-restart-pm2')?.classList.add('hidden');
      }

      await loadAgents(paramAgent);

      if (pageType === 'server') {
        await renderServerPage();
      } else if (pageType === 'agents') {
        setAgentsTab(paramTab, false);
      } else if (pageType === 'prompts') {
        populateCronAgentSelect();
        if (qp.get('tab') === 'cron') setPromptsSubTab('cron');
        await Promise.all([loadAndRenderPrompts(), loadAndRenderSchedules()]);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  boot();
})();
