import * as proc from '../lib/proc.js';
import { buildDashboard } from './dashboard.js';

/** 服务端采样并推送到 SSE；客户端只接收 patch，不再定时请求。 */
export function startTelemetry(ctx) {
  let busy = false;
  const metricsTimer = setInterval(() => {
    try { ctx.events.publish('metrics', { ok: true, metrics: proc.sample(), at: Date.now() }); } catch {}
  }, 2000);
  metricsTimer.unref?.();
  const dashTimer = setInterval(async () => {
    if (busy || !ctx.events.count()) return;
    busy = true;
    try { ctx.events.publish('dashboard', await buildDashboard(ctx, null)); } catch {}
    finally { busy = false; }
  }, 5000);
  dashTimer.unref?.();
  return () => { clearInterval(metricsTimer); clearInterval(dashTimer); };
}
