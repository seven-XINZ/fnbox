#!/usr/bin/env node
/**
 * 导航功能契约门禁。
 *
 * 只做静态事实核对，不启动服务：每个一级导航必须同时具备
 *   NAV_PAGES 条目 → app.js PAGES 文案 → 页面模块 mount → index.html 入口 → 至少一条可用 API。
 * 任何一项缺失都会让新增页面“点得开但没功能”，因此直接失败。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_PAGES } from '../server/core/perms.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const fail = [];
const eq = (name, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail.push(`${name}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
  }
};

/* ---------- 1. 导航与页面文案 ---------- */
const appSrc = read('web/app.js');
const pageMeta = {};
for (const m of appSrc.matchAll(/^\s{4}([a-z0-9]+): \['([^']*)', '([^']*)'\],$/gm)) {
  pageMeta[m[1]] = { label: m[2], sub: m[3] };
}

/* ---------- 2. 模块注册 ---------- */
const moduleFiles = fs.readdirSync(path.join(ROOT, 'web/modules')).filter((f) => f.endsWith('.js'));
const moduleSrc = new Map(moduleFiles.map((f) => [f, read(`web/modules/${f}`)]));
const moduleKeys = new Set();
for (const [, src] of moduleSrc) {
  for (const m of src.matchAll(/(?:M\.|FNBOX_MODULES\.)([A-Za-z0-9_]+)\s*=/g)) moduleKeys.add(m[1]);
}
const moduleOwner = {};
for (const [file, src] of moduleSrc) {
  for (const m of src.matchAll(/(?:M\.|FNBOX_MODULES\.)([A-Za-z0-9_]+)\s*=/g)) {
    (moduleOwner[m[1]] ||= new Set()).add(file);
  }
}

/* ---------- 3. 静态 HTML 导航 ---------- */
const html = read('web/index.html');
const htmlPages = [...html.matchAll(/data-page="([a-z0-9]+)"/g)].map((m) => m[1]);
eq('index.html data-page 顺序', htmlPages, NAV_PAGES.map((p) => p.id));
const htmlGroups = [...html.matchAll(/data-group="([^"]+)"/g)].map((m) => m[1]);
const expectedGroups = [...new Set(NAV_PAGES.map((p) => p.group).filter(Boolean))];
eq('导航分组顺序', [...new Set(htmlGroups)], expectedGroups);

/* ---------- 4. 路由表 ---------- */
const routeSrc = fs.readdirSync(path.join(ROOT, 'server/routes')).filter((f) => f.endsWith('.js'))
  .map((f) => read(`server/routes/${f}`)).join('\n');
const routes = [...routeSrc.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]);
const routeSet = new Set(routes);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const matchRoute = (raw) => {
  const ref = raw.split('?')[0].replace(/\/+$/, '') || '/';
  if (routeSet.has(ref)) return true;
  if ([...routeSet].some((r) => r.endsWith('/') && ref.startsWith(r))) return true;
  const segs = ref.split('/').filter(Boolean).length;
  return [...routeSet].some((r) => {
    if (r.split('/').filter(Boolean).length !== segs) return false;
    const pattern = r.split('/').map((s) => (s.startsWith(':') ? '[^/]+' : escapeRe(s))).join('/');
    return new RegExp('^' + pattern + '$').test(ref);
  });
};

/* ---------- 5. 逐页核对 ---------- */
const apiByPage = {};
for (const p of NAV_PAGES) {
  const meta = pageMeta[p.id];
  if (!meta) fail.push(`${p.id}: app.js PAGES 缺少页面文案`);
  else if (meta.label !== p.label) fail.push(`${p.id}: PAGES 标签“${meta.label}” != NAV“${p.label}”`);
  if (!moduleKeys.has(p.id)) fail.push(`${p.id}: 没有页面模块注册（FNBOX_MODULES/${p.id}）`);
  const owner = [...(moduleOwner[p.id] || [])].join(',');
  if (!owner) fail.push(`${p.id}: 找不到模块文件`);

  const refs = owner
    ? [...moduleSrc.get(owner).matchAll(/['"](\/api\/[^'"`\s]+)['"]/g)].map((m) => m[1])
    : [];
  const unique = [...new Set(refs.filter((r) => !r.includes('${')))];
  apiByPage[p.id] = unique;
  if (!unique.length) fail.push(`${p.id}: 页面没有任何 /api/ 调用，无法证明功能存在`);
  for (const r of unique) if (!matchRoute(r)) fail.push(`${p.id}: 调用的接口不存在 ${r}`);
}

/* ---------- 6. 路由必须挂载到 server/index.js ---------- */
const indexSrc = read('server/index.js');
for (const file of fs.readdirSync(path.join(ROOT, 'server/routes')).filter((f) => f.endsWith('.js'))) {
  const name = file.replace(/\.js$/, '');
  if (!indexSrc.includes(`routes/${name}`) && !indexSrc.includes(`routes/${name}.js`)) {
    fail.push(`server/routes/${file}: 未在 server/index.js 挂载`);
  }
}

/* ---------- 7. 汇总 ---------- */
if (fail.length) {
  console.error(`✗ 导航功能契约失败 ${fail.length} 项`);
  for (const f of fail) console.error('  - ' + f);
  process.exit(1);
}
console.log(`✓ 导航功能契约通过：${NAV_PAGES.length} 页 / ${moduleFiles.length} 模块 / ${routes.length} 路由`);
for (const p of NAV_PAGES) console.log(`  ${p.id.padEnd(10)} ${p.group.padEnd(8)} api=${apiByPage[p.id].length} ${moduleOwner[p.id] ? [...moduleOwner[p.id]].join(',') : ''}`);
