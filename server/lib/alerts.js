import * as proc from './proc.js';
import * as dockercli from './dockercli.js';
import { fileProbe } from './guard.js';
import { bytes } from './util.js';
import { scheduleDiagnostics } from './alerts-diagnostics.js';

const LAST = new Map();
const WINDOW_MS = 10 * 60 * 1000;

export const DEFAULT_RULES = Object.freeze({
  cpu: 90,
  mem: 90,
  disk: 90,
  temp: 75,
  load: 0,
  swapPct: 80,
  dropsDelta: 500,
  guardDelta: 50,
  images: 200,
  taskStaleHours: 168,
});

export const RULE_KEYS = Object.keys(DEFAULT_RULES);

function pushEvent(ctx, key, level, message, extra = {}, { force = false, dryRun = false } = {}) {
  const at = Date.now();
  const last = LAST.get(key) || 0;
  if (!force && at - last < WINDOW_MS) return null;
  if (dryRun) return { id: '', key, level, message, at, ...extra, dryRun: true };
  LAST.set(key, at);
  const alerts = ctx.store.get('alerts');
  const events = alerts.events || [];
  const resourceKey = extra.resourceKey || key;
  const ev = {
    id: at.toString(36) + Math.random().toString(36).slice(2, 5),
    key,
    level,
    message,
    at,
    read: false,
    ...extra,
    resourceKey,
    diagnostics: 'pending',
  };
  events.unshift(ev);
  alerts.events = events.slice(0, 200);
  ctx.store.set('alerts', alerts);
  const job = scheduleDiagnostics(ctx, ev.id, ev.diagCode || key);
  if (job && job.id) {
    ev.diagJobId = job.id;
    const again = ctx.store.get('alerts');
    const target = (again.events || []).find((x) => x.id === ev.id);
    if (target) { target.diagJobId = job.id; ctx.store.set('alerts', again); }
  }
  ctx.audit('告警触发', `${level} · ${message}`, {
    actor: 'alert-engine', target: resourceKey, danger: level === 'bad',
    after: { key, level, value: extra.value, resourceKey, diagCode: ev.diagCode || key, jobId: job?.id || '' },
  });

  const settings = ctx.store.get('settings');
  const hook = settings.notify?.webhook;
  if (hook && /^https?:\/\//.test(hook)) {
    fetch(hook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'fnbox', key, level, message, at: Date.now(), resourceKey }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
  return ev;
}

export function rulesOf(ctx) {
  const alerts = ctx.store.get('alerts');
  return { ...DEFAULT_RULES, ...(alerts.rules || {}) };
}

export function configuredOf(ctx) {
  const alerts = ctx.store.get('alerts');
  return !!alerts.configured;
}

/**
 * 最小告警规则集。opts.sample 可注入样例，用于 dry-run 与验收；
 * opts.dryRun 只返回命中项，不落事件、不改去重窗口。
 */
export async function evaluate(ctx, opts = {}) {
  const alerts = ctx.store.get('alerts');
  const rules = { ...DEFAULT_RULES, ...(alerts.rules || {}) };
  const dryRun = !!opts.dryRun;
  const force = !!opts.force && !dryRun;
  const sample = opts.sample || {};
  const metrics = sample.metrics || proc.sample();
  const state = opts.sample ? {} : (alerts.state || {});
  const hits = [];
  const add = (key, level, message, extra, diagCode) => {
    hits.push({ key, level, message, resourceKey: extra.resourceKey || key, value: extra.value, diagCode });
  };

  if (metrics.cpu.pct >= rules.cpu) {
    add('cpu', 'warn', `CPU 使用率 ${metrics.cpu.pct}% 超过阈值 ${rules.cpu}%`, { value: metrics.cpu.pct }, 'cpu');
  }
  if (metrics.mem.pct >= rules.mem) {
    add('mem', 'warn', `内存使用率 ${metrics.mem.pct}%（已用 ${bytes(metrics.mem.used)}）超过阈值 ${rules.mem}%`, { value: metrics.mem.pct }, 'mem');
  }
  if (metrics.mem.swapPct >= rules.swapPct) {
    add('swap', 'warn', `Swap 使用率 ${metrics.mem.swapPct}%（已用 ${bytes(metrics.mem.swapUsed)}）超过阈值 ${rules.swapPct}%`, { value: metrics.mem.swapPct, resourceKey: 'mem:swap' }, 'swap');
  }

  let worst = null;
  for (const m of proc.diskUsage()) {
    const st = proc.statfs(m.mount);
    if (!st || st.total < 1024 ** 3) continue;
    if (!worst || st.pct > worst.pct) worst = { ...st, mount: m.mount };
  }
  if (worst && worst.pct >= rules.disk) {
    add(`disk:${worst.mount}`, 'bad', `存储 ${worst.mount} 使用率 ${worst.pct}% 超过阈值 ${rules.disk}%`, { value: worst.pct, mount: worst.mount, resourceKey: `disk:${worst.mount}` }, 'disk');
  }

  const t = proc.temps()[0];
  if (t && t.celsius >= rules.temp) {
    add('temp', 'warn', `温度 ${t.celsius}°C（${t.name}）超过阈值 ${rules.temp}°C`, { value: t.celsius }, 'temp');
  }
  if (rules.load > 0 && metrics.load.one > rules.load) {
    add('load', 'warn', `1 分钟负载 ${metrics.load.one} 超过阈值 ${rules.load}`, { value: metrics.load.one }, 'load');
  }

  // 网卡 drops 增速：按两次巡检差值，避免把历史累计值当成当前异常。
  const drops = sample.netDrops || {};
  const prevDrops = state.drops || {};
  for (const n of metrics.net || []) {
    if (!n || n.drops === undefined) continue;
    const dropsNow = drops[n.name] !== undefined ? Number(drops[n.name]) : Number(n.drops);
    const before = prevDrops[n.name];
    const delta = before === undefined ? (sample.netDrops ? dropsNow : 0) : Math.max(0, dropsNow - Number(before));
    if (!sample.netDrops) statePrev(state, 'drops', n.name, dropsNow);
    if (delta >= rules.dropsDelta) {
      add(`net:${n.name}:drops`, 'warn', `网卡 ${n.name} 丢包增加 ${delta}（阈值 ${rules.dropsDelta}）`, { value: delta, total: dropsNow, iface: n.name, resourceKey: `net:${n.name}:drops` }, 'net');
    }
  }

  const guardFile = fileProbe();
  let guardDeny = guardFile.deny;
  if (sample.guardDeny !== undefined) guardDeny = Number(sample.guardDeny);
  const guardPrev = state.guardDeny;
  const guardDelta = guardPrev === undefined ? (sample.guardDeny !== undefined ? guardDeny : 0) : Math.max(0, Number(guardDeny) - Number(guardPrev));
  if (!sample.guardDeny && guardDeny !== null) state.guardDeny = guardDeny;
  if (guardDelta >= rules.guardDelta) {
    add('guard:deny', 'warn', `IP 防护封禁数增加 ${guardDelta}（当前 ${guardDeny}，阈值 ${rules.guardDelta}）`, { value: guardDelta, total: guardDeny, resourceKey: 'guard:deny' }, 'guard');
  }

  let imageCount = sample.images;
  if (imageCount === undefined) {
    try { imageCount = (await dockercli.info()).images; } catch { imageCount = null; }
  }
  if (Number.isFinite(imageCount) && imageCount >= rules.images) {
    add('docker:images', 'warn', `Docker 镜像数 ${imageCount} 超过阈值 ${rules.images}`, { value: imageCount, resourceKey: 'docker:images' }, 'docker');
  }

  const tasks = Array.isArray(sample.tasks) ? sample.tasks : (ctx.store.get('tasks') || []);
  const now = opts.now || Date.now();
  for (const task of tasks) {
    if (!task || !task.enabled || task.lastStatus === 'running') continue;
    const last = Number(task.lastRun || task.createdAt || 0);
    const ageH = last ? (now - last) / 3600000 : Infinity;
    if (ageH >= rules.taskStaleHours) {
      add(`task:${task.id}`, 'warn', `计划任务「${task.name || task.id}」已 ${Number.isFinite(ageH) ? Math.round(ageH) : '∞'} 小时未成功执行（阈值 ${rules.taskStaleHours}h）`, { value: Number.isFinite(ageH) ? Math.round(ageH) : null, taskId: task.id, resourceKey: `task:${task.id}` }, 'task');
    }
  }

  for (const h of hits) {
    pushEvent(ctx, h.key, h.level, h.message, { value: h.value, resourceKey: h.resourceKey, diagCode: h.diagCode }, { force, dryRun });
  }
  if (!dryRun) {
    alerts.state = state;
    alerts.lastEvaluatedAt = now;
    alerts.lastHits = hits.length;
    ctx.store.set('alerts', alerts);
  }
  return { at: now, rules, hits, dryRun };
}

function statePrev(state, bucket, key, value) {
  if (!state[bucket]) state[bucket] = {};
  state[bucket][key] = value;
}
