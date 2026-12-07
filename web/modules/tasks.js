(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;

  const PRESETS = [
    ['每天 03:00', '0 3 * * *'],
    ['每小时', '0 * * * *'],
    ['每 10 分钟', '*/10 * * * *'],
    ['每周日 04:00', '0 4 * * 0'],
  ];

  M.tasks = {
    async mount(host, ctx) {
      let timer = null;

      host.innerHTML = `
        <div class="card fade-up">
          <div class="toolbar">
            <div class="card-title">计划任务</div>
            <div class="spacer"></div>
            <span class="dim tiny" id="tk-count"></span>
            <button class="btn primary sm" id="tk-add">${icon('plus', 13)} 新建任务</button>
            <button class="btn sm ghost" id="tk-refresh">${icon('refresh', 13)}</button>
          </div>
          <div class="table-wrap"><table class="tbl"><thead><tr>
            <th>任务</th><th>表达式</th><th>下次执行</th><th>上次结果</th><th>状态</th><th></th>
          </tr></thead><tbody id="tk-body"></tbody></table></div>
        </div>
        <div class="card mt16 fade-up">
          <div class="card-head"><div class="card-title">执行输出</div><div class="spacer"></div><span class="dim tiny">最近一次运行</span></div>
          <pre class="code" id="tk-out" style="max-height:280px">选择任务查看输出…</pre>
        </div>`;

      async function load() {
        try {
          const d = await ctx.api('/api/tasks');
          const tasks = d.tasks || [];
          host.querySelector('#tk-count').textContent = `${tasks.length} 个任务 · ${tasks.filter((t) => t.enabled).length} 启用`;
          host.querySelector('#tk-body').innerHTML = tasks.map((t) => `<tr>
            <td><b>${esc(t.name)}</b><div class="dim tiny mono">${esc(t.command)}</div></td>
            <td class="mono">${esc(t.expr)}<div class="dim tiny">${esc(t.describe || '')}</div></td>
            <td>${t.enabled && t.nextAt ? FB.dateTime(t.nextAt) : '<span class="dim">已停用</span>'}</td>
            <td>${t.lastStatus ? badge(t.lastStatus === 'success' ? '成功' : t.lastStatus === 'failed' ? '失败' : '运行中', t.lastStatus === 'success' ? 'ok' : t.lastStatus === 'failed' ? 'bad' : 'warn') : '<span class="dim">—</span>'}</td>
            <td><label class="switch"><input type="checkbox" class="js-toggle" data-id="${t.id}" ${t.enabled ? 'checked' : ''}/><i></i></label></td>
            <td class="right nowrap">
              <button class="btn sm ghost js-run" data-id="${t.id}" title="立即运行">${icon('play', 12)}</button>
              <button class="btn sm ghost js-edit" data-id="${t.id}" title="编辑">${icon('settings', 12)}</button>
              <button class="btn sm ghost js-del" data-id="${t.id}" style="color:#ffb0b0" title="删除">${icon('trash', 12)}</button>
            </td></tr>`).join('') || `<tr><td colspan="6">${FB.empty('tasks', '还没有计划任务', '新建任务，按 cron 表达式定时执行命令')}</td></tr>`;

          host.querySelectorAll('.js-toggle').forEach((c) => c.addEventListener('change', async () => {
            try { await ctx.api('/api/tasks/' + c.dataset.id, { method: 'PATCH', body: JSON.stringify({ enabled: c.checked }) }); load(); }
            catch (e) { FB.toast(FB.errorText(e), 'err'); c.checked = !c.checked; }
          }));
          host.querySelectorAll('.js-run').forEach((b) => b.addEventListener('click', async () => {
            try { await ctx.api('/api/tasks/' + b.dataset.id + '/run', { method: 'POST' }); FB.toast('已触发'); setTimeout(load, 800); }
            catch (e) { FB.toast(FB.errorText(e), 'err'); }
          }));
          host.querySelectorAll('.js-del').forEach((b) => b.addEventListener('click', async () => {
            const ok = await FB.confirm({ title: '删除任务', text: '删除后不可恢复。', okText: '删除' });
            if (!ok) return;
            try { await ctx.api('/api/tasks/' + b.dataset.id, { method: 'DELETE' }); load(); } catch (e) { FB.toast(FB.errorText(e), 'err'); }
          }));
          host.querySelectorAll('.js-edit').forEach((b) => b.addEventListener('click', () => {
            const t = tasks.find((x) => x.id === b.dataset.id);
            host.querySelector('#tk-out').textContent = t.lastOutput || '(尚未执行)';
            openForm(t);
          }));
        } catch (e) { host.querySelector('#tk-body').innerHTML = `<tr><td colspan="6" class="dim">${esc(FB.errorText(e))}</td></tr>`; }
      }

      function openForm(t) {
        const m = FB.modal({
          title: t ? '编辑任务' : '新建计划任务',
          body: `
            <label class="fld"><span>任务名称</span><input type="text" id="tk-name" value="${esc(t ? t.name : '')}" placeholder="如：每日清理缓存" /></label>
            <label class="fld"><span>Cron 表达式（分 时 日 月 周）</span><input type="text" id="tk-expr" value="${esc(t ? t.expr : '0 3 * * *')}" class="mono" /></label>
            <div class="row wrap mb10" style="gap:6px">${PRESETS.map(([n, e]) => `<button class="btn sm ghost js-preset" data-e="${e}">${n}</button>`).join('')}</div>
            <label class="fld"><span>执行命令（/bin/sh -c）</span><textarea id="tk-cmd" class="mono" placeholder="如：docker image prune -f">${esc(t ? t.command : '')}</textarea></label>
            <div class="hint dim tiny">命令以应用用户身份执行，仅能访问授权目录与自身进程权限。</div>`,
          okText: t ? '保存' : '创建',
          onOk: async (box) => {
            const name = box.querySelector('#tk-name').value.trim();
            const expr = box.querySelector('#tk-expr').value.trim();
            const command = box.querySelector('#tk-cmd').value.trim();
            if (!command) { FB.toast('请填写命令', 'err'); return false; }
            if (t) await ctx.api('/api/tasks/' + t.id, { method: 'PATCH', body: JSON.stringify({ name, expr, command }) });
            else await ctx.api('/api/tasks', { method: 'POST', body: JSON.stringify({ name, expr, command }) });
            FB.toast('已保存'); load(); return true;
          },
        });
        m.box.querySelectorAll('.js-preset').forEach((b) => b.addEventListener('click', () => { m.box.querySelector('#tk-expr').value = b.dataset.e; }));
      }

      host.querySelector('#tk-add').addEventListener('click', () => openForm(null));
      host.querySelector('#tk-refresh').addEventListener('click', load);
      await load();
      this.refresh = load;
      const off = FB.onStream('change', () => { if (!document.hidden) load(); });
      return () => off();
    },
  };
})();
