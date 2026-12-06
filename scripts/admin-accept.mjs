#!/usr/bin/env node
/** 1.8.0 治理验收 12 条。用法：node scripts/admin-accept.mjs --host http://127.0.0.1:8621 --token fbx_xxx */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const args = process.argv.slice(2);
function arg(n, d = '') { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; }
const HOST = arg('host', 'http://127.0.0.1:8621').replace(/\/$/, '');
const BASE = arg('base', '/app/fnbox');
const TOKEN = arg('token', process.env.FNBOX_TOKEN || '');
const H = TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {};
let pass = 0, fail = 0;
function ok(n, d = '') { pass++; console.log(`  ✓ ${n}${d ? '  ' + d : ''}`); }
function bad(n, d = '') { fail++; console.log(`  ✗ ${n}${d ? '  ' + d : ''}`); }
async function call(method, p, body) {
  const r = await fetch(HOST + BASE + p, { method, headers: { ...H, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  return { status: r.status, body: j, data: j.data ?? j };
}
(async () => {
  const jobs = [];
  for (let i = 0; i < 5; i++) jobs.push(await call('POST', '/api/jobs', { type: 'demo', title: 'accept ' + i, durationMs: 1200 }));
  await new Promise((r) => setTimeout(r, 350));
  const list = await call('GET', '/api/jobs');
  (list.status === 200 && list.data.running <= 3 && list.data.queued >= 1 ? ok : bad)('并发上限 3 + 排队', `running=${list.data.running} queued=${list.data.queued}`);
  const first = jobs[0]?.data?.job?.id;
  const cancel = await call('POST', `/api/jobs/${first}/cancel`, {});
  await new Promise((r) => setTimeout(r, 700));
  const st = await call('GET', `/api/jobs/${first}`);
  (cancel.status === 200 && st.data.job?.state === 'canceled' ? ok : bad)('取消 3s 内终态', st.data.job?.state || '');
  const matrix = await call('GET', '/api/services/matrix');
  (matrix.status === 200 && Array.isArray(matrix.data.list) ? ok : bad)('端口矩阵', 'n=' + (matrix.data.list || []).length);
  const denied = await call('POST', '/api/services/evil/action', { action: 'restart', confirm: 'RESTART evil' });
  (denied.status === 403 && denied.body.code === 'EMAFTERWHITELIST' ? ok : bad)('白名单外拒绝', denied.body.code);
  const backup = await call('GET', '/api/backupv2/targets');
  (backup.status === 200 && (backup.data.parts || []).length >= 2 ? ok : bad)('备份分级枚举', 'parts=' + (backup.data.parts || []).length);
  const audit = await call('GET', '/api/audit?limit=20');
  const item = (audit.data.list || [])[0];
  (audit.status === 200 && item && 'before' in item && 'after' in item && 'who' in item ? ok : bad)('审计字段完整', 'n=' + (audit.data.list || []).length);
  const tpl = await call('POST', '/api/notify/test', { title: 'accept' });
  (tpl.status === 200 || tpl.status === 400 ? ok : bad)('通知测试接口可达', tpl.status);
  const trend = await call('GET', '/api/health/trend');
  (trend.status === 200 && Array.isArray(trend.data.samples) ? ok : bad)('健康趋势', 'samples=' + (trend.data.samples || []).length);
  const roles = await call('GET', '/api/access/roles');
  const sessions = await call('GET', '/api/access/sessions');
  (roles.status === 200 && sessions.status === 200 ? ok : bad)('角色/会话可读', 'sessions=' + (sessions.data.sessions || []).length);
  const catchup = await call('POST', '/api/schedules/nope/catchup', {});
  (catchup.status === 404 && catchup.body.code === 'ENOTFOUND' ? ok : bad)('cron 补跑不存在明确报错', catchup.body.code);
  const webGrep = execFileSync('sh', ['-c', "grep -rn setInterval web/ | wc -l"], { cwd: process.cwd(), encoding: 'utf8' }).trim();
  (webGrep === '0' ? ok : bad)('web setInterval 为 0', webGrep);
  const navCount = (fs.readFileSync('web/index.html', 'utf8').match(/nav-group/g) || []).length;
  (navCount <= 5 ? ok : bad)('导航 ≤ 5 组', 'n=' + navCount);
  console.log(`\n治理验收：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
