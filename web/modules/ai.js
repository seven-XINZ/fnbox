/* AI 管家：多模型（OpenAI 兼容）、加密 Key、接管开关。 */
(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, esc, toast, badge } = FB;

  M.ai = {
    async mount(host, ctx) {
      let status = null;
      let improvement = null;
      let improveRun = null;
      let improveTimer = null;
      let lastImproveFinish = 0;
      let busy = false;

      const unwrap = (r) => r.data || r;

      async function load() {
        const [a, b, c] = await Promise.all([
          ctx.api('/api/ai/status'),
          ctx.api('/api/ai/improvements').catch(() => ({ ok: true, data: { items: [], batches: [] } })),
          ctx.api('/api/ai/improve/status').catch(() => null),
        ]);
        status = unwrap(a);
        improvement = unwrap(b);
        if (c) {
          improveRun = unwrap(c);
          if (!lastImproveFinish && improveRun?.finishedAt) lastImproveFinish = Number(improveRun.finishedAt);
          if (improveRun?.running) startImprovePoll();
        }
      }

      function stopImprovePoll() {
        if (improveTimer) { clearInterval(improveTimer); improveTimer = null; }
      }

      function startImprovePoll() {
        if (improveTimer) return;
        improveTimer = setInterval(() => pollImprove(false), 2000);
        setTimeout(() => pollImprove(false), 600);
      }

      function liveText() {
        if (!improveRun) return { cls: '', text: '' };
        if (improveRun.running) {
          const total = Number(improveRun.total || 0);
          return { cls: 'warn', text: `体检中 ${improveRun.done || 0}/${total || '?'}` };
        }
        if (improveRun.ok === false && improveRun.error) {
          return { cls: 'err', text: `上次失败：${improveRun.error.code || 'EAICALL'}`, title: improveRun.error.message || '' };
        }
        if (improveRun.ok === true && improveRun.finishedAt) {
          return { cls: 'ok', text: '上次完成' };
        }
        return { cls: '', text: '' };
      }

      function updateImproveLive() {
        const el = host.querySelector('#ai-improve-live');
        if (!el) return;
        const v = liveText();
        el.className = 'badge ' + (v.cls || '');
        el.textContent = v.text || '';
        if (v.title) el.title = v.title; else el.removeAttribute('title');
        const btn = host.querySelector('#ai-improve-now');
        if (btn) {
          if (improveRun?.running) {
            btn.disabled = true;
            btn.innerHTML = `${icon('refresh', 12)} 体检中 ${improveRun.done || 0}/${improveRun.total || '?'}`;
          } else if (btn.disabled && btn.dataset.improveBusy === '1') {
            btn.disabled = false;
            btn.dataset.improveBusy = '';
            btn.innerHTML = `${icon('play', 12)} 立即体检`;
          }
        }
        const prog = host.querySelector('#ai-improve-progress');
        if (prog) {
          if (improveRun?.running) {
            prog.hidden = false;
            prog.textContent = `正在体检：${improveRun.done || 0}/${improveRun.total || '?'} 个模型 · ${improveRun.percent || 0}%`;
          } else prog.hidden = true;
        }
      }

      async function pollImprove(manual = false) {
        try {
          const r = await ctx.api('/api/ai/improve/status');
          improveRun = unwrap(r);
        } catch (e) {
          if (manual) toast(`刷新失败：${e.message}${e.code ? '（' + e.code + '）' : ''}`, 'err', 7000);
          return null;
        }
        updateImproveLive();
        if (improveRun?.running) { startImprovePoll(); return improveRun; }
        stopImprovePoll();
        const finished = Number(improveRun?.finishedAt || 0);
        if (finished && finished > lastImproveFinish) {
          lastImproveFinish = finished;
          await load(); render();
          if (improveRun?.ok) {
            if (improveRun.failures?.length) toast(`体检完成，清单已自动刷新；${improveRun.failures.length} 个模型失败：${improveRun.failures.map((f) => f.providerName + ' ' + f.error).join('；').slice(0, 220)}`, 'warn', 9000);
            else toast('体检完成，清单已自动刷新', 'ok');
          } else {
            const msg = improveRun?.error?.message || '未知错误';
            const code = improveRun?.error?.code ? `（${improveRun.error.code}）` : '';
            toast(`体检失败：${msg}${code}`, 'err', 9000);
          }
        } else if (manual) {
          await load(); render();
          toast('清单已刷新', 'ok');
        }
        return improveRun;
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

      function modelPicker(purpose, selected = [], providers = []) {
        const enabled = providers.filter((p) => p.enabled);
        const chosen = new Set(selected || []);
        if (!enabled.length) return `<div class="ai-model-picker empty dim tiny">暂无启用模型，先在下方添加。</div>`;
        return `<div class="ai-model-picker" data-purpose="${purpose}">
          <div class="ai-model-pick-head"><span>选择模型</span><span class="dim tiny" data-count>已选 ${enabled.filter((p) => chosen.has(p.id)).length} 个</span></div>
          <div class="ai-model-pick-list">${enabled.map((p) => `<label class="ai-model-pick ${chosen.has(p.id) ? 'on' : ''}">
            <input type="checkbox" data-model-purpose="${purpose}" value="${esc(p.id)}" ${chosen.has(p.id) ? 'checked' : ''} />
            <span class="ai-model-pick-name">${esc(p.name)}</span><span class="ai-model-pick-model">${esc(p.model)}</span>
          </label>`).join('')}</div>
          <div class="row mt6"><button type="button" class="btn sm ghost" data-pick-all="${purpose}">全选</button><button type="button" class="btn sm ghost" data-pick-none="${purpose}">清空</button></div>
        </div>`;
      }

      function records() {
        const raw = (improvement && improvement.items) || [];
        return raw.map((r) => r && Array.isArray(r.items) ? r : { id: r.id || '', batchId: r.batchId || '', providerName: r.providerName || '历史记录', model: r.model || '', at: r.at || 0, summary: r.summary || '', items: [] });
      }

      function batches() {
        const out = [];
        const map = new Map();
        for (const r of records()) {
          const key = r.batchId || ('legacy:' + (r.id || r.at || ''));
          if (!map.has(key)) {
            const g = { batchId: r.batchId || key, at: Number(r.at || 0), items: [] };
            map.set(key, g);
            out.push(g);
          }
          const g = map.get(key);
          g.items.push(r);
          g.at = Math.max(g.at, Number(r.at || 0));
        }
        return out;
      }

      function improveBatchHtml(g, gi) {
        const count = (g.items || []).reduce((n, r) => n + (r.items || []).length, 0);
        const label = gi === 0 ? '最新体检' : (gi === 1 ? '前一次体检' : `第 ${gi + 1} 次`);
        return `<div class="ai-improve-batch" data-batch-index="${gi}">
          <div class="ai-improve-batch-head">
            <div class="ai-improve-batch-title"><span class="badge ${gi === 0 ? 'ok' : 'warn'}">${label}</span><b>${g.at ? new Date(g.at).toLocaleString() : '时间未知'}</b><span class="dim tiny">${(g.items || []).length} 个模型 · ${count} 项</span></div>
            <div class="row"><button type="button" class="btn sm ghost ai-copy-batch" data-batch-index="${gi}">${icon('copy', 11)} 复制本次</button><button type="button" class="btn sm ghost danger-text ai-del-batch" data-batch-index="${gi}" data-batch-id="${esc(g.batchId || '')}">${icon('trash', 11)} 清理本次</button></div>
          </div>
          ${(g.items || []).map((r, ri) => `<div class="ai-improve-run" data-run-index="${ri}" data-run-id="${esc(r.id || '')}"><div class="ai-improve-run-head"><b>${esc(r.providerName || '模型')}</b><span class="dim tiny">${esc(r.model || '')}${r.at ? ' · ' + new Date(r.at).toLocaleString() : ''}</span><span class="spacer" style="flex:1"></span><button type="button" class="btn sm ghost ai-copy-run" data-run-id="${esc(r.id || '')}">${icon('copy', 11)} 复制本模型</button>${r.id ? `<button type="button" class="btn sm ghost danger-text ai-del-run" data-run-id="${esc(r.id)}">${icon('trash', 11)} 移除</button>` : ''}</div>${r.summary ? `<div class="ai-improve-summary">${esc(r.summary)}</div>` : ''}<div class="ai-improve-list">${(r.items || []).map((it) => `<div class="ai-improve-item"><span class="ai-prio ${esc((it.priority || 'P1').toLowerCase())}">${esc(it.priority || 'P1')}</span><div><b>${esc(it.title)}</b><div class="dim tiny mt4">${esc(it.problem || '')}</div><div class="small mt6"><span class="dim">改法：</span>${esc(it.change || '')}</div><div class="dim tiny mt4">验收：${esc(it.accept || '—')} · 风险：${esc(it.risk || '—')}</div></div></div>`).join('')}</div></div>`).join('')}
        </div>`;
      }

      function improveRunText(r, index = 0, total = 1) {
        const lines = [];
        const name = r.providerName || '模型';
        lines.push(`## ${name}${total > 1 ? `（${index + 1}/${total}）` : ''}`);
        const meta = [r.model, r.at ? new Date(r.at).toLocaleString() : ''].filter(Boolean).join(' · ');
        if (meta) lines.push(`> ${meta}`);
        if (r.summary) lines.push('', r.summary);
        const items = Array.isArray(r.items) ? r.items : [];
        if (!items.length) lines.push('', '（本组未生成条目）');
        items.forEach((it, i) => {
          lines.push('', `${i + 1}. [${it.priority || 'P1'}] ${it.title || '未命名改进项'}`);
          if (it.problem) lines.push(`   - 问题：${it.problem}`);
          if (it.change) lines.push(`   - 改法：${it.change}`);
          if (it.accept) lines.push(`   - 验收：${it.accept}`);
          if (it.risk) lines.push(`   - 风险：${it.risk}`);
        });
        return lines.join('\n');
      }

      function improveAllText(recs) {
        const count = recs.reduce((n, r) => n + (r.items || []).length, 0);
        const at = Math.max(...recs.map((r) => Number(r.at || 0)), 0);
        const head = [
          '# fnbox 自动完善优化清单',
          `> 生成时间：${new Date(at || Date.now()).toLocaleString()} · ${recs.length} 个模型 · ${count} 项`,
        ];
        return [...head, '', recs.map((r, i) => improveRunText(r, i, recs.length)).join('\n\n')].join('\n');
      }

      async function copyText(text, okMsg = '已复制到剪贴板') {
        if (!text) { toast('没有可复制的内容', 'warn'); return; }
        try {
          if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
          await navigator.clipboard.writeText(text);
          toast(okMsg, 'ok');
        } catch {
          const ta = document.createElement('textarea');
          ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); toast(okMsg, 'ok'); }
          catch { toast('复制失败，请手动选择', 'warn'); }
          ta.remove();
        }
      }

      function copyImproveAll() {
        const latest = batches()[0];
        if (!latest || !latest.items.length) { toast('还没有改进清单', 'warn'); return; }
        copyText(improveAllText(latest.items), '最新体检清单（全部模型）已复制');
      }

      function copyImproveBatch(index) {
        const g = batches()[index];
        if (!g) { toast('找不到该次体检清单', 'warn'); return; }
        copyText(improveAllText(g.items), '该次体检清单已复制');
      }

      function copyImproveRunById(id) {
        const g = batches().find((x) => x.items.some((r) => r.id === id));
        const run = g?.items.find((r) => r.id === id);
        if (!run) { toast('找不到该模型清单', 'warn'); return; }
        copyText(improveRunText(run, g.items.indexOf(run), g.items.length), '本模型清单已复制');
      }

      async function removeImproveBatch(batchId, index) {
        const g = batches()[index];
        if (!g) { toast('找不到该次体检清单', 'warn'); return; }
        if (!batchId) { toast('该次体检没有清理标识，请重新体检后再清理', 'warn'); return; }
        const ok = await FB.confirm({
          title: '清理这一次体检清单？',
          text: `将删除 ${g.at ? new Date(g.at).toLocaleString() + ' ' : ''}这次体检的全部 ${g.items.length} 个模型清单，不影响模型配置与历史审计。`,
          okText: '清理本次',
          danger: true,
        });
        if (!ok) return;
        try {
          await ctx.api(`/api/ai/improvements/batch/${encodeURIComponent(batchId)}`, { method: 'DELETE', body: '{}' });
          await load(); render();
          toast('已清理该次体检清单', 'ok');
        } catch (e) { toast(e.message, 'err', 5000); }
      }

      async function removeImproveRun(id) {
        const g = batches().find((x) => x.items.some((r) => r.id === id));
        const run = g?.items.find((r) => r.id === id);
        if (!run) { toast('找不到该模型清单', 'warn'); return; }
        const ok = await FB.confirm({
          title: '清理该模型清单？',
          text: `将删除 <b>${esc(run.providerName || '模型')}</b> 本次生成的一组清单，同一体检其它模型保留。`,
          okText: '清理',
          danger: true,
        });
        if (!ok) return;
        try {
          await ctx.api(`/api/ai/improvements/${encodeURIComponent(id)}`, { method: 'DELETE', body: '{}' });
          await load(); render();
          toast('已清理该模型清单', 'ok');
        } catch (e) { toast(e.message, 'err', 5000); }
      }

      function selectedFor(purpose) {
        return Array.from(host.querySelectorAll(`[data-model-purpose="${purpose}"]:checked`)).map((x) => x.value);
      }

      function refreshPicker(purpose) {
        const box = host.querySelector(`.ai-model-picker[data-purpose="${purpose}"]`);
        if (!box) return;
        const n = box.querySelectorAll(`[data-model-purpose="${purpose}"]:checked`).length;
        const count = box.querySelector('[data-count]');
        if (count) count.textContent = `已选 ${n} 个`;
        box.querySelectorAll('.ai-model-pick').forEach((label) => {
          const input = label.querySelector('input');
          label.classList.toggle('on', !!(input && input.checked));
        });
        if (purpose === 'takeover') {
          const badge = host.querySelector('#ai-chat-badge');
          if (badge) { badge.textContent = n ? `${n} 个模型` : '未选模型'; badge.className = 'badge ' + (n ? 'ok' : 'warn'); }
        }
      }

      function renderChatAnswers(d) {
        const out = host.querySelector('#ai-chat-out');
        if (!out) return;
        const answers = d.answers && d.answers.length ? d.answers : [{ providerName: d.provider?.name || 'AI', providerModel: d.provider?.model || '', content: d.content, ok: true }];
        out.innerHTML = answers.map((a) => `<div class="ai-chat-answer ${a.ok === false ? 'err' : ''}">
          <div class="ai-chat-answer-head"><b>${esc(a.providerName || '模型')}</b><span class="dim tiny mono">${esc(a.providerModel || '')}</span>${a.ok === false ? '<span class="badge warn">失败</span>' : '<span class="badge ok">完成</span>'}</div>
          <div class="ai-chat-answer-body">${esc(a.ok === false ? (a.error || '调用失败') : (a.content || '')).replace(/\n/g, '<br />')}</div>
        </div>`).join('');
      }

      let chatMessages = [];
      async function sendAiChat() {
        const input = host.querySelector('#ai-chat-input');
        const btn = host.querySelector('#ai-chat-send');
        const text = String(input?.value || '').trim();
        if (!text) return;
        const ids = selectedFor('takeover');
        if (!ids.length) { toast('先在「接管 fnbox」勾选至少 1 个模型', 'warn'); return; }
        chatMessages.push({ role: 'user', content: text });
        input.value = '';
        btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '思考中…';
        const out = host.querySelector('#ai-chat-out');
        if (out) out.innerHTML = `<div class="ai-empty">${icon('cpu', 18)}<div>正在并行请求 ${ids.length} 个模型…</div></div>`;
        try {
          const r = await ctx.api('/api/ai/chat', { method: 'POST', body: JSON.stringify({ messages: chatMessages.slice(-12), providerIds: ids }) });
          const d = unwrap(r);
          renderChatAnswers(d);
          if (d.mode === 'multi') chatMessages.push({ role: 'assistant', content: d.content });
          else chatMessages.push({ role: 'assistant', content: d.content });
          chatMessages = chatMessages.slice(-16);
        } catch (e) {
          if (out) out.innerHTML = `<div class="ai-chat-answer err"><div class="ai-chat-answer-head"><b>调用失败</b></div><div class="ai-chat-answer-body">${esc(e.message)}</div></div>`;
          toast(e.message, 'err', 5000);
        } finally { btn.disabled = false; btn.innerHTML = old; }
      }

      async function loadPlans() {
        const body = host.querySelector('#ai-plan-body');
        const count = host.querySelector('#ai-plan-count');
        if (!body) return;
        try {
          const r = await ctx.api('/api/ai/plans');
          const plans = r.plans || [];
          if (count) { count.className = 'badge ' + (plans.length ? 'warn' : 'mute'); count.textContent = plans.length ? plans.length + ' 个待审批' : '暂无审批'; }
          function what(p) {
            const v = p.preview || {};
            if (p.kind === 'files.delete' || p.kind === 'files.trash') return `${v.path || p.target}（${v.sizeText || '目录'}）`;
            if (p.kind === 'media.root.migrate') return `${v.from || p.target} → ${v.to || '?'}，${v.fileCount || 0} 个文件`;
            if (p.kind === 'apps.deploy') return `部署 ${v.name || p.target}，端口 ${v.port || '?'}，镜像 ${v.image || '?'}`;
            if (p.kind === 'ops.site.apply') return `应用站点 ${v.code || p.target}`;
            if (p.kind === 'docker.rebuild' || p.kind === 'docker.container.rebuild') return `重建容器 ${v.name || p.target}`;
            return p.label || `${p.kind} · ${p.target || '—'}`;
          }
          body.innerHTML = plans.length ? `<div class="stack gap8">${plans.map((p) => `<div class="row" style="align-items:flex-start;gap:10px;padding:11px 12px;border:1px solid var(--line);border-radius:9px">
            <div style="min-width:0;flex:1"><div class="row" style="gap:7px"><b class="small">${esc(p.label || p.kind)}</b>${badge(p.target || '—', 'mute')}</div>
              <div class="small mt4">需要审批：<b>${esc(what(p))}</b></div>
              <div class="dim tiny mt4">确认词 <span class="mono">${esc(p.confirm || '—')}</span> · ${new Date(p.expiresAt).toLocaleTimeString('zh-CN', { hour12: false })} 过期</div>
              ${p.preview ? `<details class="mt6"><summary class="dim tiny">查看预演证据</summary><pre class="code tiny" style="max-height:140px;overflow:auto">${esc(JSON.stringify(p.preview, null, 2))}</pre></details>` : ''}</div>
            <div class="row nowrap" style="gap:6px"><button class="btn sm primary" data-plan-approve="${esc(p.id)}">同意</button><button class="btn sm ghost" data-plan-reject="${esc(p.id)}">拒绝</button></div>
          </div>`).join('')}</div>` : FB.empty('shield', '暂无待审批计划', '先在 Docker 重建、文件移入回收站、站点应用等页面生成预演；预演计划会出现在这里。');
          body.querySelectorAll('[data-plan-approve]').forEach((b) => b.addEventListener('click', async () => {
            const p = plans.find((x) => x.id === b.dataset.planApprove);
            if (!p) return;
            const ok = await FB.confirm({
              title: '同意执行审批',
              text: `将执行：<b>${esc(what(p))}</b><br><br>确认词：<code>${esc(p.confirm || '—')}</code><br>执行后不可撤销；请先查看预演证据。`,
              okText: '同意并执行',
              danger: true,
            });
            if (!ok) return;
            b.disabled = true;
            try {
              await ctx.api('/api/ai/plans/' + encodeURIComponent(p.id) + '/approve', { method: 'POST', body: '{}' });
              toast('已同意并执行：' + (p.label || p.kind), 'ok', 6000);
              await loadPlans();
            } catch (e) {
              toast(e.message, 'err', 9000);
              b.disabled = false;
            }
          }));
          body.querySelectorAll('[data-plan-reject]').forEach((b) => b.addEventListener('click', async () => {
            if (!(await FB.confirm({ title: '拒绝计划', text: '该预演计划会立即失效；需要时重新预演即可。', okText: '拒绝', danger: false }))) return;
            try { await ctx.api('/api/ai/plans/' + encodeURIComponent(b.dataset.planReject), { method: 'DELETE' }); toast('计划已拒绝', 'ok'); loadPlans(); } catch (e) { toast(e.message, 'err'); }
          }));
        } catch (e) {
          if (count) { count.className = 'badge bad'; count.textContent = '读取失败'; }
          body.innerHTML = `<div class="dim small">${esc(e.message)}</div>`;
        }
      }

      function render() {
        const s = status || { providers: [], settings: {}, limits: {} };
        const providers = s.providers || [];
        const settings = s.settings || {};
        const enabled = providers.filter((p) => p.enabled);
        const recs = records();
        const groups = batches();
        const latest = groups[0];
        const latestTotal = (latest?.items || []).reduce((n, r) => n + (r.items || []).length, 0);
        host.innerHTML = `<div class="ai-page">
          <div class="ai-hero card fade-up">
            <div class="ai-hero-text">
              <div class="ai-kicker">${icon('shield', 14)} fnbox AI 管家</div>
              <div class="ai-hero-title">把运维上下文交给模型，把执行权留给你</div>
              <div class="ai-hero-sub">支持任意 OpenAI 兼容接口（OpenAI / 火山方舟 / DeepSeek / 自建 one-api）。Key 使用 AES-256-GCM 加密落盘，界面默认只显示掩码；管理员可点「查看 Key」临时显示明文，查看操作会写审计。</div>
            </div>
            <div class="ai-takeover-card ${settings.takeover ? 'on' : ''}">
              <div class="row"><b>接管 fnbox</b><span class="spacer" style="flex:1"></span>
                <label class="switch"><input type="checkbox" id="ai-takeover" ${settings.takeover ? 'checked' : ''} /><i></i></label>
              </div>
              <div class="dim tiny mt6">${settings.takeover ? '已开启：AI 可读取仪表盘、告警与终端最近输出等只读上下文；仍不能自动执行写操作。' : '关闭时：AI 只使用你主动粘贴的终端输出，不读取面板状态。'}</div>
              ${modelPicker('takeover', settings.takeoverModels, providers)}
              <div class="ai-toggle-sub">
                <div class="row"><b>自动完善优化 fnbox</b><span class="spacer" style="flex:1"></span>
                  <label class="switch"><input type="checkbox" id="ai-autoimprove" ${settings.autoImprove ? 'checked' : ''} /><i></i></label>
                </div>
                <div class="dim tiny mt6">${settings.autoImprove ? '已开启：每 ' + (settings.improveHours || 24) + ' 小时只读体检一次，生成改进清单；不会自动改代码或执行命令。' : '开启后生成“可落地的改进清单”，不改代码、不执行命令。'}</div>
                ${modelPicker('improve', settings.improveModels, providers)}
                <div class="row mt8"><button class="btn sm ghost" id="ai-improve-now" ${improveRun?.running ? 'disabled' : ''}>${icon(improveRun?.running ? 'refresh' : 'play', 12)} ${improveRun?.running ? `体检中 ${improveRun.done || 0}/${improveRun.total || '?'}` : '立即体检'}</button><span class="badge ${liveText().cls}" id="ai-improve-live" title="${esc(liveText().title || '')}">${esc(liveText().text)}</span><span class="dim tiny" id="ai-improve-at">${improvement && improvement.lastAt ? '上次 ' + new Date(improvement.lastAt).toLocaleString() : '尚未体检'}</span></div>
              </div>
            </div>
          </div>

          <div class="ai-grid">
            <div class="card fade-up">
              <div class="card-head"><div><div class="card-title">模型列表</div><div class="card-sub">${providers.length}/${s.limits?.providers || 8} · 默认模型用于终端 AI；接管/优化按勾选多选</div></div><div class="spacer"></div>${enabled.length ? '<span class="badge ok">' + enabled.length + ' 个启用</span>' : '<span class="badge warn">未启用</span>'}</div>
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
                  <div class="ai-safety-row">${icon('check', 13)} 只读上下文：仪表盘、告警、容器状态、终端最近输出；优化模型可请求全部 GET API</div>
                  <div class="ai-safety-row">${icon('check', 13)} 写操作仍需界面 preview + 你本人确认</div>
                  <div class="ai-safety-row">${icon('lock', 13)} 模型 Key 加密存储，默认只显示掩码；查看明文需管理员二次确认并写审计</div>
                </div>
                <button class="btn primary sm mt10" id="ai-save">${icon('check', 12)} 保存设置</button>
              </div>
            </div>
          </div>

          <div class="card mt10 fade-up" id="ai-plans">
            <div class="card-head"><div><div class="card-title">审批队列</div><div class="card-sub">待确认的 Procedure 计划 · 同意后二次确认并直接执行；拒绝只让计划失效</div></div><div class="spacer"></div><span class="badge warn" id="ai-plan-count">读取中</span></div>
            <div class="card-body" id="ai-plan-body"><div class="dim small">读取中…</div></div>
          </div>

          <div class="card mt10 fade-up ai-chat-card">
            <div class="card-head"><div><div class="card-title">管家对话 · 接管 fnbox</div><div class="card-sub">同时问已勾选的接管模型；每个模型独立回答，失败不影响其它模型</div></div><div class="spacer"></div><span class="badge ${(settings.takeoverModels || []).length ? 'ok' : 'warn'}" id="ai-chat-badge">${(settings.takeoverModels || []).length ? (settings.takeoverModels || []).length + ' 个模型' : '未选模型'}</span></div>
            <div class="card-body">
              <div class="ai-chat-out" id="ai-chat-out"><div class="ai-empty">${icon('info', 18)}<div>先在「接管 fnbox」里勾选 1 个或多个模型，再在这里提问。多选时会并行调用，分别展示回答。</div></div></div>
              <textarea class="ai-chat-input" id="ai-chat-input" rows="3" placeholder="例如：现在 Docker 和存储有什么风险？给我一个只读排查顺序。"></textarea>
              <div class="row mt8"><span class="dim tiny">只读上下文 · 不执行写操作 · 多模型回答会标注来源</span><span class="spacer" style="flex:1"></span><button class="btn primary sm" id="ai-chat-send">${icon('play', 12)} 发送</button></div>
            </div>
          </div>

          <div class="card mt10 fade-up ai-improve-card">
            <div class="card-head"><div><div class="card-title">自动完善清单</div><div class="card-sub">只保留最新和前一次体检 · 全部复制只取最新一次 · 可清理任意一次或单个模型 · ${s.coverage?.get || 0}/${s.coverage?.total || 0} 个 GET API 可被模型请求</div></div><div class="spacer"></div><div class="ai-improve-actions"><button class="btn sm ghost" id="ai-refresh-improve" type="button" title="重新读取清单">${icon('refresh', 12)} 刷新</button>${groups.length ? `<button class="btn sm ghost" id="ai-copy-all" type="button">${icon('copy', 12)} 复制最新清单</button><span class="badge ok">最新 ${latestTotal} 项 · ${groups.length} 次体检</span>` : '<span class="badge warn">待体检</span>'}</div></div>
            <div class="card-body">
              <div class="ai-improve-livebar" id="ai-improve-progress" ${improveRun?.running ? '' : 'hidden'}>${improveRun?.running ? `正在体检：${improveRun.done || 0}/${improveRun.total || '?'} 个模型 · ${improveRun.percent || 0}%` : ''}</div>
              ${improveRun?.ok === false && improveRun?.error ? `<div class="ai-improve-error"><b>上次体检失败</b><span>${esc(improveRun.error.message || '未知错误')}${improveRun.error.code ? '（' + esc(improveRun.error.code) + '）' : ''}</span></div>` : ''}
              ${improveRun?.ok === true && improveRun.failures?.length ? `<div class="ai-improve-error warn"><b>部分模型体检失败</b><span>${improveRun.failures.map((f) => esc(f.providerName + '：' + f.error + (f.code ? '（' + f.code + '）' : ''))).join('<br>')}</span></div>` : ''}
              ${groups.length ? groups.map(improveBatchHtml).join('') : `<div class="ai-empty">${icon('info', 18)}<div>先在「自动完善优化 fnbox」勾选 1 个或多个模型，再点“立即体检”。每次体检会保留全部模型结果，最多保留最新两次。</div></div>`}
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
        const takeoverModels = selectedFor('takeover');
        const improveModels = selectedFor('improve');
        if (takeover && !takeoverModels.length) { toast('接管已开启，但还没有勾选模型', 'warn'); return; }
        if (autoImprove && !improveModels.length) { toast('自动完善已开启，但还没有勾选模型', 'warn'); return; }
        const body = { takeover, autoImprove, defaultProviderId: host.querySelector('#ai-default').value, takeoverModels, improveModels, systemPrompt: host.querySelector('#ai-prompt').value };
        try {
          const r = await ctx.api('/api/ai/settings', { method: 'POST', body: JSON.stringify(body) });
          status = unwrap(r);
          toast(body.takeover ? '接管已开启（只读）' : '接管已关闭', 'ok');
          render();
        } catch (e) { toast(e.message, 'err'); }
      }

      async function runImproveNow() {
        if (improveRun?.running) {
          startImprovePoll();
          toast('已有体检正在进行，完成后会自动刷新', 'warn');
          return;
        }
        const btn = host.querySelector('#ai-improve-now');
        const old = btn.innerHTML;
        btn.disabled = true; btn.dataset.improveBusy = '1'; btn.innerHTML = '提交中…';
        try {
          const r = await ctx.api('/api/ai/improve', { method: 'POST', body: JSON.stringify({ background: true }) });
          improveRun = unwrap(r);
          render();
          startImprovePoll();
          toast('体检已开始；完成后清单会自动刷新，也可手动刷新', 'ok', 5000);
        } catch (e) {
          btn.disabled = false; btn.dataset.improveBusy = ''; btn.innerHTML = old;
          if (e.code === 'EBUSY') {
            toast(`已有体检正在进行：${e.message}`, 'warn', 6000);
            await pollImprove(true);
          } else if (e.status === 504) {
            toast('网关 504：启动请求超时；后端可能已开始体检。请点「刷新」查看进度，完成后会自动刷新清单', 'err', 10000);
            await pollImprove(true);
          } else {
            toast(`体检启动失败：${e.message}${e.code ? '（' + e.code + '）' : ''}`, 'err', 9000);
          }
        }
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
        await copyText(code, 'Key 已复制到剪贴板');
      }

      function bind() {
        host.querySelector('#ai-add-btn')?.addEventListener('click', addProvider);
        host.querySelector('#ai-save')?.addEventListener('click', saveSettings);
        host.querySelector('#ai-improve-now')?.addEventListener('click', runImproveNow);
        host.querySelector('#ai-refresh-improve')?.addEventListener('click', () => pollImprove(true));
        host.querySelector('#ai-copy-all')?.addEventListener('click', copyImproveAll);
        host.querySelectorAll('.ai-copy-batch').forEach((b) => b.addEventListener('click', () => copyImproveBatch(Number(b.dataset.batchIndex))));
        host.querySelectorAll('.ai-del-batch').forEach((b) => b.addEventListener('click', () => removeImproveBatch(b.dataset.batchId, Number(b.dataset.batchIndex))));
        host.querySelectorAll('.ai-copy-run').forEach((b) => b.addEventListener('click', () => copyImproveRunById(b.dataset.runId)));
        host.querySelectorAll('.ai-del-run').forEach((b) => b.addEventListener('click', () => removeImproveRun(b.dataset.runId)));
        host.querySelector('#ai-chat-send')?.addEventListener('click', sendAiChat);
        host.querySelector('#ai-chat-input')?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendAiChat(); }
        });
        ['takeover', 'improve'].forEach((purpose) => {
          host.querySelectorAll(`[data-model-purpose="${purpose}"]`).forEach((input) => input.addEventListener('change', () => refreshPicker(purpose)));
          host.querySelector(`[data-pick-all="${purpose}"]`)?.addEventListener('click', () => {
            host.querySelectorAll(`[data-model-purpose="${purpose}"]`).forEach((x) => { x.checked = true; });
            refreshPicker(purpose);
          });
          host.querySelector(`[data-pick-none="${purpose}"]`)?.addEventListener('click', () => {
            host.querySelectorAll(`[data-model-purpose="${purpose}"]`).forEach((x) => { x.checked = false; });
            refreshPicker(purpose);
          });
        });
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
      loadPlans();
    },
  };
})();
