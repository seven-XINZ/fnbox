/* 防护名单：飞牛原生 appcgi.ipblocker；双 tab、搜索、批量新增/删除、dryRun 预演。 */
(function () {
  const { esc, icon, badge, bytes } = FB;
  let cleanup = null;

  function mount(host, ctx) {
    let kind = 'deny';
    let status = null;
    let rows = [];
    let q = '';
    let total = 0;
    let degraded = null;
    let selected = new Set();
    let loading = false;
    const canWrite = ctx.state.session && ctx.state.session.role === 'admin';

    host.innerHTML = `<div class="card fade-up"><div class="card-body"><div class="empty"><div class="icon spin">${icon('refresh', 26)}</div><h4>读取防护名单…</h4></div></div></div>`;

    async function load() {
      if (loading) return;
      loading = true;
      try {
        const [st, list] = await Promise.all([
          ctx.api('/api/guard/status'),
          ctx.api('/api/guard/list?kind=' + kind + '&q=' + encodeURIComponent(q) + '&limit=500'),
        ]);
        status = st.data;
        rows = list.data.list || [];
        total = list.data.total;
        degraded = list.data.degraded ? { code: list.data.code, fixHint: list.data.fixHint } : null;
        selected.clear();
      } catch (e) {
        status = null;
        rows = [];
        total = 0;
        degraded = null;
        renderError(e);
        loading = false;
        return;
      }
      loading = false;
      render();
    }

    function renderError(e) {
      host.innerHTML = `<div class="card fade-up"><div class="card-body">${FB.empty('shield', '飞牛原生防护不可用', esc(e.message || '读取失败'))}
        <div class="row mt12"><button class="btn primary" id="gd-retry">${icon('refresh', 13)} 重试</button>
        <button class="btn ghost" id="gd-settings">${icon('settings', 13)} 检查 fnOS 连接</button></div></div></div>`;
      host.querySelector('#gd-retry').onclick = load;
      host.querySelector('#gd-settings').onclick = () => FB.go('settings');
    }

    function render() {
      const s = status || {};
      const enabled = s.enabled === true;
      const diff = s.backend === 'fnos' ? '原生 appcgi.ipblocker' : s.backend || '未知';
      const count = kind === 'deny' ? (s.deny ?? total) : (s.allow ?? total);
      host.innerHTML = `
        <div class="card fade-up" style="border-color:rgba(76,141,255,.28)">
          <div class="card-body" style="padding:18px 20px">
            <div class="row" style="gap:14px;align-items:flex-start">
              <div class="app-ico" style="width:42px;height:42px;background:linear-gradient(135deg,#4C8DFF,#22C55E)">${icon('shield', 20)}</div>
              <div style="flex:1;min-width:0">
                <div style="font-size:18px;font-weight:700">防护名单</div>
                <div class="dim small mt6">飞牛原生 IP 封禁与允许名单，写操作直接走本机 fnOS 私有接口；不修改 iptables，不改云端账号数据。</div>
                <div class="row wrap mt10">${badge(diff, 'info')}${s.status === 'degraded' ? badge('降级 · ' + (s.code || ''), 'bad') : ''}${degraded ? badge('名单读取降级 · ' + (degraded.code || ''), 'warn') : ''}${badge(enabled ? '自动封禁已开启' : '自动封禁已关闭', enabled ? 'ok' : 'warn')}${badge('deny ' + (s.deny ?? 0), 'mute')}${badge('allow ' + (s.allow ?? 0), 'mute')}</div>
                ${s.status === 'degraded' && s.fixHint ? `<div class="hint" style="color:var(--warn);margin-top:8px">${esc(s.fixHint)}</div>` : ''}
                ${degraded && degraded.fixHint && degraded.fixHint !== s.fixHint ? `<div class="hint" style="color:var(--warn);margin-top:8px">${esc(degraded.fixHint)}</div>` : ''}
              </div>
              <label class="switch" title="自动封禁"><input type="checkbox" id="gd-enabled" ${enabled ? 'checked' : ''} ${!canWrite ? 'disabled' : ''}/><i></i></label>
            </div>
          </div>
        </div>
        <div class="card mt16 fade-up">
          <div class="card-head"><div><div class="card-title">名单管理</div><div class="card-sub">单次最多 500 条，总量上限 5000；仅接受 IPv4 / CIDR，IPv6 会被明确拒绝</div></div>
            <div class="spacer" style="flex:1"></div><span class="dim tiny">当前 ${count} 条</span></div>
          <div class="toolbar">
            <div class="tabs" id="gd-tabs">
              <button class="tab ${kind === 'deny' ? 'active' : ''}" data-kind="deny">封禁名单 · ${s.deny ?? 0}</button>
              <button class="tab ${kind === 'allow' ? 'active' : ''}" data-kind="allow">允许名单 · ${s.allow ?? 0}</button>
            </div>
            <div class="spacer" style="flex:1"></div>
            <input id="gd-q" placeholder="搜索 IP / CIDR" value="${esc(q)}" style="width:190px" />
            <button class="btn sm primary" id="gd-add" ${!canWrite ? 'disabled' : ''}>${icon('plus', 12)} 批量新增</button>
            <button class="btn sm danger" id="gd-del" ${!canWrite || !selected.size ? 'disabled' : ''}>${icon('trash', 12)} 删除选中 ${selected.size ? '(' + selected.size + ')' : ''}</button>
          </div>
          <div class="table-wrap"><table class="tbl"><thead><tr>
            <th style="width:34px"><input type="checkbox" id="gd-all" ${rows.length && selected.size === rows.length ? 'checked' : ''} /></th>
            <th>IP / CIDR</th><th>类型</th><th>封禁开始</th><th>到期</th>
          </tr></thead><tbody id="gd-rows"></tbody></table></div>
          <div class="card-body dim tiny" id="gd-foot"></div>
        </div>`;

      host.querySelectorAll('#gd-tabs .tab').forEach((t) => t.onclick = () => { kind = t.dataset.kind; q = ''; load(); });
      host.querySelector('#gd-q').oninput = (e) => { q = e.target.value.trim(); clearTimeout(host._qt); host._qt = setTimeout(load, 350); };
      host.querySelector('#gd-enabled').onchange = async (e) => {
        try { await ctx.api('/api/guard/toggle', { method: 'POST', body: JSON.stringify({ enabled: e.target.checked }) }); FB.toast(e.target.checked ? '自动封禁已开启' : '自动封禁已关闭'); load(); }
        catch (err) { FB.toast(err.message, 'err'); e.target.checked = !e.target.checked; }
      };
      host.querySelector('#gd-add').onclick = addDrawer;
      host.querySelector('#gd-del').onclick = bulkDelete;
      host.querySelector('#gd-all').onchange = (e) => {
        selected = e.target.checked ? new Set(rows.map((r) => r.ip)) : new Set();
        render();
      };
      host.querySelectorAll('.gd-check').forEach((c) => c.onchange = () => {
        if (c.checked) selected.add(c.dataset.ip); else selected.delete(c.dataset.ip);
        render();
      });
      const tb = host.querySelector('#gd-rows');
      tb.innerHTML = rows.length ? rows.map((r) => `<tr>
        <td><input class="gd-check" type="checkbox" data-ip="${esc(r.ip)}" ${selected.has(r.ip) ? 'checked' : ''} /></td>
        <td><span class="mono">${esc(r.ip)}</span></td>
        <td>${badge(kind === 'deny' ? '封禁' : '允许', kind === 'deny' ? 'bad' : 'ok')}</td>
        <td class="dim tiny">${r.banBegin ? FB.dateTime(r.banBegin * 1000) : '—'}</td>
        <td class="dim tiny">${r.banEnd ? FB.dateTime(r.banEnd * 1000) : '永久'}</td>
      </tr>`).join('') : `<tr><td colspan="5">${degraded ? FB.empty('shield', '防护名单暂不可读', esc(degraded.fixHint || 'fnOS 原生 RPC 不可用；页面已降级，不会把未知当成空名单')) : FB.empty('shield', q ? '没有匹配的 IP' : '名单为空', q ? '换个关键词试试' : '点击「批量新增」粘贴多行 IP')}</td></tr>`;
      host.querySelector('#gd-foot').textContent = `显示 ${rows.length} / ${total} 条${q ? '（搜索：' + q + '）' : ''} · 单次批量 500 · 总量 5000`;
    }

    async function bulkDelete() {
      const list = [...selected];
      if (!list.length) return;
      const ok = await FB.confirm({
        title: '删除防护名单',
        text: `将从<b>${kind === 'deny' ? '封禁' : '允许'}名单</b>删除 <b>${list.length}</b> 条：<div class="code mt8" style="max-height:130px;overflow:auto">${list.slice(0, 40).map(esc).join('<br>')}${list.length > 40 ? '<br>…' : ''}</div>`,
        okText: '确认删除', danger: true,
      });
      if (!ok) return;
      try {
        const r = await ctx.api('/api/guard/batch', { method: 'POST', body: JSON.stringify({ kind, op: 'remove', list, dryRun: false }) });
        FB.toast(`已删除 ${r.data.changed} 条`, 'ok'); load();
      } catch (e) { FB.toast(e.message, 'err'); }
    }

    function addDrawer() {
      const dr = FB.drawer('批量新增 · ' + (kind === 'deny' ? '封禁名单' : '允许名单'), `
        <div class="small dim" style="line-height:1.7">每行一个 IPv4 或 CIDR；也支持逗号/空格分隔。先点「预演」查看会新增哪些，确认后再写入。IPv6 会被拒绝。</div>
        <label class="fld mt12"><span>IP / CIDR 列表</span><textarea id="gd-text" rows="10" placeholder="203.0.113.10&#10;198.51.100.0/24&#10;192.0.2.20"></textarea></label>
        <div class="row mt12" style="gap:8px"><button class="btn" id="gd-dry">${icon('search', 12)} 预演</button><button class="btn primary" id="gd-apply" disabled>${icon('check', 12)} 写入名单</button><div class="spacer" style="flex:1"></div><span class="dim tiny" id="gd-dry-info"></span></div>
        <div class="mt12" id="gd-result"></div>`, { wide: true, sub: 'dryRun 预演 → 确认写入 · 审计记录条数与样本' });
      const text = dr.body.querySelector('#gd-text');
      const apply = dr.body.querySelector('#gd-apply');
      const result = dr.body.querySelector('#gd-result');
      let preview = null;
      async function run(dry) {
        try {
          const r = await ctx.api('/api/guard/batch', { method: 'POST', body: JSON.stringify({ kind, op: 'add', list: text.value, dryRun: dry }) });
          preview = r.data;
          const invalid = (r.data.invalid || []).length;
          result.innerHTML = `<div class="card"><div class="card-body">
            <div class="row">${badge('合法 ' + r.data.valid.length, 'ok')}${badge('已存在/重复跳过 ' + Math.max(0, r.data.valid.length - (r.data.wouldChange || []).length), 'mute')}${invalid ? badge('非法 ' + invalid, 'bad') : ''}<div class="spacer" style="flex:1"></div><span class="dim tiny">${r.data.before} → ${r.data.after}</span></div>
            ${(r.data.wouldChange || []).length ? `<div class="code mt10" style="max-height:130px;overflow:auto">${r.data.wouldChange.slice(0, 60).map(esc).join('<br>')}${r.data.wouldChange.length > 60 ? '<br>…' : ''}</div>` : '<div class="dim small mt8">没有需要新增的条目（可能已存在）</div>'}
            ${invalid ? `<div class="small mt8" style="color:var(--danger)">${r.data.invalid.slice(0, 20).map((x) => esc(x.value + '：' + x.reason)).join('<br>')}</div>` : ''}
          </div></div>`;
          apply.disabled = dry || !r.data.wouldChange || !r.data.wouldChange.length;
        } catch (e) { result.innerHTML = FB.empty('warning', '预演失败', esc(e.message)); apply.disabled = true; }
      }
      dr.body.querySelector('#gd-dry').onclick = () => run(true);
      apply.onclick = async () => {
        if (!preview) return;
        try {
          const r = await ctx.api('/api/guard/batch', { method: 'POST', body: JSON.stringify({ kind, op: 'add', list: preview.wouldChange, dryRun: false }) });
          FB.toast(`已新增 ${r.data.changed} 条`, 'ok'); dr.close(); load();
        } catch (e) { FB.toast(e.message, 'err'); }
      };
    }

    load();
    const off = FB.onStream('change', (d) => { if (d.scope === 'guard') load(); });
    cleanup = () => off();
    return () => { if (cleanup) cleanup(); };
  }

  window.FNBOX_MODULES = window.FNBOX_MODULES || {};
  window.FNBOX_MODULES.guard = { mount };
})();
