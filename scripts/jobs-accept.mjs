#!/usr/bin/env node
/** Job 验收：完成、幂等、取消、同 resourceKey 排队。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-jobs-'));
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };
function freePort() { return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }
async function wait(url, tries = 60) { for (let i = 0; i < tries; i++) { try { if ((await fetch(url)).ok) return true; } catch {} await new Promise((r) => setTimeout(r, 150)); } return false; }
let port, child;
async function call(method, p, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let data = null; const text = await res.text(); try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: res.status, data, headers: res.headers };
}
async function pollJob(id, headers, want, ms = 8000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const r = await call('GET', `/api/jobs/${id}`, null, headers);
    if (r.data?.data?.job?.state === want) return r.data.data.job;
    await new Promise((x) => setTimeout(x, 120));
  }
  return null;
}
async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], { env: { ...process.env, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: path.join(tmp, 'var'), SS_ETC_DIR: path.join(tmp, 'etc'), SS_AUTH_FILE: path.join(tmp, 'etc/auth.env'), SS_PATHS_FILE: path.join(tmp, 'etc/paths.env'), SS_ROOTS: path.join(tmp, 'files'), SS_SOCKETS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!await wait(`http://127.0.0.1:${port}${BASE}/api/health`)) throw new Error('服务未启动');
  console.log(`[jobs-accept] 端口 ${port}`);
  const first = await call('POST', '/api/auth/accounts', { username: 'jobs-a', password: 'pass1234', role: 'admin' });
  (first.status === 200 ? ok : bad)('创建 admin 账号');
  const login = await call('POST', '/api/login', { kind: 'account', username: 'jobs-a', password: 'pass1234' });
  const H = { Cookie: (login.headers.get('set-cookie') || '').split(';')[0], 'X-CSRF-Token': login.data.csrf };

  const a = await call('POST', '/api/jobs', { title: 'jobs-complete', durationMs: 150, idemKey: 'jobs-idem-1' }, H);
  (a.status === 200 && a.data?.data?.job?.id ? ok : bad)('创建短任务', JSON.stringify(a.data).slice(0, 120));
  const done = await pollJob(a.data?.data?.job?.id, H, 'succeeded');
  (done && done.logTail?.length >= 0 ? ok : bad)('任务完成', done ? done.state : 'timeout');
  const again = await call('POST', '/api/jobs', { title: 'jobs-complete-2', durationMs: 150, idemKey: 'jobs-idem-1' }, H);
  (again.status === 200 && again.data?.data?.job?.id === a.data?.data?.job?.id && again.data?.data?.job?.deduped === true ? ok : bad)('idemKey 去重返回同一任务', JSON.stringify(again.data?.data?.job || {}).slice(0, 120));

  const c = await call('POST', '/api/jobs', { title: 'jobs-cancel', durationMs: 5000 }, H);
  const cid = c.data?.data?.job?.id;
  const cancel = await call('POST', `/api/jobs/${cid}/cancel`, {}, H);
  const canceled = await pollJob(cid, H, 'canceled', 3000);
  (cancel.status === 200 && canceled && canceled.errCode === 'EJOBCANCELED' ? ok : bad)('取消任务进入 canceled', canceled ? canceled.errCode : 'timeout');

  const q1 = await call('POST', '/api/jobs', { title: 'jobs-resource-1', durationMs: 1200, resourceKey: 'jobs-res' }, H);
  const q2 = await call('POST', '/api/jobs', { title: 'jobs-resource-2', durationMs: 1200, resourceKey: 'jobs-res' }, H);
  const q2job = await call('GET', `/api/jobs/${q2.data?.data?.job?.id}`, null, H);
  (q2job.data?.data?.job?.state === 'queued' ? ok : bad)('同 resourceKey 第二个任务排队', q2job.data?.data?.job?.state || '?');
  await call('POST', `/api/jobs/${q1.data?.data?.job?.id}/cancel`, {}, H);
  await call('POST', `/api/jobs/${q2.data?.data?.job?.id}/cancel`, {}, H);

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM');
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); } catch {} process.exit(1); });
