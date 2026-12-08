#!/usr/bin/env node
/**
 * 三角色 RBAC 验收：创建本地 viewer/operator/admin，登录后跑代表性读写矩阵。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-rbac-'));
const dataDir = path.join(tmp, 'var');
const etcDir = path.join(tmp, 'etc');
const filesDir = path.join(tmp, 'files');
fs.mkdirSync(filesDir, { recursive: true });
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };

function freePort() { return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }
async function wait(url, tries = 60) { for (let i = 0; i < tries; i++) { try { if ((await fetch(url)).ok) return true; } catch {} await new Promise((r) => setTimeout(r, 150)); } return false; }

let port, child;
async function call(method, p, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null; const text = await res.text(); try { data = JSON.parse(text); } catch { data = text.slice(0, 120); }
  return { status: res.status, data, headers: res.headers };
}
async function login(username, password) {
  const r = await call('POST', '/api/login', { kind: 'account', username, password });
  if (r.status !== 200) throw new Error('登录失败: ' + JSON.stringify(r.data));
  const cookie = r.headers.get('set-cookie') || '';
  return { cookie: cookie.split(';')[0], csrf: r.data.csrf, role: r.data.role };
}

async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: dataDir, SS_ETC_DIR: etcDir, SS_AUTH_FILE: path.join(etcDir, 'auth.env'), SS_PATHS_FILE: path.join(etcDir, 'paths.env'), SS_ROOTS: filesDir, SS_SOCKETS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!await wait(`http://127.0.0.1:${port}${BASE}/api/health`)) throw new Error('服务未启动');
  console.log(`[rbac-accept] 端口 ${port}`);

  const first = await call('POST', '/api/auth/accounts', { username: 'rbac-a', password: 'pass1234', role: 'admin' });
  (first.status === 200 ? ok : bad)('创建 admin 账号', first.status === 200 ? '' : JSON.stringify(first.data).slice(0, 120));
  const admin = await login('rbac-a', 'pass1234');
  for (const [name, role] of [['v', 'viewer'], ['o', 'operator']]) {
    const r = await call('POST', '/api/auth/accounts', { username: `rbac-${name}`, password: 'pass1234', role }, { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf });
    if (r.status === 200) ok(`创建 ${role} 账号`); else bad(`创建 ${role} 账号`, JSON.stringify(r.data).slice(0, 120));
  }

  const viewer = await login('rbac-v', 'pass1234');
  const operator = await login('rbac-o', 'pass1234');

  const H = (s) => ({ Cookie: s.cookie, 'X-CSRF-Token': s.csrf });
  const anon = await call('GET', '/api/dashboard');
  (anon.status === 401 ? ok : bad)('匿名读取被拒绝（401）', 'status=' + anon.status);

  const vDash = await call('GET', '/api/dashboard', null, H(viewer));
  (vDash.status === 200 ? ok : bad)('viewer 读仪表盘', 'status=' + vDash.status);
  const vUsers = await call('GET', '/api/users', null, H(viewer));
  (vUsers.status === 403 ? ok : bad)('viewer 读用户页被拒绝', 'status=' + vUsers.status);
  const vSet = await call('GET', '/api/settings', null, H(viewer));
  (vSet.status === 403 ? ok : bad)('viewer 读设置被拒绝', 'status=' + vSet.status);
  const vWrite = await call('POST', '/api/tasks', { name: 'v', expr: '* * * * *', command: 'true' }, H(viewer));
  (vWrite.status === 403 ? ok : bad)('viewer 写任务被拒绝', 'status=' + vWrite.status);

  const oAudit = await call('GET', '/api/audit', null, H(operator));
  (oAudit.status === 200 ? ok : bad)('operator 读审计', 'status=' + oAudit.status);
  const oUsers = await call('GET', '/api/users', null, H(operator));
  (oUsers.status === 403 ? ok : bad)('operator 读用户页被拒绝', 'status=' + oUsers.status);
  const oSet = await call('POST', '/api/settings', { refreshSec: 3 }, H(operator));
  (oSet.status === 403 ? ok : bad)('operator 改设置被拒绝', 'status=' + oSet.status);
  const oTask = await call('POST', '/api/tasks', { name: 'rbac-o', expr: '* * * * *', command: 'true' }, H(operator));
  (oTask.status === 200 ? ok : bad)('operator 创建任务', 'status=' + oTask.status);
  const oDel = await call('POST', '/api/docker/not-exist/remove', {}, H(operator));
  (oDel.status === 403 ? ok : bad)('operator DELETE 被拒绝', 'status=' + oDel.status);

  const aUsers = await call('GET', '/api/users', null, H(admin));
  (aUsers.status === 200 ? ok : bad)('admin 读用户页', 'status=' + aUsers.status);
  const aSet = await call('POST', '/api/settings', { refreshSec: 3 }, H(admin));
  (aSet.status === 200 ? ok : bad)('admin 改设置', 'status=' + aSet.status);
  if (oTask.data?.task?.id) await call('DELETE', `/api/tasks/${oTask.data.task.id}`, null, H(admin));

  const vNav = await call('GET', '/api/nav', null, H(viewer));
  const oNav = await call('GET', '/api/nav', null, H(operator));
  const aNav = await call('GET', '/api/nav', null, H(admin));
  (vNav.data?.nav?.length === 16 ? ok : bad)('viewer 导航 16 项', 'n=' + (vNav.data?.nav || []).length);
  (oNav.data?.nav?.length === 18 ? ok : bad)('operator 导航 18 项', 'n=' + (oNav.data?.nav || []).length);
  (aNav.data?.nav?.length === 23 ? ok : bad)('admin 导航 23 项', 'n=' + (aNav.data?.nav || []).length);

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM');
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); } catch {} process.exit(1); });
