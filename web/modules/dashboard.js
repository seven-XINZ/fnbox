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

  function greetHour(h) {
    if (h >= 5 && h <= 8) return '早上好';
    if (h >= 9 && h <= 11) return '上午好';
    if (h >= 12 && h <= 13) return '中午好';
    if (h >= 14 && h <= 17) return '下午好';
    if (h >= 18 && h <= 22) return '晚上好';
    return '夜深了';
  }

  function weatherIcon(kind, size = 42) {
    const p = {
      sunny: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.2 5.2l2.1 2.1M16.7 16.7l2.1 2.1M18.8 5.2l-2.1 2.1M7.3 16.7l-2.1 2.1"/>',
      cloud: '<path d="M6.2 17.5h11.2a3.6 3.6 0 00.4-7.2 5.2 5.2 0 00-10-1.2 3.7 3.7 0 00-1.6 7.2z"/>',
      rain: '<path d="M6.2 14.5h11.2a3.6 3.6 0 00.4-7.2 5.2 5.2 0 00-10-1.2 3.7 3.7 0 00-1.6 7.2z"/><path d="M8 18v2M12 18v2M16 18v2"/>',
      snow: '<path d="M6.2 14.5h11.2a3.6 3.6 0 00.4-7.2 5.2 5.2 0 00-10-1.2 3.7 3.7 0 00-1.6 7.2z"/><path d="M8 18.2v1.6M7.3 19l1.4-.8M8.7 19l-1.4-.8M12 18.2v1.6M11.3 19l1.4-.8M12.7 19l-1.4-.8M16 18.2v1.6M15.3 19l1.4-.8M16.7 19l-1.4-.8"/>',
      thunder: '<path d="M6.2 14.5h11.2a3.6 3.6 0 00.4-7.2 5.2 5.2 0 00-10-1.2 3.7 3.7 0 00-1.6 7.2z"/><path d="M12.4 14.8l-2.1 4h2.2l-1.2 3.2 3.8-4.6h-2.2l1.2-2.6z"/>',
      fog: '<path d="M5 10h8.5a3 3 0 00.3-6 4.5 4.5 0 00-8.2-.9A3 3 0 005 10zM4 14h16M6 18h12"/>',
    };
    return `<svg class="w-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p[kind] || p.cloud}</svg>`;
  }

  function weatherStamp(t) {
    if (!t) return '';
    const d = new Date(t);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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
    },

    async mount(host, ctx) {
      this.root = host;
      const d = ctx.dash || (await ctx.api('/api/dashboard'));
      let hist = (await ctx.api('/api/history')).points;
      host.innerHTML = `
        <div class="dash-hero" id="dash-hero">
          <section class="card hero-greet" id="hero-greet" aria-label="欢迎">
            <div class="greet-main">
              <div class="greet-date" id="hero-date"></div>
              <div class="greet-title" id="hero-hello"></div>
              <div class="greet-status" id="hero-status"></div>
            </div>
            <div class="greet-actions">
              <button class="btn sm" id="hero-check">${icon('shield', 13)} 一键体检</button>
              <button class="btn sm ghost" id="hero-alerts">${icon('bell', 13)} 查看告警</button>
            </div>
          </section>
          <section class="card hero-weather" id="hero-weather" aria-label="天气">
            <div class="w-loading"><span></span><span></span><span></span></div>
          </section>
        </div>

        <div class="grid g4">
          ${statCard('s-cpu', { icon: 'monitor', label: 'CPU 使用率' })}
          ${statCard('s-mem', { icon: 'cpu', label: '内存' })}
          ${statCard('s-disk', { icon: 'storage', label: '存储占用' })}
          ${statCard('s-docker', { icon: 'docker', label: '容器运行' })}
        </div>

        <div class="card fade-up mt16" id="dash-health">
          <div class="card-head"><div><div class="card-title">健康总览</div><div class="card-sub">磁盘、容器、证书、备份与告警</div></div><div class="spacer"></div><a class="dim tiny" href="#/monitor">查看监控 →</a></div>
          <div class="card-body"><div class="health-grid" id="health-grid"><div class="dim small">汇总中…</div></div></div>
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

      const userName = (ctx.state && ctx.state.session && ctx.state.session.user) || '';
      let greetTimer = null;
      let weatherTimer = null;
      let weatherBusy = false;
      let lastWeather = null;

      const renderGreeting = () => {
        const now = new Date();
        const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
        const dateEl = host.querySelector('#hero-date');
        const helloEl = host.querySelector('#hero-hello');
        if (dateEl) dateEl.textContent = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 · ${week}`;
        if (helloEl) helloEl.textContent = userName ? `${greetHour(now.getHours())}，${userName}` : '你好';
        const st = host.querySelector('#hero-status');
        if (st) {
          const open = Number(d.alerts && d.alerts.open || 0);
          const failed = Number(d.tasks && d.tasks.failed || 0);
          const dk = d.docker || {};
          const nextTask = d.tasks && d.tasks.next;
          const bits = [];
          if (open) bits.push(`<button class="greet-chip warn" data-go="alerts"><i></i>${open} 条告警</button>`);
          if (failed) bits.push(`<button class="greet-chip bad" data-go="tasks"><i></i>${failed} 个任务失败</button>`);
          if (!open && !failed) bits.push(`<span class="greet-chip ok"><i></i>系统平稳</span>`);
          if (dk.available) bits.push(`<button class="greet-chip" data-go="docker"><i></i>${dk.running}/${dk.containers} 个容器运行</button>`);
          if (nextTask) bits.push(`<button class="greet-chip" data-go="tasks"><i></i>下一任务 ${nextTask.name || '已排定'}</button>`);
          st.innerHTML = bits.slice(0, 3).join('');
          st.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => FB.goto('/' + b.dataset.go)));
        }
      };
      renderGreeting();
      greetTimer = setInterval(renderGreeting, 60 * 1000);
      host.querySelector('#hero-check').addEventListener('click', () => {
        renderCheckup();
        host.querySelector('#checkup-holder')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      host.querySelector('#hero-alerts').addEventListener('click', () => FB.goto('/alerts'));

      const renderWeather = (w) => {
        const el = host.querySelector('#hero-weather');
        const hero = host.querySelector('#dash-hero');
        if (!el) return;
        if (!w || w.enabled === false) {
          el.style.display = 'none';
          if (hero) hero.classList.add('solo');
          return;
        }
        el.style.display = '';
        if (hero) hero.classList.remove('solo');
        if (!w.configured) {
          el.innerHTML = `<div class="w-state"><span class="w-pin">${icon('pin', 18)}</span><div><div class="w-state-title">天气未配置</div><div class="w-state-sub">在设置中选择城市</div></div><button class="btn sm ghost" id="w-config">设置城市</button></div>`;
          el.querySelector('#w-config')?.addEventListener('click', () => FB.goto('/settings', '#st-weather'));
          return;
        }
        if (w.unavailable) {
          el.innerHTML = `<div class="w-state"><div><div class="w-state-title">天气暂不可用</div><div class="w-state-sub">${esc(w.error || '上游未响应')}</div></div><button class="btn sm ghost" id="w-retry">重试</button></div>`;
          el.querySelector('#w-retry')?.addEventListener('click', () => loadWeather(true));
          return;
        }
        if (w.temp === undefined || w.temp === null) {
          el.innerHTML = `<div class="w-state"><div><div class="w-state-title">天气暂不可用</div><div class="w-state-sub">暂无有效数据</div></div><button class="btn sm ghost" id="w-retry">重试</button></div>`;
          el.querySelector('#w-retry')?.addEventListener('click', () => loadWeather(true));
          return;
        }
        const days = (w.daily || []).slice(0, 3);
        const day0 = days[0] || {};
        const unit = w.unit === 'F' ? '°F' : '°C';
        const hi = day0.max === null || day0.max === undefined ? '—' : Math.round(day0.max) + '°';
        const lo = day0.min === null || day0.min === undefined ? '—' : Math.round(day0.min) + '°';
        el.innerHTML = `<div class="w-head"><span class="w-city">${icon('pin', 12)} ${esc(w.city || '')}</span>${w.stale ? '<span class="badge warn w-stale">上次更新</span>' : ''}<span class="spacer"></span><button class="icon-btn w-refresh" id="w-refresh" title="刷新天气" aria-label="刷新天气">${icon('refresh', 14)}</button></div>
          <div class="w-main">${weatherIcon(w.icon, 46)}<div class="w-now"><div class="w-temp">${Math.round(w.temp)}<small>${unit}</small></div><div class="w-label">${esc(w.label || '')} · 体感 ${w.feels === null ? '—' : Math.round(w.feels) + '°'}</div></div>
            <div class="w-days">${['今天', '明天', '后天'].map((label, i) => { const x = days[i]; return x ? `<div><span>${label}</span><b>${x.max === null || x.max === undefined ? '—' : Math.round(x.max) + '°'}/${x.min === null || x.min === undefined ? '—' : Math.round(x.min) + '°'}</b></div>` : ''; }).join('')}</div>
          </div>
          <div class="w-foot"><span>最高 ${hi} · 最低 ${lo}</span><span>湿度 ${w.humidity === null ? '—' : Math.round(w.humidity) + '%'}</span><span>风 ${w.wind === null ? '—' : Math.round(w.wind) + ' km/h'}</span><span class="w-time">${weatherStamp(w.at)} 更新</span><a class="w-src" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a></div>`;
        el.querySelector('#w-refresh')?.addEventListener('click', () => loadWeather(true));
      };

      const loadWeather = async (force = false) => {
        if (weatherBusy) return;
        weatherBusy = true;
        const el = host.querySelector('#hero-weather');
        if (force && el) el.classList.add('loading');
        try {
          const w = await ctx.api(force ? '/api/weather/refresh' : '/api/weather', force ? { method: 'POST' } : undefined);
          lastWeather = w;
          renderWeather(w);
        } catch (e) {
          if (e.status === 429) {
            FB.toast('天气刷新过于频繁，请 1 分钟后再试', 'warn');
            if (lastWeather) renderWeather(lastWeather);
            return;
          }
          if (lastWeather) renderWeather(lastWeather);
          else renderWeather({ enabled: true, configured: true, unavailable: true, error: e.message });
        } finally {
          weatherBusy = false;
          el?.classList.remove('loading');
        }
      };
      loadWeather();
      weatherTimer = setInterval(() => loadWeather(false), 10 * 60 * 1000);

      const levelRank = { bad: 3, warn: 2, info: 1, ok: 0 };
      const cell = (name, level, detail, go, anchor) => ({ name, level, detail, go, anchor });
      const renderHealth = async () => {
        const grid = host.querySelector('#health-grid');
        if (!grid) return;
        try {
          const [c, report, backups] = await Promise.all([
            ctx.api('/api/checkup'),
            ctx.api('/api/ops/report').catch(() => null),
            ctx.api('/api/backups').catch(() => null),
          ]);
          const checks = c.checks || [];
          const pick = (prefix) => checks.filter((x) => String(x.name).startsWith(prefix)).sort((a, b) => (levelRank[b.level] || 0) - (levelRank[a.level] || 0))[0];
          const disks = pick('存储');
          const docker = pick('Docker');
          const certs = report && report.report ? report.report : null;
          const certExp = certs ? Number(certs.certExpiring || 0) : 0;
          const certCount = certs ? Number(certs.counts && certs.counts.certs || 0) : 0;
          const jobs = (backups && backups.jobs) || [];
          const failed = jobs.filter((j) => j.status === 'failed').length;
          const running = jobs.filter((j) => j.status === 'running').length;
          const backupLevel = failed ? 'bad' : running ? 'warn' : jobs.length ? 'ok' : 'info';
          const backupDetail = failed ? `${failed} 个任务失败` : running ? `${running} 个任务运行中` : jobs.length ? `${jobs.length} 个任务正常` : '暂无备份任务';
          const alertOpen = Number(d.alerts && d.alerts.open || 0);
          const cells = [
            cell('磁盘', disks?.level || 'info', disks?.detail || '暂无磁盘数据', 'storage'),
            cell('容器', docker?.level || 'info', docker?.detail || 'Docker 状态未知', 'docker'),
            cell('站点证书', certExp ? 'warn' : certCount ? 'ok' : 'info', certCount ? `${certCount} 张证书${certExp ? ` · ${certExp} 张 30 天内到期` : ' · 均未临期'}` : '暂无证书', 'ops'),
            cell('备份', backupLevel, backupDetail, 'backups'),
            cell('告警', alertOpen ? 'warn' : 'ok', alertOpen ? `${alertOpen} 条待处理` : '无待处理告警', 'alerts'),
          ];
          const map = { ok: 'ok', warn: 'warn', bad: 'bad', info: 'mute' };
          grid.innerHTML = cells.map((x) => `<button class="health-cell" data-go="${x.go}">
            <span class="health-top"><i class="led ${FB.levelClass(x.level)}"></i><b>${esc(x.name)}</b></span>
            <span class="health-detail">${esc(x.detail)}</span>
            <span class="badge ${map[x.level] || 'mute'}">${x.level === 'bad' ? '异常' : x.level === 'warn' ? '留意' : x.level === 'ok' ? '正常' : '待配置'}</span>
          </button>`).join('');
          grid.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => FB.goto('/' + b.dataset.go)));
        } catch (e) {
          grid.innerHTML = `<div class="dim small">${esc(e.message)}</div>`;
        }
      };
      renderHealth();

      const off = FB.onStream('dashboard', async (nd) => {
        if (document.hidden || !this.root) return;
        this.onDash(nd);
        try {
          hist = (await ctx.api('/api/history')).points;
          const ch = host.querySelector('#chart-holder');
          if (ch) ch.innerHTML = dualChart(hist, 600, 190);
        } catch (e) {}
      });
      return () => { off(); if (greetTimer) clearInterval(greetTimer); if (weatherTimer) clearInterval(weatherTimer); };
    },
  };

  function setMeter(node, p) {
    const m = node.querySelector('.js-meter');
    if (!m) return;
    m.className = 'meter js-meter ' + meterClass(p);
    m.querySelector('i').style.width = pct(p) + '%';
  }
})();
