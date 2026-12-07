/* M9：IP 访问地图（离线 SVG + 5 秒聚合 + SSE + Canvas 流星） */
(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, esc, badge, toast } = FB;

  const W = 1000, H = 500;
  const project = (p) => ({ x: (Number(p.lon) + 180) / 360 * W, y: (90 - Number(p.lat)) / 180 * H });

  M.map = {
    async mount(host, ctx) {
      const state = { meta: null, summary: null, range: '5m', mode: 'access', scope: 'world', assets: {}, viewBox: '', es: null, destroy: null, seen: new Set(), first: true };
      const session = ctx.state && ctx.state.session ? ctx.state.session : {};
      host.innerHTML = `<div class="map-shell">
        <div class="map-toolbar card">
          <div class="tabs map-mode"><button class="js-mode active" data-mode="access">访问</button><button class="js-mode" data-mode="block">拦截</button></div>
          <div class="map-ranges"><button class="js-range active" data-range="5m">5m</button><button class="js-range" data-range="1h">1h</button><button class="js-range" data-range="24h">24h</button></div>
          <div class="map-scopes"><button class="js-scope active" data-scope="world">世界</button><button class="js-scope" data-scope="cn">中国</button></div>
          <div class="spacer"></div>
          <span class="map-live ${session.role === 'viewer' ? 'muted' : ''}">${icon('wifi', 12)} <b>LIVE</b> 5s</span>
          <button class="btn sm ghost js-hub">${icon('settings', 13)} 地图中心</button>
          <button class="btn sm ghost js-upload">${icon('upload', 13)} 归属地库</button>
          <input type="file" class="js-file" accept=".csv,.xdb,.mmdb" hidden />
        </div>
        <div class="map-grid">
          <div class="card map-card">
            <div class="card-head"><div><div class="card-title">实时访问拓扑</div><div class="card-sub" id="map-sub">读取中…</div></div><div class="spacer"></div><span id="map-badge"></span></div>
            <div class="map-stage" id="map-stage">
              <div class="map-svg" id="map-svg"></div>
              <div class="map-bubbles" id="map-bubbles"></div>
              <canvas class="map-meteor" id="map-meteor"></canvas>
              <div class="map-empty" id="map-empty" hidden></div>
              <div class="map-hud"><span>HUB</span><b id="map-hub-name">-</b><span id="map-hub-pos"></span></div>
            </div>
            <div class="map-legend">
              <span class="lg"><i class="dot acc"></i>访问</span><span class="lg"><i class="dot blk"></i>拦截</span>
              <span class="lg"><i class="ring"></i>5 秒聚合 · 12 分钟环形</span>
              <div class="spacer"></div><span class="dim tiny">点击气泡查看命中（operator / admin）</span>
            </div>
          </div>
          <aside class="map-side">
            <div class="map-stats">
              <div class="card stat"><div class="stat-top">${icon('network', 14)} 窗口请求</div><div class="stat-value" id="ms-total">-</div><div class="stat-foot" id="ms-range">5 分钟</div></div>
              <div class="card stat"><div class="stat-top">${icon('shield', 14)} 拦截</div><div class="stat-value" id="ms-block">-</div><div class="stat-foot">403 / 444 / 429 · WAF</div></div>
              <div class="card stat"><div class="stat-top">${icon('globe', 14)} 活跃地区</div><div class="stat-value" id="ms-regions">-</div><div class="stat-foot">最多 30 个气泡</div></div>
              <div class="card stat"><div class="stat-top">${icon('users', 14)} 独立来源</div><div class="stat-value" id="ms-uv">-</div><div class="stat-foot">按 5 分钟去重</div></div>
            </div>
            <div class="card map-status">
              <div class="card-head"><div class="card-title">数据链路</div><div class="spacer"></div><button class="btn sm ghost js-refresh">${icon('refresh', 12)} 刷新</button></div>
              <div class="card-body" id="map-status"></div>
            </div>
            <div class="card map-privacy">
              <div class="card-head"><div class="card-title">隐私边界</div><div class="spacer"></div>${badge('离线', 'ok')}</div>
              <div class="card-body small dim">入库 IP 掩 /24；viewer 仅见地区聚合；operator 命中列表掩码；admin 导出原始 IP 需二次确认并审计。归属地库用户上传，不随包分发。</div>
            </div>
          </aside>
        </div>
      </div>`;

      const $ = (s) => host.querySelector(s);
      const stage = $('#map-stage'), svgHost = $('#map-svg'), bubbleHost = $('#map-bubbles');
      function projectScreen(p) {
        const svg = svgHost.querySelector('svg');
        if (!svg) return { x: 0, y: 0 };
        const pt = svg.createSVGPoint(); pt.x = project(p).x; pt.y = project(p).y;
        const m = svg.getScreenCTM();
        if (!m) return { x: 0, y: 0 };
        const q = pt.matrixTransform(m);
        const r = stage.getBoundingClientRect();
        return { x: q.x - r.left, y: q.y - r.top };
      }
      const m2 = window.FnMapMeteor($('#map-meteor'), projectScreen);
      m2.resize();
      const ro = new ResizeObserver(() => { m2.resize(); layout(); });
      ro.observe(stage);

      function loadAsset(scope) {
        if (state.assets[scope]) return Promise.resolve(state.assets[scope]);
        const file = scope === 'cn' ? 'china' : 'world';
        return fetch(FB.url('/assets/map/' + file + '.svg'), { credentials: 'same-origin' })
          .then((r) => { if (!r.ok) throw new Error('底图加载失败'); return r.text(); })
          .then((text) => {
            if (!/^<svg[\s>]/.test(text.trim())) throw new Error('底图格式错误');
            state.assets[scope] = text; return text;
          });
      }

      async function drawBase() {
        const text = await loadAsset(state.scope);
        resetBubbles();
        svgHost.innerHTML = text;
        const svg = svgHost.querySelector('svg');
        if (svg) {
          svg.removeAttribute('width'); svg.removeAttribute('height');
          svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
          svg.setAttribute('class', 'map-base');
          state.viewBox = svg.getAttribute('viewBox') || '';
          // 中国视图对省份留出名称提示
          svg.querySelectorAll('path[data-name]').forEach((p) => {
            p.setAttribute('data-label', p.getAttribute('data-name') || '');
            p.addEventListener('mouseenter', () => { p.classList.add('hot'); });
            p.addEventListener('mouseleave', () => { p.classList.remove('hot'); });
          });
        }
        stage.classList.toggle('cn', state.scope === 'cn');
        stage.classList.toggle('world', state.scope === 'world');
        requestAnimationFrame(() => { m2.resize(); layout(); });
      }

      function val(reg) { return state.mode === 'block' ? reg.blocked : reg.pv; }

      const nodes = new Map();
      let hubNode = null;

      function resetBubbles() {
        bubbleHost.innerHTML = '';
        nodes.clear();
        hubNode = null;
      }

      function makeBubble(r) {
        const label = r.province || r.country || r.code;
        return `<button class="bubble" data-code="${esc(r.code)}" data-province="${esc(label)}">
          <span class="pulse"></span><i></i><em>${esc(label)}</em><strong>0</strong></button>`;
      }

      function updateBubble(el, r, size, alpha, fresh, label, value) {
        el.dataset.code = r.code;
        el.dataset.province = label;
        el.dataset.ts = String(r.lastTs || 0);
        el.classList.toggle('blk', state.mode === 'block');
        el.classList.toggle('acc', state.mode !== 'block');
        el.classList.toggle('blink', fresh);
        el.style.setProperty('--s', size.toFixed(1) + 'px');
        el.style.setProperty('--a', alpha);
        el.setAttribute('aria-label', `${label} ${value} PV ${state.mode === 'block' ? '拦截' : '访问'}`);
        el.title = `${label} · ${value} ${state.mode === 'block' ? '拦截' : '访问'}`;
        const em = el.querySelector('em'); if (em) em.textContent = label;
        const strong = el.querySelector('strong'); if (strong) strong.textContent = String(value);
      }

      function layout() {
        const d = state.summary || { regions: [] };
        const now = Date.now();
        const list = (d.regions || []).filter((r) => val(r) > 0).slice(0, state.range === '5m' ? 30 : 10);
        const max = Math.max(1, ...list.map((r) => val(r)));
        const keep = new Set();
        const placed = [];
        for (const r of list) {
          keep.add(r.code);
          const age = Math.max(0, now - (r.lastTs || now)) / 1000;
          const size = Math.min(26, Math.max(3, 26 * (0.3 + 0.7 * Math.exp(-age / 90))));
          const alpha = .38 + .62 * Math.min(1, 0.45 + 0.55 * (val(r) / max));
          const fresh = age < 5;
          const label = r.province || r.country || r.code;
          let el = nodes.get(r.code);
          if (!el) {
            bubbleHost.insertAdjacentHTML('beforeend', makeBubble(r));
            el = bubbleHost.lastElementChild;
            nodes.set(r.code, el);
            el.addEventListener('click', (e) => { e.stopPropagation(); openHits(el.dataset.code); });
          }
          updateBubble(el, r, size, alpha, fresh, label, val(r));
          const p = projectScreen(r);
          el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
          const crowded = placed.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 34);
          el.classList.toggle('nolabel', crowded);
          placed.push(p);
        }
        for (const [code, el] of nodes) {
          if (keep.has(code)) continue;
          nodes.delete(code);
          el.classList.add('fade');
          setTimeout(() => el.remove(), 300);
        }
        const hub = state.meta ? state.meta.hub : null;
        if (hub) {
          if (!hubNode) {
            bubbleHost.insertAdjacentHTML('beforeend', `<div class="hub" id="map-hub">${icon('database', 14)}<span>${esc(hub.name || 'HUB')}</span></div>`);
            hubNode = bubbleHost.lastElementChild;
          }
          hubNode.querySelector('span').textContent = hub.name || 'HUB';
          const p = projectScreen(hub);
          hubNode.style.left = p.x + 'px'; hubNode.style.top = p.y + 'px';
        }
      }

      function fmtRange() { return { '5m': '5 分钟', '1h': '1 小时', '24h': '24 小时' }[state.range]; }

      function paintHeat() {
        const svg = svgHost.querySelector('svg'); if (!svg) return;
        for (const p of svg.querySelectorAll('path[data-name]')) { p.style.fill = ''; p.classList.remove('heat'); }
        if (state.range === '5m' || state.scope !== 'cn') return;
        const regs = (state.summary || {}).regions || [];
        const max = Math.max(1, ...regs.map((r) => val(r)));
        for (const p of svg.querySelectorAll('path[data-name]')) {
          const name = p.getAttribute('data-name');
          const hit = regs.find((r) => r.province === name);
          if (!hit || !val(hit)) continue;
          const a = .12 + .6 * (val(hit) / max);
          p.classList.add('heat');
          p.style.fill = state.mode === 'block' ? `rgba(239,68,68,${a.toFixed(2)})` : `rgba(76,141,255,${a.toFixed(2)})`;
        }
      }

      function paintSummary() {
        const d = state.summary || { regions: [], total: 0, blocked: 0, uv: 0 };
        $('#ms-total').textContent = Number(d.total || 0).toLocaleString();
        $('#ms-block').textContent = Number(d.blocked || 0).toLocaleString();
        $('#ms-regions').textContent = Number((d.regions || []).length).toLocaleString();
        $('#ms-uv').textContent = Number(d.uv || 0).toLocaleString();
        $('#ms-range').textContent = `${fmtRange()} · ${state.mode === 'block' ? '仅拦截' : '全部访问'}`;
        $('#map-badge').innerHTML = badge(state.mode === 'block' ? '拦截视图' : '访问视图', state.mode === 'block' ? 'bad' : 'ok');
        const sub = state.meta ? `${state.scope === 'cn' ? '中国省级' : '世界'} · ${fmtRange()} · ${state.mode === 'block' ? '拦截' : '访问'} · 更新 ${new Date(d.generatedAt || Date.now()).toLocaleTimeString()}` : '读取中…';
        $('#map-sub').textContent = sub;
        if (state.meta) {
          $('#map-hub-name').textContent = state.meta.hub.name || 'HUB';
          $('#map-hub-pos').textContent = `${Number(state.meta.hub.lat).toFixed(2)}, ${Number(state.meta.hub.lon).toFixed(2)}`;
        }
        paintHeat();
        layout();
      }

      function paintStatus() {
        const m = state.meta; if (!m) return;
        const item = (ok, title, desc) => `<div class="map-row"><span class="sdot ${ok ? 'ok' : 'bad'}"></span><div><b>${esc(title)}</b><div class="dim tiny">${esc(desc)}</div></div></div>`;
        const path = (m.logPaths || []).join('、') || '未检测到 OpenResty access.log';
        const geoAge = m.geo.mtime ? (Date.now() - m.geo.mtime) / 86400000 : 0;
        $('#map-status').innerHTML = [
          item(m.logReady, m.logReady ? '访问日志已接入' : '访问日志未接入', path + (m.logError ? ' · ' + m.logError : '')) + (m.logReady ? '' : `<button class="btn sm ghost js-copy-log">${icon('code', 12)} 复制 log_format</button>`),
          item(m.geoReady, m.geoReady ? `归属地库 ${m.geo.rows.toLocaleString()} 段` : '归属地库未上传', m.geoReady ? `离线 CSV · 本机文件 data/map/regions.csv${geoAge > 180 ? ' · 已过期 ' + Math.floor(geoAge) + ' 天，请更新' : ''}` : '请上传 ≥1 万段 CSV；xdb/mmdb 需先转换，不做静默降级'),
          item(!!m.trustedProxies.length, '可信代理', m.trustedProxies.length ? m.trustedProxies.join(', ') : m.trustedWarning),
          item(true, '采集计数', `解析 ${m.counters.parsed} · 跳过 ${m.counters.skipped} · 桶 ${m.agg.buckets} · 命中 ${m.agg.hits}`),
        ].join('');
        $('#map-empty').hidden = !!(m.geoReady && m.logReady);
        if (!m.geoReady || !m.logReady) {
          $('#map-empty').innerHTML = `<div class="empty-map"><b>${!m.geoReady ? '先上传离线归属地库' : '等待访问日志'}</b><span>${!m.geoReady ? 'CSV ≥ 1 万段，写入本机后立即生效。' : '已识别 OpenResty，但 access.log 暂不可读；复制下方 log_format 到站点配置，或在地图中心设置日志路径。'}</span></div>`;
        }
        const cp = host.querySelector('.js-copy-log');
        if (cp) cp.addEventListener('click', async () => {
          const fmt = `log_format fnbox '$remote_addr|$time_iso8601|$host|$request_method|$request_uri|$status|$body_bytes_sent|$http_referer|$http_user_agent|$request_time|$upstream_addr|$http_x_forwarded_for';`;
          try { await navigator.clipboard.writeText(fmt); toast('log_format 已复制'); } catch { toast(fmt, 'info', 8000); }
        });
      }

      async function loadMeta() {
        const r = await ctx.api('/api/map/meta');
        state.meta = r.data;
        paintStatus();
        $('#map-hub-name').textContent = state.meta.hub.name || 'HUB';
        $('#map-hub-pos').textContent = `${Number(state.meta.hub.lat).toFixed(2)}, ${Number(state.meta.hub.lon).toFixed(2)}`;
      }

      async function loadSummary() {
        const r = await ctx.api(`/api/map/summary?range=${state.range}&mode=${state.mode}&scope=${state.scope}`);
        state.summary = r.data;
        paintSummary();
      }

      async function refresh() {
        try { await loadMeta(); await loadSummary(); }
        catch (e) { toast(e.message, 'err'); }
      }

      async function openHits(code) {
        if (session.role === 'viewer') { toast('viewer 只能查看地区聚合，不能查看命中列表', 'info'); return; }
        const r0 = (state.summary && state.summary.regions || []).find((x) => x.code === code);
        const province = r0 ? (r0.province || r0.country || code) : code;
        try {
          const u = new URL(location.href);
          u.searchParams.set('province', province);
          history.replaceState(null, '', u.pathname + u.search + u.hash);
        } catch {}
        const drawer = FB.drawer('命中列表', '<div class="dim small">读取中…</div>', { wide: true, sub: `${province} · ${code}` });
        try {
          const r = await ctx.api(`/api/map/hits?code=${encodeURIComponent(code)}&mode=${state.mode}&limit=50`);
          const list = r.data.list || [];
          drawer.body.innerHTML = `<div class="toolbar"><span class="mono small">${esc(code)}</span><div class="spacer"></div><span class="dim tiny">${list.length} 条 · IP 掩码 /24</span><button class="btn sm ghost" id="map-diag">${icon('search', 12)} 诊断钻取</button></div>
            <div class="table-wrap mt10"><table class="tbl"><thead><tr><th>时间</th><th>IP</th><th>状态</th><th>主机</th><th>URI</th><th>类型</th></tr></thead><tbody>
            ${list.map((h) => `<tr><td class="dim tiny nowrap">${esc(new Date(h.ts).toLocaleTimeString())}</td><td class="mono small">${esc(h.ip)}</td><td>${h.status}</td><td class="mono small">${esc(h.host || '-')}</td><td class="mono small" style="word-break:break-all">${esc(h.uri || '-')}</td><td>${h.blocked ? badge('拦截', 'bad') : badge('访问', 'ok')}</td></tr>`).join('') || `<tr><td colspan="6">${FB.empty('info', '窗口内没有命中', '仅保留最近 12 分钟')}</td></tr>`}</tbody></table></div>
            <div id="map-diag-result" class="mt16"></div>`;
          drawer.body.querySelector('#map-diag')?.addEventListener('click', async () => {
            const btn = drawer.body.querySelector('#map-diag');
            btn.disabled = true;
            try {
              const dg = await ctx.api(`/api/map/diagnose?code=${encodeURIComponent(code)}&limit=100`);
              const d = dg.data || {};
              const sites = (d.sites || []).map((x) => `<li><span class="b">${esc(x.name)}</span> <span class="mono dim">${esc(x.domains.join(', '))}</span> · ${esc(x.mode)} · ${esc(x.upstream || '无 upstream')}</li>`).join('') || '<li class="dim">未匹配到站点</li>';
              const containers = (d.containers || []).map((x) => `<li><span class="b">${esc(x.name)}</span> <span class="mono dim">${esc(x.image)}</span> · ${esc(x.state)}</li>`).join('') || '<li class="dim">未匹配到容器（按站点 upstream 端口匹配）</li>';
              const uris = (d.topUris || []).map((x) => `<li><span class="mono">${esc(x.uri)}</span> · ${x.count}</li>`).join('') || '<li class="dim">无 URI</li>';
              const audits = (d.audits || []).map((a) => `<li><span class="dim tiny">${esc(new Date(a.at || a.ts || 0).toLocaleTimeString())}</span> ${esc(a.action || a.target || '')}</li>`).join('') || '<li class="dim">无关联审计</li>';
              drawer.body.querySelector('#map-diag-result').innerHTML = `<div class="card"><div class="card-head"><div><div class="card-title">异常访问 → 站点/容器 → 审计</div><div class="card-sub">${d.hits || 0} 条命中 · ${d.blocked || 0} 条拦截 · 12 分钟窗口 · ${esc(d.privacy || '')}</div></div><div class="spacer"></div>${badge('只读', 'ok')}</div><div class="card-body small">
                <div class="b">站点</div><ul style="margin:6px 0 0 18px">${sites}</ul>
                <div class="b mt10">容器</div><ul style="margin:6px 0 0 18px">${containers}</ul>
                <div class="b mt10">Top URI</div><ul style="margin:6px 0 0 18px">${uris}</ul>
                <div class="b mt10">关联审计</div><ul style="margin:6px 0 0 18px">${audits}</ul>
                <div class="hint dim tiny mt10">跳转入口：${esc((d.links || {}).site || '')} · ${esc((d.links || {}).container || '')} · ${esc((d.links || {}).audit || '')}</div>
              </div></div>`;
            } catch (e) { drawer.body.querySelector('#map-diag-result').innerHTML = FB.empty('warning', '诊断失败', esc(e.message)); }
            finally { btn.disabled = false; }
          });
        } catch (e) { drawer.body.innerHTML = FB.empty('warning', '读取失败', esc(e.message)); }
      }

      function openHub() {
        const hub = state.meta ? state.meta.hub : { name: '', lat: 0, lon: 0 };
        FB.modal({
          title: '地图中心 (HUB)',
          body: `<div class="form-grid"><label class="fld"><span>名称</span><input id="mh-name" maxlength="40" value="${esc(hub.name || '')}" /></label>
            <label class="fld"><span>纬度</span><input id="mh-lat" type="number" step="0.0001" min="-90" max="90" value="${esc(hub.lat)}" /></label>
            <label class="fld"><span>经度</span><input id="mh-lon" type="number" step="0.0001" min="-180" max="180" value="${esc(hub.lon)}" /></label></div>
            <div class="dim tiny mt10">气泡由中心向外飞出；只更新地图，不改动日志或站点。</div>`,
          okText: '保存',
          onOk: async (box) => {
            const name = box.querySelector('#mh-name').value.trim();
            const lat = Number(box.querySelector('#mh-lat').value);
            const lon = Number(box.querySelector('#mh-lon').value);
            const r = await ctx.api('/api/map/hub', { method: 'POST', body: JSON.stringify({ name, lat, lon }) });
            state.meta.hub = r.data.hub;
            paintSummary(); toast('地图中心已更新');
          },
        });
      }

      function pickFile() {
        const input = $('.js-file');
        input.value = '';
        input.click();
      }

      async function uploadFile(file) {
        if (!file) return;
        if (/\.(xdb|mmdb)$/i.test(file.name)) { toast('当前仅支持离线 CSV；xdb/mmdb 请先转换为 CSV，不做静默降级', 'err', 5000); return; }
        if (!/\.csv$/i.test(file.name)) { toast('请选择 .csv 归属地库', 'err'); return; }
        if (file.size > 10 * 1024 * 1024) { toast('CSV 超过 10MB', 'err'); return; }
        toast('正在读取并校验归属地库…', 'info', 2000);
        try {
          const csv = await file.text();
          const r = await ctx.api('/api/map/geo/upload', { method: 'POST', body: JSON.stringify({ filename: file.name, csv }) });
          toast(`已导入 ${Number(r.data.rows).toLocaleString()} 个 IP 段`);
          await refresh();
        } catch (e) { toast(e.message, 'err', 5000); }
      }

      host.querySelectorAll('.js-mode').forEach((b) => b.addEventListener('click', () => {
        state.mode = b.dataset.mode;
        host.querySelectorAll('.js-mode').forEach((x) => x.classList.toggle('active', x === b));
        refresh();
      }));
      host.querySelectorAll('.js-range').forEach((b) => b.addEventListener('click', () => {
        state.range = b.dataset.range;
        host.querySelectorAll('.js-range').forEach((x) => x.classList.toggle('active', x === b));
        refresh();
      }));
      host.querySelectorAll('.js-scope').forEach((b) => b.addEventListener('click', async () => {
        state.scope = b.dataset.scope;
        host.querySelectorAll('.js-scope').forEach((x) => x.classList.toggle('active', x === b));
        try { await drawBase(); await refresh(); m2.clear(); state.seen.clear(); } catch (e) { toast(e.message, 'err'); }
      }));
      $('.js-refresh').addEventListener('click', refresh);
      $('.js-hub').addEventListener('click', openHub);
      $('.js-upload').addEventListener('click', pickFile);
      $('.js-file').addEventListener('change', (e) => uploadFile(e.target.files && e.target.files[0]));

      // SSE：独立订阅 map 域，失败自动重连由 EventSource 处理
      const es = new EventSource(FB.url('/api/events/stream?topics=map'));
      state.es = es;
      let fallback = null;
      es.addEventListener('open', () => { if (fallback) { clearInterval(fallback); fallback = null; } });
      es.addEventListener('error', () => {
        if (!fallback) fallback = setInterval(() => { loadSummary().catch(() => {}); }, 5000);
      });
      es.addEventListener('map.tick', (e) => {
        if (fallback) { clearInterval(fallback); fallback = null; }
        let d; try { d = JSON.parse(e.data); } catch { return; }
        if (state.range === '5m') {
          // 只更新最近窗口，避免历史视图被实时覆盖；服务端另给 summary 兜底
          const regions = (d.regions || []).map((r) => ({ ...r, pv: r.pv, blocked: r.blocked }));
          state.summary = { ...(state.summary || {}), range: '5m', regions, total: d.total || 0, blocked: d.blocked || 0, generatedAt: d.generatedAt || Date.now() };
          paintSummary();
        }
        for (const ev of d.events || []) {
          const key = `${ev.ts}|${ev.code}|${ev.lat}|${ev.lon}`;
          if (state.seen.has(key)) continue;
          state.seen.add(key);
          if (state.seen.size > 200) state.seen.delete(state.seen.values().next().value);
          const hub = state.meta ? state.meta.hub : null;
          if (!hub) continue;
          // 世界视图会从 HUB 飞向地区；中国视图同理，projectScreen 使用当前 viewBox
          m2.spawn(ev, hub, { delay: (state.seen.size % 6) * 350 + Math.random() * 60 - 30, color: ev.blocked ? '#ff6b7a' : '#5ba8ff' });
        }
      });

      try {
        await loadAsset('world'); await loadAsset('cn');
        await drawBase();
        await refresh();
      } catch (e) {
        host.querySelector('#map-sub').textContent = '加载失败：' + e.message;
        toast(e.message, 'err');
      }

      return () => {
        try { es.close(); } catch {}
        if (fallback) clearInterval(fallback);
        ro.disconnect(); m2.destroy();
      };
    },
  };
})();
