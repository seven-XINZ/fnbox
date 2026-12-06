(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;

  function row(o) {
    return `<div class="guide-row">
      <div class="guide-ico">${icon(o.icon || 'check', 17)}</div>
      <div class="guide-main">
        <div class="row wrap"><b>${esc(o.title)}</b>${o.badge || ''}</div>
        <div class="dim small mt6">${o.desc}</div>
        ${o.hint ? `<div class="hint dim tiny mt6">${o.hint}</div>` : ''}
      </div>
      <div class="guide-act">${o.actions || ''}</div>
    </div>`;
  }

  M.guide = {
    async mount(host, ctx) {
      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>检查联动状态…</h4></div>`;
      const [session, onepanel, apps, files, root, docker, fnos] = await Promise.all([
        ctx.api('/api/session').catch(() => ({})),
        ctx.api('/api/onepanel').catch(() => ({ installed: false })),
        ctx.api('/api/apps').catch(() => ({ discovered: [], catalog: [], docker: {} })),
        ctx.api('/api/files/scopes').catch(() => ({ fnos: [], root: ['/'] })),
        ctx.api('/api/auth/root').catch(() => ({ configured: false })),
        ctx.api('/api/docker').catch(() => ({ available: false, running: 0 })),
        ctx.api('/api/fnos/status').catch(() => ({ configured: false, available: false })),
      ]);

      const acc = session.localAccounts || 0;
      const nas = session.authMode === 'fnos';
      const disc = (apps.discovered || []).length;
      const fnosRoots = (files.fnos || []).length;
      const dockerOn = !!docker.available || !!(apps.docker && apps.docker.available);

      host.innerHTML = `
        <div class="card fade-up guide-hero">
          <div class="row" style="align-items:flex-start;gap:14px">
            <div class="app-ico" style="width:44px;height:44px;background:linear-gradient(135deg,#4f8cff,#7c5cff)">${icon('link', 19)}</div>
            <div style="flex:1;min-width:0">
              <div style="font-size:20px;font-weight:700">功能联动与配置引导</div>
              <div class="dim small mt6">按顺序核对：登录 → 实例纳管 → 安装配置 → 日常使用。每项都给出当前状态与下一步按钮；不会自动安装或修改现有容器。</div>
            </div>
            <div class="right dim tiny">开发者 / 发布者<br><b style="color:var(--text)">seven/xinz</b><br>
              <a href="https://github.com/seven-XINZ/fnbox" target="_blank" rel="noopener" style="color:var(--accent)">FnBox 仓库</a><br><a href="https://github.com/seven-XINZ/moviepilot-v3-stack" target="_blank" rel="noopener" style="color:var(--accent)">MoviePilot 栈</a>
            </div>
          </div>
        </div>

        <div class="grid g4 mt16">
          <div class="card stat"><div class="stat-top"><span class="ico">${icon('lock', 15)}</span>登录方式</div><div class="stat-value" style="font-size:20px">${nas ? 'NAS 账号' : acc ? 'FnBox 账号' : '开放/密码'}</div><div class="stat-foot">${badge(nas ? 'fnOS 本机校验' : '本地', nas ? 'ok' : 'info')}</div></div>
          <div class="card stat"><div class="stat-top"><span class="ico">${icon('docker', 15)}</span>运行容器</div><div class="stat-value" style="font-size:20px">${docker.running ?? '—'}</div><div class="stat-foot">${dockerOn ? 'Docker 可用' : '不可用'}</div></div>
          <div class="card stat"><div class="stat-top"><span class="ico">${icon('search', 15)}</span>自动纳管</div><div class="stat-value" style="font-size:20px">${disc}</div><div class="stat-foot">Compose / 容器 / fnOS 应用</div></div>
          <div class="card stat"><div class="stat-top"><span class="ico">${icon('terminal', 15)}</span>运行身份</div><div class="stat-value" style="font-size:20px">${root.configured ? 'root' : '非 root'}</div><div class="stat-foot">单点执行器 + 审计</div></div>
        </div>

        <div class="card mt16 fade-up"><div class="card-head"><div><div class="card-title">逐项联动</div><div class="card-sub">点击右侧按钮直接跳转；带“打开”的会新开标签访问对应 Web</div></div></div>
          <div class="card-body">
            ${row({
              icon: 'lock', title: '① NAS 账号一键登录',
              badge: badge(nas ? '已启用 · ' + esc(session.user || '') : '待确认', nas ? 'ok' : 'warn'),
              desc: '登录页与飞牛影视同构：输入 NAS 账号和密码，由 fnOS 本机账号体系校验；成功后签发 HttpOnly 会话，FnBox 不保存密码。',
              hint: '其它账号只在 FnBox 设置里创建，映射为管理员或只读访客，不写入 fnOS 用户库。',
              actions: `<button class="btn sm" data-go="settings">${icon('settings', 12)} 登录设置</button>`
            })}
            ${row({
              icon: 'users', title: '② FnBox 内部其它账号',
              badge: badge(acc ? acc + ' 个可用' : '未创建', acc ? 'ok' : 'mute'),
              desc: '“使用其它账号登录”不是 fnOS 用户，而是 FnBox 自己维护的账号。管理员可在设置里创建、改角色或删除。',
              hint: '账号密码用 scrypt 散列保存；只读账号不能执行启动、删除、写入等操作。',
              actions: `<button class="btn sm" data-go="settings">${icon('plus', 12)} 管理本地账号</button>`
            })}
            ${row({
              icon: 'terminal', title: '③ 1Panel 实例纳管',
              badge: onepanel.installed ? badge(onepanel.running ? '运行中' : '已停止', onepanel.running ? 'ok' : 'warn') : badge('未安装', 'mute'),
              desc: '检测本机原生 1Panel，显示版本、端口与状态；可打开、启动、停止、重启。卸载前必须二次确认，只调用 1pctl uninstall，不删除 Docker 容器、Compose 或数据卷。',
              hint: root.configured ? '应用以 root 运行，可以直接执行启停和卸载。' : '若运行身份不是 root，启停/卸载会被拒绝，不会静默降级。',
              actions: `${onepanel.installed ? `<a class="btn sm" href="${esc(onepanel.url)}" target="_blank" rel="noopener">${icon('external', 12)} 打开</a><button class="btn sm ghost" data-go="docker" data-anchor="app-onepanel">${icon('settings', 12)} 管理</button>` : `<button class="btn sm ghost" data-go="docker">${icon('search', 12)} 去 Docker 页检测</button>`}`
            })}
            ${row({
              icon: 'docker', title: '④ Docker 直达与局部刷新',
              badge: badge(dockerOn ? docker.running + ' 个运行' : '未启用', dockerOn ? 'ok' : 'warn'),
              desc: '点击“运行中/已停止”统计块会跳到对应容器列表；每个容器后的地址和端口可直接打开 Web。刷新只更新数据面板，不重建整个页面，并保留列表滚动位置。',
              actions: `<button class="btn sm" data-go="docker" data-anchor="docker-overview">${icon('play', 12)} 打开 Docker</button>`
            })}
            ${row({
              icon: 'apps', title: '⑤ 项目安装与配置向导',
              badge: badge('全部手动', 'info'),
              desc: '初始化不自动安装任何项目。在应用目录点“安装”后弹出配置框：宿主端口、数据目录、时区、PUID/PGID、镜像、容器名、网络模式和附加环境变量；每项都有说明，留空使用默认值。',
              hint: '安装只生成 FnBox 自己的 Compose；不会改动已有容器或 1Panel 项目。',
              actions: `<button class="btn sm" data-go="apps">${icon('download', 12)} 去安装</button>`
            })}
            ${row({
              icon: 'search', title: '⑥ 已有项目自动发现',
              badge: badge(disc ? disc + ' 个已纳管' : '暂未发现', disc ? 'ok' : 'mute'),
              desc: 'FnBox 按 Docker Compose 项目、单容器和 fnOS 本机应用自动分组，显示运行状态、端口与可打开地址；点击卡片右侧地址即可直接打开，无需重新安装。',
              actions: `<button class="btn sm" data-go="apps">${icon('search', 12)} 查看已发现</button>`
            })}
            ${row({
              icon: 'files', title: '⑦ 文件管理双目录层',
              badge: badge(fnosRoots ? '飞牛层已授权' : '飞牛层未授权', fnosRoots ? 'ok' : 'warn'),
              desc: '文件管理顶部可切换“飞牛层 / 根目录层”。飞牛层只显示已授权目录，可读写；根目录层显示 / 系统目录，默认只读，便于定位文件而不误改系统。',
              hint: '飞牛层需要先在应用设置里授权目录；根目录层会隐藏 proc/sys/dev 等危险目录。',
              actions: `<button class="btn sm" data-go="files">${icon('folder', 12)} 打开文件</button><button class="btn sm ghost" data-go="settings">${icon('lock', 12)} 授权</button>`
            })}
            ${row({
              icon: 'play', title: '⑧ 媒体小窗与全屏',
              badge: badge('已就绪', 'ok'),
              desc: '在文件管理双击视频/音频会以右下角小窗播放；点击视频画面或“全屏”按钮切换为覆盖全屏，Esc 或“小窗”返回。小窗不阻塞后台刷新。',
              actions: `<button class="btn sm" data-go="files">${icon('play', 12)} 试播媒体</button><button class="btn sm ghost" data-go="media">${icon('media', 12)} 媒体中心</button>`
            })}
            ${row({
              icon: 'shield', title: '⑨ Root 受控授权',
              badge: badge(root.configured ? '已保存' : '未设置', root.configured ? 'ok' : 'warn'),
              desc: '设置时只把 root 密码用于一次性写入 /etc/sudoers.d/fnbox 固定命令白名单，密码不落盘；之后受控操作只走 sudo -n，FnBox 不提供任意 root shell API。',
              hint: '保存后可点“校验”测试；失败会提示，不会影响其它功能。',
              actions: `<button class="btn sm" data-go="settings">${icon('settings', 12)} 设置 Root</button>`
            })}
            ${row({
              icon: 'link', title: '⑩ fnOS 原生接口与降级',
              badge: fnos.configured || fnos.available ? badge('已连接', 'ok') : badge('本机降级', 'info'),
              desc: '本机部署优先使用 fnOS 原生认证、应用和存储接口；远程接口未配置时，用户、应用、存储等页面会自动降级，不影响 Docker、文件和设置。',
              actions: `<button class="btn sm" data-go="settings">${icon('settings', 12)} fnOS 连接</button>`
            })}
            ${row({
              icon: 'download', title: '⑪ 安全更新链路',
              badge: badge('Ed25519 + SHA256', 'info'),
              desc: '只从 GitHub 官方清单读取版本；清单 Ed25519 签名、安装包 SHA256 双校验，任一失败即拒绝。更新前自动备份配置，安装后保留用户配置。',
              hint: '设置页「安全更新」可检查并更新；不会从任意 URL 拉取，不使用 curl | bash。',
              actions: `<button class="btn sm" data-go="settings">${icon('refresh', 12)} 检查更新</button>`
            })}
            ${row({
              icon: 'media', title: '⑫ MoviePilot 栈逐项联动',
              badge: badge('MP / Emby / qB / Jackett / Flare / SubFinder', 'info'),
              desc: 'MoviePilot 3000/3001、Emby 8096·8920、qBittorrent 18080、Jackett 9117、FlareSolverr 8191、SubFinder 19040。每项安装后在媒体中心单独引导填地址与 API Key，不做假自动登录。',
              hint: 'host 网络组件之间用 127.0.0.1 联动；媒体根必须同一物理目录，PUID/PGID 全栈一致。',
              actions: `<button class="btn sm" data-go="media">${icon('media', 12)} 逐项配置</button>`
            })}
            ${row({
              icon: 'link', title: '⑬ 开发者与发布信息',
              badge: badge('seven/xinz', 'info'),
              desc: '开发者与发布者均为 seven/xinz；FnBox 仓库为 github.com/seven-XINZ/fnbox，MoviePilot 栈为 seven-XINZ/moviepilot-v3-stack。',
              actions: `<a class="btn sm ghost" href="https://github.com/seven-XINZ/fnbox" target="_blank" rel="noopener">${icon('external', 12)} FnBox</a><a class="btn sm ghost" href="https://github.com/seven-XINZ/moviepilot-v3-stack" target="_blank" rel="noopener">${icon('external', 12)} MP 栈</a>`
            })}
          </div>
        </div>`;

      host.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => FB.goto('/' + b.dataset.go, b.dataset.anchor ? '#' + b.dataset.anchor : '')));
    },
  };
})();
