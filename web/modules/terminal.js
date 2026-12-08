/* 终端 + 终端 AI：多皮肤、字体颜色、受控 PTY 会话。无第三方依赖。 */
(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, esc, toast } = FB;
  const SKINS = [
    { id: 'midnight', name: '午夜蓝' },
    { id: 'matrix', name: '黑客绿' },
    { id: 'amber', name: '琥珀' },
    { id: 'paper', name: '纸张浅色' },
    { id: 'solarized', name: 'Solarized' },
  ];
  const FONTS = [
    { id: 'mono', name: '等宽 Mono', css: '"SFMono-Regular","JetBrains Mono","Cascadia Code",Consolas,monospace' },
    { id: 'system', name: '系统 UI', css: 'system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif' },
    { id: 'serif', name: '衬线 Serif', css: 'Georgia,"Noto Serif SC","Songti SC",serif' },
    { id: 'rounded', name: '圆体 Round', css: '"Avenir Next","PingFang SC",system-ui,sans-serif' },
  ];
  const storeKey = 'fnbox.term.ui.v1';

  function loadPref() {
    const def = { skin: 'midnight', font: 'mono', size: 13, fg: '' };
    try { return Object.assign(def, JSON.parse(localStorage.getItem(storeKey) || '{}')); } catch { return def; }
  }
  function savePref(p) { try { localStorage.setItem(storeKey, JSON.stringify(p)); } catch {} }

  const PALETTE = ['#1c1c1c', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#dcdfe6', '#5c6370', '#ff7b86', '#b5e890', '#ffd68a', '#82c4ff', '#e39bff', '#7fe3e3', '#ffffff'];
  function color256(n) {
    n = Number(n);
    if (n < 16) return PALETTE[n] || '';
    if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
    const x = n - 16;
    const r = Math.floor(x / 36), g = Math.floor((x % 36) / 6), b = x % 6;
    const cv = (v) => (v ? 55 + v * 40 : 0);
    return `rgb(${cv(r)},${cv(g)},${cv(b)})`;
  }
  function styleOf(st) {
    const css = [];
    if (st.fg) css.push('color:' + st.fg);
    if (st.bg) css.push('background:' + st.bg);
    if (st.bold) css.push('font-weight:700');
    if (st.dim) css.push('opacity:.72');
    if (st.underline) css.push('text-decoration:underline');
    return css.join(';');
  }
  function ansiToHtml(input) {
    let src = String(input || '');
    src = src.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '');
    src = src.replace(/\x1b\[[0-9;?]*[A-LN-Za-ln-z]/g, '');
    src = src.replace(/\x08/g, '');
    const st = { fg: '', bg: '', bold: false, dim: false, underline: false };
    let out = '';
    let last = 0;
    const re = /\x1b\[([0-9;]*)m/g;
    let m;
    const emit = (text) => {
      if (!text) return;
      const style = styleOf(st);
      out += style ? `<span style="${style}">${esc(text)}</span>` : esc(text);
    };
    while ((m = re.exec(src))) {
      emit(src.slice(last, m.index));
      last = re.lastIndex;
      const codes = (m[1] || '0').split(';').map((x) => Number(x || 0));
      for (let i = 0; i < codes.length; i++) {
        const c = codes[i];
        if (c === 0) { st.fg = ''; st.bg = ''; st.bold = false; st.dim = false; st.underline = false; }
        else if (c === 1) st.bold = true;
        else if (c === 2) st.dim = true;
        else if (c === 4) st.underline = true;
        else if (c === 22) { st.bold = false; st.dim = false; }
        else if (c === 24) st.underline = false;
        else if (c === 39) st.fg = '';
        else if (c === 49) st.bg = '';
        else if (c >= 30 && c <= 37) st.fg = PALETTE[c - 30] || '';
        else if (c >= 90 && c <= 97) st.fg = PALETTE[8 + c - 90] || '';
        else if (c >= 40 && c <= 47) st.bg = PALETTE[c - 40] || '';
        else if (c >= 100 && c <= 107) st.bg = PALETTE[8 + c - 100] || '';
        else if (c === 38 || c === 48) {
          const key = c === 38 ? 'fg' : 'bg';
          if (codes[i + 1] === 5 && codes[i + 2] !== undefined) { st[key] = color256(codes[i + 2]); i += 2; }
          else if (codes[i + 1] === 2 && codes[i + 4] !== undefined) { st[key] = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`; i += 4; }
        }
      }
    }
    emit(src.slice(last));
    return out;
  }

  function cmdFrom(text) {
    const fence = /```(?:bash|sh|shell|zsh)?\s*\n([\s\S]*?)```/i.exec(String(text || ''));
    if (fence) return fence[1].trim();
    const lines = String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);
    const line = lines.find((x) => /^(\$|#)\s+/.test(x));
    return line ? line.replace(/^(\$|#)\s+/, '') : '';
  }

  M.terminal = {
    async mount(host, ctx) {
      const pref = loadPref();
      let providers = [];
      let takeover = false;
      let defaultProvider = '';
      let session = null;
      let es = null;
      let pollTimer = null;
      let pollBusy = false;
      let lastSeq = 0;
      let buf = '';
      let alive = false;
      const history = [];
      const messages = [];

      host.innerHTML = `<div class="term-page">
        <div class="term-layout">
          <div class="card term-card">
            <div class="term-head">
              <div class="term-title"><span class="term-led"></span><b>受控终端</b><span class="dim tiny" id="tm-meta">未连接</span></div>
              <div class="term-tools">
                <select id="tm-skin" title="终端皮肤">${SKINS.map((s) => `<option value="${s.id}" ${pref.skin === s.id ? 'selected' : ''}>${s.name}</option>`).join('')}</select>
                <select id="tm-font" title="字体">${FONTS.map((f) => `<option value="${f.id}" ${pref.font === f.id ? 'selected' : ''}>${f.name}</option>`).join('')}</select>
                <select id="tm-size" title="字号">${[12, 13, 14, 15, 16, 18].map((n) => `<option value="${n}" ${Number(pref.size) === n ? 'selected' : ''}>${n}px</option>`).join('')}</select>
                <label class="term-color" title="字体颜色">${icon('edit', 12)}<input type="color" id="tm-fg" value="${pref.fg || '#e6eaf2'}" /></label>
                <button class="btn sm ghost" id="tm-new" title="新建会话">${icon('plus', 12)} 新建</button>
                <button class="btn sm ghost" id="tm-close" title="关闭会话">${icon('close', 12)}</button>
              </div>
            </div>
            <div class="term-screen skin-${pref.skin}" id="tm-screen"><div class="term-welcome">正在连接终端…</div></div>
            <div class="term-inputbar">
              <span class="term-prompt" id="tm-prompt">$</span>
              <input id="tm-input" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="输入命令，Enter 执行；↑↓ 历史" disabled />
              <button class="btn sm ghost" id="tm-ctrlc" title="发送 Ctrl+C">^C</button>
              <button class="btn sm ghost" id="tm-clear" title="清屏（仅本地）">清屏</button>
            </div>
            <div class="term-foot dim tiny"><span id="tm-status">等待连接</span><span>固定 shell · admin only · 全程审计</span></div>
          </div>
          <div class="card term-ai">
            <div class="term-ai-head">
              <div><div class="card-title">终端 AI</div><div class="card-sub">只读上下文 · 命令需你确认后执行</div></div>
              <span class="badge ${takeover ? 'ok' : 'warn'}" id="tm-takeover">接管加载中</span>
            </div>
            <div class="term-ai-provider">
              <select id="tm-provider"><option value="">加载模型…</option></select>
              <a class="btn sm ghost" href="#ai" id="tm-ai-link">${icon('settings', 12)} 模型</a>
            </div>
            <div class="term-ai-log" id="tm-ai-log">
              <div class="term-ai-empty">${icon('info', 18)}<div>问它“磁盘满了怎么排查”或“这个容器为什么退出”。<br />回答中的命令可一键插入左侧终端。</div></div>
            </div>
            <div class="term-ai-compose">
              <textarea id="tm-ai-input" rows="2" placeholder="描述问题，或粘贴终端报错…"></textarea>
              <div class="term-ai-actions">
                <span class="dim tiny" id="tm-ai-hint">Enter 发送 · Shift+Enter 换行</span>
                <button class="btn sm primary" id="tm-ai-send">${icon('play', 12)} 发送</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;

      const $ = (s) => host.querySelector(s);
      const screen = $('#tm-screen');
      const input = $('#tm-input');
      const statusEl = $('#tm-status');
      const metaEl = $('#tm-meta');
      const providerSel = $('#tm-provider');
      const aiLog = $('#tm-ai-log');
      const aiInput = $('#tm-ai-input');

      function applyPref() {
        screen.className = 'term-screen skin-' + pref.skin;
        const font = FONTS.find((f) => f.id === pref.font) || FONTS[0];
        screen.style.fontFamily = font.css;
        screen.style.fontSize = Number(pref.size || 13) + 'px';
        if (pref.fg) screen.style.setProperty('--term-fg', pref.fg); else screen.style.removeProperty('--term-fg');
      }
      applyPref();

      function draw() {
        if (!buf) { screen.innerHTML = '<div class="term-welcome">连接已建立，等待输出…</div>'; return; }
        screen.innerHTML = `<span class="term-output">${ansiToHtml(buf)}</span>`;
        screen.scrollTop = screen.scrollHeight;
      }
      function append(text) {
        buf += String(text || '');
        if (buf.length > 90000) buf = buf.slice(-65000);
        draw();
      }
      function setAlive(v, text) {
        alive = !!v;
        input.disabled = !alive;
        metaEl.textContent = session ? `${session.shell || 'shell'} · pid ${session.pid || '-'}` : '未连接';
        statusEl.textContent = text || (alive ? '已连接' : '未连接');
        host.querySelector('.term-led').style.background = alive ? '#22c55e' : '#ef4444';
      }

      function stopLive() {
        if (es) { try { es.close(); } catch {} es = null; }
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      }
      async function pollOnce() {
        if (!session || pollBusy) return;
        pollBusy = true;
        try {
          const r = await ctx.api(`/api/terminal/poll?session=${encodeURIComponent(session.id)}&after=${lastSeq}`);
          const d = r.data || r;
          for (const c of d.chunks || []) { lastSeq = Math.max(lastSeq, c.seq); append(c.text); }
          if (!d.alive) setAlive(false, '进程已退出');
        } catch (e) {
          setAlive(false, '连接中断：' + e.message);
          stopLive();
        } finally { pollBusy = false; }
      }
      function startPoll() {
        stopLive();
        pollTimer = setInterval(pollOnce, 2500);
        pollOnce();
      }
      function attachLive(id) {
        stopLive();
        lastSeq = 0;
        buf = '';
        draw();
        try {
          es = new EventSource(FB.url(`/api/terminal/stream?session=${encodeURIComponent(id)}&after=0`));
          es.addEventListener('output', (ev) => {
            try {
              const d = JSON.parse(ev.data);
              lastSeq = Math.max(lastSeq, Number(d.seq || 0));
              append(d.text);
            } catch {}
          });
          es.addEventListener('exit', () => { setAlive(false, '进程已退出'); stopLive(); });
          es.onerror = () => { if (pollTimer) return; startPoll(); };
        } catch (e) {
          toast('SSE 不可用，已切换轮询：' + e.message, 'warn');
          startPoll();
        }
      }

      async function listSessions() {
        const r = await ctx.api('/api/terminal');
        return (r.data || r).sessions || [];
      }
      async function openNew() {
        try {
          const r = await ctx.api('/api/terminal', { method: 'POST', body: '{}' });
          session = r.data || r;
          setAlive(true, '已连接');
          attachLive(session.id);
          input.focus();
          toast('终端已打开 · ' + session.shell, 'ok');
        } catch (e) { toast(e.message, 'err'); }
      }
      async function ensure() {
        try {
          const list = await listSessions();
          const live = list.find((s) => s.alive);
          if (live) {
            session = live;
            setAlive(true, '已连接（恢复）');
            attachLive(live.id);
            input.focus();
          } else {
            await openNew();
          }
        } catch (e) { setAlive(false, '终端不可用：' + e.message); }
      }

      async function sendLine() {
        const line = input.value;
        if (!session || !alive) { toast('终端未连接', 'warn'); return; }
        try {
          await ctx.api('/api/terminal/input', { method: 'POST', body: JSON.stringify({ session: session.id, data: line + '\n' }) });
          if (line.trim()) { history.push(line); if (history.length > 80) history.shift(); }
          input.value = '';
        } catch (e) { toast(e.message, 'err'); }
      }

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); sendLine(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); const last = history.pop(); if (last !== undefined) { input.value = last; history.push(last); } }
        else if (e.key === 'ArrowDown') { e.preventDefault(); input.value = ''; }
        else if (e.key === 'Tab') { e.preventDefault(); if (session && alive) ctx.api('/api/terminal/input', { method: 'POST', body: JSON.stringify({ session: session.id, data: '\t' }) }).catch(() => {}); }
      });
      $('#tm-ctrlc').addEventListener('click', () => {
        if (!session || !alive) return;
        ctx.api('/api/terminal/input', { method: 'POST', body: JSON.stringify({ session: session.id, data: '\u0003' }) }).catch((e) => toast(e.message, 'err'));
      });
      $('#tm-clear').addEventListener('click', () => { buf = ''; draw(); });
      $('#tm-new').addEventListener('click', () => {
        if (session && alive) {
          FB.confirm({ title: '新建终端会话', text: '当前会话会保留在后台，可稍后恢复。继续新建？', okText: '新建' }).then((ok) => { if (ok) openNew(); });
        } else openNew();
      });
      $('#tm-close').addEventListener('click', () => {
        if (!session) return;
        FB.confirm({ title: '关闭终端', text: '将结束进程 ' + esc(session.pid || '') + '，并记录审计。', okText: '关闭', danger: true }).then(async (ok) => {
          if (!ok) return;
          try {
            await ctx.api('/api/terminal/close', { method: 'POST', body: JSON.stringify({ session: session.id }) });
            stopLive(); session = null; buf = ''; setAlive(false, '已关闭'); draw();
            toast('终端已关闭', 'ok');
          } catch (e) { toast(e.message, 'err'); }
        });
      });
      $('#tm-skin').addEventListener('change', (e) => { pref.skin = e.target.value; savePref(pref); applyPref(); });
      $('#tm-font').addEventListener('change', (e) => { pref.font = e.target.value; savePref(pref); applyPref(); });
      $('#tm-size').addEventListener('change', (e) => { pref.size = Number(e.target.value); savePref(pref); applyPref(); });
      $('#tm-fg').addEventListener('input', (e) => { pref.fg = e.target.value; savePref(pref); applyPref(); });

      async function loadAi() {
        try {
          const r = await ctx.api('/api/ai/status');
          const d = r.data || r;
          providers = d.providers || [];
          takeover = !!(d.settings && d.settings.takeover);
          defaultProvider = (d.settings && d.settings.defaultProviderId) || (providers[0] && providers[0].id) || '';
          providerSel.innerHTML = providers.length
            ? providers.filter((p) => p.enabled).map((p) => `<option value="${esc(p.id)}" ${p.id === defaultProvider ? 'selected' : ''}>${esc(p.name)} · ${esc(p.model)}</option>`).join('') || '<option value="">无启用模型</option>'
            : '<option value="">未配置模型</option>';
          const b = $('#tm-takeover');
          b.className = 'badge ' + (takeover ? 'ok' : 'warn');
          b.textContent = takeover ? '已接管' : '未接管';
          b.title = takeover ? 'AI 可读取 fnbox 只读上下文' : 'AI 只使用你输入的终端输出';
        } catch (e) {
          providerSel.innerHTML = '<option value="">读取失败</option>';
        }
      }

      function renderAi() {
        if (!messages.length) return;
        aiLog.innerHTML = messages.map((m, i) => {
          const cmd = m.role === 'assistant' ? cmdFrom(m.content) : '';
          return `<div class="term-ai-msg ${m.role}">
            <div class="term-ai-role">${m.role === 'user' ? '你' : 'AI 管家'}</div>
            <div class="term-ai-text">${esc(m.content).replace(/\n/g, '<br />')}</div>
            ${cmd ? `<button class="btn sm ghost term-insert" data-i="${i}" title="插入左侧命令输入框">${icon('terminal', 12)} 插入终端</button>` : ''}
          </div>`;
        }).join('');
        aiLog.scrollTop = aiLog.scrollHeight;
      }
      aiLog.addEventListener('click', (e) => {
        const b = e.target.closest('.term-insert');
        if (!b) return;
        const m = messages[Number(b.dataset.i)];
        const cmd = cmdFrom(m && m.content);
        if (!cmd) return;
        input.value = cmd;
        input.focus();
        toast('命令已插入，请检查后按 Enter 执行', 'info');
      });

      async function sendAi() {
        const text = aiInput.value.trim();
        if (!text) return;
        if (!providers.length) { toast('先到 AI 管家配置模型', 'warn'); location.hash = 'ai'; return; }
        const pid = providerSel.value || defaultProvider;
        if (!pid) { toast('没有启用的模型', 'warn'); return; }
        messages.push({ role: 'user', content: text });
        aiInput.value = '';
        renderAi();
        const btn = $('#tm-ai-send');
        btn.disabled = true; btn.innerHTML = '思考中…';
        try {
          const r = await ctx.api('/api/ai/chat', { method: 'POST', body: JSON.stringify({ providerId: pid, messages: messages.slice(-16), terminalOutput: buf.slice(-4000) }) });
          const d = r.data || r;
          messages.push({ role: 'assistant', content: d.content });
          renderAi();
        } catch (e) {
          messages.push({ role: 'assistant', content: '调用失败：' + e.message });
          renderAi();
          toast(e.message, 'err');
        } finally { btn.disabled = false; btn.innerHTML = FB.icon('play', 12) + ' 发送'; }
      }
      $('#tm-ai-send').addEventListener('click', sendAi);
      aiInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendAi(); }
      });
      $('#tm-ai-link').addEventListener('click', () => { location.hash = 'ai'; });

      await Promise.all([loadAi(), ensure()]);
      return () => { stopLive(); };
    },
  };
})();
