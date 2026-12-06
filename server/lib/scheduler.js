/**
 * 轻量 cron 调度：支持 5 段表达式、*、逗号列表、范围、步长。
 */
import { start as startCommand, parseCommand } from './exec.js';

export function parseCron(expr) {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('cron 表达式需为 5 段：分 时 日 月 周');
  const ranges = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 6],
  ];
  return parts.map((p, i) => {
    const [lo, hi] = ranges[i];
    const set = new Set();
    for (const seg of p.split(',')) {
      const [base, stepRaw] = seg.split('/');
      const step = stepRaw ? Number(stepRaw) : 1;
      let start = lo;
      let end = hi;
      if (base !== '*') {
        if (base.includes('-')) {
          const [a, b] = base.split('-').map(Number);
          start = a;
          end = b;
        } else {
          start = Number(base);
          end = Number(base);
        }
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < lo || end > hi) throw new Error(`cron 字段越界：${p}`);
      for (let v = start; v <= end; v += step) set.add(v);
    }
    return set;
  });
}

export function matchCron(sets, date) {
  return (
    sets[0].has(date.getMinutes()) &&
    sets[1].has(date.getHours()) &&
    sets[2].has(date.getDate()) &&
    sets[3].has(date.getMonth() + 1) &&
    sets[4].has(date.getDay())
  );
}

export function nextRun(expr, from = new Date()) {
  const sets = parseCron(expr);
  const d = new Date(from.getTime());
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (matchCron(sets, d)) return d.getTime();
    d.setMinutes(d.getMinutes() + 1);
  }
  return null;
}

export function describe(expr) {
  const p = String(expr || '').trim().split(/\s+/);
  if (p.length !== 5) return expr;
  const [m, h, dom, mon, dow] = p;
  if (m === '*' && h === '*') return '每分钟';
  if (m === '0' && h === '*') return '每小时整点';
  if (h === '*' && /^\d+$/.test(m)) return `每小时第 ${m} 分`;
  if (/^\d+$/.test(h) && /^\d+$/.test(m)) {
    const hh = String(h).padStart(2, '0');
    const mm = String(m).padStart(2, '0');
    if (dom === '*' && mon === '*' && dow === '*') return `每天 ${hh}:${mm}`;
    if (dow !== '*' && dom === '*') return `每周 ${dow} 的 ${hh}:${mm}`;
  }
  return `${m} ${h} ${dom} ${mon} ${dow}`;
}

let lastTick = 0;

export function tick(ctx) {
  const now = new Date();
  const minuteKey = Math.floor(now.getTime() / 60000);
  if (minuteKey === lastTick) return;
  lastTick = minuteKey;

  const tasks = ctx.store.get('tasks') || [];
  let changed = false;
  for (const t of tasks) {
    if (!t.enabled || !t.expr) continue;
    let sets;
    try {
      sets = parseCron(t.expr);
    } catch {
      continue;
    }
    if (!matchCron(sets, now)) continue;
    runTask(ctx, t);
    changed = true;
  }
  if (changed) {
    for (const t of tasks) {
      if (t.enabled && t.expr) {
        try {
          t.nextAt = nextRun(t.expr, now);
        } catch {}
      }
    }
    ctx.store.set('tasks', tasks);
  }
}

export function runTask(ctx, task) {
  const entry = { at: Date.now(), status: 'running', output: '' };
  task.lastRun = entry.at;
  task.lastStatus = 'running';
  const tasks = ctx.store.get('tasks') || [];
  const item = tasks.find((x) => x.id === task.id);
  if (item) {
    item.lastRun = entry.at;
    item.lastStatus = 'running';
    ctx.store.set('tasks', tasks);
  }

  let child;
  try {
    const parsed = parseCommand(task.command);
    child = startCommand(parsed.command, parsed.args, {
      cwd: task.cwd || ctx.dataDir,
      env: process.env,
      timeout: 300000,
    });
  } catch (e) {
    entry.status = 'failed';
    entry.output = e.message;
    const list = ctx.store.get('tasks') || [];
    const it = list.find((x) => x.id === task.id);
    if (it) { it.lastStatus = 'failed'; it.lastOutput = e.message; it.lastRun = entry.at; ctx.store.set('tasks', list); }
    ctx.audit('执行计划任务', `${task.name || task.command} → rejected`);
    return;
  }
  let out = '';
  child.stdout.on('data', (d) => {
    out += d.toString();
    if (out.length > 100000) out = out.slice(-100000);
  });
  child.stderr.on('data', (d) => {
    out += d.toString();
    if (out.length > 100000) out = out.slice(-100000);
  });
  const finish = (ok, code) => {
    const list = ctx.store.get('tasks') || [];
    const it = list.find((x) => x.id === task.id);
    if (it) {
      it.lastStatus = ok ? 'success' : 'failed';
      it.lastOutput = out.slice(-6000);
      it.lastRun = entry.at;
      it.lastCode = code;
      try {
        it.nextAt = it.enabled ? nextRun(it.expr) : null;
      } catch {}
      ctx.store.set('tasks', list);
    }
    ctx.audit('执行计划任务', `${task.name || task.command} → ${ok ? 'success' : 'failed'}`);
  };
  child.on('error', (e) => finish(false, -1));
  child.on('close', (code) => finish(code === 0, code));
}
