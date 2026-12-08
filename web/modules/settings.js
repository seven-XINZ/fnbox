(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;

  M.settings = {
    async mount(host, ctx) {
      let s;
      try { s = await ctx.api('/api/settings'); }
      catch (e) { host.innerHTML = FB.empty('warning', '读取设置失败', esc(e.message)); return; }
      const st = s.settings;
      const fnos = await ctx.api('/api/fnos/status').catch(() => ({ configured: false }));
      const sess = (ctx.state && ctx.state.session) || {};
      const isAdmin = (sess.role || 'admin') === 'admin';
      const nx = fnos.authAvailable || fnos.configured;
      const authMode = sess.authMode || (nx ? 'fnos' : s.authEnabled ? 'local' : (sess.localAccounts ? 'account' : 'open'));
      const accounts = Number(sess.localAccounts || 0);
      const sourceLabels = {
        'nas-token': '飞牛桌面会话',
        'nas-sso': '飞牛原生授权',
        'fnos': 'NAS 账号密码',
        'fnbox-user': 'fnbox 账号',
        'local': '本机访问密码',
        'open': '本机直连（未设登录）',
      };
      const who = (sourceLabels[sess.source] || '本机直连（未设登录）') + (sess.user ? ' ' + sess.user : '');

      host.innerHTML = `
        <div class="card mb10" style="${isAdmin ? 'border-color:rgba(52,211,153,.28)' : 'border-color:rgba(251,191,36,.35)'}">
          <div class="card-body" style="padding:13px 18px">
            <div class="row" style="gap:10px">
              ${icon(isAdmin ? 'shield' : 'lock', 16)}
              <span class="small">${isAdmin
                ? '当前身份：' + esc(who) + ' · 具备管理员权限，可执行全部写操作。'
                : '当前为只读账号（飞牛普通用户），只能查看；所有写操作会被服务端拒绝。'}</span>
              <div class="spacer" style="flex:1"></div>
              ${FB.badge(isAdmin ? '管理员' : '只读', isAdmin ? 'ok' : 'warn')}
            </div>
          </div>
        </div>

        ${isAdmin ? '' : '<div class="card mb10"><div class="card-body small" style="color:var(--muted)">如需管理，请用飞牛管理员账号重新登录；或在应用中心为该账号授予管理员角色。</div></div>'}

        <div class="grid g2">
          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">访问权限</div><div class="card-sub">${nx ? '已由飞牛原生管理员账户接管' : authMode === 'account' ? 'fnbox 本地账号登录（' + accounts + ' 个）' : s.authEnabled ? '本机密码已启用（兜底）' : '未启用，内网可信时可保持'}</div></div>
              <div class="spacer"></div>${badge(nx ? '飞牛原生权限' : authMode === 'account' ? 'fnbox 账号' : s.authEnabled ? '已保护' : '免登录', (nx || authMode === 'account' || s.authEnabled) ? 'ok' : 'warn')}</div>
            <div class="card-body">
              ${nx ? `<div class="hint" style="color:var(--muted);line-height:1.7">登录、写权限和管理员身份全部沿用 fnOS：管理员可写，普通用户只读。本机访问密码已停用，避免绕过飞牛权限。</div>` : authMode === 'account' ? `<div class="hint" style="color:var(--muted);line-height:1.7">已启用 fnbox 本地账号登录；账号在「用户与权限」中创建与管理。${s.authEnabled ? '本机访问密码同时作为兜底。' : '未启用本机访问密码。'}</div>` : `${s.authEnabled ? `<label class="fld"><span>当前密码</span><input type="password" id="pw-cur" autocomplete="current-password" /></label>` : ''}
              <label class="fld"><span>新密码（留空则关闭密码）</span><input type="password" id="pw-new" placeholder="至少 6 位" autocomplete="new-password" /></label>
              <button class="btn primary sm" id="pw-save">${icon('lock', 12)} 保存密码</button>
              <div class="hint dim tiny mt10">scrypt 散列后存于应用私有目录（600 权限），不会上传。</div>
`}
              <div class="hint dim tiny mt10">本地账号 → <a href="#/users">用户与权限</a>；操作审计 → <a href="#/audit">审计</a>；MCP 与 Token → <a href="#/access">接入与令牌</a>。</div>
            </div>
          </div>

          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">fnOS 原生接口</div><div class="card-sub">通过私有 WebSocket 读取用户 / 应用 / 系统入口 / 存储池</div></div>
              <div class="spacer"></div><span class="led ${fnos.connected ? 'ok' : fnos.configured ? 'warn' : 'info'}"></span></div>
            <div class="card-body">
              <div class="form-row">
                <label class="fld"><span>NAS 地址</span><input type="text" id="fn-host" value="${esc(fnos.host || '')}" placeholder="192.168.1.10" /></label>
                <label class="fld"><span>端口</span><input type="number" id="fn-port" value="${fnos.port || 5666}" placeholder="5666" /></label>
              </div>
              <div class="form-row">
                <label class="fld"><span>用户名</span><input type="text" id="fn-user" value="${esc(fnos.username || '')}" /></label>
                <label class="fld"><span>密码</span><input type="password" id="fn-pass" placeholder="${fnos.passwordSet ? '已保存，留空则不修改' : 'NAS 登录密码'}" /></label>
              </div>
              <div class="row wrap">
                <button class="btn sm" id="fn-test">${icon('wifi', 12)} 测试连接</button>
                <button class="btn sm primary" id="fn-connect">${icon('check', 12)} 保存并连接</button>
                ${fnos.configured ? `<button class="btn sm ghost" id="fn-disconnect">断开</button>` : ''}
              </div>
              <div class="hint dim tiny mt10">管理员账号只用于校验「谁在登录」，实际接口仍以已保存的服务账号执行；建议同时设置本机访问密码，fnOS 不可达时仍能进入。</div>
              <div class="mt10 small" id="fn-result">${fnos.connected ? '<span class="badge ok">已连接</span> ' + esc(fnos.host) + (fnos.viaToken ? ' · 令牌免密' : '') : fnos.configured ? '<span class="dim">已配置但未建立会话：' + esc(fnos.lastError || '') + '</span>' : '<span class="dim">未配置。fnOS 关闭该接口时其余本地功能不受影响。</span>'}</div>
            </div>
          </div>
        </div>

        <div class="grid g2 mt16">
          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">存储授权</div><div class="card-sub">文件管理只能访问这些目录</div></div></div>
            <div class="card-body">
              <div class="row wrap mb10" id="root-chips">${(s.roots || []).map((r) => badge(r, 'info')).join('') || '<span class="dim tiny">尚未授权</span>'}</div>
              <div class="row"><input type="text" id="root-new" placeholder="/vol1/1000" /><button class="btn sm" id="root-add">添加</button></div>
              <div class="hint dim tiny mt10">fnOS 会通过环境变量注入授权目录（应用设置 → 可访问的文件）。若存在系统授权，以系统为准；手工添加仅作补充。</div>
            </div>
          </div>

          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">界面与通知</div></div></div>
            <div class="card-body">
              <div class="form-row">
                <label class="fld"><span>刷新间隔（秒）</span><input type="number" id="st-refresh" value="${st.refreshSec}" min="1" max="60" /></label>
                <label class="fld"><span>操作二次确认</span><br><label class="switch"><input type="checkbox" id="st-confirm" ${st.dangerConfirm ? 'checked' : ''}/><i></i> 危险操作需确认</label></label>
              </div>
              <label class="fld"><span>界面主题</span><select id="st-theme">${[['dark','深色（默认）'],['light','浅色（同 token 反相）'],['custom','自定义主题色']].map(([k,v]) => `<option value="${k}" ${(st.theme || 'dark') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
              <div class="fld" style="margin-top:12px"><span>自定义背景图</span>
                <div class="row"><input type="file" id="st-bg-file" accept="image/*" style="flex:1" /><button class="btn sm ghost" id="st-bg-clear">清除</button></div>
                <div class="st-bg-preview" id="st-bg-preview"><span class="dim tiny">未设置背景图；建议上传 1600px 以内的 JPG/PNG，客户端会自动压缩。</span></div>
                <label class="row mt8"><span class="small">背景不透明度</span><input type="range" id="st-bg-opacity" min="0.05" max="0.8" step="0.05" value="${esc(String(st.backgroundOpacity || 0.28))}" style="flex:1" /><span class="mono tiny" id="st-bg-opacity-v">${esc(String(st.backgroundOpacity || 0.28))}</span></label>
              </div>
              <div class="fld" style="margin-top:12px"><span style="display:block;font-size:11.5px;color:var(--muted);margin-bottom:6px">主题色</span>
                <div class="row" id="st-accent">${['#4f8cff', '#22d3ee', '#a78bfa', '#34d399', '#fbbf24'].map((c) => `<button class="btn ico" data-c="${c}" style="background:${c};border:0;width:26px;height:26px;border-radius:8px"></button>`).join('')}</div>
              </div>
              <div class="fld" id="st-weather" style="margin-top:16px;padding-top:16px;border-top:1px solid var(--line)">
                <span style="display:flex;align-items:center;gap:8px">仪表盘天气 <span class="badge mute" id="st-weather-state">读取中</span></span>
                <label class="switch" style="margin:8px 0"><input type="checkbox" id="st-weather-enabled" ${st.weather?.enabled ? 'checked' : ''}/><i></i> 在仪表盘显示天气</label>
                <div class="row" style="gap:8px;align-items:flex-end">
                  <label class="fld" style="flex:1"><span>城市</span><input type="text" id="st-weather-city" value="${esc(st.weather?.city || '')}" placeholder="例如：杭州" /></label>
                  <button class="btn sm ghost" id="st-weather-search" type="button">${icon('search', 12)} 查坐标</button>
                </div>
                <div class="row" style="gap:8px;align-items:flex-end;margin-top:8px">
                  <label class="fld" style="flex:1"><span>坐标</span><select id="st-weather-place"><option value="">先搜索城市，或使用已保存坐标</option></select></label>
                  <label class="fld" style="width:92px"><span>单位</span><select id="st-weather-unit"><option value="C" ${(st.weather?.unit || 'C') === 'C' ? 'selected' : ''}>°C</option><option value="F" ${st.weather?.unit === 'F' ? 'selected' : ''}>°F</option></select></label>
                </div>
                <div class="hint dim tiny" id="st-weather-hint">${st.weather?.lat !== null && st.weather?.lat !== undefined ? `已保存：${esc(st.weather.city || '')} ${esc(String(st.weather.lat))}, ${esc(String(st.weather.lon))}` : '不读取浏览器定位，也不会按 IP 推测；由管理员手动选择城市。'}</div>
                <button class="btn sm" id="st-weather-save" type="button" style="margin-top:8px">${icon('check', 12)} 保存天气设置</button>
              </div>
              <div class="hint dim tiny" style="margin-top:16px">告警 Webhook 与静默时段已移至 <a href="#/alerts#alert-notify">告警中心 → 通知路由</a>。</div>
              <button class="btn primary sm" id="st-save">${icon('check', 12)} 保存</button>
            </div>
          </div>
        </div>

        <div class="card mt16 fade-up" id="root-card">
            <div class="card-head"><div><div class="card-title">Root 权限</div><div class="card-sub">由你决定是否允许系统级操作</div></div><div class="spacer"></div><span id="root-badge" class="badge info">读取中</span></div>
            <div class="card-body">
              <label class="switch" style="margin-bottom:10px"><input type="checkbox" id="root-toggle" ${isAdmin ? '' : 'disabled'} /><i></i> 允许 fnbox 使用 root 权限</label>
              <div id="root-state" class="small dim">读取运行身份…</div>
              <div class="hint dim tiny mt10">关闭后立即拒绝新的系统级命令、终端、SMART、systemctl、appcenter-cli、root 目录写入、镜像拉取/变更、备份与更新；只读监控和 Docker 只读查询保留。已启动的任务和子进程不会被自动回收。<br>说明：安装包仍按 <span class="mono">fpk/config/privilege</span> 的身份启动；本开关是应用层闸门。要获得真正非 root 进程，需要使用非 root 安装包。</div>
              <div class="hint tiny mt8" id="root-msg"></div>
            </div>
        </div>

        <div class="card mt16 fade-up" id="docker-config" data-anchor="docker-config">
          <div class="card-head"><div><div class="card-title">Docker 配置</div><div class="card-sub">读写 /etc/docker/daemon.json · 写入前自动备份并校验，重启需二次确认</div></div><div class="spacer"></div><span class="badge ok">可读写</span></div>
          <div class="card-body" id="dc-body"><div class="dim small">读取中…</div></div>
        </div>

        <div class="card mt16 fade-up">
          <div class="card-head"><div><div class="card-title">安全更新</div><div class="card-sub">只从 GitHub 官方清单下载，Ed25519 签名 + SHA256 双校验</div></div><div class="spacer"></div><span class="badge info">验签更新</span></div>
          <div class="card-body">
            <div id="up-state" class="small dim">尚未检查。更新包必须通过发布签名校验；验签失败会拒绝安装。</div>
            <div class="row wrap mt12">
              <button class="btn sm" id="up-check">${icon('refresh', 12)} 检查更新</button>
              <button class="btn sm ghost" id="up-apply" style="display:none">立即更新</button>
            </div>
            <div class="hint dim tiny mt10">更新前自动备份配置；安装失败不会删除数据目录。不会从任意 URL 拉取更新，也不使用 curl | bash。</div>
          </div>
        </div>

        <div class="card mt16 fade-up">
          <div class="card-head"><div class="card-title">安装与联动策略</div><div class="spacer"></div><span class="badge info">手动安装</span></div>
          <div class="card-body small dim" style="line-height:1.8">
            fnbox 初始化、启动和升级时<b>不会自动安装任何项目</b>。应用中心/媒体中心只展示模板，点击安装后才会创建 Compose；安装前会弹出配置框，每个字段都有说明、默认值和“留空使用默认”的规则。fnbox 只管理自己创建的 Compose 与容器；已有 Docker 容器可查看和操作，但不接管 1Panel 等外部实例，也不修改外部 Compose。点击端口即可打开对应 Web。
          </div>
        </div>

        <div class="card mt16 fade-up">
          <div class="card-head"><div class="card-title">关于与导出</div></div>
          <div class="card-body">
            <dl class="kv">
              <dt>版本</dt><dd>v${s.version}</dd>
              <dt>开发者 / 发布者</dt><dd>seven/xinz</dd>
              <dt>fnbox 仓库</dt><dd><a href="https://github.com/seven-XINZ/fnbox" target="_blank" rel="noopener" style="color:var(--accent)">github.com/seven-XINZ/fnbox</a></dd>
              <dt>隐私政策</dt><dd><a href="https://github.com/seven-XINZ/fnbox/blob/main/PRIVACY.md" target="_blank" rel="noopener" style="color:var(--accent)">PRIVACY.md</a></dd>
              <dt>用户许可</dt><dd><a href="https://github.com/seven-XINZ/fnbox/blob/main/EULA.md" target="_blank" rel="noopener" style="color:var(--accent)">EULA.md</a></dd>
              <dt>第三方许可</dt><dd><a href="https://github.com/seven-XINZ/fnbox/blob/main/THIRD_PARTY_NOTICES.md" target="_blank" rel="noopener" style="color:var(--accent)">THIRD_PARTY_NOTICES.md</a></dd>
              <dt>MoviePilot 栈</dt><dd><a href="https://github.com/seven-XINZ/moviepilot-v3-stack" target="_blank" rel="noopener" style="color:var(--accent)">github.com/seven-XINZ/moviepilot-v3-stack</a></dd>
              <dt>数据目录</dt><dd class="mono">${esc(s.dataDir)}</dd>
              <dt>运行方式</dt><dd>Node 单进程 · 零第三方依赖 · root 进程 · Root 权限由下方开关控制</dd>
              <dt>fnOS 兼容性</dt><dd id="st-compat"><span class="dim tiny">检测中…</span></dd>
            </dl>
            <div class="row wrap mt16">
              <button class="btn sm" id="st-export">${icon('download', 12)} 导出配置</button>
              <button class="btn sm ghost" data-go="logs">查看日志</button>
            </div>
          </div>
        </div>`;


      /* ---------- Root 权限开关 ---------- */
      let rootSec = { processRoot: false, enabled: false, uid: null, canEnable: false };
      const rootBadge = host.querySelector('#root-badge');
      const rootStateEl = host.querySelector('#root-state');
      const rootToggle = host.querySelector('#root-toggle');
      const rootMsg = host.querySelector('#root-msg');
      function paintRoot() {
        if (rootBadge) {
          rootBadge.textContent = !rootSec.processRoot ? '当前非 root' : rootSec.enabled ? '已开启' : '已关闭';
          rootBadge.className = 'badge ' + (!rootSec.processRoot ? 'warn' : rootSec.enabled ? 'ok' : 'mute');
        }
        if (rootStateEl) rootStateEl.textContent = !rootSec.processRoot
          ? `当前进程 uid ${rootSec.uid ?? '?'}，不是 root；开关仍可控制应用层特权，但实际系统权限受 OS 限制，特权功能会自动降级。`
          : rootSec.enabled
            ? `当前以 root 运行（uid ${rootSec.uid}），并允许系统级操作。命令仍经白名单执行器，危险动作仍需确认。`
            : `当前进程仍是 root（uid ${rootSec.uid}），但应用层已禁止系统级操作；只读监控与 Docker 只读查询保留。`;
        if (rootToggle) {
          rootToggle.checked = !!rootSec.enabled;
          rootToggle.disabled = !isAdmin || !rootSec.canEnable;
        }
      }
      async function loadRoot() {
        try {
          const r = await ctx.api('/api/settings/security');
          rootSec = r.security || rootSec;
          paintRoot();
        } catch (e) { if (rootStateEl) rootStateEl.textContent = '读取 Root 权限失败：' + e.message; }
      }
      loadRoot();
      rootToggle?.addEventListener('change', async () => {
        const want = rootToggle.checked;
        const ok = await FB.confirm({
          title: want ? '开启 Root 权限' : '关闭 Root 权限',
          text: want
            ? '开启后 fnbox 可调用 Docker 变更、SMART、systemctl、appcenter-cli、终端、root 目录写入、备份和更新。这些操作仍经白名单与审计。'
            : '关闭后将立即拒绝新的系统级命令，并结束所有终端会话；已启动的任务/子进程不会被自动回收。只读监控和 Docker 只读查询保留。',
          okText: want ? '确认开启' : '确认关闭',
        });
        if (!ok) { rootToggle.checked = !want; return; }
        rootToggle.disabled = true;
        try {
          const r = await ctx.api('/api/settings/security', {
            method: 'PUT',
            body: JSON.stringify({ rootEnabled: want, confirm: want ? 'ROOT_ON' : 'ROOT_OFF' }),
          });
          rootSec = r.security || rootSec;
          paintRoot();
          if (rootMsg) rootMsg.textContent = want ? 'Root 权限已开启。' : `Root 权限已关闭，结束终端 ${r.closedTerminals || 0} 个。`;
          FB.toast(want ? 'Root 权限已开启' : 'Root 权限已关闭', 'ok');
        } catch (e) {
          rootToggle.checked = !want;
          rootToggle.disabled = !isAdmin || !rootSec.canEnable;
          if (rootMsg) rootMsg.textContent = '切换失败：' + e.message;
          FB.toast(e.message, 'err');
        }
      });

      /* ---------- Docker 配置（可读写） ---------- */
      async function loadDockerConfig() {
        const box = host.querySelector('#dc-body');
        if (!box) return;
        let c;
        try { c = await ctx.api('/api/docker/config'); }
        catch (e) { box.innerHTML = `<div class="small dim">读取失败：${esc(e.message)}</div>`; return; }
        const sm = c.summary || {};
        const arr = (x) => (Array.isArray(x) && x.length ? x.map((v) => `<span class="badge mute mono">${esc(v)}</span>`).join(' ') : '<span class="dim">未配置</span>');
        const raw = c.raw || (c.data ? JSON.stringify(c.data, null, 2) + '\n' : '{}\n');
        box.innerHTML = `<dl class="kv">
          <dt>Socket</dt><dd class="mono">${esc(c.socket)}</dd>
          <dt>镜像加速</dt><dd>${arr(sm.registryMirrors)}</dd>
          <dt>私有仓库</dt><dd>${arr(sm.insecureRegistries)}</dd>
          <dt>IPv6</dt><dd>${sm.ipv6 ? '启用' : '未启用'}</dd>
          <dt>日志切割</dt><dd>${esc(sm.logDriver || 'json-file')}${sm.logMaxSize ? ' · ' + esc(sm.logMaxSize) + ' × ' + esc(sm.logMaxFile || '1') : ''}</dd>
          <dt>iptables</dt><dd>${sm.iptables ? '启用' : '关闭'}</dd>
          <dt>NVIDIA GPU</dt><dd>${sm.nvidia ? '已配置' : '未配置'}</dd>
          <dt>Live restore</dt><dd>${sm.liveRestore ? '启用' : '未启用'}</dd>
        </dl>
        ${c.ok === false ? `<div class="hint mt12" style="color:var(--warn,#fbbf24)">当前 daemon.json 解析失败：${esc(c.error || '未知错误')}。修正下面的 JSON 后保存即可。</div>` : ''}
        <label class="fld mt12"><span>daemon.json（直接编辑，保存前做 JSON 与关键字段校验）</span><textarea id="dc-json" class="code" spellcheck="false" rows="14" style="width:100%;min-height:260px;resize:vertical;font-size:12px;line-height:1.55" ${isAdmin ? '' : 'disabled'}>${esc(raw)}</textarea></label>
        <div id="dc-msg" class="hint dim tiny mt8">原文件：<span class="mono">${esc(c.file)}</span>${c.backup ? ` · 最近备份：<span class="mono">${esc(c.backup)}</span>` : ''}</div>
        <div class="row wrap mt10">
          <button class="btn sm primary" id="dc-save" ${isAdmin ? '' : 'disabled'}>${icon('check', 12)} 保存配置</button>
          <button class="btn sm danger" id="dc-save-restart" ${isAdmin ? '' : 'disabled'}>${icon('refresh', 12)} 保存并重启 Docker</button>
          <button class="btn sm ghost" id="dc-rollback" ${isAdmin && c.backup ? '' : 'disabled'} ${c.backup ? '' : 'style="display:none"'}>${icon('backup', 12)} 回滚最近备份</button>
        </div>
        <div class="hint dim tiny mt10">保存会先备份原文件，再原子写入并回读校验；失败自动回滚。重启使用 systemctl restart docker.service，未启用 live-restore 时运行中的容器会按重启策略变化。</div>`;
        const msg = (text, bad) => { const el = box.querySelector('#dc-msg'); if (el) { el.textContent = text; el.style.color = bad ? 'var(--bad,#f87171)' : 'var(--ok,#34d399)'; } };
        async function save(restart) {
          let data;
          try { data = JSON.parse(box.querySelector('#dc-json').value || '{}'); }
          catch (e) { msg('JSON 解析失败：' + e.message, true); return; }
          if (restart) {
            const ok = await FB.confirm({ title: '保存并重启 Docker', text: '将写入 daemon.json 并执行 systemctl restart docker.service。未启用 live-restore 时，运行中的容器可能按重启策略重启。', okText: '确认重启' });
            if (!ok) return;
          }
          const btn = box.querySelector(restart ? '#dc-save-restart' : '#dc-save');
          if (btn) btn.disabled = true;
          msg(restart ? '正在写入并重启 Docker…' : '正在写入并回读校验…');
          try {
            const body = { data, confirm: 'DOCKER_DAEMON' };
            if (restart) { body.restart = true; body.restartConfirm = 'DOCKER_RESTART'; }
            const r = await ctx.api('/api/docker/config', { method: 'POST', body: JSON.stringify(body) });
            FB.toast(r.restarted ? '配置已保存，Docker 已重启' : '配置已保存，重启后生效', 'ok', 6000);
            loadDockerConfig();
          } catch (e) {
            msg(e.message + (e.code === 'ERESTART' ? '（配置已写入并备份，可回滚）' : ''), true);
            if (btn) btn.disabled = false;
          }
        }
        box.querySelector('#dc-save')?.addEventListener('click', () => save(false));
        box.querySelector('#dc-save-restart')?.addEventListener('click', () => save(true));
        box.querySelector('#dc-rollback')?.addEventListener('click', async () => {
          const ok = await FB.confirm({ title: '回滚 Docker 配置', text: '将用最近一份 fnbox 备份覆盖 daemon.json；当前文件会再备份一份。', okText: '回滚' });
          if (!ok) return;
          try {
            const r = await ctx.api('/api/docker/config/rollback', { method: 'POST', body: JSON.stringify({ confirm: 'DOCKER_ROLLBACK' }) });
            FB.toast(r.restartRequired ? '已回滚，重启 Docker 后生效' : '已回滚', 'ok', 6000);
            loadDockerConfig();
          } catch (e) { msg('回滚失败：' + e.message, true); }
        });
      }
      loadDockerConfig();

      /* ---------- 安全更新 ---------- */
      let upData = null;
      host.querySelector('#up-check')?.addEventListener('click', async () => {
        const st = host.querySelector('#up-state');
        st.textContent = '正在校验发布清单…';
        try {
          const r = await ctx.api('/api/update/check', { method: 'POST', body: '{}' });
          upData = r;
          st.textContent = r.update ? `发现新版本 v${r.latest}（当前 v${r.current}），签名已校验。` : `当前已是最新版本 v${r.current}。`;
          const btn = host.querySelector('#up-apply');
          if (btn) btn.style.display = r.update ? '' : 'none';
        } catch (e) { st.textContent = '检查失败：' + e.message; }
      });
      host.querySelector('#up-apply')?.addEventListener('click', async () => {
        if (!upData || !upData.update) return;
        const ok = await FB.confirm({ title: '更新到 v' + upData.latest, text: '将下载并校验签名、备份配置后安装；fnbox 会自动重启。', okText: '下载并更新' });
        if (!ok) return;
        try {
          const r = await ctx.api('/api/update/apply', { method: 'POST', body: JSON.stringify({ confirm: 'UPDATE_FNBOX' }) });
          FB.toast(r.message || '更新已提交', 'ok', 7000);
        } catch (e) { FB.toast(e.message, 'err', 8000); }
      });

      /* ---------- 密码 ---------- */
      host.querySelector('#pw-save')?.addEventListener('click', async () => {
        const body = { password: host.querySelector('#pw-new').value };
        if (s.authEnabled) body.current = host.querySelector('#pw-cur').value;
        try {
          await ctx.api('/api/auth/password', { method: 'POST', body: JSON.stringify(body) });
          FB.toast(body.password ? '密码已更新，下次访问生效' : '已关闭访问密码');
          FB.go('settings');
        } catch (e) { FB.toast(e.message, 'err'); }
      });

      /* ---------- fnOS ---------- */
      const fnBody = () => {
        const body = {
          host: host.querySelector('#fn-host').value.trim(),
          port: Number(host.querySelector('#fn-port').value) || 5666,
          username: host.querySelector('#fn-user').value.trim(),
        };
        const pass = host.querySelector('#fn-pass').value;
        if (pass) body.password = pass;
        return body;
      };
      host.querySelector('#fn-test').addEventListener('click', async () => {
        const b = fnBody();
        if (!b.password) { if (!fnos.passwordSet) { FB.toast('请填写密码', 'err'); return; } b.password = ''; }
        host.querySelector('#fn-result').innerHTML = '<span class="dim">测试中…</span>';
        try {
          if (!b.password) throw new Error('测试连接需要重新输入密码');
          const r = await ctx.api('/api/fnos/test', { method: 'POST', body: JSON.stringify(b) });
          host.querySelector('#fn-result').innerHTML = `<span class="badge ok">连接成功</span> 用户 ${esc(r.user?.user || b.username)} · 系统入口 ${r.apps}`;
        } catch (e) { host.querySelector('#fn-result').innerHTML = `<span class="badge bad">失败</span> ${esc(e.message)}`; }
      });
      host.querySelector('#fn-connect').addEventListener('click', async () => {
        const b = fnBody();
        if (!b.password && !fnos.passwordSet) { FB.toast('请填写密码', 'err'); return; }
        host.querySelector('#fn-result').innerHTML = '<span class="dim">连接中…</span>';
        try {
          const r = await ctx.api('/api/fnos/connect', { method: 'POST', body: JSON.stringify(b) });
          FB.toast('已连接 ' + b.host);
          host.querySelector('#fn-result').innerHTML = `<span class="badge ok">已连接</span> ${esc(r.user?.user || b.username)} · 入口 ${r.apps}`;
          setTimeout(() => FB.go('settings'), 900);
        } catch (e) { host.querySelector('#fn-result').innerHTML = `<span class="badge bad">失败</span> ${esc(e.message)}`; }
      });
      host.querySelector('#fn-disconnect')?.addEventListener('click', async () => {
        try { await ctx.api('/api/fnos/disconnect', { method: 'POST' }); FB.toast('已断开'); FB.go('settings'); } catch (e) { FB.toast(e.message, 'err'); }
      });

      /* ---------- 授权目录 ---------- */
      host.querySelector('#root-add').addEventListener('click', async () => {
        const p = host.querySelector('#root-new').value.trim();
        if (!p) return;
        try {
          const r = await ctx.api('/api/settings/roots', { method: 'POST', body: JSON.stringify({ roots: [...(s.roots || []), p] }) });
          if (r.invalid && r.invalid.length) FB.toast(r.invalid[0].path + '：' + r.invalid[0].reason, 'err');
          else FB.toast('已添加');
          if (r.note) FB.toast(r.note, 'info', 5000);
          FB.go('settings');
        } catch (e) { FB.toast(e.message, 'err'); }
      });

      /* ---------- 外观与通知 ---------- */
      let background = st.background || '';
      let bgOpacity = Number(st.backgroundOpacity || 0.28);
      const bgPreview = host.querySelector('#st-bg-preview');
      const bgOpacityEl = host.querySelector('#st-bg-opacity');
      function paintBg() {
        document.documentElement.style.setProperty('--bg-image', background ? `url("${background}")` : 'none');
        document.documentElement.style.setProperty('--bg-opacity', String(bgOpacity));
        if (bgPreview) bgPreview.innerHTML = background ? `<img src="${background}" alt="背景预览" />` : '<span class="dim tiny">未设置背景图；建议上传 1600px 以内的 JPG/PNG，客户端会自动压缩。</span>';
        const val = host.querySelector('#st-bg-opacity-v'); if (val) val.textContent = String(bgOpacity);
      }
      paintBg();
      host.querySelector('#st-bg-file')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0]; if (!file) return;
        try {
          const data = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
          const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = data; });
          const max = 1600; const scale = Math.min(1, max / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas'); canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          background = canvas.toDataURL('image/jpeg', 0.82);
          paintBg();
          if (background.length > 3600000) { FB.toast('图片仍偏大，请换更小的图', 'err'); background = ''; paintBg(); }
        } catch (err) { FB.toast('读取图片失败', 'err'); }
      });
      host.querySelector('#st-bg-clear')?.addEventListener('click', () => { background = ''; paintBg(); });
      bgOpacityEl?.addEventListener('input', () => { bgOpacity = Number(bgOpacityEl.value || 0.28); paintBg(); });
      let accent = st.accent || '#4f8cff';
      const themeEl = host.querySelector('#st-theme');
      document.documentElement.dataset.theme = st.theme || 'dark';
      themeEl?.addEventListener('change', () => { document.documentElement.dataset.theme = themeEl.value; });
      host.querySelectorAll('#st-accent [data-c]').forEach((b) => b.addEventListener('click', () => {
        accent = b.dataset.c;
        document.documentElement.style.setProperty('--accent', accent);
      }));
      host.querySelector('#st-save').addEventListener('click', async () => {
        const body = {
          refreshSec: Number(host.querySelector('#st-refresh').value) || 3,
          dangerConfirm: host.querySelector('#st-confirm').checked,
          accent,
          theme: themeEl?.value || 'dark',
          background,
          backgroundOpacity: bgOpacity,
        };
        try { await ctx.api('/api/settings', { method: 'POST', body: JSON.stringify(body) }); FB.toast('设置已保存'); }
        catch (e) { FB.toast(e.message, 'err'); }
      });

      const wState = host.querySelector('#st-weather-state');
      const wEnabled = host.querySelector('#st-weather-enabled');
      const wCity = host.querySelector('#st-weather-city');
      const wPlace = host.querySelector('#st-weather-place');
      const wUnit = host.querySelector('#st-weather-unit');
      const wHint = host.querySelector('#st-weather-hint');
      let wPick = Number.isFinite(Number(st.weather?.lat)) && st.weather?.lat !== null ? { city: st.weather?.city || '', lat: Number(st.weather.lat), lon: Number(st.weather.lon) } : null;
      const paintWeather = () => {
        if (!wState) return;
        wState.className = 'badge ' + (st.weather?.enabled ? 'ok' : 'mute');
        wState.textContent = st.weather?.enabled ? '已开启' : '未开启';
      };
      paintWeather();
      host.querySelector('#st-weather-search')?.addEventListener('click', async () => {
        const q = wCity.value.trim();
        if (!q) { FB.toast('请输入城市名称', 'warn'); return; }
        try {
          const r = await ctx.api('/api/weather/geocode?q=' + encodeURIComponent(q));
          const list = r.list || [];
          wPlace.innerHTML = list.length
            ? list.map((x, i) => `<option value="${i}">${esc(x.name)}${x.admin ? ' · ' + esc(x.admin) : ''}${x.country ? ' · ' + esc(x.country) : ''}</option>`).join('')
            : '<option value="">未找到，请换一个名称</option>';
          if (list.length) {
            const x = list[0];
            wPick = { city: x.name, lat: x.latitude, lon: x.longitude };
            wHint.textContent = `已选择：${x.name} ${x.latitude}, ${x.longitude}`;
            wPlace.onchange = () => {
              const y = list[Number(wPlace.value) || 0];
              if (y) { wPick = { city: y.name, lat: y.latitude, lon: y.longitude }; wHint.textContent = `已选择：${y.name} ${y.latitude}, ${y.longitude}`; }
            };
          }
        } catch (e) { FB.toast(e.message, 'err'); }
      });
      host.querySelector('#st-weather-save')?.addEventListener('click', async () => {
        if (!wPick) { FB.toast('请先搜索并选择城市坐标', 'warn'); return; }
        try {
          const r = await ctx.api('/api/settings/weather', { method: 'PUT', body: JSON.stringify({ enabled: !!wEnabled.checked, city: wPick.city, lat: wPick.lat, lon: wPick.lon, unit: wUnit.value }) });
          st.weather = r.weather;
          paintWeather();
          wHint.textContent = `已保存：${r.weather.city} ${r.weather.lat}, ${r.weather.lon}`;
          FB.toast(r.unavailable ? '天气设置已保存；上游暂不可用' : '天气设置已保存', r.unavailable ? 'warn' : 'ok');
        } catch (e) { FB.toast(e.message, 'err'); }
      });

      host.querySelector('#st-export').addEventListener('click', () => window.open(FB.url('/api/settings/export'), '_blank'));
      host.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => FB.go(b.dataset.go)));

      const compatEl = host.querySelector('#st-compat');
      if (compatEl) {
        ctx.api('/api/compat').then((r) => {
          const bads = (r.checks || []).filter((c) => c.ok === false);
          const un = (r.unverified || []).length;
          const badgeCls = r.healthy ? 'ok' : 'warn';
          const text = r.healthy ? '核心探测通过' : `${bads.length} 项降级`;
          const startup = r.startup && r.startup.at ? ` · 启动 ${esc(new Date(r.startup.at).toLocaleTimeString())}` : '';
          const live = r.lastCheckedAt ? ` · 实时 ${esc(new Date(r.lastCheckedAt).toLocaleTimeString())}` : '';
          const uv = un ? ` · ${un} 项未验证（不可视为正常）` : '';
          const ver = r.fnosVersion ? ` · fnOS ${esc(r.fnosVersion)}` : '';
          compatEl.innerHTML = `<span class="badge ${badgeCls}">${text}</span> <span class="dim tiny">${esc((bads[0] || {}).message || '')}${startup}${live}${uv}${ver}</span>`;
        }).catch((e) => { compatEl.innerHTML = `<span class="badge bad">探测失败</span> <span class="dim tiny">${esc(e.message)}</span>`; });
      }
      if (!isAdmin) {
        host.querySelectorAll('.btn.primary, #pw-save, #fn-test, #fn-connect, #root-add, #st-save, #fn-disconnect').forEach((b) => {
          b.disabled = true;
          b.title = '只读账号无法修改设置';
        });
      }

      this.refresh = async () => FB.go('settings');
    },
  };
})();
