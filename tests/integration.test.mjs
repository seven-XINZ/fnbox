import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';

const root = process.cwd();
const tmp = `/tmp/fnbox-it-${process.pid}`;
let proc; let base; let cookie = '';

function cookieFrom(res) {
  const raw = res.headers.get('set-cookie') ?? '';
  const pairs = raw.split(/,(?=\s*fnbox_)/).map((x) => x.split(';')[0].trim()).filter(Boolean);
  return pairs.join('; ');
}

async function req(p, opt = {}, csrf = '') {
  const headers = { 'x-trim-userid': '1000', 'x-trim-username': 'seven', 'x-trim-isadmin': '1', ...(cookie ? { cookie } : {}), ...(opt.headers ?? {}) };
  if (csrf) headers['x-fnbox-csrf'] = csrf;
  if (opt.body && !opt.headers?.['content-type']) headers['content-type'] = 'application/json';
  const r = await fetch(`${base}${p}`, { ...opt, headers });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = cookieFrom(r);
  return { r, j: await r.json() };
}

test.before(async () => {
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const d of ['var', 'etc', 'app']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  const port = 18700 + (process.pid % 100);
  base = `http://127.0.0.1:${port}`;
  // N-04 最小 env 增强（AC-SEC-006）：显式固定授权根为 tmp/var，并清空可能从宿主继承的
  // TRIM_PKGHOME / TRIM_DATA_SHARE_PATHS，使 src/config.ts:43 的 ALLOWED_ROOTS 固定为
  // [tmp/var, tmp/app]（APP_DEST=TRIM_APPDEST），不含 /etc；不改动任何既有断言/用例。
  proc = spawn(process.execPath, ['app/server/dist/index.js'], { env: { ...process.env, FNBOX_DEV_IDENTITY: '0', FNBOX_ACCESS_MODE: 'port', TRIM_SERVICE_PORT: String(port), TRIM_APPDEST: path.join(tmp, 'app'), TRIM_PKGVAR: path.join(tmp, 'var'), TRIM_PKGETC: path.join(tmp, 'etc'), TRIM_DATA_ACCESSIBLE_PATHS: path.join(tmp, 'var'), TRIM_PKGHOME: '', TRIM_DATA_SHARE_PATHS: '', FNBOX_PUBLIC_DIR: path.join(root, 'app/server/public'), FNBOX_MEDIA_ALLOWED_ROOTS: tmp }, stdio: 'ignore' });
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${base}/api/health`); if (r.ok) return; } catch { /* wait */ } await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server not ready');
});
test.after(() => { proc?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('健康接口与安全头', async () => {
  const { r, j } = await req('/api/health');
  assert.equal(j.ok, true); assert.equal(j.version, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
  assert.match(r.headers.get('content-security-policy') ?? '', /default-src/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});
test('未认证请求被拒绝', async () => {
  const r = await fetch(`${base}/api/v1/nav`);
  assert.equal(r.status, 401);
});
test('35 页导航与每页可渲染', async () => {
  const { j } = await req('/api/v1/nav');
  assert.equal(j.data.pages.length, 35);
  for (const p of j.data.pages) {
    const { r, j: pg } = await req(`/api/v1/pages/${p.id}`);
    assert.equal(r.status, 200, p.id); assert.equal(pg.data.id, p.id); assert.ok(pg.data.sections.length >= 1, p.id);
  }
});
test('体检 46 项与评分口径', async () => {
  const { j } = await req('/api/v1/checks');
  assert.equal(j.data.summary.total, 46); assert.equal(j.data.domains.length, 10);
  assert.equal(j.data.boundary, j.data.summary.info); assert.equal(j.data.verifiable, j.data.summary.total - j.data.summary.info);
  assert.equal(j.data.score, Math.max(0, 100 - j.data.summary.bad * 10 - j.data.summary.warn * 3));
  const verified = j.data.summary.ok + j.data.summary.warn + j.data.summary.bad;
  assert.equal(j.data.coverage, Math.round(verified / j.data.verifiable * 100));
});
test('plan 创建、乐观锁与执行', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const again = await req('/api/v1/session');
  assert.equal(again.j.data.csrf, csrf, '重复读取会话必须复用同一 CSRF');
  const plan = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'dark' } }) }, csrf);
  assert.equal(plan.j.ok, true, JSON.stringify(plan.j));
  const p = plan.j.data;
  const bad = await req(`/api/v1/plans/${p.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: 'stale' }) }, csrf);
  assert.equal(bad.r.status, 412);
  const good = await req(`/api/v1/plans/${p.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: p.resourceVersion }) }, csrf);
  assert.equal(good.j.data.state, 'applied'); assert.equal(good.j.data.result.theme, 'dark');
  assert.ok(!/adminPasswordHash":"[0-9a-f]{64}/.test(JSON.stringify(good.j)), '计划结果不能返回口令散列');
});
test('T4 实验能力显式开关与页面降级', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const before = await req('/api/v1/settings');
  assert.equal(before.j.data.experimental.t4, false);
  const plan = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { experimentalT4: true } }) }, csrf);
  const p = plan.j.data;
  const good = await req(`/api/v1/plans/${p.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: p.resourceVersion }) }, csrf);
  assert.equal(good.j.data.state, 'applied');
  assert.equal(good.j.data.result.experimental.t4, true);
  for (const id of ['appstore', 'users']) {
    const { r, j } = await req(`/api/v1/pages/${id}`);
    assert.equal(r.status, 200, id); assert.ok(j.data.sections.length >= 1, id);
  }
  const off = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { experimentalT4: false } }) }, csrf);
  await req(`/api/v1/plans/${off.j.data.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: off.j.data.resourceVersion }) }, csrf);
});
test('AI 主模型失败自动切换备用模型', async () => {
  const port = 19900 + (process.pid % 50);
  const mock = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '备用模型已接管' } }] }));
  });
  await new Promise((resolve) => mock.listen(port, '127.0.0.1', resolve));
  try {
    const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
    const params = {
      aiEnabled: true, aiProvider: 'openai-compatible', aiName: '主模型', aiBaseUrl: 'http://127.0.0.1:1/v1', aiModel: 'down', aiApiKey: 'x',
      fallbackEnabled: true, fallbackName: '备用模型', fallbackBaseUrl: `http://127.0.0.1:${port}/v1`, fallbackModel: 'backup', fallbackApiKey: 'y',
    };
    const plan = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params }) }, csrf);
    await req(`/api/v1/plans/${plan.j.data.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: plan.j.data.resourceVersion }) }, csrf);
    const { j } = await req('/api/v1/ai/ask', { method: 'POST', body: JSON.stringify({ question: '是否正常' }) }, csrf);
    assert.equal(j.ok, true, JSON.stringify(j));
    assert.equal(j.data.provider, '备用模型');
    assert.equal(j.data.answer, '备用模型已接管');
  } finally {
    await new Promise((resolve) => mock.close(resolve));
  }
});
test('Idempotency-Key 复用同一计划', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const body = JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } });
  const a = await req('/api/v1/plans', { method: 'POST', headers: { 'idempotency-key': 'itest-1' }, body }, csrf);
  const b = await req('/api/v1/plans', { method: 'POST', headers: { 'idempotency-key': 'itest-1' }, body }, csrf);
  assert.equal(a.j.data.id, b.j.data.id);
});
test('CSRF 缺失时写操作被拒绝', async () => {
  const r = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } }) });
  assert.equal(r.r.status, 403);
});

test('fnpack 源 CRUD、同步、缓存与安装预览路由', async () => {
  const mock = http.createServer((req, res) => {
    if (req.url === '/fnpack.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        schema_version: '2.0',
        apps: { demo: { display_name: 'Demo', releases: { '1.0.0': { packages: { x86: { download_url: 'http://127.0.0.1:1/demo.fpk', size: 10 } } } } } },
      }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const mockPort = mock.address().port;
  try {
    const s = await req('/api/v1/session');
    const csrf = s.j.data.csrf;
    const created = await req('/api/v1/appstore/fnpack-sources', {
      method: 'POST',
      body: JSON.stringify({ name: '集成源', url: `http://127.0.0.1:${mockPort}/fnpack.json`, priority: 10, enabled: true, allowInternal: true }),
    }, csrf);
    assert.equal(created.r.status, 200, JSON.stringify(created.j));
    assert.equal(created.j.data.sources.length, 1);
    assert.equal(created.j.data.sources[0].type, 'fnpack');
    const id = created.j.data.sources[0].id;

    const list = await req('/api/v1/appstore/fnpack-sources');
    assert.equal(list.j.data.sources[0].id, id);

    const sync = await req(`/api/v1/appstore/fnpack-sources/${id}/sync`, { method: 'POST', body: '{}' }, csrf);
    assert.equal(sync.r.status, 200, JSON.stringify(sync.j));
    assert.equal(sync.j.data.apps.length, 1);

    const cache = await req(`/api/v1/appstore/fnpack-sources/${id}/cache`);
    assert.equal(cache.r.status, 200);
    assert.equal(cache.j.data.cache.apps.length, 1);

    const patched = await req(`/api/v1/appstore/fnpack-sources/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, csrf);
    assert.equal(patched.j.data.sources[0].enabled, false);

    const preview = await req('/api/v1/appstore/fnpack-install/preview', {
      method: 'POST',
      body: JSON.stringify({ sourceId: id, appKey: 'demo', version: '1.0.0' }),
    }, csrf);
    assert.ok([401, 403].includes(preview.r.status), `T5 未授权时应拒绝预览，实际 ${preview.r.status}`);

    const removed = await req(`/api/v1/appstore/fnpack-sources/${id}`, { method: 'DELETE' }, csrf);
    assert.equal(removed.r.status, 200);
    assert.equal(removed.j.data.sources.length, 0);
  } finally {
    await new Promise((resolve) => mock.close(resolve));
  }
});

test('任务 C：ipdb 状态、聚合、设置校验与损坏导入', async () => {
  const status = await req('/api/v1/access-map/ipdb/status');
  assert.equal(status.r.status, 200);
  assert.ok(['ip2region', 'country-fallback', 'unavailable'].includes(status.j.data.mode));
  assert.ok(Array.isArray(status.j.data.files));

  const aggregates = await req('/api/v1/access-map/aggregates?range=24h&decision=all&page=1&pageSize=20');
  assert.equal(aggregates.r.status, 200, JSON.stringify(aggregates.j));
  assert.equal(aggregates.j.data.range, '24h');
  assert.ok(Array.isArray(aggregates.j.data.cities));
  assert.equal(typeof aggregates.j.data.totalRecords, 'number');

  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const badSettings = await req('/api/v1/access-map/ipdb/settings', {
    method: 'PATCH',
    body: JSON.stringify({ v4Url: 'ftp://example.com/xdb', v4Sha256: 'abc' }),
  }, csrf);
  assert.equal(badSettings.r.status, 400);

  const validSettings = await req('/api/v1/access-map/ipdb/settings', {
    method: 'PATCH',
    body: JSON.stringify({
      v4Url: 'http://127.0.0.1:1/ip2region_v4.xdb',
      v4Sha256: 'a'.repeat(64),
      v6Url: '',
      v6Sha256: '',
    }),
  }, csrf);
  assert.equal(validSettings.r.status, 200, JSON.stringify(validSettings.j));
  assert.equal(validSettings.j.data.settings.v4Sha256, 'a'.repeat(64));

  const badImport = await req('/api/v1/access-map/ipdb/import?version=4', {
    method: 'POST',
    body: Buffer.from('not-an-xdb'),
    headers: { 'content-type': 'application/octet-stream' },
  }, csrf);
  assert.equal(badImport.r.status, 400);

  const missingCsrf = await req('/api/v1/access-map/ipdb/settings', {
    method: 'PATCH',
    body: JSON.stringify({ v4Url: '', v4Sha256: '' }),
  });
  assert.equal(missingCsrf.r.status, 403);
});

test('任务 B：restic 状态、仓库密文、路径预演、高危确认与 backrest 只读', async () => {
  const status = await req('/api/v1/restic/status');
  assert.equal(status.r.status, 200, JSON.stringify(status.j));
  assert.ok(['docker', 'unavailable'].includes(status.j.data.runtime.mode));
  assert.ok(Array.isArray(status.j.data.repos));
  assert.ok(Array.isArray(status.j.data.jobs));

  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const sourceDir = path.join(tmp, 'restic-source');
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.writeFileSync(path.join(sourceDir, 'a.txt'), 'integration');
  const repoDir = path.join(tmp, 'restic-repo');

  const rootRejected = await req('/api/v1/restic/repos', {
    method: 'POST',
    body: JSON.stringify({ name: 'root 拒绝', type: 'local', location: '/root/restic', password: 'password123' }),
  }, csrf);
  assert.equal(rootRejected.r.status, 400);

  const created = await req('/api/v1/restic/repos', {
    method: 'POST',
    body: JSON.stringify({ name: '集成仓库', type: 'local', location: repoDir, password: 'password123' }),
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  const repoId = created.j.data.repo.id;
  assert.equal(created.j.data.repo.hasPassword, true);
  assert.equal('passwordSealed' in created.j.data.repo, false);

  const list = await req('/api/v1/restic/repos');
  assert.equal(list.j.data.repos[0].id, repoId);
  assert.ok(!JSON.stringify(list.j).includes('password123'));

  const badJob = await req('/api/v1/restic/jobs', {
    method: 'POST',
    body: JSON.stringify({ repoId, name: 'root 路径任务', paths: ['/etc'], keepDaily: 1 }),
  }, csrf);
  assert.equal(badJob.r.status, 400);

  const job = await req('/api/v1/restic/jobs', {
    method: 'POST',
    body: JSON.stringify({ repoId, name: '集成任务', paths: [sourceDir], excludes: ['*.tmp'], keepDaily: 1, keepWeekly: 0, keepMonthly: 0, compression: 'auto' }),
  }, csrf);
  assert.equal(job.r.status, 200, JSON.stringify(job.j));
  assert.equal(job.j.data.job.paths[0], sourceDir);

  const missingCsrf = await req('/api/v1/restic/repos', {
    method: 'POST',
    body: JSON.stringify({ name: '无 CSRF', type: 'local', location: path.join(tmp, 'no-csrf'), password: 'password123' }),
  });
  assert.equal(missingCsrf.r.status, 403);

  const badDelete = await req(`/api/v1/restic/repos/${repoId}/snapshots/abc123def456789`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: 'YES' }),
  }, csrf);
  assert.equal(badDelete.r.status, 412);

  const badRestore = await req('/api/v1/restic/restore', {
    method: 'POST',
    body: JSON.stringify({ repoId, snapshotId: 'abc123def456789', mode: 'original', targetPath: sourceDir }),
  }, csrf);
  assert.equal(badRestore.r.status, 412);

  const backrest = await req('/api/v1/restic/backrest');
  assert.equal(backrest.r.status, 200);
  assert.equal(backrest.j.data.readOnly, true);
  assert.ok(backrest.j.data.note.includes('不会写入'));
});

test('联动媒体库 HTTP 路由：配置密文、扫描、预览、计划确认与复制执行', async () => {
  const status = await req('/api/v1/media-library/status');
  assert.equal(status.r.status, 200, JSON.stringify(status.j));
  assert.ok(status.j.data.config);
  assert.ok(Array.isArray(status.j.data.containers));

  const guides = await req('/api/v1/media-library/stack-guides');
  assert.equal(guides.r.status, 200, JSON.stringify(guides.j));
  assert.deepEqual(guides.j.data.guides.map((guide) => guide.id), [
    'moviepilot', 'emby', 'qbittorrent', 'jackett', 'flaresolverr', 'subfinder-pro',
  ]);
  assert.ok(guides.j.data.guides.every((guide) => guide.steps.length > 0 && guide.mpMappings.length > 0));

  const inspection = await req('/api/v1/media-library/stack-inspection');
  assert.equal(inspection.r.status, 200, JSON.stringify(inspection.j));
  assert.equal(inspection.j.data.readOnly, true);
  assert.equal(inspection.j.data.containers.length, 6);
  assert.equal(inspection.j.data.links.length, 5);
  assert.ok(Array.isArray(inspection.j.data.findings));
  assert.ok(inspection.j.data.boundary.length >= 3);
  assert.ok(inspection.j.data.summary);

  const configGet = await req('/api/v1/media-library/config');
  assert.equal(configGet.r.status, 200);
  assert.equal('apiKeySealed' in configGet.j.data.config.services.jellyfin, false);
  assert.ok(Array.isArray(configGet.j.data.config.catalog));
  const jellyfinCatalog = configGet.j.data.config.catalog.find((item) => item.kind === 'jellyfin');
  assert.ok(jellyfinCatalog.imageOptions.some((option) => option.source === 'linuxserver'));

  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const sourceRoot = path.join(tmp, 'media-source');
  const libraryRoot = path.join(tmp, 'media-library');
  const composeDir = path.join(tmp, 'media-compose');
  fs.mkdirSync(sourceRoot, { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, 'movie.mkv'), 'fake media payload');

  const saved = await req('/api/v1/media-library/config', {
    method: 'PUT',
    body: JSON.stringify({
      config: {
        downloadRoots: [sourceRoot],
        libraryRoots: [libraryRoot],
        tempRoots: [path.join(tmp, 'media-temp')],
        composeProject: 'fnbox-media-it',
        composeDir,
        timezone: 'Asia/Shanghai',
        puid: 1000,
        pgid: 1000,
        restartPolicy: 'unless-stopped',
        workflow: { hardlink: true, copyFallback: true, organize: false, requireConfirm: true },
        services: {
          jellyfin: {
            enabled: true,
            image: 'jellyfin/jellyfin:10.10.7',
            hostPort: 8096,
            containerPort: 8096,
            baseUrl: 'http://127.0.0.1:8096',
            volumePath: '/config',
            apiKey: 'integration-secret-key',
          },
        },
      },
    }),
  }, csrf);
  assert.equal(saved.r.status, 200, JSON.stringify(saved.j));
  assert.equal(saved.j.data.config.services.jellyfin.hasApiKey, true);
  assert.ok(!JSON.stringify(saved.j).includes('integration-secret-key'));

  const revealMissingCsrf = await req('/api/v1/media-library/config/reveal', {
    method: 'POST',
    body: JSON.stringify({ kind: 'jellyfin' }),
  });
  assert.equal(revealMissingCsrf.r.status, 403);
  const revealed = await req('/api/v1/media-library/config/reveal', {
    method: 'POST',
    body: JSON.stringify({ kind: 'jellyfin' }),
  }, csrf);
  assert.equal(revealed.r.status, 200, JSON.stringify(revealed.j));
  assert.equal(revealed.j.data.kind, 'jellyfin');
  assert.equal(revealed.j.data.apiKey, 'integration-secret-key');

  const scan = await req('/api/v1/media-library/scan', {
    method: 'POST',
    body: JSON.stringify({ roots: [sourceRoot], maxFiles: 100, maxDepth: 4 }),
  }, csrf);
  assert.equal(scan.r.status, 200, JSON.stringify(scan.j));
  assert.equal(scan.j.data.mediaCount, 1);

  const preview = await req('/api/v1/media-library/compose/preview', {
    method: 'POST',
    body: JSON.stringify({ services: ['jellyfin'], composeDir, project: 'fnbox-media-it' }),
  }, csrf);
  assert.equal(preview.r.status, 200, JSON.stringify(preview.j));
  assert.match(preview.j.data.composeYaml, /jellyfin\/jellyfin:10\.10\.7/);
  assert.equal(fs.existsSync(path.join(composeDir, 'docker-compose.yml')), false);

  const directoryTarget = path.join(tmp, 'media-dirs', 'downloads');
  const directoryPlan = await req('/api/v1/media-library/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'media.directories.ensure', params: { paths: [directoryTarget] } }),
  }, csrf);
  assert.equal(directoryPlan.r.status, 200, JSON.stringify(directoryPlan.j));
  const directoryId = directoryPlan.j.data.plan.id;
  const directoryVersion = directoryPlan.j.data.plan.resourceVersion;
  const badDirectoryApply = await req(`/api/v1/media-library/plans/${directoryId}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: directoryVersion, confirm: 'NO' }),
  }, csrf);
  assert.equal(badDirectoryApply.r.status, 412);
  assert.equal(fs.existsSync(directoryTarget), false);
  const directoryApply = await req(`/api/v1/media-library/plans/${directoryId}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: directoryVersion, confirm: 'YES' }),
  }, csrf);
  assert.equal(directoryApply.r.status, 200, JSON.stringify(directoryApply.j));
  assert.equal(fs.statSync(directoryTarget).isDirectory(), true);

  const copyTarget = path.join(tmp, 'media-copy-library');
  const hardlinkPlan = await req('/api/v1/media-library/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'media.hardlink.apply',
      params: { sourceRoot, targetRoot: copyTarget, mode: 'copy', maxFiles: 10 },
    }),
  }, csrf);
  assert.equal(hardlinkPlan.r.status, 200, JSON.stringify(hardlinkPlan.j));
  const hardlinkId = hardlinkPlan.j.data.plan.id;
  const hardlinkVersion = hardlinkPlan.j.data.plan.resourceVersion;
  const badHardlinkApply = await req(`/api/v1/media-library/plans/${hardlinkId}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: hardlinkVersion, confirm: 'YES' }),
  }, csrf);
  assert.equal(badHardlinkApply.r.status, 412);
  const hardlinkApply = await req(`/api/v1/media-library/plans/${hardlinkId}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: hardlinkVersion, confirm: 'APPLY' }),
  }, csrf);
  assert.equal(hardlinkApply.r.status, 200, JSON.stringify(hardlinkApply.j));
  const copiedFile = path.join(copyTarget, 'movie.mkv');
  assert.equal(fs.existsSync(copiedFile), true);
  assert.equal(fs.readFileSync(copiedFile, 'utf8'), 'fake media payload');
  assert.equal(hardlinkApply.j.data.plan.result.created, 1);

  const missingCsrf = await req('/api/v1/media-library/config', {
    method: 'PUT',
    body: JSON.stringify({ config: { composeProject: 'no-csrf' } }),
  });
  assert.equal(missingCsrf.r.status, 403);
});

// ===== IMP-001 安全红线集成用例（AC-SEC-001~007、AC-SEC-009）=====
// 复用上方 req() 助手、全局 cookie/csrf 与 before/after 夹具（tmp、端口 18700+pid%100），
// 不新起服务、不改端口逻辑；审计文件位于 <tmp>/var/audit/YYYY-MM-DD.jsonl。

function auditDir() { return path.join(tmp, 'var', 'audit'); }
function readAuditRows() {
  const dir = auditDir();
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return []; }
  const rows = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t) continue;
      try { rows.push(JSON.parse(t)); } catch { /* 跳过非 JSON 行 */ }
    }
  }
  return rows;
}
function auditSnapshot() {
  const dir = auditDir();
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return { count: 0, hash: '' }; }
  let count = 0;
  const h = crypto.createHash('sha256');
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    count += text.split('\n').filter((l) => l.trim()).length;
    h.update(f); h.update('\0'); h.update(text);
  }
  return { count, hash: h.digest('hex') };
}

test('安全红线：未认证请求 401（AC-SEC-001）', async () => {
  // 裸 fetch：不带 x-trim-* 头、不带 Cookie（不能用 req()，它会自动补身份头）。
  const nav = await fetch(`${base}/api/v1/nav`);
  const navJ = await nav.json();
  assert.equal(nav.status, 401);
  assert.equal(navJ.error?.code, 'FNBOX_UNAUTHORIZED');
  const exp = await fetch(`${base}/api/v1/audit/export`);
  const expJ = await exp.json();
  assert.equal(exp.status, 401);
  assert.equal(expJ.error?.code, 'FNBOX_UNAUTHORIZED');
  assert.ok(expJ.ok === false || !Array.isArray(expJ.data), '审计导出响应不得包含审计行数组');
  console.log('[AC-SEC-001] nav 与 audit/export 均 401 FNBOX_UNAUTHORIZED；audit/export 无审计行数组');
});

test('安全红线：缺失 CSRF 写请求 403 且 uiTheme 不变（AC-SEC-002）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const before = await req('/api/v1/settings');
  const beforeTheme = JSON.parse(JSON.stringify(before.j.data.uiTheme));
  // 带会话 Cookie 但不带 X-Fnbox-Csrf。
  const theme = await req('/api/v1/settings/theme', { method: 'POST', body: JSON.stringify({ mode: 'dark' }) });
  assert.equal(theme.r.status, 403);
  assert.equal(theme.j.error?.code, 'FNBOX_FORBIDDEN');
  const repos = await req('/api/v1/restic/repos', { method: 'POST', body: JSON.stringify({}) });
  assert.equal(repos.r.status, 403);
  assert.equal(repos.j.error?.code, 'FNBOX_FORBIDDEN');
  const after = await req('/api/v1/settings');
  assert.deepEqual(after.j.data.uiTheme, beforeTheme, 'CSRF 校验先于 body 解析与落库，uiTheme 不得变化');
  console.log('[AC-SEC-002] settings/theme 与 restic/repos 缺失 CSRF 均 403 FNBOX_FORBIDDEN；uiTheme 深比较不变');
});

test('安全红线：错误 CSRF 403 且当日审计无新增（AC-SEC-003）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const before = await req('/api/v1/settings');
  const beforeTheme = JSON.parse(JSON.stringify(before.j.data.uiTheme));
  const snapBefore = auditSnapshot();
  const wrong = await req('/api/v1/settings/theme', { method: 'POST', body: JSON.stringify({ mode: 'dark' }) }, 'wrong-token');
  assert.equal(wrong.r.status, 403);
  assert.equal(wrong.j.error?.code, 'FNBOX_FORBIDDEN');
  const after = await req('/api/v1/settings');
  assert.deepEqual(after.j.data.uiTheme, beforeTheme);
  const snapAfter = auditSnapshot();
  assert.equal(snapAfter.count, snapBefore.count, '错误 CSRF 失败先于任何写/审计，审计行数不得增加');
  assert.equal(snapAfter.hash, snapBefore.hash, '错误 CSRF 后审计 JSONL 内容哈希不得变化');
  console.log(`[AC-SEC-003] 错误 CSRF 403 FNBOX_FORBIDDEN；uiTheme 不变；审计行数 ${snapBefore.count}→${snapAfter.count}、内容哈希一致`);
});

test('安全红线：非管理员覆盖头 403 且计划不新增（AC-SEC-004）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const beforeList = await req('/api/v1/plans');
  const beforeCount = beforeList.j.data.length;
  // req() 默认头之后覆盖 x-trim-isadmin=0（身份以网关头为准，见 src/core/identity.ts:46）。
  const fw = await req('/api/v1/firewall', { headers: { 'x-trim-isadmin': '0' } }, csrf);
  assert.equal(fw.r.status, 403);
  assert.equal(fw.j.error?.code, 'FNBOX_FORBIDDEN');
  const create = await req('/api/v1/plans', {
    method: 'POST',
    headers: { 'x-trim-isadmin': '0' },
    body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'dark' } }),
  }, csrf);
  assert.equal(create.r.status, 403);
  assert.equal(create.j.error?.code, 'FNBOX_FORBIDDEN');
  const afterList = await req('/api/v1/plans');
  assert.equal(afterList.j.data.length, beforeCount, '非管理员创建计划被拒，计划列表不得新增');
  console.log(`[AC-SEC-004] firewall 与 plans POST 非管理员均 403 FNBOX_FORBIDDEN；计划数 ${beforeCount}→${afterList.j.data.length}`);
});

test('安全红线：不存在计划 apply 404 且无 plan.apply 审计（AC-SEC-005）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const missingId = 'PL-NO-SUCH-ID-0000';
  const res = await req(`/api/v1/plans/${missingId}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: 'x' }) }, csrf);
  assert.equal(res.r.status, 404);
  assert.equal(res.j.error?.code, 'FNBOX_NOT_FOUND');
  const rows = readAuditRows();
  const bad = rows.filter((r) => r.action === 'plan.apply' && r.detail && r.detail.planId === missingId);
  assert.equal(bad.length, 0, '不存在计划不得产生 plan.apply 审计记录');
  console.log('[AC-SEC-005] 未知计划 apply 返回 404 FNBOX_NOT_FOUND；审计无 target 匹配的 plan.apply');
});

