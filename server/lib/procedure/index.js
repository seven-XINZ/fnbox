import crypto from 'node:crypto';

/**
 * 轻量 Procedure 计划存储：preview 生成一次性 planId，execute 校验 hash/确认词/过期。
 * 只负责计划校验，不执行具体动作；动作由各路由提供，便于审计与回滚。
 */
const plans = new Map();
const TTL = 10 * 60 * 1000;

export function hashInput(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function createPlan({ kind, target, hash, preview, confirm, ttl = TTL, apply = null, label = '' }) {
  const id = crypto.randomBytes(8).toString('hex');
  const now = Date.now();
  plans.set(id, { id, kind, target: String(target || ''), hash, preview, confirm, apply, label, at: now, expiresAt: now + ttl, used: false });
  cleanup();
  return plans.get(id);
}

export function getPlan(id) {
  const p = plans.get(String(id || ''));
  if (!p) return null;
  if (p.used) return { ...p, stale: 'USED' };
  if (Date.now() > p.expiresAt) { plans.delete(p.id); return { ...p, stale: 'EXPIRED' }; }
  return p;
}

export function consumePlan(id, { kind, target, hash, confirm }) {
  const p = getPlan(id);
  if (!p) throw Object.assign(new Error('计划不存在或已过期，请重新预演'), { status: 404, code: 'EPLAN' });
  if (p.stale) throw Object.assign(new Error(p.stale === 'USED' ? '计划已执行，不能重复提交' : '计划已过期，请重新预演'), { status: 409, code: 'EPLAN' });
  if (kind && p.kind !== kind) throw Object.assign(new Error('计划类型不匹配'), { status: 409, code: 'EPLAN' });
  if (target && p.target !== String(target)) throw Object.assign(new Error('计划目标不匹配'), { status: 409, code: 'EPLAN' });
  if (hash && p.hash !== hash) throw Object.assign(new Error('目标已变化，请重新预演'), { status: 409, code: 'EPLANSTALE' });
  if (p.confirm && confirm !== p.confirm) throw Object.assign(new Error(`确认词不正确，需要 ${p.confirm}`), { status: 400, code: 'EPERM' });
  p.used = true;
  plans.set(p.id, p);
  return p;
}

export function discardPlan(id) {
  const p = plans.get(String(id || ''));
  if (!p) return false;
  plans.delete(p.id);
  return true;
}

export function cleanup() {
  const now = Date.now();
  for (const [id, p] of plans) if (now > p.expiresAt + 60_000) plans.delete(id);
}

export function listPlans() {
  cleanup();
  return [...plans.values()].map((p) => ({ id: p.id, kind: p.kind, target: p.target, label: p.label || '', at: p.at, expiresAt: p.expiresAt, used: p.used, confirm: p.confirm || '', preview: p.preview || null }));
}
