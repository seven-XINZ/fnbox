/**
 * API Token 生命周期与迁移。
 *
 * 规则：
 *  - Token 必须有明确 expiresAt（默认 90 天），不再接受“永久 Token”；
 *  - Token 必须有 perms 快照；perms=null 的旧 Token 不再隐式继承角色；
 *  - name 含 accept / 验收 / 临时 的验收令牌一次性撤销；
 *  - 迁移只执行一次，结果写审计。
 */
import crypto from 'node:crypto';
import { rolePerms, normalizeRole, isKnownPermission } from '../core/perms.js';

export const TOKEN_DEFAULT_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const TOKEN_AUDIT_PREFIX = 'token';

const TEMP_NAME = /(accept|验收|临时|temp|test)/i;

export function issueTokenRecord({ name, role, perms, expiresAt, now = Date.now() } = {}) {
  const normalizedRole = normalizeRole(role);
  const displayName = String(name || 'token').trim().slice(0, 60);
  if (!displayName) throw Object.assign(new Error('Token 名称不能为空'), { status: 400, code: 'EPERM' });
  if (TEMP_NAME.test(displayName)) {
    throw Object.assign(new Error('Token 名称不能包含 accept/验收/临时/test 等临时标记'), { status: 400, code: 'EPERM' });
  }

  let snapshot;
  if (Array.isArray(perms) && perms.length) {
    snapshot = [...new Set(perms.map(String).filter(Boolean))];
    if (!snapshot.length) throw Object.assign(new Error('permissions 必须是非空字符串数组'), { status: 400, code: 'EPERM' });
    const allowed = normalizedRole === 'admin' ? ['*'] : rolePerms(normalizedRole);
    const bad = snapshot.filter((p) => !isKnownPermission(p) || !(allowed.includes('*') || allowed.includes(p)));
    if (bad.length) throw Object.assign(new Error(`权限不在角色范围内：${bad.join(', ')}`), { status: 400, code: 'EPERM' });
  } else {
    snapshot = rolePerms(normalizedRole);
  }

  let expiry = Number(expiresAt || 0);
  if (!expiry) expiry = now + TOKEN_DEFAULT_TTL_MS;
  if (!Number.isFinite(expiry) || expiry <= 0) {
    throw Object.assign(new Error('expiresAt 必须是毫秒时间戳或可解析日期'), { status: 400, code: 'EPERM' });
  }

  const raw = 'fbx_' + crypto.randomBytes(24).toString('hex');
  return {
    token: raw,
    record: {
      id: crypto.randomBytes(5).toString('hex'),
      name: displayName,
      role: normalizedRole,
      perms: snapshot,
      expiresAt: expiry,
      prefix: raw.slice(0, 12),
      hash: crypto.createHash('sha256').update(raw).digest('hex'),
      createdAt: now,
      rotatedAt: null,
      lastAt: 0,
    },
  };
}

export function rotateTokenRecord(rec, now = Date.now()) {
  const raw = 'fbx_' + crypto.randomBytes(24).toString('hex');
  rec.prefix = raw.slice(0, 12);
  rec.hash = crypto.createHash('sha256').update(raw).digest('hex');
  rec.createdAt = now;
  rec.rotatedAt = now;
  rec.lastAt = 0;
  rec.expiresAt = now + TOKEN_DEFAULT_TTL_MS;
  if (!Array.isArray(rec.perms) || !rec.perms.length) rec.perms = rolePerms(rec.role);
  return raw;
}

/**
 * 一次性迁移。返回 revoked 列表供启动审计。
 * 不修改传入对象以外的东西，便于测试。
 */
export function migrateAccess(access, now = Date.now()) {
  const a = access && typeof access === 'object' ? access : {};
  if (!a.roles || typeof a.roles !== 'object' || Array.isArray(a.roles)) a.roles = {};
  if (!Array.isArray(a.tokens)) a.tokens = [];
  if (a.version === 2) return { access: a, changed: false, revoked: [] };

  const revoked = [];
  const kept = [];
  for (const t of a.tokens) {
    const name = String(t?.name || '');
    const noExpiry = !Number(t?.expiresAt);
    const oldAccept = TEMP_NAME.test(name);
    if (oldAccept || noExpiry) {
      revoked.push({ id: t?.id || '', name, reason: oldAccept ? 'legacy-accept-token' : 'no-expiry' });
      continue;
    }
    const rec = { ...t };
    if (!Array.isArray(rec.perms) || !rec.perms.length) rec.perms = rolePerms(rec.role);
    rec.expiresAt = Number(rec.expiresAt);
    kept.push(rec);
  }
  a.tokens = kept;
  a.version = 2;
  a.migratedAt = now;
  return { access: a, changed: true, revoked };
}
