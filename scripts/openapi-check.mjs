#!/usr/bin/env node
/**
 * OpenAPI v1 契约静态校验：路径/方法数量、错误码枚举、与内部 /api 路由的映射。
 * 不引入 YAML 依赖，只校验冻结契约的必要结构。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const doc = fs.readFileSync(path.join(ROOT, 'docs/openapi-v1.yaml'), 'utf8');
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };

const lines = doc.split('\n');
const paths = [];
const methods = [];
let current = '';
for (const line of lines) {
  const pm = line.match(/^  (\/api\/v1[^:]*):$/);
  if (pm) { current = pm[1]; paths.push(current); continue; }
  if (current && /^    (get|post|put|delete|patch):/.test(line)) methods.push({ path: current, method: line.trim().split(':')[0] });
}
(paths.length === 17 ? ok : bad)('OpenAPI 四组代表路径 17 条', 'n=' + paths.length);
(methods.length >= 17 ? ok : bad)('OpenAPI 路径方法', 'n=' + methods.length);
(paths.every((p) => p.startsWith('/api/v1/')) ? ok : bad)('全部使用 /api/v1 前缀');
const dup = methods.map((x) => x.path + ':' + x.method).filter((x, i, a) => a.indexOf(x) !== i);
(dup.length === 0 ? ok : bad)('路径方法无重复', dup.join(', '));
const frozen = doc.match(/x-contract-version:\s*([0-9.]+)/);
(frozen && frozen[1] === '1.15.0' ? ok : bad)('契约版本冻结 1.15.0', frozen ? frozen[1] : 'missing');
(doc.includes('x-frozen-fields: true') ? ok : bad)('字段冻结标记');
const codes = doc.match(/    ErrorCode:\n[\s\S]*?      enum:\n([\s\S]*?)\n    Envelope:/);
const enumCodes = codes ? [...codes[1].matchAll(/- ([A-Z_]+)/g)].map((m) => m[1]) : [];
(['UNAUTHORIZED', 'EPERM', 'EINVAL', 'EOPENRESTY', 'EPLANSTALE', 'EJOBCANCELED'].every((c) => enumCodes.includes(c)) ? ok : bad)('稳定错误码枚举', 'n=' + enumCodes.length);

const srcPaths = [];
for (const dir of ['server/routes', 'server/core']) {
  for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(ROOT, dir, f), 'utf8');
    for (const m of text.matchAll(/path:\s*'([^']+)'/g)) srcPaths.push(m[1]);
  }
}
const norm = (p) => p.replace(/\{[^}]+\}/g, ':x').replace(/:([A-Za-z0-9_]+)/g, ':x');
const missing = paths.filter((p) => {
  const internal = '/api' + p.slice('/api/v1'.length);
  return !srcPaths.some((sp) => norm(sp) === norm(internal));
});
(missing.length === 0 ? ok : bad)('文档路径均有内部 /api 路由映射', missing.join(', '));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
