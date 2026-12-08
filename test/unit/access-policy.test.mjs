import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateAccess, issueTokenRecord, TOKEN_DEFAULT_TTL_MS } from '../../server/lib/access-policy.js';
import { roleCatalog, rolePerms } from '../../server/core/perms.js';

test('角色目录显式返回 perms', () => {
  const c = roleCatalog();
  assert.ok(c.viewer.perms.length > 0);
  assert.ok(c.operator.perms.includes('docker.container.write'));
  assert.deepEqual(c.admin.perms, ['*']);
  assert.ok(!rolePerms('viewer').includes('files.hard_delete'));
});

test('Token 默认 90 天并固化 perms', () => {
  const now = 1_800_000_000_000;
  const { record, token } = issueTokenRecord({ name: 'ci', role: 'operator', now });
  assert.match(token, /^fbx_/);
  assert.equal(record.expiresAt, now + TOKEN_DEFAULT_TTL_MS);
  assert.ok(record.perms.includes('docker.container.write'));
  assert.ok(!record.perms.includes('docker.container.destructive'));
});

test('验收/临时名称与越界权限被拒', () => {
  assert.throws(() => issueTokenRecord({ name: 'accept-1.8', role: 'admin' }), /临时标记/);
  assert.throws(() => issueTokenRecord({ name: 'ci', role: 'viewer', perms: ['docker.container.destructive'] }), /权限不在角色范围/);
});

test('迁移撤销永久/验收 Token 并回填 perms', () => {
  const now = 1_800_000_000_000;
  const inFuture = now + 86400000;
  const access = { roles: {}, tokens: [
    { id: 'a', name: 'accept-1.8', role: 'admin', perms: null, expiresAt: null },
    { id: 'b', name: 'forever', role: 'admin', perms: null, expiresAt: null },
    { id: 'c', name: 'ci', role: 'viewer', perms: null, expiresAt: inFuture },
    { id: 'd', name: 'old-expired', role: 'viewer', perms: ['docker.read'], expiresAt: now - 1000 },
  ] };
  const r = migrateAccess(access, now);
  assert.equal(r.changed, true);
  assert.deepEqual(r.revoked.map((x) => x.id).sort(), ['a', 'b']);
  assert.equal(r.access.version, 2);
  assert.equal(r.access.tokens.find((x) => x.id === 'c').perms.length > 0, true);
  assert.equal(r.access.tokens.some((x) => !x.expiresAt), false);
  assert.equal(r.access.tokens.some((x) => !Array.isArray(x.perms)), false);
});
