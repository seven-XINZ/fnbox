(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc, bytes } = FB;
  const SCHEME = 'ht' + 'tp://';

  function field(label, id, value, hint, opts = '') {
    return `<label class="fld"><span>${label}</span><input ${opts} id="${id}" value="${esc(value ?? '')}" /><div class="hint">${hint}</div></label>`;
  }

  function discoveredCard(x) {
    const running = badge(x.running ? '运行中' : '已停止', x.running ? 'ok' : 'mute');
    const urls = (x.urls || []).map((u) => `<a class="btn sm port-link" href="${esc(u.url)}" target="_blank" rel="noopener">${icon('external', 11)} ${esc(u.label || u.port)}</a>`).join('');
    const anchor = `app-${x.id || x.name || 'unknown'}`.replace(/[^a-zA-Z0-9_.:-]/g, '-');
    return `<div class="app-card discovered-card" data-anchor="${esc(anchor)}" id="${esc(anchor)}">
      <div class="app-head"><div class="app-ico">${esc((x.name || '?').slice(0, 1))}</div>
        <div style="min-width:0"><div class="app-name">${esc(x.name)}</div><div class="dim tiny mono">${esc(x.kind === 'compose' ? 'Compose 项目' : x.kind === 'fnos' ? 'fnOS 应用' : 'Docker 容器')}${x.containers ? ' · ' + x.containers + ' 个容器' : ''}</div></div></div>
      <div class="app-desc">${esc(x.status || (x.running ? '运行中' : '已停止'))}${x.composeFile ? '<br><span class="mono tiny">' + esc(x.composeFile) + '</span>' : ''}</div>
      <div class="app-foot">${running}${x.readOnly ? badge('只读纳管', 'info') : badge('自动纳管', 'ok')}
        <div class="spacer" style="flex:1"></div>
        ${urls || ''}${x.kind !== 'fnos' ? `<button class="btn sm ghost js-goto-docker" data-cid="${esc(x.containerId || '')}" data-project="${esc(x.project || x.name || '')}">${icon('docker', 12)} Docker 详情</button>` : ''}
      </div>
    </div>`;
  }

  M.apps = {
    async mount(host, ctx) {
      let timer = null;
      let data = null;
      let tab = 'discovered';
      let filter = '';
      let fpkBusy = false;

      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>读取应用与已发现项目…</h4></div>`;

      async function fetchAll(reselect = false) {
        const [apps, sources, fpk] = await Promise.all([
          ctx.api('/api/apps'),
          ctx.api('/api/apps/sources').catch(() => ({ sources: [] })),
          ctx.api('/api/apps/fpk').catch(() => ({ items: [] })),
        ]);
        data = apps;
        data.sources = sources.sources || [];
        data.fpk = fpk.items || [];
        if (reselect) {
          if (data.discovered && data.discovered.length) tab = 'discovered';
          else if (data.fnos.available) tab = 'fnos';
          else tab = 'catalog';
        }
      }

      try { await fetchAll(true); }
      catch (e) { host.innerHTML = FB.empty('warning', '读取失败', esc(e.message)); return; }

      host.innerHTML = `
        <div class="grid g4" id="ap-stats"></div>
        <div class="card mt16 fade-up">
          <div class="toolbar">
            <div class="tabs" id="ap-tabs">
              <button class="tab" data-tab="discovered">已发现</button>
              <button class="tab" data-tab="fnos">fnOS 应用</button>
              <button class="tab" data-tab="catalog">应用目录</button>
              <button class="tab" data-tab="sources">应用源</button>
              <button class="tab" data-tab="fpk">本地 FPK</button>
              <button class="tab" data-tab="preview">部署预演</button>
              <button class="tab" data-tab="deployed">已部署</button>
            </div>
            <div class="spacer"></div>
            <span class="search">${icon('search', 14)}<input placeholder="搜索应用" id="ap-search" /></span>
          </div>
          <div class="card-body" id="ap-policy" style="padding:10px 18px;border-bottom:1px solid var(--line)"></div>
          <div id="ap-panel"></div>
        </div>`;

      function stats(d) {
        const discovered = (d.discovered || []).length;
        const running = d.docker && d.docker.available ? d.docker.running : '—';
        return [
          ['已发现项目', discovered, 'search', 'Docker / Compose / fnOS 自动纳管'],
          ['fnOS 应用', d.fnos.available ? d.fnos.apps.length : '—', 'apps', d.fnos.available ? '本机已安装' : '未连接 fnOS'],
          ['应用源', (d.sources || []).length, 'globe', (d.sources || []).reduce((n, s) => n + (s.count || 0), 0) + ' 个可安装条目'],
          ['本地 FPK', (d.fpk || []).filter((x) => x.status === 'ready').length, 'file', '已预检，待确认安装'],
        ].map(([l, v, ic, f]) => `<div class="card stat fade-up"><div class="stat-top"><span class="ico">${icon(ic, 15)}</span>${l}</div>
          <div class="stat-value" style="font-size:26px">${v}</div><div class="stat-foot">${esc(f)}</div></div>`).join('');
      }

      function panel(d) {
        host.querySelector('#ap-stats').innerHTML = stats(d);
        const policy = host.querySelector('#ap-policy');
        policy.innerHTML = `<span class="dim tiny">${icon('shield', 12)} 初始化不会自动安装任何项目。点击「安装」才会创建 Compose，安装前可填写端口、目录、时区、PUID/PGID、镜像与环境变量。</span>`;
        if (tab === 'discovered') {
          const list = (d.discovered || []).filter((x) => !filter || (x.name + ' ' + (x.appName || '')).toLowerCase().includes(filter));
          host.querySelector('#ap-panel').innerHTML = `<div class="card-body" style="padding-top:14px"><div class="app-grid">${list.map(discoveredCard).join('') || FB.empty('search', '没有发现项目', '安装 Docker 应用或项目后，fnbox 会自动纳入；也可到「应用目录」手动安装')}</div></div>`;
          host.querySelectorAll('.js-goto-docker').forEach((b) => b.addEventListener('click', () => {
            const cid = b.dataset.cid;
            if (cid) FB.goto('/docker', '#container-' + cid);
            else FB.goto('/docker', '#app-' + encodeURIComponent(b.dataset.project || ''));
          }));
        } else if (tab === 'fnos') {
          if (!d.fnos.available) {
            host.querySelector('#ap-panel').innerHTML = FB.empty('apps', '未连接 fnOS 原生接口', esc(d.fnos.reason || '') + '<br>在「设置 → fnOS 连接」中填写 NAS 地址与账号后，可读取应用商店与系统入口。');
            return;
          }
          const apps = d.fnos.apps.filter((a) => !filter || (a.name || '').toLowerCase().includes(filter) || (a.appName || '').toLowerCase().includes(filter));
          const entries = d.fnos.entries || [];
          host.querySelector('#ap-panel').innerHTML = `<div class="card-body" style="padding-top:16px"><div class="app-grid">
            ${apps.map((a) => {
              const entry = entries.find((e) => e && (e.appName === a.appName || e.name === a.name || e.appname === a.appName));
              const raw = entry && (entry.uri || entry.url || entry.entry || entry.path);
              let href = '';
              if (raw) {
                try {
                  const u = new URL(String(raw), location.origin);
                  if (['http:', 'https:'].includes(u.protocol)) href = u.toString();
                } catch {}
              }
              if (!href) {
                const port = Number(a.port);
                if (Number.isInteger(port) && port > 0 && port < 65536) href = `${a.protocol === 'https' ? 'https' : 'http'}://${a.host || location.hostname}:${port}/`;
              }
              return `<div class="app-card">
              <div class="app-head"><div class="app-ico">${esc((a.name || '?').slice(0, 1))}</div>
                <div style="min-width:0"><div class="app-name">${esc(a.name || a.appName)}</div><div class="dim tiny mono">${esc(a.appName)}</div></div></div>
              <div class="app-desc">${a.port ? '端口 ' + esc(String(a.port)) : '系统应用'}${entry ? '<br><span class="dim tiny">已有系统入口</span>' : ''}</div>
              <div class="app-foot">${badge(a.status || '已安装', a.status === 'running' ? 'ok' : 'mute')}
                ${href ? `<a class="btn sm ghost" href="${esc(href)}" target="_blank" rel="noopener">${icon('external', 11)} 打开应用</a>` : '<span class="dim tiny">应用未提供入口</span>'}
                <div class="spacer" style="flex:1"></div><span class="dim tiny" title="应用内部配置由应用自身提供，FnBox 不接管">配置在应用内</span></div>
            </div>`; }).join('') || FB.empty('apps', '无匹配应用', '')}</div></div>`;
        } else if (tab === 'sources') {
          const list = d.sources || [];
          host.querySelector('#ap-panel').innerHTML = `<div class="card-body" style="padding-top:16px">
            <div class="row mb12"><span class="dim small">${icon('globe', 13)} 多个 fpk-index 源；同步失败保留上次成功缓存，不把列表清空。</span><div class="spacer" style="flex:1"></div><button class="btn sm primary" id="ap-src-add">${icon('plus', 12)} 添加应用源</button></div>
            ${list.length ? `<div class="stack gap10">${list.map((s) => `<div class="card" style="margin:0"><div class="card-body">
              <div class="row" style="align-items:flex-start;gap:12px">
                <div class="app-ico" style="width:36px;height:36px">${icon('globe', 16)}</div>
                <div style="flex:1;min-width:0"><div class="row"><b>${esc(s.name)}</b>${s.enabled ? badge('启用', 'ok') : badge('停用', 'mute')}${s.internal ? badge('内网源', 'warn') : ''}${badge('优先级 ' + s.priority, 'mute')}</div>
                  <div class="dim tiny mono" style="word-break:break-all;margin-top:4px">${esc(s.url)}</div>
                  <div class="dim tiny mt6">${s.count || 0} 个应用 · ${s.lastSyncAt ? '上次同步 ' + FB.dateTime(s.lastSyncAt) : '尚未同步'}${s.lastError ? ' · <span style="color:var(--danger)">' + esc(s.lastError) + '</span>' : ''}</div></div>
                <div class="row nowrap" style="gap:6px"><button class="btn sm ghost js-src-sync" data-id="${esc(s.id)}" title="立即同步">${icon('refresh', 12)}</button><button class="btn sm ghost js-src-edit" data-id="${esc(s.id)}" title="编辑">${icon('edit', 12)}</button><button class="btn sm ghost js-src-del" data-id="${esc(s.id)}" style="color:#ffb0b0" title="删除">${icon('trash', 12)}</button></div>
              </div>
              ${(s.apps || []).length ? `<div class="row wrap mt10" style="gap:6px">${(s.apps || []).slice(0, 8).map((a) => badge(a.name + ' ' + a.version, 'info')).join('')}${(s.apps || []).length > 8 ? badge('+' + ((s.apps || []).length - 8), 'mute') : ''}</div>` : '<div class="dim tiny mt8">还没有应用条目；点击同步或检查源索引。</div>'}
            </div></div>`).join('')}</div>` : FB.empty('globe', '还没有应用源', '添加 fpk-index 地址后，可在这里看到多个源的应用条目；不会自动安装。')}
          </div>`;
          host.querySelector('#ap-src-add')?.addEventListener('click', () => sourceDrawer(null));
          host.querySelectorAll('.js-src-sync').forEach((b) => b.addEventListener('click', async () => {
            try { await ctx.api('/api/apps/sources/' + b.dataset.id + '/sync', { method: 'POST' }); FB.toast('已同步', 'ok'); await load(); }
            catch (e) { FB.toast(e.message, 'err'); }
          }));
          host.querySelectorAll('.js-src-edit').forEach((b) => b.addEventListener('click', () => sourceDrawer(list.find((s) => s.id === b.dataset.id))));
          host.querySelectorAll('.js-src-del').forEach((b) => b.addEventListener('click', async () => {
            if (!await FB.confirm({ title: '删除应用源', text: '只删除源配置与缓存，不删除已安装应用。', okText: '删除', danger: true })) return;
            try { await ctx.api('/api/apps/sources/' + b.dataset.id, { method: 'DELETE' }); FB.toast('已删除', 'ok'); await load(); }
            catch (e) { FB.toast(e.message, 'err'); }
          }));
        } else if (tab === 'fpk') {
          const list = d.fpk || [];
          host.querySelector('#ap-panel').innerHTML = `<div class="card-body" style="padding-top:16px">
            <div class="row mb12"><span class="dim small">${icon('shield', 13)} 上传只做 tar 路径与 manifest 预检，不执行包内脚本；安装需再次确认并调用 fnOS 原生 appcenter-cli。</span><div class="spacer" style="flex:1"></div><input type="file" id="ap-fpk-file" accept=".fpk" style="display:none" /><button class="btn sm primary" id="ap-fpk-add">${icon('upload', 12)} 上传 FPK</button></div>
            ${list.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>应用</th><th>版本 / 架构</th><th>大小</th><th>预检</th><th>状态</th><th></th></tr></thead><tbody>
              ${list.map((x) => `<tr>
                <td><b>${esc(x.inspect?.displayName || x.inspect?.appname || x.name)}</b><div class="dim tiny mono">${esc(x.name)}</div><div class="dim tiny mono">${esc((x.sha256 || '').slice(0, 16))}…</div></td>
                <td>${esc(x.inspect?.version || '—')}<div class="dim tiny">${esc(x.inspect?.platform || '—')}</div></td>
                <td>${esc(bytes(x.size))}</td>
                <td>${x.status === 'invalid' ? badge('未通过', 'bad') : x.inspect?.signature === 'none' ? badge('无签名', 'warn') : badge('预检通过', 'ok')}<div class="dim tiny">${x.inspect?.entries ? x.inspect.entries + ' 条目' : esc(x.error || '')}</div></td>
                <td>${x.status === 'installed' ? badge('已安装', 'ok') : x.status === 'invalid' ? badge('不可安装', 'bad') : x.status === 'failed' ? badge('安装失败', 'bad') : x.status === 'unavailable' ? badge('CLI 不可用', 'warn') : badge('待安装', 'info')}</td>
                <td class="right nowrap">${x.status === 'ready' ? `<button class="btn sm primary js-fpk-install" data-id="${esc(x.id)}">${icon('download', 12)} 安装</button>` : x.status === 'installed' ? `<button class="btn sm ghost js-fpk-log" data-id="${esc(x.id)}">${icon('terminal', 12)} 日志</button>` : ''}
                  <button class="btn sm ghost js-fpk-del" data-id="${esc(x.id)}" style="color:#ffb0b0" title="删除">${icon('trash', 12)}</button></td>
              </tr>`).join('')}
            </tbody></table></div>` : FB.empty('file', '还没有上传 FPK', '点击右上角「上传 FPK」，预检通过后再确认安装。')}
          </div>`;
          const input = host.querySelector('#ap-fpk-file');
          host.querySelector('#ap-fpk-add')?.addEventListener('click', () => input.click());
          input?.addEventListener('change', async () => {
            const file = input.files?.[0];
            if (!file) return;
            if (fpkBusy) return;
            fpkBusy = true;
            FB.toast('正在上传并预检 ' + file.name + '…', 'info', 3000);
            try {
              const r = await FB.upload('/api/apps/fpk/upload', file, (p) => { if (p >= 1) FB.toast('上传完成，正在预检…', 'info', 2000); });
              FB.toast('预检通过：' + (r.item?.inspect?.displayName || '') + ' ' + (r.item?.inspect?.version || ''), 'ok', 4000);
              await load();
            } catch (e) { FB.toast(e.message, 'err', 6000); }
            finally { fpkBusy = false; input.value = ''; }
          });
          host.querySelectorAll('.js-fpk-install').forEach((b) => b.addEventListener('click', async () => {
            const x = list.find((i) => i.id === b.dataset.id);
            const label = (x.inspect?.displayName || x.inspect?.appname || x.name) + ' ' + (x.inspect?.version || '');
            if (!await FB.confirm({ title: '安装 FPK', text: `将通过 fnOS appcenter-cli 安装 <b>${esc(label)}</b>。<br>安装会执行包内脚本，请确认来源可信；失败会保留日志，不会伪造成功。`, okText: '确认安装', danger: true })) return;
            try {
              const r = await ctx.api('/api/apps/fpk/' + x.id + '/install', { method: 'POST', body: JSON.stringify({ confirm: 'INSTALL' }) });
              FB.toast('安装命令已完成', 'ok', 4000);
              await load();
              if (r.output) FB.drawer('安装输出 · ' + label, `<pre class="code">${esc(r.output)}</pre>`, { wide: true });
            } catch (e) { FB.toast(e.message, 'err', 8000); }
          }));
          host.querySelectorAll('.js-fpk-log').forEach((b) => b.addEventListener('click', () => {
            const x = list.find((i) => i.id === b.dataset.id);
            FB.drawer('安装日志 · ' + (x.inspect?.displayName || x.name), `<pre class="code">${esc(x.installLog || '无输出')}</pre>`, { wide: true });
          }));
          host.querySelectorAll('.js-fpk-del').forEach((b) => b.addEventListener('click', async () => {
            if (!await FB.confirm({ title: '删除 FPK 记录', text: '只删除上传文件与预检记录，不影响已安装应用。', okText: '删除', danger: true })) return;
            try { await ctx.api('/api/apps/fpk/' + b.dataset.id, { method: 'DELETE' }); FB.toast('已删除', 'ok'); await load(); }
            catch (e) { FB.toast(e.message, 'err'); }
          }));
        } else if (tab === 'preview') {
          host.querySelector('#ap-panel').innerHTML = `<div class="card-body" style="padding-top:16px">
            <div class="grid g2" style="gap:16px">
              <div class="col" style="gap:10px">
                <label class="fld"><span>应用模板</span><select id="pv-app">${(d.catalog || []).map((a) => `<option value="${esc(a.id)}" data-port="${a.port}" data-image="${esc(a.defaultImage || a.image || '')}">${esc(a.name)} · ${esc(a.category || '')}</option>`).join('')}</select></label>
                <div class="form-row"><label class="fld"><span>宿主端口</span><input type="number" id="pv-port" min="1" max="65535" value="${(d.catalog?.[0]?.port) || 8080}" /></label>
                  <label class="fld"><span>镜像（留空用默认）</span><input type="text" id="pv-image" placeholder="repository:tag" /></label></div>
                <label class="fld"><span>数据目录（可选）</span><input type="text" id="pv-dir" placeholder="/vol1/1000/appdata/demo" /></label>
                <div class="row"><button class="btn primary sm" id="pv-run">${icon('play', 12)} 执行预演</button><div class="spacer"></div><span class="dim tiny">不会写文件、不会拉镜像、不会创建容器</span></div>
              </div>
              <div class="col" style="gap:10px" id="pv-result"><div class="empty"><p>选择模板并执行预演后，这里会显示端口、目录、镜像与重复部署检查。</p></div></div>
            </div>
          </div>`;
          const sel = host.querySelector('#pv-app');
          const sync = () => {
            const o = sel?.selectedOptions?.[0];
            if (o) { host.querySelector('#pv-port').value = o.dataset.port || ''; }
          };
          sel?.addEventListener('change', sync);
          host.querySelector('#pv-run')?.addEventListener('click', async () => {
            const id = sel.value;
            const image = host.querySelector('#pv-image').value.trim();
            try {
              const r = await ctx.api('/api/apps/deploy/preview', { method: 'POST', body: JSON.stringify({ id, port: Number(host.querySelector('#pv-port').value), dataDir: host.querySelector('#pv-dir').value.trim(), image }) });
              const bad = (r.checks || []).filter((c) => !c.ok).length;
              host.querySelector('#pv-result').innerHTML = `<div class="card" style="margin:0"><div class="card-head"><div><div class="card-title">${esc(r.name)}</div><div class="card-sub">${r.canInstall ? '预演通过，可进入安装' : bad + ' 项需要处理'}</div></div><div class="spacer"></div>${badge(r.canInstall ? '通过' : '未通过', r.canInstall ? 'ok' : 'warn')}</div>
                <div class="card-body"><div class="stack gap8">${(r.checks || []).map((c) => `<div class="row" style="align-items:flex-start;gap:10px;padding:9px 10px;border:1px solid var(--line);border-radius:8px"><span style="color:${c.ok ? 'var(--ok)' : 'var(--danger)'};font-weight:700">${c.ok ? '✓' : '✕'}</span><div><b class="small">${esc(c.label)}</b><div class="dim tiny">${esc(c.detail || '')}</div></div></div>`).join('')}</div>
                <div class="kv mt12"><dt>Plan ID</dt><dd class="mono tiny" style="word-break:break-all">${esc(r.planId || '—')}</dd><dt>确认词</dt><dd class="mono tiny">${esc(r.confirm || 'DEPLOY')}</dd><dt>推荐端口</dt><dd>${esc(String(r.recommended?.port || '—'))}</dd><dt>镜像</dt><dd class="mono tiny" style="word-break:break-all">${esc(r.recommended?.image || r.recommended?.defaultImage || '—')}</dd></div>
                <div class="row mt10"><button class="btn sm ghost" id="pv-compose">${icon('terminal', 12)} 查看生成 compose</button><div class="spacer"></div><span class="dim tiny">计划 ${new Date(r.expiresAt).toLocaleTimeString('zh-CN', { hour12: false })} 过期</span></div>
                <div class="hint dim tiny mt10">${r.canInstall ? '预演通过。正式安装还会二次校验镜像与端口；未携带 planId 不会自动执行。' : '处理未通过项后重新预演；预演本身不修改系统。'}</div></div></div>`;
              host.querySelector('#pv-compose')?.addEventListener('click', () => {
                FB.drawer('docker-compose.yml · 预演', `<pre class="code">${esc(r.compose || '')}</pre>`, { wide: true, sub: r.name });
              });
            } catch (e) { FB.toast(e.message, 'err'); }
          });
        } else if (tab === 'catalog') {
          const list = d.catalog.filter((a) => !filter || a.name.toLowerCase().includes(filter) || (a.category || '').toLowerCase().includes(filter));
          host.querySelector('#ap-panel').innerHTML = `<div class="card-body" style="padding-top:16px"><div class="app-grid">
            ${list.map((a) => `<div class="app-card" data-anchor="app-${esc(a.id)}" id="app-${esc(a.id)}">
              <div class="app-head"><div class="app-ico">${esc(a.name.slice(0, 1))}</div>
                <div style="min-width:0"><div class="app-name">${esc(a.name)}</div><div class="dim tiny">${esc(a.category)}</div></div></div>
              <div class="app-desc">${esc(a.desc)}</div>
              <div class="app-foot">${badge('端口 ' + a.port, 'mute')}
                <div class="spacer" style="flex:1"></div>
                <button class="btn sm primary js-deploy" data-id="${esc(a.id)}" data-name="${esc(a.name)}" data-port="${a.port}" data-image="${esc(a.image || '')}">${icon('download', 12)} 安装</button></div>
            </div>`).join('') || FB.empty('apps', '无匹配应用', '')}</div></div>`;
          host.querySelectorAll('.js-deploy').forEach((b) => b.addEventListener('click', () => deploy(b.dataset)));
        } else {
          host.querySelector('#ap-panel').innerHTML = d.deployed.length ? `<div class="table-wrap"><table class="tbl"><thead><tr>
            <th>应用</th><th>端口</th><th>状态</th><th>时间</th><th></th></tr></thead><tbody>
            ${d.deployed.map((x) => `<tr data-anchor="app-${esc(x.id)}" id="app-${esc(x.id)}">
              <td><b>${esc(x.name)}</b> ${x.imageSource === 'community' ? badge('社区镜像', 'warn') : ''}<div class="dim tiny mono">${esc(x.image || '')}</div><div class="dim tiny mono">${esc(x.dir)}</div></td>
              <td>${x.config?.networkMode === 'host' ? badge('host 网络', 'info') : x.port ? `<a class="port-link" target="_blank" rel="noopener" href="${SCHEME}${esc(location.hostname)}:${esc(String(x.port))}/">${icon('external', 10)} ${esc(String(x.port))}</a>` : badge(String(x.port || '—'), 'info')}</td>
              <td>${badge(x.status, x.status === 'running' ? 'ok' : x.status === 'failed' ? 'bad' : 'warn')}</td>
              <td class="dim">${FB.dateTime(x.at)}</td>
              <td class="right nowrap">
                <button class="btn sm ghost js-dep-act" data-id="${x.id}" data-act="restart" title="重启">${icon('refresh', 12)}</button>
                <button class="btn sm ghost js-dep-act" data-id="${x.id}" data-act="down" title="停止">${icon('pause', 12)}</button>
                <button class="btn sm ghost js-compose" data-id="${x.id}" title="查看 compose">${icon('terminal', 12)}</button>
                <button class="btn sm ghost js-dep-act" data-id="${x.id}" data-act="remove" style="color:#ffb0b0" title="移除">${icon('trash', 12)}</button>
              </td></tr>`).join('')}
            </tbody></table></div>` : FB.empty('docker', '还没有由 fnbox 安装的项目', '到「应用目录」选择项目，点击安装并填写配置');
          host.querySelectorAll('.js-dep-act').forEach((b) => b.addEventListener('click', async () => {
            if (b.dataset.act === 'remove') {
              const ok = await FB.confirm({ title: '移除部署', text: '将执行 compose down 并删除部署记录（数据目录保留）。', okText: '移除' });
              if (!ok) return;
            }
            try { await ctx.api(`/api/apps/deploy/${b.dataset.id}/${b.dataset.act}`, { method: 'POST', body: b.dataset.act === 'remove' ? JSON.stringify({ confirm: 'REMOVE_APP' }) : undefined }); FB.toast('已提交'); setTimeout(load, 1200); }
            catch (e) { FB.toast(e.message, 'err'); }
          }));
          host.querySelectorAll('.js-compose').forEach((b) => b.addEventListener('click', async () => {
            try {
              const r = await ctx.api('/api/apps/' + b.dataset.id + '/compose');
              const dr = FB.drawer('docker-compose.yml', `<div class="row mb10"><button class="btn sm" id="copy-compose">${icon('external', 12)} 复制</button></div><pre class="code">${esc(r.compose)}</pre>`, { wide: true, sub: r.dir });
              dr.body.querySelector('#copy-compose').addEventListener('click', () => { navigator.clipboard.writeText(r.compose).then(() => FB.toast('已复制')); });
            } catch (e) { FB.toast(e.message, 'err'); }
          }));
        }
      }

      function sourceDrawer(src) {
        const dr = FB.drawer((src ? '编辑' : '添加') + '应用源', `
          <div class="hint dim tiny">源索引格式 <span class="mono">fnbox.appsource.v1</span>；公网必须 HTTPS，内网源需显式勾选并接受明文风险。同步只读取 JSON，不执行任何包。</div>
          <label class="fld mt12"><span>名称</span><input id="src-name" value="${esc(src?.name || '')}" placeholder="例如 实验室源" /></label>
          <label class="fld"><span>索引地址</span><input id="src-url" value="${esc(src?.url || '')}" placeholder="源索引地址（公网必须 HTTPS）" /></label>
          <div class="form-row"><label class="fld"><span>优先级（0-100）</span><input id="src-priority" type="number" min="0" max="100" value="${esc(String(src?.priority ?? 10))}" /></label>
            <label class="fld"><span>状态</span><select id="src-enabled"><option value="1" ${src?.enabled !== false ? 'selected' : ''}>启用</option><option value="0" ${src?.enabled === false ? 'selected' : ''}>停用</option></select></label></div>
          <label class="risk-ack"><input type="checkbox" id="src-internal" ${src?.internal ? 'checked' : ''} /> <span>这是内网源，允许 HTTP 与内网地址（明文传输，风险自担）</span></label>
          <div class="row mt16"><button class="btn primary" id="src-save">${icon('check', 12)} ${src ? '保存并同步' : '添加并同步'}</button><div class="spacer"></div><span class="dim tiny" id="src-state"></span></div>`,
          { wide: true, sub: '多个源可并存；同 id 的版本冲突由源优先级决定，页面会显示来源' });
        dr.body.querySelector('#src-save').onclick = async () => {
          const body = {
            name: dr.body.querySelector('#src-name').value.trim(),
            url: dr.body.querySelector('#src-url').value.trim(),
            priority: Number(dr.body.querySelector('#src-priority').value),
            enabled: dr.body.querySelector('#src-enabled').value === '1',
            internal: dr.body.querySelector('#src-internal').checked,
            sync: true,
          };
          if (!body.url) { FB.toast('请填写索引地址', 'err'); return; }
          const btn = dr.body.querySelector('#src-save');
          btn.disabled = true;
          dr.body.querySelector('#src-state').textContent = '保存并同步中…';
          try {
            const r = src
              ? await ctx.api('/api/apps/sources/' + src.id, { method: 'PUT', body: JSON.stringify(body) })
              : await ctx.api('/api/apps/sources', { method: 'POST', body: JSON.stringify(body) });
            FB.toast(r.synced ? '源已保存并同步 ' + (r.source?.count || 0) + ' 个应用' : '源已保存，但同步失败：' + (r.warn || ''), r.synced ? 'ok' : 'warn', 5000);
            dr.close(); await load();
          } catch (e) { FB.toast(e.message, 'err', 6000); btn.disabled = false; dr.body.querySelector('#src-state').textContent = ''; }
        };
      }

      async function deploy(ds) {
        const app = (data.catalog || []).find((a) => a.id === ds.id);
        if (!app) return;
        let pre;
        try { pre = await ctx.api('/api/apps/preflight', { method: 'POST', body: JSON.stringify({ id: ds.id }) }); preCache = pre; }
        catch (e) { FB.toast(e.message, 'err'); return; }
        const bad = (pre.checks || []).filter((c) => !c.ok);
        FB.modal({
          title: '安装预检 · ' + ds.name,
          body: `<div class="hint dim tiny mb10">先检查 Docker、端口、目录与重复部署；预检不会写入任何文件。未通过项处理后可重新点击安装。</div>
            <div class="stack gap8">${(pre.checks || []).map((c) => `<div class="row" style="align-items:flex-start;gap:10px;padding:10px;border:1px solid var(--line);border-radius:8px">
              <span style="color:${c.ok ? 'var(--ok)' : 'var(--danger)'};font-weight:700">${c.ok ? '✓' : '✕'}</span>
              <div><b>${esc(c.label)}</b><div class="dim tiny">${esc(c.detail || '')}</div></div></div>`).join('')}</div>
            <div class="hint ${bad.length ? '' : 'dim'} tiny mt10">${bad.length ? '有 ' + bad.length + ' 项未通过；请先处理，再重新预检。' : '预检通过，点击下一步填写配置。'}</div>`,
          okText: bad.length ? '返回' : '下一步：配置',
          wide: true,
          onOk: () => {
            if (bad.length) { FB.toast('预检未通过：' + bad.map((c) => c.label).join('、'), 'err'); return false; }
            setTimeout(() => deployConfig(app, ds), 0);
            return true;
          },
        });
      }

      function deployConfig(app, ds) {
        const rec = (preCache && preCache.id === ds.id) ? preCache.recommended : {};
        const defaultImage = rec.defaultImage || app.defaultImage || app.image || '';
        const communities = rec.communityImages || app.communityImages || [];
        const m = FB.modal({
          title: '安装 ' + ds.name,
          body: `<div class="hint dim tiny mb10">只有点击「开始安装」才会写入 Compose 并启动；留空的配置项使用 fnbox 默认值。</div>
            <div class="img-source">
              <div class="dim tiny mb8">镜像来源</div>
              <label class="src-opt"><input type="radio" name="dep-src" value="official" checked /> <span><b>官方版</b> <span class="badge ok">推荐</span><div class="dim tiny">模板维护的默认镜像，优先使用官方发布渠道。</div></span></label>
              <label class="src-opt" ${communities.length ? '' : 'data-disabled="1"'}><input type="radio" name="dep-src" value="community" ${communities.length ? '' : 'disabled'} /> <span><b>社区版</b> <span class="badge warn">非官方</span><div class="dim tiny">${communities.length ? '由第三方或社区维护，fnbox 不背书其授权、更新与供应链安全。' : '该模板暂无社区镜像，仅提供官方来源。'}</div></span></label>
              <label class="src-opt"><input type="radio" name="dep-src" value="custom" /> <span><b>自定义镜像</b> <span class="badge warn">非官方 · 使用者自担后果</span><div class="dim tiny">必须写完整 repository:tag 或 @sha256；提交前会执行 docker manifest inspect。</div></span></label>
            </div>
            <div id="dep-community" style="display:none">
              <label class="fld"><span>社区镜像</span><select id="dep-community-image">${communities.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}${c.note ? ' · ' + esc(c.note) : ''}</option>`).join('') || '<option value="">无预置社区镜像</option>'}</select></label>
            </div>
            <div id="dep-custom" style="display:none">
              ${field('自定义镜像', 'dep-image', '', '完整 repository:tag 或 repository@sha256:…；不会自动补 latest。', 'placeholder="ghcr.io/owner/image:tag"')}
            </div>
            <div id="dep-risk-wrap" style="display:none">
              <label class="risk-ack"><input type="checkbox" id="dep-risk" /> <span>我已了解风险，自行承担后果</span></label>
              <div class="hint dim tiny">社区/自定义镜像必须勾选风险确认；服务端会二次校验，未勾选返回 403 EIMAGE_CONSENT。README 不背书第三方授权与供应链。</div>
            </div>
            <div class="form-row">
              ${field('宿主端口', 'dep-port', ds.port, 'bridge 模式必填，不能与现有服务冲突；host 模式不映射端口，可留空使用模板默认值。', 'type="number" min="1" max="65535"')}
              ${field('数据目录', 'dep-dir', '', '留空则使用 fnbox 应用私有目录；填写必须是已授权的飞牛目录（如 /vol1/1000/appdata/xxx）。', 'placeholder="留空默认"')}
            </div>
            <div class="form-row cols3">
              ${field('时区', 'dep-tz', 'Asia/Shanghai', '容器 TZ 环境变量，默认 Asia/Shanghai。')}
              ${field('PUID', 'dep-puid', '1000', '运行用户 UID，默认 1000；留空默认。', 'placeholder="1000"')}
              ${field('PGID', 'dep-pgid', '1000', '运行用户 GID，默认 1000；留空默认。', 'placeholder="1000"')}
            </div>
            <div class="form-row">
              ${field('容器名称', 'dep-name', 'fnbox-' + app.id, '留空使用默认名称；只能包含字母、数字、点、下划线、短横线。')}
            </div>
            <label class="fld"><span>网络模式</span><select id="dep-net"><option value="bridge">bridge（映射端口）</option><option value="host">host（直接使用宿主网络）</option></select><div class="hint">host 模式不映射端口；需要访问容器 Web 时优先 bridge。</div></label>
            <label class="fld"><span>附加环境变量</span><textarea id="dep-env" class="code" rows="2" placeholder="每行一个 KEY=VALUE，留空不追加">${esc((app.env || []).join('\n'))}</textarea><div class="hint">每行一个 KEY=VALUE；不要填写密码等敏感信息到模板可见字段。</div></label>`,
          okText: '开始安装',
          wide: true,
          onOk: async (box) => {
            const pickedSource = box.querySelector('input[name="dep-src"]:checked')?.value || 'official';
            const source = ['community', 'custom'].includes(pickedSource) ? pickedSource : 'official';
            const riskAck = !!box.querySelector('#dep-risk')?.checked;
            if (source !== 'official' && !riskAck) { FB.toast('请先勾选风险确认', 'err'); return false; }
            const net = box.querySelector('#dep-net').value;
            const port = Number(box.querySelector('#dep-port').value);
            if (net !== 'host' && (!Number.isInteger(port) || port < 1 || port > 65535)) { FB.toast('端口无效', 'err'); return false; }
            const custom = (box.querySelector('#dep-image')?.value || '').trim();
            const picked = box.querySelector('#dep-community-image')?.value || '';
            const image = source === 'official' ? defaultImage : (source === 'custom' ? custom : picked);
            if (source === 'custom' && !custom) { FB.toast('请填写自定义镜像 repository:tag', 'err'); return false; }
            if (source === 'custom' && !/^[a-zA-Z0-9][a-zA-Z0-9._\/-]*:[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$/.test(custom) && !/@sha256:[a-f0-9]{64}$/i.test(custom)) { FB.toast('自定义镜像必须包含显式 tag 或完整 sha256 digest', 'err'); return false; }
            if (!image) { FB.toast('缺少镜像地址', 'err'); return false; }
            const config = {
              port: Number.isInteger(port) ? port : 0,
              dataDir: box.querySelector('#dep-dir').value.trim(),
              timezone: box.querySelector('#dep-tz').value.trim() || 'Asia/Shanghai',
              puid: box.querySelector('#dep-puid').value.trim() || '1000',
              pgid: box.querySelector('#dep-pgid').value.trim() || '1000',
              image,
              containerName: box.querySelector('#dep-name').value.trim(),
              networkMode: net,
              envText: box.querySelector('#dep-env').value,
            };
            await ctx.api('/api/apps/deploy', { method: 'POST', body: JSON.stringify({ id: ds.id, config, imageSource: source, riskAck }) });
            FB.toast('安装任务已启动，正在拉取镜像', 'ok', 5000);
            setTimeout(load, 1200);
            return true;
          },
        });
        const ok = m.box.querySelector('.js-ok');
        const sync = () => {
          const source = m.box.querySelector('input[name="dep-src"]:checked')?.value || 'official';
          const communityBox = m.box.querySelector('#dep-community');
          if (communityBox) communityBox.style.display = source === 'community' ? '' : 'none';
          const customBox = m.box.querySelector('#dep-custom');
          if (customBox) customBox.style.display = source === 'custom' ? '' : 'none';
          const riskBox = m.box.querySelector('#dep-risk-wrap');
          if (riskBox) riskBox.style.display = source === 'official' ? 'none' : '';
          const risk = m.box.querySelector('#dep-risk');
          if (ok) ok.disabled = source !== 'official' && !(risk && risk.checked);
        };
        m.box.querySelectorAll('input[name="dep-src"]').forEach((r) => r.addEventListener('change', sync));
        m.box.querySelector('#dep-risk')?.addEventListener('change', sync);
        sync();
      }

      async function load() {
        try {
          await fetchAll(false);
          panel(data);
        } catch (e) {}
      }

      host.querySelectorAll('#ap-tabs .tab').forEach((t) => t.addEventListener('click', () => {
        host.querySelectorAll('#ap-tabs .tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active'); tab = t.dataset.tab; panel(data);
      }));
      host.querySelector('#ap-search').addEventListener('input', (e) => { filter = e.target.value.trim().toLowerCase(); panel(data); });

      host.querySelectorAll('#ap-tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
      panel(data);
      this.refresh = load;
      const off = FB.onStream('change', () => {
        if (document.hidden) return;
        const anyRunning = (data.deployed || []).some((d) => ['deploying', 'stopping', 'removing'].includes(d.status));
        if (anyRunning || tab === 'deployed') load();
      });
      return () => off();
    },
  };
})();
