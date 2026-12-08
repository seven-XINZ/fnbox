/* fnbox 应用外壳与路由 */
(function () {
  const $ = (s) => document.querySelector(s);
  let CSRF = '';
  let current = null;
  let cleanup = null;
  let stream = null;
  const streamHandlers = new Map();
  const state = { session: null, page: 'dashboard', lastDash: null };

  const PAGES = {
    dashboard: ['仪表盘', '整机状态、资源水位、告警与快捷入口'],
    guide: ['联动引导', '逐项检查登录、纳管、安装与配置，并提供直达入口'],
    map: ['IP 访问地图', '离线底图、OpenResty 访问日志、实时气泡与拦截视图'],
    monitor: ['系统监控', 'CPU / 内存 / 负载 / 进程 / 磁盘 IO 实时采样'],
    storage: ['存储与硬盘', '存储空间、块设备、SMART 健康与 TRIM'],
    docker: ['Docker', '容器、镜像、网络、数据卷与日志'],
    apps: ['应用中心', 'fnOS 已装应用、原生系统入口与一键容器部署'],
    media: ['媒体中心', '媒体、下载、索引与自动化组件选配，媒体库创建、扫描与飞牛影视连接'],
    medialib: ['媒体库', '链路诊断、目录骨架、命名审计、源探测与库存刷新'],
    ops: ['站点运维', '站点、证书、数据库、运行环境、编排模板与安全报表'],
    files: ['文件管理', '浏览、上传、下载、预览、搜索（受授权目录约束）'],
    users: ['用户与权限', 'fnOS 账号、用户组与当前身份'],
    network: ['网络', '网卡、地址、路由、DNS、监听端口与连通性'],
    logs: ['日志', '应用日志与系统日志实时跟随'],
    tasks: ['计划任务', 'Cron 定时执行，支持手动触发与输出留存'],
    backups: ['备份同步', 'rsync 任务、执行状态与历史记录'],
    guard: ['防护名单', '飞牛原生 IP 允许 / 封禁名单，支持批量新增、删除与预演'],
    alerts: ['告警中心', '阈值规则、事件时间线与通知 Webhook'],
    audit: ['审计', '所有写操作 append-only 记录，按天 JSONL 导出'],
    access: ['接入与令牌', 'API Token、MCP、Webhook 与调用统计（仅管理员）'],
    terminal: ['终端', '受控 PTY、多皮肤与终端 AI（admin only）'],
    ai: ['AI 管家', '多模型 API、加密 Key、只读接管与终端 AI'],
    settings: ['设置', '访问权限、fnOS 连接、授权目录、通知与关于'],
  };

  function api(path, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    if (state.session && state.session.role === 'viewer' && method !== 'GET') {
      return Promise.reject(Object.assign(new Error('当前为只读账号，无法执行写操作'), { code: 'READONLY' }));
    }
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    if (CSRF) headers['X-CSRF-Token'] = CSRF;
    const cfg = Object.assign({ credentials: 'same-origin' }, opts, { headers });
    return fetch(FB.url(path), cfg).then(async (r) => {
      if (r.status === 401) {
        location.href = FB.url('/login');
        throw new Error('未登录');
      }
      let data = {};
      try { data = await r.json(); } catch (e) {}
      if (!r.ok || data.ok === false) {
        const err = new Error((data && data.error) || `请求失败 (${r.status})`);
        err.code = (data && data.code) || `HTTP_${r.status}`;
        err.status = r.status;
        throw err;
      }
      return data;
    });
  }

  function upload(path, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', FB.url(path) + (path.includes('?') ? '&' : '?') + 'name=' + encodeURIComponent(file.name));
      xhr.setRequestHeader('X-CSRF-Token', CSRF);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        let d = {};
        try { d = JSON.parse(xhr.responseText); } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300 && d.ok !== false) resolve(d);
        else {
          const err = new Error((d && d.error) || `上传失败 (${xhr.status})`);
          err.code = (d && d.code) || `HTTP_${xhr.status}`;
          err.status = xhr.status;
          reject(err);
        }
      };
      xhr.onerror = () => reject(new Error('网络错误'));
      xhr.send(file);
    });
  }

  function applyUi(ui) {
    ui = ui || {};
    document.documentElement.dataset.theme = ['dark','light','custom'].includes(ui.theme) ? ui.theme : 'dark';
    if (ui.accent) { document.documentElement.style.setProperty('--accent', ui.accent); document.documentElement.style.setProperty('--accent-user', ui.accent); }
    const bg = typeof ui.background === 'string' && ui.background.startsWith('data:image/') ? `url("${ui.background}")` : 'none';
    document.documentElement.style.setProperty('--bg-image', bg);
    document.documentElement.style.setProperty('--bg-opacity', String(Number(ui.backgroundOpacity || 0.28)));
  }

  /* ---------------- 顶栏与导航 ---------------- */
  function navPanel(group) { return group ? group.nextElementSibling : null; }

  function setGroupExpanded(group, expanded) {
    const panel = navPanel(group);
    if (!panel || !panel.classList.contains('nav-group-items')) return;
    group.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    panel.hidden = !expanded;
  }

  function navCollapsed() {
    try { const v = JSON.parse(localStorage.getItem('fnbox.nav.collapsed') || '[]'); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); }
  }

  function saveNavCollapsed(set) {
    try { localStorage.setItem('fnbox.nav.collapsed', JSON.stringify([...set])); } catch {}
  }

  let navFilterQuery = '';
  function applyNavFilter() {
    const q = navFilterQuery.trim().toLowerCase();
    document.querySelectorAll('.nav-group').forEach((g) => {
      const panel = navPanel(g);
      if (!panel) return;
      const items = [...panel.querySelectorAll('.nav-item')];
      let visible = 0;
      items.forEach((n) => {
        const allowed = n.dataset.allowed !== '0';
        const label = String(n.textContent || '').toLowerCase();
        const page = String(n.dataset.page || '').toLowerCase();
        const hit = !q || label.includes(q) || page.includes(q);
        const show = allowed && hit;
        n.style.display = show ? '' : 'none';
        if (show) visible++;
      });
      g.style.display = visible ? '' : 'none';
      panel.style.display = visible ? '' : 'none';
      const count = g.querySelector('.nav-group-n');
      if (count) count.textContent = String(visible);
      if (visible) setGroupExpanded(g, q ? true : !navCollapsed().has(g.dataset.group));
    });
    const foot = document.querySelector('#nav-settings');
    if (foot) {
      const allowed = foot.dataset.allowed !== '0';
      const hit = !q || String(foot.textContent || '').toLowerCase().includes(q);
      foot.style.display = allowed && hit ? '' : 'none';
    }
    ensureActiveGroup();
  }

  function ensureActiveGroup() {
    const active = document.querySelector('.nav-item.active');
    if (!active || active.style.display === 'none') return;
    const panel = active.closest('.nav-group-items');
    if (!panel) return;
    const group = panel.previousElementSibling;
    if (!group || !group.classList.contains('nav-group') || group.style.display === 'none') return;
    if (panel.hidden) setGroupExpanded(group, true);
  }

  function paintNav() {
    document.querySelectorAll('.nav-item').forEach((n) => {
      const page = n.dataset.page;
      const active = page === state.page;
      n.classList.toggle('active', active);
      if (active) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current');
      const ico = n.querySelector('.ico');
      if (ico && !ico.dataset.filled) {
        ico.innerHTML = FB.icon(page, 17);
        ico.dataset.filled = '1';
      }
    });
    ensureActiveGroup();
    try { document.querySelector('.nav-item.active')?.scrollIntoView({ block: 'nearest' }); } catch {}
  }

  function setHeader(page) {
    const meta = PAGES[page] || [page, ''];
    $('#page-title').textContent = meta[0];
    $('#page-sub').textContent = meta[1];
    document.title = `${meta[0]} · fnbox`;
  }

  function updatePills(dash) {
    if (!dash) return;
    $('#pill-host').innerHTML = `${FB.icon('cpu', 13)}<b>${FB.esc(dash.system.hostname)}</b>`;
    $('#pill-uptime').innerHTML = `${FB.icon('clock', 13)}<b>${FB.esc(FB.dur(dash.system.uptime))}</b>`;
    const cpu = dash.metrics.cpu.pct;
    $('#pill-cpu').innerHTML = `${FB.icon('monitor', 13)}<b style="color:${cpu >= 80 ? 'var(--red)' : cpu >= 50 ? 'var(--amber)' : 'var(--green)'}">${cpu}%</b>`;
    const tmCpu = $('#tm-cpu');
    if (tmCpu) tmCpu.innerHTML = `CPU <b style="margin-left:auto;color:${cpu >= 80 ? 'var(--red)' : cpu >= 50 ? 'var(--amber)' : 'var(--green)'}">${cpu}%</b>`;
    const tmHost = $('#tm-host');
    if (tmHost) tmHost.innerHTML = `主机 <b style="margin-left:auto">${FB.esc(dash.system.hostname)}</b>`;
    const tmUp = $('#tm-uptime');
    if (tmUp) tmUp.innerHTML = `运行 <b style="margin-left:auto">${FB.esc(FB.dur(dash.system.uptime))}</b>`;
    $('#foot-ver').textContent = 'v' + (state.session ? state.session.version : '1.0.0');
    $('#foot-host').textContent = dash.system.hostname;
    const unread = dash.alerts ? dash.alerts.unread : 0;
    const dot = $('#nav-alert-dot');
    dot.textContent = unread > 99 ? '99+' : unread;
    dot.classList.toggle('show', unread > 0);
    state.lastDash = dash;
    if (current && current.onDash) { try { current.onDash(dash); } catch (e) {} }
  }

  function onStream(topic, fn) {
    const set = streamHandlers.get(topic) || new Set();
    set.add(fn);
    streamHandlers.set(topic, set);
    return () => { set.delete(fn); if (!set.size) streamHandlers.delete(topic); };
  }

  function emitStream(topic, data) {
    const set = streamHandlers.get(topic);
    if (set) for (const fn of [...set]) { try { fn(data); } catch (e) {} }
  }

  function connectStream() {
    if (stream) { try { stream.close(); } catch {} }
    stream = new EventSource(FB.url('/api/stream'));
    stream.addEventListener('dashboard', (e) => { try { const d = JSON.parse(e.data); updatePills(d); emitStream('dashboard', d); } catch {} });
    stream.addEventListener('metrics', (e) => { try { emitStream('metrics', JSON.parse(e.data)); } catch {} });
    stream.addEventListener('change', (e) => { try { const d = JSON.parse(e.data); emitStream('change', d); } catch {} });
    stream.addEventListener('job', (e) => { try { emitStream('job', JSON.parse(e.data)); } catch {} });
    stream.addEventListener('hello', () => { emitStream('hello', {}); });
    stream.onerror = () => { /* EventSource 自动重连，不做整页刷新 */ };
  }

  /* ---------------- 路由 ---------------- */
  function wrapTables(root) {
    (root || document).querySelectorAll('table').forEach((t) => {
      if (t.closest('.table-wrap') || t.closest('.wz-table-wrap') || t.classList.contains('no-wrap')) return;
      const w = document.createElement('div');
      w.className = 'table-wrap';
      t.parentNode.insertBefore(w, t);
      w.appendChild(t);
    });
  }

  function parseHash() {
    const raw = String(location.hash || '').replace(/^#\//, '');
    const [pagePart, ...anchorParts] = raw.split('#');
    return { page: pagePart, anchor: anchorParts.join('#') };
  }

  function anchorNode(anchor) {
    const clean = String(anchor || '').replace(/^#/, '');
    if (!clean) return null;
    try {
      return document.querySelector(`[data-anchor="${clean.replace(/"/g, '\\"')}"]`) || document.getElementById(clean);
    } catch {
      return null;
    }
  }

  function flashAnchor(anchor, timeout = 3000) {
    const clean = String(anchor || '').replace(/^#/, '');
    if (!clean) return Promise.resolve(false);
    return new Promise((resolve) => {
      const started = Date.now();
      const reveal = () => {
        const el = anchorNode(clean);
        if (!el) return false;
        if (el.closest('.drawer') || el.closest('.modal')) return false;
        const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
        el.classList.add('flash');
        setTimeout(() => el.classList.remove('flash'), 2000);
        resolve(true);
        return true;
      };
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (reveal()) return;
        let stopped = false;
        const stop = () => { stopped = true; obs.disconnect(); };
        const obs = new MutationObserver(() => { if (reveal()) stop(); });
        obs.observe($('#view') || document.body, { childList: true, subtree: true });
        const tick = () => {
          if (stopped) return;
          if (reveal()) { stop(); return; }
          if (Date.now() - started > timeout) {
            stop();
            FB.toast('目标未就绪', 'warn', 4000);
            resolve(false);
            return;
          }
          setTimeout(tick, 250);
        };
        setTimeout(tick, 250);
      }));
    });
  }

  async function goto(path, anchor = '') {
    let page = String(path || '').replace(/^#\//, '').replace(/^\//, '').split(/[?#]/)[0];
    const hash = String(anchor || '').replace(/^#/, '');
    if (!PAGES[page]) page = 'dashboard';
    const url = '#/' + page + (hash ? '#' + hash : '');
    try { history.pushState({ page, anchor: hash }, '', url); } catch {}
    if (page !== state.page) await go(page, false);
    else paintNav();
    if (hash) await flashAnchor(hash);
    return true;
  }

  async function go(page, push) {
    if (!PAGES[page]) page = 'dashboard';
    if (cleanup) { try { cleanup(); } catch (e) {} cleanup = null; }
    state.page = page;
    paintNav();
    setHeader(page);
    if (push !== false) {
      try { history.replaceState(null, '', '#/' + page); } catch (e) {}
    }
    const host = $('#view');
    host.innerHTML = `<div class="empty"><div class="icon spin">${FB.icon('refresh', 26)}</div><h4>加载中…</h4></div>`;
    const mod = window.FNBOX_MODULES && window.FNBOX_MODULES[page];
    if (!mod) {
      host.innerHTML = FB.empty('info', '模块未加载', '页面脚本缺失，请刷新');
      return;
    }
    current = mod;
    try {
      cleanup = await mod.mount(host, { api, state, dash: state.lastDash });
    } catch (e) {
      host.innerHTML = FB.empty('warning', '加载失败', FB.esc(e.message));
    }
    wrapTables(host);
    window.scrollTo(0, 0);
  }

  /* ---------------- 初始化 ---------------- */
  async function init() {
    const qs = new URLSearchParams(location.search);
    const legacy = qs.get('page');
    const { page: hashPage } = parseHash();
    let page = PAGES[legacy] ? legacy : PAGES[hashPage] ? hashPage : 'dashboard';
    try {
      const s = await api('/api/session');
      state.session = s;
      CSRF = s.csrf || '';
      if (!s.loggedIn) { location.href = FB.url('/login'); return; }
      $('#foot-ver').textContent = 'v' + s.version;
      const roleLabel = s.roleLabel || (s.role === 'admin' ? '管理员' : s.role === 'operator' ? '运维' : '只读');
      const roleEl = $('#pill-role');
      if (roleEl) {
        roleEl.innerHTML = FB.icon(s.role === 'admin' ? 'shield' : 'lock', 13) + '<b>' + FB.esc(roleLabel) + '</b>';
        const tmRole = $('#tm-role');
        if (tmRole) tmRole.innerHTML = '身份 <b style="margin-left:auto">' + FB.esc(roleLabel) + '</b>';
        roleEl.title = s.user ? (s.source === 'fnos' ? 'fnOS 账号：' + s.user : '本机账号：' + s.user) : '登录身份';
      }
      const allowed = new Set((s.nav || []).map((x) => x.id));
      document.querySelectorAll('.nav-item').forEach((n) => {
        n.dataset.allowed = allowed.has(n.dataset.page) ? '1' : '0';
        n.style.display = allowed.has(n.dataset.page) ? '' : 'none';
      });
      document.querySelectorAll('.nav-group').forEach((g) => {
        const panel = navPanel(g);
        if (!panel) return;
        const visible = [...panel.querySelectorAll('.nav-item')].filter((n) => n.style.display !== 'none');
        g.style.display = visible.length ? '' : 'none';
        panel.style.display = visible.length ? '' : 'none';
        const count = g.querySelector('.nav-group-n');
        if (count) count.textContent = String(visible.length);
      });
      const footerSettings = document.querySelector('#nav-settings');
      if (footerSettings) {
        footerSettings.dataset.allowed = allowed.has('settings') ? '1' : '0';
        footerSettings.style.display = allowed.has('settings') ? '' : 'none';
      }
      if (!allowed.has(page)) {
        page = 'dashboard';
        if (s.loggedIn) setTimeout(() => FB.toast('当前账号无权访问该页，已回到仪表盘', 'warn', 5000), 100);
      }
      const collapsed = navCollapsed();
      document.querySelectorAll('.nav-group').forEach((g) => {
        if (g.style.display === 'none') return;
        setGroupExpanded(g, !collapsed.has(g.dataset.group));
        g.addEventListener('click', () => {
          const wasOpen = g.getAttribute('aria-expanded') === 'true';
          setGroupExpanded(g, !wasOpen);
          const set = navCollapsed();
          if (wasOpen) set.add(g.dataset.group); else set.delete(g.dataset.group);
          saveNavCollapsed(set);
        });
      });
      applyNavFilter();
      document.title = 'fnbox';
      const ui = s.ui || {};
      applyUi(ui);
      api('/api/settings').then((r) => applyUi(r.settings || {})).catch(() => {});
    } catch (e) {
      location.href = FB.url('/login');
      return;
    }

    document.querySelectorAll('.nav-item').forEach((n) => {
      n.addEventListener('click', () => {
        $('#sidebar').classList.remove('open');
        go(n.dataset.page, true);
      });
    });
    $('#menu-btn').innerHTML = FB.icon('menu', 18);
    const searchIco = $('#nav-search-ico'); if (searchIco) searchIco.innerHTML = FB.icon('search', 14);
    const clearIco = $('#nav-filter-clear .ico'); if (clearIco) clearIco.innerHTML = FB.icon('close', 12);
    const closeIco = $('#nav-close .ico'); if (closeIco) closeIco.innerHTML = FB.icon('close', 18);
    $('#btn-refresh').innerHTML = FB.icon('refresh', 17);
    $('#btn-logout').innerHTML = FB.icon('logout', 17);
    $('#btn-refresh').addEventListener('click', async () => {
      try { updatePills(await api('/api/dashboard')); } catch (e) {}
      if (current && current.refresh) await current.refresh();
      FB.toast('已刷新', 'info', 1600);
    });
    $('#btn-logout').addEventListener('click', async () => {
      try { await api('/api/logout', { method: 'POST' }); } catch (e) {}
      location.href = FB.url('/login');
    });
    const setSidebar = (open) => {
      $('#sidebar').classList.toggle('open', open);
      $('#sidebar-mask').classList.toggle('show', open);
      document.body.classList.toggle('sidebar-open', open);
    };
    $('#menu-btn').addEventListener('click', () => setSidebar(!$('#sidebar').classList.contains('open')));
    $('#nav-close')?.addEventListener('click', () => setSidebar(false));
    const navFilter = $('#nav-filter');
    const navSearch = navFilter?.closest('.nav-search');
    const syncNavFilter = () => {
      navFilterQuery = navFilter ? navFilter.value : '';
      navSearch?.classList.toggle('has-q', !!navFilterQuery.trim());
      applyNavFilter();
    };
    navFilter?.addEventListener('input', syncNavFilter);
    navFilter?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const hit = [...document.querySelectorAll('.nav-item')].find((n) => n.style.display !== 'none');
      if (hit && hit.dataset.page) { navFilter.value = ''; syncNavFilter(); go(hit.dataset.page, true); }
    });
    $('#nav-filter-clear')?.addEventListener('click', () => { if (navFilter) { navFilter.value = ''; syncNavFilter(); navFilter.focus(); } });
    $('#sidebar-mask').addEventListener('click', () => setSidebar(false));
    $('#sidebar').addEventListener('click', (e) => { if (e.target.closest('.nav-item')) setSidebar(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setSidebar(false); });
    const more = $('#top-more-menu');
    $('#btn-more').addEventListener('click', (e) => { e.stopPropagation(); more.classList.toggle('show'); });
    document.addEventListener('click', (e) => { if (!e.target.closest('#top-more-menu') && !e.target.closest('#btn-more')) more.classList.remove('show'); });
    $('#tm-refresh').addEventListener('click', () => { more.classList.remove('show'); $('#btn-refresh').click(); });
    $('#tm-logout').addEventListener('click', () => { more.classList.remove('show'); $('#btn-logout').click(); });
    const tableObs = new MutationObserver(() => wrapTables($('#view')));
    tableObs.observe($('#view'), { childList: true, subtree: true });
    window.addEventListener('hashchange', () => {
      const { page: p, anchor } = parseHash();
      if (PAGES[p] && p !== state.page) go(p, false).then(() => { if (anchor) flashAnchor(anchor); });
      else if (anchor) flashAnchor(anchor);
    });

    const initialAnchor = parseHash().anchor;
    await go(page, false);
    if (initialAnchor) flashAnchor(initialAnchor);
    try { updatePills(await api('/api/dashboard')); } catch (e) {}
    connectStream();
  }

  window.FB = Object.assign(window.FB || {}, { api, upload, go, goto, flashAnchor, onStream, stream: () => stream });
  window.addEventListener('load', init);
})();
