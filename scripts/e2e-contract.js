#!/usr/bin/env node
/**
 * T8 2.0 可替代性 E2E：只依赖 HTTP，不点前端。
 * 流程：登录建 Token → 查询 → preview → 错误确认 → 正确确认执行 → 读回 → 审计核对。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-e2e-'));
const dataDir = path.join(tmp, 'var');
const etcDir = path.join(tmp, 'etc');
const filesDir = path.join(tmp, 'files');
const fakeBin = path.join(tmp, 'bin');
fs.mkdirSync(filesDir, { recursive: true });
fs.mkdirSync(fakeBin, { recursive: true });
fs.writeFileSync(path.join(fakeBin, 'docker'), `#!/bin/sh
if [ "$1" = "ps" ]; then
  echo '{"ID":"e2e-web","Names":"e2e-web","Image":"nginx:1.27","State":"running","Status":"Up 1 minute","Ports":"","Labels":"fnbox.managed=1"}'
  exit 0
fi
if [ "$1" = "info" ]; then echo '{"ServerVersion":"fake-1.0","Driver":"overlay2"}'; exit 0; fi
exit 0
`, { mode: 0o755 });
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
async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, PATH: fakeBin + ':' + process.env.PATH, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: dataDir, SS_ETC_DIR: etcDir, SS_AUTH_FILE: path.join(etcDir, 'auth.env'), SS_PATHS_FILE: path.join(etcDir, 'paths.env'), SS_ROOTS: filesDir, SS_SOCKETS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!await wait(`http://127.0.0.1:${port}${BASE}/api/health`)) throw new Error('服务未启动');
  console.log(`[e2e-contract] 端口 ${port}`);
  // P0 负向：公开会话不携带 csrf/角色/nav；认证开启后 /api/session 必须登录。
  const pub0 = await call('GET', '/api/session/public');
  (pub0.status === 200 && !('csrf' in (pub0.data || {})) && !('nav' in (pub0.data || {})) && !('role' in (pub0.data || {})) ? ok : bad)('公开会话不含 csrf/nav/role', 'status=' + pub0.status);
  const created = await call('POST', '/api/auth/accounts', { username: 'e2e-a', password: 'pass1234', role: 'admin' });
  (created.status === 200 ? ok : bad)('创建 admin', 'status=' + created.status);
  const anonSession = await call('GET', '/api/session');
  (anonSession.status === 401 ? ok : bad)('未认证 /api/session 返回 401', 'status=' + anonSession.status);
  const pub1 = await call('GET', '/api/session/public');
  (pub1.status === 200 && !('csrf' in (pub1.data || {})) && !('role' in (pub1.data || {})) ? ok : bad)('认证开启后公开会话仍不含敏感字段', 'status=' + pub1.status);
  const tokFile = path.join(dataDir, 'ai-internal.token');
  const itok = fs.existsSync(tokFile) ? fs.readFileSync(tokFile, 'utf8').trim() : '';
  const internalOk = await call('GET', '/api/session', null, { 'x-fnbox-internal-token': itok });
  (internalOk.status === 200 && internalOk.data?.role === 'admin' && internalOk.data?.csrf === '' ? ok : bad)('ai-internal 一次性令牌可只读', 'status=' + internalOk.status);
  const internalBad = await call('GET', '/api/session', null, { 'x-fnbox-internal-token': 'deadbeef' });
  (internalBad.status === 403 ? ok : bad)('无效 ai-internal 令牌返回 403', 'status=' + internalBad.status);
  const internalWrite = await call('POST', '/api/alerts/test', {}, { 'x-fnbox-internal-token': itok });
  (internalWrite.status === 403 && internalWrite.data?.code === 'EINTERNAL' ? ok : bad)('ai-internal 令牌不能执行写操作', `status=${internalWrite.status} code=${internalWrite.data?.code}`);
  const ready = await call('GET', '/api/readyz');
  const readyText = JSON.stringify(ready.data);
  (ready.status === 200 && !readyText.includes(dataDir) && !readyText.includes(os.hostname()) && !('detail' in (ready.data?.checks?.ws || {})) ? ok : bad)('readyz 公开面已脱敏', `status=${ready.status}`);
  const internalHealth = await call('GET', '/api/health', null, { 'x-fnbox-internal-token': 'deadbeef' });
  (internalHealth.status === 200 ? ok : bad)('无效内部令牌不影响公开健康探活', 'status=' + internalHealth.status);
  const login = await call('POST', '/api/login', { kind: 'account', username: 'e2e-a', password: 'pass1234' });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const csrf = login.data?.csrf;
  (login.status === 200 && csrf ? ok : bad)('登录拿 CSRF', 'status=' + login.status);
  const tokenRes = await call('POST', '/api/access/tokens', { name: 'e2e-token', role: 'admin' }, { Cookie: cookie, 'X-CSRF-Token': csrf });
  const token = tokenRes.data?.data?.token;
  (tokenRes.status === 200 && token ? ok : bad)('签发 API Token', token ? token.slice(0, 12) + '…' : 'no-token');
  const AH = { Authorization: 'Bearer ' + token };
  const tokenId = tokenRes.data?.data?.id;
  const rotated = await call('POST', `/api/access/tokens/${tokenId}/rotate`, {}, AH);
  const newToken = rotated.data?.data?.token;
  (rotated.status === 200 && newToken && newToken !== token ? ok : bad)('Token 轮换返回新明文', rotated.status + ' ' + (newToken ? 'ok' : 'no-token'));
  const oldAfterRotate = await call('GET', '/api/session', null, AH);
  (oldAfterRotate.status === 401 ? ok : bad)('旧 Token 轮换后立即失效', 'status=' + oldAfterRotate.status);
  AH.Authorization = 'Bearer ' + (newToken || token);

  await call('POST', '/api/alerts/test', {}, AH);
  const alertList = await call('GET', '/api/alerts', null, AH);
  const alertId = alertList.data?.events?.[0]?.id;
  const emptyAck = await call('POST', '/api/alerts/ack', {}, AH);
  (emptyAck.status === 400 ? ok : bad)('告警已读必须显式 id/ids/all', 'status=' + emptyAck.status);
  const acked = await call('POST', '/api/alerts/ack', { ids: [alertId] }, AH);
  const alertAfter = await call('GET', '/api/alerts?state=open', null, AH);
  (alertList.status === 200 && alertId && acked.status === 200 && acked.data?.changed >= 1 && alertAfter.data?.events?.find((e) => e.id === alertId)?.read === true ? ok : bad)('告警单条已读与状态筛选', `changed=${acked.data?.changed}`);

  const dockers = await call('GET', '/api/docker?all=1', null, AH);
  (dockers.status === 200 && JSON.stringify(dockers.data || {}).includes('e2e-web') ? ok : bad)('Token 查询 Docker 容器', 'status=' + dockers.status);

  const dlFile = path.join(filesDir, 'e2e-download.bin');
  fs.writeFileSync(dlFile, 'binary-e2e');
  const dl = await call('GET', '/api/v1/files/download?path=' + encodeURIComponent(dlFile), null, AH);
  (dl.status === 200 && String(dl.headers.get('content-type') || '').startsWith('application/octet-stream') && dl.data === 'binary-e2e' ? ok : bad)('v1 二进制下载契约', `status=${dl.status} type=${dl.headers.get('content-type')}`);

  const src = path.join(filesDir, 'e2e-src');
  const dst = path.join(filesDir, 'e2e-dst');
  fs.mkdirSync(path.join(src, 'movies'), { recursive: true });
  fs.writeFileSync(path.join(src, 'movies', 'a.txt'), 'e2e');
  const setRoot = await call('POST', '/api/media/roots', { roots: [src] }, AH);
  (setRoot.status === 200 ? ok : bad)('Token 设置媒体根', 'status=' + setRoot.status);

  const pre = await call('POST', '/api/media/roots/migrate/preview', { from: src, to: dst }, AH);
  const plan = pre.data;
  (pre.status === 200 && plan?.planId && plan?.confirm ? ok : bad)('preview 返回计划与确认词', plan?.confirm || '');
  const wrong = await call('POST', '/api/media/roots/migrate/apply', { planId: plan?.planId, from: src, to: dst, confirm: 'WRONG' }, AH);
  (wrong.status === 400 && !fs.existsSync(dst) ? ok : bad)('错误确认词拒绝且未执行', 'status=' + wrong.status);
  const apply = await call('POST', '/api/media/roots/migrate/apply', { planId: plan?.planId, from: src, to: dst, confirm: plan?.confirm }, AH);
  (apply.status === 200 && apply.data?.applied && fs.existsSync(path.join(dst, 'movies', 'a.txt')) ? ok : bad)('正确确认执行并落盘', 'status=' + apply.status);
  const readback = await call('GET', '/api/media/roots', null, AH);
  (readback.status === 200 && (readback.data?.data?.roots || []).includes(dst) ? ok : bad)('执行后读回媒体根', JSON.stringify(readback.data?.data?.roots || []));

  // 第二组：文件回收站 Procedure（preview → 错误确认 → 执行 → 读回 → 审计）。
  const trashFile = path.join(filesDir, 'e2e-trash.txt');
  fs.writeFileSync(trashFile, 'trash-e2e');
  const fp = await call('POST', '/api/files/delete/preview', { path: trashFile }, AH);
  (fp.status === 200 && fp.data?.planId && fp.data?.confirm === 'TRASH' ? ok : bad)('文件删除 preview 返回计划', fp.data?.planId || 'no-plan');
  const fw = await call('POST', '/api/files/delete/apply', { planId: fp.data?.planId, path: trashFile, confirm: 'WRONG' }, AH);
  (fw.status === 400 && fs.existsSync(trashFile) ? ok : bad)('文件删除错误确认词拒绝', 'status=' + fw.status);
  const fa = await call('POST', '/api/files/delete/apply', { planId: fp.data?.planId, path: trashFile, confirm: 'TRASH' }, AH);
  (fa.status === 200 && fa.data?.applied && !fs.existsSync(trashFile) ? ok : bad)('文件删除正确确认执行', 'status=' + fa.status);
  const ft = await call('GET', '/api/files/trash', null, AH);
  (ft.status === 200 && (ft.data?.items || []).some((x) => x.original === trashFile) ? ok : bad)('回收站读回原路径');

  const audits = await call('GET', '/api/audit?limit=200', null, AH);
  const list = audits.data?.data?.list || [];
  const biz = list.find((a) => a.action === '迁移媒体库目录' && String(a.detail || '').includes(dst));
  const generic = list.find((a) => a.action === 'POST /api/media/roots/migrate/apply' && a.after?.status === 200);
  (biz ? ok : bad)('审计可核对业务明细（动作 + 目标路径）', biz ? biz.id : 'no-record');
  (generic && String(generic.actor || '').startsWith('token:') ? ok : bad)('审计记录 Token 身份', generic?.actor || 'no-actor');
  const fileBiz = list.find((a) => a.action === '文件移入回收站' && String(a.detail || '').includes(trashFile) && a.after?.trashId);
  (fileBiz ? ok : bad)('文件回收站审计带 trashId', fileBiz?.after?.trashId || 'no-record');

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM');
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); } catch {} process.exit(1); });
