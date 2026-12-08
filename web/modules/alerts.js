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
        </div>`;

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
            <div class="hint dim tiny mt10">每 30 秒巡检；同类 10 分钟去重。阈值 0 表示关闭该规则（全部规则一致）。告警会落审计并生成诊断 Job。通知 Webhook 在「设置 → 通知」中配置。</div>`;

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
            try { await ctx.api('/api/alerts/clear', { method: 'POST' }); load(); } catch (e) { FB.toast(e.message, 'err'); }
          });
        } catch (e) { host.querySelector('#al-events').innerHTML = FB.empty('warning', '读取失败', esc(e.message)); }
      }

      await load();
      this.refresh = load;
      const off = FB.onStream('change', () => { if (!document.hidden) load(); });
      return () => off();
    },
  };
})();
