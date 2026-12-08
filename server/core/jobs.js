/**
 * 统一长任务执行器。
 *
 * 约束：
 * - 全局并发上限 3；同 resourceKey 互斥；同一 idemKey 30 分钟内只执行一次。
 * - AbortController 取消，runner 应监听 signal；exec.run 会 kill 子进程组。
 * - 任务必有终态；失败/取消/超时都写 errCode，日志尾部保留 500 行。
 * - 历史落盘 data/jobs.json，进程重启可查。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { jobFailureFields } from './errors.js';

const MAX_CONCURRENT = 3;
const MAX_LOG = 500;
const MAX_JOBS = 2000;
const IDEM_MS = 30 * 60 * 1000;
const TERMINAL = new Set(['succeeded', 'failed', 'canceled']);

const jobs = new Map();
const queue = [];
const running = new Map(); // id -> { abort, resourceKey }
const activeResources = new Set();
const idem = new Map(); // key -> { jobId, at }
let seq = 0;
let dataDir = '';
let bus = null;
let persistTimer = null;
let onFailure = null;

export function configure(opts = {}) {
  dataDir = opts.dataDir || dataDir;
  bus = opts.events || bus;
  onFailure = typeof opts.onFailure === 'function' ? opts.onFailure : onFailure;
  if (!dataDir) return;
  try {
    const file = path.join(dataDir, 'jobs.json');
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const job of list) {
      jobs.set(job.id, job);
      if (job.state === 'queued' || job.state === 'running') {
        job.state = 'failed';
        job.errCode = 'ERESTART';
        job.endedAt = Date.now();
      }
    }
  } catch {}
}

function save() {
  if (!dataDir) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      const list = [...jobs.values()].sort((a, b) => b.at - a.at).slice(0, 2000);
      fs.writeFileSync(path.join(dataDir, 'jobs.json'), JSON.stringify(list, null, 2));
    } catch {}
  }, 300);
  persistTimer.unref?.();
}

function now() { return Date.now(); }

function pruneJobs() {
  if (jobs.size <= MAX_JOBS) return;
  const terminal = [...jobs.values()]
    .filter((j) => TERMINAL.has(j.state))
    .sort((a, b) => Number(a.at || 0) - Number(b.at || 0));
  for (const j of terminal) {
    if (jobs.size <= MAX_JOBS) break;
    jobs.delete(j.id);
  }
}

function newId() {
  return `job_${now().toString(36)}_${(seq++).toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
}

function emitJob(job, suffix = 'update') {
  try { bus?.emit?.(`job.${suffix}`, job); } catch {}
  try { bus?.publish?.('job', job); } catch {}
}

export function create(kind, label = '', extra = {}) {
  const job = {
    id: newId(),
    type: kind,
    kind,
    title: label || kind,
    label: label || kind,
    args: extra.args || {},
    state: 'queued',
    status: 'queued',
    progress: { current: 0, total: 0, unit: extra.unit || '' },
    phase: '',
    phaseAt: null,
    logTail: [],
    logAt: [],
    logSeq: 0,
    logStart: 0,
    startedAt: null,
    endedAt: null,
    errCode: '',
    error: '',
    retryOf: extra.retryOf || '',
    idemKey: extra.idemKey || '',
    resourceKey: extra.resourceKey || '',
    at: now(),
    updatedAt: now(),
    result: null,
    cancelRequested: false,
  };
  jobs.set(job.id, job);
  if (job.idemKey) idem.set(job.idemKey, { jobId: job.id, at: now() });
  save();
  emitJob(job, 'created');
  return job;
}

export function update(id, patch = {}) {
  const job = jobs.get(id);
  if (!job) return null;
  Object.assign(job, patch, { updatedAt: now() });
  if ('state' in patch) job.status = patch.state;
  if (Array.isArray(job.logTail) && job.logTail.length > MAX_LOG) job.logTail = job.logTail.slice(-MAX_LOG);
  if (TERMINAL.has(job.state)) {
    if (!job.endedAt) job.endedAt = now();
    running.delete(id);
    if (job.resourceKey) activeResources.delete(job.resourceKey);
    pruneJobs();
  }
  save();
  emitJob(job, TERMINAL.has(job.state) ? job.state : 'update');
  drain();
  return job;
}

export function appendLog(id, line) {
  const job = jobs.get(id);
  if (!job) return;
  job.logSeq = Number(job.logSeq || 0) + 1;
  job.logTail.push(String(line).slice(0, 2000));
  job.logAt = Array.isArray(job.logAt) ? job.logAt : [];
  job.logAt.push(now());
  if (job.logTail.length > MAX_LOG) {
    const drop = job.logTail.length - MAX_LOG;
    job.logTail = job.logTail.slice(-MAX_LOG);
    job.logAt = job.logAt.slice(-MAX_LOG);
    job.logStart = Number(job.logStart || 0) + drop;
  }
  job.updatedAt = now();
  save();
  emitJob(job, 'log');
}

export function progress(id, current, total, unit = '', phase = '') {
  const job = jobs.get(id);
  if (!job) return;
  job.progress = { current, total, unit: unit || job.progress.unit };
  if (phase) { job.phase = String(phase).slice(0, 80); job.phaseAt = now(); }
  job.updatedAt = now();
  emitJob(job, 'progress');
}

export function setPhase(id, phase) {
  const job = jobs.get(id);
  if (!job) return;
  job.phase = String(phase || '').slice(0, 80);
  job.phaseAt = now();
  job.updatedAt = now();
  emitJob(job, 'progress');
}

/** since 为日志序号（1 起）。返回新增行，不重复不丢行。 */
export function logSince(id, since = 0) {
  const job = jobs.get(id);
  if (!job) return null;
  const start = Number(job.logStart || 0);
  const seq0 = Number(job.logSeq || job.logTail.length);
  const from = Number(since || 0);
  const lines = [];
  for (let i = 0; i < job.logTail.length; i++) {
    const seq = start + i + 1;
    if (seq <= from) continue;
    lines.push({ seq, at: (job.logAt && job.logAt[i]) || job.updatedAt, line: job.logTail[i] });
  }
  return { lines, from: start + 1, next: seq0, total: seq0, truncated: start > 0 };
}

