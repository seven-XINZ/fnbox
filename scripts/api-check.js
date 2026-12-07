#!/usr/bin/env node
/**
 * schema 驱动契约检查：
 * 1. openapi.json 必须由当前 routes-manifest.json 生成（sha 一致）。
 * 2. Docker / 文件 / 存储 / Job 四组每条 /api 路由必须有 /api/v1 操作。
 * 3. 冻结响应字段必须同时存在于 OpenAPI schema 与源码 responseKeys，重命名/删除即失败。
 * 4. 错误码枚举必须与源码扫描集合收敛。
 *
 * 用法：
 *   node scripts/api-check.js                 正常检查
 *   node scripts/api-check.js --tamper-check  篡改一个响应字段，必须失败
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CONTRACTS } from './api-contracts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestRaw = fs.readFileSync(path.join(ROOT, 'routes-manifest.json'), 'utf8');
const manifest = JSON.parse(manifestRaw);
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'openapi.json'), 'utf8'));
const CORE = ['Docker', 'Files', 'Storage', 'Jobs'];
const EXTRA_CODES = new Set(['UNAUTHORIZED', 'NOT_FOUND', 'CSRF']);

function validate(candidate) {
  const errors = [];
  const expect = (cond, message) => { if (!cond) errors.push(message); };
  const sha = crypto.createHash('sha256').update(manifestRaw).digest('hex');
  expect(candidate.info?.['x-manifest-sha256'] === sha, 'openapi.json 不是当前 routes-manifest.json 生成的（请运行 node scripts/build-openapi.js）');
  expect(candidate.info?.['x-contract-version'] === '1.16.0', '契约版本必须为 1.16.0');
  expect(candidate['x-core-route-count'] === manifest.v1RouteCount, `核心路由计数漂移：spec=${candidate['x-core-route-count']} manifest=${manifest.v1RouteCount}`);

  const manifestKeys = new Set(manifest.routes.filter((r) => CORE.includes(r.group)).map((r) => `${r.method} ${r.v1Path}`));
  const specKeys = new Set();
  for (const [p, item] of Object.entries(candidate.paths || {})) {
    for (const m of ['get', 'post', 'put', 'delete', 'patch']) {
      if (item[m]) specKeys.add(`${m.toUpperCase()} ${p}`);
    }
  }
  for (const key of manifestKeys) expect(specKeys.has(key), `四组路由未覆盖：${key}`);
  for (const key of specKeys) expect(manifestKeys.has(key), `OpenAPI 存在 manifest 外的四组操作：${key}`);

  const ids = [];
  for (const [p, item] of Object.entries(candidate.paths || {})) {
    for (const m of ['get', 'post', 'put', 'delete', 'patch']) {
      if (item[m]) ids.push(item[m].operationId);
    }
  }
  expect(new Set(ids).size === ids.length, 'operationId 存在重复');

  const enumList = candidate.components?.schemas?.ErrorCode?.enum || [];
  const expectedCodes = new Set([...manifest.errorCodes, ...EXTRA_CODES]);
  const gotCodes = new Set(enumList);
  for (const code of expectedCodes) expect(gotCodes.has(code), `错误码未收敛到 schema：${code}`);
  for (const code of gotCodes) expect(expectedCodes.has(code), `schema 出现源码未定义的错误码：${code}`);

  const routeMap = new Map(manifest.routes.map((r) => [`${r.method} ${r.path}`, r]));
  for (const [key, contract] of Object.entries(CONTRACTS)) {
    const route = routeMap.get(key);
    expect(Boolean(route), `契约路由在 manifest 中不存在：${key}`);
    if (!route) continue;
    const op = candidate.paths?.[route.v1Path]?.[route.method.toLowerCase()];
    expect(Boolean(op), `契约路由缺少 OpenAPI 操作：${key}`);
    if (!op) continue;
    const props = Object.keys(op.responses?.['200']?.content?.['application/json']?.schema?.properties || {}).sort();
    const fields = [...contract.fields].sort();
    expect(JSON.stringify(props) === JSON.stringify(fields), `响应 schema 字段漂移：${key}\n  schema=${props.join(',')}\n  contract=${fields.join(',')}`);
    const manifestFields = [...route.responseKeys].sort();
    if (route.responseDynamic) {
      for (const f of fields) expect(manifestFields.includes(f), `源码不再返回响应字段：${key} · ${f}`);
    } else {
      expect(JSON.stringify(manifestFields) === JSON.stringify(fields), `源码响应字段漂移：${key}\n  source=${manifestFields.join(',')}\n  contract=${fields.join(',')}`);
    }
  }
  return errors;
}

const errors = validate(spec);
if (process.argv.includes('--tamper-check')) {
  console.log('== 基线 ==');
  if (errors.length) {
    for (const e of errors) console.log('  ✗ ' + e);
    console.error('基线未通过，无法做反断言');
    process.exit(1);
  }
  console.log(`  ✓ 基线通过（${Object.keys(spec.paths).length} paths）`);
  const mutated = JSON.parse(JSON.stringify(spec));
  const key = 'GET /api/docker';
  const route = manifest.routes.find((r) => `${r.method} ${r.path}` === key);
  const target = mutated.paths[route.v1Path].get.responses['200'].content['application/json'].schema;
  delete target.properties.containers;
  const tampered = validate(mutated);
  console.log('== 反断言：删除响应字段 containers ==');
  if (!tampered.length) {
    console.error('  ✗ 篡改后 api-check 仍然通过，反断言失败');
    process.exit(1);
  }
  console.log('  ✓ 篡改后失败，符合预期：' + tampered[0]);
  process.exit(0);
}

let pass = 0;
for (const e of errors) console.log('  ✗ ' + e);
pass = errors.length ? 0 : 1;
if (pass) {
  console.log(`  ✓ 四组 ${manifest.v1RouteCount} 条操作 100% 覆盖`);
  console.log(`  ✓ ${Object.keys(CONTRACTS).length} 条冻结契约字段一致`);
  console.log(`  ✓ ${manifest.errorCodes.length + EXTRA_CODES.size} 个错误码收敛`);
}
console.log(`\n结果：${pass ? '通过' : errors.length + ' 项失败'}`);
process.exit(pass ? 0 : 1);
