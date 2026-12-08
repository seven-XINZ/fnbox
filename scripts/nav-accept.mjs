#!/usr/bin/env node
/**
 * 导航/权限门禁：静态解析全部路由，断言每条路由都有权限声明；
 * 并对 viewer/operator/admin 做代表性读写矩阵。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { permFor, can, navFor, normalizeRole } from '../server/core/perms.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUTES = path.join(ROOT, 'server', 'routes');
let pass = 0;
let fail = 0;
function ok(m, x = '') { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); }
function bad(m, x = '') { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); }

const routes = [];
for (const file of fs.readdirSync(ROUTES).filter((f) => f.endsWith('.js'))) {
  const text = fs.readFileSync(path.join(ROUTES, file), 'utf8');
  const re = /method:\s*'(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)',\s*path:\s*'([^']+)'/g;
  let m;
  while ((m = re.exec(text))) routes.push({ method: m[1], path: m[2], file });
}
const unique = new Map(routes.map((r) => [`${r.method} ${r.path}`, r]));

console.log(`[nav-accept] 路由 ${unique.size} 条`);
let missing = 0;
const perms = new Set();
for (const r of unique.values()) {
  const perm = permFor(r.method, r.path);
  if (!perm) { missing++; bad(`未声明权限 ${r.method} ${r.path}`, r.file); }
  else perms.add(perm);
}
if (!missing) ok('全部路由可解析权限', `perm=${perms.size}`);
else bad('存在未声明权限的路由', `missing=${missing}`);

const cases = [
  ['viewer', 'GET', '/api/dashboard', 'dashboard.read', true],
  ['viewer', 'POST', '/api/tasks', 'tasks.write', false],
  ['viewer', 'GET', '/api/users', 'users.read', false],
  ['viewer', 'POST', '/api/files/write', 'files.write', false],
  ['operator', 'GET', '/api/audit', 'audit.read', true],
  ['operator', 'POST', '/api/tasks', 'tasks.write', true],
  ['operator', 'DELETE', '/api/docker/x', 'docker.container.write', false],
  ['operator', 'POST', '/api/settings', 'settings.write', false],
  ['operator', 'POST', '/api/ops/sites', 'ops.site.write', true],
  ['viewer', 'GET', '/api/access/roles', 'access.read', false],
  ['operator', 'GET', '/api/access/roles', 'access.read', false],
  ['admin', 'GET', '/api/access/roles', 'access.read', true],
  ['viewer', 'GET', '/api/weather', 'dashboard.read', true],
  ['admin', 'POST', '/api/docker/x/rebuild', 'docker.container.destructive', true],
  ['admin', 'POST', '/api/storage/trim', 'storage.trim', true],
];
for (const [role, method, p, perm, expect] of cases) {
  const got = can(role === 'viewer' ? 'viewer' : role === 'operator' ? 'operator' : 'admin', permFor(method, p) || perm, method, p);
  const label = `${role} ${method} ${p}`;
  if (got === expect) ok(label, got ? 'allow' : 'deny');
  else bad(label, `perm=${permFor(method, p) || perm} got=${got}`);
}

const navCounts = normalizeRole('viewer') && ['viewer', 'operator', 'admin'].map((r) => `${r}=${navFor(r).length}`).join(' ');
if (navFor('viewer').length === 16 && navFor('operator').length === 18 && navFor('admin').length === 23 && navFor('admin').some((p) => p.id === 'access')) ok('导航角色可见性', navCounts);
else bad('导航角色可见性', navCounts);

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
