(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;
  const PROBE_LABEL = { fntv: '飞牛影视', emby: 'Emby', jellyfin: 'Jellyfin', moviepilot: 'MoviePilot', qb: 'qBittorrent', cd2: 'CloudDrive2' };
  M.medialib = {
    async mount(host, ctx) {
      let roots = null, probes = null, lock = null, sources = null;
      host.innerHTML = '<div class="empty"><div class="icon spin">' + icon('refresh', 24) + '</div><h4>正在探测媒体链路…</h4></div>';
      const load = async () => {
        [roots, probes, lock, sources] = await Promise.all([
          ctx.api('/api/media/roots').then((r) => r.data || r),
          ctx.api('/api/media/probes').then((r) => r.data || r),
          ctx.api('/api/media/library-settings').then((r) => r.data || r),
          ctx.api('/api/media/sources').then((r) => r.data || r),
        ]);
        render();
      };
      function render() {
        const ps = probes.probes || [];
        const chain = ['local', 'qb', 'moviepilot', 'emby', 'fntv'].map((k) => {
          const p = ps.find((x) => x.name === ({ local: 'qb', qb: 'qb', moviepilot: 'moviepilot', emby: 'emby', fntv: 'fntv' }[k]));
          return `<span class="badge ${p && p.ok ? 'ok' : 'mute'}">${esc(k === 'local' ? '本地' : PROBE_LABEL[k] || k)}</span>${k !== 'fntv' ? '<span class="dim tiny">→</span>' : ''}`;
        }).join(' ');
        host.innerHTML = `
          <div class="card fade-up"><div class="card-head"><div><div class="card-title">媒体链路</div><div class="card-sub">下载 → 整理 → 库存 → 播放端；点击诊断定位断点</div></div><div class="spacer"></div>
            <button class="btn sm ghost" id="ml-refresh">${icon('refresh', 12)} 刷新库存</button><button class="btn sm" id="ml-probe">${icon('search', 12)} 重新探测</button></div>
            <div class="card-body"><div class="row wrap">${chain}</div>
              <div class="grid g3 mt14">
                <div class="disk-item"><b>媒体根</b><div class="mono small mt4" style="word-break:break-all">${esc((roots.roots || []).join(' · ') || '未配置')}</div><div class="dim tiny">同盘才能硬链接；跨盘走复制</div></div>
                <div class="disk-item"><b>主媒体服务器</b><div class="mt4">${esc(lock.links?.primary || '未配置')}</div><div class="dim tiny">Emby / Jellyfin / 飞牛影视</div></div>
                <div class="disk-item"><b>媒体库类型</b><div class="mt4">${esc(lock.lock?.kind || '未锁定')} ${lock.lock?.lockedAt ? badge('创建后不可改', 'warn') : ''}</div><div class="dim tiny">${esc(lock.lock?.metaLang || 'zh-CN')}${lock.lock?.adult ? ' · 成人' : ''}</div></div>
              </div></div></div>
          <div class="grid g-2-1 mt16">
            <div class="card fade-up"><div class="card-head"><div><div class="card-title">组件诊断</div><div class="card-sub">端口 / 延迟 / 能力 / 修复建议</div></div></div><div class="card-body">
              <div class="table-wrap"><table class="tbl"><thead><tr><th>组件</th><th>状态</th><th>延迟</th><th>能力</th><th>建议</th></tr></thead><tbody>
                ${ps.map((p) => `<tr data-anchor="probe-${esc(p.name)}" id="probe-${esc(p.name)}"><td><b>${esc(PROBE_LABEL[p.name] || p.name)}</b></td><td>${badge(p.ok ? '可用' : (p.code || '不可用'), p.ok ? 'ok' : 'warn')}</td><td class="num">${p.latencyMs}ms</td><td class="dim tiny">${esc(Object.entries(p.caps || {}).filter(([, v]) => v === true).map(([k]) => k).join(', ') || '—')}</td><td class="small dim">${esc(p.fixHint || '—')}</td></tr>`).join('')}
              </tbody></table></div></div></div>
            <div class="card fade-up"><div class="card-head"><div class="card-title">目录与命名</div></div><div class="card-body">
              <div class="hint dim tiny">Movies / TV / Music 标准骨架；命名审计只读，修复逐项确认。</div>
              <div class="row wrap mt10"><button class="btn sm ghost" id="ml-skel">${icon('folder', 12)} 创建骨架</button><button class="btn sm ghost" id="ml-audit">${icon('search', 12)} 命名审计</button></div>
              <div class="small mt14" style="line-height:1.8">命名：<span class="mono">Movies/标题 (年份)/…</span><br><span class="mono">TV/标题 (年份)/Season 01/…</span><br><span class="mono">Music/艺人/专辑 (年份)/NN - 曲名.flac</span></div>
              <div class="hint dim tiny mt10">所选媒体源的挂载点：<span class="mono">${esc(sources.sources?.map((s) => s.kind + ':' + (s.path || s.url || '')).join(' · ') || '未配置')}</span></div>
            </div></div>
          </div>`;
        host.querySelector('#ml-probe').addEventListener('click', load);
        host.querySelector('#ml-refresh').addEventListener('click', async () => {
          const r = await ctx.api('/api/media/refresh-all', { method: 'POST', body: JSON.stringify({ reason: 'manual' }) });
          FB.toast('已提交刷新任务 ' + (r.data?.refreshed?.length || 0), 'ok');
        });
        host.querySelector('#ml-skel').addEventListener('click', async () => {
          const root = (roots.roots || [])[0];
          if (!root) { FB.toast('请先配置媒体根', 'err'); return; }
          const r = await ctx.api('/api/media/roots/skeleton', { method: 'POST', body: JSON.stringify({ root }) });
          FB.toast('已创建 ' + (r.data?.created?.length || 0) + ' 个目录', 'ok');
        });
        host.querySelector('#ml-audit').addEventListener('click', () => openAudit(ctx, (roots.roots || [])[0]));
      }
      await load();
    },
  };

  async function openAudit(ctx, root) {
    if (!root) { FB.toast('请先配置媒体根', 'err'); return; }
    const dr = FB.drawer('命名审计与修复', '<div class="dim small">扫描中…</div>', { wide: true });
    const load = async () => {
      const a = await ctx.api('/api/media/naming/audit?root=' + encodeURIComponent(root)).then((r) => r.data || r);
      const fp = await ctx.api('/api/media/naming/fix/preview?root=' + encodeURIComponent(root)).then((r) => r.data || r);
      const selected = new Set();
      dr.body.innerHTML = `<div class="row wrap"><span class="badge warn">${a.count} 项不合规</span><span class="badge info">${fp.count} 项可自动修复</span><div class="spacer"></div><button class="btn sm ghost" id="na-reload">重新扫描</button></div>
        <div class="table-wrap mt10"><table class="tbl"><thead><tr><th>选择</th><th>当前</th><th>建议</th><th>目录</th></tr></thead><tbody>
        ${(a.issues || []).map((x) => `<tr><td>${x.fixable ? `<input type="checkbox" class="na-cb" data-id="${esc(x.id)}" />` : '<span class="dim tiny">手动</span>'}</td><td class="mono small">${esc(x.current)}</td><td class="small">${esc(x.expected || '—')}</td><td class="dim tiny" style="word-break:break-all">${esc(x.path)}</td></tr>`).join('') || '<tr><td colspan="4">没有发现问题</td></tr>'}
        </tbody></table></div><div class="row mt12"><span class="dim small">已选 <b id="na-n">0</b> 项</span><div class="spacer"></div><button class="btn danger" id="na-run" disabled>逐项修复</button></div>`;
      dr.body.querySelector('#na-reload').addEventListener('click', load);
      dr.body.querySelectorAll('.na-cb').forEach((cb) => cb.addEventListener('change', () => {
        if (cb.checked) selected.add(cb.dataset.id); else selected.delete(cb.dataset.id);
        dr.body.querySelector('#na-n').textContent = selected.size;
        dr.body.querySelector('#na-run').disabled = !selected.size;
      }));
      dr.body.querySelector('#na-run').addEventListener('click', async () => {
        const r = await ctx.api('/api/media/naming/fix/apply', { method: 'POST', body: JSON.stringify({ root, ids: [...selected] }) });
        FB.toast('修复 ' + (r.data?.applied || 0) + ' 项，失败 ' + (r.data?.failed || 0), r.data?.failed ? 'warn' : 'ok');
        load();
      });
    };
    await load();
  }
})();
