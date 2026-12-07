/**
 * 审计：append-only 按天 JSONL + 内存最近列表。
 *
 * 记录字段：who/ip/ua/action/target/before/after/result/jobId/danger/uid/root。
 * 不提供删除接口；导出走只读 JSONL。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let auditDir = '';
const DAY_RE = /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/;

export function configure(opts = {}) {
  auditDir = path.join(opts.dataDir || '', 'audit');
  if (opts.dataDir) fs.mkdirSync(auditDir, { recursive: true });
}

function dayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dayFile(key) {
  return path.join(auditDir, `audit-${key}.jsonl`);
}

function append(item) {
  if (!auditDir) return;
  fs.mkdirSync(auditDir, { recursive: true });
  fs.appendFileSync(dayFile(dayKey(new Date(item.at))), JSON.stringify(item) + '\n');
  const idx = path.join(auditDir, 'index.json');
  let index = {};
  try { index = JSON.parse(fs.readFileSync(idx, 'utf8')); } catch {}
  const key = dayKey(new Date(item.at));
  index[key] = (index[key] || 0) + 1;
  try { fs.writeFileSync(idx, JSON.stringify(index, null, 2)); } catch {}
}

/** 保留旧签名 audit(store, action, detail, meta)。 */
export function audit(store, action, detail = '', meta = {}) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const danger = meta.danger === undefined
    ? /删除|卸载|清理|覆盖|停止|prune|delete|remove|uninstall/i.test(String(action))
    : !!meta.danger;
  const item = {
    id: `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`,
    at: Date.now(),
    who: meta.who || meta.actor || (uid === 0 ? 'root' : 'local'),
    actor: meta.actor || meta.who || (uid === 0 ? 'root' : 'local'),
    ip: meta.ip || '',
    ua: meta.ua || '',
    action,
    target: meta.target || detail || '',
    detail,
    before: meta.before === undefined ? null : meta.before,
    after: meta.after === undefined ? null : meta.after,
    result: meta.result || 'ok',
    jobId: meta.jobId || '',
    jobFailed: meta.jobFailed && typeof meta.jobFailed === 'object' ? meta.jobFailed : null,
    uid,
    root: uid === 0,
    danger,
  };
  append(item);
  if (store) {
    const list = store.get('audit') || [];
    list.unshift(item);
    store.set('audit', list.slice(0, 1000));
  }
  return item;
}

export function auditList(store, limit = 100) {
  return (store?.get('audit') || []).slice(0, Math.max(1, Number(limit) || 100));
}

export function days() {
  if (!auditDir) return [];
  try {
    return fs.readdirSync(auditDir).filter((x) => DAY_RE.test(x)).map((x) => x.match(/audit-(\d{4}-\d{2}-\d{2})/)[1]).sort().reverse();
  } catch { return []; }
}

export function readDay(key) {
  if (!DAY_RE.test(`audit-${key}.jsonl`)) return [];
  try {
    return fs.readFileSync(dayFile(key), 'utf8').split('\n').filter(Boolean).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

export function query(opts = {}) {
  const limit = Math.min(Number(opts.limit) || 200, 5000);
  const out = [];
  const ds = days();
  for (const d of ds) {
    if (opts.from && d < opts.from) continue;
    if (opts.to && d > opts.to) continue;
    for (const it of readDay(d).reverse()) {
      if (opts.action && !String(it.action).includes(opts.action)) continue;
      if (opts.who && !String(it.who).includes(opts.who)) continue;
      if (opts.danger === '1' && !it.danger) continue;
      if (opts.q) {
        const hay = `${it.action} ${it.detail} ${JSON.stringify(it.before || '')} ${JSON.stringify(it.after || '')}`;
        if (!hay.toLowerCase().includes(String(opts.q).toLowerCase())) continue;
      }
      out.push(it);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function exportTelemetry(key) {
  return readDay(key).map((x) => JSON.stringify(x)).join('\n') + (readDay(key).length ? '\n' : '');
}
