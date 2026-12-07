#!/usr/bin/env node
/**
 * Procedure 验收：站点配置应用（preview → 一次性确认 → 校验/回滚）与媒体目录迁移。
 * 使用伪 docker 仅模拟 OpenResty 容器的 -t/reload，不触碰真实 Docker。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-procedure-'));
const dataDir = path.join(tmp, 'var');
const etcDir = path.join(tmp, 'etc');
const filesDir = path.join(tmp, 'files');
const fakeBin = path.join(tmp, 'bin');
fs.mkdirSync(filesDir, { recursive: true });
fs.mkdirSync(fakeBin, { recursive: true });
fs.writeFileSync(path.join(fakeBin, 'docker'), `#!/bin/sh
if [ -f "$FAKE_FAIL" ] && [ "$1" = "exec" ]; then echo 'nginx: [emerg] fake failure' >&2; exit 1; fi
if [ "$1" = "inspect" ] && [ "$2" = "proc-rebuild" ]; then
  echo '{"Id":"proc-rebuild","Name":"/proc-rebuild","Config":{"Image":"nginx:1.27","Labels":{"fnbox.managed":"1"},"Env":["SECRET=abc"],"Cmd":[],"Entrypoint":[],"ExposedPorts":{}},"HostConfig":{"RestartPolicy":{"Name":"no","MaximumRetryCount":0},"NetworkMode":"bridge","Binds":[],"PortBindings":{},"NanoCpus":0,"Memory":0},"NetworkSettings":{"Ports":{},"Networks":{"bridge":{}}},"Mounts":[],"State":{"Status":"running","Running":true,"Paused":false}}'
  exit 0
fi
if [ "$1" = "ps" ]; then
  echo '{"ID":"fake","Names":"fnbox-openresty","Image":"openresty/openresty:alpine","State":"Up 1 minute","Status":"Up 1 minute","Ports":"","Labels":"","CreatedAt":""}'
  exit 0
fi
if [ "$1" = "exec" ]; then exit 0; fi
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
async function login(username, password) {
  const r = await call('POST', '/api/login', { kind: 'account', username, password });
  if (r.status !== 200) throw new Error('登录失败: ' + JSON.stringify(r.data));
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { cookie, csrf: r.data.csrf };
}
async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, PATH: fakeBin + ':' + process.env.PATH, FAKE_FAIL: path.join(tmp, 'nginx-fail'), SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: dataDir, SS_ETC_DIR: etcDir, SS_AUTH_FILE: path.join(etcDir, 'auth.env'), SS_PATHS_FILE: path.join(etcDir, 'paths.env'), SS_ROOTS: filesDir, SS_SOCKETS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!await wait(`http://127.0.0.1:${port}${BASE}/api/health`)) throw new Error('服务未启动');
  console.log(`[procedure-accept] 端口 ${port}`);
  const first = await call('POST', '/api/auth/accounts', { username: 'proc-a', password: 'pass1234', role: 'admin' });
  (first.status === 200 ? ok : bad)('创建 admin 账号', first.status === 200 ? '' : JSON.stringify(first.data).slice(0, 120));
  const admin = await login('proc-a', 'pass1234');
  const H = { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf };

  /* Docker 重建 Procedure：跳过确认词必须拒绝并落审计 */
  const rbp = await call('POST', '/api/docker/proc-rebuild/rebuild/preview', { image: 'nginx:1.27' }, H);
  (rbp.status === 200 && rbp.data?.planId && rbp.data?.confirm === 'REBUILD_CONTAINER' ? ok : bad)('Docker 重建预演生成计划', rbp.data?.planId || ('status=' + rbp.status));
  const rbSkip = await call('POST', '/api/docker/proc-rebuild/rebuild', { planId: rbp.data?.planId }, H);
  (rbSkip.status === 400 && rbSkip.data?.code === 'EPERM' && rbSkip.data?.planId === rbp.data?.planId ? ok : bad)('Docker 重建跳过确认词被拒', JSON.stringify(rbSkip.data).slice(0, 140));
  const au = await call('GET', '/api/audit?action=' + encodeURIComponent('重建容器失败') + '&limit=20', null, H);
  const hit = (au.data?.data?.list || []).find((x) => x.after?.planId === rbp.data?.planId && x.after?.code === 'EPERM' && x.result === 'failed');
  (hit && hit.danger === true ? ok : bad)('拒绝执行写入失败审计', hit ? 'planId=' + hit.after.planId : 'no-record');

  /* 媒体根迁移 */
  const src = path.join(filesDir, 'media-src');
  const dst = path.join(filesDir, 'media-dst');
  fs.mkdirSync(path.join(src, 'movies', 'a'), { recursive: true });
  fs.writeFileSync(path.join(src, 'movies', 'a', 'one.txt'), 'one');
  fs.writeFileSync(path.join(src, 'root.txt'), 'root');
  const setRoots = await call('POST', '/api/media/roots', { roots: [src] }, H);
  (setRoots.status === 200 ? ok : bad)('保存媒体根', 'status=' + setRoots.status);
  const pre = await call('POST', '/api/media/roots/migrate/preview', { from: src, to: dst }, H);
  (pre.status === 200 && pre.data?.planId && pre.data.confirm === 'MIGRATE media-src' ? ok : bad)('迁移预演生成计划与确认词', JSON.stringify(pre.data).slice(0, 160));
  const wrong = await call('POST', '/api/media/roots/migrate/apply', { planId: pre.data?.planId, from: src, to: dst, confirm: 'yes' }, H);
  (wrong.status === 400 ? ok : bad)('错误确认词被拒绝', 'status=' + wrong.status);
  // 错误确认词不消耗计划，可重新提交正确确认词
  const apply = await call('POST', '/api/media/roots/migrate/apply', { planId: pre.data?.planId, from: src, to: dst, confirm: pre.data?.confirm }, H);
  (apply.status === 200 && apply.data?.applied && !fs.existsSync(src) && fs.existsSync(path.join(dst, 'movies', 'a', 'one.txt')) ? ok : bad)('同盘迁移 rename 并校验', JSON.stringify(apply.data).slice(0, 160));
  const roots = await call('GET', '/api/media/roots', null, H);
  (roots.data?.data?.roots?.[0] === dst ? ok : bad)('媒体根设置跟随迁移', JSON.stringify(roots.data?.data?.roots));
  const replay = await call('POST', '/api/media/roots/migrate/apply', { planId: pre.data?.planId, from: src, to: dst, confirm: pre.data?.confirm }, H);
  (replay.status === 404 || replay.status === 409 || (replay.status === 503 && replay.data?.code === 'EDISK_OFFLINE') ? ok : bad)('计划不可重复执行（源目录已迁移按磁盘离线拒绝）', 'status=' + replay.status + ' code=' + (replay.data?.code || ''));

  /* 站点配置应用 */
  const siteRoot = path.join(filesDir, 'site-root');
  fs.mkdirSync(siteRoot, { recursive: true });
  const site = await call('POST', '/api/ops/sites', { name: 'Proc Site', code: 'proc-site', domains: ['proc.example.com'], mode: 'static', root: siteRoot }, H);
  (site.status === 200 ? ok : bad)('创建静态站点', 'status=' + site.status);
  const siteId = site.data?.site?.id;
  const sp = await call('POST', `/api/ops/sites/${siteId}/apply/preview`, {}, H);
  (sp.status === 200 && sp.data?.runtime === true && sp.data?.planId && sp.data.confirm === 'APPLY proc-site' ? ok : bad)('站点应用预演（OpenResty 可用）', JSON.stringify(sp.data).slice(0, 160));
  // 修改站点使计划过期
  const put = await call('PUT', `/api/ops/sites/${siteId}`, { domains: ['changed.example.com'] }, H);
  (put.status === 200 ? ok : bad)('更新站点域名', 'status=' + put.status);
  const stale = await call('POST', `/api/ops/sites/${siteId}/apply`, { planId: sp.data?.planId, confirm: sp.data?.confirm }, H);
  (stale.status === 409 && (stale.data?.code === 'EPLANSTALE' || stale.data?.code === 'EPLAN') ? ok : bad)('站点改动使旧计划失效', JSON.stringify(stale.data).slice(0, 120));
  const sp2 = await call('POST', `/api/ops/sites/${siteId}/apply/preview`, {}, H);
  const ap = await call('POST', `/api/ops/sites/${siteId}/apply`, { planId: sp2.data?.planId, confirm: sp2.data?.confirm }, H);
  (ap.status === 200 && ap.data?.applied && ap.data?.readback?.exists && ap.data?.reload?.ok && fs.existsSync(ap.data.backup?.[0] || '') ? ok : bad)('站点配置应用并读回 + 备份', JSON.stringify(ap.data).slice(0, 180));
  const replaySite = await call('POST', `/api/ops/sites/${siteId}/apply`, { planId: sp2.data?.planId, confirm: sp2.data?.confirm }, H);
  (replaySite.status === 409 ? ok : bad)('站点计划不可重复执行', 'status=' + replaySite.status);

  /* 校验失败回滚 */
  const site2 = await call('POST', '/api/ops/sites', { name: 'Rollback Site', code: 'rollback-site', domains: ['rollback.example.com'], mode: 'static', root: siteRoot }, H);
  const sid2 = site2.data?.site?.id;
  const sp3 = await call('POST', `/api/ops/sites/${sid2}/apply/preview`, {}, H);
  const cfgPath = sp3.data?.configPath;
  fs.writeFileSync(cfgPath, '# old-marker\n');
  fs.writeFileSync(path.join(tmp, 'nginx-fail'), '1');
  const boom = await call('POST', `/api/ops/sites/${sid2}/apply`, { planId: sp3.data?.planId, confirm: sp3.data?.confirm }, H);
  const restored = fs.readFileSync(cfgPath, 'utf8') === '# old-marker\n';
  (boom.status === 500 && boom.data?.code === 'ERELOAD' && restored ? ok : bad)('OpenResty 校验失败回滚旧配置', JSON.stringify(boom.data).slice(0, 160));
  fs.rmSync(path.join(tmp, 'nginx-fail'), { force: true });
  const sp4 = await call('POST', `/api/ops/sites/${sid2}/apply/preview`, {}, H);
  const retry = await call('POST', `/api/ops/sites/${sid2}/apply`, { planId: sp4.data?.planId, confirm: sp4.data?.confirm }, H);
  (retry.status === 200 && retry.data?.applied ? ok : bad)('移除故障后重新应用成功', JSON.stringify(retry.data).slice(0, 120));

  /* 媒体半自动化预检 */
  const eco = await call('POST', '/api/media/ecosystem/preflight', { ids: ['fnmedia-ext', 'fnmedia-ext-turbo'] }, H);
  (eco.status === 200 && eco.data?.data?.conflicts?.length >= 1 && eco.data?.data?.conflicts?.[0]?.a ? ok : bad)('生态依赖冲突检测', JSON.stringify(eco.data?.data?.conflicts || []).slice(0, 100));
  const eco2 = await call('POST', '/api/media/ecosystem/preflight', { ids: ['danmu-api'] }, H);
  (eco2.status === 200 && eco2.data?.data?.compose?.includes('REPLACE_ME_danmu-api') && eco2.data?.data?.portChecks?.[0]?.port === 9321 ? ok : bad)('Compose 片段 + 端口预检', JSON.stringify(eco2.data?.data?.portChecks || []).slice(0, 100));

  /* 地图诊断钻取接口（空窗口也应返回结构） */
  const diag = await call('GET', '/api/map/diagnose?code=test&limit=10', null, H);
  (diag.status === 200 && Array.isArray(diag.data?.data?.sites) && Array.isArray(diag.data?.data?.audits) ? ok : bad)('地图诊断接口结构', JSON.stringify(diag.data?.data || {}).slice(0, 100));

  /* T5 告警诊断快照：先 pending，异步补全可解析引用 */
  const alertTest = await call('POST', '/api/alerts/test', { code: 'accept-code' }, H);
  (alertTest.status === 200 && alertTest.data?.event?.diagnostics === 'pending' ? ok : bad)('测试告警先落库为 diagnostics=pending', JSON.stringify(alertTest.data?.event?.diagnostics || ''));
  let snap = null;
  for (let i = 0; i < 30 && !snap; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const al = await call('GET', '/api/alerts', null, H);
    const ev = (al.data?.events || []).find((x) => x.id === alertTest.data?.event?.id);
    if (ev?.diagnostics && ev.diagnostics !== 'pending') snap = ev.diagnostics;
  }
  const shapeOk = snap?.status === 'ready' && Array.isArray(snap.sites) && Array.isArray(snap.topUris) && Array.isArray(snap.auditRefs) && snap.auditRefs.length >= 1;
  (shapeOk ? ok : bad)('快照字段 sites/topUris/auditRefs 完整', JSON.stringify(snap || {}).slice(0, 140));
  const refId = snap?.auditRefs?.[0]?.id;
  const refLookup = refId ? await call('GET', '/api/audit?limit=200', null, H) : { data: null };
  const refFound = (refLookup.data?.data?.list || []).some((x) => x.id === refId);
  (refFound ? ok : bad)('审计引用可解析', refId || 'no-id');

  /* T6 低置信度：抽检报告 < 阈值时告警快照地域字段标 low */
  fs.mkdirSync(path.join(dataDir, 'map'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'map', 'geo-confidence.json'), JSON.stringify({ sampled: 200, accuracy: 0.5, threshold: 0.995 }));
  const lowAlert = await call('POST', '/api/alerts/test', { code: 'low-geo' }, H);
  let lowSnap = null;
  for (let i = 0; i < 30 && !lowSnap; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const al = await call('GET', '/api/alerts', null, H);
    const ev = (al.data?.events || []).find((x) => x.id === lowAlert.data?.event?.id);
    if (ev?.diagnostics && ev.diagnostics !== 'pending') lowSnap = ev.diagnostics;
  }
  (lowSnap?.geo?.confidence === 'low' ? ok : bad)('低准确率时地域字段 confidence=low', JSON.stringify(lowSnap?.geo || {}));
  fs.rmSync(path.join(dataDir, 'map', 'geo-confidence.json'), { force: true });

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM');
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); } catch {} process.exit(1); });
