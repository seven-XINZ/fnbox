import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  proc = spawn(process.execPath, ['app/server/dist/index.js'], { env: { ...process.env, FNBOX_DEV_IDENTITY: '0', FNBOX_ACCESS_MODE: 'port', TRIM_SERVICE_PORT: String(port), TRIM_APPDEST: path.join(tmp, 'app'), TRIM_PKGVAR: path.join(tmp, 'var'), TRIM_PKGETC: path.join(tmp, 'etc'), FNBOX_PUBLIC_DIR: path.join(root, 'app/server/public'), FNBOX_MEDIA_ALLOWED_ROOTS: tmp }, stdio: 'ignore' });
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
