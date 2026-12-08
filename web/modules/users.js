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
      const sess = (ctx.state && ctx.state.session) || {};
      const localSession = sess.authMode === 'local-account';
      const canWrite = ((ctx.state && ctx.state.session && ctx.state.session.role) || 'admin') === 'admin';

      host.innerHTML = `
        ${!isFnos ? `<div class="card mb10" style="border-color:${d.nativeAuth ? 'rgba(79,140,255,.3)' : 'rgba(251,191,36,.3)'}"><div class="card-body" style="padding:13px 18px">
          <div class="row" style="gap:10px">${icon(d.nativeAuth ? 'check' : 'warning', 16)}<span class="small">${esc(d.reason || 'fnOS 原生接口未连接')}</span>
          <div class="spacer" style="flex:1"></div><button class="btn sm ghost" data-go="settings">${d.nativeAuth ? '连接更多能力' : '去连接'}</button></div></div></div>` : ''}

        <div class="grid g-1-2">
          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">当前身份</div><div class="card-sub">${localSession ? 'fnbox 本地账号' : 'fnOS 会话用户'}</div></div></div>
            <div class="card-body">
              <div class="row" style="gap:14px">
                <div class="avatar" style="width:46px;height:46px;border-radius:12px;display:grid;place-items:center;background:rgba(79,140,255,.14);font-weight:700">${esc(String((cur && cur.user && cur.user.user) || 'U').slice(0, 1).toUpperCase())}</div>
                <div><div class="b">${esc((cur && cur.user && cur.user.user) || sess.user || d.source + ' 账号')}</div>
                <div class="dim tiny">${localSession ? 'fnbox 本地会话' : (cur && cur.user && cur.user.uid !== undefined ? 'uid ' + cur.user.uid : (cur && cur.source === 'session' ? 'fnOS 会话账号' : '本地进程身份'))}</div></div>
              </div>
              <div class="mt16"></div>
              <dl class="kv">
                <dt>数据来源</dt><dd>${isFnos ? 'fnOS 原生接口' : (d.nativeAuth ? '飞牛账号已验证 · 本机账号只读' : 'Linux /etc/passwd（只读）')}</dt>
                <dt>管理员</dt><dd>${cur && cur.user ? (cur.user.admin ? badge('是', 'info') : badge('否', 'mute')) : '—'}</dt>
                <dt>令牌</dt><dd>${localSession ? badge('本地会话', 'mute') : badge(ctx.state.lastDash && ctx.state.lastDash.fnos.viaToken ? '长效免密' : '按需登录', 'mute')}</dd>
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

        <div class="card mt16 fade-up" id="local-accounts">
          <div class="card-head"><div><div class="card-title">fnbox 本地账号</div><div class="card-sub">「使用其它账号登录」只认这里创建的账号</div></div><div class="spacer"></div><span class="badge info">独立于 fnOS</span></div>
          <div class="card-body">
            <div id="local-users" class="small dim">加载中…</div>
            <div class="form-row mt12">
              <label class="fld"><span>账号</span><input type="text" id="lu-name" placeholder="2–32 位字母数字" autocomplete="off" /></label>
              <label class="fld"><span>角色</span><select id="lu-role"><option value="viewer">只读</option><option value="operator">运维</option><option value="admin">管理员</option></select></label>
            </div>
            <label class="fld"><span>密码（至少 6 位）</span><input type="password" id="lu-pwd" placeholder="不会写入 fnOS 用户库" autocomplete="new-password" /></label>
            <button class="btn sm primary" id="lu-add">${icon('plus', 12)} 创建 fnbox 账号</button>
            <div class="hint dim tiny mt10">这类账号用于没有飞牛桌面会话时登录 fnbox；它们不会出现在飞牛用户列表，也不能绕过 fnOS 的系统权限。</div>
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
      const lbox = host.querySelector('#local-users');
      async function loadLocalUsers() {
        if (!lbox) return;
        try {
          const r = await ctx.api('/api/auth/accounts');
          const list = r.accounts || [];
          lbox.innerHTML = list.length ? list.map((u) => `<div class="row" style="padding:7px 0;border-bottom:1px solid var(--line);gap:8px">
            <span class="small" style="min-width:100px">${esc(u.username)}</span>${badge(u.role === 'admin' ? '管理员' : u.role === 'operator' ? '运维' : '只读', u.role === 'admin' ? 'ok' : u.role === 'operator' ? 'warn' : 'info')}
            <span class="dim tiny">${u.enabled ? '启用' : '停用'}</span><span class="spacer" style="flex:1"></span>
            <button class="btn sm ghost" data-lu-del="${u.id}" title="删除">${icon('trash', 12)}</button></div>`).join('') : '<span class="dim">尚未创建。创建后登录页「使用其它账号登录」会显示该账号。</span>';
          lbox.querySelectorAll('[data-lu-del]').forEach((b) => b.addEventListener('click', async () => {
            const ok = await FB.confirm({ title: '删除 fnbox 账号', text: '只删除 fnbox 本地账号，不影响 fnOS 用户。', okText: '删除' });
            if (!ok) return;
            try { await ctx.api('/api/auth/accounts/' + encodeURIComponent(b.dataset.luDel), { method: 'DELETE' }); FB.toast('已删除'); loadLocalUsers(); }
            catch (e) { FB.toast(e.message, 'err'); }
          }));
        } catch (e) { lbox.innerHTML = `<span class="badge bad">读取失败</span> ${esc(e.message)}`; }
      }
      host.querySelector('#lu-add')?.addEventListener('click', async () => {
        const body = { username: host.querySelector('#lu-name').value.trim(), password: host.querySelector('#lu-pwd').value, role: host.querySelector('#lu-role').value };
        if (body.password.length < 6) { FB.toast('密码至少 6 位', 'err'); return; }
        try {
          await ctx.api('/api/auth/accounts', { method: 'POST', body: JSON.stringify(body) });
          host.querySelector('#lu-name').value = ''; host.querySelector('#lu-pwd').value = '';
          FB.toast('fnbox 账号已创建'); loadLocalUsers();
        } catch (e) { FB.toast(e.message, 'err'); }
      });
      loadLocalUsers();
      this.refresh = async () => FB.go('users');
    },
  };
})();
