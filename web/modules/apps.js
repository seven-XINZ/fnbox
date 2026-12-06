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
      let onepanel = null;
      let tab = 'discovered';
      let filter = '';

      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>读取应用与已发现项目…</h4></div>`;

      async function fetchAll() {
        const [a, p] = await Promise.all([
          ctx.api('/api/apps'),
          ctx.api('/api/onepanel').catch(() => ({ installed: false })),
        ]);
        data = a;
        onepanel = p;
        if (data.discovered && data.discovered.length) tab = 'discovered';
        else if (data.fnos.available) tab = 'fnos';
        else tab = 'catalog';
      }

      try { await fetchAll(); }
      catch (e) { host.innerHTML = FB.empty('warning', '读取失败', esc(e.message)); return; }

      host.innerHTML = `
        <div class="grid g4" id="ap-stats"></div>
        <div class="card mt16 fade-up">
          <div class="toolbar">
            <div class="tabs" id="ap-tabs">
              <button class="tab" data-tab="discovered">已发现</button>
              <button class="tab" data-tab="fnos">fnOS 应用</button>
              <button class="tab" data-tab="catalog">应用目录</button>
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
          ['应用模板', d.catalog.length, 'docker', '不会自动安装'],
          ['运行容器', running, 'play', d.docker && d.docker.available ? 'Docker 中' : 'Docker 未启用'],
        ].map(([l, v, ic, f]) => `<div class="card stat fade-up"><div class="stat-top"><span class="ico">${icon(ic, 15)}</span>${l}</div>
          <div class="stat-value" style="font-size:26px">${v}</div><div class="stat-foot">${esc(f)}</div></div>`).join('');
      }

      function onePanelCard() {
        if (!onepanel || !onepanel.installed) return '';
        return `<div class="card mb14" style="border-color:rgba(79,140,255,.3)"><div class="card-body" style="padding:13px 16px">
          <div class="row wrap"><b>1Panel 实例</b>${badge(onepanel.running ? '运行中' : '已停止', onepanel.running ? 'ok' : 'warn')}<span class="dim tiny">${esc(onepanel.version || '')} · 端口 ${onepanel.port}</span>
          <div class="spacer" style="flex:1"></div><a class="btn sm" href="${esc(onepanel.url)}" target="_blank" rel="noopener">${icon('external', 12)} 打开 1Panel</a>
          <button class="btn sm ghost js-1panel-uninstall" style="color:#ffb0b0">${icon('trash', 12)} 卸载 1Panel</button></div>
          <div class="hint dim tiny mt8">已自动纳入管理；启停、卸载在 Docker 页的「1Panel 实例」卡片中操作。卸载只针对 1Panel，不影响其它容器。</div>
        </div></div>`;
      }

      function panel(d) {
        host.querySelector('#ap-stats').innerHTML = stats(d);
        const policy = host.querySelector('#ap-policy');
        policy.innerHTML = `<span class="dim tiny">${icon('shield', 12)} 初始化不会自动安装任何项目。点击「安装」才会创建 Compose，安装前可填写端口、目录、时区、PUID/PGID、镜像与环境变量。</span>`;
        if (tab === 'discovered') {
          const list = (d.discovered || []).filter((x) => !filter || (x.name + ' ' + (x.appName || '')).toLowerCase().includes(filter));
          host.querySelector('#ap-panel').innerHTML = `<div class="card-body" style="padding-top:14px">${onePanelCard()}
            <div class="app-grid">${list.map(discoveredCard).join('') || FB.empty('search', '没有发现项目', '安装 Docker 应用或项目后，FnBox 会自动纳入；也可到「应用目录」手动安装')}</div></div>`;
          host.querySelectorAll('.js-goto-docker').forEach((b) => b.addEventListener('click', () => {
            const cid = b.dataset.cid;
            if (cid) FB.goto('/docker', '#container-' + cid);
            else FB.goto('/docker', '#app-' + encodeURIComponent(b.dataset.project || ''));
          }));
          const ub = host.querySelector('.js-1panel-uninstall');
          if (ub) ub.addEventListener('click', async () => {
            try {
              const impact = await ctx.api('/api/onepanel/impact');
              const cs = (impact.containers || []).map((x) => `<li><b>${esc(x.name)}</b> <span class="dim tiny">${esc(x.image)} · ${esc(x.state)}</span></li>`).join('') || '<li class="dim">未发现 1Panel 专属容器</li>';
              const deps = (impact.dependent || []).map((x) => `<li><b>${esc(x.name)}</b> <span class="dim tiny">${esc(x.image)} · ${esc(x.state)}</span></li>`).join('') || '<li class="dim">未发现关联依赖</li>';
              FB.modal({
                title: '卸载 1Panel（只卸载 1Panel）',
                body: `<div class="hint" style="line-height:1.7">影响清单（仅展示，不会自动停止其它服务）：</div>
                  <div class="b mt10">1Panel 自身容器</div><ul class="small dim">${cs}</ul>
                  <div class="b mt10">可能关联的组件</div><ul class="small dim">${deps}</ul>
                  <div class="hint dim tiny mt10">${esc(impact.note)}</div>
                  <label class="fld mt10"><span><input type="checkbox" id="op-ack" /> 我已核对影响清单，确认只卸载 1Panel</span></label>
                  <label class="fld"><span>确认词</span><input id="op-confirm" placeholder="输入 UNINSTALL_1PANEL" /></label>
                  <div class="hint dim tiny">1.5.0 起应用以 root 运行，无需额外授权；卸载前会自动备份 1Panel 数据目录。</div>`,
                okText: '备份并卸载', wide: true,
                onOk: async (box) => {
                  if (!box.querySelector('#op-ack').checked) { FB.toast('请先勾选核对确认', 'err'); return false; }
                  if (box.querySelector('#op-confirm').value.trim() !== 'UNINSTALL_1PANEL') { FB.toast('确认词不正确', 'err'); return false; }
                  const r = await ctx.api('/api/onepanel/action', { method: 'POST', body: JSON.stringify({ action: 'uninstall', confirm: 'UNINSTALL_1PANEL' }) });
                  FB.toast('1Panel 已卸载' + (r.backup ? '，备份：' + r.backup.path : ''), 'ok', 7000);
                  setTimeout(load, 1200); return true;
                }
              });
            } catch (e) { FB.toast(e.message, 'err'); }
          });
        } else if (tab === 'fnos') {
          if (!d.fnos.available) {
            host.querySelector('#ap-panel').innerHTML = FB.empty('apps', '未连接 fnOS 原生接口', esc(d.fnos.reason || '') + '<br>在「设置 → fnOS 连接」中填写 NAS 地址与账号后，可读取应用商店与系统入口。');
            return;
          }
          const apps = d.fnos.apps.filter((a) => !filter || (a.name || '').toLowerCase().includes(filter) || (a.appName || '').toLowerCase().includes(filter));
          host.querySelector('#ap-panel').innerHTML = `<div class="card-body" style="padding-top:16px"><div class="app-grid">
            ${apps.map((a) => `<div class="app-card">
              <div class="app-head"><div class="app-ico">${esc((a.name || '?').slice(0, 1))}</div>
                <div style="min-width:0"><div class="app-name">${esc(a.name || a.appName)}</div><div class="dim tiny mono">${esc(a.appName)}</div></div></div>
              <div class="app-desc">${a.port ? '端口 ' + esc(String(a.port)) : '系统应用'}</div>
              <div class="app-foot">${badge(a.status || '已安装', a.status === 'running' ? 'ok' : 'mute')}
                ${a.port ? `<span class="dim tiny">${esc(a.protocol || 'http')}://${esc(a.host || 'NAS')}:${esc(String(a.port))}</span>` : ''}</div>
            </div>`).join('') || FB.empty('apps', '无匹配应用', '')}</div></div>`;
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
            </tbody></table></div>` : FB.empty('docker', '还没有由 FnBox 安装的项目', '到「应用目录」选择项目，点击安装并填写配置');
          host.querySelectorAll('.js-dep-act').forEach((b) => b.addEventListener('click', async () => {
            if (b.dataset.act === 'remove') {
              const ok = await FB.confirm({ title: '移除部署', text: '将执行 compose down 并删除部署记录（数据目录保留）。', okText: '移除' });
              if (!ok) return;
            }
            try { await ctx.api(`/api/apps/deploy/${b.dataset.id}/${b.dataset.act}`, { method: 'POST' }); FB.toast('已提交'); setTimeout(load, 1200); }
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
          body: `<div class="hint dim tiny mb10">只有点击「开始安装」才会写入 Compose 并启动；留空的配置项使用 FnBox 默认值。</div>
            <div class="img-source">
              <div class="dim tiny mb8">镜像来源</div>
              <label class="src-opt"><input type="radio" name="dep-src" value="official" checked /> <span><b>官方版</b> <span class="badge ok">推荐</span><div class="dim tiny">模板维护的默认镜像，优先使用官方发布渠道。</div></span></label>
              <label class="src-opt" ${communities.length ? '' : 'data-disabled="1"'}><input type="radio" name="dep-src" value="community" ${communities.length ? '' : 'disabled'} /> <span><b>社区版</b> <span class="badge warn">非官方</span><div class="dim tiny">${communities.length ? '由第三方或社区维护，FnBox 不背书其授权、更新与供应链安全。' : '该模板暂无社区镜像，仅提供官方来源。'}</div></span></label>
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
              ${field('数据目录', 'dep-dir', '', '留空则使用 FnBox 应用私有目录；填写必须是已授权的飞牛目录（如 /vol1/1000/appdata/xxx）。', 'placeholder="留空默认"')}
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
          const [a, p] = await Promise.all([ctx.api('/api/apps'), ctx.api('/api/onepanel').catch(() => ({ installed: false }))]);
          data = a; onepanel = p; panel(data);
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
