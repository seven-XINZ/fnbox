#!/usr/bin/env node
/** Procedure 注册表自检：plan 的 preview/apply 必须在 manifest；所有 destructive 路由必须有注册项。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listProcedures } from '../server/lib/procedure/registry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'routes-manifest.json'), 'utf8'));
const keys = new Set(manifest.routes.map((r) => `${r.method} ${r.path}`));
const errors = [];
const kinds = new Set();
const covered = new Set();
for (const p of listProcedures()) {
  const mode = p.mode || 'plan';
  if (!p.apply || !keys.has(p.apply)) errors.push(`${p.kind} 的 apply 路由不存在：${p.apply}`);
  else covered.add(p.apply);
  if (p.preview) {
    if (!keys.has(p.preview)) errors.push(`${p.kind} 的 preview 路由不存在：${p.preview}`);
    else covered.add(p.preview);
  } else if (p.previewRequired) {
    errors.push(`${p.kind} 声明 previewRequired 但缺少 preview`);
  } else if (!p.previewExemptReason) {
    errors.push(`${p.kind} 豁免预演但缺少 previewExemptReason`);
  }
  if (!Array.isArray(p.requires)) errors.push(`${p.kind} 缺少 requires 数组`);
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
const DESTRUCTIVE_PERM = /\.(destructive|hard_delete|clear|trim)$|\.restore$|\.apply$|\.remove$|\.kill$|\.kick$|update\.apply$/;
const destructive = manifest.routes.filter((r) => r.method !== 'GET' && DESTRUCTIVE_PERM.test(String(r.perm || '')));
const missing = destructive.filter((r) => !covered.has(`${r.method} ${r.path}`));
if (missing.length) errors.push(`未注册破坏性路由：\n${missing.map((r) => `${r.method} ${r.path} [${r.perm}]`).join('\n')}`);
const all = listProcedures();
if (all.length < 10) errors.push(`Procedure 覆盖不足：${all.length} < 10`);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`procedure registry：${all.length} 个 kind，${destructive.length} 条破坏性路由全部覆盖，previewRequired/requires 契约完整`);
