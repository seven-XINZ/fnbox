(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, bytes, badge, esc } = FB;

  function portCell(c) {
    const links = c.links || [];
    if (!links.length) return `<span class="mono dim">${esc(c.ports || '—')}</span>`;
    return `<div class="row wrap" style="gap:5px">${links.map((x) => `<a class="port-link" href="${esc(x.url)}" target="_blank" rel="noopener" title="打开 ${esc(x.containerPort)}/${esc(x.proto)}">${icon('external', 10)} ${esc(x.hostPort)}</a>`).join('')}</div>`;
  }

  M.docker = {
    async mount(host, ctx) {
      const canWrite = (((ctx.state && ctx.state.session && ctx.state.session.role) || 'admin') === 'admin');
      let tab = 'overview';
      let timer = null;
      let last = null;

      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>探测 Docker…</h4></div>`;
      try { last = await ctx.api('/api/docker'); }
      catch (e) { last = { available: false, reason: e.message, list: [] }; }


      host.innerHTML = `
        <div class="grid g4" id="dk-stats" data-anchor="docker-overview"></div>
        <div class="card mt16 fade-up" id="dk-disk-card"><div class="card-head"><div><div class="card-title">磁盘占用</div><div class="card-sub">镜像 / 容器 / 本地卷 / 构建缓存 · 本机统计</div></div><div class="spacer"></div><button class="btn sm ghost" id="dk-disk-refresh">${icon('refresh', 12)} 刷新</button></div><div class="card-body" id="dk-disk"><div class="dim small">读取 docker system df…</div></div></div>
        <div class="card mt16 fade-up">
          <div class="toolbar">
            <div class="tabs" id="dk-tabs">
              <button class="tab active" data-tab="overview">概览</button>
              <button class="tab" data-tab="containers">容器</button>
              <button class="tab" data-tab="images">镜像</button>
              <button class="tab" data-tab="compose">编排</button>
              <button class="tab" data-tab="networks">网络</button>
              <button class="tab" data-tab="volumes">数据卷</button>
            </div>
            <div class="spacer"></div>
            <span class="search">${icon('search', 14)}<input id="dk-search" placeholder="搜索当前列表" autocomplete="off" /></span>
            <div class="tabs" id="dk-filter"><button class="tab active" data-f="all">全部</button><button class="tab" data-f="running">运行中</button><button class="tab" data-f="stopped">已停止</button></div>
            <button class="btn sm ghost" id="dk-prune">${icon('trash', 13)} 清理未使用资源</button>
            <button class="btn sm" id="dk-refresh">${icon('refresh', 13)} 刷新</button>
          </div>
          <div class="row wrap" id="dk-batch" style="display:none;gap:8px;padding:8px 18px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)">
            <span class="dim small">已选 <b id="dk-selected">0</b> 项</span><div class="spacer" style="flex:1"></div>
            <button class="btn sm" data-batch="start">${icon('play', 12)} 批量启动</button>
            <button class="btn sm" data-batch="stop">${icon('pause', 12)} 批量停止</button>
            <button class="btn sm" data-batch="restart">${icon('refresh', 12)} 批量重启</button>
            <button class="btn sm danger" data-batch="remove">${icon('trash', 12)} 批量删除</button>
            <button class="btn sm ghost" data-batch="clear">取消选择</button>
          </div>
          <div id="dk-panel"></div>
        </div>`;

      const statsHtml = (d) => [
        ['容器总数', d.containers, 'docker', '含已停止', 'all'],
        ['运行中', d.running, 'play', '正在提供服务 · 点击查看', 'running'],
        ['已停止', d.stopped, 'pause', '可随时启动 · 点击查看', 'stopped'],
        ['镜像', d.images, 'storage', `Docker ${d.version || ''}`, ''],
      ].map(([l, v, ic, f, jump]) => `<div class="card stat fade-up ${jump ? 'stat-jump' : ''}" ${jump ? `data-jump="${jump}" tabindex="0" role="button"` : ''}><div class="stat-top"><span class="ico">${icon(ic, 15)}</span>${l}</div>
        <div class="stat-value" style="font-size:26px">${v}</div><div class="stat-foot">${esc(f)}</div></div>`).join('');

      function renderStats(d) {
        const box = host.querySelector('#dk-stats');
        if (!box) return;
        box.innerHTML = statsHtml(d);
        box.querySelectorAll('[data-jump]').forEach((el) => {
          el.addEventListener('click', () => { tab = 'containers'; filterRunning = el.dataset.jump; render(); });
          el.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.click(); });
        });
        // 统计块跳转后同步筛选 tab，避免“全部”仍高亮但列表已过滤的错位。
        host.querySelectorAll('#dk-filter .tab').forEach((t) => t.classList.toggle('active', t.dataset.f === filterRunning));
      }
      let filterRunning = 'all';
      let query = '';
      let selected = new Set();
      let batchKind = '';
      let composeList = [];

      function diskHtml(df) {
        const rows = [
          ['images', '镜像', '镜像', 'images', true],
          ['containers', '容器', '容器', 'containers', false],
          ['volumes', '本地卷', '数据卷', 'volumes', true],
          ['builder', '构建缓存', '构建缓存', 'builder', true],
        ];
        return `<div class="disk-grid">${rows.map(([key, label, tabName, iconName, canPrune]) => {
          const x = df[key] || {};
          return `<div class="disk-item">
            <div class="row" style="gap:6px"><span class="ico">${icon(iconName, 14)}</span><b style="font-size:13px;margin:0">${label}</b></div>
            <b>${bytes(x.sizeBytes || 0)}</b>
            <div class="dim">可释放 ${bytes(x.reclaimBytes || 0)} · ${x.count || 0} 项</div>
            <div class="row mt10">${canPrune ? `<button class="btn sm ghost" data-prune-kind="${key}">${icon('trash', 11)} 释放</button>` : `<button class="btn sm ghost" data-disk-tab="${tabName}">${icon('docker', 11)} 查看</button>`}<button class="btn sm ghost" data-disk-tab="${tabName}">${icon('arrow-right', 11)} 明细</button></div>
          </div>`;
        }).join('')}</div>`;
      }

      async function renderDisk() {
        const box = host.querySelector('#dk-disk');
        if (!box) return;
        try {
          const r = await ctx.api('/api/docker/df');
          box.innerHTML = diskHtml(r.df || {});
          box.querySelectorAll('[data-prune-kind]').forEach((b) => b.addEventListener('click', () => openPrune(b.dataset.pruneKind)));
          box.querySelectorAll('[data-disk-tab]').forEach((b) => b.addEventListener('click', () => {
            tab = b.dataset.diskTab;
            host.querySelectorAll('#dk-tabs .tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
            render();
          }));
        } catch (e) {
          box.innerHTML = FB.empty('warning', '读取磁盘占用失败', esc(e.message));
        }
      }

      async function loadConfig() {
        const box = host.querySelector('#dk-config');
        if (!box) return;
        try {
          const c = await ctx.api('/api/docker/config');
          if (!c.ok) {
            box.innerHTML = `<div class="card"><div class="card-head"><div><div class="card-title">Docker 配置</div><div class="card-sub">${esc(c.file)}</div></div></div><div class="card-body">${FB.empty('warning', 'daemon.json 解析失败', esc(c.error || '未知错误'))}<button class="btn sm ghost mt10" id="dk-config-go">${icon('settings', 12)} 去修改</button></div></div>`;
          } else {
            const s = c.summary || {};
            const arr = (x) => (Array.isArray(x) && x.length ? x.map((v) => `<span class="badge mute mono">${esc(v)}</span>`).join(' ') : '<span class="dim">未配置</span>');
            box.innerHTML = `<div class="card"><div class="card-head"><div><div class="card-title">Docker 配置</div><div class="card-sub">读写 ${esc(c.file)} · 保存前自动备份，重启需二次确认</div></div><div class="spacer"></div><span class="badge ok">可读写</span><button class="btn sm ghost" id="dk-config-go">${icon('settings', 12)} 去编辑</button></div>
              <div class="card-body"><dl class="kv">
                <dt>Socket 路径</dt><dd class="mono">${esc(c.socket)}</dd>
                <dt>镜像加速</dt><dd>${arr(s.registryMirrors)}</dd>
                <dt>私有仓库</dt><dd>${arr(s.insecureRegistries)}</dd>
                <dt>IPv6</dt><dd>${badge(s.ipv6 ? '启用' : '未启用', s.ipv6 ? 'ok' : 'mute')}</dd>
                <dt>iptables</dt><dd>${badge(s.iptables ? '启用' : '关闭', s.iptables ? 'ok' : 'warn')}</dd>
                <dt>日志切割</dt><dd>${esc(s.logDriver || '')}${s.logMaxSize ? ' · ' + esc(s.logMaxSize) + ' × ' + esc(s.logMaxFile || '1') : ''}</dd>
                <dt>NVIDIA GPU</dt><dd>${badge(s.nvidia ? '已配置' : '未配置', s.nvidia ? 'ok' : 'mute')}</dd>
                <dt>Live restore</dt><dd>${badge(s.liveRestore ? '启用' : '未启用', s.liveRestore ? 'ok' : 'mute')}</dd>
              </dl><div class="hint dim tiny mt10">修改跳转到「设置 → Docker 配置」；保存会原子写入并回读校验，重启需显式确认。未启用 live-restore 时可能影响 ${last && last.containers ? last.containers : '全部'} 个容器。</div></div></div>`;
          }
          box.querySelector('#dk-config-go')?.addEventListener('click', () => FB.goto('/settings', '#docker-config'));
        } catch (e) {
          box.innerHTML = FB.empty('warning', '读取 Docker 配置失败', esc(e.message));
        }
      }

      async function loadEvents() {
        const box = host.querySelector('#dk-ev-list');
        if (!box) return;
        const sel = host.querySelector('#dk-ev-type');
        const type = sel ? sel.value : '';
        try {
          const r = await ctx.api('/api/docker/events?minutes=5&limit=200' + (type ? '&type=' + encodeURIComponent(type) : ''));
          const d = r.data || r;
          if (d.available === false) { box.innerHTML = `<div class="dim small">${esc(d.reason || 'Docker 事件不可用')}</div>`; return; }
          const ev = (d.events || []).slice().reverse();
          box.innerHTML = ev.length
            ? `<div class="row wrap" style="gap:4px;flex-direction:column;align-items:stretch">${ev.map((e) => `<div class="row wrap" style="gap:7px;padding:5px 0;border-bottom:1px solid var(--line)">
                <span class="mono dim tiny" style="min-width:62px">${esc(e.time ? new Date(e.time * 1000).toLocaleTimeString('zh-CN', { hour12: false }) : '')}</span>
                ${badge(e.type || 'event', /container/i.test(e.type) ? 'info' : /image/i.test(e.type) ? 'ok' : 'mute')}
                <b class="small">${esc(e.action || '')}</b>
                <span class="dim small" style="word-break:break-all">${esc(e.name || e.id || '')}</span>
                ${e.image && e.image !== e.name ? `<span class="mono tiny dim" style="word-break:break-all">${esc(e.image)}</span>` : ''}
              </div>`).join('')}</div>`
            : '<div class="dim small">最近 5 分钟没有 Docker 事件</div>';
        } catch (e) {
          box.innerHTML = `<div class="dim small">读取事件失败：${esc(e.message)}</div>`;
        }
      }

      async function render() {
        const oldWrap = host.querySelector('#dk-panel .table-wrap');
        const scrollTop = oldWrap ? oldWrap.scrollTop : 0;
        const d = await ctx.api('/api/docker');
        last = d;
        renderStats(d);
        renderDisk();
        const filterBox = host.querySelector('#dk-filter');
        if (filterBox) filterBox.style.display = tab === 'containers' ? '' : 'none';
        const searchBox = host.querySelector('#dk-search');
        if (searchBox) { searchBox.placeholder = tab === 'images' ? '搜索镜像 / 标签' : tab === 'compose' ? '搜索编排项目' : tab === 'networks' ? '搜索网络' : tab === 'volumes' ? '搜索数据卷' : '搜索容器'; searchBox.style.display = tab === 'overview' ? 'none' : ''; }
        if (!d.available) {
          host.querySelector('#dk-panel').innerHTML = FB.empty('docker', 'Docker 不可用', esc(d.reason || '未检测到可用的 docker 守护进程') + '<br><br>请在 fnOS 应用中心安装并启动 Docker。');
          return;
        }
        if (tab === 'overview') {
          host.querySelector('#dk-panel').innerHTML = `<div id="dk-config"><div class="dim small">加载 Docker 配置…</div></div>
            <div class="card mt16" id="dk-events-card"><div class="card-head"><div><div class="card-title">最近事件</div><div class="card-sub">容器 / 镜像 / 网络 / 卷 · 最近 5 分钟，每 8 秒刷新</div></div><div class="spacer"></div>
              <select id="dk-ev-type" class="input" style="max-width:120px"><option value="">全部类型</option><option value="container">容器</option><option value="image">镜像</option><option value="network">网络</option><option value="volume">数据卷</option></select>
              <button class="btn sm ghost" id="dk-ev-refresh">${icon('refresh', 12)} 刷新</button></div>
              <div class="card-body" id="dk-ev-list"><div class="dim small">读取 Docker 事件…</div></div></div>`;
          loadConfig();
          host.querySelector('#dk-ev-refresh')?.addEventListener('click', loadEvents);
          host.querySelector('#dk-ev-type')?.addEventListener('change', loadEvents);
          loadEvents();
        } else if (tab === 'containers') {
          const shown = d.list.filter((c) => filterRunning === 'all' || (filterRunning === 'running' ? c.running : !c.running));
          const rows = shown.map((c) => `<tr data-anchor="container-${esc(c.id)}" id="container-${esc(c.id)}">
            <td class="cb"><input type="checkbox" class="js-sel" data-kind="ct" data-id="${esc(c.id)}" data-name="${esc(c.name)}" aria-label="选择 ${esc(c.name)}" /></td>
            <td><div class="row"><span class="led ${c.running ? 'ok' : 'mute'}"></span><b>${esc(c.name)}</b></div>${c.project ? `<div class="dim tiny mono">${esc(c.project)}</div>` : ''}</td>
            <td class="mono">${esc(c.image)}</td>
            <td>${badge(c.state, c.running ? 'ok' : 'mute')}</td>
            <td>${portCell(c)}</td>
            <td class="right nowrap">
              ${c.running
                ? `<button class="btn sm ghost js-act" data-id="${esc(c.id)}" data-act="stop" title="停止">${icon('pause', 12)}</button>
                   <button class="btn sm ghost js-act" data-id="${esc(c.id)}" data-act="restart" title="重启">${icon('refresh', 12)}</button>`
                : `<button class="btn sm ghost js-act" data-id="${esc(c.id)}" data-act="start" title="启动">${icon('play', 12)}</button>`}
              <button class="btn sm ghost js-detail" data-id="${esc(c.id)}" data-name="${esc(c.name)}" title="详情">${icon('info', 12)}</button>
              <button class="btn sm ghost js-logs" data-id="${esc(c.id)}" data-name="${esc(c.name)}" title="日志">${icon('terminal', 12)}</button>
              <button class="btn sm ghost js-rm" data-id="${esc(c.id)}" data-name="${esc(c.name)}" title="删除" style="color:#ffb0b0">${icon('trash', 12)}</button>
            </td></tr>`).join('');
          host.querySelector('#dk-panel').innerHTML = `<div class="toolbar"><span class="dim small">共 ${d.list.length} 个容器</span><div class="spacer" style="flex:1"></div><button class="btn sm primary" id="dk-ct-new" ${canWrite ? '' : 'disabled'}>${icon('plus', 12)} 新建容器</button></div>
            <div class="table-wrap"><table class="tbl"><thead><tr>
            <th class="cb"><input type="checkbox" class="js-all" data-kind="ct" aria-label="全选容器" /></th><th>名称</th><th>镜像</th><th>状态</th><th>端口 / 打开</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="6">${FB.empty('docker', filterRunning === 'running' ? '当前没有运行中的容器' : filterRunning === 'stopped' ? '当前没有已停止的容器' : '暂无容器', '使用“新建容器”向导创建，或在应用中心安装应用')}</td></tr>`}</tbody></table></div>`;
          host.querySelector('#dk-ct-new')?.addEventListener('click', openContainerCreate);
          bindContainer();
          bindBatch();
          applySearch();
          const wrap = host.querySelector('#dk-panel .table-wrap');
          if (wrap) wrap.scrollTop = scrollTop;
        } else if (tab === 'images') {
          try {
            const im = await ctx.api('/api/docker/images');
            host.querySelector('#dk-panel').innerHTML = `<div class="toolbar"><span class="dim small">共 ${im.list.length} 个镜像</span><div class="spacer"></div><button class="btn sm primary" id="dk-img-pull" ${canWrite ? '' : 'disabled'}>${icon('download', 12)} 拉取镜像</button></div>
              <div class="table-wrap"><table class="tbl"><thead><tr><th class="cb"><input type="checkbox" class="js-all" data-kind="img" aria-label="全选镜像" /></th><th>仓库</th><th>标签</th><th class="right">大小</th><th>创建</th><th></th></tr></thead><tbody>
              ${im.list.map((i) => { const ref = i.repo && i.repo !== '<none>' && i.tag && i.tag !== '<none>' ? `${i.repo}:${i.tag}` : i.id; const key = `${i.repo}:${i.tag}`; return `<tr data-anchor="image-${esc(key)}" id="image-${esc(key)}"><td class="cb"><input type="checkbox" class="js-sel" data-kind="img" data-ref="${esc(ref)}" aria-label="选择 ${esc(ref)}" /></td><td class="mono">${esc(i.repo)}</td><td>${badge(i.tag, 'info')}</td><td class="num">${esc(i.size)}</td><td class="dim">${esc(i.created)}</td><td class="right nowrap"><button class="btn sm ghost js-img-detail" data-ref="${esc(ref)}">${icon('info', 11)} 详情</button>${canWrite ? `<button class="btn sm ghost js-img-tag" data-ref="${esc(ref)}" title="打标签">${icon('plus', 11)}</button><button class="btn sm ghost js-img-rm" data-ref="${esc(ref)}" title="删除" style="color:#ffb0b0">${icon('trash', 11)}</button>` : ''}</td></tr>`; }).join('')}
            </tbody></table></div>`;
            host.querySelector('#dk-img-pull')?.addEventListener('click', openImagePull);
            host.querySelectorAll('.js-img-detail').forEach((b) => b.addEventListener('click', () => openImageDetail(b.dataset.ref)));
            host.querySelectorAll('.js-img-tag').forEach((b) => b.addEventListener('click', () => openImageTag(b.dataset.ref)));
            host.querySelectorAll('.js-img-rm').forEach((b) => b.addEventListener('click', () => openImageRemove(b.dataset.ref)));
            bindBatch();
            applySearch();
          } catch (e) { host.querySelector('#dk-panel').innerHTML = FB.empty('warning', '读取镜像失败', esc(e.message)); }
        } else if (tab === 'compose') {
          await renderCompose(d);
        } else if (tab === 'networks') {
          try {
            const nw = await ctx.api('/api/docker/networks');
            host.querySelector('#dk-panel').innerHTML = `<div class="toolbar"><span class="dim small">共 ${nw.list.length} 个网络</span><div class="spacer"></div><button class="btn sm primary" id="dk-net-new" ${canWrite ? '' : 'disabled'}>${icon('plus', 12)} 新建网络</button></div>
              <div class="table-wrap"><table class="tbl"><thead><tr><th>名称</th><th>驱动</th><th>范围</th><th>ID</th><th></th></tr></thead><tbody>
              ${nw.list.map((n) => `<tr data-anchor="network-${esc(n.name)}" id="network-${esc(n.name)}"><td>${esc(n.name)}</td><td>${badge(n.driver, 'mute')}</td><td>${esc(n.scope)}</td><td class="mono dim">${esc(String(n.id).slice(0, 12))}</td><td class="right nowrap"><button class="btn sm ghost js-net-detail" data-name="${esc(n.name)}">${icon('info', 11)} 详情</button>${canWrite && !['bridge','host','none'].includes(n.name) ? `<button class="btn sm ghost js-net-rm" data-name="${esc(n.name)}" title="删除" style="color:#ffb0b0">${icon('trash', 11)}</button>` : ''}</td></tr>`).join('')}
            </tbody></table></div>`;
            host.querySelector('#dk-net-new')?.addEventListener('click', openNetworkCreate);
            host.querySelectorAll('.js-net-detail').forEach((b) => b.addEventListener('click', () => showNetworkDetail(b.dataset.name)));
            host.querySelectorAll('.js-net-rm').forEach((b) => b.addEventListener('click', () => removeNetworkConfirm(b.dataset.name)));
          } catch (e) { host.querySelector('#dk-panel').innerHTML = FB.empty('warning', '读取网络失败', esc(e.message)); }
        } else {
          try {
            const vl = await ctx.api('/api/docker/volumes');
            host.querySelector('#dk-panel').innerHTML = `<div class="toolbar"><span class="dim small">共 ${vl.list.length} 个数据卷</span><div class="spacer"></div><button class="btn sm primary" id="dk-vol-new" ${canWrite ? '' : 'disabled'}>${icon('plus', 12)} 新建数据卷</button></div>
              <div class="table-wrap"><table class="tbl"><thead><tr><th>名称</th><th>驱动</th><th>挂载点</th><th></th></tr></thead><tbody>
              ${vl.list.map((v) => `<tr data-anchor="volume-${esc(v.name)}" id="volume-${esc(v.name)}"><td>${esc(v.name)}</td><td>${badge(v.driver, 'mute')}</td><td class="mono dim">${esc(v.mountpoint || '—')}</td><td class="right nowrap"><button class="btn sm ghost js-vol-detail" data-name="${esc(v.name)}">${icon('info', 11)} 详情</button>${canWrite ? `<button class="btn sm ghost js-vol-rm" data-name="${esc(v.name)}" title="删除" style="color:#ffb0b0">${icon('trash', 11)}</button>` : ''}</td></tr>`).join('')}
            </tbody></table></div>`;
            host.querySelector('#dk-vol-new')?.addEventListener('click', openVolumeCreate);
            host.querySelectorAll('.js-vol-detail').forEach((b) => b.addEventListener('click', () => showVolumeDetail(b.dataset.name)));
            host.querySelectorAll('.js-vol-rm').forEach((b) => b.addEventListener('click', () => removeVolumeConfirm(b.dataset.name)));
          } catch (e) { host.querySelector('#dk-panel').innerHTML = FB.empty('warning', '读取数据卷失败', esc(e.message)); }
        }
      }

      function composeContainers(p, list) {
        return (list || []).filter((c) => (p.appId && c.project === p.appId) || (p.file && c.composeFile === p.file));
      }

      function composeCard(p) {
        const cs = p.containers || [];
        const running = cs.filter((c) => c.running).length;
        const services = [...new Set(cs.map((c) => c.service).filter(Boolean))];
        const state = running ? '运行中' : cs.length ? '已停止' : p.status === 'failed' ? '部署失败' : '未部署';
        const anchor = ('compose-' + (p.id || p.name || 'unknown')).replace(/[^a-zA-Z0-9_.:-]/g, '-');
        const actions = canWrite
          ? `<button class="btn sm" data-comp-action="up" data-key="${esc(p.key)}">${icon('play', 11)} 部署/更新</button>
             ${running ? `<button class="btn sm ghost" data-comp-action="down" data-key="${esc(p.key)}">${icon('pause', 11)} 停止</button>` : ''}
             <button class="btn sm ghost" data-comp-action="restart" data-key="${esc(p.key)}">${icon('refresh', 11)} 重启</button>
             <button class="btn sm ghost" data-comp-action="edit" data-key="${esc(p.key)}">${icon('settings', 11)} 编辑</button>
             ${!cs.length ? `<button class="btn sm ghost" data-comp-action="remove" data-key="${esc(p.key)}" style="color:#ffb0b0">${icon('trash', 11)} 删除</button>` : ''}`
          : `<span class="badge mute">当前账号只读</span>`;
        return `<div class="app-card compose-card" data-compose-card data-search="${esc((p.name + ' ' + (p.file || '') + ' ' + services.join(' ')).toLowerCase())}" data-anchor="${esc(anchor)}" id="${esc(anchor)}">
          <div class="app-head"><div class="app-ico">${icon('layers', 15)}</div>
            <div style="min-width:0"><div class="app-name">${esc(p.name)}</div>${canWrite ? '<div class="dim tiny">fnbox 编排 · 可读写</div>' : '<div class="dim tiny">fnbox 编排 · 当前只读</div>'}</div></div>
          <div class="app-desc">${badge(state, running ? 'ok' : p.status === 'failed' ? 'err' : 'mute')}
            <span class="dim tiny">${cs.length ? `${running}/${cs.length} 个容器` : '暂无容器'}${services.length ? ' · ' + services.map(esc).join(', ') : ''}</span>
            <div class="mono tiny dim" style="word-break:break-all;margin-top:5px">${esc(p.file || p.workingDir || '—')}</div></div>
          <div class="app-foot"><div class="row wrap" style="gap:5px">${actions}<button class="btn sm ghost" data-comp-action="logs" data-key="${esc(p.key)}">${icon('terminal', 11)} 日志</button><button class="btn sm ghost" data-comp-action="view" data-key="${esc(p.key)}">${icon('info', 11)} 详情</button></div></div>
        </div>`;
      }

      async function renderCompose(d) {
        try {
          const st = await ctx.api('/api/orch/stacks');
          const stacks = st.data?.stacks || [];
          composeList = stacks.map((s) => ({
            key: 'm:' + s.id, id: s.id, appId: s.appId, name: s.name, file: s.file, workingDir: s.dir,
            status: s.status, containers: composeContainers({ appId: s.appId, file: s.file }, d.list),
          }));
          host.querySelector('#dk-panel').innerHTML = `<div class="toolbar"><span class="dim small">fnbox 编排 ${stacks.length} 个</span><div class="spacer"></div><span class="dim tiny">${canWrite ? '全部可读写：新建、编辑、部署、停止、重启、删除' : '当前账号只读'}</span><button class="btn sm primary" id="dk-compose-new" ${canWrite ? '' : 'disabled'}>${icon('plus', 12)} 新建编排</button></div>
            <div class="card-body" style="padding-top:14px"><div class="app-grid">${composeList.map(composeCard).join('') || FB.empty('layers', '还没有编排项目', '点击「新建编排」创建 fnbox 自建的 docker-compose.yml')}</div></div>`;
          host.querySelector('#dk-compose-new')?.addEventListener('click', openComposeCreate);
          host.querySelectorAll('[data-comp-action]').forEach((b) => b.addEventListener('click', async () => {
            const p = composeList.find((x) => x.key === b.dataset.key);
            if (!p) return;
            const action = b.dataset.compAction;
            if (action === 'view') openComposeDetail(p);
            else if (action === 'logs') openComposeLogs(p);
            else if (action === 'edit') openComposeEdit(p);
            else if (action === 'remove') removeCompose(p);
            else await composeAction(p.id, action, p.name);
          }));
          applySearch();
          updateBatchBar();
        } catch (e) {
          host.querySelector('#dk-panel').innerHTML = FB.empty('warning', '读取编排项目失败', esc(e.message));
        }
      }

      async function removeCompose(p) {
        if (!canWrite) { FB.toast('当前账号没有写权限', 'err'); return; }
        const ok = await FB.confirm({
          title: '删除编排 · ' + p.name,
          text: '将把该编排目录移入 .trash，保留 docker-compose.yml 以便恢复；不会删除 Docker 数据卷。运行中的编排请先停止。',
          okText: '删除编排',
        });
        if (!ok) return;
        try {
          await ctx.api('/api/orch/stacks/' + encodeURIComponent(p.id), { method: 'DELETE', body: JSON.stringify({ confirm: 'REMOVE_STACK' }) });
          FB.toast('编排已删除，目录已移入回收站', 'ok', 6000);
          render();
        } catch (e) { FB.toast(e.message, 'err', 8000); }
      }

      async function composeAction(id, action, name) {
        if (action === 'down') {
          const ok = await FB.confirm({ title: '停止编排 · ' + name, text: '将执行 docker compose down，停止并移除该项目的容器；数据卷默认保留。', okText: '停止编排' });
          if (!ok) return;
        }
        let jobId = '';
        try {
          const r = await ctx.api('/api/orch/stacks/' + encodeURIComponent(id) + '/action', { method: 'POST', body: JSON.stringify({ action, confirm: action === 'down' ? 'COMPOSE_DOWN' : undefined }) });
          jobId = r.data?.job?.id || '';
        } catch (e) { FB.toast(e.message, 'err', 7000); return; }
        if (!jobId) { FB.toast('编排操作已提交'); render(); return; }
        const dr = FB.drawer('编排任务 · ' + name, `<div class="row wrap mb10"><span class="badge info">${esc(action === 'up' ? '部署/更新' : action === 'down' ? '停止' : '重启')}</span><span class="dim tiny mono">${esc(jobId)}</span></div><pre class="code log" id="cmp-log">任务已创建，等待执行…</pre>`, { wide: true });
        let terminal = false;
        const tick = async () => {
          if (!document.body.contains(dr.box)) return;
          try {
            const jr = await ctx.api('/api/jobs/' + encodeURIComponent(jobId));
            const j = jr.data?.job || {};
            const tail = jr.data?.logTail || j.logTail || [];
            const log = dr.body.querySelector('#cmp-log');
            if (log) { log.textContent = (Array.isArray(tail) ? tail : [String(tail)]).join('\n') + '\n[' + (j.state || j.status || '') + ']'; log.scrollTop = log.scrollHeight; }
            if (['succeeded', 'failed', 'canceled'].includes(j.state || j.status)) {
              terminal = true;
              if (j.state === 'succeeded' || j.status === 'succeeded') { FB.toast('编排任务完成', 'ok'); render(); }
              else { FB.toast(j.error || '编排任务失败', 'err', 8000); }
              return;
            }
          } catch (e) { const log = dr.body.querySelector('#cmp-log'); if (log) log.textContent += '\n轮询失败：' + e.message; }
          if (!terminal) setTimeout(tick, 800);
        };
        tick();
      }

      async function openComposeDetail(p) {
        const dr = FB.drawer('编排项目 · ' + p.name, '<div class="dim small">加载中…</div>', { wide: true });
        let compose = '';
        try { compose = (await ctx.api('/api/orch/stacks/' + encodeURIComponent(p.id) + '/compose')).data?.compose || ''; }
        catch (e) { compose = '读取失败：' + e.message; }
        const cs = p.containers || [];
        const rows = [
          ['名称', p.name], ['来源', canWrite ? 'fnbox 自建编排（可读写）' : 'fnbox 自建编排（当前账号只读）'],
          ['状态', cs.filter((c) => c.running).length ? '运行中' : cs.length ? '已停止' : '未部署'],
          ['容器', `${cs.filter((c) => c.running).length}/${cs.length}`],
          ['Compose 文件', p.file || '—'], ['工作目录', p.workingDir || '—'], ['项目名', p.appId || '—'],
        ].map(([k, v]) => `<dt>${esc(k)}</dt><dd class="mono" style="word-break:break-all">${esc(v ?? '—')}</dd>`).join('');
        const list = cs.map((c) => `<div class="row wrap" style="gap:6px;margin:5px 0"><span class="led ${c.running ? 'ok' : 'mute'}"></span><b>${esc(c.name)}</b><span class="dim tiny">${esc(c.service || '')} · ${esc(c.state)} · ${esc(c.image || '')}</span></div>`).join('') || '<div class="dim small">暂无容器</div>';
        dr.body.innerHTML = `<dl class="kv">${rows}</dl><div class="b mt16 mb6">容器</div>${list}
          <div class="b mt16 mb6">docker-compose.yml</div><pre class="code" style="max-height:300px">${esc(compose || '读取中…')}</pre>
          <div class="row wrap mt16" style="gap:8px"><button class="btn sm" id="cmp-detail-logs">${icon('terminal', 12)} 项目日志</button>${canWrite ? `<button class="btn sm primary" id="cmp-detail-edit">${icon('settings', 12)} 编辑 Compose</button><button class="btn sm" id="cmp-detail-up">${icon('play', 12)} 部署/更新</button><button class="btn sm ghost" id="cmp-detail-restart">${icon('refresh', 12)} 重启</button>${!cs.length ? `<button class="btn sm ghost" id="cmp-detail-remove" style="color:#ffb0b0">${icon('trash', 12)} 删除编排</button>` : ''}` : '<span class="dim small">当前账号只读，编辑与生命周期操作已禁用。</span>'}</div>`;
        dr.body.querySelector('#cmp-detail-logs')?.addEventListener('click', () => { dr.close(); openComposeLogs(p); });
        dr.body.querySelector('#cmp-detail-edit')?.addEventListener('click', () => { dr.close(); openComposeEdit(p); });
        dr.body.querySelector('#cmp-detail-up')?.addEventListener('click', () => { dr.close(); composeAction(p.id, 'up', p.name); });
        dr.body.querySelector('#cmp-detail-restart')?.addEventListener('click', () => { dr.close(); composeAction(p.id, 'restart', p.name); });
        dr.body.querySelector('#cmp-detail-remove')?.addEventListener('click', () => { dr.close(); removeCompose(p); });
      }

      function openComposeLogs(p) {
        const dr = FB.drawer('编排日志 · ' + p.name, `<div class="row wrap mb10" style="gap:8px">
          <label class="fld" style="margin:0;min-width:180px"><span>服务</span><select id="cmp-log-svc"><option value="">全部服务</option></select></label>
          <label class="fld" style="margin:0;min-width:120px"><span>行数</span><select id="cmp-log-tail"><option value="100">最近 100 行</option><option value="500" selected>最近 500 行</option><option value="2000">最近 2000 行</option></select></label>
          <label class="row" style="align-self:end;gap:6px"><input type="checkbox" id="cmp-log-auto" checked /><span>自动刷新</span></label>
          <label class="row" style="align-self:end;gap:6px"><input type="checkbox" id="cmp-log-ts" /><span>时间戳</span></label>
          <div class="spacer"></div><button class="btn sm ghost" id="cmp-log-refresh">${icon('refresh', 12)} 刷新</button><button class="btn sm ghost" id="cmp-log-download">${icon('download', 12)} 下载</button>
        </div><pre class="code log" id="cmp-log" style="min-height:420px;max-height:calc(100dvh - 260px)">读取日志…</pre><div class="hint dim tiny mt8">日志通过 docker compose logs --tail 读取，不写入容器，不改变服务状态。</div>`, { wide: true });
        const log = dr.body.querySelector('#cmp-log');
        const svc = dr.body.querySelector('#cmp-log-svc');
        const tail = dr.body.querySelector('#cmp-log-tail');
        const auto = dr.body.querySelector('#cmp-log-auto');
        let servicesLoaded = false;
        let busy = false;
        let lastText = '';
        const load = async () => {
          if (busy || !document.body.contains(dr.box)) return;
          busy = true;
          try {
            const q = new URLSearchParams({ tail: tail.value, service: svc.value || '' });
            if (dr.body.querySelector('#cmp-log-ts').checked) q.set('timestamps', '1');
            const r = await ctx.api('/api/orch/stacks/' + encodeURIComponent(p.id) + '/logs?' + q.toString());
            const data = r.data || {};
            if (!servicesLoaded) {
              const services = data.services || [];
              svc.innerHTML = '<option value="">全部服务</option>' + services.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
              servicesLoaded = true;
            }
            lastText = data.logs || '';
            const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 12;
            log.textContent = lastText || '暂无日志输出';
            if (atBottom) log.scrollTop = log.scrollHeight;
          } catch (e) {
            log.textContent = '读取失败：' + e.message;
          } finally { busy = false; }
        };
        const tick = async () => {
          if (!document.body.contains(dr.box)) { clearInterval(timer); return; }
          if (auto.checked) await load();
        };
        let timer = setInterval(tick, 2000);
        dr.body.querySelector('#cmp-log-refresh').addEventListener('click', load);
        svc.addEventListener('change', load);
        tail.addEventListener('change', load);
        dr.body.querySelector('#cmp-log-ts').addEventListener('change', load);
        auto.addEventListener('change', () => { if (auto.checked) load(); });
        dr.body.querySelector('#cmp-log-download').addEventListener('click', () => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([lastText || ''], { type: 'text/plain' }));
          a.download = (p.name || p.id || 'compose') + '-compose.log';
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        });
        load();
      }

      async function openComposeEdit(p) {
        let r;
        try { r = await ctx.api('/api/orch/stacks/' + encodeURIComponent(p.id) + '/compose'); }
        catch (e) { FB.toast(e.message, 'err'); return; }
        const dr = FB.drawer('编辑编排 · ' + p.name, `<div class="mono tiny dim" style="word-break:break-all;margin-bottom:8px">${esc(r.data?.file || p.file || '')}</div>
          <textarea id="cmp-text" class="code" style="width:100%;height:calc(100dvh - 260px);min-height:300px;font-family:monospace;font-size:12px">${esc(r.data?.compose || '')}</textarea>
          <div class="row wrap mt12" style="gap:8px"><button class="btn sm ghost" id="cmp-diff">${icon('check', 12)} 校验差异</button><button class="btn sm" id="cmp-save">${icon('save', 12)} 保存</button><button class="btn sm primary" id="cmp-save-up">${icon('play', 12)} 保存并部署</button></div>
          <div id="cmp-msg" class="hint dim tiny mt10">保存前会用 docker compose config 校验，并保留上一版备份。</div><div id="cmp-diff-box"></div>`, { wide: true });
        let lastDiff = null;
        const text = () => dr.body.querySelector('#cmp-text').value;
        const paintDiff = (diff) => {
          lastDiff = diff;
          dr.body.querySelector('#cmp-diff-box').innerHTML = !diff ? '' : diff.same ? '<div class="badge ok mt10">内容无变化</div>' : `<div class="mt10"><span class="badge info">+${diff.added.length}</span> <span class="badge warn">-${diff.removed.length}</span><pre class="code mt8" style="max-height:180px">${diff.added.map((x) => '+ ' + x).concat(diff.removed.map((x) => '- ' + x)).map(esc).join('\n')}</pre></div>`;
        };
        const preview = async () => {
          const pv = await ctx.api('/api/orch/sync/preview', { method: 'POST', body: JSON.stringify({ stack: p.id, compose: text() }) });
          paintDiff(pv.data?.diff);
          return pv.data?.diff;
        };
        const save = async () => {
          const diff = await preview();
          if (!diff) return;
          if (diff.same) { FB.toast('内容无变化'); return true; }
          const ok = await FB.confirm({ title: '保存编排', text: `将覆盖 ${p.name} 的 docker-compose.yml，并保留备份。`, okText: '保存' });
          if (!ok) return false;
          try {
            await ctx.api('/api/orch/sync/apply', { method: 'POST', body: JSON.stringify({ stack: p.id, compose: text(), confirm: 'APPLY ' + p.id }) });
            FB.toast('Compose 已保存'); return true;
          } catch (e) { dr.body.querySelector('#cmp-msg').textContent = e.message; return false; }
        };
        dr.body.querySelector('#cmp-diff').addEventListener('click', async () => { try { await preview(); } catch (e) { dr.body.querySelector('#cmp-msg').textContent = e.message; } });
        dr.body.querySelector('#cmp-save').addEventListener('click', async () => { if (await save()) { dr.close(); render(); } });
        dr.body.querySelector('#cmp-save-up').addEventListener('click', async () => { if (await save()) { dr.close(); composeAction(p.id, 'up', p.name); } });
      }

      function openComposeCreate() {
        const sample = `services:\n  app:\n    image: nginx:1.27\n    container_name: fnbox-app\n    restart: unless-stopped\n    ports:\n      - "8089:80"\n`;
        const dr = FB.drawer('新建编排项目', `<label class="fld"><span>编排名称</span><input id="cmp-new-name" placeholder="例如 my-stack" autocomplete="off" /></label>
          <label class="fld"><span>docker-compose.yml</span><textarea id="cmp-new-text" class="code" style="height:330px;font-family:monospace;font-size:12px">${esc(sample)}</textarea></label>
          <label class="row"><input type="checkbox" id="cmp-new-deploy" checked /><span>创建后立即部署</span></label>
          <div class="hint dim tiny mt10">只写入 fnbox 私有 stacks 目录；创建前用 docker compose config 校验，失败不会落盘。</div>
          <div id="cmp-new-msg" class="hint" style="color:#f87171"></div>
          <div class="row mt16"><button class="btn primary" id="cmp-new-go">创建</button></div>`, { wide: true });
        dr.body.querySelector('#cmp-new-go').addEventListener('click', async () => {
          const name = dr.body.querySelector('#cmp-new-name').value.trim();
          const compose = dr.body.querySelector('#cmp-new-text').value;
          const deployNow = dr.body.querySelector('#cmp-new-deploy').checked;
          try {
            const r = await ctx.api('/api/orch/stacks', { method: 'POST', body: JSON.stringify({ name, compose }) });
            const created = r.data;
            FB.toast('编排已创建');
            dr.close();
            render();
            if (deployNow) composeAction(created.id, 'up', created.name);
          } catch (e) { dr.body.querySelector('#cmp-new-msg').textContent = e.message; }
        });
      }

      function applySearch() {
        const q = query.trim().toLowerCase();
        host.querySelectorAll('#dk-panel tbody tr').forEach((tr) => {
          if (!tr.querySelector('.js-sel') && !tr.querySelector('td[colspan]')) return;
          tr.style.display = q && !String(tr.innerText || '').toLowerCase().includes(q) ? 'none' : '';
        });
        host.querySelectorAll('[data-compose-card]').forEach((el) => {
          el.style.display = q && !String(el.dataset.search || '').includes(q) ? 'none' : '';
        });
      }

      function updateBatchBar() {
        const bar = host.querySelector('#dk-batch');
        if (!bar) return;
        const kind = tab === 'containers' ? 'ct' : tab === 'images' ? 'img' : '';
        if (batchKind !== kind) { batchKind = kind; selected.clear(); }
        const boxes = host.querySelectorAll('.js-sel');
        if (!kind || !boxes.length || !selected.size) { bar.style.display = 'none'; return; }
        bar.style.display = '';
        host.querySelector('#dk-selected').textContent = selected.size;
        bar.querySelectorAll('[data-batch]').forEach((b) => {
          if (b.dataset.batch === 'clear') return;
          if (kind === 'img' && b.dataset.batch !== 'remove') { b.style.display = 'none'; return; }
          b.style.display = '';
          b.disabled = selected.size === 0;
        });
        const all = host.querySelector('.js-all');
        if (all) all.checked = selected.size > 0 && Array.from(boxes).every((b) => selected.has(kind === 'img' ? b.dataset.ref : b.dataset.id));
        applySearch();
      }

      function bindBatch() {
        host.querySelectorAll('.js-sel').forEach((cb) => cb.addEventListener('change', () => {
          const v = cb.dataset.kind === 'img' ? cb.dataset.ref : cb.dataset.id;
          if (cb.checked) selected.add(v); else selected.delete(v);
          updateBatchBar();
        }));
        host.querySelector('.js-all')?.addEventListener('change', (e) => {
          host.querySelectorAll('.js-sel').forEach((cb) => {
            const v = cb.dataset.kind === 'img' ? cb.dataset.ref : cb.dataset.id;
            if (e.target.checked) selected.add(v); else selected.delete(v);
            cb.checked = e.target.checked;
          });
          updateBatchBar();
        });
        updateBatchBar();
      }

      async function runBatch(action) {
        const values = [...selected];
        if (!values.length) return;
        if (action === 'clear') { selected.clear(); host.querySelectorAll('.js-sel,.js-all').forEach((x) => { x.checked = false; }); updateBatchBar(); return; }
        const label = tab === 'images' ? '镜像' : '容器';
        if (action === 'remove') {
          const ok = await FB.confirm({ title: `批量删除${label}`, text: `将删除 ${values.length} 个${label}；运行中的容器会在未强制时被跳过，命名数据卷不会删除。`, okText: '继续删除' });
          if (!ok) return;
        }
        let okCount = 0, skip = 0, failCount = 0;
        for (const v of values) {
          try {
            if (tab === 'images') {
              await ctx.api('/api/docker/images/' + encodeURIComponent(v) + '/remove', { method: 'POST', body: JSON.stringify({ confirm: 'REMOVE_IMAGE' }) });
            } else if (action === 'remove') {
              await ctx.api('/api/docker/' + encodeURIComponent(v) + '/remove', { method: 'POST', body: JSON.stringify({ confirm: 'REMOVE_CONTAINER', force: false, volumes: false }) });
            } else {
              await ctx.api('/api/docker/' + encodeURIComponent(v) + '/' + action, { method: 'POST' });
            }
            okCount++;
          } catch (e) { if (e.status === 409) skip++; else failCount++; }
        }
        FB.toast(`批量${label}${action === 'remove' ? '删除' : action === 'start' ? '启动' : action === 'stop' ? '停止' : '重启'}：成功 ${okCount}${skip ? `，跳过 ${skip}` : ''}${failCount ? `，失败 ${failCount}` : ''}`, failCount || skip ? 'warn' : 'ok', 6000);
        selected.clear();
        render();
      }

      function bindContainer() {
        host.querySelectorAll('.js-act').forEach((b) => b.addEventListener('click', async () => {
          const act = b.dataset.act;
          try { await ctx.api(`/api/docker/${encodeURIComponent(b.dataset.id)}/${act}`, { method: 'POST' }); FB.toast(act === 'pause' ? '已暂停' : act === 'unpause' ? '已恢复' : '操作完成'); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        }));
        host.querySelectorAll('.js-rm').forEach((b) => b.addEventListener('click', () => openRemoveContainer(b.dataset.id, b.dataset.name)));
        host.querySelectorAll('.js-detail').forEach((b) => b.addEventListener('click', () => openContainerDetail(b.dataset.id, b.dataset.name)));
        host.querySelectorAll('.js-logs').forEach((b) => b.addEventListener('click', () => openContainerLogs(b.dataset.id, b.dataset.name)));
      }

      async function openContainerCreate() {
        const dr = FB.drawer('新建容器', '<div class="dim small">加载镜像与网络…</div>', { wide: true });
        let imageList = [], networkList = [];
        try {
          const [im, nw] = await Promise.all([ctx.api('/api/docker/images'), ctx.api('/api/docker/networks')]);
          imageList = im.list || []; networkList = nw.list || [];
        } catch (e) { dr.body.innerHTML = FB.empty('warning', '读取镜像/网络失败', esc(e.message)); return; }
        const picks = imageList.filter((x) => x.repo && x.repo !== '<none>' && x.tag && x.tag !== '<none>').slice(0, 12)
          .map((x) => `<button type="button" class="btn sm ghost js-img-pick" data-ref="${esc(x.repo + ':' + x.tag)}">${esc(x.repo + ':' + x.tag)}</button>`).join('') || '<span class="dim tiny">镜像页暂无可用镜像，请先拉取</span>';
        const nets = ['<option value="">默认 bridge</option>'].concat(networkList.filter((n) => n.name).map((n) => `<option value="${esc(n.name)}">${esc(n.name)} · ${esc(n.driver)}</option>`)).join('');
        dr.body.innerHTML = `<div class="grid g2" style="gap:12px">
          <label class="fld"><span>容器名称</span><input id="ct-name" placeholder="例如 my-app" autocomplete="off" /></label>
          <label class="fld"><span>镜像</span><input id="ct-image" placeholder="例如 nginx:1.27" autocomplete="off" /></label>
        </div>
        <div class="row wrap" style="gap:6px;margin:-2px 0 12px">${picks}</div>
        <label class="fld"><span>端口映射（每行一条，主机:容器[/tcp|udp]）</span><textarea id="ct-ports" rows="2" placeholder="8080:80&#10;8443:443"></textarea></label>
        <div class="grid g2" style="gap:12px">
          <label class="fld"><span>网络</span><select id="ct-net">${nets}</select></label>
          <label class="fld"><span>重启策略</span><select id="ct-restart">
            <option value="unless-stopped" selected>unless-stopped</option><option value="always">always</option><option value="on-failure">on-failure</option><option value="no">no</option>
          </select></label>
        </div>
        <label class="fld"><span>环境变量（每行 KEY=value，值不会写入审计）</span><textarea id="ct-env" rows="3" placeholder="TZ=Asia/Shanghai&#10;APP_ENV=production"></textarea></label>
        <label class="fld"><span>挂载（每行 源:目标[:ro]）</span><textarea id="ct-volumes" rows="2" placeholder="/vol1/1000/app:/app:ro&#10;/vol1/1000/data:/data"></textarea></label>
        <div class="grid g3" style="gap:12px">
          <label class="fld"><span>CPU 核数（可空）</span><input id="ct-cpus" type="number" min="0.01" max="128" step="0.01" placeholder="如 1.5" /></label>
          <label class="fld"><span>内存 MB（可空）</span><input id="ct-mem" type="number" min="6" max="1048576" step="1" placeholder="如 512" /></label>
          <label class="fld"><span>on-failure 重试次数</span><input id="ct-retries" type="number" min="0" max="100" value="0" /></label>
        </div>
        <div class="hint dim tiny">镜像必须已在本地；不会在创建时静默拉取。端口冲突、名称冲突会由 Docker 拒绝并返回明确错误。</div>
        <div id="ct-msg" class="hint mt10" style="min-height:18px"></div>
        <div class="row wrap mt6" style="gap:8px"><button class="btn" id="ct-preview">${icon('terminal', 12)} 预览命令</button><button class="btn primary" id="ct-go">${icon('plus', 12)} 创建并启动</button></div>
        <div class="b mt16 mb6">等价命令（环境变量值已打码）</div><pre class="code log" id="ct-cmd" style="max-height:180px">填写参数后点“预览命令”。</pre>
        <div class="hint dim tiny mt10">实际创建使用参数数组执行，不经过 shell；容器会带 fnbox.managed=1 标签，便于后续筛选与审计。</div>`;
        const val = (id) => String(dr.body.querySelector(id)?.value || '').trim();
        const collect = () => ({
          name: val('#ct-name'), image: val('#ct-image'), ports: val('#ct-ports'), env: val('#ct-env'), volumes: val('#ct-volumes'),
          network: val('#ct-net'), restartPolicy: val('#ct-restart'), maximumRetryCount: Number(val('#ct-retries') || 0),
          cpus: val('#ct-cpus'), memoryMb: val('#ct-mem'),
        });
        const msg = (m, bad) => { const el = dr.body.querySelector('#ct-msg'); el.textContent = m; el.style.color = bad ? '#f87171' : 'var(--muted)'; };
        const preview = async () => {
          msg('正在预检镜像、网络与名称…', false);
          try {
            const r = await ctx.api('/api/docker/containers', { method: 'POST', body: JSON.stringify({ ...collect(), dryRun: true }) });
            const p = r.data || {};
            dr.body.querySelector('#ct-cmd').textContent = p.commandPreview || '(未生成)';
            msg('预检通过；确认后才会创建并启动。', false);
            return p;
          } catch (e) { msg(e.message, true); dr.body.querySelector('#ct-cmd').textContent = '预检失败：' + e.message; return null; }
        };
        dr.body.querySelectorAll('.js-img-pick').forEach((b) => b.addEventListener('click', () => { dr.body.querySelector('#ct-image').value = b.dataset.ref; }));
        dr.body.querySelector('#ct-preview').addEventListener('click', preview);
        dr.body.querySelector('#ct-go').addEventListener('click', async () => {
          const body = collect();
          if (!body.name || !body.image) { msg('容器名称和镜像不能为空', true); return; }
          const p = await preview();
          if (!p) return;
          const ok = await FB.confirm({ title: '创建并启动容器 · ' + body.name, text: `镜像 ${body.image}；端口 ${body.ports || '未映射'}；网络 ${body.network || '默认 bridge'}；重启 ${body.restartPolicy}。创建后会立即启动。`, okText: '创建并启动' });
          if (!ok) return;
          const btn = dr.body.querySelector('#ct-go'); btn.disabled = true;
          try {
            const r = await ctx.api('/api/docker/containers', { method: 'POST', body: JSON.stringify({ ...body, confirm: 'CREATE_CONTAINER' }) });
            FB.toast('容器已创建：' + ((r.data && r.data.name) || body.name), 'ok');
            dr.close(); tab = 'containers'; render();
          } catch (e) { msg(e.message, true); btn.disabled = false; }
        });
      }

      async function openContainerDetail(id, name) {
        const dr = FB.drawer('容器管理 · ' + name, '<div class="dim small">加载中…</div>', { wide: true });
        let d;
        try { d = (await ctx.api(`/api/docker/${encodeURIComponent(id)}/detail`)).detail || {}; }
        catch (e) { dr.body.innerHTML = FB.empty('warning', '读取详情失败', esc(e.message)); return; }
        const mem = d.resources?.memory ? bytes(d.resources.memory) : '未限制';
        const cpu = d.resources?.nanoCpus ? (d.resources.nanoCpus / 1e9).toFixed(2) + ' 核' : '未限制';
        const rows = [
          ['名称', d.name], ['镜像', d.image], ['状态', `${d.state || ''} / ${d.restartPolicy?.name || d.restart || 'no'}`],
          ['重启次数', d.restartCount ?? 0], ['退出码', d.exitCode ?? '—'], ['健康检查', d.health?.status || '未配置'],
          ['CPU 限制', cpu], ['内存限制', mem],
          ['Compose 项目', d.compose?.project || ''], ['Compose 文件', d.compose?.file || ''],
          ['工作目录', d.compose?.workingDir || ''], ['服务名', d.compose?.service || ''],
        ].map(([k, v]) => `<dt>${esc(k)}</dt><dd class="mono" style="word-break:break-all">${esc(v ?? '—')}</dd>`).join('');
        const mounts = (d.mounts || []).map((m) => `<div class="mono small">${esc(m.source || '')} → ${esc(m.destination || '')}${m.rw ? '' : ' (ro)'}${m.type === 'volume' && m.name ? ' · 卷 ' + esc(m.name) : ''}</div>`).join('') || '<div class="dim small">无挂载</div>';
        const ports = (d.ports || []).map((p) => `<span class="badge mute">${esc((p.host ? p.ip + ':' : '') + (p.host || p.container) + ' → ' + p.container + '/' + (p.protocol || 'tcp'))}</span>`).join(' ') || '<span class="dim small">无端口</span>';
        const networks = (d.networks || []).map((n) => `<span class="badge mute">${esc(n.name)}${n.ip ? ' · ' + esc(n.ip) : ''}</span>`).join(' ') || '<span class="dim small">无网络</span>';
        const env = (d.env || []).map((e) => `<span class="badge mute">${esc(e)}</span>`).join(' ') || '<span class="dim small">无敏感环境变量</span>';
        dr.body.innerHTML = `<dl class="kv">${rows}</dl>
          <div class="b mt16 mb6">端口</div><div class="row wrap" style="gap:6px">${ports}</div>
          <div class="b mt16 mb6">网络</div><div class="row wrap" style="gap:6px">${networks}</div>
          <div class="b mt16 mb6">挂载</div>${mounts}
          <div class="b mt16 mb6">环境（仅安全字段）</div><div class="row wrap" style="gap:6px">${env}</div>
          ${canWrite ? `<div class="row wrap mt16" style="gap:8px">
            ${d.running ? `<button class="btn sm" id="ct-pause">${icon('pause', 12)} ${d.state === 'paused' ? '恢复运行' : '暂停'}</button>` : `<button class="btn sm" id="ct-start">${icon('play', 12)} 启动</button>`}
            <button class="btn sm" id="ct-rename">${icon('settings', 12)} 重命名</button>
            <button class="btn sm" id="ct-update">${icon('monitor', 12)} 资源与重启策略</button>
            ${d.rebuildable ? `<button class="btn sm" id="ct-rebuild">${icon('refresh', 12)} 重建容器</button>` : ''}
            <button class="btn sm danger" id="ct-rm">${icon('trash', 12)} 删除</button>
          </div>` : ''}
          <div class="hint dim tiny mt16">${d.rebuildable ? '仅重建 fnbox 自建容器：沿用原端口、挂载、环境变量和网络，失败自动回滚。' : esc(d.rebuildReason || 'Compose 容器请从编排页整体操作。')}</div>`;
        dr.body.querySelector('#ct-pause')?.addEventListener('click', async () => {
          const action = d.state === 'paused' ? 'unpause' : 'pause';
          try { await ctx.api(`/api/docker/${encodeURIComponent(id)}/${action}`, { method: 'POST' }); FB.toast(action === 'pause' ? '已暂停' : '已恢复'); dr.close(); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        });
        dr.body.querySelector('#ct-start')?.addEventListener('click', async () => {
          try { await ctx.api(`/api/docker/${encodeURIComponent(id)}/start`, { method: 'POST' }); FB.toast('已启动'); dr.close(); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        });
        dr.body.querySelector('#ct-rename')?.addEventListener('click', () => openContainerRename(id, d.name));
        dr.body.querySelector('#ct-update')?.addEventListener('click', () => openContainerUpdate(id, d));
        dr.body.querySelector('#ct-rebuild')?.addEventListener('click', () => openContainerRebuild(id, d));
        dr.body.querySelector('#ct-rm')?.addEventListener('click', () => openRemoveContainer(id, d.name));
      }

      function openContainerRename(id, current) {
        const dr = FB.drawer('重命名容器', `<label class="fld"><span>新名称</span><input id="rn-name" value="${esc(current)}" autocomplete="off" /></label><div class="hint dim tiny">只改容器名，不改 Compose 服务名；名称需唯一。</div><div class="row mt16"><button class="btn primary" id="rn-go">保存</button></div>`, {});
        dr.body.querySelector('#rn-go').addEventListener('click', async () => {
          try { await ctx.api(`/api/docker/${encodeURIComponent(id)}/rename`, { method: 'POST', body: JSON.stringify({ name: dr.body.querySelector('#rn-name').value.trim() }) }); FB.toast('已重命名'); dr.close(); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        });
      }

      function openContainerUpdate(id, d) {
        const policy = d.restartPolicy?.name || 'no';
        const memMb = d.resources?.memory ? Math.round(d.resources.memory / 1024 / 1024) : '';
        const cpus = d.resources?.nanoCpus ? (d.resources.nanoCpus / 1e9).toFixed(2) : '';
        const dr = FB.drawer('资源与重启策略', `<label class="fld"><span>重启策略</span><select id="up-policy">${['no','on-failure','always','unless-stopped'].map((x) => `<option value="${x}" ${policy === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="fld"><span>on-failure 最大重试次数</span><input id="up-retries" type="number" min="0" max="100" value="${d.restartPolicy?.maximumRetryCount || 0}" /></label>
          <div class="grid g2"><label class="fld"><span>CPU 核数（留空不修改）</span><input id="up-cpus" type="number" step="0.01" min="0.01" max="128" value="${esc(cpus)}" placeholder="如 1.5" /></label><label class="fld"><span>内存 MB（留空不修改）</span><input id="up-mem" type="number" min="0" step="1" value="${esc(memMb)}" placeholder="如 512" /></label></div>
          <div class="row mt16"><button class="btn primary" id="up-go">保存</button></div><div class="hint dim tiny mt10">docker update 不会重建容器；CPU/内存限制对运行中容器即时生效。</div>`, {});
        dr.body.querySelector('#up-go').addEventListener('click', async () => {
          const body = { restartPolicy: dr.body.querySelector('#up-policy').value, maximumRetryCount: Number(dr.body.querySelector('#up-retries').value || 0) };
          const cpusEl = dr.body.querySelector('#up-cpus').value.trim();
          const memEl = dr.body.querySelector('#up-mem').value.trim();
          if (cpusEl) body.cpus = cpusEl;
          if (memEl) body.memory = memEl + 'm';
          try { await ctx.api(`/api/docker/${encodeURIComponent(id)}/update`, { method: 'POST', body: JSON.stringify(body) }); FB.toast('容器限制已更新'); dr.close(); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        });
      }


      function openContainerRebuild(id, d) {
        const policy = d.restartPolicy?.name || 'no';
        const memMb = d.resources?.memory ? Math.round(d.resources.memory / 1024 / 1024) : '';
        const cpus = d.resources?.nanoCpus ? (d.resources.nanoCpus / 1e9).toFixed(2) : '';
        const dr = FB.drawer('重建容器 · ' + d.name, `<div class="hint dim tiny">将停止旧容器，按原端口、挂载、环境变量、网络和标签创建新容器；新容器启动成功后删除旧容器，失败自动回滚。容器 ID 会变化。</div>
          <label class="fld mt10"><span>镜像（必须是本机已有镜像）</span><input id="rb-image" value="${esc(d.image || '')}" autocomplete="off" /></label>
          <label class="fld"><span>重启策略</span><select id="rb-policy">${['no','on-failure','always','unless-stopped'].map((x) => `<option value="${x}" ${policy === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="fld"><span>on-failure 最大重试次数</span><input id="rb-retries" type="number" min="0" max="100" value="${d.restartPolicy?.maximumRetryCount || 0}" /></label>
          <div class="grid g2"><label class="fld"><span>CPU 核数（留空沿用）</span><input id="rb-cpus" type="number" step="0.01" min="0.01" max="128" value="${esc(cpus)}" placeholder="如 1.5" /></label><label class="fld"><span>内存 MB（留空沿用）</span><input id="rb-mem" type="number" min="0" step="1" value="${esc(memMb)}" placeholder="如 512" /></label></div>
          <div class="row wrap mt12" style="gap:8px"><button class="btn sm" id="rb-preview">${icon('search', 12)} 预检影响</button><button class="btn sm primary" id="rb-go" disabled>${icon('refresh', 12)} 确认重建</button></div>
          <div id="rb-out" class="mt12"></div>`, { wide: true });
        const out = dr.body.querySelector('#rb-out');
        const go = dr.body.querySelector('#rb-go');
        let previewed = false;
        let plan = null;
        const inputs = ['#rb-image', '#rb-policy', '#rb-retries', '#rb-cpus', '#rb-mem'].map((x) => dr.body.querySelector(x));
        const reset = () => { previewed = false; plan = null; go.disabled = true; out.innerHTML = ''; };
        inputs.forEach((el) => el.addEventListener('input', reset));
        inputs.forEach((el) => el.addEventListener('change', reset));
        const payload = (dryRun) => {
          const b = {
            image: dr.body.querySelector('#rb-image').value.trim(),
            restartPolicy: dr.body.querySelector('#rb-policy').value,
            maximumRetryCount: Number(dr.body.querySelector('#rb-retries').value || 0),
            dryRun,
          };
          const cpusEl = dr.body.querySelector('#rb-cpus').value.trim();
          const memEl = dr.body.querySelector('#rb-mem').value.trim();
          if (cpusEl !== '') b.cpus = cpusEl;
          if (memEl !== '') b.memoryMb = Number(memEl);
          return b;
        };
        dr.body.querySelector('#rb-preview').addEventListener('click', async () => {
          out.innerHTML = '<div class="dim small">预检中…</div>';
          try {
            const r = await ctx.api(`/api/docker/${encodeURIComponent(id)}/rebuild/preview`, { method: 'POST', body: JSON.stringify(payload(true)) });
            const x = r.data || {};
            const changed = Object.entries(x.changes || {}).filter(([, v]) => v.changed).map(([k, v]) => `<li>${esc(k)}：${esc(String(v.from))} → ${esc(String(v.to))}</li>`).join('') || '<li>配置未变化，仍会重建容器</li>';
            out.innerHTML = `<div class="card" style="box-shadow:none;border:1px solid var(--line)"><div class="card-body small">
              <div><b>变更</b></div><ul>${changed}</ul>
              <div><b>沿用</b></div><div class="dim tiny">环境变量 ${x.preserved?.env || 0} 条 · 挂载 ${x.preserved?.mounts || 0} 条 · 端口 ${x.preserved?.ports || 0} 条 · 网络 ${esc(x.preserved?.network || '')}</div>
              <div class="mt10"><b>等价命令</b></div><pre class="code log" style="max-height:180px">${esc(x.commandPreview || '')}</pre>
              ${(x.warnings || []).map((w) => `<div class="hint dim tiny">${esc(w)}</div>`).join('')}
            </div></div>`;
            plan = { planId: r.data?.planId, confirm: r.data?.confirm };
            previewed = true; go.disabled = false;
          } catch (e) { out.innerHTML = `<div class="hint" style="color:#f87171">${esc(FB.errorText(e))}</div>`; }
        });
        go.addEventListener('click', async () => {
          if (!previewed) return;
          const ok = await FB.confirm({ title: '确认重建容器', text: '旧容器会先停止并临时改名；新容器启动成功后删除旧容器。失败会自动回滚。重建期间服务短暂不可用。', okText: '重建' });
          if (!ok) return;
          go.disabled = true;
          try {
            if (!plan?.planId) throw new Error('计划已失效，请重新预检');
            const r = await ctx.api(`/api/docker/${encodeURIComponent(id)}/rebuild`, { method: 'POST', body: JSON.stringify({ planId: plan.planId, confirm: plan.confirm }) });
            const x = r.data || {};
            FB.toast('容器已重建：' + (x.id || '').slice(0, 12), 'ok');
            dr.close(); tab = 'containers'; render();
          } catch (e) { FB.toast(FB.errorText(e), 'err', 7000); go.disabled = false; }
        });
      }

      async function openRemoveContainer(id, name) {
        let info;
        try { info = (await ctx.api(`/api/docker/${encodeURIComponent(id)}/remove-preview`)).data; }
        catch (e) { FB.toast(e.message, 'err'); return; }
        const dr = FB.drawer('删除容器 · ' + name, `<div class="card" style="box-shadow:none;border:1px solid var(--line)"><div class="card-body small">
          <div class="row wrap" style="gap:8px">${badge(info.running ? '运行中' : '已停止', info.running ? 'warn' : 'mute')}${info.project ? `<span class="badge mute">Compose · ${esc(info.project)}</span>` : ''}</div>
          ${(info.warnings || []).map((w) => `<div class="hint mt8">${esc(w)}</div>`).join('')}
          <div class="mt12"><b>挂载</b></div>${(info.mounts || []).map((m) => `<div class="mono tiny dim">${esc(m.source || '')} → ${esc(m.destination || '')}${m.type === 'volume' ? ' · ' + esc(m.type) : ''}</div>`).join('') || '<div class="dim tiny">无挂载</div>'}
          <label class="row mt12"><input type="checkbox" id="rm-volumes" /><span>同时删除匿名卷（命名卷不会删除）</span></label>
          <div id="rm-err" class="hint" style="color:#f87171"></div>
        </div></div><div class="row wrap mt16" style="gap:8px">${info.running ? `<button class="btn sm" id="rm-stop">${icon('stop', 12)} 停止并删除</button><button class="btn sm danger" id="rm-force">${icon('trash', 12)} 强制删除</button>` : `<button class="btn sm danger" id="rm-run">${icon('trash', 12)} 删除容器</button>`}</div>`, {});
        const err = (m) => { dr.body.querySelector('#rm-err').textContent = m; };
        const remove = async (force) => {
          const volumes = dr.body.querySelector('#rm-volumes').checked;
          if (force) {
            const ok = await FB.confirm({ title: '强制删除运行中的容器', text: '会立即终止容器并删除容器元数据；命名数据卷默认保留。', okText: '强制删除' });
            if (!ok) return;
          }
          try {
            await ctx.api(`/api/docker/${encodeURIComponent(id)}/remove`, { method: 'POST', body: JSON.stringify({ confirm: 'REMOVE_CONTAINER', force, volumes }) });
            FB.toast('容器已删除'); dr.close(); render();
          } catch (e) { err(e.message); }
        };
        dr.body.querySelector('#rm-stop')?.addEventListener('click', async () => { try { await ctx.api(`/api/docker/${encodeURIComponent(id)}/stop`, { method: 'POST' }); await remove(false); } catch (e) { err(e.message); } });
        dr.body.querySelector('#rm-force')?.addEventListener('click', () => remove(true));
        dr.body.querySelector('#rm-run')?.addEventListener('click', () => remove(false));
      }

      function openContainerLogs(id, name) {
        const dr = FB.drawer('日志 · ' + name, `<div class="row mb10"><label class="row"><input type="checkbox" id="lg-follow" checked /><span>自动刷新 1.5s</span></label><div class="spacer" style="flex:1"></div><button class="btn sm ghost" id="lg-download">${icon('download', 12)} 下载</button></div><pre class="code log" id="lg-text">加载中…</pre>` , { wide: true });
        let live = true;
        let text = '';
        const load = async () => {
          if (!live || !document.body.contains(dr.box)) return;
          try {
            const r = await ctx.api(`/api/docker/${encodeURIComponent(id)}/logs?tail=400&timestamps=1`);
            text = r.logs || '(空)';
            dr.body.querySelector('#lg-text').textContent = text;
            dr.body.querySelector('#lg-text').scrollTop = dr.body.querySelector('#lg-text').scrollHeight;
          } catch (e) { dr.body.querySelector('#lg-text').textContent = '读取失败：' + e.message; }
          if (live && dr.body.querySelector('#lg-follow').checked) setTimeout(load, 1500);
        };
        dr.body.querySelector('#lg-follow').addEventListener('change', () => { if (dr.body.querySelector('#lg-follow').checked) load(); });
        dr.body.querySelector('#lg-download').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name + '-docker.log'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); });
        load();
      }

      async function openImageDetail(ref) {
        const dr = FB.drawer('镜像详情 · ' + ref, '<div class="dim small">加载中…</div>', { wide: true });
        try {
          const d = (await ctx.api('/api/docker/images/' + encodeURIComponent(ref) + '/detail')).data;
          const tags = (d.tags || []).map((x) => `<span class="badge mute mono">${esc(x)}</span>`).join(' ') || '<span class="dim">无标签</span>';
          const used = (d.usedBy || []).map((x) => `<span class="badge ${x.state === 'running' ? 'ok' : 'mute'}">${esc(x.name)} · ${esc(x.state)}</span>`).join(' ') || '<span class="dim">未被容器使用</span>';
          dr.body.innerHTML = `<dl class="kv">
            <dt>ID</dt><dd class="mono">${esc(String(d.id).slice(0, 24))}</dd><dt>引用</dt><dd class="mono">${esc(d.ref)}</dd>
            <dt>大小</dt><dd>${bytes(d.size)}</dd><dt>架构</dt><dd>${esc(d.architecture || '—')} / ${esc(d.os || '—')}</dd>
            <dt>创建</dt><dd>${esc(d.created || '—')}</dd><dt>入口</dt><dd class="mono">${esc((d.entrypoint || []).join(' ') || '—')}</dd>
            <dt>命令</dt><dd class="mono">${esc((d.cmd || []).join(' ') || '—')}</dd>
          </dl><div class="b mt16 mb6">标签</div><div class="row wrap" style="gap:6px">${tags}</div>
          <div class="b mt16 mb6">Repo Digests</div><div class="mono tiny dim" style="word-break:break-all">${esc((d.digests || []).join('\n') || '—')}</div>
          <div class="b mt16 mb6">使用容器</div><div class="row wrap" style="gap:6px">${used}</div>
          ${canWrite ? `<div class="row wrap mt16" style="gap:8px"><button class="btn sm" id="im-tag">${icon('plus', 12)} 打标签</button><button class="btn sm danger" id="im-rm">${icon('trash', 12)} 删除镜像</button></div>` : ''}`;
          dr.body.querySelector('#im-tag')?.addEventListener('click', () => openImageTag(ref));
          dr.body.querySelector('#im-rm')?.addEventListener('click', () => openImageRemove(ref, d.usedBy || []));
        } catch (e) { dr.body.innerHTML = FB.empty('warning', '读取镜像详情失败', esc(e.message)); }
      }

      function openImageTag(ref) {
        const dr = FB.drawer('镜像打标签', `<label class="fld"><span>目标引用</span><input id="tag-target" placeholder="例如 myrepo/nginx:1.27" autocomplete="off" /></label><div class="hint dim tiny">必须是 repo:tag；只在本机增加标签，不推送镜像。</div><div class="row mt16"><button class="btn primary" id="tag-go">保存标签</button></div>`, {});
        dr.body.querySelector('#tag-go').addEventListener('click', async () => {
          try { await ctx.api('/api/docker/images/' + encodeURIComponent(ref) + '/tag', { method: 'POST', body: JSON.stringify({ target: dr.body.querySelector('#tag-target').value.trim() }) }); FB.toast('标签已创建'); dr.close(); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        });
      }

      async function openImageRemove(ref, knownUsed) {
        let used = knownUsed;
        if (!used) { try { used = (await ctx.api('/api/docker/images/' + encodeURIComponent(ref) + '/detail')).data.usedBy || []; } catch { used = []; } }
        const dr = FB.drawer('删除镜像 · ' + ref, `<div class="small">${used.length ? `<div class="hint" style="color:#fbbf24">该镜像被 ${used.length} 个容器使用：${esc(used.map((x) => x.name).join(', '))}。普通删除会被 Docker 拒绝。</div>` : '<div class="dim">未被容器使用。</div>'}<label class="row mt12"><input type="checkbox" id="im-force" /><span>强制删除（可能影响使用该镜像的容器，需再次确认）</span></label><div id="im-msg" class="hint" style="color:#f87171"></div></div><div class="row mt16"><button class="btn danger" id="im-do">删除镜像</button></div>`, {});
        dr.body.querySelector('#im-do').addEventListener('click', async () => {
          const force = dr.body.querySelector('#im-force').checked;
          if (force) { const ok = await FB.confirm({ title: '强制删除镜像', text: '被引用的镜像强制删除后，相关容器可能无法重建。', okText: '强制删除' }); if (!ok) return; }
          try { await ctx.api('/api/docker/images/' + encodeURIComponent(ref) + '/remove', { method: 'POST', body: JSON.stringify({ confirm: 'REMOVE_IMAGE', force }) }); FB.toast('镜像已删除'); dr.close(); render(); }
          catch (e) { dr.body.querySelector('#im-msg').textContent = e.message; }
        });
      }

      function openImagePull() {
        const dr = FB.drawer('拉取镜像', `<label class="fld"><span>镜像引用</span><input id="pull-ref" placeholder="例如 nginx:1.27 或 ghcr.io/owner/app:tag" autocomplete="off" /></label><div class="hint dim tiny">后台任务执行，可关闭抽屉；可在任务中心查看进度。</div><div class="row mt16"><button class="btn primary" id="pull-go">开始拉取</button></div><pre class="code log mt12" id="pull-log" style="display:none;max-height:260px"></pre>`, { wide: true });
        dr.body.querySelector('#pull-go').addEventListener('click', async () => {
          const ref = dr.body.querySelector('#pull-ref').value.trim();
          if (!ref) { FB.toast('请填写镜像引用', 'err'); return; }
          const go = dr.body.querySelector('#pull-go'); const log = dr.body.querySelector('#pull-log'); go.disabled = true; log.style.display = '';
          try {
            const r = await ctx.api('/api/docker/images/pull', { method: 'POST', body: JSON.stringify({ ref }) });
            const jobId = r.data?.job?.id;
            if (!jobId) throw new Error('任务未创建');
            log.textContent = '任务已创建：' + jobId + '\n';
            let terminal = false;
            const tick = async () => {
              if (!document.body.contains(dr.box)) return;
              try {
                const jr = await ctx.api('/api/jobs/' + encodeURIComponent(jobId));
                const j = jr.data?.job || {};
                log.textContent = (jr.data?.logTail || j.logTail || []).join('\n') + '\n[' + (j.state || j.status || '') + ']';
                log.scrollTop = log.scrollHeight;
                if (['succeeded','failed','canceled'].includes(j.state || j.status)) { terminal = true; if (j.state === 'succeeded' || j.status === 'succeeded') { FB.toast('镜像拉取完成'); setTimeout(render, 400); } else FB.toast(j.error || '拉取失败', 'err'); return; }
              } catch (e) { log.textContent += '\n轮询失败：' + e.message; }
              if (!terminal) setTimeout(tick, 800);
            };
            tick();
          } catch (e) { FB.toast(e.message, 'err'); go.disabled = false; }
        });
      }

      function openNetworkCreate() {
        const dr = FB.drawer('新建 Docker 网络', `<label class="fld"><span>名称</span><input id="nw-name" placeholder="例如 app-net" autocomplete="off" /></label><label class="fld"><span>子网（可选）</span><input id="nw-subnet" placeholder="例如 172.20.0.0/16" autocomplete="off" /></label><label class="fld"><span>网关（可选，填写时必须填子网）</span><input id="nw-gw" placeholder="例如 172.20.0.1" autocomplete="off" /></label><label class="row"><input type="checkbox" id="nw-internal" /><span>内部网络（禁止外部访问）</span></label><div class="row mt16"><button class="btn primary" id="nw-go">创建</button></div>`, {});
        dr.body.querySelector('#nw-go').addEventListener('click', async () => {
          try { await ctx.api('/api/docker/networks', { method: 'POST', body: JSON.stringify({ name: dr.body.querySelector('#nw-name').value.trim(), subnet: dr.body.querySelector('#nw-subnet').value.trim(), gateway: dr.body.querySelector('#nw-gw').value.trim(), internal: dr.body.querySelector('#nw-internal').checked }) }); FB.toast('网络已创建'); dr.close(); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        });
      }

      async function showNetworkDetail(name) {
        const dr = FB.drawer('网络详情 · ' + name, '<div class="dim small">加载中…</div>', { wide: true });
        try { const d = (await ctx.api('/api/docker/networks/' + encodeURIComponent(name) + '/detail')).data; dr.body.innerHTML = `<dl class="kv"><dt>名称</dt><dd>${esc(d.name)}</dd><dt>驱动</dt><dd>${esc(d.driver)}</dd><dt>范围</dt><dd>${esc(d.scope)}</dd><dt>子网</dt><dd class="mono">${esc(d.subnet || '—')}</dd><dt>网关</dt><dd class="mono">${esc(d.gateway || '—')}</dd><dt>内部网络</dt><dd>${d.internal ? '是' : '否'}</dd><dt>创建</dt><dd>${esc(d.created || '—')}</dd></dl><div class="b mt16 mb6">连接容器</div><div class="row wrap" style="gap:6px">${(d.containers || []).map((c) => `<span class="badge mute">${esc(c.name)}${c.ipv4 ? ' · ' + esc(c.ipv4) : ''}</span>`).join(' ') || '<span class="dim">无</span>'}</div>`; }
        catch (e) { dr.body.innerHTML = FB.empty('warning', '读取网络详情失败', esc(e.message)); }
      }

      async function removeNetworkConfirm(name) {
        let d = null; try { d = (await ctx.api('/api/docker/networks/' + encodeURIComponent(name) + '/detail')).data; } catch {}
        const ok = await FB.confirm({ title: '删除网络 · ' + name, text: (d?.containers || []).length ? `仍有 ${d.containers.length} 个容器连接，Docker 会拒绝删除。` : '删除后不可恢复；不会影响容器本身。', okText: '删除' });
        if (!ok) return;
        try { await ctx.api('/api/docker/networks/' + encodeURIComponent(name), { method: 'DELETE' }); FB.toast('网络已删除'); render(); } catch (e) { FB.toast(e.message, 'err'); }
      }

      function openVolumeCreate() {
        const dr = FB.drawer('新建数据卷', `<label class="fld"><span>名称</span><input id="vol-name" placeholder="例如 app-data" autocomplete="off" /></label><div class="hint dim tiny">创建 named volume；不会挂载到容器，需在容器或 Compose 中引用。</div><div class="row mt16"><button class="btn primary" id="vol-go">创建</button></div>`, {});
        dr.body.querySelector('#vol-go').addEventListener('click', async () => {
          try { await ctx.api('/api/docker/volumes', { method: 'POST', body: JSON.stringify({ name: dr.body.querySelector('#vol-name').value.trim() }) }); FB.toast('数据卷已创建'); dr.close(); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        });
      }

      async function showVolumeDetail(name) {
        const dr = FB.drawer('数据卷详情 · ' + name, '<div class="dim small">加载中…</div>', { wide: true });
        try { const d = (await ctx.api('/api/docker/volumes/' + encodeURIComponent(name) + '/detail')).data; dr.body.innerHTML = `<dl class="kv"><dt>名称</dt><dd>${esc(d.name)}</dd><dt>驱动</dt><dd>${esc(d.driver)}</dd><dt>挂载点</dt><dd class="mono" style="word-break:break-all">${esc(d.mountpoint || '—')}</dd><dt>创建</dt><dd>${esc(d.created || '—')}</dd><dt>占用</dt><dd>${d.sizeBytes == null ? '未读取' : bytes(d.sizeBytes)}</dd></dl><div class="b mt16 mb6">引用容器</div><div class="row wrap" style="gap:6px">${(d.containers || []).map((c) => `<span class="badge mute">${esc(c.name)} · ${esc(c.state)}</span>`).join(' ') || '<span class="dim">无</span>'}</div>`; }
        catch (e) { dr.body.innerHTML = FB.empty('warning', '读取数据卷详情失败', esc(e.message)); }
      }

      async function removeVolumeConfirm(name) {
        let d = null; try { d = (await ctx.api('/api/docker/volumes/' + encodeURIComponent(name) + '/detail')).data; } catch {}
        const ok = await FB.confirm({ title: '删除数据卷 · ' + name, text: (d?.containers || []).length ? `仍有 ${d.containers.length} 个容器引用，Docker 会拒绝删除。` : '数据卷内容会被永久删除，不可恢复。', okText: '删除' });
        if (!ok) return;
        try { await ctx.api('/api/docker/volumes/' + encodeURIComponent(name), { method: 'DELETE' }); FB.toast('数据卷已删除'); render(); } catch (e) { FB.toast(e.message, 'err'); }
      }

      async function openPrune(kind = 'images') {
        let allUnused = false;
        let preview = null;
        const selected = new Set();
        const dr = FB.drawer('清理未使用资源', '<div class="dim small">加载预演清单…</div>', { wide: true });
        const kinds = [
          ['images', '镜像', '默认仅悬空层；可切换全部未使用'],
          ['networks', '网络', '只删未被容器引用的网络'],
          ['volumes', '本地卷', '默认仅匿名且未挂载；命名卷逐项勾选'],
          ['builder', '构建缓存', '只清缓存，不影响镜像'],
        ];

        function defaultSelect(r) {
          selected.clear();
          for (const it of r.items || []) {
            if (r.kind === 'volumes') { if (it.anonymous) selected.add(it.id); }
            else selected.add(it.id);
          }
        }

        function paint() {
          if (!preview) return;
          const list = preview.items || [];
          const rows = list.map((it) => {
            const checked = selected.has(it.id) ? 'checked' : '';
            const named = preview.kind === 'volumes' && !it.anonymous;
            return `<tr data-anchor="${preview.kind === 'images' ? 'image-' : preview.kind === 'networks' ? 'network-' : preview.kind === 'volumes' ? 'volume-' : 'builder-'}${esc(it.name)}">
              <td><label class="row" style="gap:7px;cursor:pointer"><input type="checkbox" class="pr-cb" data-id="${esc(it.id)}" ${checked} /><span class="mono" style="word-break:break-all">${esc(it.name)}</span></label>
                ${named ? `<div class="tiny" style="color:var(--amber)">命名卷 · 需单独确认 · ${esc(it.mountpoint || '')}</div>` : ''}
                ${it.project ? `<div class="dim tiny">项目 ${esc(it.project)}</div>` : ''}
              </td>
              <td class="num nowrap">${esc(it.size || bytes(it.sizeBytes || 0))}</td>
              <td><span class="badge mute">${esc(it.owner || 'unknown')}</span></td>
              <td class="dim tiny">${esc(it.lastUsed || '—')}</td>
            </tr>`;
          }).join('');
          dr.body.innerHTML = `
            <div class="tabs" id="pr-kinds">${kinds.map(([k, label]) => `<button class="tab ${preview.kind === k ? 'active' : ''}" data-kind="${k}" title="${esc(kinds.find((x) => x[0] === k)[2])}">${label}</button>`).join('')}</div>
            <div class="row wrap mt10"><span class="badge info">${preview.count} 项</span><span class="badge warn">可释放 ${bytes(preview.reclaimBytes || 0)}</span><span class="dim tiny">${esc(preview.note || '')}</span><div class="spacer" style="flex:1"></div>
              <button class="btn sm ghost" id="pr-refresh">${icon('refresh', 12)} 重新预演</button></div>
            ${preview.kind === 'images' ? `<label class="fld mt10"><span><input type="checkbox" id="pr-all" ${allUnused ? 'checked' : ''} /> 全部未使用镜像 <span class="dim tiny">（会删除所有未被引用的镜像，不只是悬空层）</span></span></label>` : ''}
            ${preview.kind === 'volumes' ? `<div class="hint dim tiny mt10">默认只勾选匿名卷。命名卷即使未被挂载也会保留，必须逐项勾选；卷内数据删除后不可恢复。</div>` : ''}
            <div class="table-wrap mt10"><table class="tbl"><thead><tr><th><label class="row" style="gap:7px"><input type="checkbox" id="pr-all-items" /> 名称</label></th><th class="right">大小</th><th>归属</th><th>最近使用</th></tr></thead>
              <tbody>${rows || `<tr><td colspan="4">${FB.empty('check', '没有可清理项', '当前没有符合条件的未使用资源')}</td></tr>`}</tbody></table></div>
            <div class="row mt12"><span class="dim small">已选 <b id="pr-selected">${selected.size}</b> 项</span><div class="spacer" style="flex:1"></div><button class="btn danger" id="pr-run" ${selected.size ? '' : 'disabled'}>${icon('trash', 12)} 执行清理</button></div>`;

          dr.body.querySelectorAll('#pr-kinds .tab').forEach((b) => b.addEventListener('click', () => {
            kind = b.dataset.kind;
            load();
          }));
          dr.body.querySelector('#pr-refresh')?.addEventListener('click', load);
          dr.body.querySelector('#pr-all')?.addEventListener('change', (e) => { allUnused = e.target.checked; load(); });
          dr.body.querySelectorAll('.pr-cb').forEach((cb) => cb.addEventListener('change', () => {
            if (cb.checked) selected.add(cb.dataset.id); else selected.delete(cb.dataset.id);
            const n = dr.body.querySelector('#pr-selected');
            if (n) n.textContent = selected.size;
            const btn = dr.body.querySelector('#pr-run');
            if (btn) btn.disabled = selected.size === 0;
          }));
          const allBox = dr.body.querySelector('#pr-all-items');
          if (allBox) {
            const eligible = list.filter((it) => preview.kind !== 'volumes' || it.anonymous);
            allBox.checked = eligible.length > 0 && eligible.every((it) => selected.has(it.id));
            allBox.addEventListener('change', () => {
              if (allBox.checked) for (const it of eligible) selected.add(it.id);
              else for (const it of eligible) selected.delete(it.id);
              paint();
            });
          }
          dr.body.querySelector('#pr-run')?.addEventListener('click', run);
        }

        async function load() {
          dr.body.innerHTML = '<div class="dim small">加载预演清单…</div>';
          try {
            preview = await ctx.api(`/api/docker/prune/preview?kind=${encodeURIComponent(kind)}${allUnused ? '&allUnused=1' : ''}`);
            defaultSelect(preview);
            paint();
          } catch (e) {
            dr.body.innerHTML = FB.empty('warning', '预演失败', esc(e.message));
          }
        }

        async function run() {
          const ids = [...selected];
          if (!ids.length) { FB.toast('请先逐项勾选要清理的资源', 'warn'); return; }
          const names = (preview.items || []).filter((x) => selected.has(x.id)).map((x) => x.name);
          const namedVolumes = (preview.items || []).filter((x) => selected.has(x.id) && preview.kind === 'volumes' && !x.anonymous);
          FB.modal({
            title: `执行清理 · ${preview.kind}`,
            danger: true,
            body: `<div class="small" style="line-height:1.7">将删除 <b>${ids.length}</b> 项，预计释放 <b>${bytes(preview.reclaimBytes || 0)}</b>。实际释放以 docker system df 为准。</div>
              <div class="hint dim tiny mt8">${names.slice(0, 12).map(esc).join('、')}${names.length > 12 ? ` 等 ${names.length} 项` : ''}</div>
              ${namedVolumes.length ? `<div class="warning small mt8" style="color:var(--amber)">包含命名卷：${namedVolumes.map((x) => esc(x.name)).join('、')}。数据删除后不可恢复。</div>` : ''}
              <label class="fld mt10"><span>输入数量 <b>${ids.length}</b> 校验</span><input id="pr-confirm-count" inputmode="numeric" autocomplete="off" placeholder="${ids.length}" /></label>
              ${namedVolumes.length ? `<label class="fld"><span><input type="checkbox" id="pr-named-ack" /> 我已确认命名卷数据将永久删除</span></label>` : ''}`,
            okText: '确认执行',
            onOk: async (box) => {
              if (String(box.querySelector('#pr-confirm-count').value || '').trim() !== String(ids.length)) { FB.toast('输入数量不一致', 'err'); return false; }
              if (namedVolumes.length && !box.querySelector('#pr-named-ack')?.checked) { FB.toast('请确认命名卷风险', 'err'); return false; }
              try {
                const r = await ctx.api('/api/docker/prune', { method: 'POST', body: JSON.stringify({ kind: preview.kind, ids, idSetHash: preview.idSetHash, confirm: 'PRUNE' }) });
                FB.toast(`清理完成：成功 ${r.succeeded}，失败 ${r.failed}，df 差值 ${bytes(r.dfDeltaBytes || 0)}`, r.failed ? 'warn' : 'ok', 7000);
                await load();
                render();
                return true;
              } catch (e) {
                FB.toast(e.message, 'err', 7000);
                return false;
              }
            },
          });
        }

        await load();
      }

      host.querySelectorAll('#dk-tabs .tab').forEach((t) => t.addEventListener('click', () => {
        host.querySelectorAll('#dk-tabs .tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        tab = t.dataset.tab;
        query = '';
        const q = host.querySelector('#dk-search');
        if (q) q.value = '';
        render();
      }));
      host.querySelectorAll('#dk-filter .tab').forEach((t) => t.addEventListener('click', () => {
        host.querySelectorAll('#dk-filter .tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active'); filterRunning = t.dataset.f; render();
      }));
      host.querySelector('#dk-search').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); applySearch(); });
      host.querySelectorAll('#dk-batch [data-batch]').forEach((b) => b.addEventListener('click', () => runBatch(b.dataset.batch)));
      host.querySelector('#dk-refresh').addEventListener('click', render);
      host.querySelector('#dk-prune').addEventListener('click', () => openPrune('images'));
      host.querySelector('#dk-disk-refresh')?.addEventListener('click', renderDisk);

      await render();
      this.refresh = render;
      const off = FB.onStream('change', () => { if (!document.hidden && tab === 'containers') render().catch(() => {}); });
      timer = setInterval(async () => {
        if (!document.body.contains(host)) { clearInterval(timer); return; }
        if (document.hidden || !last?.available) return;
        try { const d = await ctx.api('/api/docker'); last = d; renderStats(d); if (tab === 'overview') loadEvents().catch(() => {}); }
        catch {}
      }, 8000);
      return () => { off(); clearInterval(timer); };
    },
  };
})();
