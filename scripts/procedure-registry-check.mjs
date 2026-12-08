#!/usr/bin/env node
/** Procedure 注册表自检：每条 preview/apply 都在 routes-manifest 中；源码 createPlan 的 kind 全部登记。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROCEDURES } from '../server/lib/procedure/registry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'routes-manifest.json'), 'utf8'));
const keys = new Set(manifest.routes.map((r) => `${r.method} ${r.path}`));
const errors = [];
const kinds = new Set();
for (const p of PROCEDURES) {
  for (const k of ['preview', 'apply']) {
    if (!keys.has(p[k])) errors.push(`${p.kind} 的 ${k} 路由不存在：${p[k]}`);
  }
  if (!p.confirm || !p.destructive || !p.audit) errors.push(`${p.kind} 缺少 confirm/destructive/audit`);
  kinds.add(p.kind);
}
const routeDir = path.join(ROOT, 'server/routes');
for (const name of fs.readdirSync(routeDir).filter((n) => n.endsWith('.js'))) {
  const text = fs.readFileSync(path.join(routeDir, name), 'utf8');
  for (const m of text.matchAll(/createPlan\s*\(\s*\{\s*\n?\s*kind:\s*'([^']+)'/g)) {
    if (!kinds.has(m[1])) errors.push(`${name} 使用未登记 Procedure kind=${m[1]}`);
  }
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`procedure registry：${PROCEDURES.length} 个 kind，preview/apply 均在 manifest，源码 kind 全覆盖`);
