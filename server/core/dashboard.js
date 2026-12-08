import os from 'node:os';
import * as proc from '../lib/proc.js';
import * as dockercli from '../lib/dockercli.js';
import * as capsLib from '../lib/caps.js';
import * as netview from '../lib/netview.js';

/** 单一仪表盘数据源：HTTP 与 SSE 共用，避免两套口径。 */
export async function buildDashboard(ctx, session = null, opts = {}) {
  const metrics = proc.sample();
  const volumes = [];
  for (const m of proc.diskUsage()) {
    const st = proc.statfs(m.mount);
    if (!st) continue;
    volumes.push({ ...m, ...st });
  }
  let docker = { available: false };
  try { docker = await dockercli.summary(); } catch {}
  const netAll = metrics.net || [];
  const netVisible = netview.visible(netAll);
  const netShown = opts.fullNetwork ? netview.annotate(netAll) : netVisible;
  const alerts = ctx.store.get('alerts') || { events: [] };
  const tasks = ctx.store.get('tasks') || [];
  const next = tasks.filter((t) => t.enabled && t.nextAt).sort((a, b) => a.nextAt - b.nextAt)[0] || null;
  const caps = await ctx.caps();
  return {
    ok: true,
    metrics,
    network: {
      ...netview.summarize(netAll, netShown),
      full: !!opts.fullNetwork,
      ifaces: netShown.map((i) => ({ name: i.name, kind: i.kind, rxRate: i.rxRate, txRate: i.txRate, drops: i.drops, children: i.children })),
    },
    volumes,
    docker,
    alerts: {
      unread: (alerts.events || []).filter((e) => !e.read && e.state !== 'resolved').length,
      unreadAll: (alerts.events || []).filter((e) => !e.read).length,
      open: (alerts.events || []).filter((e) => e.state !== 'resolved').length,
      resolved: (alerts.events || []).filter((e) => e.state === 'resolved').length,
      total: (alerts.events || []).length,
      last: (alerts.events || [])[0] || null,
    },
    tasks: { count: tasks.length, enabled: tasks.filter((t) => t.enabled).length, failed: tasks.filter((t) => t.lastStatus === 'failed').length, next },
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

/** 移动端轻量仪表盘：不返回网卡明细与卷设备树，只保留首屏指标。 */
export async function buildMobileDashboard(ctx, session = null) {
  const full = await buildDashboard(ctx, session);
  const m = full.metrics || {};
  const net = full.network || {};
  const mem = m.mem || {};
  const docker = full.docker || { available: false };
  return {
    ok: true,
    at: Date.now(),
    version: ctx.version || '',
    metrics: {
      cpuPct: Number(m.cpu?.pct || 0),
      iowaitPct: Number(m.cpu?.iowaitPct || 0),
      memPct: Number(mem.pct || 0),
      memUsed: Number(mem.used || 0),
      memTotal: Number(mem.total || 0),
      swapPct: Number(mem.swapPct || 0),
      load1: Number(m.load?.one || 0),
      uptime: Number(full.system?.uptime || 0),
    },
    volumes: (full.volumes || []).map((v) => ({ mount: v.mount, total: v.total, used: v.used, pct: v.pct })).slice(0, 6),
    docker: { available: !!docker.available, containers: docker.containers || 0, running: docker.running || 0, stopped: docker.stopped || 0 },
    alerts: { open: full.alerts?.open || 0, unread: full.alerts?.unread || 0, last: full.alerts?.last ? { level: full.alerts.last.level, title: full.alerts.last.title, at: full.alerts.last.at } : null },
    tasks: { count: full.tasks?.count || 0, enabled: full.tasks?.enabled || 0, failed: full.tasks?.failed || 0 },
    network: {
      total: Number(net.total || 0), visible: Number(net.visible || 0), hidden: Number(net.hidden || 0),
      rxRate: Number(net.rxRate || 0), txRate: Number(net.txRate || 0), drops: Number(net.drops || 0),
      anomalies: Number(net.anomalies || 0),
    },
    fnos: { authAvailable: !!full.fnos?.authAvailable, version: full.fnos?.version || '', currentUser: full.fnos?.currentUser || '' },
    caps: full.capsSummary || {},
  };
}