export function get(id) { return jobs.get(id) || null; }

export function list(opts = {}) {
  let list = [...jobs.values()].sort((a, b) => b.at - a.at);
  if (opts.state) list = list.filter((j) => j.state === opts.state || j.status === opts.state);
  if (opts.type) list = list.filter((j) => j.type === opts.type);
  if (opts.limit) list = list.slice(0, Number(opts.limit));
  return list;
}

export function activeCount() { return running.size; }
export function queuedCount() { return queue.length; }
export function limits() { return { maxConcurrent: MAX_CONCURRENT, maxLogLines: MAX_LOG, maxJobs: MAX_JOBS, idempotencyMs: IDEM_MS }; }

function drain() {
  while (running.size < MAX_CONCURRENT && queue.length) {
    let picked = -1;
    for (let i = 0; i < queue.length; i++) {
      const job = jobs.get(queue[i]);
      if (!job || TERMINAL.has(job.state) || job.cancelRequested) { queue.splice(i, 1); i--; continue; }
      if (!job.resourceKey || !activeResources.has(job.resourceKey)) { picked = i; break; }
    }
    if (picked < 0) break; // 剩余任务都在等同一资源，等终态后再次 drain。
    const id = queue.splice(picked, 1)[0];
    runNow(jobs.get(id));
  }
}