test('安全红线：路径遍历 400/越权绝对路径 403 且无 root: 泄露（AC-SEC-006）', async () => {
  const trav = await req('/api/v1/files/download?path=' + encodeURIComponent('../../../../etc/passwd'));
  assert.equal(trav.r.status, 400);
  assert.equal(trav.j.error?.code, 'FNBOX_BAD_REQUEST');
  const abs = await req('/api/v1/files/download?path=' + encodeURIComponent('/etc/passwd'));
  assert.equal(abs.r.status, 403);
  assert.equal(abs.j.error?.code, 'FNBOX_FORBIDDEN');
  const contentTrav = await req('/api/v1/files/content?path=' + encodeURIComponent('../../etc/passwd'));
  assert.ok([400, 403].includes(contentTrav.r.status), `files/content 遍历应 400/403，实际 ${contentTrav.r.status}`);
  assert.ok(['FNBOX_BAD_REQUEST', 'FNBOX_FORBIDDEN'].includes(contentTrav.j.error?.code));
  for (const r of [trav, abs, contentTrav]) {
    assert.ok(!JSON.stringify(r.j).includes('root:'), '错误响应不得泄露 /etc/passwd 文件内容');
  }
  console.log(`[AC-SEC-006] download 遍历=${trav.r.status}/${trav.j.error?.code}，绝对越权=${abs.r.status}/${abs.j.error?.code}，content 遍历=${contentTrav.r.status}/${contentTrav.j.error?.code}；响应无 root: 泄露`);
});

