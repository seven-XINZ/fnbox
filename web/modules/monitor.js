(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, bytes, dur, pct, badge, esc, meterClass } = FB;

  M.monitor = {
    async mount(host, ctx) {
      let sort = 'cpu';
      let limit = 30;
      let timer = null;

      host.innerHTML = `
        <div class="grid g4" id="m-stats"></div>
        <div class="grid g-2-1 mt16">
          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">CPU / 内存趋势</div><div class="card-sub">每 2 秒采样，保留最近 2 分钟</div></div>
              <div class="spacer"></div><div class="legend"><span><i style="background:#4f8cff"></i>CPU</span><span><i style="background:#22d3ee"></i>内存</span></div></div>
            <div class="card-body" id="big-chart"></div>
          </div>
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">CPU 时间构成</div></div>
            <div class="card-body" id="cpu-break"></div>
          </div>
        </div>
        <div class="grid g2 mt16">
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">进程</div><div class="spacer"></div>
              <div class="tabs" id="proc-tabs"><button class="tab active" data-sort="cpu">按 CPU</button><button class="tab" data-sort="mem">按内存</button></div></div>
            <div class="table-wrap"><table class="tbl"><thead><tr><th>PID</th><th>进程</th><th class="right">CPU</th><th class="right">内存</th><th>状态</th><th></th></tr></thead><tbody id="proc-body"></tbody></table></div>
          </div>
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">磁盘 IO</div><div class="spacer"></div><span class="dim tiny" id="io-at"></span></div>
            <div class="card-body" id="io-body"></div>
          </div>
        </div>`;

      const chart = (points) => {
        if (!points || points.length < 2) return '<div class="dim small">采样中…</div>';
        const w = 700, h = 210, pad = 10;
        const x = (i) => (pad + (i * (w - pad * 2)) / (points.length - 1)).toFixed(1);
        const y = (v) => (h - pad - (Math.max(0, Math.min(100, v)) / 100) * (h - pad * 2)).toFixed(1);
        const pl = (arr, color) => `<polyline points="${arr.map((v, i) => `${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="1.9" stroke-linejoin="round"/>`;
        const ar = (arr, color) => `<polygon points="${pad},${h - pad} ${arr.map((v, i) => `${x(i)},${y(v)}`).join(' ')} ${w - pad},${h - pad}" fill="${color}"/>`;
        const grid = [25, 50, 75].map((g) => `<line x1="${pad}" x2="${w - pad}" y1="${y(g)}" y2="${y(g)}" stroke="rgba(148,172,214,.09)" stroke-dasharray="3 4"/>`).join('');
        return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none">${grid}
          ${ar(points.map((p) => p.cpuPct), 'rgba(79,140,255,.10)')}${pl(points.map((p) => p.cpuPct), '#4f8cff')}
          ${ar(points.map((p) => p.memPct), 'rgba(34,211,238,.07)')}${pl(points.map((p) => p.memPct), '#22d3ee')}</svg>`;
      };

      async function loadMetrics() {
        const m = await ctx.api('/api/metrics');
        const s = m;
        host.querySelector('#m-stats').innerHTML = [
          stat('CPU', `${m.cpu.pct}<small>%</small>`, `${icon('monitor', 14)}`, `用户 ${m.cpu.userPct}% · 系统 ${m.cpu.sysPct}% · 等待 ${m.cpu.iowaitPct}%`, m.cpu.pct),
          stat('内存', `${bytes(m.mem.used)}<small> / ${bytes(m.mem.total)}</small>`, `${icon('cpu', 14)}`, `可用 ${bytes(m.mem.available)} · 缓存 ${bytes(m.mem.cached)}`, m.mem.pct),
          stat('负载', `${m.load.one}<small> / ${m.load.five} / ${m.load.fifteen}</small>`, `${icon('clock', 14)}`, `运行进程 ${(m.load.procs || '').split('/')[0] || '-'}`, 0),
          stat('温度', m.temps && m.temps.length ? `${m.temps[0].celsius}<small>°C</small>` : `—`, `${icon('shield', 14)}`, m.temps && m.temps.length ? esc(m.temps[0].name) : '无传感器', m.temps && m.temps.length ? m.temps[0].celsius : 0),
        ].join('');
        host.querySelector('#big-chart').innerHTML = chart(m.history);
        host.querySelector('#cpu-break').innerHTML = [
          FB.bar('用户态', m.cpu.userPct, 100, m.cpu.userPct + '%'),
          FB.bar('内核态', m.cpu.sysPct, 100, m.cpu.sysPct + '%'),
          FB.bar('IO 等待', m.cpu.iowaitPct, 100, m.cpu.iowaitPct + '%'),
          FB.bar('空闲', Math.max(0, 100 - m.cpu.pct - m.cpu.iowaitPct), 100, ''),
        ].join('') + `<div class="row mt10" style="gap:8px">${(m.temps || []).slice(0, 3).map((t) => badge(`${t.name} ${t.celsius}°C`, t.celsius > 70 ? 'warn' : 'mute')).join('')}</div>`;
      }

      function stat(label, value, ico, foot, p) {
        return `<div class="card stat fade-up"><div class="stat-top"><span class="ico">${ico}</span>${label}</div>
          <div class="stat-value">${value}</div><div class="stat-foot">${esc(foot)}</div>
          ${p > 0 ? `<div class="meter ${meterClass(p)}"><i style="width:${pct(p)}%"></i></div>` : ''}</div>`;
      }

      async function loadProcs() {
        try {
          const d = await ctx.api(`/api/processes?sort=${sort}&limit=${limit}`);
          const rows = d.list.map((p) => `<tr>
            <td class="mono">${p.pid}</td>
            <td>${esc(p.name)}</td>
            <td class="num">${p.cpu}%</td>
            <td class="num">${bytes(p.mem)}</td>
            <td>${badge(p.state === 'R' ? '运行' : p.state === 'S' ? '睡眠' : p.state, p.state === 'R' ? 'ok' : 'mute')}</td>
            <td class="right"><button class="btn sm ghost js-kill" data-pid="${p.pid}" data-name="${esc(p.name)}" title="结束进程">${icon('stop', 12)}</button></td>
          </tr>`).join('');
          host.querySelector('#proc-body').innerHTML = rows || `<tr><td colspan="6">${FB.empty('cpu', '无进程数据', '')}</td></tr>`;
          host.querySelectorAll('.js-kill').forEach((b) => b.addEventListener('click', async () => {
            const ok = await FB.confirm({ title: '结束进程', text: `确定结束 <b>${b.dataset.name}</b> (pid ${b.dataset.pid})？<br><span class="dim">root 运行下可结束系统进程，但仍受保护名单与审计约束。</span>`, okText: '结束' });
            if (!ok) return;
            try { await ctx.api('/api/processes/kill', { method: 'POST', body: JSON.stringify({ pid: Number(b.dataset.pid) }) }); FB.toast('已发送结束信号'); loadProcs(); }
            catch (e) { FB.toast(e.message, 'err'); }
          }));
        } catch (e) { host.querySelector('#proc-body').innerHTML = `<tr><td colspan="6" class="dim">${esc(e.message)}</td></tr>`; }
      }

      async function loadIo() {
        try {
          const d = await ctx.api('/api/monitor/io');
          host.querySelector('#io-at').textContent = '实时';
          host.querySelector('#io-body').innerHTML = d.disks.length
            ? d.disks.map((x) => `<div class="list-item"><span class="avatar">${icon('storage', 14)}</span>
                <div class="grow"><div class="t mono">${esc(x.name)}</div><div class="s">读 ${FB.rate(x.readRate)} · 写 ${FB.rate(x.writeRate)}</div></div></div>`).join('')
            : FB.empty('storage', '无块设备统计', '虚拟化环境可能不提供 diskstats');
        } catch (e) { host.querySelector('#io-body').innerHTML = `<div class="dim small">${esc(e.message)}</div>`; }
      }

      host.querySelectorAll('#proc-tabs .tab').forEach((t) => t.addEventListener('click', () => {
        host.querySelectorAll('#proc-tabs .tab').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        sort = t.dataset.sort;
        loadProcs();
      }));

      await loadMetrics();
      await Promise.all([loadProcs(), loadIo()]);
      this.refresh = async () => { await Promise.all([loadMetrics(), loadProcs(), loadIo()]); };
      const off = FB.onStream('metrics', () => { if (!document.hidden) { loadMetrics(); loadProcs(); loadIo(); } });
      return () => off();
    },
  };
})();
