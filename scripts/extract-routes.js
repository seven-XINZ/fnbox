#!/usr/bin/env node
/**
 * 从 server/index.js 的模块清单与各 routes 模块生成 routes-manifest.json。
 * 唯一事实源：不维护手写路由表；新增/删除路由后重跑本脚本。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { permFor, PUBLIC_PATHS } from '../server/core/perms.js';
import { ERROR_CODES } from '../server/core/errors.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = fs.readFileSync(path.join(ROOT, 'server/index.js'), 'utf8');
const GROUPS = {
  docker: 'Docker',
  files: 'Files',
  storage: 'Storage',
  jobs: 'Jobs',
};

function topLevelKeys(block) {
  const keys = new Set();
  let depth = 0;
  let quote = '';
  let escape = false;
  let expectKey = false;
  for (let i = 0; i < block.length; i++) {
    const ch = block[i];
    if (quote) {
      if (escape) { escape = false; continue; }
      if (ch === '\\') { escape = true; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') {
      depth++;
      if (depth === 1) expectKey = true;
      continue;
    }
    if (ch === '}') { depth--; continue; }
    if (depth !== 1) continue;
    if (ch === ',') { expectKey = true; continue; }
    if (!expectKey) continue;
    if (ch === '.') { expectKey = false; continue; }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < block.length && /[A-Za-z0-9_$]/.test(block[j])) j++;
      const name = block.slice(i, j);
      while (j < block.length && /\s/.test(block[j])) j++;
      if (block[j] === ':' || block[j] === ',' || block[j] === '}') keys.add(name);
      expectKey = false;
      i = j - 1;
    }
  }
  return [...keys];
}

function responseShape(text, start, end) {
  const segment = text.slice(start, end);
  const variants = [];
  let dynamic = false;
  const re = /ctx\.json\(\s*res\s*,\s*\{/g;
  for (const match of segment.matchAll(re)) {
    const braceAt = match.index + match[0].lastIndexOf('{');
    let depth = 0;
    let quote = '';
    let escape = false;
    let close = -1;
    for (let i = braceAt; i < segment.length; i++) {
      const ch = segment[i];
      if (quote) {
        if (escape) { escape = false; continue; }
        if (ch === '\\') { escape = true; continue; }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { close = i; break; } }
    }
    if (close > 0) {
      const keys = topLevelKeys(segment.slice(braceAt, close + 1));
      variants.push(keys);
      if (segment.slice(braceAt, close).includes('...')) dynamic = true;
    }
  }
  if (!variants.length) dynamic = true;
  const responseKeys = [...new Set(variants.flat())].sort();
  return { responseKeys, responseVariants: variants, responseDynamic: dynamic };
}

async function main() {
  const imports = [...INDEX.matchAll(/import\s+(\w+Routes)\s+from\s+'\.\/routes\/([\w-]+)\.js'/g)]
    .map(([, varName, file]) => ({ varName, file }));
  const modules = [];
  for (const item of imports) {
    const mod = await import(path.join(ROOT, 'server/routes', item.file + '.js'));
    modules.push({ ...item, routes: mod.default({}) });
  }

  const routes = [];
  const errorCodes = new Set(Object.keys(ERROR_CODES));
  for (const dir of ['server/routes', 'server/core', 'server/lib']) {
    for (const file of fs.readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith('.js'))) {
      const text = fs.readFileSync(path.join(ROOT, dir, file), 'utf8');
      for (const code of text.matchAll(/code:\s*'([A-Z][A-Z0-9_]*)'/g)) errorCodes.add(code[1]);
      for (const code of text.matchAll(/fail\('([A-Z][A-Z0-9_]*)'/g)) errorCodes.add(code[1]);
    }
  }
  for (const item of modules) {
    const src = fs.readFileSync(path.join(ROOT, 'server/routes', item.file + '.js'), 'utf8');
    for (const code of src.matchAll(/code:\s*'([A-Z][A-Z0-9_]*)'/g)) errorCodes.add(code[1]);
    for (const code of src.matchAll(/fail\('([A-Z][A-Z0-9_]*)'/g)) errorCodes.add(code[1]);
    const starts = [...src.matchAll(/^(\s*)\{\s*(?:\n\s*)?method: '([^']+)',\s*(?:\n\s*)?path: '([^']+)',/gm)];
    for (let i = 0; i < starts.length; i++) {
      const m = starts[i];
      const start = m.index;
      const end = i + 1 < starts.length ? starts[i + 1].index : src.length;
      const method = m[2].toUpperCase();
      const routePath = m[3];
      const shape = responseShape(src, start, end);
      const perm = permFor(method, routePath);
      if (!perm) throw new Error(`[routes-manifest] 路由未声明权限: ${method} ${routePath}`);
      const params = [...routePath.matchAll(/:([A-Za-z0-9_]+)/g)].map((x) => x[1]);
      routes.push({
        module: item.file,
        group: GROUPS[item.file] || item.file,
        method,
        path: routePath,
        v1Path: '/api/v1' + routePath.slice('/api'.length).replace(/:([A-Za-z0-9_]+)/g, '{$1}'),
        perm,
        public: PUBLIC_PATHS.includes(routePath),
        write: !['GET', 'HEAD', 'OPTIONS'].includes(method),
        params,
        ...shape,
      });
    }
  }

  const groups = {};
  for (const [file, label] of Object.entries(GROUPS)) {
    groups[label] = routes.filter((r) => r.module === file);
  }
  const payload = {
    generator: 'scripts/extract-routes.js',
    source: 'server/index.js route imports',
    routeCount: routes.length,
    v1RouteCount: routes.filter((r) => GROUPS[r.module]).length,
    groups,
    errorCodes: [...errorCodes].sort(),
    routes,
  };
  const out = path.join(ROOT, 'routes-manifest.json');
  fs.writeFileSync(out, JSON.stringify(payload, null, 2) + '\n');
  console.log(`[routes-manifest] ${routes.length} routes, v1 core ${payload.v1RouteCount} -> ${path.relative(ROOT, out)}`);
  for (const [name, list] of Object.entries(groups)) console.log(`  ${name}: ${list.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