test('安全红线：plan.apply 审计哈希链完整且 412 无成功 apply（AC-SEC-007）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'dark' } }),
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  const planId = created.j.data.id;
  const version = created.j.data.resourceVersion;
  const applied = await req(`/api/v1/plans/${planId}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: version }) }, csrf);
  assert.equal(applied.r.status, 200, JSON.stringify(applied.j));
  assert.equal(applied.j.data.state, 'applied');

  const rows = readAuditRows();
  assert.ok(rows.length >= 1, '审计 JSONL 应至少有一条记录');
  const hex64 = /^[0-9a-f]{64}$/;
  for (let i = 0; i < rows.length; i += 1) {
    assert.ok(hex64.test(rows[i].hash), `第 ${i} 条审计 hash 应为 64 位十六进制`);
    assert.ok(typeof rows[i].prevHash === 'string' && rows[i].prevHash.length > 0, `第 ${i} 条审计应有 prevHash`);
    if (i === 0) assert.equal(rows[i].prevHash, 'GENESIS', '首条审计 prevHash 应为 GENESIS');
    else assert.equal(rows[i].prevHash, rows[i - 1].hash, '审计哈希链应逐条衔接');
  }
  const applyRecs = rows.filter((r) => r.action === 'plan.apply' && r.detail && r.detail.planId === planId);
  assert.ok(applyRecs.length >= 1, '应存在本次 plan.apply 成功审计');
  const rec = applyRecs[applyRecs.length - 1];
  assert.equal(rec.actor, 'seven', 'plan.apply 审计 actor 应为管理员用户名');
  assert.equal(rec.detail.planId, planId);

  // 412 乐观锁失败：另建一个计划，用错误 expectedVersion apply。
  const p2 = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } }),
  }, csrf);
  assert.equal(p2.r.status, 200, JSON.stringify(p2.j));
  const id2 = p2.j.data.id;
  const bad = await req(`/api/v1/plans/${id2}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: 'stale-version' }) }, csrf);
  assert.equal(bad.r.status, 412);
  const rows2 = readAuditRows();
  const failedApply = rows2.filter((r) => r.action === 'plan.apply' && r.detail && r.detail.planId === id2);
  assert.equal(failedApply.length, 0, '412 失败的 apply 不得写成功 plan.apply 审计');
  const createRec = rows2.filter((r) => r.action === 'plan.create' && r.detail && r.detail.planId === id2);
  assert.ok(createRec.length >= 1, 'plan.create 审计应仍存在');
  console.log(`[AC-SEC-007] plan.apply ${planId} 成功，审计哈希链 ${rows.length} 条衔接、actor=seven；412 计划 ${id2} 无成功 apply（plan.create 仍在）`);
});

