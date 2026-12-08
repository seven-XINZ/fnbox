(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, bytes, rate, badge, esc, bar } = FB;

  M.network = {
    async mount(host, ctx) {
      let timer = null;
      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>读取网络信息…</h4></div>`;
      let d;
      try { d = await ctx.api('/api/network'); }
      catch (e) { host.innerHTML = FB.empty('warning', '读取失败', esc(e.message)); return; }

      const ifaces = d.ifaces || [];
      const maxRate = Math.max(1, ...ifaces.map((i) => Math.max(i.rxRate, i.txRate)));

      host.innerHTML = `
        <div class="grid g4" id="nw-stats"></div>

        <div class="card mt16 fade-up">
          <div class="card-head"><div><div class="card-title">网卡</div><div class="card-sub">${esc(d.hostname)} · 展示 ${d.summary?.visible ?? ifaces.length}/${d.summary?.total ?? ifaces.length} 个接口${d.summary ? `（已聚合 ${d.summary.veth} 个 veth、${d.summary.bridges} 个网桥）` : ''}</div></div><div class="spacer"></div><span class="dim tiny">接口后加 ?all=1 查看全部</span></div>
          <div class="card-body" id="nw-ifaces"></div>
        </div>

        <div class="grid g2 mt16">
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">路由表</div></div>
            <div class="table-wrap"><table class="tbl"><thead><tr><th>接口</th><th>目标</th><th>网关</th><th>掩码</th></tr></thead><tbody>
              ${d.routes.map((r) => `<tr><td>${esc(r.iface)}</td><td class="mono">${esc(r.dest)}</td><td class="mono">${esc(r.gateway)}</td><td class="mono">${esc(r.mask)}</td></tr>`).join('') || '<tr><td colspan="4" class="dim">无路由数据</td></tr>'}
            </tbody></table></div>
            <div class="card-body" style="padding-top:12px"><div class="row wrap">${d.dns.map((x) => badge('DNS ' + x, 'info')).join('') || '<span class="dim tiny">未配置 DNS</span>'}</div></div>
          </div>

          <div class="card fade-up">
            <div class="card-head"><div class="card-title">监听端口</div><div class="spacer"></div>
              <span class="search">${icon('search', 13)}<input id="nw-port" placeholder="过滤端口" style="width:130px" /></span></div>
            <div class="table-wrap" style="max-height:320px;overflow:auto"><table class="tbl"><thead><tr><th>协议</th><th class="right">端口</th><th>地址</th></tr></thead><tbody id="nw-listen">
              ${d.listeners.map((l) => `<tr><td>${badge(l.proto, l.proto.startsWith('tcp') ? 'info' : 'mute')}</td><td class="num">${l.port}</td><td class="mono dim">${esc(l.address)}</td></tr>`).join('') || '<tr><td colspan="3" class="dim">无监听端口</td></tr>'}
            </tbody></table></div>
          </div>
        </div>

        <div class="grid g2 mt16">
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">连通性测试</div></div>
            <div class="card-body">
              <div class="row"><input type="text" id="nw-host" placeholder="目标 IP 或域名，如 192.168.1.1" value="" />
                <button class="btn primary" id="nw-ping">Ping</button></div>
              <pre class="code mt10" id="nw-log" style="min-height:110px;max-height:240px">等待测试…</pre>
            </div>
          </div>
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">带宽测速</div><div class="spacer"></div><span class="dim tiny">下行</span></div>
            <div class="card-body">
              <div class="row"><button class="btn primary" id="nw-speed">${icon('down', 13)} 开始测速</button>
                <span class="dim tiny">Cloudflare 10 MB 样本</span></div>
              <div id="nw-speed-res" class="mt16"></div>
            </div>
          </div>
        </div>

        <div class="card mt16 fade-up" id="nw-fw">
          <div class="card-head"><div><div class="card-title">防火墙方案</div><div class="card-sub">读取本机可用方案，给出推荐与使用说明；选择只保存偏好，不直接改系统规则</div></div><div class="spacer"></div><button class="btn sm ghost" id="nw-fw-refresh">${icon('refresh', 13)} 重新检测</button></div>
          <div class="card-body"><div class="dim small">检测中…</div></div>
        </div>`;

      const statCards = () => {
        const rx = ifaces.reduce((a, i) => a + i.rxRate, 0);
        const tx = ifaces.reduce((a, i) => a + i.txRate, 0);
        const totalRx = ifaces.reduce((a, i) => a + i.rxBytes, 0);
        const totalTx = ifaces.reduce((a, i) => a + i.txBytes, 0);
        host.querySelector('#nw-stats').innerHTML = [
          ['实时下行', rate(rx), 'down', '累计 ' + bytes(totalRx)],
          ['实时上行', rate(tx), 'up', '累计 ' + bytes(totalTx)],
          ['监听端口', String(d.listeners.length), 'network', 'TCP/UDP'],
          ['DNS', String(d.dns.length || 0), 'wifi', d.dns[0] || '未配置'],
        ].map(([l, v, ic, f]) => `<div class="card stat fade-up"><div class="stat-top"><span class="ico">${icon(ic, 15)}</span>${l}</div>
          <div class="stat-value" style="font-size:24px">${v}</div><div class="stat-foot">${esc(f)}</div></div>`).join('');
      };
      statCards();

      const renderIfaces = () => {
        host.querySelector('#nw-ifaces').innerHTML = ifaces.map((i) => `
          <div class="card" style="box-shadow:none;margin-bottom:12px"><div class="card-body" style="padding:14px 16px">
            <div class="row"><span class="led ok"></span><b>${esc(i.name)}</b>${i.kind ? badge(i.kind, 'mute') : ''}${i.children ? `<span class="dim tiny">${i.children} 个子接口</span>` : ''}
              <div class="spacer" style="flex:1"></div>
              <span class="dim tiny">↓ ${rate(i.rxRate)} · ↑ ${rate(i.txRate)}</span></div>
            <div class="row wrap mt6">${(i.addresses || []).filter((a) => a.family === 'IPv4' || a.family === 'IPv6').map((a) => badge(a.address, a.family === 'IPv4' ? 'info' : 'mute')).join('')}
              ${i.addresses && i.addresses[0] && i.addresses[0].mac ? `<span class="dim tiny mono">${esc(i.addresses[0].mac)}</span>` : ''}</div>
            <div class="mt10">${bar('下行', i.rxRate, maxRate, rate(i.rxRate))}${bar('上行', i.txRate, maxRate, rate(i.txRate))}</div>
          </div></div>`).join('') || FB.empty('network', '无网络接口', '');
      };
      renderIfaces();

      host.querySelector('#nw-port').addEventListener('input', (e) => {
        const q = e.target.value.trim();
        host.querySelector('#nw-listen').innerHTML = d.listeners
          .filter((l) => !q || String(l.port).includes(q) || l.proto.includes(q))
          .map((l) => `<tr><td>${badge(l.proto, 'info')}</td><td class="num">${l.port}</td><td class="mono dim">${esc(l.address)}</td></tr>`).join('') || '<tr><td colspan="3" class="dim">无匹配</td></tr>';
      });

      host.querySelector('#nw-ping').addEventListener('click', async () => {
        const target = host.querySelector('#nw-host').value.trim();
        if (!target) { FB.toast('请输入目标地址', 'err'); return; }
        const pre = host.querySelector('#nw-log');
        pre.textContent = '正在 ping…';
        try { const r = await ctx.api('/api/network/ping', { method: 'POST', body: JSON.stringify({ host: target }) }); pre.textContent = r.output || (r.reachable ? '可达' : '不可达'); }
        catch (e) { pre.textContent = e.message; }
      });

      host.querySelector('#nw-speed').addEventListener('click', async () => {
        const box = host.querySelector('#nw-speed-res');
        box.innerHTML = `<div class="dim small">测速中，约 10 秒…</div>`;
        try {
          const r = await ctx.api('/api/network/speedtest');
          box.innerHTML = `<div class="b" style="font-size:26px">${r.mbps} <span class="dim" style="font-size:13px">Mbps</span></div>
            <div class="dim tiny">${bytes(r.bytes)} / ${r.seconds.toFixed(1)}s</div>
            ${FB.bar('下行', r.mbps, Math.max(100, r.mbps), r.mbps + ' Mbps')}`;
        } catch (e) { box.innerHTML = `<div class="dim small">${esc(e.message)}</div>`; }
      });

      async function renderFirewall() {
        const card = host.querySelector('#nw-fw');
        const body = card.querySelector('.card-body');
        body.innerHTML = '<div class="dim small">检测中…</div>';
        try {
          const fw = await ctx.api('/api/network/firewall');
          const rec = fw.recommended;
          body.innerHTML = `
            <div class="row wrap mt0">
              <span class="badge info">系统：${esc(fw.distro.name || 'Linux')}</span>
              <span class="badge ok">推荐：${esc((fw.options.find((o) => o.id === rec) || {}).name || rec)}</span>
              <span class="badge mute">已选：${esc((fw.options.find((o) => o.id === fw.preferred) || {}).name || fw.preferred)}</span>
              ${fw.native ? '<span class="badge ok">飞牛原生已纳入</span>' : '<span class="badge warn">未识别飞牛安全服务</span>'}
            </div>
            <div class="grid g3 mt16">
              ${fw.options.map((o) => `<div class="card" style="box-shadow:none">
                <div class="card-body" style="padding:16px">
                  <div class="row"><b>${esc(o.name)}</b>${o.id === rec ? badge('推荐', 'ok') : ''}${o.id === fw.preferred ? badge('当前', 'info') : ''}</div>
                  <div class="dim small mt6" style="min-height:42px">${esc(o.desc)}</div>
                  <div class="row wrap mt8">
                    ${o.available ? '<span class="badge ok">可用</span>' : '<span class="badge mute">未安装</span>'}
                    ${o.active === true ? '<span class="badge ok">运行中</span>' : o.active === false ? '<span class="badge warn">未启用</span>' : '<span class="badge mute">状态未知</span>'}
                    <span class="dim tiny">${esc(o.status || '')}</span>
                  </div>
                  <details class="mt10"><summary class="small">使用说明</summary><pre class="code mt8" style="white-space:pre-wrap">${esc((o.usage || []).join('\n'))}</pre></details>
                  <div class="row wrap mt10">
                    <button class="btn sm js-fw-pick" data-id="${esc(o.id)}">设为偏好</button>
                    <button class="btn sm ghost js-fw-copy" data-cmd="${esc(o.command || '')}">复制状态命令</button>
                  </div>
                </div>
              </div>`).join('')}
            </div>
            <div class="hint dim tiny mt12">FnBox 以 root 运行，外部命令统一经 server/lib/exec.js 白名单执行器；防火墙变更仍需页面四步确认并写入审计。飞牛原生安全中心优先保持系统自带管理。</div>`;
          body.querySelectorAll('.js-fw-pick').forEach((b) => b.addEventListener('click', async () => {
            try { await ctx.api('/api/network/firewall/prefer', { method: 'POST', body: JSON.stringify({ id: b.dataset.id }) }); FB.toast('已保存偏好'); renderFirewall(); }
            catch (e) { FB.toast(e.message, 'err'); }
          }));
          body.querySelectorAll('.js-fw-copy').forEach((b) => b.addEventListener('click', async () => {
            const t = b.dataset.cmd || '';
            try { await navigator.clipboard.writeText(t); FB.toast('已复制', 'info', 1600); }
            catch { FB.toast('浏览器不允许剪贴板，请手动选择文本', 'err'); }
          }));
        } catch (e) { body.innerHTML = FB.empty('warning', '防火墙检测失败', esc(e.message)); }
      }
      host.querySelector('#nw-fw-refresh').addEventListener('click', renderFirewall);
      renderFirewall();

      this.refresh = async () => FB.go('network');
      const off = FB.onStream('metrics', async () => {
        if (document.hidden) return;
        try {
          const t = await ctx.api('/api/network/traffic');
          ifaces.forEach((i) => {
            const n = t.ifaces.find((x) => x.name === i.name);
            if (n) { i.rxRate = n.rxRate; i.txRate = n.txRate; i.rxBytes = n.rxBytes; i.txBytes = n.txBytes; }
          });
          statCards(); renderIfaces();
        } catch (e) {}
      });
      return () => off();
    },
  };
})();
