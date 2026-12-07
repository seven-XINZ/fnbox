#!/usr/bin/env node
/**
 * 架构边界校验：core/lib/routes/web 的依赖方向与页面模块契约。
 * 用法：npm run arch
 *
 * 说明：1.14.0 存在两条 route → route 基线例外，见 docs/architecture-contract.md。
 * 新增例外必须同时改这里与文档，否则 CI 失败。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_ROUTE_EDGES = new Set([
  'server/routes/media.js -> server/routes/files.js',
  'server/routes/paths.js -> server/routes/files.js',
]);

let passes = 0;
let fails = 0;

function ok(msg) { passes++; console.log(`  ✓ ${msg}`); }
function bad(msg) { fails++; console.log(`  ✗ ${msg}`); }

function walk(dir, out = []) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, out);
    else if (item.isFile() && /\.(js|mjs)$/.test(item.name)) out.push(full);
  }
  return out;
}

function rel(file) {
  return path.relative(ROOT, file).split(path.sep).join('/');
}

function importsOf(file) {
  const text = fs.readFileSync(file, 'utf8');
  const out = [];
  for (const m of text.matchAll(/\bfrom\s+'([^']+)'/g)) out.push(m[1]);
  for (const m of text.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g)) out.push(m[1]);
  return out;
}

function resolveTarget(file, source) {
  if (!source.startsWith('.')) return null;
  return path.resolve(path.dirname(file), source);
}

const serverFiles = walk(path.join(ROOT, 'server'));
const webFiles = walk(path.join(ROOT, 'web'));

console.log('\n[1/4] 服务端分层方向');
for (const file of serverFiles) {
  const from = rel(file);
  for (const source of importsOf(file)) {
    const target = resolveTarget(file, source);
    if (!target) continue;
    const to = rel(target);

    if (from.startsWith('server/lib/') && (to.startsWith('server/core/') || to.startsWith('server/routes/'))) {
      bad(`${from} -> ${to}：lib 不得反向依赖 core/routes`);
    }
    if (from.startsWith('server/core/') && (to.startsWith('server/routes/') || to.startsWith('web/'))) {
      bad(`${from} -> ${to}：core 不得依赖 routes/web`);
    }
    if (from.startsWith('server/routes/') && (to.startsWith('web/'))) {
      bad(`${from} -> ${to}：routes 不得依赖 web`);
    }
    if (from.startsWith('server/routes/') && to.startsWith('server/routes/') && to !== from) {
      const edge = `${from} -> ${to}`;
      if (!BASELINE_ROUTE_EDGES.has(edge)) bad(`${edge}：新增 route-to-route 依赖未登记`);
    }
  }
}
if (fails === 0) ok('server core → lib → routes 方向正确，无未登记横向依赖');

console.log('\n[2/4] Web 与服务的隔离');
let webFails = fails;
for (const file of webFiles) {
  for (const source of importsOf(file)) {
    const target = resolveTarget(file, source);
    if (target && rel(target).startsWith('server/')) bad(`${rel(file)} -> ${rel(target)}：web 不得依赖 server`);
  }
}
if (fails === webFails) ok('web 仅消费 HTTP，不 import 服务端代码');

console.log('\n[3/4] 页面模块契约');
let moduleFails = fails;
const topModules = fs.readdirSync(path.join(ROOT, 'web/modules'))
  .filter((name) => name.endsWith('.js'))
  .map((name) => path.join(ROOT, 'web/modules', name));

for (const file of topModules) {
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes('window.FNBOX_MODULES')) bad(`${rel(file)} 未注册 window.FNBOX_MODULES`);
  if (!/\bmount\b/.test(text)) bad(`${rel(file)} 缺少 mount`);
  for (const source of importsOf(file)) {
    if (source.startsWith('.')) bad(`${rel(file)} 存在相对 import：${source}（页面模块只能走全局 FB）`);
  }
}
if (fails === moduleFails) ok(`${topModules.length} 个页面模块均已注册且无相对 import`);

console.log('\n[4/4] 1Panel 控制面已移除');
let panelFails = fails;
for (const p of ['server/lib/onepanel.js', 'server/routes/onepanel.js']) {
  if (fs.existsSync(path.join(ROOT, p))) bad(`${p} 仍存在`);
}
for (const file of [...serverFiles, ...webFiles]) {
  const text = fs.readFileSync(file, 'utf8');
  if (/1pctl|\/api\/onepanel/.test(text)) bad(`${rel(file)} 仍引用 1Panel 控制面`);
}
if (fails === panelFails) ok('server/web 无 1pctl、无 /api/onepanel');

console.log(`\n结果：${passes} 通过，${fails} 失败`);
process.exit(fails ? 1 : 0);
