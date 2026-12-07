import * as proc from './proc.js';
import { bytes } from './util.js';
import { scheduleDiagnostics } from './alerts-diagnostics.js';

const LAST = new Map();

function pushEvent(ctx, key, level, message, extra = {}) {
  const alerts = ctx.store.get('alerts');
  const last = LAST.get(key) || 0;
  if (Date.now() - last < 10 * 60 * 1000) return;
  LAST.set(key, Date.now());
  const events = alerts.events || [];
  const ev = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    key,
    level,
    message,
    at: Date.now(),
    read: false,
    ...extra,
    diagnostics: 'pending',
  };
  events.unshift(ev);
  alerts.events = events.slice(0, 200);
  ctx.store.set('alerts', alerts);
  scheduleDiagnostics(ctx, ev.id, ev.diagCode || key);

  const settings = ctx.store.get('settings');
  const hook = settings.notify?.webhook;
  if (hook && /^https?:\/\//.test(hook)) {
    fetch(hook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'fnbox', key, level, message, at: Date.now() }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
}

export function evaluate(ctx) {
  const alerts = ctx.store.get('alerts');
  const rules = alerts.rules || {};
  const metrics = proc.sample();

  if (metrics.cpu.pct >= (rules.cpu ?? 90)) {
    pushEvent(ctx, 'cpu', 'warn', `CPU 使用率 ${metrics.cpu.pct}% 超过阈值 ${rules.cpu}%`, { value: metrics.cpu.pct });
  }
  if (metrics.mem.pct >= (rules.mem ?? 90)) {
    pushEvent(ctx, 'mem', 'warn', `内存使用率 ${metrics.mem.pct}%（已用 ${bytes(metrics.mem.used)}）超过阈值 ${rules.mem}%`, { value: metrics.mem.pct });
  }

  let worst = null;
  for (const m of proc.diskUsage()) {
    const st = proc.statfs(m.mount);
    if (!st || st.total < 1024 ** 3) continue;
    if (!worst || st.pct > worst.pct) worst = { ...st, mount: m.mount };
  }
  if (worst && worst.pct >= (rules.disk ?? 90)) {
    pushEvent(ctx, `disk:${worst.mount}`, 'bad', `存储 ${worst.mount} 使用率 ${worst.pct}% 超过阈值 ${rules.disk}%`, { value: worst.pct });
  }

  const t = proc.temps()[0];
  if (t && t.celsius >= (rules.temp ?? 75)) {
    pushEvent(ctx, 'temp', 'warn', `温度 ${t.celsius}°C（${t.name}）超过阈值 ${rules.temp}°C`, { value: t.celsius });
  }

  if (metrics.load.one > (rules.load ?? 0) && rules.load) {
    pushEvent(ctx, 'load', 'warn', `1 分钟负载 ${metrics.load.one} 超过阈值 ${rules.load}`, { value: metrics.load.one });
  }
}
