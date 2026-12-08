#!/usr/bin/env node
/**
 * 应用中心 2.0 验收：应用源 CRUD/同步/缓存 + 本地 FPK 上传预检/确认/失败如实返回。
 * 不依赖 fnOS；appcenter-cli 不存在时安装必须返回 EAPPCENTER_UNAVAILABLE，不能伪造成功。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const FPK = path.join(ROOT, 'dist', 'fnbox_1.20.1_x86.fpk');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-appsource-'));
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };
let port, child, srcPort, srcChild, failNext = false;

const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
async function wait(url) { for (let i = 0; i < 80; i++) { try { if ((await fetch(url)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 150)); } throw new Error('服务未启动'); }
async function call(method, p, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, {
    method, headers: { ...(body && !(body instanceof Buffer) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body instanceof Buffer ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text(); let data = null;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: res.status, data };
}
function startSource() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (failNext && req.url.includes('index.json')) { failNext = false; res.writeHead(500); res.end('fail'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        schema: 'fnbox.appsource.v1', name: '测试源', updatedAt: '2026-12-08T00:00:00Z',
        apps: [
          { id: 'demo.one', name: '演示一', version: '1.0.0', arch: 'x86_64', download: 'https://example.com/demo-one.fpk', sha256: 'a'.repeat(64), size: 1234, description: '测试条目' },
          { id: 'demo.two', name: '演示二', version: '2.0.0', arch: 'arm64', download: 'https://example.com/demo-two.fpk', size: 2345 },
        ],
      }));
    });
    srv.listen(0, '127.0.0.1', () => { srcPort = srv.address().port; srcChild = srv; resolve(); });
  });
}

async function main() {
  if (!fs.existsSync(FPK)) throw new Error('缺少 dist/fnbox_1.20.1_x86.fpk，请先 npm run build:fpk');
  port = await freePort(); await startSource();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE,
      SS_DATA_DIR: path.join(tmp, 'var'), SS_ETC_DIR: path.join(tmp, 'etc'),
      SS_AUTH_FILE: path.join(tmp, 'etc/auth.env'), SS_PATHS_FILE: path.join(tmp, 'etc/paths.env'),
      SS_ROOTS: path.join(tmp, 'files'), SS_SOCKETS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await wait(`http://127.0.0.1:${port}${BASE}/api/health`);
  console.log(`[appsource] fnbox=${port} source=${srcPort}`);

  // 公网 HTTP 必须拒绝
  const pub = await call('POST', '/api/apps/sources', { name: '公开HTTP', url: `http://127.0.0.1:${srcPort}/index.json`, internal: false });
  (pub.status === 400 && /https|内网|SSRF/i.test(pub.data?.error || '') ? ok('公网 HTTP 源被拒绝', pub.data?.code) : bad('公网 HTTP 源未被拒绝', `status=${pub.status} ${pub.data?.error}`));

  // 内网源添加并同步
  const add = await call('POST', '/api/apps/sources', { name: '测试源', url: `http://127.0.0.1:${srcPort}/index.json`, internal: true, priority: 20 });
  const sid = add.data?.source?.id;
  (add.status === 200 && add.data?.synced === true && add.data?.source?.count === 2 ? ok('内网源添加并同步 2 个应用') : bad('内网源添加失败', `status=${add.status} ${add.data?.error || ''}`));

  // 重复源拒绝
  const dup = await call('POST', '/api/apps/sources', { name: '重复', url: `http://127.0.0.1:${srcPort}/index.json`, internal: true });
  (dup.status === 409 ? ok('重复源地址被拒绝') : bad('重复源未被拒绝', `status=${dup.status}`));

  // 同步失败保留缓存
  failNext = true;
  const sync = await call('POST', `/api/apps/sources/${sid}/sync`);
  (sync.status === 200 && sync.data?.synced === false && sync.data?.source?.count === 2 ? ok('同步失败保留上次缓存', sync.data?.warn) : bad('同步失败未保留缓存', `status=${sync.status} count=${sync.data?.source?.count}`));

  // 停用不影响已存条目
  const upd = await call('PUT', `/api/apps/sources/${sid}`, { enabled: false, priority: 5 });
  (upd.status === 200 && upd.data?.source?.enabled === false && upd.data?.source?.count === 2 ? ok('源可停用且条目保留') : bad('源停用失败', `status=${upd.status}`));

  // FPK 上传预检
  const buf = fs.readFileSync(FPK);
  const up = await call('PUT', `/api/apps/fpk/upload?name=${encodeURIComponent(path.basename(FPK))}`, buf);
  const fid = up.data?.item?.id;
  (up.status === 200 && up.data?.item?.status === 'ready' && up.data?.item?.inspect?.appname === 'fnbox' ? ok('FPK 上传并预检', `appname=${up.data.item.inspect.appname} version=${up.data.item.inspect.version} sig=${up.data.item.inspect.signature}`) : bad('FPK 预检失败', `status=${up.status} ${up.data?.error || ''}`));

  // 非 .fpk 拒绝
  const wrong = await call('PUT', `/api/apps/fpk/upload?name=bad.txt`, Buffer.from('not fpk'));
  (wrong.status === 400 && wrong.data?.code === 'EFPK_NAME' ? ok('非 .fpk 文件被拒绝') : bad('非 .fpk 文件未拒绝', `status=${wrong.status}`));

  // 未确认禁止安装
  const noConfirm = await call('POST', `/api/apps/fpk/${fid}/install`, {});
  ((noConfirm.status === 400 && noConfirm.data?.code === 'EPERM') || (noConfirm.status === 412 && noConfirm.data?.code === 'EPRECONDITION') ? ok('安装缺少确认词被拒绝', `status=${noConfirm.status} code=${noConfirm.data?.code}`) : bad('安装未要求确认', `status=${noConfirm.status} code=${noConfirm.data?.code}`));

  // 安装：CLI 不存在必须明确失败，不伪造成功
  const ins = await call('POST', `/api/apps/fpk/${fid}/install`, { confirm: 'INSTALL' });
  const code = String(ins.data?.code || '');
  (ins.status >= 400 && (code.startsWith('EAPPCENTER') || code === 'ERROR' || code === 'EPRECONDITION') && ins.data?.ok === false ? ok('缺少安装能力时如实失败', `status=${ins.status} code=${code}`) : bad('安装失败被伪造或异常', `status=${ins.status} code=${code} body=${JSON.stringify(ins.data).slice(0, 120)}`));

  // 列表与删除
  const list = await call('GET', '/api/apps/fpk');
  (list.status === 200 && list.data?.items?.some((x) => x.id === fid) ? ok('FPK 列表可读') : bad('FPK 列表不可读'));
  const del = await call('DELETE', `/api/apps/fpk/${fid}`);
  (del.status === 200 && del.data?.ok ? ok('FPK 记录可删除') : bad('FPK 删除失败'));
  const delSrc = await call('DELETE', `/api/apps/sources/${sid}`);
  (delSrc.status === 200 ? ok('应用源可删除') : bad('应用源删除失败'));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM'); srcChild?.close();
  await new Promise((r) => setTimeout(r, 500));
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); srcChild?.close(); } catch {} process.exit(1); });
