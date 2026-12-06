(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;

  M.users = {
    async mount(host, ctx) {
      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 24)}</div><h4>读取用户信息…</h4></div>`;
      let d;
      try { d = await ctx.api('/api/users'); }
      catch (e) { host.innerHTML = FB.empty('warning', '读取失败', esc(e.message)); return; }

      const cur = await ctx.api('/api/users/current').catch(() => null);
      const isFnos = d.source === 'fnos';
      const canWrite = ((ctx.state && ctx.state.session && ctx.state.session.role) || 'admin') === 'admin';

      host.innerHTML = `
        ${!isFnos ? `<div class="card mb10" style="border-color:${d.nativeAuth ? 'rgba(79,140,255,.3)' : 'rgba(251,191,36,.3)'}"><div class="card-body" style="padding:13px 18px">
          <div class="row" style="gap:10px">${icon(d.nativeAuth ? 'check' : 'warning', 16)}<span class="small">${esc(d.reason || 'fnOS 原生接口未连接')}</span>
          <div class="spacer" style="flex:1"></div><button class="btn sm ghost" data-go="settings">${d.nativeAuth ? '连接更多能力' : '去连接'}</button></div></div></div>` : ''}

        <div class="grid g-1-2">
          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">当前身份</div><div class="card-sub">fnOS 会话用户</div></div></div>
            <div class="card-body">
              <div class="row" style="gap:14px">
                <div class="avatar" style="width:46px;height:46px;border-radius:12px;display:grid;place-items:center;background:rgba(79,140,255,.14);font-weight:700">${esc(String((cur && cur.user && cur.user.user) || 'U').slice(0, 1).toUpperCase())}</div>
                <div><div class="b">${esc((cur && cur.user && cur.user.user) || d.source + ' 账号')}</div>
                <div class="dim tiny">${cur && cur.user && cur.user.uid !== undefined ? 'uid ' + cur.user.uid : (cur && cur.source === 'session' ? 'fnOS 会话账号' : '本地进程身份')}</div></div>
              </div>
              <div class="mt16"></div>
              <dl class="kv">
                <dt>数据来源</dt><dd>${isFnos ? 'fnOS 原生接口' : (d.nativeAuth ? '飞牛账号已验证 · 本机账号只读' : 'Linux /etc/passwd（只读）')}</dt>
                <dt>管理员</dt><dd>${cur && cur.user ? (cur.user.admin ? badge('是', 'info') : badge('否', 'mute')) : '—'}</dt>
                <dt>令牌</dt><dd>${badge(ctx.state.lastDash && ctx.state.lastDash.fnos.viaToken ? '长效免密' : '按需登录', 'mute')}</dd>
              </dl>
            </div>
          </div>

          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">账号列表</div><div class="card-sub">${isFnos ? '来自 fnOS user.list' : (d.nativeAuth ? '本机飞牛账号，只读' : '系统账号，仅供查看')}</div></div>
              <div class="spacer"></div>${badge(String((d.users || []).length) + ' 个', 'mute')}</div>
            <div class="table-wrap"><table class="tbl"><thead><tr><th>用户</th><th>UID</th><th>角色</th><th>状态</th><th></th></tr></thead><tbody>
              ${(d.users || []).map((u) => `<tr>
                <td><div class="row"><span class="led ${u.admin ? 'info' : 'ok'}"></span><b>${esc(u.user)}</b></div></td>
                <td class="mono">${u.uid ?? '—'}</td>
                <td>${u.admin ? badge('管理员', 'info') : badge('成员', 'mute')}</td>
                <td>${u.online === undefined ? '<span class="dim">—</span>' : u.online ? badge('在线', 'ok') : badge('离线', 'mute')}</td>
                <td class="right">${isFnos && u.admin && canWrite ? `<button class="btn sm ghost js-pwd" data-name="${esc(u.user)}">${icon('lock', 12)} 改密</button>` : ''}</td>
              </tr>`).join('') || `<tr><td colspan="5">${FB.empty('users', '无账号', '')}</td></tr>`}
            </tbody></table></div>
          </div>
        </div>

        ${d.groups && d.groups.length ? `<div class="card mt16 fade-up"><div class="card-head"><div class="card-title">用户组</div></div>
          <div class="card-body"><div class="row wrap">${d.groups.slice(0, 24).map((g) => badge(`${g.name} (${g.gid})`, 'mute')).join('')}</div></div></div>` : ''}`;

      host.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => FB.go(b.dataset.go)));
      host.querySelectorAll('.js-pwd').forEach((b) => b.addEventListener('click', () => {
        FB.modal({
          title: '修改密码 · ' + b.dataset.name,
          body: `<label class="fld"><span>新密码</span><input type="password" id="np" placeholder="至少 6 位" /></label>
            <div class="hint dim tiny">通过 fnOS user.changePassword 接口修改，请确认当前账号具备权限。</div>`,
          okText: '修改',
          onOk: async (box) => {
            const pwd = box.querySelector('#np').value;
            if (pwd.length < 6) { FB.toast('密码过短', 'err'); return false; }
            await ctx.api(`/api/users/${encodeURIComponent(b.dataset.name)}/password`, { method: 'POST', body: JSON.stringify({ password: pwd }) });
            FB.toast('密码已修改'); return true;
          },
        });
      }));
      this.refresh = async () => FB.go('users');
    },
  };
})();
