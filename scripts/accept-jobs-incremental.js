#!/usr/bin/env node
/** Job 增量日志与阶段进度：since 游标不重复不丢行，phase 可读。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as jobs from '../server/core/jobs.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-jobs-inc-'));
jobs.configure({ dataDir: dir, onFailure: () => {} });
const job = jobs.run({
  type: 'accept.incremental', title: '增量日志验收', resourceKey: 'accept:jobs',
  runner: async ({ progress, log }) => {
    progress(1, 3, '阶段', '准备');
    for (let i = 1; i <= 5; i++) { log('line-' + i); progress(i, 5, '行'); }
    progress(3, 3, '阶段', '完成');
    return { ok: true };
  },
});
await new Promise((r) => setTimeout(r, 400));
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };
const a = jobs.logSince(job.id, 0);
(a.lines.length === 5 && a.lines[0].line === 'line-1' && a.next === 5 ? ok : bad)('since=0 返回全部 5 行', JSON.stringify(a.lines.map((x) => x.line)));
const b = jobs.logSince(job.id, 3);
(b.lines.length === 2 && b.lines[0].line === 'line-4' && b.next === 5 ? ok : bad)('since=3 只返回新增 2 行', JSON.stringify(b.lines.map((x) => x.line)));
const got = jobs.get(job.id);
(got.phase === '完成' && got.progress.current === 3 ? ok : bad)('阶段进度可读', `${got.phase}/${got.progress.current}`);
(got.logSeq === 5 && got.logStart === 0 ? ok : bad)('日志序号稳定', `seq=${got.logSeq}`);
console.log(`\n[accept-jobs-incremental] ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
