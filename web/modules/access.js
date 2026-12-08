(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc, ago } = FB;

  function fmtDate(t) { return t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '—'; }
  function expired(t) { return !!t && t < Date.now(); }
  function scopeOf(t) {
    if (Array.isArray(t.perms) && t.perms.length) return t.perms.join(' · ');
    return t.role === 'admin' ? '完整管理' : t.role === 'operator' ? '运维读写' : '只读';
  }

  M.access = {
    async mount(host, ctx) {
      let tokens = [];
      let mcp = { enabled: false, count: 0, tools: [] };
      let settings = {};
      let audit = [];
      let sessions = [];
      let err = '';

      const load = async () => {
        try {
          const [a, m, s, au, ss] = await Promise.all([
            ctx.api('/api/access/roles'),
            ctx.api('/api/mcp/status').catch(() => null),
            ctx.api('/api/settings').catch(() => null),
            ctx.api('/api/audit?limit=300').catch(() => null),
            ctx.api('/api/access/sessions').catch(() => null),
          ]);
          const ad = a.data || a;
          tokens = ad.tokens || [];
          mcp = m || { enabled: false, count: 0, tools: [] };
          settings = s?.settings || {};
          audit = (au?.data?.list || au?.list || []) || [];
          sessions = (ss?.data?.sessions || ss?.sessions || []) || [];
        } catch (e) { err = e.message; }
      };

      const calls24 = () => audit.filter((x) => Number(x.at) > Date.now() - 86400000 && /MCP 只读调用|API Token|Webhook/.test(String(x.action || '')));

      const render = () => {
        if (err) { host.innerHTML = FB.empty('warning', '读取接入信息失败', esc(err)); return; }
        const active = tokens.filter((t) => !expired(t.expiresAt)).length;
        const recent = calls24();
        host.innerHTML = `
          <div class="card fade-up">
            <div class="card-head"><div><div class="card-title">接入与令牌</div><div class="card-sub">API Token、MCP 只读工具、告警 Webhook 与调用痕迹</div></div><div class="spacer"></div>${badge('仅管理员', 'info')}</div>
            <div class="card-body"><div class="grid g4">
              <div class="stat"><div class="stat-top"><span class="ico">${icon('access', 15)}</span><span>API Token</span></div><div class="stat-value">${active}<small> 个有效</small></div><div class="stat-foot">共 ${tokens.length} 个 · 明文只显示一次</div></div>
              <div class="stat"><div class="stat-top"><span class="ico">${icon('terminal', 15)}</span><span>MCP 工具层</span></div><div class="stat-value" style="font-size:18px">${mcp.enabled ? '已开启' : '已关闭'}</div><div class="stat-foot">${mcp.enabled ? (mcp.count || 0) + ' 个只读工具' : '默认关闭，写操作仍需 UI 确认'}</div></div>
              <div class="stat"><div class="stat-top"><span class="ico">${icon('bell', 15)}</span><span>告警 Webhook</span></div><div class="stat-value" style="font-size:18px">${settings.notify?.webhook ? '已配置' : '未配置'}</div><div class="stat-foot">${settings.notify?.webhook ? esc((() => { try { return new URL(settings.notify.webhook).host; } catch { return '地址格式待修正'; } })()) : '可在告警中心配置'}</div></div>
              <div class="stat"><div class="stat-top"><span class="ico">${icon('logs', 15)}</span><span>近 24 小时接入活动</span></div><div class="stat-value">${recent.length}<small> 次</small></div><div class="stat-foot">${sessions.length} 个活跃会话 · 来自审计</div></div>
            </div></div>
          </div>

          <div class="grid g-2-1 mt16">
            <div class="card fade-up">
              <div class="card-head"><div><div class="card-title">API Token</div><div class="card-sub">按角色授权 · 可吊销或轮换</div></div><div class="spacer"></div><button class="btn sm primary" id="ac-new">${icon('plus', 12)} 新建 Token</button></div>
              <div class="card-body"><div class="table-wrap"><table class="tbl"><thead><tr><th>名称 / 前缀</th><th>作用域</th><th>创建</th><th>最近使用</th><th>状态</th><th></th></tr></thead><tbody>
                ${tokens.length ? tokens.map((t) => `<tr>
                  <td><b>${esc(t.name || 'token')}</b><div class="mono tiny dim">${esc(t.prefix || '')}</div></td>
                  <td>${esc(scopeOf(t))}<div class="dim tiny">${esc(t.role || '')}</div></td>
                  <td class="dim tiny">${esc(fmtDate(t.createdAt))}</td>
                  <td class="dim tiny">${t.lastAt ? esc(ago(t.lastAt)) : '未使用'}</td>
                  <td>${expired(t.expiresAt) ? badge('已过期', 'bad') : badge('有效', 'ok')}</td>
                  <td class="nowrap"><button class="btn sm ghost" data-rotate="${esc(t.id)}">轮换</button> <button class="btn sm danger" data-revoke="${esc(t.id)}">吊销</button></td>
                </tr>`).join('') : `<tr><td colspan="6">${FB.empty('access', '还没有 API Token', '创建一个 Token 供脚本或外部 Agent 调用')}</td></tr>`}
              </tbody></table></div>
              <div class="hint dim tiny mt10">Token 明文只在创建或轮换后显示一次，服务端仅保存 SHA-256；请求写操作仍受角色与权限矩阵约束。</div></div>
            </div>

            <div class="col" style="gap:16px">
              <div class="card fade-up">
                <div class="card-head"><div><div class="card-title">MCP 只读工具层</div><div class="card-sub">HTTP JSON-RPC · 默认关闭</div></div><div class="spacer"></div><span id="mcp-badge">${mcp.enabled ? badge('已开启', 'ok') : badge('已关闭', 'mute')}</span></div>
                <div class="card-body">
                  <div class="kv"><dt>模式</dt><dd>只读，不暴露写操作</dd><dt>工具</dt><dd>${mcp.count || 0} 个</dd><dt>入口</dt><dd class="mono tiny">POST /api/mcp</dd></div>
                  <div class="row wrap mt10" style="gap:6px">${(mcp.tools || []).slice(0, 8).map((x) => `<span class="badge mute mono" style="font-size:9.5px">${esc(x)}</span>`).join('') || '<span class="dim tiny">暂无工具</span>'}</div>
                  <button class="btn sm ${mcp.enabled ? 'ghost' : 'primary'}" id="mcp-toggle" style="margin-top:12px">${mcp.enabled ? '关闭 MCP' : '开启只读 MCP'}</button>
                </div>
              </div>

              <div class="card fade-up">
                <div class="card-head"><div><div class="card-title">告警 Webhook</div><div class="card-sub">POST JSON · 5 秒超时</div></div><div class="spacer"></div>${settings.notify?.webhook ? badge('已配置', 'ok') : badge('未配置', 'mute')}</div>
                <div class="card-body">
                  <div class="mono small" style="word-break:break-all;color:var(--muted)">${settings.notify?.webhook ? esc(settings.notify.webhook) : '尚未配置接收地址'}</div>
                  <div class="row mt12"><button class="btn sm" id="hook-test" ${settings.notify?.webhook ? '' : 'disabled'}>${icon('play', 12)} 发送测试</button><button class="btn sm ghost" id="hook-config">${icon('settings', 12)} 去告警中心配置</button></div>
                  <div class="hint dim tiny mt10">通知路由、静默与渠道配置集中在告警中心；这里只做状态核对与测试。</div>
                </div>
              </div>
            </div>
          </div>

          <div class="card fade-up mt16">
            <div class="card-head"><div><div class="card-title">最近接入活动</div><div class="card-sub">来自 append-only 审计，最多 300 条中筛选</div></div><div class="spacer"></div><span class="dim tiny">${recent.length} 条</span></div>
            <div class="card-body"><div class="table-wrap"><table class="tbl"><thead><tr><th>时间</th><th>动作</th><th>目标</th><th>身份</th><th>结果</th></tr></thead><tbody>
              ${recent.length ? recent.slice(0, 15).map((x) => `<tr><td class="dim tiny nowrap">${esc(fmtDate(x.at))}</td><td><b>${esc(x.action)}</b></td><td class="mono tiny" style="word-break:break-all">${esc(x.target || '')}</td><td>${esc(x.who || x.actor || '')}</td><td>${badge(x.result || 'ok', x.result === 'fail' ? 'bad' : 'ok')}</td></tr>`).join('') : `<tr><td colspan="5">${FB.empty('logs', '暂无接入活动', 'Token 调用或 MCP 调用后会在这里留下记录')}</td></tr>`}
            </tbody></table></div></div>
          </div>`;

        host.querySelector('#ac-new')?.addEventListener('click', () => {
          FB.modal({
            title: '新建 API Token', okText: '创建', wide: false,
            body: `<div class="col" style="gap:10px">
              <label class="fld"><span>名称</span><input id="nt-name" placeholder="例如：家庭自动化" maxlength="60" /></label>
              <label class="fld"><span>角色作用域</span><select id="nt-role"><option value="viewer">只读（viewer）</option><option value="operator">运维（operator）</option><option value="admin">管理员（admin）</option></select></label>
              <div class="hint dim tiny">Token 默认 90 天有效，创建时固化角色权限快照；权限仍受角色矩阵约束，可随时吊销或轮换。</div>
            </div>`,
            onOk: async (box) => {
              const name = box.querySelector('#nt-name').value.trim();
              if (!name) { FB.toast('请填写名称', 'warn'); return false; }
              const r = await ctx.api('/api/access/tokens', { method: 'POST', body: JSON.stringify({ name, role: box.querySelector('#nt-role').value }) });
              showSecret(r.data?.token || r.token, name);
              await load(); render();
            },
          });
        });
        const showSecret = (token, name) => FB.modal({
          title: 'Token 已创建', okText: '我已保存', cancelText: null,
          body: `<div class="small">请立即复制「${esc(name)}」的 Token，关闭后无法再次查看明文。</div><div class="mono" style="margin-top:10px;padding:12px;border:1px solid var(--line);border-radius:8px;background:var(--bg-soft);word-break:break-all">${esc(token)}</div>`,
          onOk: async () => { try { await navigator.clipboard.writeText(token); FB.toast('已复制到剪贴板', 'ok'); } catch {} },
        });
        host.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
          if (!(await FB.confirm({ title: '吊销 Token', text: '吊销后使用该 Token 的脚本会立即失效。', okText: '吊销', danger: true }))) return;
          try { await ctx.api('/api/access/tokens/' + b.dataset.revoke, { method: 'DELETE' }); FB.toast('Token 已吊销', 'ok'); await load(); render(); } catch (e) { FB.toast(e.message, 'err'); }
        }));
        host.querySelectorAll('[data-rotate]').forEach((b) => b.addEventListener('click', async () => {
          if (!(await FB.confirm({ title: '轮换 Token', text: '旧 Token 会立即失效，新 Token 只显示一次。', okText: '轮换', danger: false }))) return;
          try { const r = await ctx.api('/api/access/tokens/' + b.dataset.rotate + '/rotate', { method: 'POST' }); await load(); render(); showSecret(r.data?.token || r.token, r.data?.name || r.name || 'token'); } catch (e) { FB.toast(e.message, 'err'); }
        }));
        host.querySelector('#mcp-toggle')?.addEventListener('click', async () => {
          if (!(await FB.confirm({ title: mcp.enabled ? '关闭 MCP' : '开启 MCP', text: mcp.enabled ? '关闭后外部客户端将无法调用只读工具。' : '只读工具层会向受控客户端暴露查询能力，不包含任何写操作。', okText: mcp.enabled ? '关闭' : '开启', danger: mcp.enabled }))) return;
          try { await ctx.api('/api/mcp/config', { method: 'POST', body: JSON.stringify({ enabled: !mcp.enabled }) }); FB.toast(mcp.enabled ? 'MCP 已关闭' : 'MCP 已开启（只读）', 'ok'); await load(); render(); } catch (e) { FB.toast(e.message, 'err'); }
        });
        host.querySelector('#hook-test')?.addEventListener('click', async () => {
          const b = host.querySelector('#hook-test');
          b.disabled = true;
          try {
            const r = await ctx.api('/api/access/webhook/test', { method: 'POST', body: '{}' });
            if (r.success) FB.toast(`Webhook 测试成功 · HTTP ${r.status} · ${r.ms}ms`, 'ok');
            else FB.toast(`Webhook 测试失败：${r.error || 'HTTP ' + r.status}`, 'err', 6000);
            await load(); render();
          } catch (e) { FB.toast(e.message, 'err', 6000); }
          finally { if (b) b.disabled = false; }
        });
        host.querySelector('#hook-config')?.addEventListener('click', () => FB.goto('/alerts', '#alert-notify'));
      };

      await load();
      render();
    },
  };
})();
