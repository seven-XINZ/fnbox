#!/usr/bin/env node
/**
 * 文档完整性检查：确保发布闸门、v1 契约、测试分层与版本号互相对齐。
 * 零依赖；失败返回非零，可直接作为 CI 门禁。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'README.md',
  'CHANGELOG.md',
  'docs/api-v1-contract.md',
  'docs/release-gate-latest.json',
  'release/release-gate-latest.json',
  'test/README.md',
  'test/unit/README.md',
  'test/integration/README.md',
  'test/e2e/README.md',
];

let bad = 0;
for (const rel of required) {
  if (!fs.existsSync(path.join(ROOT, rel))) {
    console.error(`  ✗ 缺少文档：${rel}`);
    bad++;
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const gate = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/release-gate-latest.json'), 'utf8'));
if (gate.schema !== 'fnbox.release-gate.v2') { console.error(`  ✗ gate schema=${gate.schema}`); bad++; }
if (gate.version !== pkg.version) { console.error(`  ✗ gate version=${gate.version} != package ${pkg.version}`); bad++; }
if (!/^[a-f0-9]{16,64}$/.test(String(gate.procedureHash || ''))) { console.error('  ✗ gate.procedureHash 缺失或格式错误'); bad++; }
if (!String(gate.fnosVerifiedVersion || '').trim()) { console.error('  ✗ gate.fnosVerifiedVersion 未记录'); bad++; }
for (const layer of ['unit', 'integration', 'e2e']) {
  if (gate.tests?.[layer]?.status !== 'pass') { console.error(`  ✗ gate.tests.${layer}.status=${gate.tests?.[layer]?.status || 'missing'}`); bad++; }
}
const registryCount = (await import('../server/lib/procedure/registry.js')).listProcedures().length;
if (Number(gate.procedureCount) !== registryCount) { console.error(`  ✗ gate.procedureCount=${gate.procedureCount} != registry ${registryCount}`); bad++; }

console.log(`[docs-check] files=${required.length} bad=${bad} ${bad ? 'FAIL' : 'PASS'}`);
if (bad) process.exitCode = 1;
