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
  iowaitPct: 30,
  dropsDelta: 500,
  guardDelta: 50,
  images: 200,
  taskStaleHours: 168,
});

export const RULE_KEYS = Object.keys(DEFAULT_RULES);
export const NOTIFY_LEVELS = Object.freeze(['bad', 'warn']);
export const NOTIFY_SOURCES = Object.freeze(['cpu', 'mem', 'disk', 'temp', 'load', 'net', 'guard', 'docker', 'task']);
const WINDOW_SEC = 600;
function familyOf(key) {
  const k = String(key || '');
  if (k === 'swap') return 'mem';
  return k.split(':')[0];
}

export const ALERTS_KEEP_MAX = 200;

export function notifyMatch(notify, key, level) {
  const levels = Array.isArray(notify?.levels) && notify.levels.length ? notify.levels : ['bad', 'warn'];
  const sources = Array.isArray(notify?.sources) ? notify.sources : [];
  const family = familyOf(key);
  const levelHit = levels.includes(level);
  const sourceHit = !sources.length || sources.includes(family) || sources.some((s) => key.startsWith(s + ':'));
  return levelHit && sourceHit;
}

function pushEvent(ctx, key, level, message, extra = {}, { force = false, dryRun = false } = {}) {
  const at = Date.now();
  const last = LAST.get(key) || 0;
  if (!force && at - last < WINDOW_MS) return null;
  if (dryRun) return { id: '', key, level, message, at, ...extra, dryRun: true };
  LAST.set(key, at);
  const alerts = ctx.store.get('alerts');
  const events = alerts.events || [];
  const resourceKey = extra.resourceKey || key;
  const existing = events.find((e) => e.resourceKey === resourceKey && e.key === key && e.state !== 'resolved');
  if (existing) {
    existing.lastValue = extra.value;
    existing.peak = Math.max(Number(existing.peak ?? existing.value ?? 0), Number(extra.value ?? 0));
    existing.lastAt = at;
    existing.message = message;
    existing.threshold = extra.threshold;
    existing.unit = extra.unit;
    ctx.store.set('alerts', alerts);
    return existing;
  }
  const ev = {
    id: at.toString(36) + Math.random().toString(36).slice(2, 5),
    key,
    family: familyOf(key),
    level,
    message,
    at,
    read: false,
    state: 'open',
    openedAt: at,
    windowSec: WINDOW_SEC,
    peak: extra.value,
    lastValue: extra.value,
    ...extra,
    resourceKey,
    diagnostics: 'pending',
  };
  events.unshift(ev);
  alerts.events = events.slice(0, ALERTS_KEEP_MAX);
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
  const notify = settings.notify || {};
  const hook = notify.webhook;
  const now = new Date();
  const cur = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const quiet = notify.quietFrom && notify.quietTo && (notify.quietFrom <= notify.quietTo ? cur >= notify.quietFrom && cur <= notify.quietTo : cur >= notify.quietFrom || cur <= notify.quietTo);
  if (hook && notify.onAlert !== false && notifyMatch(notify, key, level) && !quiet && /^https?:\/\//.test(hook)) {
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
  const signals = [];
  const sig = (key, value, threshold, unit = '', family = familyOf(key)) => {
    const v = Number(value);
    if (!Number.isFinite(v)) return;
    const t = Number(threshold) || 0;
    signals.push({ key, resourceKey: key, value: v, threshold: t, clear: t > 0 ? t * 0.9 : 0, unit, family });
  };
  const add = (key, level, message, extra, diagCode) => {
    hits.push({ key, level, message, resourceKey: extra.resourceKey || key, value: extra.value, threshold: extra.threshold, unit: extra.unit || '', family: extra.family || familyOf(key), diagCode });
  };

  sig('cpu', metrics.cpu.pct, rules.cpu, '%');
  if (rules.cpu > 0 && metrics.cpu.pct >= rules.cpu) {
    add('cpu', 'warn', `CPU 使用率 ${metrics.cpu.pct}% 超过阈值 ${rules.cpu}%`, { value: metrics.cpu.pct, threshold: rules.cpu, unit: '%' }, 'cpu');
  }
  sig('iowait', metrics.cpu?.iowaitPct || 0, rules.iowaitPct, '%');
  if (rules.iowaitPct > 0 && (metrics.cpu?.iowaitPct || 0) >= rules.iowaitPct) {
    add('iowait', 'warn', `IO 等待 ${metrics.cpu.iowaitPct}% 超过阈值 ${rules.iowaitPct}%`, { value: metrics.cpu.iowaitPct, threshold: rules.iowaitPct, unit: '%' }, 'iowait');
  }
  sig('mem', metrics.mem.pct, rules.mem, '%');
  if (rules.mem > 0 && metrics.mem.pct >= rules.mem) {
    add('mem', 'warn', `内存使用率 ${metrics.mem.pct}%（已用 ${bytes(metrics.mem.used)}）超过阈值 ${rules.mem}%`, { value: metrics.mem.pct, threshold: rules.mem, unit: '%' }, 'mem');
  }
  sig('mem:swap', metrics.mem.swapPct, rules.swapPct, '%');
  if (rules.swapPct > 0 && metrics.mem.swapPct >= rules.swapPct) {
    add('swap', 'warn', `Swap 使用率 ${metrics.mem.swapPct}%（已用 ${bytes(metrics.mem.swapUsed)}）超过阈值 ${rules.swapPct}%`, { value: metrics.mem.swapPct, threshold: rules.swapPct, unit: '%', resourceKey: 'mem:swap', family: 'mem' }, 'swap');
  }

  // 每个挂载点独立告警，避免“最坏盘”切换时旧告警被误判为资源消失。
  for (const m of proc.diskUsage()) {
    const st = proc.statfs(m.mount);
    if (!st || st.total < 1024 ** 3) continue;
    sig(`disk:${m.mount}`, st.pct, rules.disk, '%', 'disk');
    if (rules.disk > 0 && st.pct >= rules.disk) {
      add(`disk:${m.mount}`, 'bad', `存储 ${m.mount} 使用率 ${st.pct}% 超过阈值 ${rules.disk}%`, { value: st.pct, threshold: rules.disk, unit: '%', mount: m.mount, resourceKey: `disk:${m.mount}` }, 'disk');
    }
  }

  const t = proc.temps()[0];
  if (t) {
    sig('temp', t.celsius, rules.temp, '°C');
    if (rules.temp > 0 && t.celsius >= rules.temp) {
      add('temp', 'warn', `温度 ${t.celsius}°C（${t.name}）超过阈值 ${rules.temp}°C`, { value: t.celsius, threshold: rules.temp, unit: '°C' }, 'temp');
    }
  }
  sig('load', metrics.load.one, rules.load, '');
  if (rules.load > 0 && metrics.load.one > rules.load) {
    add('load', 'warn', `1 分钟负载 ${metrics.load.one} 超过阈值 ${rules.load}`, { value: metrics.load.one, threshold: rules.load }, 'load');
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
    sig(`net:${n.name}:drops`, delta, rules.dropsDelta, 'pkt', 'net');
    if (rules.dropsDelta > 0 && delta >= rules.dropsDelta) {
      add(`net:${n.name}:drops`, 'warn', `网卡 ${n.name} 丢包增加 ${delta}（阈值 ${rules.dropsDelta}）`, { value: delta, total: dropsNow, threshold: rules.dropsDelta, unit: 'pkt', iface: n.name, resourceKey: `net:${n.name}:drops` }, 'net');
    }
  }

  const guardFile = fileProbe();
  let guardDeny = guardFile.deny;
  if (sample.guardDeny !== undefined) guardDeny = Number(sample.guardDeny);
  const guardPrev = state.guardDeny;
  const guardDelta = guardPrev === undefined ? (sample.guardDeny !== undefined ? guardDeny : 0) : Math.max(0, Number(guardDeny) - Number(guardPrev));
  if (!sample.guardDeny && guardDeny !== null) state.guardDeny = guardDeny;
  sig('guard:deny', guardDelta, rules.guardDelta, '', 'guard');
  if (rules.guardDelta > 0 && guardDelta >= rules.guardDelta) {
    add('guard:deny', 'warn', `IP 防护封禁数增加 ${guardDelta}（当前 ${guardDeny}，阈值 ${rules.guardDelta}）`, { value: guardDelta, total: guardDeny, threshold: rules.guardDelta, resourceKey: 'guard:deny' }, 'guard');
  }

  let imageCount = sample.images;
  if (imageCount === undefined) {
    try { imageCount = (await dockercli.info()).images; } catch { imageCount = null; }
  }
  if (Number.isFinite(imageCount)) {
    sig('docker:images', imageCount, rules.images, '', 'docker');
    if (rules.images > 0 && imageCount >= rules.images) {
      add('docker:images', 'warn', `Docker 镜像数 ${imageCount} 超过阈值 ${rules.images}`, { value: imageCount, threshold: rules.images, resourceKey: 'docker:images' }, 'docker');
    }
  }

  const tasks = Array.isArray(sample.tasks) ? sample.tasks : (ctx.store.get('tasks') || []);
  const now = opts.now || Date.now();
  for (const task of tasks) {
    if (!task || !task.enabled || task.lastStatus === 'running') continue;
    const last = Number(task.lastRun || task.createdAt || 0);
    const ageH = last ? (now - last) / 3600000 : Infinity;
    // 从未执行过的任务也要有采样信号，否则会在同一轮巡检中被当成“资源消失”立即恢复。
    sig(`task:${task.id}`, Number.isFinite(ageH) ? ageH : 1e9, rules.taskStaleHours, 'h', 'task');
    if (rules.taskStaleHours > 0 && ageH >= rules.taskStaleHours) {
      add(`task:${task.id}`, 'warn', `计划任务「${task.name || task.id}」已 ${Number.isFinite(ageH) ? Math.round(ageH) : '∞'} 小时未成功执行（阈值 ${rules.taskStaleHours}h）`, { value: Number.isFinite(ageH) ? Math.round(ageH) : null, threshold: rules.taskStaleHours, unit: 'h', taskId: task.id, resourceKey: `task:${task.id}` }, 'task');
    }
  }

  for (const h of hits) {
    pushEvent(ctx, h.key, h.level, h.message, { value: h.value, resourceKey: h.resourceKey, threshold: h.threshold, unit: h.unit, family: h.family, diagCode: h.diagCode }, { force, dryRun });
  }
  const resolved = [];
  if (!dryRun) {
    const families = new Set(signals.map((x) => x.family));
    for (const e of (alerts.events || [])) {
      if (e.state === 'resolved') continue;
      const fam = e.family || familyOf(e.key);
      if (!families.has(fam)) continue;
      const s = signals.find((x) => x.resourceKey === e.resourceKey || x.key === e.key);
      if (!s) {
        e.state = 'resolved';
        e.resolvedAt = now;
        e.resolvedReason = 'resource-missing';
        ctx.audit('告警恢复', `${e.key} · resource-missing`, { level: e.level, resourceKey: e.resourceKey });
        resolved.push({ id: e.id, key: e.key, reason: 'resource-missing' });
        continue;
      }
      e.lastValue = s.value;
      e.peak = Math.max(Number(e.peak ?? e.value ?? 0), s.value);
      if (s.threshold <= 0 || s.value < s.clear) {
        e.state = 'resolved';
        e.resolvedAt = now;
        e.resolvedReason = s.threshold <= 0 ? 'rule-disabled' : 'below-clear-threshold';
        e.clearThreshold = s.clear;
        ctx.audit('告警恢复', `${e.key} · ${e.resolvedReason}`, { level: e.level, resourceKey: e.resourceKey });
        resolved.push({ id: e.id, key: e.key, reason: e.resolvedReason });
      }
    }
    alerts.state = state;
    alerts.lastEvaluatedAt = now;
    alerts.lastHits = hits.length;
    alerts.lastResolvedAt = resolved.length ? now : alerts.lastResolvedAt;
    ctx.store.set('alerts', alerts);
  }
  return { at: now, rules, hits, resolved, dryRun };
}

function statePrev(state, bucket, key, value) {
  if (!state[bucket]) state[bucket] = {};
  state[bucket][key] = value;
}
