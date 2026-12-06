(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc, bytes } = FB;

  M.backups = {
    async mount(host, ctx) {
      let timer = null;
      let roots = [];

      host.innerHTML = `
        <div class="grid g4" id="bk-stats"></div>
        <div class="card mt16 fade-up">
          <div class="toolbar">
            <div class="card-title">备份任务</div><div class="spacer"></div>
            <button class="btn primary sm" id="bk-add">${icon('plus', 13)} 新建任务</button>
            <button class="btn sm ghost" id="bk-refresh">${icon('refresh', 13)}</button>
          </div>
          <div class="table-wrap"><table class="tbl"><thead><tr>
            <th>任务</th><th>源</th><th>目标</th><th>状态</th><th>上次运行</th><th></th>
          </tr></thead><tbody id="bk-body"></tbody></table></div>
        </div>
        <div class="grid g2 mt16">
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">执行历史</div></div>
            <div class="card-body" id="bk-history"></div>
          </div>
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">说明</div></div>
            <div class="card-body small" style="line-height:1.8;color:var(--muted)">
              备份使用 <b>rsync -a</b> 增量同步，源与目标都必须位于授权目录内。<br>
              勾选「镜像删除」会加 <code>--delete</code>，目标端多余文件将被删除，请谨慎。<br>
              rsync 不在此环境时按钮会提示。建议目标指向另一个卷或外接盘。
            </div>
          </div>
        </div>`;

      async function load() {
        try {
          const d = await ctx.api('/api/backups');
          roots = d.roots || [];
          const jobs = d.jobs || [];
          host.querySelector('#bk-stats').innerHTML = [
            ['任务数', jobs.length, 'backup', 'rsync 同步'],
            ['运行中', jobs.filter((j) => j.status === 'running').length, 'refresh', '实时状态'],
            ['成功', jobs.filter((j) => j.status === 'success').length, 'check', '上次执行'],
            ['失败', jobs.filter((j) => j.status === 'failed').length, 'warning', '需关注'],
          ].map(([l, v, ic, f]) => `<div class="card stat fade-up"><div class="stat-top"><span class="ico">${icon(ic, 15)}</span>${l}</div>
            <div class="stat-value" style="font-size:26px">${v}</div><div class="stat-foot">${esc(f)}</div></div>`).join('');

          host.querySelector('#bk-body').innerHTML = jobs.map((j) => `<tr>
            <td><b>${esc(j.name)}</b>${j.delete ? ' ' + badge('镜像删除', 'warn') : ''}</td>
            <td class="mono dim">${esc(j.source)}</td>
            <td class="mono dim">${esc(j.dest)}</td>
            <td>${badge(j.status, j.status === 'success' ? 'ok' : j.status === 'failed' ? 'bad' : j.status === 'running' ? 'warn' : 'mute')}</td>
            <td class="dim">${j.lastRun ? FB.ago(j.lastRun) : '—'}</td>
            <td class="right nowrap">
              <button class="btn sm ghost js-run" data-id="${j.id}" ${j.status === 'running' ? 'disabled' : ''}>${icon('play', 12)} 运行</button>
              <button class="btn sm ghost js-log" data-id="${j.id}">${icon('terminal', 12)}</button>
              <button class="btn sm ghost js-del" data-id="${j.id}" style="color:#ffb0b0">${icon('trash', 12)}</button>
            </td></tr>`).join('') || `<tr><td colspan="6">${FB.empty('backup', '还没有备份任务', '新建 rsync 任务，把重要目录同步到另一个卷')}</td></tr>`;

          host.querySelector('#bk-history').innerHTML = (d.history || []).slice(0, 12).length
            ? `<div class="timeline">${d.history.slice(0, 12).map((h) => `<div class="tl-item"><div class="tl-dot ${h.ok ? 'ok' : 'bad'}"></div>
                <div class="grow"><div class="t small">${esc(h.name)}</div><div class="s dim tiny">${FB.dateTime(h.at)} · ${h.ok ? '成功' : '失败'}</div></div></div>`).join('')}</div>`
            : '<div class="dim small">暂无执行记录</div>';

          host.querySelectorAll('.js-run').forEach((b) => b.addEventListener('click', async () => {
            try { await ctx.api('/api/backups/' + b.dataset.id + '/run', { method: 'POST' }); FB.toast('已开始执行'); load(); }
            catch (e) { FB.toast(e.message, 'err'); }
          }));
          host.querySelectorAll('.js-log').forEach((b) => b.addEventListener('click', async () => {
            const dr = FB.drawer('备份输出', '<div class="dim small">读取中…</div>', { wide: true });
            try { const r = await ctx.api('/api/backups/' + b.dataset.id + '/log'); dr.body.innerHTML = `<pre class="code log">${esc(r.output || '(无输出)')}</pre>`; }
            catch (e) { dr.body.innerHTML = FB.empty('warning', '读取失败', esc(e.message)); }
          }));
          host.querySelectorAll('.js-del').forEach((b) => b.addEventListener('click', async () => {
            const ok = await FB.confirm({ title: '删除备份任务', text: '仅删除任务记录，不影响已同步文件。', okText: '删除' });
            if (!ok) return;
            try { await ctx.api('/api/backups/' + b.dataset.id, { method: 'DELETE' }); load(); } catch (e) { FB.toast(e.message, 'err'); }
          }));
        } catch (e) { host.querySelector('#bk-body').innerHTML = `<tr><td colspan="6" class="dim">${esc(e.message)}</td></tr>`; }
      }

      host.querySelector('#bk-add').addEventListener('click', () => {
        FB.modal({
          title: '新建备份任务',
          body: `
            <label class="fld"><span>任务名称</span><input type="text" id="bk-name" placeholder="如：照片备份" /></label>
            <label class="fld"><span>源目录</span><input type="text" id="bk-src" placeholder="/vol1/1000/photos" list="bk-roots" /></label>
            <label class="fld"><span>目标目录</span><input type="text" id="bk-dst" placeholder="/vol2/backup/photos" list="bk-roots" /></label>
            <datalist id="bk-roots">${roots.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
            <label class="fld"><span>排除规则（可选）</span><input type="text" id="bk-ex" placeholder="如：*.tmp 或 node_modules" /></label>
            <label class="switch" style="margin-bottom:12px"><input type="checkbox" id="bk-del" /><i></i> 镜像删除（--delete，危险）</label>
            <div class="hint dim tiny">路径必须在授权目录内：${esc(roots.join('、') || '（当前无授权目录）')}</div>`,
          okText: '创建',
          onOk: async (box) => {
            const body = {
              name: box.querySelector('#bk-name').value.trim(),
              source: box.querySelector('#bk-src').value.trim(),
              dest: box.querySelector('#bk-dst').value.trim(),
              exclude: box.querySelector('#bk-ex').value.trim(),
              delete: box.querySelector('#bk-del').checked,
            };
            if (!body.source || !body.dest) { FB.toast('请填写源与目标', 'err'); return false; }
            await ctx.api('/api/backups', { method: 'POST', body: JSON.stringify(body) });
            FB.toast('任务已创建'); load(); return true;
          },
        });
      });
      host.querySelector('#bk-refresh').addEventListener('click', load);

      await load();
      this.refresh = load;
      timer = setInterval(() => { if (!document.hidden) load(); }, 5000);
      return () => clearInterval(timer);
    },
  };
})();
