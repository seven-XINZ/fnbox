#!/usr/bin/env node
/**
 * 发布门禁：docs/progress/INDEX.md 中每个 PENDING-* 必须有 owner / targetVersion / impact / degrade / evidence。
 * 默认 --warn（输出不阻塞），--block 时缺项返回非零。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const block = process.argv.includes('--block');
const warnOnly = process.argv.includes('--warn') || !block;
const idxPath = path.join(ROOT, 'docs/progress/INDEX.md');
const regPath = path.join(ROOT, 'docs/pending.json');
const outPath = path.join(ROOT, 'docs/release-gate-latest.json');

function fail(msg) { console.error('  ✗ ' + msg); }

const registry = JSON.parse(fs.readFileSync(regPath, 'utf8'));
const items = new Map((registry.items || []).map((x) => [x.id, x]));
const lines = fs.readFileSync(idxPath, 'utf8').split('\n');
const tokens = new Set();
for (const line of lines) {
  if (!/^\|\s*T\d/.test(line.trim())) continue;
  for (const m of line.matchAll(/PENDING-[A-Z0-9-]+/g)) tokens.add(m[0]);
}
let bad = 0;
for (const token of tokens) {
  const it = items.get(token);
  if (!it) { fail(`${token} 未在 docs/pending.json 登记`); bad++; continue; }
  for (const k of ['owner', 'targetVersion', 'impact', 'degrade']) {
    if (!String(it[k] || '').trim()) { fail(`${token} 缺少 ${k}`); bad++; }
  }
  if (it.evidence && !fs.existsSync(path.join(ROOT, it.evidence))) { fail(`${token} evidence 不存在：${it.evidence}`); bad++; }
}
const result = {
  at: new Date().toISOString(),
  mode: block ? 'block' : 'warn',
  pending: [...tokens].map((id) => ({ id, ...(items.get(id) || {}) })),
  missingFields: bad,
  pass: bad === 0,
};
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
console.log(`[release-gate] pending=${tokens.size} missing=${bad} mode=${result.mode} ${result.pass ? 'PASS' : 'FAIL'}`);
if (bad && block) process.exitCode = 1;
else if (bad && warnOnly) console.warn('[release-gate] warn 阶段：本次不阻塞');
