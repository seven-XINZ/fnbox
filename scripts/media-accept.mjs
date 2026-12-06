#!/usr/bin/env node
/** 1.8.0 媒体验收 12 条。用法：node scripts/media-accept.mjs --host http://127.0.0.1:8621 --token fbx_xxx */
const args = process.argv.slice(2);
function arg(n, d = '') { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; }
const HOST = arg('host', 'http://127.0.0.1:8621').replace(/\/$/, '');
const BASE = arg('base', '/app/fnbox');
const TOKEN = arg('token', process.env.FNBOX_TOKEN || '');
const H = TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {};
let pass = 0, fail = 0;
function ok(name, detail = '') { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
function bad(name, detail = '') { fail++; console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
async function call(method, p, body) {
  const r = await fetch(HOST + BASE + p, { method, headers: { ...H, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  return { status: r.status, body: j, data: j.data ?? j };
}
(async () => {
  const health = await call('GET', '/api/health');
  (health.status === 200 && String(health.body.version || '').startsWith('1.8') ? ok : bad)('服务版本 1.8.x', health.body.version || '');
  const roots = await call('GET', '/api/media/roots');
  (roots.status === 200 && Array.isArray(roots.data.roots) ? ok : bad)('媒体根可读', 'roots=' + (roots.data.roots || []).length);
  const candidates = await call('GET', '/api/paths/candidates?tpl=emby');
  const hasMediaRoot = (candidates.data.candidates || []).some((x) => x.source === 'media-root');
  (candidates.status === 200 && hasMediaRoot ? ok : bad)('目录候选包含 media-root', 'n=' + (candidates.data.candidates || []).length);
  const sameFs = (candidates.data.candidates || []).filter((x) => x.source === 'media-root' && x.fsId).map((x) => x.fsId);
  (sameFs.length ? ok : bad)('候选返回 fsId', sameFs.slice(0, 2).join(','));
  const audit = await call('GET', '/api/media/naming/audit');
  (audit.status === 200 && typeof audit.data.count === 'number' ? ok : bad)('命名审计可读', 'count=' + audit.data.count);
  const sources = await call('GET', '/api/media/sources');
  (sources.status === 200 && (sources.data.kinds || []).length === 6 ? ok : bad)('五类源定义齐全', (sources.data.kinds || []).join(','));
  const probes = await call('GET', '/api/media/probes');
  (probes.status === 200 && (probes.data.probes || []).length === 6 ? ok : bad)('六组件探针', 'n=' + (probes.data.probes || []).length);
  const lib = await call('GET', '/api/media/library-settings');
  (lib.status === 200 && lib.data.lock ? ok : bad)('媒体库锁定配置可读', lib.data.lock?.kind || '');
  const badLink = await call('POST', '/api/media/link', { enabled: true, primary: 'invalid' });
  (badLink.status === 400 && badLink.body.code === 'ENOCOMPONENT' ? ok : bad)('联动依赖硬校验', badLink.body.code || badLink.status);
  const refresh1 = await call('POST', '/api/media/refresh-all', { reason: 'manual', libraries: [{ id: 'accept-lib', name: 'Accept' }] });
  const refresh2 = await call('POST', '/api/media/refresh-all', { reason: 'manual', libraries: [{ id: 'accept-lib', name: 'Accept' }] });
  (refresh1.status === 200 && refresh2.status === 200 && (refresh2.data.skipped || []).length >= 1 ? ok : bad)('刷新 60s 去重', 'skipped=' + (refresh2.data.skipped || []).length);
  const badHook = await call('POST', '/api/media/webhook?token=wrong-token-123456', {});
  (badHook.status === 401 ? ok : bad)('webhook 无 token 拒绝', badHook.status);
  const noTag = await call('POST', '/api/apps/image/verify', { image: 'ghcr.io/acme/app' });
  (noTag.status === 415 && noTag.body.code === 'EIMAGEINVALID' ? ok : bad)('自定义镜像缺 tag 拒绝', noTag.body.code || noTag.status);
  console.log(`\n媒体验收：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
