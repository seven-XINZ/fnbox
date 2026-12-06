import os from 'node:os';
import * as proc from '../lib/proc.js';
import * as dockercli from '../lib/dockercli.js';
import * as capsLib from '../lib/caps.js';

/** 单一仪表盘数据源：HTTP 与 SSE 共用，避免两套口径。 */
export async function buildDashboard(ctx, session = null) {
  const metrics = proc.sample();
  const volumes = [];
  for (const m of proc.diskUsage()) {
    const st = proc.statfs(m.mount);
    if (!st) continue;
    volumes.push({ ...m, ...st });
  }
  let docker = { available: false };
  try { docker = await dockercli.summary(); } catch {}
  const alerts = ctx.store.get('alerts') || { events: [] };
  const tasks = ctx.store.get('tasks') || [];
  const next = tasks.filter((t) => t.enabled && t.nextAt).sort((a, b) => a.nextAt - b.nextAt)[0] || null;
  const caps = await ctx.caps();
  return {
    ok: true,
    metrics,
    volumes,
    docker,
    alerts: {
      unread: (alerts.events || []).filter((e) => !e.read).length,
      total: (alerts.events || []).length,
      last: (alerts.events || [])[0] || null,
    },
    tasks: { count: tasks.length, enabled: tasks.filter((t) => t.enabled).length, next },
    fnos: { ...ctx.fnos.status(), currentUser: (session && session.user) || '' },
    capsSummary: capsLib.summary(caps),
    system: {
      hostname: os.hostname(),
      cpuModel: proc.cpuModel(),
      cores: os.cpus().length,
      uptime: proc.uptimeSec(),
    },
  };
}
