(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;
  M.audit = {
    async mount(host, ctx) {
      let data = null;
      let q = '';
      let danger = '';
      const render = () => {
        const list = (data.list || []).filter((x) => (!danger || String(x.danger) === danger) && (!q || (x.action + ' ' + x.target + ' ' + (x.who || '')).toLowerCase().includes(q.toLowerCase())));
        host.innerHTML = `<div class="card fade-up">
          <div class="card-head"><div><div class="card-title">审计日志</div><div class="card-sub">append-only · 按天 JSONL · ${(data.days || []).length} 天留存</div></div><div class="spacer"></div>
            <a class="btn sm ghost" href="${esc(FB.url('/api/audit/export?date=' + ((data.days || [])[0] || '')))}" target="_blank" rel="noopener">${icon('download', 12)} 导出 JSONL</a></div>
          <div class="card-body">
            <div class="toolbar"><span class="search">${icon('search', 14)}<input id="au-q" placeholder="搜索动作 / 目标 / 操作人" value="${esc(q)}" /></span>
              <select id="au-danger"><option value="">全部</option><option value="true" ${danger === 'true' ? 'selected' : ''}>仅危险操作</option><option value="false" ${danger === 'false' ? 'selected' : ''}>普通操作</option></select>
              <div class="spacer"></div><span class="dim tiny">${list.length} 条</span></div>
            <div class="table-wrap mt10"><table class="tbl"><thead><tr><th>时间</th><th>动作</th><th>目标</th><th>操作人</th><th>结果</th><th>危险</th></tr></thead><tbody>
              ${list.map((x) => `<tr><td class="dim tiny nowrap">${esc(new Date(x.at).toLocaleString())}</td><td><b>${esc(x.action)}</b></td><td class="mono small" style="word-break:break-all">${esc(x.target || '')}</td><td>${esc(x.who || x.actor || '')}<div class="dim tiny">${esc(x.ip || '')}</div></td><td>${badge(x.result || 'ok', x.result === 'fail' ? 'bad' : 'ok')}</td><td>${x.danger ? badge('危险', 'warn') : '<span class="dim tiny">—</span>'}</td></tr>`).join('') || `<tr><td colspan="6">${FB.empty('info', '没有审计记录', '')}</td></tr>`}
            </tbody></table></div></div></div>`;
        host.querySelector('#au-q').addEventListener('input', (e) => { q = e.target.value; render(); });
        host.querySelector('#au-danger').addEventListener('change', (e) => { danger = e.target.value; render(); });
      };
      try { data = await ctx.api('/api/audit?limit=500'); data = data.data || data; }
      catch (e) { host.innerHTML = FB.empty('warning', '读取审计失败', esc(e.message)); return; }
      render();
    },
  };
})();
