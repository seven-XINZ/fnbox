(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;

  M.ops = {
    async mount(host, ctx) {
      let tab = 'sites';
      host.innerHTML = `
        <div class="card fade-up">
          <div class="toolbar">
            <div class="tabs" id="op-tabs">
              <button class="tab active" data-tab="sites">网站</button>
              <button class="tab" data-tab="certs">证书</button>
              <button class="tab" data-tab="databases">数据库</button>
              <button class="tab" data-tab="runtimes">运行环境</button>
              <button class="tab" data-tab="templates">编排模板</button>
              <button class="tab" data-tab="security">安全与报表</button>
            </div>
            <div class="spacer"></div>
            <button class="btn sm ghost" id="op-refresh">${icon('refresh', 13)} 刷新</button>
          </div>
          <div id="op-panel"><div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>加载中…</h4></div></div>
        </div>`;
      const panel = host.querySelector('#op-panel');

      const api = (p, o) => ctx.api(p, o);
      const post = (p, body) => api(p, { method: 'POST', body: JSON.stringify(body) });
      const del = (p) => api(p, { method: 'DELETE' });

      function stats(items) {
        return `<div class="grid g4">${items.map(([l, v, ic, f]) => `<div class="card stat"><div class="stat-top"><span class="ico">${icon(ic, 15)}</span>${l}</div><div class="stat-value" style="font-size:25px">${esc(v)}</div><div class="stat-foot">${esc(f)}</div></div>`).join('')}</div>`;
      }

      function copy(text) {
        navigator.clipboard?.writeText(text).then(() => FB.toast('已复制', 'info', 1600)).catch(() => FB.toast('请手动选择复制', 'err'));
      }

      async function renderSites() {
        const [d, cd, sd, od] = await Promise.all([api('/api/ops/sites'), api('/api/ops/certs').catch(() => ({ certs: [] })), api('/api/ops/site-sources').catch(() => ({ sources: [], apps: [], runtimes: [], presets: [] })), api('/api/ops/openresty/discover').catch(() => ({ candidates: [] }))]);
        const managed = d.openresty?.managed;
        const adopted = d.openresty?.adopted;
        const external = od.candidates || d.openresty?.external || [];
        panel.innerHTML = `${stats([
          ['站点总数', d.sites.length, 'globe', 'FnBox 生成配置'],
          ['运行中', d.sites.filter((s) => s.enabled).length, 'play', '逻辑启用'],
          ['证书', cd.certs.length, 'cert', '本地证书库'],
          ['OpenResty', adopted ? (adopted.running ? '已接管' : '接管脱机') : managed ? (managed.running ? '运行中' : '已停止') : '未创建', 'docker', adopted ? adopted.name : managed ? managed.name : '可创建或接管'],
        ])}
        <div class="card mt16"><div class="card-head"><div><div class="card-title">OpenResty 实例</div><div class="card-sub">${adopted ? '已接管 OpenResty 容器；只加配置、先备份、可解除接管' : '管理独立实例，或接管已在运行的 OpenResty 容器（不接管 1Panel 面板）'}</div></div><div class="spacer"></div>
          ${adopted ? `<button class="btn sm ghost js-or" data-act="reload">重载</button><button class="btn sm ghost" id="op-or-detach">解除接管</button>` : managed ? `<button class="btn sm ghost js-or" data-act="restart">重启</button><button class="btn sm ghost js-or" data-act="reload">重载</button>` : `<button class="btn sm primary" id="op-or-create">${icon('plus', 13)} 创建独立实例</button>`}
        </div><div class="card-body">
          ${adopted ? `<div class="row wrap"><span class="badge ${adopted.running ? 'ok' : 'warn'}">${adopted.running ? '接管中' : '容器未运行'}</span><span class="mono dim">${esc(adopted.name)}</span><span class="dim tiny">${esc(adopted.image)}</span></div><div class="mono dim tiny mt8" style="word-break:break-all">配置：${esc(adopted.confDir)}${adopted.streamDir ? ' · stream: ' + esc(adopted.streamDir) : ' · 未挂载 stream.d'}</div><div class="hint dim tiny mt6">接管写入前已备份到 ${esc(adopted.backup || '')}；不停止容器、不重建、不操作 1Panel。</div>` : managed ? `<div class="row wrap"><span class="badge ok">${managed.running ? '运行中' : '已停止'}</span><span class="mono dim">${esc(managed.image)}</span><span class="dim tiny">${esc(managed.ports || '')}</span></div>` : '<div class="dim small">尚未创建独立 OpenResty，可在下方直接接管已运行的 OpenResty 容器。</div>'}
          ${external.length ? `<div class="mt12"><div class="b small">可发现的 OpenResty 容器</div>${external.map((c) => `<div class="row wrap mt8" style="gap:8px"><span class="badge mute">${esc(c.name)}</span><span class="dim tiny mono">${esc(c.image)}</span><span class="dim tiny">${esc(c.ports || '')}</span><div class="spacer" style="flex:1"></div>${c.adoptable ? `<button class="btn sm ghost js-or-adopt" data-name="${esc(c.name)}" ${adopted ? 'disabled' : ''}>接管 OpenResty</button>` : `<span class="badge warn" title="${esc(c.reason || '')}">不可接管</span>`}</div>`).join('')}</div>` : ''}
        </div></div>
        <div class="card mt16"><div class="card-head"><div><div class="card-title">网站</div><div class="card-sub">域名 / 根目录 / 上游 / 证书；生成配置后可一键重载自建 OpenResty</div></div><div class="spacer"></div><button class="btn sm primary" id="op-site-add">${icon('plus', 13)} 创建站点</button></div>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>站点</th><th>模式</th><th>域名 / 主机名</th><th>端口</th><th>代理 / 转发</th><th>分组</th><th>状态</th><th></th></tr></thead><tbody>
          ${d.sites.map((s) => `<tr><td><b>${esc(s.name)}</b><div class="dim tiny mono">${esc(s.code || '')} · ${esc(s.root || '')}</div></td><td>${badge(({static:'静态',proxy:'反代',child:'子站',runtime:'运行环境',forward:'四层转发'}[s.mode] || s.mode), 'info')}</td><td class="mono">${esc(s.domains?.join(' · ') || s.domain || '—')}</td><td class="mono">${(s.ports || []).map((p) => `${p.port}${p.ssl ? 's' : ''}`).join(' / ') || '—'}${s.streams?.length ? `<div class="dim tiny">stream ${s.streams.length}</div>` : ''}</td><td class="mono dim" style="max-width:200px;word-break:break-all">${esc(s.upstream || (s.load?.nodes?.length ? `LB ${s.load.nodes.length} 节点` : s.streams?.[0] ? `${s.streams[0].protocol} ${s.streams[0].listen} → ${s.streams[0].target}` : '—'))}</td><td>${s.group ? badge(s.group, 'info') : '<span class="dim">—</span>'}</td><td>${badge(s.enabled ? '启用' : '停用', s.enabled ? 'ok' : 'mute')}</td><td class="right nowrap">
            <button class="btn sm ghost js-site-edit" data-id="${esc(s.id)}" title="编辑">${icon('settings', 12)}</button>
            <button class="btn sm ghost js-site-act" data-id="${esc(s.id)}" data-act="reload" title="重载">${icon('refresh', 12)}</button>
            <button class="btn sm ghost js-site-act" data-id="${esc(s.id)}" data-act="${s.enabled ? 'stop' : 'start'}" title="${s.enabled ? '停用' : '启用'}">${icon(s.enabled ? 'pause' : 'play', 12)}</button>
            <button class="btn sm ghost js-site-del" data-id="${esc(s.id)}" title="删除" style="color:#ffb0b0">${icon('trash', 12)}</button>
          </td></tr>`).join('') || `<tr><td colspan="8">${FB.empty('globe', '暂无站点', '从已装应用、新装应用、运行环境、静态目录、反向代理或四层转发开始。')}</td></tr>`}
        </tbody></table></div></div>`;

        panel.querySelectorAll('#op-tabs .tab').forEach(() => {});
        panel.querySelector('#op-or-create')?.addEventListener('click', () => {
          const dr = FB.drawer('创建独立 OpenResty', `<label class="fld"><span>HTTP 端口</span><input type="number" id="or-port" value="8088" /></label><div class="hint dim tiny">只创建 fnbox-openresty，不占用现有 80/443；站点上线前请确认端口与反代。</div><div class="row mt16"><button class="btn primary" id="or-go">创建</button></div>`);
          dr.body.querySelector('#or-go').addEventListener('click', async () => {
            try { await post('/api/ops/openresty/create', { port: Number(dr.body.querySelector('#or-port').value) }); FB.toast('创建命令已完成，请刷新状态'); dr.close(); renderSites(); }
            catch (e) { FB.toast(e.message, 'err'); }
          });
        });
        panel.querySelectorAll('.js-or').forEach((b) => b.addEventListener('click', async () => {
          try { const r = await post(`/api/ops/openresty/${b.dataset.act}`, {}); FB.toast(r.output || '操作完成'); renderSites(); } catch (e) { FB.toast(e.message, 'err'); }
        }));
        panel.querySelectorAll('.js-or-adopt').forEach((b) => b.addEventListener('click', () => {
          const name = b.dataset.name;
          const dr = FB.drawer('接管 OpenResty · ' + name, `<div class="hint dim tiny">接管的是 <b>OpenResty 容器配置</b>，不是 1Panel 面板。FnBox 先备份配置目录，之后站点写入该容器的 conf.d 并仅执行 reload；不会 stop/rm 容器。</div><label class="fld mt12"><span>输入确认词 <span class="mono">ADOPT ${esc(name)}</span></span><input id="or-adopt-confirm" autocomplete="off" placeholder="ADOPT ${esc(name)}" /></label><div class="row mt16"><button class="btn primary" id="or-adopt-go">备份并接管</button></div>`);
          dr.body.querySelector('#or-adopt-go').addEventListener('click', async () => {
            try {
              const r = await post('/api/ops/openresty/adopt', { name, confirm: dr.body.querySelector('#or-adopt-confirm').value.trim() });
              FB.toast('已接管 ' + r.adopted.name, 'ok'); dr.close(); renderSites();
            } catch (e) { FB.toast(e.message, 'err', 6000); }
          });
        }));
        panel.querySelector('#op-or-detach')?.addEventListener('click', async () => {
          const ok = await FB.confirm({ title: '解除接管 OpenResty', text: '容器和配置保持现状，FnBox 不再写入。之后站点配置会回到 FnBox 独立目录；不会删除已有站点配置。', okText: '解除接管' });
          if (!ok) return;
          try { await post('/api/ops/openresty/detach', {}); FB.toast('已解除接管', 'info'); renderSites(); } catch (e) { FB.toast(e.message, 'err'); }
        });
        function openSiteWizard(edit = null) {
          const st = {
            step: edit ? 3 : 1,
            mode: edit ? (edit.mode || 'static') : 'deploy-installed',
            editId: edit?.id || '',
            editMode: edit?.mode || '',
            source: null,
            app: edit?.app || null,
            appDeploy: false,
            runtime: edit?.runtime || '',
            name: edit?.name || '',
            code: edit?.code || '',
            group: edit?.group || '',
            note: edit?.note || '',
            domains: (edit?.domains || (edit?.domain ? edit.domain.split(',') : [])).join(', '),
            root: edit?.root || '',
            parentId: edit?.parentId || '',
            reuseParentRoot: !!edit?.reuseParentRoot,
            ports: edit?.ports?.length ? edit.ports.map((p) => ({ ...p })) : [{ port: 80, ssl: false, ipv6: false, note: '' }],
            sslId: edit?.sslId || '',
            https: !!edit?.https,
            listenV6: !!edit?.listenV6,
            upstream: edit?.upstreamObj ? { ...edit.upstreamObj } : { scheme: 'http', host: '', port: 80, path: '/' },
            proxyWs: !!edit?.proxyWs,
            load: {
              enabled: !!edit?.load?.enabled,
              method: edit?.load?.method || 'round-robin',
              nodes: (edit?.load?.nodes || []).map((n) => ({ ...n })),
            },
            streams: (edit?.streams || []).map((x) => ({ ...x })),
            ftp: edit?.ftp ? { ...edit.ftp } : { enabled: false, username: '', password: '', dir: '' },
            database: edit?.database ? { ...edit.database } : { enabled: false, kind: 'mysql', name: '', port: 3306 },
            dirPolicy: edit?.dirPolicy || 'create',
            appDeploy: false,
            starter: '',
          };
          const dr = FB.drawer(edit ? '编辑站点' : '创建站点', '', { wide: true, sub: '站点工坊 · 已装应用、运行环境、静态、反代、子站、四层转发' });
          const body = dr.body;
          const slugify = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
          const val = (k) => body.querySelector(`[data-f="${k}"]`)?.value ?? '';
          const checked = (k) => !!body.querySelector(`[data-f="${k}"]`)?.checked;

          function collect() {
            const has = (k) => !!body.querySelector(`[data-f="${k}"]`);
            if (st.step === 2) {
              if (has('root') && val('root')) st.root = val('root');
              if (has('appDeploy')) st.appDeploy = checked('appDeploy');
              if (st.app && st.mode === 'deploy-new' && has('appImage')) {
                st.app.image = val('appImage') || st.app.image;
                st.app.container = val('appContainer') || st.app.container;
                st.app.port = Number(val('appPort') || st.app.port || 80);
                st.app.hostPort = Number(val('appHostPort') || st.app.hostPort || 8080);
                st.upstream = { scheme: 'http', host: '127.0.0.1', port: st.app.hostPort, path: st.upstream.path || '/' };
              }
            }
            if (st.step >= 3) {
              if (has('name')) st.name = val('name');
              if (has('code')) st.code = val('code');
              if (has('group')) st.group = val('group');
              if (has('note')) st.note = val('note');
              if (has('domains')) st.domains = val('domains');
              if (has('root') && val('root')) st.root = val('root');
              if (has('dirPolicy')) st.dirPolicy = val('dirPolicy') || st.dirPolicy;
              if (has('parentId')) st.parentId = val('parentId') || '';
              if (has('reuseParentRoot')) st.reuseParentRoot = checked('reuseParentRoot');
              if (has('sslId')) st.sslId = val('sslId');
              if (has('https')) st.https = checked('https');
              if (has('listenV6')) st.listenV6 = checked('listenV6');
              if (has('proxyWs')) st.proxyWs = checked('proxyWs');
              if (has('loadMethod')) st.load.method = val('loadMethod') || st.load.method;
              if (has('loadEnabled')) st.load.enabled = checked('loadEnabled');
              if (has('upScheme')) st.upstream.scheme = val('upScheme') || st.upstream.scheme || 'http';
              if (has('upHost')) st.upstream.host = val('upHost');
              if (has('upPort')) st.upstream.port = Number(val('upPort') || st.upstream.port || 80);
              if (has('upPath')) st.upstream.path = val('upPath') || '/';
              if (has('ftpEnabled')) st.ftp.enabled = checked('ftpEnabled');
              if (has('ftpUser')) st.ftp.username = val('ftpUser') || st.ftp.username || '';
              if (has('ftpPass')) st.ftp.password = val('ftpPass') || st.ftp.password || '';
              if (has('ftpDir')) st.ftp.dir = val('ftpDir') || st.ftp.dir || '';
              if (has('dbEnabled')) st.database.enabled = checked('dbEnabled');
              if (has('dbKind')) st.database.kind = val('dbKind') || st.database.kind || 'mysql';
              if (has('dbName')) st.database.name = val('dbName') || st.database.name || '';
              if (has('dbPort')) st.database.port = Number(val('dbPort') || st.database.port || 3306);
              if (has('appDeploy')) st.appDeploy = checked('appDeploy');
              if (st.app && st.mode === 'deploy-new' && has('appImage')) {
                st.app.image = val('appImage') || st.app.image;
                st.app.container = val('appContainer') || st.app.container;
                st.app.port = Number(val('appPort') || st.app.port || 80);
                st.app.hostPort = Number(val('appHostPort') || st.app.hostPort || 8080);
                st.upstream = { scheme: 'http', host: '127.0.0.1', port: st.app.hostPort, path: st.upstream.path || '/' };
              }
            }
            if (st.step >= 4) {
              if (body.querySelector('[data-port-row]')) {
                st.ports = [...body.querySelectorAll('[data-port-row]')].map((row) => ({
                  port: Number(row.querySelector('[data-pk="port"]').value),
                  ssl: row.querySelector('[data-pk="ssl"]').checked,
                  ipv6: row.querySelector('[data-pk="ipv6"]').checked,
                  note: row.querySelector('[data-pk="note"]').value,
                })).filter((p) => Number.isInteger(p.port) && p.port > 0);
              }
              if (body.querySelector('[data-node-row]')) {
                st.load.nodes = [...body.querySelectorAll('[data-node-row]')].map((row) => ({
                  address: row.querySelector('[data-nk="address"]').value,
                  weight: Number(row.querySelector('[data-nk="weight"]').value || 1),
                  maxFails: Number(row.querySelector('[data-nk="maxFails"]').value || 0),
                  failTimeout: Number(row.querySelector('[data-nk="failTimeout"]').value || 10),
                  maxConns: Number(row.querySelector('[data-nk="maxConns"]').value || 0),
                })).filter((n) => n.address);
              }
              if (body.querySelector('[data-stream-row]')) {
                st.streams = [...body.querySelectorAll('[data-stream-row]')].map((row) => ({
                  protocol: row.querySelector('[data-sk="protocol"]').value,
                  listen: Number(row.querySelector('[data-sk="listen"]').value),
                  target: row.querySelector('[data-sk="target"]').value,
                })).filter((x) => x.listen > 0 && x.target);
              }
            }
          }

          function bodyForApi() {
            const domains = String(st.domains || '').split(/[,\s]+/).filter(Boolean);
            const mode = st.mode === 'deploy-installed' || st.mode === 'deploy-new' ? 'proxy' : (st.mode === 'advanced' ? (st.upstream.host ? 'proxy' : 'static') : st.mode);
            const proxy = st.upstream.host ? { scheme: st.upstream.scheme || 'http', host: st.upstream.host, port: Number(st.upstream.port || 80), path: st.upstream.path || '/' } : null;
            return {
              name: st.name, code: st.code, domain: domains.join(','), domains,
              group: st.group, note: st.note, root: st.root, mode, runtime: st.runtime || '',
              parentId: st.parentId, reuseParentRoot: st.reuseParentRoot, dirPolicy: st.dirPolicy,
              ports: st.ports, sslId: st.sslId, https: st.https, listenV6: st.listenV6,
              upstream: proxy, proxyWs: st.proxyWs,
              load: { enabled: st.load.enabled || st.load.nodes.length > 1, method: st.load.method, nodes: st.load.nodes },
              streams: st.streams,
              ftp: { enabled: st.ftp.enabled, username: st.ftp.username, password: st.ftp.password, dir: st.ftp.dir },
              database: { enabled: st.database.enabled, kind: st.database.kind, name: st.database.name, port: st.database.port },
              app: {
                enabled: !!st.appDeploy && !st.editId, id: st.app?.id || '', container: st.app?.container || '',
                image: st.app?.image || '', port: st.app?.port || 80, hostPort: st.app?.hostPort || 0,
                dataVolume: st.app?.dataVolume || '', env: st.app?.env || [],
              },
            };
          }

          function modeCard(m, ic, name, desc, tags) {
            return `<button class="wz-mode ${st.mode === m ? 'sel' : ''}" data-mode="${m}">
              <div class="wz-mode-top"><span class="ico">${icon(ic, 17)}</span><b>${name}</b>${st.mode === m ? '<span class="badge ok">已选</span>' : ''}</div>
              <div class="wz-mode-desc">${desc}</div><div class="wz-tags">${tags.map((t) => `<span>${t}</span>`).join('')}</div></button>`;
          }

          function sourceCards() {
            const list = sd.sources || [];
            return `<div class="wz-grid">${list.map((s) => `<button class="wz-item ${st.source?.name === s.name ? 'sel' : ''}" data-src="${esc(s.name)}">
              <div class="row"><span class="ico">${icon('docker', 14)}</span><b>${esc(s.name)}</b><div class="spacer"></div>${badge(s.running ? '运行' : s.state || '停止', s.running ? 'ok' : 'mute')}</div>
              <div class="dim tiny mono">${esc(s.image)}</div>
              <div class="row mt6"><span class="badge info">:${esc(s.port)}</span>${s.project ? `<span class="dim tiny">${esc(s.project)}</span>` : ''}</div>
              <div class="dim tiny mt6">${s.addresses.map((a) => `<span class="wz-addr">${esc(a)}</span>`).join('')}</div>
            </button>`).join('') || '<div class="wz-empty">没有识别到可用的已装应用，先到 Docker 页面确认容器是否运行。</div>'}</div>`;
          }

          function appCards() {
            return `<div class="wz-grid">${(sd.apps || []).map((a) => `<button class="wz-item ${st.app?.id === a.id ? 'sel' : ''}" data-app="${esc(a.id)}">
              <div class="row"><span class="ico">${icon('apps', 14)}</span><b>${esc(a.name)}</b><div class="spacer"></div>${a.official ? badge('官方', 'ok') : badge('自选', 'info')}</div>
              <div class="dim tiny">${esc(a.desc)}</div><div class="dim tiny mono mt6">${esc(a.image)} · :${esc(a.port)}</div>
            </button>`).join('')}</div>
            <div class="hint dim tiny mt10">新装应用不会静默安装；勾选“明确创建容器”并确认后才会写入 FnBox compose 并启动。已有同名容器请先在 Docker 页面确认。</div>`;
          }

          function runtimeCards() {
            return `<div class="wz-grid">${(sd.runtimes || []).map((r) => `<button class="wz-item ${st.runtime === r.cmd ? 'sel' : ''}" data-run="${esc(r.cmd)}">
              <div class="row"><span class="ico">${icon('code', 14)}</span><b>${esc(r.name)}</b><div class="spacer"></div>${badge(r.installed ? '已检测' : '未安装', r.installed ? 'ok' : 'mute')}</div>
              <div class="dim tiny mono">${esc(r.version || r.path || r.cmd)}</div>
              <div class="dim tiny mt6">${r.installed ? '可直接选用；站点只生成配置，不自动安装运行时。' : '未检测到；可手装后再建站，FnBox 不自动安装。'}</div>
            </button>`).join('') || '<div class="wz-empty">未检测到运行环境。</div>'}</div>`;
          }

          function streamRows() {
            return `<div class="wz-table-wrap"><table class="wz-table"><thead><tr><th>协议</th><th>监听端口</th><th>目标地址</th><th></th></tr></thead><tbody>
              ${(st.streams.length ? st.streams : [{ protocol: 'tcp', listen: '', target: '' }]).map((x, i) => `<tr data-stream-row><td><select data-sk="protocol"><option ${x.protocol === 'tcp' ? 'selected' : ''}>tcp</option><option ${x.protocol === 'udp' ? 'selected' : ''}>udp</option></select></td><td><input data-sk="listen" type="number" value="${esc(x.listen || '')}" placeholder="25565" /></td><td><input data-sk="target" value="${esc(x.target || '')}" placeholder="127.0.0.1:25565" /></td><td><button class="btn sm ghost js-del-stream" data-i="${i}" title="删除">${icon('trash', 12)}</button></td></tr>`).join('')}
            </tbody></table></div><button class="btn sm ghost mt8" id="wz-add-stream">${icon('plus', 12)} 添加转发规则</button>`;
          }

          function portRows() {
            return `<div class="wz-table-wrap"><table class="wz-table"><thead><tr><th>端口</th><th>SSL</th><th>IPv6</th><th>备注</th><th></th></tr></thead><tbody>
              ${(st.ports.length ? st.ports : [{ port: 80, ssl: false, ipv6: false, note: '' }]).map((p, i) => `<tr data-port-row><td><input data-pk="port" type="number" value="${esc(p.port)}" /></td><td><input data-pk="ssl" type="checkbox" ${p.ssl ? 'checked' : ''} /></td><td><input data-pk="ipv6" type="checkbox" ${p.ipv6 || st.listenV6 ? 'checked' : ''} ${st.listenV6 ? 'disabled' : ''} /></td><td><input data-pk="note" value="${esc(p.note || '')}" placeholder="例如 primary" /></td><td><button class="btn sm ghost js-del-port" data-i="${i}" title="删除">${icon('trash', 12)}</button></td></tr>`).join('')}
            </tbody></table></div><div class="row mt8"><button class="btn sm ghost" id="wz-add-port">${icon('plus', 12)} 添加端口</button><button class="btn sm ghost" id="wz-https-all">${icon('lock', 12)} 一键 HTTPS</button><span class="dim tiny">端口可批量编辑；SSL 可按端口单独启用。</span></div>`;
          }

          function basicFields() {
            return `<div class="grid g2">
              <label class="fld"><span>网站名称</span><input data-f="name" id="wz-name" value="${esc(st.name)}" placeholder="我的站点" /></label>
              <label class="fld"><span>网站代号</span><input data-f="code" id="wz-code" value="${esc(st.code)}" placeholder="my-site；用于目录与配置文件名" /></label>
              <label class="fld"><span>网站分组</span><input data-f="group" value="${esc(st.group)}" placeholder="个人 / 项目 / 客户" /></label>
              <label class="fld"><span>绑定域名 / 多个主机名</span><input data-f="domains" value="${esc(st.domains)}" placeholder="blog.example.com, www.example.com" /></label>
              <label class="fld" style="grid-column:1/-1"><span>网站目录</span><div class="row"><input data-f="root" id="wz-root" value="${esc(st.root)}" placeholder="/vol1/1000/www/my-site；留空自动创建" style="flex:1" /><button class="btn sm ghost" id="wz-mkdir">${icon('folder', 12)} 创建目录</button></div></label>
              ${st.mode === 'child' ? `<label class="fld"><span>父站点</span><select data-f="parentId"><option value="">选择父站</option>${d.sites.map((s) => `<option value="${esc(s.id)}" ${st.parentId === s.id ? 'selected' : ''}>${esc(s.name)} · ${esc(s.domain)}</option>`).join('')}</select></label><label class="fld"><span>复用目录</span><label class="row"><input type="checkbox" data-f="reuseParentRoot" ${st.reuseParentRoot ? 'checked' : ''} /><span class="small">复用父站目录作为子站主目录</span></label></label>` : ''}
              <label class="fld" style="grid-column:1/-1"><span>备注</span><input data-f="note" value="${esc(st.note)}" placeholder="可选，记录用途或来源" /></label>
            </div>`;
          }

          function proxyFields() {
            const proxy = st.mode === 'proxy' || st.mode === 'deploy-installed' || st.mode === 'deploy-new' || st.mode === 'advanced';
            if (!proxy) return '';
            return `<div class="wz-sec"><div class="wz-sec-head"><b>代理目标</b><span class="dim tiny">应用快速选择后仍可改协议与地址；支持 WebSocket。</span></div>
              <div class="grid g4"><label class="fld"><span>协议</span><select data-f="upScheme"><option ${st.upstream.scheme === 'http' ? 'selected' : ''}>http</option><option ${st.upstream.scheme === 'https' ? 'selected' : ''}>https</option></select></label>
              <label class="fld"><span>主机 / IP</span><input data-f="upHost" value="${esc(st.upstream.host || '')}" placeholder="127.0.0.1" /></label>
              <label class="fld"><span>端口</span><input data-f="upPort" type="number" value="${esc(st.upstream.port || 80)}" /></label>
              <label class="fld"><span>路径</span><input data-f="upPath" value="${esc(st.upstream.path || '/')}" placeholder="/" /></label></div>
              <label class="row mt6"><input type="checkbox" data-f="proxyWs" ${st.proxyWs ? 'checked' : ''} /><span class="small">启用 WebSocket 升级头</span></label></div>`;
          }

          function loadFields() {
            if (st.mode === 'forward' || st.mode === 'static' || st.mode === 'child') return '';
            return `<div class="wz-sec"><div class="wz-sec-head"><b>多节点负载均衡</b><label class="row"><input type="checkbox" data-f="loadEnabled" ${st.load.enabled ? 'checked' : ''} /><span class="small">启用</span></label></div>
              <div class="grid g2"><label class="fld"><span>节点策略</span><select data-f="loadMethod">${['round-robin', 'least_conn', 'ip_hash', 'hash', 'random'].map((m) => `<option value="${m}" ${st.load.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label></div>
              <div class="wz-table-wrap"><table class="wz-table"><thead><tr><th>节点地址</th><th>权重</th><th>最大失败</th><th>故障超时(s)</th><th>最大连接</th><th></th></tr></thead><tbody>
              ${st.load.nodes.map((n, i) => `<tr data-node-row><td><input data-nk="address" value="${esc(n.address)}" placeholder="127.0.0.1:8080" /></td><td><input data-nk="weight" type="number" value="${esc(n.weight || 1)}" style="width:64px" /></td><td><input data-nk="maxFails" type="number" value="${esc(n.maxFails || 0)}" style="width:64px" /></td><td><input data-nk="failTimeout" type="number" value="${esc(n.failTimeout || 10)}" style="width:64px" /></td><td><input data-nk="maxConns" type="number" value="${esc(n.maxConns || 0)}" style="width:74px" /></td><td><button class="btn sm ghost js-del-node" data-i="${i}">${icon('trash', 12)}</button></td></tr>`).join('')}
              </tbody></table></div><button class="btn sm ghost mt8" id="wz-add-node">${icon('plus', 12)} 添加节点</button><div class="hint dim tiny mt6">节点策略写入 Nginx upstream；最大失败/故障超时/最大连接按 Nginx 语义生成，空值或 0 表示不限制。</div></div>`;
          }

          function extras() {
            return `<div class="grid g2">
              <div class="wz-sec"><div class="wz-sec-head"><b>HTTPS / 证书</b><input type="checkbox" data-f="https" ${st.https ? 'checked' : ''} /></div>
                <label class="fld"><span>证书</span><select data-f="sslId"><option value="">不绑定证书</option>${(cd.certs || []).map((c) => `<option value="${esc(c.id)}" ${st.sslId === c.id ? 'selected' : ''}>${esc(c.name)}${c.notAfter ? ` · ${esc(c.notAfter)}` : ''}</option>`).join('')}</select></label>
                <label class="row mt8"><input type="checkbox" data-f="listenV6" ${st.listenV6 ? 'checked' : ''} /><span class="small">监听 IPv6（所有端口）</span></label>
                <div class="row mt8"><button class="btn sm primary" id="wz-https">${icon('lock', 12)} 一键启用 HTTPS</button><button class="btn sm ghost" id="wz-cert">${icon('cert', 12)} 去证书库</button></div>
                <div class="hint dim tiny mt6">一键 HTTPS 会给全部端口启用 SSL，并自动补 443；证书可稍后在证书页申请/上传。</div></div>
              <div class="wz-sec"><div class="wz-sec-head"><b>建站时自动创建 FTP</b><input type="checkbox" data-f="ftpEnabled" ${st.ftp.enabled ? 'checked' : ''} /></div>
                <div class="grid g2"><label class="fld"><span>FTP 用户名</span><input data-f="ftpUser" value="${esc(st.ftp.username)}" placeholder="site-user" /></label><label class="fld"><span>FTP 密码</span><input data-f="ftpPass" type="password" value="${esc(st.ftp.password)}" placeholder="至少 6 位，留空自动生成" /></label></div>
                <label class="fld"><span>FTP 目录</span><input data-f="ftpDir" value="${esc(st.ftp.dir)}" placeholder="留空使用网站目录" /></label>
                <div class="hint dim tiny mt6">FnBox 只记录账户并生成操作说明，不自动安装 FTP 服务；已有 FTP 容器可纳入管理。</div></div>
              <div class="wz-sec"><div class="wz-sec-head"><b>建站时自动创建数据库</b><input type="checkbox" data-f="dbEnabled" ${st.database.enabled ? 'checked' : ''} /></div>
                <div class="grid g2"><label class="fld"><span>类型</span><select data-f="dbKind">${Object.entries(d ? { mysql: 'MySQL', mariadb: 'MariaDB', postgres: 'PostgreSQL', redis: 'Redis', mongo: 'MongoDB' } : {}).map(([k, v]) => `<option value="${k}" ${st.database.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label class="fld"><span>容器名</span><input data-f="dbName" value="${esc(st.database.name)}" placeholder="留空自动生成" /></label><label class="fld"><span>宿主端口</span><input data-f="dbPort" type="number" value="${esc(st.database.port || 3306)}" /></label></div>
                <div class="hint dim tiny mt6">数据库会作为独立 FnBox 容器创建并启动；密码留空自动生成。已有数据库只读识别，不改数据卷。</div></div>
              <div class="wz-sec"><div class="wz-sec-head"><b>目录策略</b></div><label class="fld"><span>创建目录</span><select data-f="dirPolicy"><option value="create" ${st.dirPolicy === 'create' ? 'selected' : ''}>创建并写入欢迎页</option><option value="keep" ${st.dirPolicy === 'keep' ? 'selected' : ''}>只建目录，不写文件</option><option value="none" ${st.dirPolicy === 'none' ? 'selected' : ''}>不创建，使用已有目录</option></select></label><div class="hint dim tiny mt6">目录必须在 FnBox 授权目录内；不会递归修改已有站点文件。</div></div>
            </div>`;
          }

          function preview() {
            const box = body.querySelector('#wz-preview');
            if (!box) return;
            box.innerHTML = '<div class="dim small">生成预览中…</div>';
            post('/api/ops/sites/preview', bodyForApi()).then((r) => {
              box.innerHTML = `<div class="row"><span class="badge ${r.warnings?.length ? 'warn' : 'ok'}">${r.warnings?.length ? `${r.warnings.length} 条提示` : '配置可生成'}</span></div>
                <div class="grid g2 mt8"><div><div class="b tiny">nginx http 配置</div><pre class="code wz-pre">${esc(r.config || '')}</pre></div><div><div class="b tiny">stream 转发配置</div><pre class="code wz-pre">${esc(r.streamConfig || '# 无')}</pre>${r.warnings?.length ? `<div class="mt8">${r.warnings.map((w) => `<div class="wz-warn">${esc(w)}</div>`).join('')}</div>` : ''}</div></div>`;
            }).catch((e) => { box.innerHTML = `<div class="wz-warn">${esc(e.message)}</div>`; });
          }

          function render() {
            const title = ['选择方式', '选择来源', '基础信息', '端口与代理', '附加能力', '确认创建'][st.step - 1];
            const modeTitle = {
              'deploy-installed': '一键部署 · 已装应用', 'deploy-new': '一键部署 · 新装应用',
              runtime: '选择已有运行环境', static: '静态网站', proxy: '反向代理',
              child: '父站子网站', forward: 'TCP / UDP 代理', advanced: '高级设置',
            }[st.mode] || '站点工坊';
            const progress = `<div class="wz-steps">${[1, 2, 3, 4, 5, 6].map((n) => `<span class="${n === st.step ? 'on' : n < st.step ? 'done' : ''}">${n}</span>`).join('')}</div>`;
            let main = '';
            if (st.step === 1) {
              main = `<div class="wz-modes">
                ${modeCard('deploy-installed', 'apps', '一键部署 · 已装应用', '自动带出容器、端口、分组与代理目标；只读识别，不改原容器。', ['已装应用', '自动填端口'])}
                ${modeCard('deploy-new', 'docker', '一键部署 · 新装应用', '从目录选应用，明确勾选后才创建容器；不会静默安装。', ['自选镜像', '明确确认'])}
                ${modeCard('runtime', 'code', '运行环境', 'PHP / Java / Node.js / Go / Python / .NET；选择已检测环境建站。', ['环境探测', '项目目录'])}
                ${modeCard('static', 'folder', '静态网站', '在授权目录创建站点，或从模板导入；支持 FTP、数据库、多端口。', ['创建目录', '模板导入'])}
                ${modeCard('proxy', 'network', '反向代理', '把已有服务代理到域名，按应用快速选目标，支持 WebSocket。', ['域名', '代理协议'])}
                ${modeCard('child', 'globe', '子网站', '在父站点下创建子站，可复用父站目录或已有目录。', ['父站目录', '独立域名'])}
                ${modeCard('forward', 'network', 'TCP / UDP 代理', '四层端口转发与多节点负载均衡，支持 UDP。', ['stream', '负载均衡'])}
                ${modeCard('advanced', 'settings', '高级设置', '直接编辑完整站点参数；适合迁移已有配置。', ['全字段', '预览'])}
              </div><div class="wz-note">所有能力均为“按需启用”。FnBox 不自动安装应用、不自动改系统防火墙、不覆盖已有容器。</div>`;
            } else if (st.step === 2) {
              if (st.mode === 'deploy-installed' || st.mode === 'proxy') {
                main = `<div class="wz-sec-head"><b>${st.mode === 'proxy' ? '选择要反向代理的已装应用' : '选择已装应用'}</b><span class="dim tiny">端口自动带出，可继续改协议与地址</span></div>
                  ${sourceCards()}<div class="wz-note">选中后自动填写名称、代号、分组和代理目标；原容器保持只读，不由 FnBox 启停。</div>`;
              } else if (st.mode === 'deploy-new') {
                main = `<div class="wz-sec-head"><b>选择新装应用</b><span class="dim tiny">不自动安装，先确认再创建</span></div>${appCards()}
                  ${st.app ? `<div class="wz-sec mt12"><div class="wz-sec-head"><b>${esc(st.app.name)} · 创建参数</b><label class="row"><input type="checkbox" data-f="appDeploy" ${st.appDeploy ? 'checked' : ''} /><span class="small">明确创建并启动容器</span></label></div>
                  <div class="grid g4"><label class="fld"><span>镜像</span><input data-f="appImage" value="${esc(st.app.image)}" /></label><label class="fld"><span>容器名</span><input data-f="appContainer" value="${esc(st.app.container || slugify(st.code || st.name || 'site'))}" /></label><label class="fld"><span>容器端口</span><input data-f="appPort" type="number" value="${esc(st.app.port || 80)}" /></label><label class="fld"><span>宿主端口</span><input data-f="appHostPort" type="number" value="${esc(st.app.hostPort || 8080)}" /></label></div><div class="wz-warn">未勾选“明确创建”时，只创建站点配置，不会拉镜像、不会启动容器。</div></div>` : ''}`;
              } else if (st.mode === 'runtime') {
                main = `<div class="wz-sec-head"><b>选择已有运行环境</b><span class="dim tiny">只检测，不自动安装</span></div>${runtimeCards()}`;
              } else if (st.mode === 'static') {
                main = `<div class="wz-sec-head"><b>静态网站目录 / 模板</b><span class="dim tiny">模板只填参数，不覆盖已有文件</span></div>
                  <div class="grid g2"><label class="fld"><span>站点目录</span><div class="row"><input data-f="root" value="${esc(st.root)}" placeholder="/vol1/1000/www/my-site" style="flex:1" /><button class="btn sm ghost" id="wz-mkdir">${icon('folder', 12)} 创建</button></div></label><label class="fld"><span>从模板导入</span><select id="wz-preset"><option value="">空白静态站</option>${(sd.presets || []).filter((p) => ['blank-static', 'wordpress-app'].includes(p.id)).map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.desc)}</option>`).join('')}</select></label></div>
                  <div class="hint dim tiny mt8">目录必须已授权；FnBox 只创建目录和欢迎页，不删除已有文件。</div>`;
              } else if (st.mode === 'child') {
                main = `<div class="wz-sec-head"><b>选择父站点</b></div><div class="wz-grid">${d.sites.map((s) => `<button class="wz-item ${st.parentId === s.id ? 'sel' : ''}" data-parent="${esc(s.id)}"><div class="row"><span class="ico">${icon('globe', 14)}</span><b>${esc(s.name)}</b><div class="spacer"></div>${badge(s.enabled ? '启用' : '停用', s.enabled ? 'ok' : 'mute')}</div><div class="dim tiny mono">${esc(s.domain)}</div><div class="dim tiny">${esc(s.root)}</div></button>`).join('') || '<div class="wz-empty">暂无父站点，请先创建主站。</div>'}</div>
                  <label class="row mt10"><input type="checkbox" data-f="reuseParentRoot" ${st.reuseParentRoot ? 'checked' : ''} /><span class="small">复用父站目录作为子站主目录</span></label>`;
              } else if (st.mode === 'forward') {
                main = `<div class="wz-sec-head"><b>TCP / UDP 端口转发</b><span class="dim tiny">保存到 FnBox 自建 OpenResty 的 stream.d</span></div>${streamRows()}<div class="wz-note">转发规则不依赖域名；目标地址支持 IP:端口 或 host:端口。UDP 需要在端口映射中同步发布。</div>`;
              } else if (st.mode === 'advanced') {
                st.step = 3; render(); return;
              }
            } else if (st.step === 3) {
              main = `${basicFields()}${st.mode === 'proxy' || st.mode === 'deploy-installed' || st.mode === 'deploy-new' ? `<div class="wz-sec mt12"><div class="wz-sec-head"><b>代理来源</b></div>${proxyFields()}</div>` : ''}`;
            } else if (st.step === 4) {
              main = `<div class="wz-sec"><div class="wz-sec-head"><b>端口与 SSL</b><span class="dim tiny">可批量编辑；单独启用端口 SSL</span></div>${portRows()}</div>
                ${st.mode === 'forward' ? `<div class="wz-sec mt12"><div class="wz-sec-head"><b>端口转发 / 负载均衡</b></div>${streamRows()}</div>` : `<div class="mt12">${proxyFields()}</div>${loadFields()}`}`;
            } else if (st.step === 5) {
              main = extras();
            } else if (st.step === 6) {
              const b = bodyForApi();
              main = `<div class="wz-sec"><div class="wz-sec-head"><b>确认站点</b><span class="dim tiny">${esc(modeTitle)}</span></div>
                <div class="grid g2"><div class="wz-sum"><span>站点</span><b>${esc(b.name || '未命名')}</b><span>代号</span><b>${esc(b.code || '—')}</b><span>域名</span><b>${esc(b.domains.join(', ') || '自动 .local')}</b><span>模式</span><b>${esc(b.mode)}</b><span>目录</span><b class="mono">${esc(b.root || '自动创建')}</b><span>端口</span><b>${b.ports.map((p) => `${p.port}${p.ssl ? 's' : ''}`).join(' / ')}</b><span>代理</span><b class="mono">${esc(b.upstream ? `${b.upstream.scheme}://${b.upstream.host}:${b.upstream.port}` : '—')}</b></div>
                <div class="wz-sum"><span>负载节点</span><b>${b.load.nodes.length || 0}</b><span>转发</span><b>${b.streams.length || 0}</b><span>FTP</span><b>${b.ftp.enabled ? '记录账户' : '不创建'}</b><span>数据库</span><b>${b.database.enabled ? b.database.kind : '不创建'}</b><span>HTTPS</span><b>${b.https ? '启用' : '按端口'}</b><span>IPv6</b><b>${b.listenV6 ? '监听' : '不监听'}</b></div></div></div>
                <div class="wz-sec mt12"><div class="wz-sec-head"><b>配置预览</b><span class="dim tiny">保存后仍可编辑；不会覆盖已有 OpenResty 配置</span></div><div id="wz-preview"><div class="dim small">生成预览中…</div></div></div>`;
            }
            body.innerHTML = `<div class="wz-head"><div><div class="wz-kicker">创建 · ${esc(modeTitle)}</div><div class="wz-title">${esc(title)}</div></div><div class="spacer"></div>${progress}</div>
              <div id="wz-main">${main}</div>
              <div class="wz-foot"><button class="btn sm ghost" id="wz-back" ${st.step === 1 ? 'disabled' : ''}>${icon('chevron', 12)} 返回</button><span class="dim tiny">第 ${st.step} / 6 步</span><div class="spacer"></div><button class="btn sm ghost" id="wz-close">关闭</button><button class="btn sm ghost" id="wz-cancel">取消</button><button class="btn sm primary" id="wz-next">${st.step === 6 ? (st.editId ? '确认保存' : '确认创建') : '下一步'}</button></div>`;
            bind();
            if (st.step === 6) preview();
          }

          function bind() {
            body.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { st.mode = b.dataset.mode; st.step = st.mode === 'advanced' ? 3 : 2; render(); }));
            body.querySelectorAll('[data-src]').forEach((b) => b.addEventListener('click', () => {
              const s = (sd.sources || []).find((x) => x.name === b.dataset.src);
              if (!s) return;
              st.source = s; st.name = s.name; st.code = slugify(s.name); st.group = '已装应用'; st.ports = [{ port: 80, ssl: false, ipv6: false, note: '' }];
              st.upstream = { scheme: 'http', host: '127.0.0.1', port: s.port, path: '/' };
              st.step = 3; render();
            }));
            body.querySelectorAll('[data-app]').forEach((b) => b.addEventListener('click', () => {
              const a = (sd.apps || []).find((x) => x.id === b.dataset.app);
              if (!a) return;
              st.app = { ...a, container: `fnbox-${slugify(st.code || a.id)}`, hostPort: a.port, dataVolume: a.dataVolume || '' };
              st.name = a.name; st.code = slugify(a.id); st.group = '新装应用'; st.ports = [{ port: 80, ssl: false, ipv6: false, note: '' }];
              st.upstream = { scheme: 'http', host: '127.0.0.1', port: st.app.hostPort, path: '/' };
              st.appDeploy = false; render();
            }));
            body.querySelectorAll('[data-run]').forEach((b) => b.addEventListener('click', () => {
              st.runtime = b.dataset.run; st.mode = 'runtime'; st.group = '运行环境'; st.name = st.name || `${b.dataset.run}-site`; st.code = st.code || slugify(st.name); st.step = 3; render();
            }));
            body.querySelectorAll('[data-parent]').forEach((b) => b.addEventListener('click', () => { st.parentId = b.dataset.parent; st.step = 3; render(); }));
            body.querySelector('#wz-preset')?.addEventListener('change', (e) => {
              const p = (sd.presets || []).find((x) => x.id === e.target.value);
              if (!p) return;
              st.name = p.name; st.code = slugify(p.id); st.group = '模板导入'; st.root = st.root || ''; st.mode = p.mode === 'new-app' ? 'deploy-new' : 'static';
              if (p.mode === 'forward') { st.mode = 'forward'; st.streams = [{ protocol: 'tcp', listen: '', target: '' }]; }
              render();
            });
            body.querySelectorAll('#wz-mkdir').forEach((b) => b.addEventListener('click', async () => {
              try { const r = await post('/api/ops/sites/mkdir', { path: val('root') || st.root }); st.root = r.path; FB.toast(`目录就绪：${r.path}`); render(); } catch (e) { FB.toast(e.message, 'err'); }
            }));
            body.querySelectorAll('#wz-add-port').forEach((b) => b.addEventListener('click', () => { collect(); st.ports.push({ port: 8080, ssl: false, ipv6: false, note: '' }); render(); }));
            body.querySelectorAll('.js-del-port').forEach((b) => b.addEventListener('click', () => { collect(); st.ports.splice(Number(b.dataset.i), 1); if (!st.ports.length) st.ports = [{ port: 80, ssl: false, ipv6: false, note: '' }]; render(); }));
            body.querySelectorAll('#wz-add-node').forEach((b) => b.addEventListener('click', () => { collect(); st.load.nodes.push({ address: '', weight: 1, maxFails: 0, failTimeout: 10, maxConns: 0 }); render(); }));
            body.querySelectorAll('.js-del-node').forEach((b) => b.addEventListener('click', () => { collect(); st.load.nodes.splice(Number(b.dataset.i), 1); render(); }));
            body.querySelectorAll('#wz-add-stream').forEach((b) => b.addEventListener('click', () => { collect(); st.streams.push({ protocol: 'tcp', listen: '', target: '' }); render(); }));
            body.querySelectorAll('.js-del-stream').forEach((b) => b.addEventListener('click', () => { collect(); st.streams.splice(Number(b.dataset.i), 1); render(); }));
            body.querySelectorAll('#wz-https-all, #wz-https').forEach((b) => b.addEventListener('click', () => {
              if (!cd.certs?.length) { FB.toast('证书库为空，请先上传或自签证书', 'err'); return; }
              collect(); st.https = true; st.sslId = st.sslId || cd.certs[0].id; st.ports = st.ports.map((p) => ({ ...p, ssl: p.port === 80 ? false : true })); if (!st.ports.some((p) => p.port === 443)) st.ports.push({ port: 443, ssl: true, ipv6: false, note: 'HTTPS' }); render();
            }));
            body.querySelector('#wz-cert')?.addEventListener('click', () => { dr.close(); host.querySelector('[data-tab="certs"]')?.click(); });
            body.querySelector('#wz-next')?.addEventListener('click', async () => {
              collect();
              if (st.step === 1) { if (!st.mode) return FB.toast('请选择建站方式', 'err'); st.step = st.mode === 'advanced' ? 3 : 2; return render(); }
              if (st.step === 2) { st.step = 3; return render(); }
              if (st.step < 5) { st.step += 1; return render(); }
              if (st.step === 5) { st.step = 6; return render(); }
              if (!st.name || !st.code) return FB.toast('请填写网站名称和代号', 'err');
              if (st.mode === 'deploy-new' && !st.appDeploy) {
                if (!st.upstream.host) return FB.toast('未创建新应用时，请填写代理目标；或勾选明确创建容器', 'err');
              }
              try {
                const b = bodyForApi();
                const r = st.editId ? await api(`/api/ops/sites/${encodeURIComponent(st.editId)}`, { method: 'PUT', body: JSON.stringify(b) }) : await post('/api/ops/sites', b);
                const warn = r.warnings?.length ? `；${r.warnings[0]}` : '';
                FB.toast((st.editId ? '站点已保存' : '站点已创建') + warn);
                dr.close(); renderSites();
              } catch (e) { FB.toast(e.message, 'err'); }
            });
            body.querySelector('#wz-back')?.addEventListener('click', () => { collect(); st.step = Math.max(1, st.step - 1); if (st.step === 2 && st.mode === 'advanced') st.step = 1; render(); });
            body.querySelector('#wz-close')?.addEventListener('click', () => dr.close());
            body.querySelector('#wz-cancel')?.addEventListener('click', async () => { if (await FB.confirm({ title: '取消创建', text: '已填写的内容不会保存。', okText: '放弃' })) dr.close(); });
          }

          render();
          return dr;
        }

        panel.querySelector('#op-site-add')?.addEventListener('click', () => openSiteWizard());
        panel.querySelectorAll('.js-site-edit').forEach((b) => b.addEventListener('click', () => {
          const s = d.sites.find((x) => x.id === b.dataset.id);
          if (s) openSiteWizard(s);
        }));
        panel.querySelectorAll('.js-site-act').forEach((b) => b.addEventListener('click', async () => {
          try { const r = await post(`/api/ops/sites/${encodeURIComponent(b.dataset.id)}/${b.dataset.act}`, {}); FB.toast(r.reload && r.reload.ok === false ? '配置已生成，但重载失败' : '操作完成'); renderSites(); }
          catch (e) { FB.toast(e.message, 'err'); }
        }));
        panel.querySelectorAll('.js-site-del').forEach((b) => b.addEventListener('click', async () => {
          if (!await FB.confirm({ title: '删除站点', text: '只删除 FnBox 生成的配置，不会删除站点根目录文件。', okText: '删除' })) return;
          try { await del(`/api/ops/sites/${encodeURIComponent(b.dataset.id)}`); renderSites(); } catch (e) { FB.toast(e.message, 'err'); }
        }));
      }

      async function renderCerts() {
        const [d, acme] = await Promise.all([api('/api/ops/certs'), api('/api/ops/acme').catch(() => ({ accounts: [], dns: [], available: false }))]);
        panel.innerHTML = `${stats([
          ['证书总数', d.certs.length, 'cert', '本地 PEM'],
          ['上传/自签', `${d.certs.filter((c) => c.type === 'upload').length}/${d.certs.filter((c) => c.type === 'selfsigned').length}`, 'upload', '本地生成'],
          ['ACME 账户', acme.accounts.length, 'globe', acme.available ? 'acme.sh 可用' : '未安装 acme.sh'],
          ['DNS 账户', acme.dns.length, 'network', '只存元数据'],
        ])}
        <div class="card mt16"><div class="card-head"><div><div class="card-title">证书库</div><div class="card-sub">上传 / 自签 / ACME 申请；私钥只存本机应用私有目录</div></div><div class="spacer"></div>
          <button class="btn sm" id="c-upload">${icon('upload', 13)} 上传</button><button class="btn sm ghost" id="c-self">${icon('cert', 13)} 自签</button><button class="btn sm ghost" id="c-acme">${icon('globe', 13)} ACME</button>
        </div><div class="table-wrap"><table class="tbl"><thead><tr><th>名称</th><th>类型</th><th>CN</th><th>到期</th><th>被站点使用</th><th></th></tr></thead><tbody>
          ${d.certs.map((c) => `<tr><td><b>${esc(c.name)}</b><div class="dim tiny mono">${esc(c.certPath || '')}</div></td><td>${badge(c.type, c.type === 'selfsigned' ? 'warn' : 'info')}</td><td class="mono">${esc(c.subject || c.name)}</td><td class="dim">${esc(c.notAfter || '—')}</td><td>${(c.usedBy || []).map((s) => badge(s, 'info')).join('') || '<span class="dim">—</span>'}</td><td class="right"><button class="btn sm ghost js-cert-del" data-id="${esc(c.id)}" style="color:#ffb0b0">${icon('trash', 12)}</button></td></tr>`).join('') || `<tr><td colspan="6">${FB.empty('cert', '暂无证书', '可上传 PEM、自签测试证书，或安装 acme.sh 后申请。')}</td></tr>`}
        </tbody></table></div></div>
        <div class="card mt16"><div class="card-head"><div><div class="card-title">ACME 账户 / DNS 账户</div><div class="card-sub">${acme.available ? '检测到 acme.sh，可执行申请' : '未检测到 acme.sh；可先看申请命令或使用上传/自签'}</div></div><div class="spacer"></div><button class="btn sm ghost" id="c-acme-account">添加账户</button></div><div class="card-body">
          ${[...(acme.accounts || []), ...(acme.dns || [])].map((a) => `<div class="row"><span class="badge info">${esc(a.provider || '账户')}</span><b>${esc(a.name)}</b><span class="dim tiny">${esc(a.email || '')}</span></div>`).join('') || '<div class="dim small">暂无 ACME / DNS 账户记录。</div>'}
        </div></div>`;

        panel.querySelector('#c-upload')?.addEventListener('click', () => {
          const dr = FB.drawer('上传证书', `<label class="fld"><span>名称</span><input id="cu-name" placeholder="my-cert" /></label><label class="fld"><span>证书 PEM</span><textarea id="cu-cert" rows="6" placeholder="-----BEGIN CERTIFICATE-----"></textarea></label><label class="fld"><span>私钥 PEM</span><textarea id="cu-key" rows="5" placeholder="-----BEGIN PRIVATE KEY-----"></textarea></label><div class="row mt16"><button class="btn primary" id="cu-go">上传</button></div>`, { wide: true });
          dr.body.querySelector('#cu-go').addEventListener('click', async () => {
            try { await post('/api/ops/certs/upload', { name: dr.body.querySelector('#cu-name').value, cert: dr.body.querySelector('#cu-cert').value, key: dr.body.querySelector('#cu-key').value }); FB.toast('证书已保存'); dr.close(); renderCerts(); } catch (e) { FB.toast(e.message, 'err'); }
          });
        });
        panel.querySelector('#c-self')?.addEventListener('click', () => {
          const dr = FB.drawer('自签证书', `<label class="fld"><span>名称</span><input id="cs-name" placeholder="local-test" /></label><label class="fld"><span>CN</span><input id="cs-cn" placeholder="nas.local" /></label><label class="fld"><span>有效天数</span><input id="cs-days" type="number" value="365" /></label><div class="row mt16"><button class="btn primary" id="cs-go">生成</button></div>`);
          dr.body.querySelector('#cs-go').addEventListener('click', async () => {
            try { await post('/api/ops/certs/selfsigned', { name: dr.body.querySelector('#cs-name').value, cn: dr.body.querySelector('#cs-cn').value, days: Number(dr.body.querySelector('#cs-days').value) }); FB.toast('自签证书已生成'); dr.close(); renderCerts(); } catch (e) { FB.toast(e.message, 'err'); }
          });
        });
        panel.querySelector('#c-acme')?.addEventListener('click', () => {
          const dr = FB.drawer('ACME 申请', `<label class="fld"><span>域名</span><input id="ca-domain" placeholder="example.com" /></label><label class="fld"><span>Webroot</span><input id="ca-root" placeholder="/vol1/1000/www/example.com" /></label><div class="hint dim tiny mt8">需要系统有 acme.sh 且 webroot 可写；没有时只返回建议命令。</div><div class="row mt16"><button class="btn primary" id="ca-go">执行申请</button></div>`, { wide: true });
          dr.body.querySelector('#ca-go').addEventListener('click', async () => {
            try {
              const r = await post('/api/ops/acme/issue', { domain: dr.body.querySelector('#ca-domain').value, webroot: dr.body.querySelector('#ca-root').value });
              dr.body.innerHTML = `<pre class="code" style="white-space:pre-wrap">${esc(r.output || r.hint || (r.ok ? '完成' : '未执行'))}\n\n${esc(r.command || '')}</pre>`;
              if (r.ok) renderCerts();
            } catch (e) { FB.toast(e.message, 'err'); }
          });
        });
        panel.querySelector('#c-acme-account')?.addEventListener('click', () => {
          const dr = FB.drawer('添加 ACME / DNS 账户', `<label class="fld"><span>类型</span><select id="ac-type"><option value="account">ACME 账户</option><option value="dns">DNS 账户</option></select></label><label class="fld"><span>名称</span><input id="ac-name" /></label><label class="fld"><span>邮箱</span><input id="ac-email" /></label><label class="fld"><span>提供商 / 备注</span><input id="ac-provider" placeholder="Let's Encrypt / Cloudflare" /></label><div class="row mt16"><button class="btn primary" id="ac-go">保存</button></div>`);
          dr.body.querySelector('#ac-go').addEventListener('click', async () => {
            try { await post('/api/ops/acme/account', { type: dr.body.querySelector('#ac-type').value, name: dr.body.querySelector('#ac-name').value, email: dr.body.querySelector('#ac-email').value, provider: dr.body.querySelector('#ac-provider').value }); FB.toast('已保存'); dr.close(); renderCerts(); } catch (e) { FB.toast(e.message, 'err'); }
          });
        });
        panel.querySelectorAll('.js-cert-del').forEach((b) => b.addEventListener('click', async () => {
          if (!await FB.confirm({ title: '删除证书', text: '将删除本地证书与私钥文件；使用中的证书需先解除站点绑定。', okText: '删除' })) return;
          try { await del(`/api/ops/certs/${encodeURIComponent(b.dataset.id)}`); renderCerts(); } catch (e) { FB.toast(e.message, 'err'); }
        }));
      }

      async function renderDatabases() {
        const d = await api('/api/ops/databases');
        panel.innerHTML = `${stats([
          ['数据库条目', d.list.length, 'database', '含外部只读'],
          ['FnBox 管理', d.list.filter((x) => x.managed).length, 'shield', '可启停'],
          ['远程记录', d.remote.length, 'network', '只存连接元数据'],
          ['类型', Object.keys(d.templates).length, 'template', 'MySQL/PG/Redis/Mongo'],
        ])}
        <div class="card mt16"><div class="card-head"><div><div class="card-title">数据库与缓存</div><div class="card-sub">已存在的数据库容器只读识别；FnBox 创建的容器可启停，不碰原有数据卷</div></div><div class="spacer"></div><button class="btn sm" id="db-remote">${icon('plus', 13)} 远程服务器</button><button class="btn sm primary" id="db-add">${icon('database', 13)} 创建数据库</button></div>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>名称</th><th>类型</th><th>镜像</th><th>端口</th><th>状态</th><th></th></tr></thead><tbody>
          ${d.list.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="dim tiny">${x.managed ? 'FnBox 管理' : '外部只读'}</div></td><td>${badge(x.kind, 'info')}</td><td class="mono dim">${esc(x.image)}</td><td class="num">${esc(x.ports || x.port || '')}</td><td>${badge(x.running ? '运行中' : x.state || '已停止', x.running ? 'ok' : 'mute')}</td><td class="right nowrap">
            ${x.managed ? `<button class="btn sm ghost js-db-act" data-id="${esc(x.id)}" data-act="${x.running ? 'stop' : 'start'}">${icon(x.running ? 'pause' : 'play', 12)}</button><button class="btn sm ghost js-db-act" data-id="${esc(x.id)}" data-act="restart">${icon('refresh', 12)}</button>` : '<span class="badge mute">只读</span>'}
            ${x.managed ? `<button class="btn sm ghost js-db-term" data-id="${esc(x.id)}" title="连接命令">${icon('terminal', 12)}</button>` : ''}
          </td></tr>`).join('') || `<tr><td colspan="6">${FB.empty('database', '暂无数据库', '可创建 MySQL / PostgreSQL / Redis / MongoDB；不会修改已有实例。')}</td></tr>`}
        </tbody></table></div></div>
        <div class="card mt16"><div class="card-head"><div class="card-title">远程服务器</div></div><div class="card-body">
          ${d.remote.map((r) => `<div class="row"><span class="badge info">${esc(r.kind)}</span><b>${esc(r.name)}</b><span class="mono dim">${esc(r.host)}:${esc(r.port)}</span></div>`).join('') || '<div class="dim small">暂无远程记录。</div>'}
        </div></div>`;

        panel.querySelector('#db-add')?.addEventListener('click', () => {
          const kinds = Object.entries(d.templates).map(([k, t]) => `<option value="${k}">${esc(t.name)} · ${esc(t.image)}</option>`).join('');
          const dr = FB.drawer('创建数据库', `<div class="grid g2"><label class="fld"><span>类型</span><select id="db-kind">${kinds}</select></label><label class="fld"><span>容器名</span><input id="db-name" placeholder="fnbox-mysql" /></label><label class="fld"><span>宿主端口</span><input id="db-port" type="number" value="3306" /></label><label class="fld"><span>密码</span><input id="db-pass" type="password" placeholder="留空自动生成" /></label><label class="fld" style="grid-column:1/-1"><span>自定义镜像（可选）</span><input id="db-image" placeholder="留空使用官方默认" /></label></div><div class="hint dim tiny mt8">创建会写入 FnBox 数据目录并执行 docker compose up；已有同名容器会被拒绝。</div><div class="row mt16"><button class="btn primary" id="db-go">创建并启动</button></div>`, { wide: true });
          const kindSel = dr.body.querySelector('#db-kind');
          const portInput = dr.body.querySelector('#db-port');
          const syncPort = () => { portInput.value = d.templates[kindSel.value]?.port || portInput.value; };
          kindSel.addEventListener('change', syncPort); syncPort();
          dr.body.querySelector('#db-go').addEventListener('click', async () => {
            try {
              await post('/api/ops/databases', { kind: kindSel.value, name: dr.body.querySelector('#db-name').value, port: Number(portInput.value), password: dr.body.querySelector('#db-pass').value, image: dr.body.querySelector('#db-image').value });
              FB.toast('数据库已创建'); dr.close(); renderDatabases();
            } catch (e) { FB.toast(e.message, 'err'); }
          });
        });
        panel.querySelector('#db-remote')?.addEventListener('click', () => {
          const dr = FB.drawer('添加远程数据库', `<label class="fld"><span>名称</span><input id="dr-name" /></label><label class="fld"><span>类型</span><select id="dr-kind"><option>mysql</option><option>postgres</option><option>redis</option><option>mongo</option></select></label><label class="fld"><span>主机</span><input id="dr-host" placeholder="10.0.0.2" /></label><label class="fld"><span>端口</span><input id="dr-port" type="number" value="3306" /></label><div class="row mt16"><button class="btn primary" id="dr-go">保存</button></div>`);
          dr.body.querySelector('#dr-go').addEventListener('click', async () => {
            try { await post('/api/ops/databases/remote', { name: dr.body.querySelector('#dr-name').value, kind: dr.body.querySelector('#dr-kind').value, host: dr.body.querySelector('#dr-host').value, port: Number(dr.body.querySelector('#dr-port').value) }); FB.toast('已保存'); dr.close(); renderDatabases(); } catch (e) { FB.toast(e.message, 'err'); }
          });
        });
        panel.querySelectorAll('.js-db-act').forEach((b) => b.addEventListener('click', async () => {
          try { await post(`/api/ops/databases/${encodeURIComponent(b.dataset.id)}/${b.dataset.act}`, {}); renderDatabases(); } catch (e) { FB.toast(e.message, 'err'); }
        }));
        panel.querySelectorAll('.js-db-term').forEach((b) => b.addEventListener('click', async () => {
          const x = d.list.find((v) => v.id === b.dataset.id);
          if (!x) return;
          const cmd = x.kind === 'mysql' || x.kind === 'mariadb' ? `docker exec -it ${x.containerName || x.name} mysql -uroot -p` : x.kind === 'postgres' ? `docker exec -it ${x.containerName || x.name} psql -U postgres` : x.kind === 'redis' ? `docker exec -it ${x.containerName || x.name} redis-cli` : `docker exec -it ${x.containerName || x.name} mongosh`;
          const dr = FB.drawer('数据库终端命令', `<pre class="code" style="white-space:pre-wrap">${esc(cmd)}</pre><div class="hint dim tiny mt8">复制后在 NAS 的 SSH 中执行；密码以容器实际配置为准。</div>`);
          dr.body.insertAdjacentHTML('beforeend', `<button class="btn sm primary mt12" id="db-copy">复制命令</button>`);
          dr.body.querySelector('#db-copy').addEventListener('click', () => copy(cmd));
        }));
      }

      async function renderRuntimes() {
        const d = await api('/api/ops/runtimes');
        panel.innerHTML = `${stats([
          ['已安装', d.list.filter((x) => x.installed).length, 'code', '本机运行时'],
          ['未安装', d.list.filter((x) => !x.installed).length, 'warning', '可复制安装指引'],
          ['扩展模版', d.extensions.length, 'template', '项目级配置'],
          ['扫描方式', '只读', 'shield', '不自动安装'],
        ])}
        <div class="grid g3 mt16">${d.list.map((x) => `<div class="card"><div class="card-body" style="padding:16px">
          <div class="row"><span class="ico">${icon('code', 16)}</span><b>${esc(x.name)}</b><div class="spacer"></div>${x.installed ? badge('已安装', 'ok') : badge('未安装', 'mute')}</div>
          <div class="mt8"><span class="stat-value" style="font-size:24px">${esc(x.version || '—')}</span></div>
          <div class="dim tiny mono mt6">${esc(x.path || x.cmd)}</div>
          ${x.output ? `<div class="hint dim tiny mt8 mono" style="word-break:break-all">${esc(x.output)}</div>` : ''}
          <button class="btn sm ghost mt10 js-rt-copy" data-cmd="${esc(x.cmd)}">复制命令</button>
        </div></div>`).join('')}</div>
        <div class="card mt16"><div class="card-head"><div class="card-title">扩展模版</div><div class="card-sub">只提供项目级建议，不全局安装依赖</div></div><div class="card-body">${d.extensions.map((e) => `<div class="row"><b style="min-width:150px">${esc(e.name)}</b><span class="dim small">${esc(e.hint)}</span></div>`).join('')}</div></div>`;
        panel.querySelectorAll('.js-rt-copy').forEach((b) => b.addEventListener('click', () => copy(b.dataset.cmd)));
      }

      async function renderTemplates() {
        const d = await api('/api/ops/templates');
        panel.innerHTML = `<div class="card"><div class="card-head"><div><div class="card-title">编排模板</div><div class="card-sub">保存 Compose 片段；产物在 FnBox 数据目录，不自动部署</div></div><div class="spacer"></div><button class="btn sm primary" id="tp-add">${icon('plus', 13)} 创建模板</button></div>
        <div class="grid g3">${d.list.map((t) => `<div class="card" style="box-shadow:none"><div class="card-body" style="padding:16px">
          <div class="row"><b>${esc(t.name)}</b><div class="spacer"></div><button class="btn sm ghost js-tp-del" data-id="${esc(t.id)}" style="color:#ffb0b0">${icon('trash', 12)}</button></div>
          <div class="dim small mt6">${esc(t.desc || '无描述')}</div>
          <pre class="code mt10" style="max-height:120px;overflow:auto;white-space:pre-wrap">${esc((t.compose || '').slice(0, 600))}</pre>
          <div class="dim tiny mono mt6">${esc(t.dir || '')}</div>
        </div></div>`).join('') || FB.empty('template', '暂无模板', '创建后可复制 compose 到 Docker 编排使用。')}</div></div>`;
        panel.querySelector('#tp-add')?.addEventListener('click', () => {
          const dr = FB.drawer('创建编排模板', `<label class="fld"><span>名称</span><input id="tp-name" /></label><label class="fld"><span>描述</span><input id="tp-desc" /></label><label class="fld"><span>Compose</span><textarea id="tp-compose" rows="14" placeholder="services:\n  app:\n    image: ..."></textarea></label><div class="row mt16"><button class="btn primary" id="tp-go">保存</button></div>`, { wide: true });
          dr.body.querySelector('#tp-go').addEventListener('click', async () => {
            try { await post('/api/ops/templates', { name: dr.body.querySelector('#tp-name').value, desc: dr.body.querySelector('#tp-desc').value, compose: dr.body.querySelector('#tp-compose').value }); FB.toast('模板已保存'); dr.close(); renderTemplates(); } catch (e) { FB.toast(e.message, 'err'); }
          });
        });
        panel.querySelectorAll('.js-tp-del').forEach((b) => b.addEventListener('click', async () => {
          if (!await FB.confirm({ title: '删除模板', text: '只删除 FnBox 保存的模板，不会删除已部署容器。', okText: '删除' })) return;
          try { await del(`/api/ops/templates/${encodeURIComponent(b.dataset.id)}`); renderTemplates(); } catch (e) { FB.toast(e.message, 'err'); }
        }));
      }

      async function renderSecurity() {
        const d = await api('/api/ops/security');
        panel.innerHTML = `${stats([
          ['站点', d.counts.sites, 'globe', '站点工坊'],
          ['证书', d.counts.certs, 'cert', '本地库'],
          ['完整性基线', d.integrity.files, 'shield', d.integrity.at ? '已建立' : '未扫描'],
          ['审计事件', d.audit.length, 'logs', '最近 30 条'],
        ])}
        <div class="grid g2 mt16"><div class="card"><div class="card-head"><div><div class="card-title">WAF 策略草稿</div><div class="card-sub">只保存策略与规则文本，不自动改写 OpenResty；避免误拦截</div></div><div class="spacer"></div>${badge(d.waf.enabled ? '草稿启用' : '草稿停用', d.waf.enabled ? 'ok' : 'mute')}</div>
          <div class="card-body"><label class="fld"><span>规则（每行一条）</span><textarea id="waf-rules" rows="7">${esc((d.waf.rules || []).join('\n'))}</textarea></label><label class="row mt8"><input type="checkbox" id="waf-on" ${d.waf.enabled ? 'checked' : ''} /><span>标记为启用草稿</span></label><button class="btn primary sm mt12" id="waf-save">保存草稿</button><div class="hint dim tiny mt8">实际 WAF 生效需在 OpenResty / ModSecurity 中按规则自行部署；FnBox 不静默启用。</div></div></div>
          <div class="card"><div class="card-head"><div><div class="card-title">网站防篡改 / 完整性</div><div class="card-sub">对授权目录做 SHA256 基线，对比新增、修改、缺失</div></div><div class="spacer"></div><button class="btn sm primary" id="int-scan">${icon('shield', 13)} 扫描</button></div><div class="card-body"><div class="dim small">基线根目录：${(d.integrity.roots || []).map((r) => `<span class="badge mute mono">${esc(r)}</span>`).join('') || '未建立'}</div><div id="int-res" class="mt10"></div></div></div></div>
        <div class="grid g2 mt16"><div class="card"><div class="card-head"><div><div class="card-title">运维报表</div><div class="card-sub">本地只读统计，不发起外部探测</div></div></div><div class="card-body" id="ops-report"><span class="dim small">读取中…</span></div></div>
          <div class="card"><div class="card-head"><div><div class="card-title">站点巡检 / 资源同步</div><div class="card-sub">检查配置、证书、代理与转发规则</div></div><div class="spacer"></div><button class="btn sm primary" id="site-health">${icon('shield', 13)} 巡检</button></div><div class="card-body" id="health-res"><span class="dim small">点击巡检生成结果；文件同步请到「备份同步」用 rsync 任务。</span></div></div></div>
        <div class="card mt16"><div class="card-head"><div class="card-title">日志审计</div></div><div class="table-wrap"><table class="tbl"><thead><tr><th>时间</th><th>动作</th><th>详情</th></tr></thead><tbody>
          ${d.audit.map((a) => `<tr><td class="dim">${new Date(a.at || Date.now()).toLocaleString()}</td><td>${esc(a.action || '')}</td><td class="dim">${esc(a.detail || '')}</td></tr>`).join('') || '<tr><td colspan="3" class="dim">暂无审计记录</td></tr>'}
        </tbody></table></div></div>`;
        api('/api/ops/report').then((r) => {
          const box = panel.querySelector('#ops-report');
          if (!box) return;
          const c = r.report.counts;
          box.innerHTML = `<div class="wz-sum"><span>站点</span><b>${c.sites}</b><span>反代 / 静态 / 转发</span><b>${c.proxy} / ${c.static} / ${c.forward}</b><span>证书</span><b>${c.certs}${r.report.certExpiring ? ` · ${r.report.certExpiring} 个 30 天内到期` : ''}</b><span>数据库 / 模板</span><b>${c.databases} / ${c.templates}</b><span>分组</span><b>${esc((r.report.groups || []).join(' · ') || '—')}</b></div><div class="hint dim tiny mt8">${esc(r.report.note)}</div>`;
        }).catch(() => {});
        panel.querySelector('#site-health')?.addEventListener('click', async () => {
          const box = panel.querySelector('#health-res'); box.innerHTML = '<span class="dim small">巡检中…</span>';
          try {
            const r = await post('/api/ops/sites/health', {});
            box.innerHTML = `<div class="row"><span class="badge ${r.summary.warnings ? 'warn' : 'ok'}">${r.summary.healthy}/${r.summary.total} 健康</span></div>${r.items.map((x) => `<div class="row mt6"><span class="mono small">${esc(x.name)}</span><span class="dim tiny">${esc(x.mode)}</span><div class="spacer"></div>${x.issues.length ? badge(x.issues[0], 'warn') : badge('正常', 'ok')}<span class="dim tiny">${x.cert?.days != null ? `${x.cert.days}天证书` : ''}</span></div>`).join('')}`;
          } catch (e) { box.innerHTML = `<span class="dim small">${esc(e.message)}</span>`; }
        });
        panel.querySelector('#waf-save')?.addEventListener('click', async () => {
          try { await post('/api/ops/security/waf', { enabled: panel.querySelector('#waf-on').checked, rules: panel.querySelector('#waf-rules').value.split('\n').filter(Boolean) }); FB.toast('WAF 草稿已保存'); renderSecurity(); } catch (e) { FB.toast(e.message, 'err'); }
        });
        panel.querySelector('#int-scan')?.addEventListener('click', async () => {
          const box = panel.querySelector('#int-res');
          box.innerHTML = '<div class="dim small">扫描中，文件较多时需要一会儿…</div>';
          try {
            const r = await post('/api/ops/security/integrity/scan', {});
            box.innerHTML = `<div class="row"><span class="badge ok">扫描 ${r.scanned} 个文件</span><span class="badge ${r.changed.length ? 'warn' : 'ok'}">${r.changed.length} 处变更</span></div>${r.changed.slice(0, 12).map((c) => `<div class="mono small dim mt6">${esc(c.type)} · ${esc(c.file)}</div>`).join('')}`;
          } catch (e) { box.innerHTML = `<div class="dim small">${esc(e.message)}</div>`; }
        });
      }

      async function render() {
        panel.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>加载中…</h4></div>`;
        try {
          if (tab === 'sites') await renderSites();
          else if (tab === 'certs') await renderCerts();
          else if (tab === 'databases') await renderDatabases();
          else if (tab === 'runtimes') await renderRuntimes();
          else if (tab === 'templates') await renderTemplates();
          else await renderSecurity();
        } catch (e) { panel.innerHTML = FB.empty('warning', '加载失败', esc(e.message)); }
      }

      host.querySelectorAll('#op-tabs .tab').forEach((t) => t.addEventListener('click', () => {
        host.querySelectorAll('#op-tabs .tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        tab = t.dataset.tab;
        render();
      }));
      host.querySelector('#op-refresh').addEventListener('click', render);
      this.refresh = render;
      render();
      return () => {};
    },
  };
})();
