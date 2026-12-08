(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;

  M.alerts = {
    async mount(host, ctx) {
      host.innerHTML = `
        <div class="grid g-1-2">
          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">阈值规则</div><div class="card-sub">每 30 秒巡检一次，10 分钟内同类不重复</div></div></div>
            <div class="card-body" id="al-rules"></div>
          </div>
          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">告警事件</div><div class="card-sub" id="al-sub"></div></div>
              <div class="spacer"></div>
              <button class="btn sm ghost" id="al-read">全部已读</button>
              <button class="btn sm ghost" id="al-clear">清空</button></div>
            <div class="card-body" id="al-events" style="max-height:520px;overflow:auto"></div>
          </div>
        </div>
        ${ctx.state?.session?.role === 'admin' ? `<div class="card fade-up mt16" id="alert-notify">
          <div class="card-head"><div><div class="card-title">通知路由</div><div class="card-sub">告警 Webhook、开关与静默时段 · 配置修改写审计</div></div><div class="spacer"></div><span class="badge info">管理员</span></div>
          <div class="card-body">
            <div class="grid g2" style="gap:14px">
              <div class="col" style="gap:10px">
                <label class="fld"><span>告警 Webhook（POST JSON）</span><input type="text" id="al-hook" placeholder="https&#58;//example.com/hooks/fnbox" /></label>
                <label class="switch"><input type="checkbox" id="al-hook-on" /><i></i> 触发告警时发送通知</label>
              </div>
              <div class="col" style="gap:10px">
                <div class="form-row"><label class="fld"><span>静默开始</span><input type="time" id="al-quiet-from" /></label><label class="fld"><span>静默结束</span><input type="time" id="al-quiet-to" /></label></div>
                <div class="hint dim tiny">静默时段内仍记录告警与诊断，只是不发送 Webhook；留空表示全天通知。</div>
              </div>
            </div>
            <div class="grid g2 mt12" style="gap:14px">
              <div class="fld"><span>通知级别</span><div class="row wrap" id="al-levels">
                <button type="button" class="badge info" data-level="bad" aria-pressed="true" style="cursor:pointer">严重</button>
                <button type="button" class="badge info" data-level="warn" aria-pressed="true" style="cursor:pointer">警告</button>
              </div></div>
              <div class="fld"><span>通知来源</span><div class="row wrap" id="al-sources">
                ${[['cpu','CPU'],['mem','内存'],['disk','存储'],['temp','温度'],['load','负载'],['net','网络'],['guard','防护'],['docker','Docker'],['task','任务']].map(([k,v]) => `<button type="button" class="badge info" data-source="${k}" aria-pressed="true" style="cursor:pointer">${v}</button>`).join('')}
              </div></div>
            </div>
            <div class="hint dim tiny mt10">级别与来源同时命中才发送；静默时段内仍记录告警与诊断。来源全部选中等于不过滤。</div>
            <div class="row mt12"><button class="btn primary sm" id="al-hook-save">${icon('check', 12)} 保存通知路由</button><button class="btn sm ghost" id="al-hook-test">${icon('play', 12)} 测试 Webhook</button><div class="spacer"></div><span class="dim tiny" id="al-hook-state">读取中…</span></div>
          </div>
        </div>` : ''}`;

      async function loadNotify() {
        const el = host.querySelector('#alert-notify');
        if (!el) return;
        try {
          const r = await ctx.api('/api/alerts/notify');
          const n = r.notify || {};
          el.querySelector('#al-hook').value = n.webhook || '';
          el.querySelector('#al-hook-on').checked = n.onAlert !== false;
          el.querySelector('#al-quiet-from').value = n.quietFrom || '';
          el.querySelector('#al-quiet-to').value = n.quietTo || '';
          const lv = Array.isArray(n.levels) && n.levels.length ? n.levels : ['bad', 'warn'];
          const sc = Array.isArray(n.sources) && n.sources.length ? n.sources : ['cpu','mem','disk','temp','load','net','guard','docker','task'];
          el.querySelectorAll('#al-levels [data-level]').forEach((b) => { const on = lv.includes(b.dataset.level); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.classList.toggle('info', on); b.classList.toggle('mute', !on); });
          el.querySelectorAll('#al-sources [data-source]').forEach((b) => { const on = sc.includes(b.dataset.source); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.classList.toggle('info', on); b.classList.toggle('mute', !on); });
          el.querySelector('#al-hook-state').textContent = n.webhook ? (n.onAlert === false ? '已配置但通知关闭' : `已配置 · ${lv.map((x) => x === 'bad' ? '严重' : '警告').join('/')} · ${sc.length} 个来源`) : '尚未配置';
        } catch (e) { el.querySelector('#al-hook-state').textContent = e.message; }
      }

      async function load() {
        try {
          const d = await ctx.api('/api/alerts');
          const rules = d.rules || {};
          host.querySelector('#al-sub').textContent = `${d.open ?? d.events.length} 条未恢复 · ${d.resolved ?? 0} 条已恢复 · ${d.unread} 条未读${d.unreadAll > d.unread ? `（另 ${d.unreadAll - d.unread} 条已恢复未读）` : ''}`;
          host.querySelector('#al-rules').innerHTML = `
            ${[['cpu','CPU 使用率','%'],['mem','内存使用率','%'],['swapPct','Swap 使用率','%'],['disk','存储使用率','%'],['temp','温度','°C'],['load','1 分钟负载（0 关闭）',''],['dropsDelta','网卡丢包增量/巡检',''],['guardDelta','封禁数增量/巡检',''],['images','Docker 镜像数量',''],['taskStaleHours','任务未执行时长','h']].map(([k, label, unit]) => `
              <label class="fld"><span>${label}${unit ? '（' + unit + '）' : ''}</span>
                <input type="number" class="js-rule" data-k="${k}" value="${rules[k] ?? 0}" min="0" max="${k === 'taskStaleHours' ? 8760 : k === 'images' ? 10000 : k === 'dropsDelta' || k === 'guardDelta' ? 100000 : 200}" /></label>`).join('')}
            <div class="row mt10"><button class="btn primary sm" id="al-save">${icon('check', 12)} 保存规则</button>
              <button class="btn sm ghost" id="al-preview">预演命中</button>
              <button class="btn sm ghost" id="al-run">立即巡检</button>
              <button class="btn sm ghost" id="al-test">发送测试告警</button></div>
            <div class="hint dim tiny mt10">每 30 秒巡检；同类 10 分钟去重。阈值 0 表示关闭该规则（全部规则一致）。告警会落审计并生成诊断 Job。通知 Webhook、级别、来源与静默时段在下方「通知路由」配置。</div>`;

          const ev = d.events || [];
          host.querySelector('#al-events').innerHTML = ev.length
            ? `<div class="timeline">${ev.map((e) => `<div class="tl-item" style="padding:12px 0" data-anchor="alert-${esc(e.id)}" id="alert-${esc(e.id)}">
                <div class="tl-dot ${FB.levelClass(e.level)}"></div>
                <div class="grow"><div class="row" style="gap:8px">
                  <span class="small" ${e.read ? 'style="color:var(--muted)"' : ''}>${esc(e.message)}</span>
                  <div class="spacer" style="flex:1"></div>
                  ${e.state === 'resolved' ? badge('已恢复', 'ok') : badge(e.read ? '已读' : '未读', e.read ? 'mute' : 'info')}</div>
                  <div class="s dim tiny">${FB.dateTime(e.at)} · ${FB.ago(e.at)}${e.threshold !== undefined ? ` · 阈值 ${e.threshold}${e.unit || ''}` : ''}${e.peak !== undefined ? ` · 峰值 ${e.peak}${e.unit || ''}` : ''}${e.resolvedAt ? ` · 恢复于 ${FB.dateTime(e.resolvedAt)}` : ''}</div>
                  ${e.diagnostics === 'pending' ? '<div class="s tiny" style="color:var(--muted)">诊断快照生成中…</div>' : e.diagnostics?.status === 'ready' ? `<div class="s tiny" style="color:var(--muted)">诊断：${e.diagnostics.sites.length} 站点 · ${e.diagnostics.topUris.length} URI · ${e.diagnostics.auditRefs.length} 审计 · <a class="dim" href="#/audit">查看审计</a></div>` : ''}</div></div>`).join('')}</div>`
            : FB.empty('shield', d.configured ? '规则已配置，最近未触发' : '尚未配置告警规则', d.configured ? `已启用 ${Object.keys(rules).length} 项阈值；未触发不代表系统健康，最近巡检 ${d.lastEvaluatedAt ? FB.dateTime(d.lastEvaluatedAt) : '尚未执行'}` : '空态只表示没有规则，不代表系统健康；请设置阈值并预演命中');

          host.querySelector('#al-save').addEventListener('click', async () => {
            const body = {};
            host.querySelectorAll('.js-rule').forEach((i) => { body[i.dataset.k] = Number(i.value); });
            try { await ctx.api('/api/alerts/rules', { method: 'POST', body: JSON.stringify(body) }); FB.toast('规则已保存'); load(); }
            catch (e) { FB.toast(e.message, 'err'); }
          });
          host.querySelector('#al-preview').addEventListener('click', async () => {
            const rulesBody = {};
            host.querySelectorAll('.js-rule').forEach((i) => { rulesBody[i.dataset.k] = Number(i.value); });
            try {
              const r = await ctx.api('/api/alerts/preview', { method: 'POST', body: JSON.stringify({ rules: rulesBody }) });
              FB.toast(r.wouldFire.length ? `预演命中 ${r.wouldFire.length} 项：${r.wouldFire.map((x) => x.key).join('、')}` : '预演未命中；当前指标均低于阈值');
            } catch (e) { FB.toast(e.message, 'err'); }
          });
          host.querySelector('#al-run').addEventListener('click', async () => {
            try { const r = await ctx.api('/api/alerts/evaluate', { method: 'POST', body: JSON.stringify({ force: true }) }); FB.toast(r.fire.length ? `已触发 ${r.fire.length} 项` : '本次巡检未命中'); load(); } catch (e) { FB.toast(e.message, 'err'); }
          });
          host.querySelector('#al-test').addEventListener('click', async () => {
            try { await ctx.api('/api/alerts/test', { method: 'POST', body: '{}' }); load(); setTimeout(load, 1500); } catch (e) { FB.toast(e.message, 'err'); }
          });
          host.querySelector('#al-read').addEventListener('click', async () => {
            try { const r = await ctx.api('/api/alerts/ack', { method: 'POST', body: JSON.stringify({ all: true }) }); FB.toast(`已标记 ${r.changed} 条已读`); load(); } catch (e) { FB.toast(e.message, 'err'); }
          });
          host.querySelector('#al-clear').addEventListener('click', async () => {
            const ok = await FB.confirm({ title: '清空告警', text: '所有告警记录将被删除。', okText: '清空' });
            if (!ok) return;
            try { await ctx.api('/api/alerts/clear', { method: 'POST', body: JSON.stringify({ confirm: 'CLEAR_ALERTS' }) }); load(); } catch (e) { FB.toast(e.message, 'err'); }
          });
          host.querySelector('#al-hook-save').onclick = async () => {
            const el = host.querySelector('#alert-notify');
            const levels = [...el.querySelectorAll('#al-levels [aria-pressed="true"]')].map((b) => b.dataset.level);
            const sources = [...el.querySelectorAll('#al-sources [aria-pressed="true"]')].map((b) => b.dataset.source);
            if (!levels.length) { FB.toast('至少选择一个通知级别', 'warn'); return; }
            if (!sources.length) { FB.toast('至少选择一个通知来源', 'warn'); return; }
            try {
              await ctx.api('/api/alerts/notify', { method: 'POST', body: JSON.stringify({
                webhook: el.querySelector('#al-hook').value.trim(),
                onAlert: el.querySelector('#al-hook-on').checked,
                quietFrom: el.querySelector('#al-quiet-from').value,
                quietTo: el.querySelector('#al-quiet-to').value,
                levels, sources,
              }) });
              FB.toast('通知路由已保存', 'ok');
              await loadNotify();
            } catch (e) { FB.toast(e.message, 'err'); }
          };
          host.querySelector('#al-hook-test').onclick = async () => {
            const b = host.querySelector('#al-hook-test');
            b.disabled = true;
            try {
              const r = await ctx.api('/api/access/webhook/test', { method: 'POST', body: '{}' });
              FB.toast(r.success ? `Webhook 测试成功 · HTTP ${r.status}` : `Webhook 测试失败：${r.error || 'HTTP ' + r.status}`, r.success ? 'ok' : 'err', 6000);
            } catch (e) { FB.toast(e.message, 'err', 6000); }
            finally { b.disabled = false; }
          };
        } catch (e) { host.querySelector('#al-events').innerHTML = FB.empty('warning', '读取失败', esc(e.message)); }
      }

      host.querySelectorAll('#alert-notify [data-level], #alert-notify [data-source]').forEach((b) => {
        b.addEventListener('click', () => {
          const on = b.getAttribute('aria-pressed') !== 'true';
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
          b.classList.toggle('info', on); b.classList.toggle('mute', !on);
        });
      });
      await load();
      await loadNotify();
      this.refresh = load;
      const off = FB.onStream('change', () => { if (!document.hidden) load(); });
      return () => off();
    },
  };
})();
