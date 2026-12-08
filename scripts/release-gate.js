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
const reasonArg = process.argv.find((x) => x.startsWith('--reason='));
const forceWithReason = process.argv.includes('--force-with-reason') && reasonArg && reasonArg.slice('--reason='.length).trim();
const idxPath = path.join(ROOT, 'docs/progress/INDEX.md');
const progressDir = path.join(ROOT, 'docs/progress');
const regPath = path.join(ROOT, 'docs/pending.json');
const outPath = path.join(ROOT, 'docs/release-gate-latest.json');
const pendingDocPath = path.join(ROOT, 'docs/release-gate-pending.md');

function fail(msg) { console.error('  ✗ ' + msg); }

const registry = JSON.parse(fs.readFileSync(regPath, 'utf8'));
const items = new Map((registry.items || []).map((x) => [x.id, x]));
const progressFiles = fs.existsSync(progressDir) ? fs.readdirSync(progressDir).filter((n) => n.endsWith('.md')) : [];
progressFiles.push(path.relative(progressDir, idxPath));
const tokens = new Set();
for (const name of [...new Set(progressFiles)]) {
  const file = path.join(progressDir, name);
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    // 只认表格状态列里的 PENDING-*，避免把说明文字中的示例当成真实挂起项。
    for (const m of line.matchAll(/\|\s*(PENDING-[A-Z0-9-]+)\s*\|/g)) tokens.add(m[1]);
  }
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
  forced: !!forceWithReason,
  forceReason: forceWithReason || '',
  pass: bad === 0 || !!forceWithReason,
};
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
const rows = result.pending.map((p) => `| ${p.id || ''} | ${p.owner || ''} | ${p.targetVersion || ''} | ${p.impact || ''} | ${p.degrade || ''} | ${p.evidence || ''} |`).join('\n');
const md = [`# 发布挂起项（自动生成）`, '', `生成时间：${result.at}`, `模式：${result.mode}${result.forced ? ` · 豁免：${result.forceReason}` : ''}`, '', `| ID | Owner | 目标版本 | 影响面 | 降级说明 | 证据 |`, `|---|---|---|---|---|---|`, rows || '| — | — | — | 无 | 无 | — |', ''].join('\n');
fs.writeFileSync(pendingDocPath, md);
console.log(`[release-gate] pending=${tokens.size} missing=${bad} mode=${result.mode}${forceWithReason ? ' forced' : ''} ${result.pass ? 'PASS' : 'FAIL'}`);
if (bad && block && !forceWithReason) process.exitCode = 1;
else if (bad && warnOnly) console.warn('[release-gate] warn 阶段：本次不阻塞');
else if (bad && forceWithReason) console.warn(`[release-gate] 已按 --force-with-reason 豁免：${forceWithReason}`);
