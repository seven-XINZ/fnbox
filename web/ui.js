/* fnbox UI 基础库 —— 无第三方依赖 */
(function () {
  const ICONS = {
    dashboard: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    monitor: 'M3 12h4l2-7 4 14 2-7h4',
    storage: 'M4 5c0-1 3.6-2 8-2s8 1 8 2-8 2-8 2zm0 0v14c0 1 3.6 2 8 2s8-1 8-2V5M4 12c0 1 3.6 2 8 2s8-1 8-2',
    docker: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
    apps: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
    folder: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
    users: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 3a4 4 0 100 8 4 4 0 000-8zM22 21v-2a4 4 0 00-3-3.9',
    network: 'M12 2a10 10 0 100 20 10 10 0 000-20zM2 12h20M12 2a15 15 0 010 20 15 15 0 010-20z',
    logs: 'M6 3h9l5 5v14a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1zM14 3v5h5M8 13h8M8 17h5',
    tasks: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
    backup: 'M21 12a9 9 0 11-3-7M21 3v6h-6M3 12h18M7 12v6a2 2 0 002 2h6a2 2 0 002-2v-6',
    alerts: 'M18 9a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
    settings: 'M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4M14 4v4M8 10v4M12 16v4',
    search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.3-4.3',
    pin: 'M12 21s7-5.2 7-11a7 7 0 10-14 0c0 5.8 7 11 7 11zM12 10a2 2 0 100-4 2 2 0 000 4z',
    bell: 'M18 9a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
    upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
    download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
    refresh: 'M21 12a9 9 0 11-2.6-6.4M21 3v6h-6',
    plus: 'M12 5v14M5 12h14',
    close: 'M6 6l12 12M18 6L6 18',
    trash: 'M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v5M14 11v5',
    play: 'M7 5l12 7-12 7z',
    pause: 'M8 5v14M16 5v14',
    stop: 'M6 6h12v12H6z',
    external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V4h6',
    chevron: 'M9 6l6 6-6 6',
    terminal: 'M4 5h16v14H4zM7 10l3 2-3 2M12 14h5',
    shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
    access: 'M15 7a4 4 0 10-4 4h2v3h3v3h2v-6h2a4 4 0 00-5-4zM5 19a2 2 0 100-4 2 2 0 000 4z',
    check: 'M4 12l5 5L20 6',
    warning: 'M12 3l9 16H3zM12 9v5M12 17h.01',
    info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8h.01M11 12h1v5h1',
    power: 'M12 3v9M6.4 6.4a9 9 0 1011.2 0',
    menu: 'M4 6h16M4 12h16M4 18h16',
    cpu: 'M6 6h12v12H6zM9 9h6v6H9zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4',
    file: 'M6 3h9l5 5v13H6zM14 3v5h5',
    lock: 'M6 11h12v9H6zM9 11V8a3 3 0 016 0v3',
    user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21v-1a6 6 0 016-6h4a6 6 0 016 6v1',
    wifi: 'M2 8a15 15 0 0120 0M5 12a10 10 0 0114 0M8.5 15.5a5 5 0 017 0M12 19h.01',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    clock: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    logout: 'M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3',
    media: 'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M16 9h4M4 15h4M16 15h4',
    link: 'M10 13a5 5 0 007 0l2-2a5 5 0 00-7-7l-1 1M14 11a5 5 0 00-7 0l-2 2a5 5 0 007 7l1-1',
    globe: 'M12 2a10 10 0 100 20 10 10 0 000-20M2 12h20M12 2a15 15 0 010 20 15 15 0 010-20',
    map: 'M12 21s7-5.2 7-11a7 7 0 10-14 0c0 5.8 7 11 7 11zM12 10a2 2 0 100-4 2 2 0 000 4',
    cert: 'M6 3h12v18l-6-4-6 4zM9 8h6M9 12h4',
    database: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
    code: 'M8 6l-5 6 5 6M16 6l5 6-5 6M13 4l-2 16',
    template: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    firewall: 'M4 4h16v16H4zM4 9h16M9 4v16M14 9v11M9 14h11',
    edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z',
    copy: 'M9 9h11v11H9zM5 15V4h11',
    drag: 'M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01',
  };

  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function icon(name, size = 16) {
    const d = ICONS[name] || ICONS.info;
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  }

  function bytes(n) {
    if (n === undefined || n === null || !Number.isFinite(Number(n)) || Number(n) < 0) return '-';
    n = Number(n);
    const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)} ${u[i]}`;
  }

  function rate(n) { return bytes(n) + '/s'; }

  function dur(sec) {
    sec = Math.floor(Number(sec) || 0);
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d) return `${d}天 ${h}小时`;
    if (h) return `${h}小时 ${m}分`;
    return `${m}分`;
  }

  function ago(ts) {
    if (!ts) return '-';
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return `${Math.max(0, s)} 秒前`;
    if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
    if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
    return `${Math.floor(s / 86400)} 天前`;
  }

  function dateTime(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function pct(v) {
    const n = Number(v) || 0;
    return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
  }

  function meterClass(p) {
    return p >= 90 ? 'bad' : p >= 75 ? 'warn' : 'good';
  }

  function levelClass(level) {
    return { ok: 'ok', good: 'ok', warn: 'warn', warning: 'warn', bad: 'bad', error: 'bad', info: 'info' }[level] || 'mute';
  }

  function badge(text, kind) {
    return `<span class="badge ${kind || ''}">${esc(text)}</span>`;
  }

  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }

  function errorText(e, fallback = '操作失败') {
    const code = String((e && e.code) || '');
    if (code === 'EDISK_OFFLINE') return '磁盘离线或挂载点不可达，请检查硬盘连接与存储挂载后重试';
    if (code === 'EDISK_READONLY') return '磁盘处于只读状态，请检查文件系统只读标记或存储空间写保护';
    return (e && (e.fixHint || e.message)) || fallback;
  }

  function toast(msg, kind = 'ok', ms = 3200) {
    const box = document.getElementById('toasts');
    if (!box) return;
    const iconName = kind === 'err' ? 'warning' : kind === 'info' ? 'info' : 'check';
    const node = el(`<div class="toast ${kind}"><span class="ico">${icon(iconName, 15)}</span><span>${esc(msg)}</span></div>`);
    box.appendChild(node);
    setTimeout(() => { node.style.opacity = '0'; node.style.transition = '.2s'; setTimeout(() => node.remove(), 220); }, ms);
  }

  function overlay(inner, opts = {}) {
    const host = document.getElementById('overlay-host');
    const mask = el('<div class="mask show"></div>');
    const wrap = el(`<div>${inner}</div>`);
    host.appendChild(mask);
    host.appendChild(wrap);
    const close = () => {
      mask.classList.remove('show');
      const box = wrap.firstElementChild;
      if (box) box.classList.remove('show');
      setTimeout(() => { mask.remove(); wrap.remove(); }, 240);
    };
    mask.addEventListener('click', () => { if (opts.maskClose !== false) close(); });
    return { close, node: wrap.firstElementChild };
  }

  function drawer(title, bodyHtml, opts = {}) {
    const box = el(`<div class="drawer ${opts.wide ? 'wide' : ''}">
      <div class="drawer-head">
        <div style="flex:1"><div class="b">${esc(title)}</div>${opts.sub ? `<div class="dim tiny">${esc(opts.sub)}</div>` : ''}</div>
        <button class="btn ico ghost js-close">${icon('close', 16)}</button>
      </div>
      <div class="drawer-body">${bodyHtml}</div>
    </div>`);
    const host = document.getElementById('overlay-host');
    const mask = el('<div class="mask show"></div>');
    host.appendChild(mask);
    host.appendChild(box);
    requestAnimationFrame(() => box.classList.add('show'));
    const close = () => {
      box.classList.remove('show');
      mask.classList.remove('show');
      setTimeout(() => { box.remove(); mask.remove(); }, 260);
    };
    mask.addEventListener('click', close);
    box.querySelector('.js-close').addEventListener('click', close);
    return { close, box, body: box.querySelector('.drawer-body') };
  }

  function modal(opts) {
    const box = el(`<div class="modal ${opts.wide ? 'modal-wide' : ''}">
      <div class="modal-head">${esc(opts.title || '确认')}</div>
      <div class="modal-body">${opts.body || ''}</div>
      <div class="modal-foot">
        ${opts.cancelText === null ? '' : `<button class="btn js-cancel">${esc(opts.cancelText || '取消')}</button>`}
        <button class="btn ${opts.danger ? 'danger' : 'primary'} js-ok">${esc(opts.okText || '确定')}</button>
      </div>
    </div>`);
    const host = document.getElementById('overlay-host');
    const mask = el('<div class="mask show"></div>');
    host.appendChild(mask);
    host.appendChild(box);
    requestAnimationFrame(() => box.classList.add('show'));
    const close = () => {
      box.classList.remove('show');
      mask.classList.remove('show');
      setTimeout(() => { box.remove(); mask.remove(); }, 220);
    };
    const cancel = () => {
      try { if (opts.onCancel) opts.onCancel(); } catch {}
      close();
    };
    mask.addEventListener('click', cancel);
    box.querySelector('.js-cancel')?.addEventListener('click', cancel);
    box.querySelector('.js-ok').addEventListener('click', async () => {
      const btn = box.querySelector('.js-ok');
      if (opts.onOk) {
        btn.disabled = true;
        try {
          const r = await opts.onOk(box);
          if (r !== false) close();
        } catch (e) {
          toast(errorText(e), 'err');
        } finally { btn.disabled = false; }
      } else close();
    });
    return { close, box };
  }

  function confirm(opts) {
    return new Promise((resolve) => {
      modal({
        title: opts.title || '请确认',
        body: `<div class="small" style="line-height:1.7">${opts.text || ''}</div>`,
        okText: opts.okText || '确认',
        danger: opts.danger !== false,
        onOk: () => { resolve(true); },
        onCancel: () => { resolve(false); },
      });
    });
  }

  function sparkline(values, o = {}) {
    const w = o.width || 120, h = o.height || 34, pad = 2;
    const vals = (values || []).filter((v) => Number.isFinite(Number(v))).map(Number);
    if (vals.length < 2) return `<svg width="${w}" height="${h}"></svg>`;
    const max = Math.max(...vals, 1e-6);
    const min = Math.min(...vals, 0);
    const range = max - min || 1;
    const pts = vals.map((v, i) => [pad + (i * (w - pad * 2)) / (vals.length - 1), h - pad - ((v - min) / range) * (h - pad * 2)]);
    const line = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none">
      <polygon points="${pad},${h - pad} ${line} ${w - pad},${h - pad}" fill="${o.fill || 'rgba(79,140,255,.14)'}"/>
      <polyline points="${line}" fill="none" stroke="${o.color || '#4f8cff'}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
    </svg>`;
  }

  function donut(p, color, label, size = 84) {
    const v = pct(p);
    return `<div style="display:flex;flex-direction:column;align-items:center">
      <div class="ring" style="--p:${v};--c:${color};width:${size}px;height:${size}px">
        <span>${v}<span style="font-size:11px;font-weight:600;color:var(--muted)">%</span></span>
      </div>
      ${label ? `<div class="ring-label">${esc(label)}</div>` : ''}
    </div>`;
  }

  function empty(iconName, title, desc) {
    return `<div class="empty"><div class="icon">${icon(iconName, 30)}</div><h4>${esc(title)}</h4><p>${desc || ''}</p></div>`;
  }

  function bar(name, value, max, text) {
    const p = max ? Math.min(100, (value / max) * 100) : 0;
    return `<div class="bar-row"><div class="name" title="${esc(name)}">${esc(name)}</div>
      <div class="track"><i style="width:${p.toFixed(1)}%"></i></div>
      <div class="val">${esc(text)}</div></div>`;
  }

  // 桌面网关基址（后端注入 meta app-base）
  const APP_BASE = (() => {
    try {
      const m = document.head && document.head.querySelector('meta[name="app-base"]');
      const v = m && m.getAttribute('content');
      return v ? v.replace(/\/+$/, '') : '';
    } catch (e) { return ''; }
  })();
  function url(path) { return APP_BASE + (String(path).startsWith('/') ? path : '/' + path); }


  /**
   * 媒体播放器：默认右下角小窗，点击视频或「全屏」按钮切换为覆盖全屏。
   * 用于文件预览和本地媒体；不会自动播放外站内容。
   */
  function player(src, title, opts = {}) {
    const old = document.getElementById('fb-player');
    if (old) old.remove();
    const embed = !!opts.embed;
    const box = el(`<div id="fb-player" class="fb-player">
      <div class="fb-player-head"><span class="fb-player-title">${esc(title || '媒体播放')}</span><span class="spacer" style="flex:1"></span>
        <button class="btn ico fb-player-pip" title="画中画">PiP</button>
        <button class="btn ico fb-player-full" title="全屏">全屏</button>
        <button class="btn ico fb-player-close" title="关闭">${icon('close', 13)}</button></div>
      <div class="fb-player-body">${embed
        ? `<iframe src="${esc(src)}" title="${esc(title || '媒体播放')}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>`
        : `<video src="${esc(src)}" controls playsinline preload="metadata" ${opts.audio ? 'audio' : ''}></video>`}</div>
      <div class="fb-player-tip dim tiny">320×180 小窗 · 单击画面进入全屏（覆盖全部 UI）；浏览器不支持时自动画中画</div>
    </div>`);
    document.body.appendChild(box);
    const media = box.querySelector('video');
    const full = () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen();
        else box.requestFullscreen();
      } catch {
        try { media && media.requestPictureInPicture(); } catch {}
      }
    };
    box.querySelector('.fb-player-full').addEventListener('click', full);
    box.querySelector('.fb-player-pip').addEventListener('click', async () => {
      try { if (media && document.pictureInPictureElement) await document.exitPictureInPicture(); else if (media) await media.requestPictureInPicture(); }
      catch { FB.toast('当前浏览器不支持画中画', 'info'); }
    });
    box.querySelector('.fb-player-body').addEventListener('click', (e) => { if (e.target === e.currentTarget && embed) full(); });
    if (media) media.addEventListener('click', (e) => { if (e.target === media) full(); });
    box.querySelector('.fb-player-close').addEventListener('click', () => { try { media && media.pause(); } catch {} box.remove(); });
    document.addEventListener('fullscreenchange', () => {
      const b = box.querySelector('.fb-player-full');
      if (b) b.textContent = document.fullscreenElement === box ? '退出全屏' : '全屏';
    });
    document.addEventListener('keydown', function escKey(e) {
      if (e.key === 'Escape' && document.getElementById('fb-player') && !document.fullscreenElement) {
        try { media && media.pause(); } catch {}
        box.remove();
        document.removeEventListener('keydown', escKey);
      }
    });
    return box;
  }

  window.FB = { url, base: () => APP_BASE, icon, esc, bytes, rate, dur, ago, dateTime, pct, meterClass, levelClass, badge, el, toast, errorText, drawer, modal, confirm, sparkline, donut, empty, bar, overlay, player, embedPlayer: (src, title) => player(src, title, { embed: true }) };
})();