function runNow(job) {
  const abort = new AbortController();
  job.state = 'running';
  job.status = 'running';
  job.startedAt = now();
  running.set(job.id, { abort, resourceKey: job.resourceKey, runner: job.runner });
  if (job.resourceKey) activeResources.add(job.resourceKey);
  save();
  emitJob(job, 'started');

  const timeoutMs = Math.min(Number(job.timeoutMs || 30 * 60 * 1000), 2 * 60 * 60 * 1000);
  const timer = setTimeout(() => {
    job.errCode = 'ETIMEDOUT';
    abort.abort(new Error('任务超时'));
    finish(job, 'failed', { error: '任务超时', errCode: 'ETIMEDOUT' });
  }, timeoutMs);
  timer.unref?.();

  Promise.resolve()
    .then(() => {
      if (job.cancelRequested) throw Object.assign(new Error('任务已取消'), { code: 'EJOBCANCELED' });
      return job.runner({ job, signal: abort.signal, progress: (c, t, u, phase) => progress(job.id, c, t, u, phase), setPhase: (phase) => setPhase(job.id, phase), log: (line) => appendLog(job.id, line) });
    })
    .then((result) => {
      clearTimeout(timer);
      if (job.cancelRequested) finish(job, 'canceled', { result: null, errCode: 'EJOBCANCELED' });
      else finish(job, 'succeeded', { result: result ?? null });
    })
    .catch((e) => {
      clearTimeout(timer);
      if (job.cancelRequested || abort.signal.aborted) finish(job, 'canceled', { result: null, errCode: 'EJOBCANCELED' });
      else {
        const fields = jobFailureFields(e, {
          diskRef: job.args?.diskRef || job.args?.root || job.args?.mediaRoot || job.args?.target || '',
        });
        finish(job, 'failed', {
          error: String(e.message || e),
          errCode: fields.errCode,
          failureReason: fields.reason,
          diskRef: fields.diskRef,
        });
      }
    });
}

function finish(job, state, patch = {}) {
  if (TERMINAL.has(job.state)) return;
  Object.assign(job, patch, { state, status: state, endedAt: now(), updatedAt: now() });
  if (job.logTail.length > MAX_LOG) job.logTail = job.logTail.slice(-MAX_LOG);
  running.delete(job.id);
  if (job.resourceKey) activeResources.delete(job.resourceKey);
  save();
  emitJob(job, state);
  if (state === 'failed') {
    try { onFailure?.(job); } catch {}
  }
  drain();
}

/**
 * 入队并返回 job。runner({job,signal,progress,log}) 可以是 async。
 * 相同 idemKey 在 30 分钟内返回已有 job（deduped=true）。
 */
export function run(spec = {}) {
  const {
    type = 'task', title = '', args = {}, idemKey = '', resourceKey = '',
    timeoutMs = 30 * 60 * 1000, runner, retryOf = '',
  } = spec;
  if (typeof runner !== 'function') throw new Error('runner 必须是函数');
  if (idemKey) {
    const old = idem.get(idemKey);
    if (old && now() - old.at < IDEM_MS && jobs.has(old.jobId)) {
      return { ...jobs.get(old.jobId), deduped: true };
    }
  }
  const job = create(type, title, { args, idemKey, resourceKey, retryOf, unit: spec.unit });
  job.runner = runner;
  job.timeoutMs = timeoutMs;
  queue.push(job.id);
  save();
  drain();
  return job;
}

export function cancel(id) {
  const job = jobs.get(id);
  if (!job) return null;
  if (TERMINAL.has(job.state)) return job;
  job.cancelRequested = true;
  const entry = running.get(id);
  if (entry) {
    try { entry.abort.abort(new Error('用户取消')); } catch {}
    setTimeout(() => {
      if (!TERMINAL.has(job.state)) finish(job, 'canceled', { errCode: 'EJOBCANCELED' });
    }, 3000).unref?.();
  } else {
    finish(job, 'canceled', { errCode: 'EJOBCANCELED' });
  }
  save();
  return job;
}

export function retry(id) {
  const job = jobs.get(id);
  if (!job || !job.runner) return null;
  return run({
    type: job.type, title: `重试：${job.title}`, args: job.args,
    idemKey: '', resourceKey: job.resourceKey, timeoutMs: job.timeoutMs,
    runner: job.runner, retryOf: job.id,
  });
}

export function clearHistory(before = '') {
  const cut = before ? new Date(before).getTime() : 0;
  let n = 0;
  for (const [id, job] of jobs) {
    if (!TERMINAL.has(job.state)) continue;
    if (cut && !(job.endedAt && job.endedAt < cut)) continue;
    jobs.delete(id);
    n++;
  }
  save();
  return n;
}

export function log(id, tail = 200) {
  const job = jobs.get(id);
  if (!job) return '';
  return job.logTail.slice(-Math.max(1, Number(tail) || 200)).join('\n');
}
