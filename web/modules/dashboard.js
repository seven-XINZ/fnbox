(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, bytes, dur, pct, meterClass, badge, sparkline, donut, esc } = FB;

  function statCard(id, opts) {
    return `<div class="card stat fade-up" id="${id}">
      <div class="stat-top"><span class="ico">${icon(opts.icon, 15)}</span><span>${esc(opts.label)}</span>
        <span style="margin-left:auto" class="js-badge"></span></div>
      <div class="stat-value js-value">-</div>
      <div class="stat-foot js-foot">-</div>
      <div class="meter js-meter"><i style="width:0%"></i></div>
    </div>`;
  }

  function dualChart(points, w, h) {
    if (!points || points.length < 2) return `<div class="empty"><p>采样中…</p></div>`;
    const pad = 8;
    const cpu = points.map((p) => p.cpuPct);
    const mem = points.map((p) => p.memPct);
    const max = 100;
    const x = (i) => (pad + (i * (w - pad * 2)) / (points.length - 1)).toFixed(1);
    const y = (v) => (h - pad - (Math.max(0, Math.min(100, v)) / max) * (h - pad * 2)).toFixed(1);
    const line = (arr, color) =>
      `<polyline points="${arr.map((v, i) => `${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>`;
    const area = (arr, color) =>
      `<polygon points="${pad},${h - pad} ${arr.map((v, i) => `${x(i)},${y(v)}`).join(' ')} ${w - pad},${h - pad}" fill="${color}"/>`;
    const grid = [25, 50, 75].map((g) => `<line x1="${pad}" x2="${w - pad}" y1="${y(g)}" y2="${y(g)}" stroke="rgba(148,172,214,.08)"/>`).join('');
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" class="chart">
      ${grid}
      ${area(cpu, 'rgba(79,140,255,.10)')}
      ${line(cpu, '#4f8cff')}
      ${line(mem, '#22d3ee')}
    </svg>`;
  }

  M.dashboard = {
    onDash(d) {
      if (!this.root) return;
      const r = this.root;
      const m = d.metrics;
      // CPU
      const cpu = pct(m.cpu.pct);
      r.querySelector('#s-cpu .js-value').innerHTML = `${cpu}<small>%</small>`;
      r.querySelector('#s-cpu .js-badge').innerHTML = badge(`iowait ${m.cpu.iowaitPct}%`, 'mute');
      r.querySelector('#s-cpu .js-foot').textContent = `${d.system.cores} 核 · 负载 ${m.load.one}`;
      setMeter(r.querySelector('#s-cpu'), cpu);
      // 内存
      const mem = m.mem;
      r.querySelector('#s-mem .js-value').innerHTML = `${bytes(mem.used)}<small> / ${bytes(mem.total)}</small>`;
      r.querySelector('#s-mem .js-badge').innerHTML = badge(`${mem.pct}%`, meterClass(mem.pct));
      r.querySelector('#s-mem .js-foot').textContent = `可用 ${bytes(mem.available)}${mem.swapTotal ? ' · Swap ' + mem.swapPct + '%' : ''}`;
      setMeter(r.querySelector('#s-mem'), mem.pct);
      // 存储
      const vols = d.volumes || [];
      const big = vols.filter((v) => v.total > 1024 ** 3).sort((a, b) => b.total - a.total)[0] || vols[0];
      r.querySelector('#s-disk .js-value').innerHTML = big ? `${bytes(big.used)}<small> / ${bytes(big.total)}</small>` : `-`;
      r.querySelector('#s-disk .js-badge').innerHTML = big ? badge(big.pct + '%', meterClass(big.pct)) : badge('无卷', 'mute');
      r.querySelector('#s-disk .js-foot').textContent = big ? `${big.mount} · ${vols.length} 个卷` : '未发现存储卷';
      setMeter(r.querySelector('#s-disk'), big ? big.pct : 0);
      // 容器
      const dk = d.docker || {};
      r.querySelector('#s-docker .js-value').innerHTML = dk.available ? `${dk.running}<small> / ${dk.containers}</small>` : `-`;
      r.querySelector('#s-docker .js-badge').innerHTML = badge(dk.available ? `镜像 ${dk.images}` : '未启用', dk.available ? 'info' : 'mute');
      r.querySelector('#s-docker .js-foot').textContent = dk.available ? `Docker ${dk.version} · 停止 ${dk.stopped}` : '未检测到 Docker 守护进程';
      setMeter(r.querySelector('#s-docker'), dk.containers ? (dk.running / dk.containers) * 100 : 0);
      if (this.paintRings) this.paintRings(d);
    },

    ring(id, label, value, pct, color, path, anchor) {
      const p = Math.max(0, Math.min(100, Number(pct) || 0));
      const r = 40; const c = 2 * Math.PI * r;
      const dash = c * p / 100;
      return `<button class="ring-cell" data-goto="${esc(path)}" data-anchor="${esc(anchor)}" title="${esc(label)} ${p}%">
        <svg class="ring-svg" viewBox="0 0 96 96" aria-hidden="true"><circle class="track" cx="48" cy="48" r="${r}"/><circle class="val" cx="48" cy="48" r="${r}" stroke="${esc(color)}" stroke-dasharray="${dash.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 48 48)"/><text x="48" y="56" text-anchor="middle">${p}%</text></svg>
        <span style="min-width:0"><span class="ring-name">${esc(label)}</span><div class="ring-value">${esc(value)}</div></span></button>`;
    },

    paintRings(d) {
      const el = this.root && this.root.querySelector('#ring-grid');
      if (!el || !d) return;
      const cpu = d.metrics?.cpu?.pct || 0;
      const mem = d.metrics?.mem?.pct || 0;
      const disk = d.metrics?.disk?.pct || 0;
      const load = d.metrics?.load?.pct || d.metrics?.load?.one || 0;
      const vol = (d.volumes && d.volumes[0]) ? Math.round(((d.volumes[0].used || 0) / Math.max(1, d.volumes[0].total || 1)) * 100) : 0;
      const ctr = d.docker?.containers ? Math.round((d.docker.running / d.docker.containers) * 100) : 0;
      el.innerHTML = [
        this.ring('cpu', 'CPU', cpu + '%', cpu, 'var(--accent)', '/monitor', 'cpu'),
        this.ring('mem', '内存', (d.metrics?.mem?.usedText || '') || mem + '%', mem, '#22d3ee', '/monitor', 'mem'),
        this.ring('disk', '磁盘', (d.metrics?.disk?.usedText || '') || disk + '%', disk, '#f59e0b', '/storage', 'vol1'),
        this.ring('load', '负载', String(d.metrics?.load?.one || '—'), Math.min(100, Number(d.metrics?.load?.one || 0) * 25), '#a78bfa', '/monitor', 'load'),
        this.ring('vol1', '卷 1', (d.volumes?.[0]?.freeText || d.volumes?.[0]?.free || '—'), vol, '#34d399', '/storage', 'vol1'),
        this.ring('containers', '容器', (d.docker?.running || 0) + ' / ' + (d.docker?.containers || 0), ctr, '#60a5fa', '/docker', 'containers'),
      ].join('');
      el.querySelectorAll('.ring-cell').forEach((b) => b.addEventListener('click', () => FB.goto(b.dataset.goto, '#' + b.dataset.anchor)));
    },

    async mount(host, ctx) {
      this.root = host;
      const d = ctx.dash || (await ctx.api('/api/dashboard'));
      let hist = (await ctx.api('/api/history')).points;
      host.innerHTML = `
        <div class="card fade-up"><div class="card-head"><div><div class="card-title">整机负载</div><div class="card-sub">点击圆环定位到对应明细</div></div></div><div class="card-body"><div class="ring-grid" id="ring-grid"></div></div></div>
        <div class="grid g4 mt16">
          ${statCard('s-cpu', { icon: 'monitor', label: 'CPU 使用率' })}
          ${statCard('s-mem', { icon: 'cpu', label: '内存' })}
          ${statCard('s-disk', { icon: 'storage', label: '存储占用' })}
          ${statCard('s-docker', { icon: 'docker', label: '容器运行' })}
        </div>

        <div class="grid g-2-1 mt16">
          <div class="card fade-up">
            <div class="card-head">
              <div><div class="card-title">实时曲线</div><div class="card-sub">最近 ${hist.length} 个采样点 · 每 2 秒</div></div>
              <div class="spacer"></div>
              <div class="legend"><span><i style="background:#4f8cff"></i>CPU</span><span><i style="background:#22d3ee"></i>内存</span></div>
            </div>
            <div class="card-body" id="chart-holder">${dualChart(hist, 600, 190)}</div>
          </div>

          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">一键体检</div><div class="card-sub">11 项系统检查</div></div>
              <div class="spacer"></div><button class="btn sm ghost" id="recheck">${icon('refresh', 13)} 重新体检</button></div>
            <div class="card-body" id="checkup-holder"><div class="dim small">检查中…</div></div>
          </div>
        </div>

        <div class="grid g3 mt16">
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">存储空间</div><div class="spacer"></div><span class="dim tiny">${(d.volumes || []).length ? (d.volumes || []).length + ' 卷' : '—'}</span></div>
            <div class="card-body" id="vol-bars"></div>
          </div>
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">系统信息</div><div class="spacer"></div>${badge(d.capsSummary && d.capsSummary.find(x=>x.key==='fnos')?.ok ? 'fnOS' : 'Linux', 'info')}</div>
            <div class="card-body" id="sys-kv"></div>
          </div>
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">fnOS 原生接口</div><div class="spacer"></div><span class="led ${d.fnos.connected ? 'ok' : d.fnos.configured ? 'warn' : 'info'}"></span></div>
            <div class="card-body" id="fnos-card"></div>
          </div>
        </div>

        <div class="grid g2 mt16">
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">最近告警</div><div class="spacer"></div><a class="dim tiny" href="#/alerts">全部 →</a></div>
            <div class="card-body" id="alert-list"><div class="dim small">加载中…</div></div>
          </div>
          <div class="card fade-up">
            <div class="card-head"><div class="card-title">快捷入口</div></div>
            <div class="card-body">
              <div class="row wrap">
                <button class="btn" data-go="monitor">${icon('monitor', 14)} 进程与监控</button>
                <button class="btn" data-go="storage">${icon('storage', 14)} 硬盘健康</button>
                <button class="btn" data-go="docker">${icon('docker', 14)} 容器管理</button>
                <button class="btn" data-go="apps">${icon('apps', 14)} 应用中心</button>
                <button class="btn" data-go="files">${icon('folder', 14)} 文件浏览</button>
                <button class="btn" data-go="tasks">${icon('tasks', 14)} 定时任务</button>
              </div>
              <div class="mt16 row wrap" id="cap-chips"></div>
            </div>
          </div>
        </div>`;

      host.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => FB.goto('/' + b.dataset.go, b.dataset.anchor ? '#' + b.dataset.anchor : '')));
      const dockerCard = host.querySelector('#s-docker');
      if (dockerCard) {
        dockerCard.setAttribute('role', 'button');
        dockerCard.setAttribute('tabindex', '0');
        dockerCard.dataset.anchor = 'docker-overview';
        dockerCard.style.cursor = 'pointer';
        dockerCard.addEventListener('click', () => FB.goto('/docker', '#docker-overview'));
        dockerCard.addEventListener('keydown', (e) => { if (e.key === 'Enter') FB.goto('/docker', '#docker-overview'); });
      }

      const volList = d.volumes || [];
      // 存储条形
      host.querySelector('#vol-bars').innerHTML = volList.length
        ? volList.map((v) => FB.bar(v.mount, v.used, v.total, `${pct(v.pct)}% · ${bytes(v.free)} 可用`)).join('')
        : FB.empty('storage', '未发现存储卷', '请检查磁盘挂载状态');

      // 系统信息
      host.querySelector('#sys-kv').innerHTML = `<dl class="kv">
        <dt>主机名</dt><dd>${esc(d.system.hostname)}</dd>
        <dt>处理器</dt><dd>${esc(d.system.cpuModel)}</dd>
        <dt>核心</dt><dd>${d.system.cores} 线程</dd>
        <dt>运行时长</dt><dd>${dur(d.system.uptime)}</dd>
        <dt>平均负载</dt><dd>${d.metrics.load.one} / ${d.metrics.load.five} / ${d.metrics.load.fifteen}</dd>
        <dt>授权目录</dt><dd>见「设置 → 存储授权」</dd>
      </dl>`;

      // fnOS
      host.querySelector('#fnos-card').innerHTML = `
        <dl class="kv">
          <dt>状态</dt><dd>${d.fnos.connected ? '<span class="badge ok">已连接</span>' : d.fnos.configured ? '<span class="badge warn">已配置未连接</span>' : d.fnos.authAvailable ? '<span class="badge ok">飞牛账号验证</span>' : '<span class="badge mute">未配置</span>'}</dd>
          <dt>地址</dt><dd>${d.fnos.connected || d.fnos.configured ? esc(d.fnos.host || '—') + (d.fnos.port ? ':' + d.fnos.port : '') : d.fnos.authAvailable ? '本机认证（无需远程配置）' : '—'}</dd>
          <dt>账号</dt><dd>${esc(d.fnos.username || d.fnos.currentUser || (d.fnos.authAvailable ? '当前飞牛账号' : '—'))}</dd>
          <dt>免密</dt><dd>${d.fnos.viaToken ? '长效令牌' : d.fnos.connected ? '账号密码' : d.fnos.authAvailable ? '会话登录' : '—'}</dd>
        </dl>
        <div class="row mt10">
          <button class="btn sm" data-go="settings">${icon('settings', 13)} 配置连接</button>
          <button class="btn sm ghost" data-go="apps">${icon('apps', 13)} 查看应用</button>
        </div>`;

      // 能力
      host.querySelector('#cap-chips').innerHTML = (d.capsSummary || [])
        .map((c) => `<span class="badge ${c.ok ? 'ok' : 'mute'}" title="${esc(c.detail)}">${esc(c.label)}</span>`)
        .join('');

      // 告警
      const renderAlerts = async () => {
        try {
          const a = await ctx.api('/api/alerts');
          const ev = a.events.slice(0, 4);
          host.querySelector('#alert-list').innerHTML = ev.length
            ? `<div class="timeline">${ev.map((e) => `<div class="tl-item" data-anchor="alert-${esc(e.id)}" id="alert-${esc(e.id)}">
                <div class="tl-dot ${FB.levelClass(e.level)}"></div>
                <div class="grow"><div class="row"><div class="t small">${esc(e.message)}</div><div class="spacer" style="flex:1"></div><a class="dim tiny" href="#/alerts#alert-${esc(e.id)}">查看 →</a></div><div class="s dim tiny">${FB.ago(e.at)}</div></div>
              </div>`).join('')}</div>`
            : FB.empty('shield', '暂无告警', '阈值触发后会在这里显示');
        } catch (e) {}
      };
      renderAlerts();

      // 体检
      const renderCheckup = async () => {
        try {
          const c = await ctx.api('/api/checkup');
          const color = c.level === 'ok' ? 'var(--green)' : c.level === 'warn' ? 'var(--amber)' : 'var(--red)';
          host.querySelector('#checkup-holder').innerHTML = `
            <div class="row" style="align-items:center;gap:18px">
              ${donut(c.score, color, '健康分', 92)}
              <div class="col" style="flex:1;gap:8px">
                ${c.checks.filter((x) => x.level !== 'ok').slice(0, 4).map((x) => `
                  <div class="row" style="gap:8px;align-items:flex-start">
                    <span class="led ${FB.levelClass(x.level)}" style="margin-top:5px"></span>
                    <div><div class="small">${esc(x.name)}</div><div class="dim tiny">${esc(x.detail)}</div></div>
                  </div>`).join('') || '<div class="small">全部检查项正常</div>'}
              </div>
            </div>`;
        } catch (e) {
          host.querySelector('#checkup-holder').innerHTML = `<div class="dim small">${esc(e.message)}</div>`;
        }
      };
      renderCheckup();
      host.querySelector('#recheck').addEventListener('click', renderCheckup);

      this.onDash(d);

      const off = FB.onStream('dashboard', async (nd) => {
        if (document.hidden || !this.root) return;
        this.onDash(nd);
        try {
          hist = (await ctx.api('/api/history')).points;
          const ch = host.querySelector('#chart-holder');
          if (ch) ch.innerHTML = dualChart(hist, 600, 190);
        } catch (e) {}
      });
      return () => off();
    },
  };

  function setMeter(node, p) {
    const m = node.querySelector('.js-meter');
    if (!m) return;
    m.className = 'meter js-meter ' + meterClass(p);
    m.querySelector('i').style.width = pct(p) + '%';
  }
})();
