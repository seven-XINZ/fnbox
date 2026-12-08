(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, badge, esc } = FB;

  M.logs = {
    async mount(host, ctx) {
      let es = null;
      let live = false;
      let source = 'app';

      host.innerHTML = `
        <div class="card fade-up">
          <div class="toolbar">
            <select id="lg-source" style="width:180px"></select>
            <select id="lg-lines" style="width:110px">
              <option value="200">200 行</option><option value="500">500 行</option><option value="1000">1000 行</option>
            </select>
            <div class="spacer"></div>
            <button class="btn sm" id="lg-live">${icon('play', 12)} 实时跟随</button>
            <button class="btn sm ghost" id="lg-clear">${icon('trash', 12)} 清空</button>
            <button class="btn sm ghost" id="lg-dl">${icon('download', 12)} 下载</button>
          </div>
          <pre class="code log" id="lg-out" style="max-height:calc(100vh - 250px);min-height:380px">加载中…</pre>
        </div>`;

      const sel = host.querySelector('#lg-source');
      const out = host.querySelector('#lg-out');
      let sources = [];
      try {
        sources = (await ctx.api('/api/logs/sources')).sources;
        sel.innerHTML = sources.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
      } catch (e) {
        out.textContent = e.message;
        return () => {};
      }

      async function load() {
        const lines = host.querySelector('#lg-lines').value;
        try {
          const r = await ctx.api(`/api/logs?source=${source}&lines=${lines}`);
          out.textContent = (r.lines || []).join('\n') || '(空)';
          out.scrollTop = out.scrollHeight;
        } catch (e) { out.textContent = e.message; }
      }

      function stopLive() {
        if (es) { es.close(); es = null; }
        live = false;
        host.querySelector('#lg-live').innerHTML = `${icon('play', 12)} 实时跟随`;
        host.querySelector('#lg-live').classList.remove('primary');
      }

      async function startLive() {
        stopLive();
        live = true;
        host.querySelector('#lg-live').innerHTML = `${icon('stop', 12)} 停止跟随`;
        host.querySelector('#lg-live').classList.add('primary');
        out.textContent = '';
        es = new EventSource(FB.url('/api/logs/stream?source=' + encodeURIComponent(source)));
        es.addEventListener('chunk', (ev) => {
          try {
            const d = JSON.parse(ev.data);
            out.textContent += d.text;
            const lines = out.textContent.split('\n');
            if (lines.length > 3000) out.textContent = lines.slice(-2500).join('\n');
            out.scrollTop = out.scrollHeight;
          } catch (e) {}
        });
        es.onerror = () => { /* 浏览器会自动重连 */ };
      }

      sel.addEventListener('change', () => { source = sel.value; stopLive(); load(); });
      host.querySelector('#lg-lines').addEventListener('change', () => { if (!live) load(); });
      host.querySelector('#lg-live').addEventListener('click', () => (live ? stopLive() : startLive()));
      host.querySelector('#lg-clear').addEventListener('click', async () => {
        if (source !== 'app') { FB.toast('仅支持清空本应用日志', 'err'); return; }
        const ok = await FB.confirm({ title: '清空应用日志', text: '将清空 app.log，不可恢复。', okText: '清空' });
        if (!ok) return;
        try { await ctx.api('/api/logs/clear', { method: 'POST', body: JSON.stringify({ source: 'app', confirm: 'CLEAR_LOGS' }) }); FB.toast('已清空'); load(); }
        catch (e) { FB.toast(e.message, 'err'); }
      });
      host.querySelector('#lg-dl').addEventListener('click', () => {
        const text = out.textContent;
        const blob = new Blob([text], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${source}-${Date.now()}.log`;
        a.click();
        URL.revokeObjectURL(a.href);
      });

      await load();
      this.refresh = load;
      return () => stopLive();
    },
  };
})();
