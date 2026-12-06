/* M9 流星：Canvas 2D，无图表库。断点渲染，帧耗时连续两次 >8ms 时 16→6→4 段。 */
(function () {
  const TAU = Math.PI * 2;
  function bezier(p0, p1, p2, t) {
    const u = 1 - t;
    return { x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y };
  }

  window.FnMapMeteor = function (canvas, project) {
    const ctx = canvas.getContext('2d');
    let dpr = 1, w = 0, h = 0, raf = null, running = false;
    let segments = 16, slow = 0, level = 8;
    const list = [];
    const puffs = [];
    let phase = 0;
    let hidden = false;
    let frames = 0;
    const glow = new Map();

    const rgba = (hex, a) => {
      const n = parseInt(String(hex).replace('#', ''), 16);
      return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
    };
    const sprite = (color) => {
      if (glow.has(color)) return glow.get(color);
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d');
      const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      rg.addColorStop(0, rgba(color, 1)); rg.addColorStop(.35, rgba(color, .55)); rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.beginPath(); g.arc(32, 32, 32, 0, TAU); g.fill();
      glow.set(color, c); return c;
    };

    function resize() {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, r.width); h = Math.max(1, r.height);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function spawn(from, to, opts = {}) {
      const a = project(from), b = project(to);
      if (!a || !b) return false;
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      if (dist < 40) return false;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const nx = -(b.y - a.y) / (dist || 1), ny = (b.x - a.x) / (dist || 1);
      const bend = Math.min(46, dist * 0.22) * (phase % 2 ? 1 : -1);
      phase++;
      list.push({
        a, b, c: { x: mx + nx * bend, y: my + ny * bend },
        start: performance.now() + (opts.delay || 0),
        dur: 1200,
        color: opts.color || '#5ba8ff',
        speed: 1 + (Math.random() * 0.16 - 0.08),
      });
      if (list.length > 40) list.splice(0, list.length - 40);
      if (!running) loop();
      return true;
    }

    function draw(m, now) {
      const t = Math.max(0, Math.min(1, (now - m.start) / m.dur));
      if (t >= 1) return false;
      const head = bezier(m.a, m.c, m.b, t);
      for (let i = 0; i < segments; i++) {
        if (i % 2 === 1) continue;
        const x0 = Math.max(0, t - 0.22 * (i / segments));
        const x1 = Math.max(0, t - 0.22 * ((i + 1) / segments));
        const p0 = bezier(m.a, m.c, m.b, x0);
        const p1 = bezier(m.a, m.c, m.b, x1);
        const k = 1 - i / segments;
        ctx.globalAlpha = 0.9 * k * k;
        ctx.lineWidth = 0.6 + 2.0 * k;
        ctx.strokeStyle = m.color;
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(sprite(m.color), head.x - 8, head.y - 8, 16, 16);
      return true;
    }

    function drawPuffs(now) {
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        if (now - p.t0 >= 240) { puffs.splice(i, 1); continue; }
        const k = (now - p.t0) / 240;
        ctx.globalAlpha = .8 * (1 - k);
        ctx.strokeStyle = p.color; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(p.x, p.y, 4 + 14 * k, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    function loop() {
      if (hidden || document.hidden) return;
      running = true;
      let last = performance.now();
      const frame = (now) => {
        if (document.hidden) { running = false; raf = null; last = now; return; }
        raf = requestAnimationFrame(frame);
        frames++;
        const dt = Math.min(32, now - (last || now)); last = now;
        const t0 = performance.now();
        ctx.clearRect(0, 0, w, h);
        const active = list.slice(0, level);
        for (const m of active) {
          if (now < m.start) continue;
          if (now - m.start > 1500) continue;
          if (now - m.start <= m.dur) draw(m, now);
          else if (!m.puffed) { m.puffed = true; if (puffs.length < 4) puffs.push({ x: m.b.x, y: m.b.y, t0: now, color: m.color }); }
        }
        drawPuffs(now);
        for (let i = list.length - 1; i >= 0; i--) if (now - list[i].start > 1500) list.splice(i, 1);
        const cost = performance.now() - t0;
        if (cost > 8) {
          if (++slow >= 2) { level = level > 6 ? 6 : 4; segments = level === 4 ? 4 : 6; slow = 0; }
        } else slow = 0;
        if (!list.length && !puffs.length) { running = false; raf = null; }
      };
      raf = requestAnimationFrame(frame);
    }

    document.addEventListener('visibilitychange', () => {
      hidden = document.hidden;
      if (!hidden && list.length) loop();
    });

    function clear() { list.length = 0; puffs.length = 0; ctx.clearRect(0, 0, w, h); }
    function destroy() { clear(); if (raf) cancelAnimationFrame(raf); running = false; raf = null; }

    return { spawn, clear, resize, destroy, debug: () => ({ level, segments, frames, running, active: list.length, puffs: puffs.length }) };
  };
})();