test('安全红线：能力缺失降级明确且不伪造数据（AC-SEC-009）', async () => {
  const caps = await req('/api/v1/capabilities');
  assert.equal(caps.r.status, 200);
  const t3 = caps.j.data?.t3;
  const restic = await req('/api/v1/restic/status');
  assert.equal(restic.r.status, 200, JSON.stringify(restic.j));
  const rt = restic.j.data.runtime;
  assert.ok(['docker', 'unavailable'].includes(rt.mode), `runtime.mode 非法：${rt.mode}`);
  assert.ok(Array.isArray(restic.j.data.repos), 'repos 应为数组');
  assert.ok(Array.isArray(restic.j.data.jobs), 'jobs 应为数组');
  if (rt.mode === 'unavailable') {
    assert.equal(rt.available, false, 'mode=unavailable 时 runtime.available 必须为 false');
    assert.ok(typeof rt.reason === 'string' && rt.reason.length > 0, 'unavailable 时 reason 应为非空字符串');
  } else {
    assert.equal(rt.available, true, 'mode=docker 时 runtime.available 应为 true');
  }
  const docker = await req('/api/v1/docker/containers');
  if (t3 && t3.ok === false) {
    assert.equal(docker.r.status, 503);
    assert.equal(docker.j.error?.code, 'FNBOX_CAPABILITY');
    assert.ok(docker.j.ok === false && !Array.isArray(docker.j.data), 't3 不可用时 503 响应不得返回伪造容器数组');
  } else {
    assert.equal(docker.r.status, 200);
    assert.ok(Array.isArray(docker.j.data), 't3 可用时应返回真实容器数组');
  }
  assert.ok(!/mock|fake-container|demo-container/i.test(JSON.stringify(docker.j)), '响应不得含 mock/demo 容器标识');
  console.log(`[AC-SEC-009] restic mode=${rt.mode} available=${rt.available} reason=${rt.reason ? '非空' : '空'}；t3.ok=${t3?.ok}；docker/containers=${docker.r.status}/${docker.j.error?.code ?? 'ok'}`);
});

