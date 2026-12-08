(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;
  const SCHEME = 'ht' + 'tp://';

  const KIND_STYLE = {
    jellyfin: 'linear-gradient(135deg,#7c3aed,#22d3ee)',
    emby: 'linear-gradient(135deg,#16a34a,#84cc16)',
    plex: 'linear-gradient(135deg,#eab308,#f97316)',
    navidrome: 'linear-gradient(135deg,#2563eb,#06b6d4)',
    audiobookshelf: 'linear-gradient(135deg,#db2777,#f59e0b)',
    calibre: 'linear-gradient(135deg,#475569,#94a3b8)',
    qbittorrent: 'linear-gradient(135deg,#2563eb,#22d3ee)',
    transmission: 'linear-gradient(135deg,#dc2626,#f59e0b)',
    jackett: 'linear-gradient(135deg,#0ea5e9,#6366f1)',
    flaresolverr: 'linear-gradient(135deg,#f97316,#ef4444)',
    iyuu: 'linear-gradient(135deg,#10b981,#84cc16)',
    moviepilot: 'linear-gradient(135deg,#8b5cf6,#ec4899)',
    trim: 'linear-gradient(135deg,#2563eb,#3b82f6)',
  };
  const LIB_LABEL = { movies: '电影', tvshows: '剧集', music: '音乐', books: '电子书', audiobooks: '有声书' };
  const GROUP_LABEL = { all: '全部', stack: '推荐全栈', media: '媒体服务器', download: '下载器', indexer: '索引与解锁', automation: '自动化' };
  const GROUP_ICON = { stack: 'dashboard', media: 'play', download: 'download', indexer: 'search', automation: 'refresh' };
  const GROUP_ORDER = { stack: 0, media: 1, download: 2, indexer: 3, automation: 4 };
  const ECO_ORDER = { client: 0, online: 1, organize: 2, ingest: 3, support: 4 };
  const ECO_LABEL = { client: '客户端与界面', online: '在线扩展', organize: '整理与刮削', ingest: '入库 / STRM', support: '配套服务' };
  const ECO_ICON = { client: 'play', online: 'search', organize: 'folder', ingest: 'download', support: 'refresh' };
  const ECO_STYLE = {
    client: 'linear-gradient(135deg,#2563eb,#06b6d4)',
    online: 'linear-gradient(135deg,#7c3aed,#ec4899)',
    organize: 'linear-gradient(135deg,#0f766e,#84cc16)',
    ingest: 'linear-gradient(135deg,#ea580c,#f59e0b)',
    support: 'linear-gradient(135deg,#475569,#0ea5e9)',
  };
  const WEB = 'ht' + 'tps://';
  const EXTRAS = [
    { group: 'Emby 美化', name: 'Emby Crx', kind: '美化 / 弹幕 / 外链', desc: 'Emby 首页轮播、LOGO 动画、弹幕入口、外部播放器增强；可装 Chrome 扩展，也可注入服务端 dashboard-ui。需要备份 dashboard-ui，镜像更新后可能要重做。', docs: WEB + 'github.com/Nolovenodie/emby-crx' },
    { group: 'Emby 美化', name: 'Emby.CustomCssJS', kind: '插件 / 主题', desc: '在 Emby 后台管理自定义 JavaScript 与 CSS，可加轮播、悬浮按钮、Custom CSS；4.9 以后部分版本需手动注入，注意第三方脚本 XSS 风险。', docs: WEB + 'github.com/Shurelol/Emby.CustomCssJS' },
    { group: 'Emby 美化', name: 'Emby 暗色主题包', kind: '纯 CSS', desc: 'BenZuser 的 Emby Web 暗色主题，多种强调色，直接粘到 Emby「设置 → 品牌 → 自定义 CSS」即可；只影响 Web 端。', docs: WEB + 'benzuser.github.io/Emby-Web-Dark-Themes-CSS/' },
    { group: 'Emby 功能', name: 'embyExternalUrl', kind: '外链播放', desc: '在 Emby 详情页增加外部播放器按钮，把播放交给 PotPlayer、VLC、IINA 等本地播放器；按项目 README 注入 dashboard-ui。', docs: WEB + 'github.com/bpking1/embyExternalUrl' },
    { group: 'Emby 弹幕', name: 'RyoLee/emby-danmaku', kind: '浏览器 / 服务端', desc: '弹弹play 聚合弹幕，支持浏览器 Tampermonkey、服务端 index.html 注入或客户端打包；首次播放需手动匹配，匹配结果保存在本地。', docs: WEB + 'github.com/RyoLee/emby-danmaku' },
    { group: 'Emby 弹幕', name: 'fengymi/emby-plugin-danmu', kind: '插件 / ASS', desc: 'Emby 弹幕插件，以 ASS 字幕方式加载，适合支持字幕弹幕的客户端；会和外挂字幕争用字幕轨，按项目 README 选择。', docs: WEB + 'github.com/fengymi/emby-plugin-danmu' },
    { group: 'Jellyfin 功能', name: 'Jellyfin Enhanced', kind: '插件 / 功能', desc: 'Jellyfin Web 增强层：画质角标、剧透保护、快捷键、书签、日历、Seerr 请求、Sonarr/Radarr 下载监控；要求 Jellyfin 10.11+。', docs: WEB + 'github.com/n00bcodr/Jellyfin-Enhanced' },
    { group: 'Jellyfin 美化', name: 'ElegantFin', kind: '纯 CSS', desc: 'Jellyfin 现代暗色主题，统一桌面、手机和 TV 布局；只改 Web UI，不影响客户端原生界面。', docs: WEB + 'github.com/lscambo13/ElegantFin' },
    { group: 'qBittorrent 美化', name: 'VueTorrent', kind: '替代 WebUI', desc: 'qBittorrent 的 Vue WebUI，暗色、响应式、RSS/搜索/日志/批量操作；解压到 qB 配置目录，勾选「使用备用 WebUI」并填 /vuetorrent。', docs: WEB + 'github.com/VueTorrent/VueTorrent' },
    { group: '媒体功能', name: 'Jellyseerr', kind: '请求管理', desc: '面向 Jellyfin/Emby 的媒体请求与审批门户，用户自助点播、管理员审批、自动通知；默认 5055，需与媒体服务器 API 对接。', docs: WEB + 'github.com/fallenbagel/jellyseerr' },
    { group: 'NAS 首页', name: 'Homepage', kind: '仪表盘', desc: 'YAML 配置的 NAS 首页，100+ 服务组件、Docker 状态、实时统计；适合把 fnbox、Emby、qB、MoviePilot 收到一个入口。', docs: WEB + 'gethomepage.dev/' },
    { group: 'NAS 首页', name: 'Dashy', kind: '仪表盘 / 美化', desc: '高可定制 homelab 首页，内置多主题、图标、状态检测和 60+ 组件；可在浏览器里编辑布局，适合做可视化门户。', docs: WEB + 'dashy.to/' },
  ];
  const ADDON_LABEL = { beautify: 'Emby 美化', danmaku: 'Emby 弹幕' };
  const IMAGE_PRESETS = {
    emby: [
      { label: '官方', value: 'emby/embyserver:latest' },
      { label: 'amilys 4.8', value: 'amilys/embyserver:4.8.0.56', warn: true },
    ],
    qbittorrent: [
      { label: 'LinuxServer 官方', value: 'lscr.io/linuxserver/qbittorrent:latest' },
      { label: 'helloz 社区', value: 'helloz/qbittorrent', warn: true },
    ],
    moviepilot: [{ label: '官方', value: 'jxxghp/moviepilot-v3:latest' }],
  };
  function imagePresets(target, key) {
    const alias = { mp: 'moviepilot', qb: 'qbittorrent' };
    return (IMAGE_PRESETS[alias[key] || key] || [])
      .map((x) => `<button type="button" class="btn sm ghost mi-preset" data-fill="${esc(target)}" data-value="${esc(x.value)}" title="${esc(x.value)}">${esc(x.label)}${x.warn ? ' · 社区' : ''}</button>`)
      .join('');
  }
  const KIND_LABEL = { docker: 'Docker', deploy: 'fnbox', port: '端口探测', native: 'fnOS 原生', none: '未安装' };

  M.media = {
    async mount(host, ctx) {
      let timer = null;
      let data = null;
      let filter = 'all';
      let ecoFilter = 'all';
      const canWrite = ((ctx.state.session && ctx.state.session.role) || 'admin') === 'admin';

      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>正在探测媒体与下载组件…</h4><div class="dim tiny">检测 Docker、常见端口与飞牛影视，约需数秒</div></div>`;

      async function load() {
        try {
          data = await ctx.api('/api/media/overview');
        } catch (e) {
          host.innerHTML = FB.empty('warning', '读取媒体服务失败', esc(FB.errorText(e)));
          return;
        }
        render();
        const busy = (data.deployments || []).some((d) => /deploy|start|remov|stop/i.test(d.status));
        clearTimeout(timer);
        if (busy) timer = setTimeout(load, 2500);
      }

      function urlOf(s) {
        return String(s.url || '').replace('<NAS>', location.hostname);
      }

      function render() {
        const d = data;
        const eco = (d.ecosystem || []).slice().sort((a, b) => (ECO_ORDER[a.group] ?? 9) - (ECO_ORDER[b.group] ?? 9));
        const stat = [
          ['已检测', d.stats.detected, 'media', '媒体 / 下载 / 自动化'],
          ['运行中', d.stats.running, 'play', '可立即访问'],
          ['可选配', d.templates.length, 'download', '官方为主 · 旧版单列'],
          ['已连接', d.stats.connected, 'check', '可建库 / 扫描'],
        ]
          .map(
            ([l, v, ic, f]) => `<div class="card stat fade-up"><div class="stat-top"><span class="ico">${icon(ic, 15)}</span>${l}</div>
              <div class="stat-value" style="font-size:26px">${v}</div><div class="stat-foot">${esc(f)}</div></div>`
          )
          .join('');

        const services = d.services.filter((s) => s.installed || s.source === 'deploy');
        host.innerHTML = `
          <div class="card fade-up" style="overflow:hidden;border-color:rgba(99,102,241,.25)">
            <div style="padding:22px 24px;background:radial-gradient(1200px 220px at 8% -30%,rgba(99,102,241,.35),transparent 65%)">
              <div class="row" style="gap:14px;align-items:flex-start">
                <div class="app-ico" style="width:44px;height:44px;background:linear-gradient(135deg,#4f46e5,#06b6d4)">${icon('media', 20)}</div>
                <div style="flex:1;min-width:0">
                  <div style="font-size:20px;font-weight:700">媒体与自动化中心</div>
                  <div class="dim small mt6">媒体服务器、下载器、索引器与 MoviePilot V3 全部可选配；安装只生成 Compose，配置步骤统一以各项目官方文档为准，不照搬博客固定参数。</div>
                </div>
              </div>
              <div class="row mt16" style="gap:8px;flex-wrap:wrap">
                ${badge('① 选组件与目录', 'info')}${badge('② 生成 Compose 并启动', 'info')}${badge('③ 按官方文档配置', 'info')}
                <div class="spacer" style="flex:1"></div>
                ${d.dockerAvailable ? badge('Docker 可用', 'ok') : badge('Docker 不可用', 'warn')}
                ${badge('官方推荐 · 镜像可自定义', 'mute')}
              </div>
            </div>
          </div>

          <div class="grid g4 mt16">${stat}</div>

          <div class="card mt16 fade-up">
            <div class="card-head"><div><div class="card-title">已检测的组件</div>
              <div class="card-sub">${services.length ? '按 Docker 容器与端口自动识别；媒体服务器可建库/扫描，其余组件直接打开 Web 配置' : '未发现已安装的组件，从下方选择安装'}</div></div>
              <div class="spacer"></div><button class="btn sm ghost" id="md-refresh">${icon('refresh', 12)} 重新探测</button></div>
            <div class="card-body">
              ${services.length ? `<div class="app-grid">${services.map(serviceCard).join('')}</div>` : FB.empty('media', '还没有媒体或自动化组件', '可选 Jellyfin、官方 Emby、Plex、qBittorrent、Jackett、MoviePilot V3 等，或在 fnOS 应用中心安装「影视」')}
            </div>
          </div>

          <div class="card mt16 fade-up">
            <div class="card-head"><div><div class="card-title">选配组件</div>
              <div class="card-sub">默认推荐官方/开源镜像；也允许任意自定义镜像，非官方镜像仅提示风险，不拦截</div></div>
              <div class="spacer"></div>${badge(d.templates.length + ' 个可选', 'mute')}</div>
            <div class="card-body">
              <div class="row" id="md-filter" style="gap:6px;flex-wrap:wrap;margin-bottom:12px">
                ${Object.entries(GROUP_LABEL)
                  .map(([g, l]) => `<button class="btn sm ${filter === g ? 'primary' : 'ghost'}" data-group="${g}">${l}</button>`)
                  .join('')}
              </div>
              <div class="app-grid">
                ${d.templates
                  .filter((t) => filter === 'all' || (t.group || 'media') === filter)
                  .sort((a, b) => (GROUP_ORDER[a.group] ?? 9) - (GROUP_ORDER[b.group] ?? 9) || Number(!!a.community) - Number(!!b.community))
                  .map(
                    (t) => `<div class="app-card">
                      <div class="app-head"><div class="app-ico" style="background:${KIND_STYLE[t.id] || 'var(--accent)'}">${icon(GROUP_ICON[t.group] || 'play', 15)}</div>
                        <div style="min-width:0"><div class="app-name">${esc(t.name)}</div><div class="dim tiny">${esc(t.category)} · ${esc(t.vendor)}</div></div></div>
                      <div class="app-desc">${esc(t.desc)}</div>
                      <div class="dim tiny mono" style="margin:6px 0 0;word-break:break-all" title="${esc(t.image)}">镜像 ${esc(t.image)}</div>
                      <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0">
                        ${badge(t.license, /开源/.test(t.license) ? 'ok' : 'info')}${(t.communityImages || []).length ? badge('社区镜像 ' + t.communityImages.length + ' 个可选', 'warn') : ''}${badge('支持自定义镜像', 'mute')}${t.stack ? badge('一键全栈', 'ok') : ''}${t.hardware ? badge('硬件转码', 'mute') : ''}${badge(GROUP_LABEL[t.group] || '媒体服务器', 'mute')}
                      </div>
                      ${t.docs ? `<a class="btn sm ghost" href="${esc(t.docs)}" target="_blank" rel="noopener" style="margin-bottom:4px">${icon('external', 12)} 官方文档</a>` : ''}
                      ${t.id === 'emby' ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin:2px 0">
                          <button class="btn sm ghost js-install" data-id="jellyfin" title="开源全功能替代，不订阅" ${!d.dockerAvailable || !canWrite ? 'disabled' : ''}>Jellyfin 替代</button>
                          <button class="btn sm ghost js-connect" data-kind="emby" ${!canWrite ? 'disabled' : ''}>连接已有</button>
                        </div>` : ''}
                      <div class="app-foot"><span class="dim tiny mono">:${t.port}</span>
                        <div class="spacer" style="flex:1"></div>
                        <button class="btn sm primary js-install" data-id="${esc(t.id)}" ${!d.dockerAvailable || !canWrite ? 'disabled title="Docker 不可用或只读账号"' : ''}>${icon('download', 12)} ${t.stack ? '部署全栈' : t.group === 'media' ? '安装并配置' : '安装'}</button></div>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>
          </div>

          ${eco.length ? `<div class="card mt16 fade-up">
            <div class="card-head"><div><div class="card-title">飞牛影视生态 · GitHub 精选</div>
              <div class="card-sub">第三方客户端、在线扩展、刮削整理、STRM 与配套服务；fnbox 只索引入口，不下载、不执行、不自动安装</div></div>
              <div class="spacer"></div>${badge(eco.length + ' 个项目', 'mute')}${badge('全部第三方', 'warn')}</div>
            <div class="card-body">
              <div class="hint" style="margin-bottom:12px;line-height:1.75">建议先按「客户端 / 在线扩展 / 整理」选择需要的形态；涉及接管 trim.media 的项目先备份影视配置，涉及写 NFO / 移动文件的项目先预览。所有项目均非飞牛官方，使用前阅读各自 README 与许可证。</div>
              <div class="row" id="eco-filter" style="gap:6px;flex-wrap:wrap;margin-bottom:12px">
                ${['all', ...Object.keys(ECO_LABEL)].map((g) => `<button class="btn sm ${ecoFilter === g ? 'primary' : 'ghost'}" data-eco="${g}">${g === 'all' ? '全部' : ECO_LABEL[g]}</button>`).join('')}
              </div>
              <div class="app-grid eco-grid">
                ${eco.map((x) => `<div class="app-card eco-card" data-eco-card="${esc(x.group)}" style="${ecoFilter !== 'all' && x.group !== ecoFilter ? 'display:none' : ''}">
                  <div class="app-head"><div class="app-ico" style="background:${ECO_STYLE[x.group] || 'var(--accent)'}">${icon(ECO_ICON[x.group] || 'link', 15)}</div>
                    <div style="min-width:0"><div class="app-name">${esc(x.name)}</div><div class="dim tiny">${esc(ECO_LABEL[x.group] || '第三方')} · ${esc(x.kind)}</div></div>
                    <div class="spacer" style="flex:1"></div>${x.featured ? badge('优先看', 'ok') : ''}${badge(x.license, 'mute')}</div>
                  <div class="app-desc">${esc(x.desc)}</div>
                  <div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0">${(x.tags || []).map((t) => badge(t, 'info')).join('')}</div>
                  <div class="hint dim tiny" style="line-height:1.65;margin:4px 0 8px">${esc(x.risk)}</div>
                  <div class="app-foot"><span class="dim tiny">第三方 / 手动</span><div class="spacer" style="flex:1"></div>
                    <button class="btn sm ghost js-eco-pre" data-id="${esc(x.id)}">${icon('file', 12)} 预检</button>
                    ${x.release ? `<a class="btn sm ghost" href="${esc(x.release)}" target="_blank" rel="noopener">${icon('external', 12)} 发布</a>` : ''}
                    ${x.docs ? `<a class="btn sm ghost" href="${esc(x.docs)}" target="_blank" rel="noopener">${icon('external', 12)} 文档</a>` : ''}
                    <a class="btn sm primary" href="${esc(x.repo)}" target="_blank" rel="noopener">${icon('external', 12)} GitHub</a></div>
                </div>`).join('')}
              </div>
            </div>
          </div>` : ''}

          <div class="card mt16 fade-up">
            <div class="card-head"><div><div class="card-title">项目扩展：美化与功能</div>
              <div class="card-sub">Emby / Jellyfin / qBittorrent / NAS 首页的可选项目；均为第三方或手动配置，fnbox 只提供入口，不自动下载或执行脚本</div></div>
              <div class="spacer"></div>${badge('手动选配', 'mute')}</div>
            <div class="card-body"><div class="app-grid">
              ${EXTRAS.map((x) => `<div class="app-card">
                <div class="app-head"><div class="app-ico" style="background:linear-gradient(135deg,#334155,#0ea5e9)">${icon('link', 15)}</div>
                  <div style="min-width:0"><div class="app-name">${esc(x.name)}</div><div class="dim tiny">${esc(x.group)} · 手动配置</div></div></div>
                <div class="app-desc">${esc(x.desc)}</div>
                <div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0">${badge(x.kind || '第三方 / 手动', 'mute')}</div>
                <div class="app-foot"><span class="dim tiny">第三方 / 可选</span><div class="spacer" style="flex:1"></div>
                  <a class="btn sm ghost" href="${esc(x.docs)}" target="_blank" rel="noopener">${icon('external', 12)} 项目文档</a></div>
              </div>`).join('')}
            </div></div>
          </div>

          ${d.deployments.length ? deploySection(d.deployments) : ''}

          <div class="card mt16 fade-up">
            <div class="card-head"><div><div class="card-title">媒体小窗播放器</div><div class="card-sub">320×180 悬浮窗；单击画面 requestFullscreen 覆盖全部 UI，失败自动 PiP</div></div>
              <div class="spacer"></div>${badge('无第三方依赖', 'mute')}</div>
            <div class="card-body">
              <div class="row" style="gap:8px;flex-wrap:wrap">
                <input id="md-play-url" placeholder="媒体直链或影视页面地址，例如 192.168.3.20:8096/web/index.html" style="flex:1;min-width:240px" />
                <button class="btn primary" id="md-play-window">${icon('play', 13)} 小窗播放</button>
              </div>
              <div class="hint dim tiny mt8">文件管理里的视频/音频预览也使用同一个播放器；点击画面进入真全屏，按 Esc 退出。</div>
            </div>
          </div>

          <div class="card mt16 fade-up"><div class="card-body" style="padding:16px 20px">
            <div class="row" style="gap:10px;align-items:flex-start">${icon('info', 16)}
              <div class="small dim" style="line-height:1.75">组件目录必须位于「设置 → 存储授权」内；媒体服务器以只读方式挂载媒体文件，下载器/自动化按官方镜像需要写入下载目录。Jellyfin / 官方 Emby 连接 API 后可直接建库并扫描；Plex 需在网页建库后回来扫描；Navidrome、Audiobookshelf、Calibre、qBittorrent、Transmission、Jackett、FlareSolverr、IYUU、MoviePilot V3 安装后直接打开 Web 按官方文档配置。</div>
            </div>
          </div></div>
        `;

        host.querySelector('#md-refresh').addEventListener('click', load);
        host.querySelectorAll('.js-play').forEach((b) => b.addEventListener('click', () => FB.embedPlayer(b.dataset.url, b.dataset.title + ' · 小窗')));
        const playInput = host.querySelector('#md-play-url');
        host.querySelector('#md-play-window').addEventListener('click', () => {
          const u = playInput.value.trim();
          if (!u) { FB.toast('请先填写媒体地址', 'info'); return; }
          FB.embedPlayer(u, '媒体小窗');
        });
        host.querySelectorAll('#md-filter button').forEach((b) =>
          b.addEventListener('click', () => {
            filter = b.dataset.group;
            render();
          })
        );
        host.querySelectorAll('#eco-filter button').forEach((b) =>
          b.addEventListener('click', () => {
            ecoFilter = b.dataset.eco;
            host.querySelectorAll('#eco-filter button').forEach((x) => x.classList.toggle('primary', x === b));
            host.querySelectorAll('[data-eco-card]').forEach((c) => {
              c.style.display = ecoFilter === 'all' || c.dataset.ecoCard === ecoFilter ? '' : 'none';
            });
          })
        );
        host.querySelectorAll('.js-eco-pre').forEach((b) =>
          b.addEventListener('click', async () => {
            try {
              const r = await ctx.api('/api/media/ecosystem/preflight', { method: 'POST', body: JSON.stringify({ ids: [b.dataset.id] }) });
              const d = r.data || {};
              const warn = (d.warnings || []).map((x) => `<li>${esc(x)}</li>`).join('');
              const conflict = (d.conflicts || []).map((x) => `<li>${esc(x.a)} ↔ ${esc(x.b)}：${esc(x.reason)}</li>`).join('');
              FB.drawer('部署预检 · ' + esc(b.dataset.id), `<div class="hint dim tiny mb10">${esc(d.note || '')}</div>
                ${warn || conflict ? `<div class="card mb10"><div class="card-body small"><div class="b">预检提示</div><ul style="margin:6px 0 0 18px">${warn}${conflict}</ul></div></div>` : ''}
                <div class="b mb6">Compose 片段（复制后自行核对镜像/端口/卷）</div>
                <pre class="mono small" style="white-space:pre-wrap;word-break:break-all;background:var(--bg-soft);padding:12px;border-radius:8px">${esc(d.compose || '')}</pre>`, { wide: true });
            } catch (e) { FB.toast(FB.errorText(e), 'err'); }
          })
        );
        host.querySelectorAll('.js-install').forEach((b) =>
          b.addEventListener('click', () => installDrawer(d.templates.find((t) => t.id === b.dataset.id)))
        );
        host.querySelectorAll('.js-stack-check').forEach((b) =>
          b.addEventListener('click', async () => {
            try {
              const r = await ctx.api('/api/media/stack-check', { method: 'POST' });
              const rows = (r.results || []).map((x) => `<tr><td>${esc(x.name)}</td><td>${badge(':' + x.port, 'info')}</td><td>${x.ok ? badge('通过', 'ok') : badge('失败', 'bad')}</td><td class="dim tiny">${x.http ? 'HTTP ' + esc(String(x.http)) : esc(x.error || '无响应')} · ${esc(String(x.ms))}ms</td></tr>`).join('');
              FB.drawer('MoviePilot V3 全栈 · 自检', `<div class="small dim mb10">${esc(r.dir || '')}</div>
                <div class="row mb10" style="gap:8px">${badge('通过 ' + r.summary.ok, 'ok')}${badge('失败 ' + r.summary.fail, r.summary.fail ? 'bad' : 'mute')}</div>
                <div class="table-wrap"><table class="tbl"><thead><tr><th>组件</th><th>端口</th><th>结果</th><th>详情</th></tr></thead><tbody>${rows}</tbody></table></div>
                <div class="hint dim tiny mt10">自检只验证本机端口与 HTTP 活性；账号、API Key、站点索引器和媒体目录一致性仍需按官方文档在 Web 内完成。</div>`, { wide: true });
            } catch (e) {
              FB.toast(FB.errorText(e), 'err');
            }
          })
        );
        host.querySelectorAll('.js-open').forEach((b) =>
          b.addEventListener('click', () => window.open(b.dataset.url, '_blank', 'noopener'))
        );
        host.querySelectorAll('.js-connect').forEach((b) =>
          b.addEventListener('click', () => connectDrawer(d.services.find((s) => s.kind === b.dataset.kind)))
        );
        host.querySelectorAll('.js-scan').forEach((b) =>
          b.addEventListener('click', async () => {
            try {
              await ctx.api('/api/media/scan', { method: 'POST', body: JSON.stringify({ kind: b.dataset.kind }) });
              FB.toast('已触发扫描', 'ok');
            } catch (e) {
              FB.toast(FB.errorText(e), 'err');
            }
          })
        );
        host.querySelectorAll('.js-adopt').forEach((b) =>
          b.addEventListener('click', async () => {
            const yes = await FB.confirm({
              title: '接管现有容器',
              text: '只记录容器、镜像、端口、Compose 路径和挂载；不会停止、重启或重建容器，也不会写入原 Compose。接管后详情为只读。',
              okText: '只读接管',
            });
            if (!yes) return;
            try {
              await ctx.api('/api/media/adopt', { method: 'POST', body: JSON.stringify({ id: b.dataset.id }) });
              FB.toast('已接管，现有容器未改动', 'ok');
              load();
            } catch (e) { FB.toast(FB.errorText(e), 'err'); }
          })
        );
        host.querySelectorAll('.js-dep-act').forEach((b) =>
          b.addEventListener('click', async () => {
            if (b.dataset.act === 'remove') {
              const yes = await FB.confirm({ title: '移除组件', text: '将执行 compose down 并删除部署记录，媒体文件与配置目录保留。', okText: '移除' });
              if (!yes) return;
            }
            try {
              await ctx.api(`/api/media/deploy/${b.dataset.id}/${b.dataset.act}`, { method: 'POST' });
              FB.toast('已提交', 'ok');
              setTimeout(load, 1200);
            } catch (e) {
              FB.toast(FB.errorText(e), 'err');
            }
          })
        );
        host.querySelectorAll('.js-dep-log').forEach((b) =>
          b.addEventListener('click', () => {
            const dep = d.deployments.find((x) => x.id === b.dataset.id);
            if (!dep) return;
            const adopted = !!dep.adopted;
            const pathBase = (p) => String(p || '').split('/').pop();
            const shq = (v) => `'${String(v || '').replace(/'/g, `'\\''`)}'`;
            const cmds = adopted
              ? `# 已接管现有容器，只读记录；以下命令仅供参考，fnbox 不执行\n# 原 Compose: ${dep.composePath || '(未记录)'}\ncd ${shq(dep.dir)}\ndocker compose -f ${shq(pathBase(dep.composePath))} ps\ndocker compose -f ${shq(pathBase(dep.composePath))} logs -f --tail=200`
              : `cd ${shq(dep.dir)}\ndocker compose -f docker-compose.yml up -d --remove-orphans\ndocker compose -f docker-compose.yml restart\ndocker compose -f docker-compose.yml down\ndocker compose -f docker-compose.yml logs -f --tail=200`;
            const dr = FB.drawer(dep.name + ' · 部署详情', `<div class="small dim mb10 mono" style="word-break:break-all">${esc(dep.dir || '')}</div>
              <div class="row mb8"><b>${adopted ? '已接管容器（只读）' : 'Compose（可编辑）'}</b><div class="spacer" style="flex:1"></div>${badge(dep.status, dep.status === 'running' ? 'ok' : dep.status === 'failed' ? 'bad' : 'warn')}</div>
              ${adopted ? `<div class="hint mb8" style="color:var(--amber)">该记录只接管现有容器：不会停止、重启、重建，也不会写入原 Compose。原项目：<span class="mono">${esc(dep.composeProject || '未识别')}</span>${dep.composePath ? ' · <span class="mono">' + esc(dep.composePath) + '</span>' : ''}。如需优化目录/配置，请使用迁移计划并确认。</div>` : ''}
              <textarea id="dep-compose" class="code" spellcheck="false" ${adopted ? 'disabled' : ''} style="width:100%;min-height:280px;resize:vertical;font-size:12px;line-height:1.55">${esc(dep.compose || '')}</textarea>
              <div class="row mt8" style="gap:8px;flex-wrap:wrap">
                ${adopted ? '' : `<button class="btn sm primary" id="dep-save">保存 Compose</button>
                <button class="btn sm ghost" id="dep-redeploy">保存并重新部署</button>`}
                <button class="btn sm ghost" id="dep-copy-compose">复制 Compose</button>
              </div>
              ${(dep.addons || []).length ? `<div class="hint dim tiny mt6">已记录可选增强：${(dep.addons || []).map((a) => esc(ADDON_LABEL[a] || a)).join('、')}；需按「项目扩展：美化与功能」手动配置，不改变 Compose。</div>` : ''}
              <div class="hint dim tiny mt6">${adopted ? '已接管记录为只读；迁移计划会先展示目标目录、挂载差异和命令，不会自动改动现有容器。' : '保存会写回部署目录的 docker-compose.yml；「保存并重新部署」会执行 compose up -d --remove-orphans。fnbox 只执行固定 compose 动作，不执行任意 shell。'}</div>
              <div class="row mt16 mb6"><b>部署命令</b><div class="spacer" style="flex:1"></div><button class="btn sm ghost" id="dep-copy-cmd">复制命令</button></div>
              <pre class="code" id="dep-cmd" style="white-space:pre-wrap">${esc(cmds)}</pre>
              <div class="b mt16 mb6">输出</div><pre class="code" id="dep-out">${esc(dep.output || '（暂无输出）')}</pre>`, { wide: true });
            const ta = dr.body.querySelector('#dep-compose');
            const copy = async (text) => {
              try { await navigator.clipboard.writeText(text); FB.toast('已复制', 'ok'); }
              catch { FB.toast('复制失败，请手动选择文本', 'err'); }
            };
            dr.body.querySelector('#dep-copy-compose').addEventListener('click', () => copy(ta.value));
            dr.body.querySelector('#dep-copy-cmd').addEventListener('click', () => copy(cmds));
            const save = async (redeploy) => {
              if (redeploy) {
                const yes = await FB.confirm({ title: '保存并重新部署', text: '会写回 Compose 并执行 compose up -d --remove-orphans；当前运行中的容器可能被重建。', okText: '重新部署' });
                if (!yes) return;
              }
              try {
                const r = await ctx.api(`/api/media/deploy/${dep.id}/compose`, { method: 'POST', body: JSON.stringify({ id: dep.id, compose: ta.value, redeploy }) });
                dep.compose = ta.value;
                FB.toast(redeploy ? '已保存并开始重新部署' : 'Compose 已保存', 'ok');
                setTimeout(load, redeploy ? 1600 : 300);
              } catch (e) { FB.toast(FB.errorText(e), 'err'); }
            };
            if (!adopted) {
              dr.body.querySelector('#dep-save').addEventListener('click', () => save(false));
              dr.body.querySelector('#dep-redeploy').addEventListener('click', () => save(true));
            }
          })
        );
        if (data.services.some((s) => s.deployStatus && /deploy|start|remov|stop/i.test(s.deployStatus))) setTimeout(load, 2500);
      }

      function serviceCard(s) {
        const conn = s.connection;
        const libs = conn ? conn.libraries.length : 0;
        return `<div class="app-card" style="border-color:${s.running ? 'rgba(52,211,153,.25)' : 'var(--line)'}" data-anchor="svc-${esc(s.kind)}" id="svc-${esc(s.kind)}">
          <div class="app-head"><div class="app-ico" style="background:${KIND_STYLE[s.kind] || 'var(--accent)'}">${icon(GROUP_ICON[s.group] || 'play', 15)}</div>
            <div style="min-width:0"><div class="app-name">${esc(s.name)}</div>
              <div class="dim tiny">${esc(s.category || '媒体服务')}</div></div>
            <div class="spacer" style="flex:1"></div>${s.stack ? badge('全栈', 'ok') : ''}${s.adopted ? badge('已接管', 'info') : ''}${s.imageSource === 'community' ? badge('社区镜像', 'warn') : ''}${s.customImage ? badge('自定义镜像', 'warn') : ''}${badge(s.running ? '运行中' : s.installed ? '已停止' : '未安装', s.running ? 'ok' : s.installed ? 'warn' : 'mute')}</div>
          <div class="app-desc">${s.port ? '端口 <span class="mono">' + esc(String(s.port)) + '</span>' : '未监听端口'}
            ${conn ? ' · 已连接 <b>' + esc(conn.server && conn.server.name ? conn.server.name : '') + '</b>' : ''}
            ${s.version ? ' · v' + esc(s.version) : ''}</div>
          ${s.image ? `<div class="dim tiny mono" style="word-break:break-all">镜像 ${esc(s.image)}${s.imageDigest ? ' · ' + esc(String(s.imageDigest).slice(0, 12)) : ''}${s.customImage ? '（自定义）' : ''}${s.imageSource === 'community' ? ' · 社区/自定义，fnbox 不背书授权与供应链' : ''}</div>` : ''}
          ${(s.addons || []).length ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0">${s.addons.map((a) => badge('可选 ' + (ADDON_LABEL[a] || a), 'warn')).join('')}</div>` : ''}
          ${conn ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0">${badge(libs + ' 个媒体库', 'info')}${conn.user && conn.user.admin ? badge('影视管理员', 'ok') : ''}${conn.libraries.slice(0, 3).map((l) => badge(l.name, 'mute')).join('')}</div>` : ''}
          <div class="app-foot">
            ${s.canAdopt ? `<button class="btn sm ghost js-adopt" data-id="${esc(s.containerId)}" data-kind="${esc(s.kind)}">${icon('link', 12)} 接管现有容器</button>` : ''}
            ${s.installed && s.port ? `<button class="btn sm ghost js-open" data-url="${esc(String(s.url || '').replace('<NAS>', location.hostname))}">${icon('external', 12)} 新窗口打开</button>
            <button class="btn sm ghost js-play" data-url="${esc(String(s.url || '').replace('<NAS>', location.hostname))}" data-title="${esc(s.name)}">${icon('play', 12)} 小窗</button>` : ''}
            ${s.stack && s.running ? `<button class="btn sm ghost js-stack-check">${icon('check', 12)} 一键自检</button>` : ''}
            ${s.canConnect ? `<button class="btn sm ${s.connected ? 'primary' : 'ghost'} js-connect" data-kind="${esc(s.kind)}" ${!canWrite ? 'disabled' : ''}>${icon('lock', 12)} ${s.connected ? '管理连接' : '连接配置'}</button>` : ''}
            ${s.connected && s.canConnect && s.kind !== 'trim' ? `<button class="btn sm ghost js-scan" data-kind="${esc(s.kind)}" ${!canWrite ? 'disabled' : ''}>${icon('refresh', 12)} 扫描</button>` : ''}
          </div>
        </div>`;
      }

      function deploySection(list) {
        return `<div class="card mt16 fade-up"><div class="card-head"><div><div class="card-title">安装任务</div><div class="card-sub">compose up 状态与输出</div></div></div>
          <div class="table-wrap"><table class="tbl"><thead><tr><th>服务</th><th>端口</th><th>状态</th><th>时间</th><th></th></tr></thead><tbody>
          ${list
            .map(
              (x) => `<tr><td><b>${esc(x.name)}</b>${x.adopted ? ' ' + badge('已接管', 'info') : ''}<div class="dim tiny mono">${esc(x.dir || x.containerName || '')}</div></td>
                <td>${badge(String(x.port), 'info')}</td>
                <td>${badge(x.status, x.status === 'running' ? 'ok' : x.status === 'failed' ? 'bad' : 'warn')}</td>
                <td class="dim">${FB.dateTime(x.at)}</td>
                <td class="right nowrap">
                  <button class="btn sm ghost js-dep-log" data-id="${esc(x.id)}" title="详情">${icon('terminal', 12)}</button>
                  ${x.adopted ? '' : `<button class="btn sm ghost js-dep-act" data-id="${esc(x.id)}" data-act="restart" title="重启">${icon('refresh', 12)}</button>
                  <button class="btn sm ghost js-dep-act" data-id="${esc(x.id)}" data-act="remove" title="移除" style="color:#ffb0b0">${icon('trash', 12)}</button>`}
                </td></tr>`
            )
            .join('')}
          </tbody></table></div></div>`;
      }

      async function installDrawer(tpl) {
        if (!tpl) return;
        const pc = await ctx.api(`/api/paths/candidates?tpl=${encodeURIComponent(tpl.id)}`).catch(() => ({ candidates: [], remembered: [] }));
        const remembered = pc.remembered && pc.remembered.length ? pc.remembered : (pc.defaultPaths || []);
        const selectedPaths = new Set(remembered);
        const candidateList = pc.candidates || [];
        const grouped = {};
        for (const c of candidateList) (grouped[c.source] = grouped[c.source] || []).push(c);
        const sourceLabel = { 'docker-root': 'Docker 安装目录', 'compose-dir': 'Compose 项目目录', 'storage-pool': '存储池', appdata: 'fnbox 应用数据', 'media-root': '媒体根目录', settings: '授权目录', manual: '上次选择' };
        const pathCards = Object.entries(grouped).map(([src, list]) => `<div class="path-group">${esc(sourceLabel[src] || src)}</div><div class="path-cards">${list.map((c) => `
          <label class="path-card ${selectedPaths.has(c.path) ? 'on' : ''}" data-path="${esc(c.path)}">
            <div class="row" style="gap:7px"><input type="checkbox" class="mi-path" value="${esc(c.path)}" ${selectedPaths.has(c.path) ? 'checked' : ''} /><b style="font-size:13px">${esc(c.label)}</b></div>
            <div class="path-main mt6">${esc(c.path)}</div>
            <div class="path-meta"><span class="badge ${c.exists ? 'ok' : 'warn'}">${c.exists ? '存在' : '可创建'}</span><span class="badge ${c.writable ? 'ok' : 'bad'}">${c.writable ? '可写' : '不可写'}</span><span class="badge mute">${FB.bytes(c.freeBytes || 0)} 可用</span>${c.fsId ? `<span class="badge mute">fs ${esc(String(c.fsId).slice(-6))}</span>` : ''}</div>
          </label>`).join('')}</div>`).join('');
        const helpRows = tpl.stack
          ? [{ name: 'MoviePilot V3', image: tpl.image, port: '3000 / 3001', note: '总调度：下载器、媒体服务器、索引器、订阅与通知' },
              ...tpl.components.map((c) => ({ name: c.name, image: c.image, port: String(c.port), note: c.note }))]
          : [{ name: tpl.name, image: tpl.image, port: String(tpl.port), note: tpl.desc }];
        const dr = FB.drawer('安装 ' + tpl.name, `
          ${tpl.id === 'emby' ? `<div class="hint dim tiny" style="margin-bottom:10px">默认推荐官方 <span class="mono">emby/embyserver</span>；也允许 <span class="mono">amilys/embyserver</span> 等社区/改造镜像。fnbox 不拦截任何镜像名，仅提示来源、授权与兼容性风险，请自行确认。</div>` : ''}
          ${tpl.warning ? `<div class="card mb10" style="border-color:rgba(251,191,36,.45)"><div class="card-body small" style="line-height:1.7;color:#fcd34d">${icon('warning', 14)} ${esc(tpl.warning)}</div></div>` : ''}
          <div class="card mb12"><div class="card-head"><div><div class="card-title">安装目录</div><div class="card-sub">Docker 同级优先 · 可多选 · 不会弹原生输入层</div></div><div class="spacer"></div>${pc.dockerRoot ? `<span class="badge info mono">${esc(pc.dockerRoot)}</span>` : ''}</div><div class="card-body">
            <div id="mi-paths">${pathCards || '<div class="dim small">未读取到候选目录，请使用下方自定义路径</div>'}</div>
            <label class="fld mt12"><span>自定义路径 ${tpl.group === 'media' ? '（可填第二个目录）' : ''}</span><input id="mi-custom-path" placeholder="/vol1/media" autocomplete="off" /><div class="hint dim tiny">不存在会自动创建；系统保护目录会被拒绝。</div></label>
            <div id="mi-assign" class="path-assign mt12"></div>
            <div id="mi-crossfs" class="hint dim tiny mt8"></div>
          </div></div>
          <div class="grid g2">
            <label class="fld"><span>宿主 Web 端口</span><input id="mi-port" type="number" value="${tpl.port}" min="1" max="65535" ${tpl.fixedPort ? 'readonly' : ''} /></label>
            <div class="fld"><span>默认目录</span><div class="small dim" style="line-height:1.6">${pc.dockerRoot ? 'Docker 同级 media 存在时优先；否则使用可用空间最大的可写候选。' : '按可用空间排序。'}</div></div>
          </div>
          ${tpl.id === 'moviepilot' ? `<div class="hint dim tiny">MoviePilot V3 同时使用 Web 端口与 API 端口（自动取 +1），两者都必须空闲；不映射 Docker Socket。</div>` : ''}
          <div class="card mt12" id="mi-source-card" style="border-color:rgba(251,191,36,.28)"><div class="card-body" style="padding:12px 14px">
            <div class="small b">镜像来源</div>
            <div class="row wrap mt8" style="gap:16px">
              <label class="row" style="gap:7px"><input type="radio" name="mi-source" value="official" checked /><span>官方版 ${badge('推荐', 'ok')}</span></label>
              <label class="row" style="gap:7px"><input type="radio" name="mi-source" value="community" ${(tpl.communityImages || []).length ? '' : 'disabled'} /><span>社区版 ${(tpl.communityImages || []).length ? badge('非官方 · 使用者自担后果', 'warn') : badge('仅官方', 'mute')}</span></label>
              <label class="row" style="gap:7px"><input type="radio" name="mi-source" value="custom" /><span>自定义镜像 ${badge('非官方 · 使用者自担后果', 'warn')}</span></label>
            </div>
            <div id="mi-custom-box" class="mt8" style="display:none">
              <label class="fld"><span>自定义镜像 <span class="dim tiny">完整 repository:tag 或 @sha256，不会自动补 latest</span></span><input id="mi-custom-image" autocomplete="off" placeholder="ghcr.io/owner/image:tag" /></label>
              <div class="hint dim tiny">提交前服务端执行 docker manifest inspect；失败返回 415 EIMAGEINVALID。</div>
            </div>
            <div id="mi-community" class="mt8" style="display:none">
              ${(tpl.communityImages || []).length ? `<div class="grid g2">${tpl.communityImages.map((x, i) => `<label class="fld"><span><input type="radio" name="mi-community-image" value="${esc(x.name + ':' + x.tag)}" ${i === 0 ? 'checked' : ''} /> ${esc(x.name)}:${esc(x.tag)}</span><div class="hint dim tiny">${esc(x.note)} · ${esc(x.license)} · ${esc(x.risk)}</div></label>`).join('')}</div>` : '<div class="hint dim tiny">该模板暂无可信社区源，仅提供官方镜像；仍可在高级区填写自定义镜像并勾选免责。</div>'}
            </div>
            <label class="row mt8" id="mi-risk-wrap" style="gap:7px;display:none"><input type="checkbox" id="mi-risk" /><span class="small">我已了解风险，自行承担后果 <span class="dim tiny">（服务端同样校验，未勾选返回 EIMAGE_CONSENT）</span></span></label>
            <div class="hint dim tiny mt6">官方镜像：<span class="mono">${esc(tpl.officialImage || tpl.image)}</span></div>
          </div></div>

          ${tpl.stack ? `<div class="b mt8 mb6">全栈包含 MoviePilot V3 <span class="dim tiny">（固定 3000 / 3001）</span></div>
          <div class="row" style="gap:12px 18px;flex-wrap:wrap">
            ${tpl.components.map((c) => `<label class="row" style="gap:6px;align-items:flex-start"><input type="checkbox" class="mi-comp" value="${esc(c.id)}" ${c.default ? 'checked' : ''} /><span>${esc(c.name)} <span class="dim tiny">:${c.port} · ${esc(c.note)}<br>镜像：<span class="mono">${esc(c.image)}</span></span></span></label>`).join('')}
          </div>
          <div class="hint dim tiny">host 网络固定端口：qB 18080 / Emby 8096·8920 / Jackett 9117 / Flare 8191 / SubFinder 19040；选中 Jackett 会自动带 FlareSolverr。只有 MP 也可以部署。</div>` : ''}
          ${tpl.libs.length ? `<div class="b mt6 mb6">要创建的媒体库</div>
          <div class="row" style="gap:14px;flex-wrap:wrap">
            ${tpl.libs.map((l) => `<label class="row" style="gap:6px"><input type="checkbox" class="mi-lib" value="${esc(l.type)}" checked /><span>${esc(l.label)} <span class="dim tiny">/${esc(l.dir)}</span></span></label>`).join('')}
          </div>` : ''}
          ${tpl.dirs && tpl.dirs.length ? `<div class="card mt12" style="border-color:var(--line)"><div class="card-body" style="padding:12px 14px">
            <div class="small"><b>自动准备的目录</b> <span class="dim tiny">（同一文件系统，便于硬链接）</span></div>
            <div class="row mt6" style="gap:6px;flex-wrap:wrap">${tpl.dirs.map((d) => badge(d, 'mute')).join('')}</div>
          </div></div>` : ''}
          ${tpl.id === 'transmission' ? `<div class="grid g2 mt12">
            <label class="fld"><span>WebUI 用户名（可选）</span><input id="mi-user" autocomplete="off" placeholder="USER" /></label>
            <label class="fld"><span>WebUI 密码（可选）</span><input id="mi-pass" type="password" autocomplete="new-password" placeholder="PASS" /></label>
          </div>
          <div class="hint dim tiny">按官方说明通过 USER / PASS 设置，写入 Compose 环境变量，不会手改 settings.json。</div>` : ''}
          ${tpl.hardware ? `<label class="row mt12" style="gap:8px"><input type="checkbox" id="mi-hw" ${data.dri ? '' : 'disabled'} /><span>启用硬件转码 <span class="dim tiny">${data.dri ? '/dev/dri 已检测到' : '未检测到 /dev/dri'}</span></span></label>` : ''}
          ${(tpl.id === 'emby' || tpl.stack) ? `<div class="card mt12" style="border-color:rgba(251,191,36,.3)"><div class="card-body" style="padding:12px 14px">
            <div class="small b">Emby 可选增强 <span class="dim tiny">（只记录，不自动改镜像或执行第三方脚本）</span></div>
            <div class="row mt8" style="gap:14px;flex-wrap:wrap">
              <label class="row" style="gap:6px"><input type="checkbox" class="mi-addon" value="beautify" /><span>Emby 美化 <span class="dim tiny">主题 / CustomCssJS / 首页轮播</span></span></label>
              <label class="row" style="gap:6px"><input type="checkbox" class="mi-addon" value="danmaku" /><span>Emby 弹幕 <span class="dim tiny">浏览器脚本或服务端插件</span></span></label>
            </div>
            <div class="hint dim tiny">安装后按「进阶配置与美化」中的项目文档手动配置；选择只写入部署备注，不改变 Compose。</div>
          </div></div>` : ''}
          ${tpl.id === 'plex' ? `<label class="fld mt12"><span>Plex Claim Token（可选）</span><input id="mi-claim" placeholder="claim-xxxx" autocomplete="off" /></label>` : ''}
          <details class="mt12"><summary class="small dim" style="cursor:pointer">高级：时区 / PUID / PGID / 自定义镜像</summary>
            <div class="grid g3 mt10">
              <label class="fld"><span>时区</span><input id="mi-tz" value="Asia/Shanghai" /></label>
              <label class="fld"><span>PUID</span><input id="mi-puid" type="number" value="1000" /></label>
              <label class="fld"><span>PGID</span><input id="mi-pgid" type="number" value="1000" /></label>
            </div>
            ${tpl.stack ? `<div class="small b mt14">自定义镜像 <span class="dim tiny">（可选；留空使用下面对应的官方默认）</span></div>
            <div class="grid g2 mt8">
              <label class="fld"><span>MoviePilot V3 <span class="dim tiny">推荐镜像：<span class="mono">${esc(tpl.image)}</span></span></span><input id="mi-image-mp" class="mi-image" data-comp="mp" placeholder="${esc(tpl.image)}" autocomplete="off" /><div class="row mt4" style="gap:4px;flex-wrap:wrap">${imagePresets('mi-image-mp', 'moviepilot')}</div></label>
              ${tpl.components.map((c) => `<label class="fld"><span>${esc(c.name)} <span class="dim tiny">推荐镜像：<span class="mono">${esc(c.image)}</span></span></span><input id="mi-image-${esc(c.id)}" class="mi-image" data-comp="${esc(c.id)}" placeholder="${esc(c.image)}" autocomplete="off" /><div class="row mt4" style="gap:4px;flex-wrap:wrap">${imagePresets('mi-image-' + c.id, c.id)}</div></label>`).join('')}
            </div>` : `<label class="fld mt12"><span>自定义镜像（可选） <span class="dim tiny">推荐镜像：<span class="mono">${esc(tpl.image)}</span></span></span><input id="mi-image" class="mi-image" placeholder="${esc(tpl.image)}" autocomplete="off" /><div class="row mt4" style="gap:4px;flex-wrap:wrap">${imagePresets('mi-image', tpl.id)}</div></label>`}
            <div class="hint mt8" style="color:var(--amber);line-height:1.65">⚠ 仅提示：不推荐使用非官方镜像。fnbox 不校验、不拦截任何镜像名；留空使用上面的推荐镜像，填写后的来源、架构和兼容性由你负责。</div>
            <div class="hint dim tiny">推荐填写完整 <span class="mono">registry/name:tag</span> 或 <span class="mono">@sha256</span> 摘要；这里只是建议，不是强制格式。</div>
          </details>
          <div class="mt16 row" style="gap:10px">
            <button class="btn primary" id="mi-go">${icon('download', 12)} 创建并启动</button>
            <button class="btn ghost" id="mi-cancel">取消</button>
            <div class="spacer" style="flex:1"></div>${badge(tpl.license, /开源/.test(tpl.license) ? 'ok' : 'info')}
          </div>
          <details class="mt12"><summary class="small dim" style="cursor:pointer">镜像、端口与辅助配置（含说明）</summary>
            <div class="hint dim tiny mt8">默认优先官方镜像；下方自定义镜像留空即使用这里的推荐值。端口为宿主机访问端口，组件间联动地址见说明。</div>
            <div class="table-wrap mt8"><table class="tbl"><thead><tr><th>组件</th><th>推荐镜像</th><th>端口</th><th>用途 / 说明</th></tr></thead><tbody>
              ${helpRows.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td class="mono tiny" style="word-break:break-all">${esc(x.image)}</td><td>${esc(x.port)}</td><td class="small dim">${esc(x.note)}</td></tr>`).join('')}
            </tbody></table></div>
            <div class="small dim mt8" style="line-height:1.7">${tpl.stack ? 'host 网络组件之间用 127.0.0.1 联动：MP 填 qB ' + SCHEME + '127.0.0.1:18080、Emby ' + SCHEME + '127.0.0.1:8096、Jackett ' + SCHEME + '127.0.0.1:9117、Flare ' + SCHEME + '127.0.0.1:8191。媒体根必须同一物理目录，PUID/PGID 全栈一致。' : '安装只负责生成 Compose、目录与容器；账号、API Key、媒体库路径、站点索引器等在各自 Web 内按官方文档完成，fnbox 不伪造登录或密钥流程。'}</div>
          </details>
          ${tpl.guide && tpl.guide.length ? `<details class="mt12"><summary class="small dim" style="cursor:pointer">官方配置步骤（安装后照做）</summary>
            <ol class="small dim mt8" style="line-height:1.8;padding-left:18px">${tpl.guide.map((g) => `<li>${esc(g)}</li>`).join('')}</ol>
          </details>` : ''}
          <div class="hint dim tiny mt10">镜像：<span class="mono">${esc(tpl.image)}</span>${tpl.docs ? ` · <a href="${esc(tpl.docs)}" target="_blank" rel="noopener">官方文档</a>` : ''}</div>
        `, { wide: true, sub: `${tpl.vendor} · ${tpl.license} · 配置口径以官方文档为准` });
        dr.body.querySelector('#mi-cancel').addEventListener('click', dr.close);

        function pickedPaths() {
          const list = [...dr.body.querySelectorAll('.mi-path:checked')].map((x) => x.value);
          const custom = dr.body.querySelector('#mi-custom-path')?.value.trim();
          if (custom && !list.includes(custom)) list.push(custom);
          return list;
        }
        function pathFeet() {
          const map = new Map(candidateList.map((c) => [c.path, c]));
          const list = pickedPaths();
          return list.map((p) => map.get(p) || { path: p, fsId: '', freeBytes: 0, exists: true, writable: true });
        }
        function refreshAssign() {
          const box = dr.body.querySelector('#mi-assign');
          if (!box) return;
          const feet = pathFeet();
          if (!feet.length) { box.innerHTML = '<div class="hint dim tiny">请至少选择一个安装目录</div>'; return; }
          const targets = tpl.libs && tpl.libs.length
            ? tpl.libs.map((l) => ({ key: l.type, label: `${l.label} /${l.dir}`, cls: 'mi-libroot', kind: 'lib' }))
            : (tpl.dirs || []).map((d) => ({ key: d, label: d, cls: 'mi-dirroot', kind: 'dir' }));
          if (!targets.length) { box.innerHTML = ''; return; }
          const prev = {};
          box.querySelectorAll('select').forEach((x) => { prev[(x.dataset.kind || '') + ':' + (x.dataset.key || '')] = x.value; });
          box.innerHTML = `<div class="small b">目录分配 <span class="dim tiny">Movies / TV / Music 可分别挂到不同目录</span></div>` +
            targets.map((t) => `<div class="path-assign-row"><span class="small">${esc(t.label)}</span><select class="${t.cls}" data-key="${esc(t.key)}" data-kind="${esc(t.kind)}">${feet.map((p) => `<option value="${esc(p.path)}" ${((prev[t.kind + ':' + t.key] || feet[0].path) === p.path) ? 'selected' : ''}>${esc(p.path)}</option>`).join('')}</select></div>`).join('');
          box.querySelectorAll('select').forEach((x) => x.addEventListener('change', refreshCrossFs));
          refreshCrossFs();
        }
        function refreshCrossFs() {
          const feet = pathFeet();
          const downloadSel = dr.body.querySelector('.mi-dirroot[data-key="Downloads"]');
          const download = downloadSel ? downloadSel.value : feet[0]?.path;
          const base = candidateList.find((c) => c.path === download);
          const other = feet.find((p) => p.path !== download && base && base.fsId && p.fsId && p.fsId !== base.fsId);
          const box = dr.body.querySelector('#mi-crossfs');
          if (box) box.innerHTML = other ? '<span style="color:var(--amber)">qB/MP 硬链接失效，将走跨盘复制（所选目录不在同一文件系统）。</span>' : '';
        }
        function syncSource() {
          const src = dr.body.querySelector('input[name="mi-source"]:checked')?.value || 'official';
          const community = dr.body.querySelector('#mi-community');
          const customBox = dr.body.querySelector('#mi-custom-box');
          const riskWrap = dr.body.querySelector('#mi-risk-wrap');
          const risk = dr.body.querySelector('#mi-risk');
          const advancedCustom = !!dr.body.querySelector('#mi-image')?.value.trim() || [...dr.body.querySelectorAll('.mi-image')].some((x) => x.value.trim());
          const needRisk = src === 'community' || src === 'custom' || advancedCustom;
          if (community) community.style.display = src === 'community' ? '' : 'none';
          if (customBox) customBox.style.display = src === 'custom' ? '' : 'none';
          if (riskWrap) riskWrap.style.display = needRisk ? 'flex' : 'none';
          const go = dr.body.querySelector('#mi-go');
          if (go) go.disabled = needRisk && !(risk && risk.checked);
        }
        dr.body.querySelectorAll('.mi-path').forEach((cb) => cb.addEventListener('change', () => {
          cb.closest('.path-card')?.classList.toggle('on', cb.checked);
          refreshAssign();
        }));
        dr.body.querySelector('#mi-custom-path')?.addEventListener('input', () => { refreshAssign(); syncSource(); });
        dr.body.querySelectorAll('input[name="mi-source"]').forEach((r) => r.addEventListener('change', syncSource));
        dr.body.querySelector('#mi-risk')?.addEventListener('change', syncSource);
        dr.body.querySelector('#mi-image')?.addEventListener('input', syncSource);
        dr.body.querySelector('#mi-custom-image')?.addEventListener('input', syncSource);
        dr.body.querySelectorAll('.mi-image').forEach((x) => x.addEventListener('input', syncSource));
        refreshAssign();
        syncSource();

        dr.body.querySelectorAll('.mi-preset').forEach((b) => b.addEventListener('click', () => {
          const el = dr.body.querySelector('#' + b.dataset.fill);
          if (el) { el.value = b.dataset.value; el.focus(); syncSource(); }
        }));
        dr.body.querySelectorAll('.mi-comp').forEach((cb) => cb.addEventListener('change', () => {
          const jackett = dr.body.querySelector('.mi-comp[value="jackett"]');
          const flare = dr.body.querySelector('.mi-comp[value="flare"]');
          if (jackett && flare && jackett.checked) flare.checked = true;
        }));
        dr.body.querySelector('#mi-go').addEventListener('click', async () => {
          const roots = pickedPaths();
          if (!roots.length) { FB.toast('请至少选择一个安装目录', 'err'); return; }
          const port = Number(dr.body.querySelector('#mi-port').value);
          const libs = [...dr.body.querySelectorAll('.mi-lib:checked')].map((x) => x.value);
          const components = [...dr.body.querySelectorAll('.mi-comp:checked')].map((x) => x.value);
          const image = dr.body.querySelector('#mi-image')?.value.trim() || '';
          const images = {};
          dr.body.querySelectorAll('.mi-image').forEach((x) => {
            const v = x.value.trim();
            if (x.dataset.comp && v) images[x.dataset.comp] = v;
          });
          const libRoots = {};
          dr.body.querySelectorAll('.mi-libroot').forEach((x) => { if (x.value) libRoots[x.dataset.key] = x.value; });
          const dirRoots = {};
          dr.body.querySelectorAll('.mi-dirroot').forEach((x) => { if (x.value) dirRoots[x.dataset.key] = x.value; });
          const imageSource = dr.body.querySelector('input[name="mi-source"]:checked')?.value || 'official';
          const riskAck = !!dr.body.querySelector('#mi-risk')?.checked;
          const communityImage = dr.body.querySelector('input[name="mi-community-image"]:checked')?.value || '';
          const customImage = dr.body.querySelector('#mi-custom-image')?.value.trim() || '';
          if (imageSource === 'custom' && !customImage) { FB.toast('请填写自定义镜像 repository:tag', 'err'); return; }
          if (imageSource !== 'official' && !riskAck) { FB.toast('社区/自定义镜像必须勾选免责', 'err'); return; }
          if (imageSource === 'custom' && !/^[a-zA-Z0-9][a-zA-Z0-9._\/-]*:[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$/.test(customImage) && !/@sha256:[a-f0-9]{64}$/i.test(customImage)) { FB.toast('自定义镜像必须含显式 tag 或完整 sha256', 'err'); return; }
          const hardware = !!dr.body.querySelector('#mi-hw')?.checked;
          try {
            const r = await ctx.api('/api/media/install', {
              method: 'POST',
              body: JSON.stringify({
                kind: tpl.id,
                roots,
                mediaRoot: roots[0],
                libRoots,
                dirRoots,
                imageSource,
                riskAck,
                communityImage,
                port,
                libs,
                hardware,
                timezone: dr.body.querySelector('#mi-tz').value,
                puid: Number(dr.body.querySelector('#mi-puid').value),
                pgid: Number(dr.body.querySelector('#mi-pgid').value),
                plexClaim: dr.body.querySelector('#mi-claim')?.value || '',
                username: dr.body.querySelector('#mi-user')?.value || '',
                password: dr.body.querySelector('#mi-pass')?.value || '',
                components,
                image: imageSource === 'custom' ? customImage : image,
                images,
                addons: [...dr.body.querySelectorAll('.mi-addon:checked')].map((x) => x.value),
              }),
            });
            FB.toast(r.imageNotice || '安装任务已启动', r.imageNotice ? 'warn' : 'ok');
            progress(r.entry, tpl, dr);
            load();
          } catch (e) {
            FB.toast(FB.errorText(e), 'err');
          }
        });
      }

      function progress(entry, tpl, dr) {
        dr.body.innerHTML = `<div class="row" style="gap:10px">${icon('download', 18)}<b>正在拉取镜像并启动 ${esc(tpl.name)}</b><div class="spacer" style="flex:1"></div>${badge('deploying', 'warn')}</div>
          <div class="hint dim tiny mt6">首次拉取镜像可能需要几分钟，可关闭此窗口；任务会在后台继续。</div>
          <pre class="code mt12" id="md-prog" style="max-height:300px;overflow:auto">等待 Docker 输出…</pre>
          <div id="md-next" class="mt12"></div>`;
        const out = dr.body.querySelector('#md-prog');
        const next = dr.body.querySelector('#md-next');
        let ticks = 0;
        const poll = async () => {
          try {
            const r = await ctx.api('/api/media/deploy');
            const it = (r.list || []).find((x) => x.id === entry.id);
            if (!it) return;
            out.textContent = it.output || '（暂无输出）';
            if (it.status === 'running') {
              const hasApi = (tpl.api || 'none') !== 'none';
              const web = `${SCHEME}${location.hostname}:${it.port}`;
              next.innerHTML = `<div class="card" style="border-color:rgba(52,211,153,.35)"><div class="card-body">
                <div class="row">${icon('check', 16)}<b>已启动</b><div class="spacer" style="flex:1"></div>${badge('running', 'ok')}</div>
                <div class="small dim mt6">打开 <a href="${web}" target="_blank" rel="noopener">${web}</a> ${hasApi ? '完成首次管理员创建，然后回来填 API Key 建库。' : '并按官方文档完成初始化与联动配置。'}</div>
                ${!hasApi && tpl.guide && tpl.guide.length ? `<div class="small dim mt8" style="line-height:1.7">下一步：${esc(tpl.guide[0])}</div>` : ''}
                ${(it.addons || []).length ? `<div class="hint dim tiny mt8">已记录可选增强：${(it.addons || []).map((a) => esc(ADDON_LABEL[a] || a)).join('、')}。它们不是容器，需按「进阶配置与美化」手动配置。</div>` : ''}
                <div class="row mt12" style="gap:8px;flex-wrap:wrap">
                  <button class="btn primary sm" id="md-open">${icon('external', 12)} 打开 Web</button>
                  ${hasApi ? `<button class="btn sm ghost" id="md-cfg">${icon('lock', 12)} 去连接并建库</button>` : ''}
                  ${tpl.docs ? `<a class="btn sm ghost" href="${esc(tpl.docs)}" target="_blank" rel="noopener">${icon('external', 12)} 官方文档</a>` : ''}
                </div>
              </div></div>`;
              next.querySelector('#md-open').addEventListener('click', () => window.open(web, '_blank', 'noopener'));
              next.querySelector('#md-cfg')?.addEventListener('click', () => {
                dr.close();
                const svc = { kind: tpl.id, name: tpl.name, url: web, port: it.port, canCreateLibrary: ['jellyfin', 'emby'].includes(tpl.id), connection: null, canConnect: true };
                connectDrawer(svc);
              });
              load();
              return;
            }
            if (it.status === 'failed') {
              next.innerHTML = `<div class="card" style="border-color:rgba(248,113,113,.4)"><div class="card-body"><div class="row">${icon('warning', 16)}<b>启动失败</b></div><div class="small dim mt6">查看上方输出；常见原因是端口冲突、镜像拉取失败或目录权限。</div></div></div>`;
              return;
            }
            if (++ticks < 90) setTimeout(poll, 2000);
          } catch {}
        };
        setTimeout(poll, 1500);
      }

      async function connectDrawer(svc) {
        if (!svc) return;
        const tpl = data.templates.find((t) => t.id === svc.kind);
        if (svc.canConnect === false || (tpl && tpl.api === 'none')) {
          FB.toast('该组件没有可连接的 API，请直接打开 Web 按官方文档配置', 'warn');
          if (svc.url) window.open(String(svc.url).replace('<NAS>', location.hostname), '_blank', 'noopener');
          return;
        }
        const conn = svc.connection;
        const defaultUrl = svc.url ? String(svc.url).replace('<NAS>', location.hostname) : `${SCHEME}${location.hostname}:${svc.port || (tpl && tpl.port) || 8096}`;
        const dr = FB.drawer(svc.name + ' · 连接与媒体库', conn ? renderConn(conn, svc, tpl) : `
          <div class="card mb10"><div class="card-body small" style="line-height:1.7">
            ${svc.kind === 'trim' ? '在浏览器登录影视后，从 DevTools → Application → Cookies 复制 <b>Trim-MC-token</b> 的值粘贴到下面。token 只会保存在本机（600 权限）。' : '先在服务器网页完成首次管理员创建，再生成 API Key / Token。配置只保存在本机应用数据目录。'}
          </div></div>
          <label class="fld"><span>服务器地址</span><input id="mc-url" value="${esc(defaultUrl)}" placeholder="192.168.1.10:${svc.port || 8096}" /></label>
          <label class="fld mt10"><span>${svc.kind === 'trim' ? '影视 token' : 'API Key / Token'}</span><input id="mc-token" type="password" autocomplete="off" placeholder="粘贴 token" /></label>
          <div class="hint dim tiny">${esc((tpl && tpl.tokenHelp) || '')}</div>
          <div class="row mt16"><button class="btn primary" id="mc-go" ${!canWrite ? 'disabled' : ''}>${icon('link', 12)} 连接并读取</button>
            <div class="spacer" style="flex:1"></div><a class="btn ghost sm" href="${esc(defaultUrl.replace(/\/(v)?$/, '') + (svc.kind === 'trim' ? '/v' : ''))}" target="_blank" rel="noopener">${icon('external', 12)} 打开网页</a></div>
          <div class="mt12" id="mc-result"></div>
        `, { wide: true, sub: tpl ? tpl.vendor + ' · ' + tpl.license : 'fnOS 原生影视' });

        if (conn) {
          bindConnActions(dr, conn, svc, tpl);
          return;
        }
        dr.body.querySelector('#mc-go')?.addEventListener('click', async () => {
          const btn = dr.body.querySelector('#mc-go');
          btn.disabled = true;
          try {
            const r = await ctx.api('/api/media/connect', {
              method: 'POST',
              body: JSON.stringify({ kind: svc.kind, url: dr.body.querySelector('#mc-url').value.trim(), token: dr.body.querySelector('#mc-token').value.trim() }),
            });
            FB.toast('连接成功', 'ok');
            dr.close();
            connectDrawer({ ...svc, connection: r.connection });
            load();
          } catch (e) {
            btn.disabled = false;
            dr.body.querySelector('#mc-result').innerHTML = `<div class="hint" style="color:#ffb0b0">${esc(FB.errorText(e))}</div>`;
          }
        });
      }

      function renderConn(conn, svc, tpl) {
        const libs = conn.libraries || [];
        return `<div class="row" style="gap:10px">${icon('check', 16)}<b>${esc(conn.server && conn.server.name ? conn.server.name : svc.name)}</b>
            ${badge('已连接', 'ok')}<div class="spacer" style="flex:1"></div><span class="dim tiny">${esc(conn.url || '')}</span></div>
          ${conn.server && conn.server.version ? `<div class="dim tiny mt6">版本 ${esc(conn.server.version)}</div>` : ''}
          <div class="b mt16 mb6">媒体库（${libs.length}）</div>
          ${libs.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>名称</th><th>类型</th><th>路径</th><th></th></tr></thead><tbody>
            ${libs.map((l) => `<tr><td>${esc(l.name)}</td><td>${badge(LIB_LABEL[l.type] || l.type || '—', 'mute')}</td>
              <td class="dim tiny">${esc((l.paths || []).join(' / ') || '—')}</td>
              <td class="right">${svc.kind === 'plex' ? `<button class="btn sm ghost js-plex-scan" data-key="${esc(l.id)}" ${!canWrite ? 'disabled' : ''}>${icon('refresh', 12)} 扫描</button>` : ''}</td></tr>`).join('')}
            </tbody></table></div>` : '<div class="hint dim">暂无媒体库</div>'}
          ${conn.recent && conn.recent.length ? `<div class="b mt16 mb6">最近播放</div><div class="small dim" style="line-height:1.8">${conn.recent.map((r) => esc(r.title)).join(' · ')}</div>` : ''}
          ${['jellyfin', 'emby'].includes(svc.kind) ? `<div class="card mt16"><div class="card-body">
            <div class="b">新建媒体库</div><div class="hint dim tiny">路径使用容器内路径，例如 /media/Movies</div>
            <div class="grid g3 mt10">
              <label class="fld"><span>名称</span><input id="ml-name" placeholder="电影" /></label>
              <label class="fld"><span>类型</span><select id="ml-type"><option value="movies">电影</option><option value="tvshows">剧集</option><option value="music">音乐</option><option value="books">电子书</option></select></label>
              <label class="fld"><span>容器路径</span><input id="ml-path" value="/media/Movies" /></label>
            </div>
            <button class="btn primary sm mt10" id="ml-add" ${!canWrite ? 'disabled' : ''}>${icon('plus', 12)} 创建并扫描</button>
            <span class="hint dim tiny" style="margin-left:8px">创建后会自动刷新媒体库列表</span>
          </div></div>` : ''}
          ${svc.kind === 'trim' ? `<div class="hint dim tiny mt12">影视新用户默认没有媒体库权限，需要在「影视 → 设置 → 用户 → 新用户默认权限设置」中授权；这一步目前没有公开 API。</div>` : ''}
          <div class="row mt16"><a class="btn ghost sm" href="${esc(conn.url + (svc.kind === 'trim' ? '/v' : ''))}" target="_blank" rel="noopener">${icon('external', 12)} 打开管理页</a>
            <div class="spacer" style="flex:1"></div><button class="btn ghost sm" id="mc-refresh">${icon('refresh', 12)} 刷新数据</button>
            <button class="btn danger sm" id="mc-off" ${!canWrite ? 'disabled' : ''}>断开</button></div>`;
      }

      function bindConnActions(dr, conn, svc, tpl) {
        dr.body.querySelector('#mc-refresh')?.addEventListener('click', async () => {
          try {
            await ctx.api('/api/media/refresh', { method: 'POST', body: JSON.stringify({ kind: svc.kind }) });
            FB.toast('已刷新', 'ok');
            dr.close();
            load();
          } catch (e) {
            FB.toast(FB.errorText(e), 'err');
          }
        });
        dr.body.querySelector('#mc-off')?.addEventListener('click', async () => {
          const yes = await FB.confirm({ title: '断开连接', text: '只删除本机保存的 token，不影响媒体服务器。', okText: '断开' });
          if (!yes) return;
          try {
            await ctx.api('/api/media/disconnect', { method: 'POST', body: JSON.stringify({ kind: svc.kind }) });
            dr.close();
            load();
          } catch (e) {
            FB.toast(FB.errorText(e), 'err');
          }
        });
        dr.body.querySelectorAll('.js-plex-scan').forEach((b) =>
          b.addEventListener('click', async () => {
            try {
              await ctx.api('/api/media/scan', { method: 'POST', body: JSON.stringify({ kind: 'plex', section: b.dataset.key }) });
              FB.toast('已触发 Plex 扫描', 'ok');
            } catch (e) {
              FB.toast(FB.errorText(e), 'err');
            }
          })
        );
        dr.body.querySelector('#ml-add')?.addEventListener('click', async () => {
          const btn = dr.body.querySelector('#ml-add');
          btn.disabled = true;
          try {
            const r = await ctx.api('/api/media/libraries', {
              method: 'POST',
              body: JSON.stringify({
                kind: svc.kind,
                name: dr.body.querySelector('#ml-name').value.trim(),
                type: dr.body.querySelector('#ml-type').value,
                paths: [dr.body.querySelector('#ml-path').value.trim()],
              }),
            });
            FB.toast('媒体库已创建', 'ok');
            dr.close();
            connectDrawer({ ...svc, connection: r.connection });
            load();
          } catch (e) {
            btn.disabled = false;
            FB.toast(FB.errorText(e), 'err');
          }
        });
      }

      await load();
      return () => clearTimeout(timer);
    },
  };
})();
