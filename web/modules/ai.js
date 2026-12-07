/* AI 管家：多模型（OpenAI 兼容）、加密 Key、接管开关。 */
(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, esc, toast } = FB;

  M.ai = {
    async mount(host, ctx) {
      let status = null;
      let improvement = null;
      let busy = false;

      const unwrap = (r) => r.data || r;

      async function load() {
        const [a, b] = await Promise.all([ctx.api('/api/ai/status'), ctx.api('/api/ai/improvements').catch(() => ({ ok: true, data: { items: [] } }))]);
        status = unwrap(a);
        improvement = unwrap(b);
      }

      function providerCard(p) {
        return `<div class="ai-provider ${p.enabled ? '' : 'off'}">
          <div class="ai-provider-main">
            <div class="ai-provider-icon">${icon('cpu', 18)}</div>
            <div class="ai-provider-info">
              <div class="ai-provider-name">${esc(p.name)} ${p.enabled ? '<span class="badge ok">启用</span>' : '<span class="badge warn">停用</span>'}</div>
              <div class="dim tiny mono">${esc(p.baseUrl)}</div>
              <div class="ai-provider-tags"><span class="tag">${esc(p.model)}</span><span class="tag">Key ${p.keySet ? esc(p.apiKeyMasked) : '未设置'}</span></div>
              <div class="ai-key-reveal" data-key-for="${esc(p.id)}" hidden>
                <span class="ai-key-label">明文 Key</span><code class="mono"></code>
                <button class="btn sm ghost ai-copy-key" type="button">复制</button>
                <button class="btn sm ghost ai-hide-key" type="button">隐藏</button>
              </div>
            </div>
          </div>
          <div class="ai-provider-actions">
            <button class="btn sm ghost ai-test" data-id="${esc(p.id)}">${icon('wifi', 12)} 测试</button>
            <button class="btn sm ghost ai-reveal" data-id="${esc(p.id)}">${icon('lock', 12)} 查看 Key</button>
            <button class="btn sm ghost ai-edit" data-id="${esc(p.id)}">${icon('edit', 12)} 编辑</button>
            <button class="btn sm ghost danger-text ai-del" data-id="${esc(p.id)}">${icon('trash', 12)}</button>
          </div>
        </div>`;
      }

      function render() {
        const s = status || { providers: [], settings: {}, limits: {} };
        const providers = s.providers || [];
        const settings = s.settings || {};
        const enabled = providers.filter((p) => p.enabled);
        host.innerHTML = `<div class="ai-page">
          <div class="ai-hero card fade-up">
            <div class="ai-hero-text">
              <div class="ai-kicker">${icon('shield', 14)} FnBox AI 管家</div>
              <div class="ai-hero-title">把运维上下文交给模型，把执行权留给你</div>
              <div class="ai-hero-sub">支持任意 OpenAI 兼容接口（OpenAI / 火山方舟 / DeepSeek / 自建 one-api）。Key 使用 AES-256-GCM 加密落盘，界面默认只显示掩码；管理员可点「查看 Key」临时显示明文，查看操作会写审计。</div>
            </div>
            <div class="ai-takeover-card ${settings.takeover ? 'on' : ''}">
              <div class="row"><b>接管 FnBox</b><span class="spacer" style="flex:1"></span>
                <label class="switch"><input type="checkbox" id="ai-takeover" ${settings.takeover ? 'checked' : ''} /><i></i></label>
              </div>
              <div class="dim tiny mt6">${settings.takeover ? '已开启：AI 可读取仪表盘、告警与终端最近输出等只读上下文；仍不能自动执行写操作。' : '关闭时：AI 只使用你主动粘贴的终端输出，不读取面板状态。'}</div>
              <div class="ai-toggle-sub">
                <div class="row"><b>自动完善优化 FnBox</b><span class="spacer" style="flex:1"></span>
                  <label class="switch"><input type="checkbox" id="ai-autoimprove" ${settings.autoImprove ? 'checked' : ''} /><i></i></label>
                </div>
                <div class="dim tiny mt6">${settings.autoImprove ? '已开启：每 ' + (settings.improveHours || 24) + ' 小时只读体检一次，生成改进清单；不会自动改代码或执行命令。' : '开启后生成“可落地的改进清单”，不改代码、不执行命令。'}</div>
                <div class="row mt8"><button class="btn sm ghost" id="ai-improve-now">${icon('play', 12)} 立即体检</button><span class="dim tiny" id="ai-improve-at">${improvement && improvement.lastAt ? '上次 ' + new Date(improvement.lastAt).toLocaleString() : '尚未体检'}</span></div>
              </div>
            </div>
          </div>

          <div class="ai-grid">
            <div class="card fade-up">
              <div class="card-head"><div><div class="card-title">模型列表</div><div class="card-sub">${providers.length}/${s.limits?.providers || 8} · 默认模型用于终端 AI 与管家对话</div></div><div class="spacer"></div>${enabled.length ? '<span class="badge ok">' + enabled.length + ' 个启用</span>' : '<span class="badge warn">未启用</span>'}</div>
              <div class="card-body">
                <div class="ai-provider-list">${providers.map(providerCard).join('') || `<div class="ai-empty">${icon('info', 18)}<div>还没有模型。添加一个 OpenAI 兼容端点即可开始。</div></div>`}</div>
                <details class="ai-add" ${providers.length ? '' : 'open'}>
                  <summary>${icon('plus', 13)} 添加模型</summary>
                  <div class="ai-add-form">
                    <div class="form-row">
                      <label class="fld"><span>名称</span><input type="text" id="ai-name" placeholder="例如 火山方舟 / 本地 Ollama" /></label>
                      <label class="fld"><span>模型 ID</span><input type="text" id="ai-model" placeholder="例如 gpt-4o-mini / doubao-seed-1-6" /></label>
                    </div>
                    <label class="fld"><span>API URL</span><input type="text" id="ai-url" placeholder="api.openai.com/v1" /><div class="hint">可填到 /v1 或完整 /chat/completions；非 /v1 端点自动补 /v1/chat/completions。</div></label>
                    <label class="fld"><span>API Key</span><input type="password" id="ai-key" placeholder="sk-…（仅写入，不回显）" autocomplete="new-password" /></label>
                    <div class="row"><label class="checkline"><input type="checkbox" id="ai-enabled" checked /> 立即启用</label><span class="spacer" style="flex:1"></span><button class="btn sm primary" id="ai-add-btn">${icon('plus', 12)} 保存模型</button></div>
                  </div>
                </details>
              </div>
            </div>

            <div class="card fade-up">
              <div class="card-head"><div><div class="card-title">管家设置</div><div class="card-sub">默认模型、系统规则与安全边界</div></div></div>
              <div class="card-body">
                <label class="fld"><span>默认模型</span><select id="ai-default">${providers.map((p) => `<option value="${esc(p.id)}" ${p.id === settings.defaultProviderId ? 'selected' : ''}>${esc(p.name)} · ${esc(p.model)}</option>`).join('') || '<option value="">无</option>'}</select></label>
                <label class="fld"><span>系统提示（可选）</span><textarea id="ai-prompt" rows="5" placeholder="例如：优先用中文；涉及删除必须先说明风险。">${esc(settings.systemPrompt || '')}</textarea><div class="hint">最多 1500 字，追加在只读安全规则之后。</div></label>
                <div class="ai-safety">
                  <div class="ai-safety-row">${icon('check', 13)} 只读上下文：仪表盘、告警、容器状态、终端最近输出</div>
                  <div class="ai-safety-row">${icon('check', 13)} 写操作仍需界面 preview + 你本人确认</div>
                  <div class="ai-safety-row">${icon('lock', 13)} 模型 Key 加密存储，默认只显示掩码；查看明文需管理员二次确认并写审计</div>
                </div>
                <button class="btn primary sm mt10" id="ai-save">${icon('check', 12)} 保存设置</button>
              </div>
            </div>
          </div>

          <div class="card mt10 fade-up ai-improve-card">
            <div class="card-head"><div><div class="card-title">自动完善清单</div><div class="card-sub">只读体检 · AI 生成 · 需你确认后由开发者/Agent 落地</div></div><div class="spacer"></div>${improvement && improvement.items.length ? '<span class="badge ok">' + improvement.items.length + ' 项</span>' : '<span class="badge warn">待体检</span>'}</div>
            <div class="card-body">
              ${improvement && improvement.items.length ? `<div class="ai-improve-summary">${esc(improvement.items[0].summary || '')}</div><div class="ai-improve-list">${improvement.items.map((it) => `<div class="ai-improve-item"><span class="ai-prio ${esc((it.priority || 'P1').toLowerCase())}">${esc(it.priority || 'P1')}</span><div><b>${esc(it.title)}</b><div class="dim tiny mt4">${esc(it.problem || '')}</div><div class="small mt6"><span class="dim">改法：</span>${esc(it.change || '')}</div><div class="dim tiny mt4">验收：${esc(it.accept || '—')} · 风险：${esc(it.risk || '—')}</div></div></div>`).join('')}</div>` : `<div class="ai-empty">${icon('info', 18)}<div>开启“自动完善优化 FnBox”后，这里会出现按优先级排序的改进项；也可先点“立即体检”。</div></div>`}
            </div>
          </div>

          <div class="card mt10 fade-up">
            <div class="card-body ai-foot">
              <div><b>怎么用</b><div class="dim tiny mt6">到「终端」页右侧的终端 AI 提问；回答里的 <code>bash</code> 代码块可一键插入命令输入框，检查后由你按 Enter 执行。</div></div>
              <div class="spacer"></div>
              <a class="btn sm ghost" href="#terminal">${icon('terminal', 12)} 打开终端 AI</a>
              <span class="dim tiny">默认关闭 MCP 写工具 · 默认只读</span>
            </div>
          </div>
        </div>`;
        bind();
      }

      async function testProvider(id, btn) {
        const old = btn.innerHTML;
        btn.disabled = true; btn.innerHTML = '测试中…';
        try {
          const r = await ctx.api(`/api/ai/providers/${encodeURIComponent(id)}/test`, { method: 'POST', body: '{}' });
          const d = unwrap(r);
          toast(`连通成功 · ${d.model || ''} · ${d.ms}ms`, 'ok');
        } catch (e) { toast(e.message, 'err', 5000); }
        finally { btn.disabled = false; btn.innerHTML = old; }
      }

      function editProvider(id) {
        const p = (status.providers || []).find((x) => x.id === id);
        if (!p) return;
        FB.modal({
          title: '编辑模型 · ' + p.name,
          wide: true,
          okText: '保存',
          body: `<div class="form-row"><label class="fld"><span>名称</span><input type="text" id="ed-name" value="${esc(p.name)}" /></label>
            <label class="fld"><span>模型 ID</span><input type="text" id="ed-model" value="${esc(p.model)}" /></label></div>
            <label class="fld"><span>API URL</span><input type="text" id="ed-url" value="${esc(p.baseUrl)}" /></label>
            <label class="fld"><span>API Key（留空不修改）</span><input type="password" id="ed-key" placeholder="${p.keySet ? '已保存 ' + esc(p.apiKeyMasked) : '未设置'}" autocomplete="new-password" /></label>
            <label class="checkline"><input type="checkbox" id="ed-enabled" ${p.enabled ? 'checked' : ''} /> 启用该模型</label>`,
          onOk: async (box) => {
            const body = {
              name: box.querySelector('#ed-name').value.trim(),
              model: box.querySelector('#ed-model').value.trim(),
              baseUrl: box.querySelector('#ed-url').value.trim(),
              enabled: box.querySelector('#ed-enabled').checked,
            };
            const key = box.querySelector('#ed-key').value.trim();
            if (key) body.apiKey = key;
            await ctx.api(`/api/ai/providers/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) });
            toast('模型已更新', 'ok');
            await load(); render();
          },
        });
      }

      async function addProvider() {
        if (busy) return;
        const body = {
          name: host.querySelector('#ai-name').value.trim(),
          model: host.querySelector('#ai-model').value.trim(),
          baseUrl: host.querySelector('#ai-url').value.trim(),
          apiKey: host.querySelector('#ai-key').value.trim(),
          enabled: host.querySelector('#ai-enabled').checked,
        };
        if (!body.name || !body.model || !body.baseUrl || !body.apiKey) { toast('名称、模型、URL、Key 都要填', 'warn'); return; }
        busy = true;
        const btn = host.querySelector('#ai-add-btn');
        btn.disabled = true;
        try {
          await ctx.api('/api/ai/providers', { method: 'POST', body: JSON.stringify(body) });
          toast('模型已保存', 'ok');
          await load(); render();
        } catch (e) { toast(e.message, 'err'); }
        finally { busy = false; }
      }

      async function saveSettings() {
        const takeover = host.querySelector('#ai-takeover').checked;
        const autoImprove = host.querySelector('#ai-autoimprove').checked;
        const body = { takeover, autoImprove, defaultProviderId: host.querySelector('#ai-default').value, systemPrompt: host.querySelector('#ai-prompt').value };
        try {
          const r = await ctx.api('/api/ai/settings', { method: 'POST', body: JSON.stringify(body) });
          status = unwrap(r);
          toast(body.takeover ? '接管已开启（只读）' : '接管已关闭', 'ok');
          render();
        } catch (e) { toast(e.message, 'err'); }
      }

      async function runImproveNow() {
        const btn = host.querySelector('#ai-improve-now');
        const old = btn.innerHTML;
        btn.disabled = true; btn.innerHTML = '体检中…';
        try {
          const r = await ctx.api('/api/ai/improve', { method: 'POST', body: '{}' });
          improvement = { lastAt: (unwrap(r).at || Date.now()), items: [unwrap(r)] , autoImprove: true };
          toast('体检完成，已生成改进清单', 'ok');
          await load(); render();
        } catch (e) { toast(e.message, 'err', 5000); }
        finally { btn.disabled = false; btn.innerHTML = old; }
      }

      async function revealKey(id, btn) {
        const p = (status.providers || []).find((x) => x.id === id);
        const box = host.querySelector(`.ai-key-reveal[data-key-for="${id}"]`);
        if (!box) return;
        if (!box.hidden) {
          box.hidden = true;
          box.querySelector('code').textContent = '';
          return;
        }
        const ok = await FB.confirm({
          title: '查看明文 API Key',
          text: `将显示 <b>${esc(p?.name || id)}</b> 的明文 Key。本次查看会写入审计；请勿在截图或聊天中暴露。`,
          okText: '查看',
        });
        if (!ok) return;
        const old = btn.innerHTML;
        btn.disabled = true;
        try {
          const r = await ctx.api(`/api/ai/providers/${encodeURIComponent(id)}/reveal`, { method: 'POST', body: '{}' });
          const key = unwrap(r).apiKey || '';
          if (!key) throw new Error('没有可显示的 Key');
          box.querySelector('code').textContent = key;
          box.hidden = false;
          clearTimeout(box._hideTimer);
          box._hideTimer = setTimeout(() => {
            if (!box.isConnected) return;
            box.hidden = true;
            box.querySelector('code').textContent = '';
          }, 30000);
        } catch (e) { toast(e.message, 'err', 5000); }
        finally { btn.disabled = false; btn.innerHTML = old; }
      }

      async function copyKey(btn) {
        const code = btn.closest('.ai-key-reveal')?.querySelector('code')?.textContent || '';
        if (!code) return;
        try {
          await navigator.clipboard.writeText(code);
          toast('Key 已复制到剪贴板', 'ok');
        } catch {
          const ta = document.createElement('textarea');
          ta.value = code; ta.style.position = 'fixed'; ta.style.left = '-9999px';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); toast('Key 已复制到剪贴板', 'ok'); } catch { toast('复制失败，请手动选择', 'warn'); }
          ta.remove();
        }
      }

      function bind() {
        host.querySelector('#ai-add-btn')?.addEventListener('click', addProvider);
        host.querySelector('#ai-save')?.addEventListener('click', saveSettings);
        host.querySelector('#ai-improve-now')?.addEventListener('click', runImproveNow);
        host.querySelectorAll('.ai-test').forEach((b) => b.addEventListener('click', () => testProvider(b.dataset.id, b)));
        host.querySelectorAll('.ai-reveal').forEach((b) => b.addEventListener('click', () => revealKey(b.dataset.id, b)));
        host.querySelectorAll('.ai-copy-key').forEach((b) => b.addEventListener('click', () => copyKey(b)));
        host.querySelectorAll('.ai-hide-key').forEach((b) => b.addEventListener('click', () => {
          const box = b.closest('.ai-key-reveal');
          if (box) { box.hidden = true; box.querySelector('code').textContent = ''; clearTimeout(box._hideTimer); }
        }));
        host.querySelectorAll('.ai-edit').forEach((b) => b.addEventListener('click', () => editProvider(b.dataset.id)));
        host.querySelectorAll('.ai-del').forEach((b) => b.addEventListener('click', () => {
          const p = (status.providers || []).find((x) => x.id === b.dataset.id);
          FB.confirm({ title: '删除模型', text: `将删除 <b>${esc(p?.name || b.dataset.id)}</b> 的配置与加密 Key，无法恢复。`, okText: '删除', danger: true }).then(async (ok) => {
            if (!ok) return;
            try {
              await ctx.api(`/api/ai/providers/${encodeURIComponent(b.dataset.id)}`, { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE_MODEL' }) });
              toast('已删除', 'ok'); await load(); render();
            } catch (e) { toast(e.message, 'err'); }
          });
        }));
      }

      try { await load(); } catch (e) { host.innerHTML = FB.empty('warning', '读取 AI 管家失败', esc(e.message)); return; }
      render();
    },
  };
})();
