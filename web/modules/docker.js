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
      let tab = 'overview';
      let timer = null;
      let last = null;

      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>探测 Docker…</h4></div>`;
      try { last = await ctx.api('/api/docker'); }
      catch (e) { last = { available: false, reason: e.message, list: [] }; }


      host.innerHTML = `
        <div id="onepanel-card" class="card mb16 fade-up" data-anchor="app-onepanel"><div class="card-body dim small">正在探测 1Panel 实例…</div></div>
        <div class="grid g4" id="docker-overview" data-anchor="docker-overview"></div>
        <div class="card mt16 fade-up" id="dk-disk-card"><div class="card-head"><div><div class="card-title">磁盘占用</div><div class="card-sub">镜像 / 容器 / 本地卷 / 构建缓存 · 对齐 1Panel</div></div><div class="spacer"></div><button class="btn sm ghost" id="dk-disk-refresh">${icon('refresh', 12)} 刷新</button></div><div class="card-body" id="dk-disk"><div class="dim small">读取 docker system df…</div></div></div>
        <div class="card mt16 fade-up">
          <div class="toolbar">
            <div class="tabs" id="dk-tabs">
              <button class="tab active" data-tab="overview">概览</button>
              <button class="tab" data-tab="containers">容器</button>
              <button class="tab" data-tab="images">镜像</button>
              <button class="tab" data-tab="networks">网络</button>
              <button class="tab" data-tab="volumes">数据卷</button>
            </div>
            <div class="spacer"></div>
            <div class="tabs" id="dk-filter"><button class="tab active" data-f="all">全部</button><button class="tab" data-f="running">运行中</button><button class="tab" data-f="stopped">已停止</button></div>
            <button class="btn sm ghost" id="dk-prune">${icon('trash', 13)} 清理未使用资源</button>
            <button class="btn sm" id="dk-refresh">${icon('refresh', 13)} 刷新</button>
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

      async function render() {
        const oldWrap = host.querySelector('#dk-panel .table-wrap');
        const scrollTop = oldWrap ? oldWrap.scrollTop : 0;
        const d = await ctx.api('/api/docker');
        last = d;
        renderStats(d);
        renderDisk();
        if (!d.available) {
          host.querySelector('#dk-panel').innerHTML = FB.empty('docker', 'Docker 不可用', esc(d.reason || '未检测到可用的 docker 守护进程') + '<br><br>请在 fnOS 应用中心安装并启动 Docker；1Panel 实例仍可在上方独立管理。');
          return;
        }
        if (tab === 'overview') {
          host.querySelector('#dk-panel').innerHTML = '<div id="dk-config"><div class="dim small">加载 Docker 配置…</div></div>';
          loadConfig();
        } else if (tab === 'containers') {
          const shown = d.list.filter((c) => filterRunning === 'all' || (filterRunning === 'running' ? c.running : !c.running));
          const rows = shown.map((c) => `<tr data-anchor="container-${esc(c.id)}" id="container-${esc(c.id)}">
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
              <button class="btn sm ghost js-act" data-id="${esc(c.id)}" data-act="remove" title="删除" style="color:#ffb0b0">${icon('trash', 12)}</button>
            </td></tr>`).join('');
          host.querySelector('#dk-panel').innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr>
            <th>名称</th><th>镜像</th><th>状态</th><th>端口 / 打开</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="5">${FB.empty('docker', filterRunning === 'running' ? '当前没有运行中的容器' : filterRunning === 'stopped' ? '当前没有已停止的容器' : '暂无容器', '在应用中心手动安装，或使用 docker run')}</td></tr>`}</tbody></table></div>`;
          bindContainer();
          const wrap = host.querySelector('#dk-panel .table-wrap');
          if (wrap) wrap.scrollTop = scrollTop;
        } else if (tab === 'images') {
          try {
            const im = await ctx.api('/api/docker/images');
            host.querySelector('#dk-panel').innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>仓库</th><th>标签</th><th class="right">大小</th><th>创建</th><th></th></tr></thead><tbody>
              ${im.list.map((i) => { const key = `${i.repo}:${i.tag}`; return `<tr data-anchor="image-${esc(key)}" id="image-${esc(key)}"><td class="mono">${esc(i.repo)}</td><td>${badge(i.tag, 'info')}</td><td class="num">${esc(i.size)}</td><td class="dim">${esc(i.created)}</td><td class="right"><button class="btn sm ghost js-anchor" data-anchor="${esc(key)}">${icon('info', 11)} 查看</button></td></tr>`; }).join('')}
            </tbody></table></div>`;
            host.querySelectorAll('.js-anchor').forEach((b) => b.addEventListener('click', () => FB.goto('/docker', '#image-' + b.dataset.anchor)));
          } catch (e) { host.querySelector('#dk-panel').innerHTML = FB.empty('warning', '读取镜像失败', esc(e.message)); }
        } else if (tab === 'networks') {
          try {
            const nw = await ctx.api('/api/docker/networks');
            host.querySelector('#dk-panel').innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>名称</th><th>驱动</th><th>范围</th><th>ID</th><th></th></tr></thead><tbody>
              ${nw.list.map((n) => `<tr data-anchor="network-${esc(n.name)}" id="network-${esc(n.name)}"><td>${esc(n.name)}</td><td>${badge(n.driver, 'mute')}</td><td>${esc(n.scope)}</td><td class="mono dim">${esc(String(n.id).slice(0, 12))}</td><td class="right"><button class="btn sm ghost js-anchor" data-anchor="${esc(n.name)}" data-kind="network">${icon('info', 11)} 查看</button></td></tr>`).join('')}
            </tbody></table></div>`;
            host.querySelectorAll('.js-anchor').forEach((b) => b.addEventListener('click', () => FB.goto('/docker', '#network-' + b.dataset.anchor)));
          } catch (e) { host.querySelector('#dk-panel').innerHTML = FB.empty('warning', '读取网络失败', esc(e.message)); }
        } else {
          try {
            const vl = await ctx.api('/api/docker/volumes');
            host.querySelector('#dk-panel').innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>名称</th><th>驱动</th><th>挂载点</th><th></th></tr></thead><tbody>
              ${vl.list.map((v) => `<tr data-anchor="volume-${esc(v.name)}" id="volume-${esc(v.name)}"><td>${esc(v.name)}</td><td>${badge(v.driver, 'mute')}</td><td class="mono dim">${esc(v.mountpoint || '—')}</td><td class="right"><button class="btn sm ghost js-anchor" data-anchor="${esc(v.name)}">${icon('info', 11)} 查看</button></td></tr>`).join('')}
            </tbody></table></div>`;
            host.querySelectorAll('.js-anchor').forEach((b) => b.addEventListener('click', () => FB.goto('/docker', '#volume-' + b.dataset.anchor)));
          } catch (e) { host.querySelector('#dk-panel').innerHTML = FB.empty('warning', '读取数据卷失败', esc(e.message)); }
        }
      }

      function bindContainer() {
        host.querySelectorAll('.js-act').forEach((b) => b.addEventListener('click', async () => {
          const act = b.dataset.act;
          if (act === 'remove') {
            const ok = await FB.confirm({ title: '删除容器', text: '将强制删除该容器（镜像与数据卷保留）。', okText: '删除' });
            if (!ok) return;
          }
          try { await ctx.api(`/api/docker/${encodeURIComponent(b.dataset.id)}/${act}`, { method: 'POST' }); FB.toast('操作完成'); render(); }
          catch (e) { FB.toast(e.message, 'err'); }
        }));
        host.querySelectorAll('.js-detail').forEach((b) => b.addEventListener('click', async () => {
          const dr = FB.drawer('容器详情 · ' + b.dataset.name, '<div class="dim small">加载中…</div>', { wide: true });
          try {
            const r = await ctx.api(`/api/docker/${encodeURIComponent(b.dataset.id)}/detail`);
            const d = r.detail || {};
            const rows = [
              ['名称', d.name], ['镜像', d.image], ['状态', `${d.state || ''} / ${d.restart || ''}`],
              ['网络', d.networkMode || ''], ['Compose 项目', d.compose?.project || ''],
              ['Compose 文件', d.compose?.file || ''], ['工作目录', d.compose?.workingDir || ''],
              ['服务名', d.compose?.service || ''],
            ].map(([k, v]) => `<dt>${esc(k)}</dt><dd class="mono" style="word-break:break-all">${esc(v || '—')}</dd>`).join('');
            const mounts = (d.mounts || []).map((m) => `<div class="mono small">${esc(m.source || '')} → ${esc(m.destination || '')}${m.rw ? '' : ' (ro)'}</div>`).join('') || '<div class="dim small">无挂载</div>';
            const ports = (d.ports || []).map((p) => `<span class="badge mute">${esc((p.host ? p.ip + ':' : '') + (p.host || p.container) + ' → ' + p.container + '/' + (p.protocol || 'tcp'))}</span>`).join(' ') || '<span class="dim small">无端口</span>';
            const env = (d.env || []).map((e) => `<span class="badge mute">${esc(e)}</span>`).join(' ') || '<span class="dim small">无敏感环境变量</span>';
            dr.body.innerHTML = `<dl class="kv">${rows}</dl>
              <div class="b mt16 mb6">端口</div><div class="row wrap" style="gap:6px">${ports}</div>
              <div class="b mt16 mb6">挂载</div>${mounts}
              <div class="b mt16 mb6">环境（仅安全字段）</div><div class="row wrap" style="gap:6px">${env}</div>
              <div class="hint dim tiny mt16">只读详情，不会修改容器；启停/删除仍在列表按钮中显式操作。</div>`;
          } catch (e) { dr.body.innerHTML = FB.empty('warning', '读取详情失败', esc(e.message)); }
        }));
        host.querySelectorAll('.js-logs').forEach((b) => b.addEventListener('click', async () => {
          const dr = FB.drawer('日志 · ' + b.dataset.name, '<div class="dim small">加载中…</div>', { wide: true });
          try { const r = await ctx.api(`/api/docker/${encodeURIComponent(b.dataset.id)}/logs?tail=400`); dr.body.innerHTML = `<pre class="code log">${esc(r.logs || '(空)')}</pre>`; }
          catch (e) { dr.body.innerHTML = FB.empty('warning', '读取日志失败', esc(e.message)); }
        }));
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
                const r = await ctx.api('/api/docker/prune', { method: 'POST', body: JSON.stringify({ kind: preview.kind, ids }) });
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
        render();
      }));
      host.querySelectorAll('#dk-filter .tab').forEach((t) => t.addEventListener('click', () => {
        host.querySelectorAll('#dk-filter .tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active'); filterRunning = t.dataset.f; render();
      }));
      host.querySelector('#dk-refresh').addEventListener('click', render);
      host.querySelector('#dk-prune').addEventListener('click', () => openPrune('images'));
      host.querySelector('#dk-disk-refresh')?.addEventListener('click', renderDisk);

      async function loadOnePanel() {
        const box = host.querySelector('#onepanel-card');
        if (!box) return;
        try {
          const p = await ctx.api('/api/onepanel');
          if (!p.installed) {
            box.innerHTML = `<div class="card-body"><div class="row wrap"><b>1Panel 实例</b>${badge('未安装', 'mute')}<span class="spacer" style="flex:1"></span><span class="dim tiny">FnBox 不会自动安装 1Panel；安装需在 NAS 终端按官方文档执行。</span></div></div>`;
            return;
          }
          const rootReady = p.rootAuth && p.rootAuth.configured;
          box.innerHTML = `<div class="card-head"><div><div class="card-title">1Panel 实例</div><div class="card-sub">独立管理 · ${esc(p.version || '已安装')} · 端口 ${p.port}</div></div><div class="spacer"></div>${badge(p.running ? '运行中' : '已停止', p.running ? 'ok' : 'warn')}</div>
            <div class="card-body">
              <div class="row wrap" style="gap:7px">
                ${p.url ? `<a class="btn sm" href="${esc(p.url)}" target="_blank" rel="noopener">${icon('external', 12)} 打开 1Panel</a>` : `<span class="badge warn">读取到安全入口后显示 1Panel 地址</span>`}
                ${p.running ? `<button class="btn sm ghost" data-op="stop">${icon('pause', 12)} 停止</button><button class="btn sm ghost" data-op="restart">${icon('refresh', 12)} 重启</button>` : `<button class="btn sm" data-op="start">${icon('play', 12)} 启动</button>`}
                <button class="btn sm ghost" data-op="uninstall" style="color:#ffb0b0">${icon('trash', 12)} 卸载 1Panel</button>
              </div>
              <div class="hint dim tiny mt10">${rootReady ? '应用以 root 运行，启停/卸载直接通过单点执行器调用 1pctl。' : '若运行身份不是 root，启停/卸载会被拒绝；请检查 fpk 的 privilege 配置并重装。'} 卸载只会调用 1Panel 自身卸载脚本，<b>不会删除 Docker 容器、其它应用或数据卷</b>。</div>
            </div>`;
          box.querySelectorAll('[data-op]').forEach((b) => b.addEventListener('click', async () => {
            const action = b.dataset.op;
            if (!rootReady) { FB.toast('当前不是 root 运行', 'err', 5000); FB.go('settings'); return; }
            if (action === 'uninstall') {
              let impact;
              try { impact = await ctx.api('/api/onepanel/impact'); } catch (e) { FB.toast(e.message, 'err'); return; }
              const items = (impact.containers || []).map((x) => `<li><b>${esc(x.name)}</b> <span class="dim tiny">${esc(x.image)}</span></li>`).join('') || '<li class="dim">未发现 1Panel 专属容器</li>';
              const deps = (impact.dependent || []).map((x) => `<li><b>${esc(x.name)}</b> <span class="dim tiny">${esc(x.image)} · ${esc(x.state)}</span></li>`).join('') || '<li class="dim">未发现关联依赖</li>';
              FB.modal({ title: '卸载 1Panel · 影响清单', wide: true, body: `<div class="b">1Panel 自身容器</div><ul class="small dim">${items}</ul><div class="b mt10">1Panel 管理的其它项目（不会被停止或删除）</div><ul class="small dim">${deps}</ul><div class="hint dim tiny mt10">${esc(impact.note)} 卸载前会自动备份 1Panel 数据目录。若未配置 root，请先去设置。</div><label class="fld mt10"><span><input type="checkbox" id="op-ack" /> 我已核对影响清单</span></label><label class="fld"><span>输入 <b>UNINSTALL_1PANEL</b> 确认</span><input id="op-confirm" placeholder="UNINSTALL_1PANEL" autocomplete="off" /></label>`, okText: '备份并卸载', onOk: async (box2) => {
                if (!box2.querySelector('#op-ack').checked) { FB.toast('请先核对影响清单', 'err'); return false; }
                if (box2.querySelector('#op-confirm').value.trim() !== 'UNINSTALL_1PANEL') { FB.toast('确认词不正确', 'err'); return false; }
                try { const r = await ctx.api('/api/onepanel/action', { method: 'POST', body: JSON.stringify({ action: 'uninstall', confirm: 'UNINSTALL_1PANEL' }) }); FB.toast('1Panel 已卸载' + (r.backup ? '，备份：' + r.backup.path : ''), 'ok', 7000); loadOnePanel(); return true; }
                catch (e) { FB.toast(e.message, 'err', 8000); return false; }
              } });
              return;
            }
            try { await ctx.api('/api/onepanel/action', { method: 'POST', body: JSON.stringify({ action }) }); FB.toast('1Panel ' + (action === 'stop' ? '已停止' : action === 'start' ? '已启动' : '已重启')); loadOnePanel(); }
            catch (e) { FB.toast(e.message, 'err', 7000); }
          }));
        } catch (e) { box.innerHTML = `<div class="card-body small" style="color:var(--muted)">1Panel 探测失败：${esc(e.message)}</div>`; }
      }

      await render();
      await loadOnePanel();
      this.refresh = render;
      const off = FB.onStream('change', () => { if (!document.hidden && tab === 'containers') render().catch(() => {}); });
      return () => off();
    },
  };
})();