// ===== IMP-002 第 5 步：审计导出 / 日志搜索 / pages-audit 管理员授权 + logs/search GET 守卫（AC-SEC-001~009）=====
// 复用文件顶部 req()/tmp/已启动服务，不新起服务、不改 before/after 夹具语义；用例名含 IMP-002 与 AC ID。

function imp002JsonlSnapshot(sub) {
  const dir = path.join(tmp, 'var', sub);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return { count: 0, hash: '' }; }
  let count = 0;
  const h = crypto.createHash('sha256');
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    count += text.split('\n').filter((l) => l.trim()).length;
    h.update(f); h.update('\0'); h.update(text);
  }
  return { count, hash: h.digest('hex') };
}

function imp002SeedMarkers(pid) {
  const day = new Date().toISOString().slice(0, 10); // 与 store.today() 的 UTC 日期口径一致
  const seed = (sub, row) => {
    const dir = path.join(tmp, 'var', sub);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${day}.jsonl`), JSON.stringify(row) + '\n', { mode: 0o600 });
  };
  const evtMarker = `evt-marker-${pid}`;
  const auditMarker = `audit-marker-${pid}`;
  const changeMarker = `change-marker-${pid}`;
  seed('events', { ts: new Date().toISOString(), kind: 'test', message: evtMarker, data: { marker: evtMarker } });
  seed('audit', { ts: new Date().toISOString(), actor: 'seed-admin', action: 'seed.marker', target: auditMarker, detail: { marker: auditMarker }, deviceUser: 'seed-admin', prevHash: 'GENESIS', hash: crypto.createHash('sha256').update(auditMarker).digest('hex') });
  seed('changes', { ts: new Date().toISOString(), actor: 'seed-admin', target: changeMarker, before: { marker: `${changeMarker}-before` }, after: { marker: `${changeMarker}-after` }, planId: `PL-SEED-${pid}` });
  return { evtMarker, auditMarker, changeMarker };
}

const IMP002_SENSITIVE_KEYS = ['prevHash', 'hash', 'actor', 'action', 'before', 'after', 'planId', 'deviceUser'];

test('IMP-002 AC-SEC-001：未认证访问 audit/export、logs/search、pages/audit 均 401 FNBOX_UNAUTHORIZED', async () => {
  const paths = [
    '/api/v1/audit/export',
    '/api/v1/logs/search?source=audit',
    '/api/v1/logs/search?source=changes',
    '/api/v1/logs/search?source=events',
    '/api/v1/pages/audit',
  ];
  for (const p of paths) {
    const r = await fetch(`${base}${p}`); // 裸 fetch：无 Cookie、无 x-trim-* 头
    const j = await r.json();
    assert.equal(r.status, 401, `${p} 应 401，实际 ${r.status}`);
    assert.equal(j.error?.code, 'FNBOX_UNAUTHORIZED', `${p} error.code`);
    assert.ok(j.ok === false || !Array.isArray(j.data), `${p} 不得返回数据数组`);
    assert.ok(!j.data?.sections, `${p} 不得返回 pages sections`);
  }
  console.log('[IMP-002 AC-SEC-001] 5 个端点未认证均 401 FNBOX_UNAUTHORIZED，无数据/sections');
});

test('IMP-002 AC-SEC-002：非管理员 audit/export 与 logs 敏感源 403 且无审计行', async () => {
  await req('/api/v1/session'); // 建立会话 Cookie（GET 不触发 CSRF）
  const nonAdmin = { headers: { 'x-trim-isadmin': '0' } };
  const exp = await req('/api/v1/audit/export', nonAdmin);
  assert.equal(exp.r.status, 403);
  assert.equal(exp.j.error?.code, 'FNBOX_FORBIDDEN');
  assert.ok(exp.j.ok === false || !Array.isArray(exp.j.data), 'audit/export 403 不得返回审计行数组');
  assert.ok(!JSON.stringify(exp.j).includes('prevHash'), 'audit/export 403 响应不得含 prevHash');
  for (const src of ['audit', 'changes']) {
    const r = await req(`/api/v1/logs/search?source=${src}`, nonAdmin);
    assert.equal(r.r.status, 403, `source=${src} 应 403`);
    assert.equal(r.j.error?.code, 'FNBOX_FORBIDDEN');
    assert.ok(!Array.isArray(r.j.data), `source=${src} 403 不得返回行数组`);
    assert.ok(!JSON.stringify(r.j).includes('prevHash'), `source=${src} 403 不得含 prevHash`);
  }
  console.log('[IMP-002 AC-SEC-002] 非管理员 audit/export 与 logs audit/changes 均 403 FNBOX_FORBIDDEN，无行数据');
});

test('IMP-002 AC-SEC-003：管理员 export 与 logs 三源 200、未知 source 400', async () => {
  const exp = await req('/api/v1/audit/export');
  assert.equal(exp.r.status, 200);
  assert.equal(exp.j.ok, true);
  assert.ok(Array.isArray(exp.j.data), 'audit/export 管理员应返回数组');
  for (const src of ['events', 'audit', 'changes']) {
    const r = await req(`/api/v1/logs/search?source=${src}`);
    assert.equal(r.r.status, 200, `source=${src} 管理员应 200，实际 ${r.r.status}`);
    assert.equal(r.j.ok, true);
    assert.ok(Array.isArray(r.j.data), `source=${src} 应返回数组`);
  }
  const bad = await req('/api/v1/logs/search?source=bogus');
  assert.equal(bad.r.status, 400);
  assert.equal(bad.j.error?.code, 'FNBOX_BAD_REQUEST');
  console.log('[IMP-002 AC-SEC-003] 管理员 export 与 logs 三源 200 数组；未知 source=400 FNBOX_BAD_REQUEST');
});

test('IMP-002 AC-SEC-005：管理员响应结构不变（信封/审计字段/hash 格式/200 上限）', async () => {
  const exp = await req('/api/v1/audit/export');
  assert.equal(exp.r.status, 200);
  assert.equal(exp.j.ok, true);
  assert.ok(Array.isArray(exp.j.data));
  for (const row of exp.j.data) {
    assert.ok(typeof row.ts === 'string' && typeof row.actor === 'string' && typeof row.action === 'string', '审计行应含 ts/actor/action');
    assert.ok(/^[0-9a-f]{64}$/.test(row.hash), '审计行 hash 应为 64hex（格式不变）');
    assert.ok(typeof row.prevHash === 'string', '审计行应含 prevHash');
  }
  for (const src of ['events', 'audit', 'changes']) {
    const r = await req(`/api/v1/logs/search?source=${src}`);
    assert.equal(r.r.status, 200);
    assert.equal(r.j.ok, true);
    assert.ok(Array.isArray(r.j.data));
    assert.ok(r.j.data.length <= 200, `logs/search ${src} 返回不得超过 200 条`);
  }
  console.log(`[IMP-002 AC-SEC-005] export ${exp.j.data.length} 行字段/hash 格式不变；logs 三源均 ≤200 数组`);
});

test('IMP-002 AC-SEC-004：events 分级开放与源隔离负向断言（marker 播种）', async () => {
  const pid = process.pid;
  const m = imp002SeedMarkers(pid);
  const nonAdmin = { headers: { 'x-trim-isadmin': '0' } };
  const naEvt = await req('/api/v1/logs/search?source=events', nonAdmin);
  assert.equal(naEvt.r.status, 200);
  assert.equal(naEvt.j.ok, true);
  assert.ok(Array.isArray(naEvt.j.data));
  const naText = JSON.stringify(naEvt.j);
  assert.ok(naText.includes(m.evtMarker), '非管理员 events 应读到播种 events marker');
  assert.ok(!naText.includes(m.auditMarker), 'events 响应不得含 audit marker（源隔离）');
  assert.ok(!naText.includes(m.changeMarker), 'events 响应不得含 changes marker（源隔离）');
  for (const row of naEvt.j.data) {
    for (const k of IMP002_SENSITIVE_KEYS) assert.equal(Object.prototype.hasOwnProperty.call(row, k), false, `events 记录不得含敏感键 ${k}`);
  }
  const adEvt = await req('/api/v1/logs/search?source=events');
  assert.equal(adEvt.r.status, 200);
  const adText = JSON.stringify(adEvt.j);
  assert.ok(adText.includes(m.evtMarker));
  assert.ok(!adText.includes(m.auditMarker) && !adText.includes(m.changeMarker));
  for (const row of adEvt.j.data) {
    for (const k of IMP002_SENSITIVE_KEYS) assert.equal(Object.prototype.hasOwnProperty.call(row, k), false);
  }
  const naAudit = await req('/api/v1/logs/search?source=audit', nonAdmin);
  assert.equal(naAudit.r.status, 403);
  assert.equal(naAudit.j.error?.code, 'FNBOX_FORBIDDEN');
  assert.ok(!JSON.stringify(naAudit.j).includes(m.auditMarker), '非管理员 audit 403 不得含 audit marker');
  const naChg = await req('/api/v1/logs/search?source=changes', nonAdmin);
  assert.equal(naChg.r.status, 403);
  assert.ok(!JSON.stringify(naChg.j).includes(m.changeMarker), '非管理员 changes 403 不得含 change marker');
  const adAudit = await req('/api/v1/logs/search?source=audit');
  assert.equal(adAudit.r.status, 200);
  assert.ok(JSON.stringify(adAudit.j).includes(m.auditMarker), '管理员 audit 应含播种 marker');
  const adChg = await req('/api/v1/logs/search?source=changes');
  assert.equal(adChg.r.status, 200);
  assert.ok(JSON.stringify(adChg.j).includes(m.changeMarker), '管理员 changes 应含播种 marker');
  const bad = await req('/api/v1/logs/search?source=bogus');
  assert.equal(bad.r.status, 400);
  assert.equal(bad.j.error?.code, 'FNBOX_BAD_REQUEST');
  console.log('[IMP-002 AC-SEC-004] events 对非管理员/管理员均 200 且无敏感键/异源 marker；audit/changes 非管理员 403 无 marker、管理员 200 含 marker；未知 source 400');
});

test('IMP-002 AC-SEC-006：pages/audit 三态与 id 级精确回归（logs/map/dashboard/access 仍 200）', async () => {
  const nonAdmin = { headers: { 'x-trim-isadmin': '0' } };
  const denied = await req('/api/v1/pages/audit', nonAdmin);
  assert.equal(denied.r.status, 403);
  assert.equal(denied.j.error?.code, 'FNBOX_FORBIDDEN');
  const deniedText = JSON.stringify(denied.j);
  assert.ok(!deniedText.includes('操作审计'), '非管理员 pages/audit 不得含“操作审计”区块');
  assert.ok(!deniedText.includes('变更回放'), '非管理员 pages/audit 不得含“变更回放”区块');
  for (const k of ['prevHash', 'hash', 'actor', 'action', 'before', 'after', 'planId', 'deviceUser']) {
    assert.ok(!deniedText.includes(k), `非管理员 pages/audit 响应不得含敏感字段 ${k}`);
  }
  assert.ok(!denied.j.data?.sections, '403 响应不得带 sections');
  const ok = await req('/api/v1/pages/audit');
  assert.equal(ok.r.status, 200, JSON.stringify(ok.j));
  assert.equal(ok.j.ok, true);
  assert.ok(Array.isArray(ok.j.data.sections), '管理员 pages/audit 应返回 sections 数组');
  const titles = ok.j.data.sections.map((s) => s.title).filter(Boolean);
  assert.ok(titles.some((t) => String(t).includes('操作审计')), '管理员 pages/audit 应含“操作审计”区块');
  assert.ok(titles.some((t) => String(t).includes('变更回放')), '管理员 pages/audit 应含“变更回放”区块');
  const tableTitles = ok.j.data.sections.filter((s) => s.type === 'table').map((s) => s.title);
  assert.ok(tableTitles.some((t) => String(t).includes('操作审计')) && tableTitles.some((t) => String(t).includes('变更回放')), '两区块应为 table 类型');
  for (const id of ['logs', 'map', 'dashboard', 'access']) {
    const r = await req(`/api/v1/pages/${id}`, nonAdmin);
    assert.equal(r.r.status, 200, `非管理员 /api/v1/pages/${id} 应仍 200，实际 ${r.r.status}`);
    assert.equal(r.j.data?.id, id);
  }
  console.log('[IMP-002 AC-SEC-006] pages/audit 非管理员 403 无区块/敏感字段、管理员 200 含两 table 区块；logs/map/dashboard/access 非管理员均 200');
});

test('IMP-002 AC-SEC-007：403 授权失败零写入，audit/changes 目录行数与 sha256 恒等', async () => {
  const beforeAudit = imp002JsonlSnapshot('audit');
  const beforeChanges = imp002JsonlSnapshot('changes');
  const nonAdmin = { headers: { 'x-trim-isadmin': '0' } };
  const calls = [
    ['/api/v1/audit/export', nonAdmin],
    ['/api/v1/logs/search?source=audit', nonAdmin],
    ['/api/v1/logs/search?source=changes', nonAdmin],
    ['/api/v1/pages/audit', nonAdmin],
  ];
  const results = [];
  for (const [p, opt] of calls) results.push(await req(p, opt));
  for (const r of results) assert.equal(r.r.status, 403);
  const afterAudit = imp002JsonlSnapshot('audit');
  const afterChanges = imp002JsonlSnapshot('changes');
  assert.equal(afterAudit.count, beforeAudit.count, '403 批次后 audit 行数不得变化');
  assert.equal(afterAudit.hash, beforeAudit.hash, '403 批次后 audit 内容 sha256 不得变化');
  assert.equal(afterChanges.count, beforeChanges.count, '403 批次后 changes 行数不得变化');
  assert.equal(afterChanges.hash, beforeChanges.hash, '403 批次后 changes 内容 sha256 不得变化');
  console.log(`[IMP-002 AC-SEC-007] 4 个 403 请求后 audit ${beforeAudit.count}→${afterAudit.count}、changes ${beforeChanges.count}→${afterChanges.count}，行数与哈希恒等（零写入）`);
});

test('IMP-002 AC-SEC-008：安全默认回归（未认证 401/CSRF 403/非管理员 403/路径遍历 400）', async () => {
  const unauth = await fetch(`${base}/api/v1/nav`);
  assert.equal(unauth.status, 401);
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const noCsrf = await req('/api/v1/settings/theme', { method: 'POST', body: JSON.stringify({ mode: 'dark' }) });
  assert.equal(noCsrf.r.status, 403);
  assert.equal(noCsrf.j.error?.code, 'FNBOX_FORBIDDEN');
  const nonAdminFw = await req('/api/v1/firewall', { headers: { 'x-trim-isadmin': '0' } }, csrf);
  assert.equal(nonAdminFw.r.status, 403);
  assert.equal(nonAdminFw.j.error?.code, 'FNBOX_FORBIDDEN');
  const trav = await req('/api/v1/files/download?path=' + encodeURIComponent('../../../../etc/passwd'));
  assert.equal(trav.r.status, 400);
  assert.equal(trav.j.error?.code, 'FNBOX_BAD_REQUEST');
  console.log('[IMP-002 AC-SEC-008] 未认证 401、缺失 CSRF 403、非管理员 firewall 403、路径遍历 400 均保持；IMP-001 全量用例由 test:integration 整体回归（RG-003）');
});

test('IMP-002 AC-SEC-009：logs/search 非 GET 落 404 且不返回数据，GET 仍 200', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const post = await req('/api/v1/logs/search', { method: 'POST', body: JSON.stringify({ source: 'events' }) }, csrf);
  assert.notEqual(post.r.status, 200, 'POST logs/search 不得被处理器接收为 200');
  assert.equal(post.r.status, 404);
  assert.equal(post.j.error?.code, 'FNBOX_NOT_FOUND');
  assert.ok(!Array.isArray(post.j.data), 'POST 404 响应不得含日志数组');
  const get = await req('/api/v1/logs/search?source=events');
  assert.equal(get.r.status, 200);
  assert.ok(Array.isArray(get.j.data));
  console.log('[IMP-002 AC-SEC-009] POST logs/search=404 FNBOX_NOT_FOUND 无数据；GET events 仍 200 数组');
});

test('IMP-003 AC-SEC-003：fnpack 安装口令门默认关闭、播种后缺/错口令 403、正确口令越过且无下载副作用', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const etcDir = path.join(tmp, 'etc');
  const settingsFile = path.join(etcDir, 'settings.json');
  const apply = (adminPassword) => req('/api/v1/appstore/fnpack-install/apply', {
    method: 'POST',
    body: JSON.stringify({ sourceId: 'imp-003-nonexistent-source', appKey: 'demo', version: '1.0.0', confirm: 'APPLY', adminPassword }),
  }, csrf);
  const listFpk = (dir) => {
    const out = [];
    const walk = (d) => {
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.name.endsWith('.fpk')) out.push(f);
      }
    };
    walk(dir);
    return out;
  };
  const beforeFpk = listFpk(path.join(tmp, 'var'));
  try {
    // 1) 默认空哈希（删除播种文件）：任意口令都不得被口令门 403（因子默认关闭）；后续 preview 因无登记源失败。
    fs.rmSync(settingsFile, { force: true });
    const open = await apply('whatever');
    assert.notEqual(open.r.status, 403, `空哈希默认关闭不应 403，实际 ${open.r.status}/${open.j.error?.code}`);
    assert.notEqual(open.j.error?.code, 'FNBOX_FORBIDDEN');

    // 2) 播种 legacy 64hex SHA-256 哈希（与 cmd/install_init 的 sha256sum 一致，verifyPassword 兼容旧格式）。
    const correctHash = crypto.createHash('sha256').update('imp-003-correct').digest('hex');
    fs.writeFileSync(settingsFile, JSON.stringify({ adminPasswordHash: correctHash }), { mode: 0o600 });
    const sess2 = await req('/api/v1/session');
    assert.equal(sess2.j.data.settings.adminPasswordHash, '••••••', '非空哈希应在 session 公开设置中掩码');

    // 3) 缺口令与错误口令：均 403 FNBOX_FORBIDDEN、j.ok=false，且先于 preview/download。
    const missing = await apply('');
    assert.equal(missing.r.status, 403);
    assert.equal(missing.j.error?.code, 'FNBOX_FORBIDDEN');
    assert.equal(missing.j.ok, false);
    const wrong = await apply('wrong-password');
    assert.equal(wrong.r.status, 403);
    assert.equal(wrong.j.error?.code, 'FNBOX_FORBIDDEN');
    assert.equal(wrong.j.ok, false);

    // 4) 正确口令越过口令门：不得为 403/FNBOX_FORBIDDEN（进入 preview 后因无登记源返回 4xx/5xx）。
    const passed = await apply('imp-003-correct');
    assert.notEqual(passed.r.status, 403, `正确口令应越过口令门，实际 ${passed.r.status}/${passed.j.error?.code}`);
    assert.notEqual(passed.j.error?.code, 'FNBOX_FORBIDDEN');

    // 5) 错/缺口令先于下载：tmp/var 不得新增任何 .fpk 落盘。
    const afterFpk = listFpk(path.join(tmp, 'var'));
    assert.deepEqual(afterFpk, beforeFpk, '口令门拒绝时不得产生 FPK 下载/安装副作用');

    console.log(`[IMP-003 AC-SEC-003] 空哈希=${open.r.status}/${open.j.error?.code ?? 'ok'}；缺口令=${missing.r.status}；错口令=${wrong.r.status}；正确口令=${passed.r.status}/${passed.j.error?.code ?? 'ok'}；fpk 前后=${beforeFpk.length}/${afterFpk.length}`);
  } finally {
    fs.rmSync(settingsFile, { force: true });
  }
});
