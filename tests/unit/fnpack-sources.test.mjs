import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-fnpack-unit-'));
process.env.TRIM_PKGVAR = tmp;
process.env.FNBOX_NATIVE_CLI = path.join(tmp, 'bin', 'fnos-cli');

const mod = await import('../../app/server/dist/domain/fnpack-sources.js');
const netSafe = await import('../../app/server/dist/core/net-safe.js');

const fpkBytes = Buffer.concat([Buffer.from('FPK-UNIT-FIXTURE-'), Buffer.alloc(2048, 0x61)]);
const fpkSha = crypto.createHash('sha256').update(fpkBytes).digest('hex');
const index = {
  schema_version: '2.0',
  source_info: { name: 'unit-source' },
  apps: {
    demo: {
      display_name: 'Demo App',
      desc: '单元测试应用',
      categories: ['开发工具'],
      homepage: 'https://example.com/demo',
      releases: {
        '1.0.0': {
          changelog: '首次发布',
          packages: {
            x86: { download_url: '/demo.fpk', sha256: fpkSha, size: fpkBytes.length },
          },
        },
      },
    },
  },
};

const server = http.createServer((req, res) => {
  if (req.url === '/fnpack.json') {
    if (req.headers['if-none-match'] === '"unit-etag"') {
      res.writeHead(304, { etag: '"unit-etag"' });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', etag: '"unit-etag"' });
    res.end(JSON.stringify(index));
    return;
  }
  if (req.url === '/demo.fpk') {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(fpkBytes);
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

fs.mkdirSync(path.join(tmp, 'bin'), { recursive: true });
fs.writeFileSync(process.env.FNBOX_NATIVE_CLI, `#!/bin/sh
if [ "$1" = "--profile" ]; then shift 2; fi
if [ "$1" = "app" ] && [ "$2" = "list" ]; then
  echo '{"list":[{"appName":"demo","version":"1.0.0"}]}'
  exit 0
fi
if [ "$1" = "app" ] && [ "$2" = "install-fpk" ]; then
  echo '{"ok":true,"installed":true}'
  exit 0
fi
echo '{"ok":false}' >&2
exit 1
`, { mode: 0o755 });

const uid = '1000';
const t5Dir = path.join(tmp, 't5');
fs.mkdirSync(t5Dir, { recursive: true });
const sessionFile = path.join(t5Dir, `u${crypto.createHash('sha256').update(uid).digest('hex').slice(0, 24)}.json`);
fs.writeFileSync(sessionFile, JSON.stringify({
  accessToken: 'unit-access',
  refreshToken: 'unit-refresh',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  endpoint: baseUrl,
  scopes: ['trim.appcenter.all'],
  tier: 3,
  deviceId: 'unit-device',
  authorizedAt: new Date().toISOString(),
  user: { uid: 1000, user: 'seven' },
}), { mode: 0o600 });

test.after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('fnpack V2 索引解析：对象 apps、版本、架构、摘要与相对 URL', () => {
  const { apps, skipped } = mod.parseFnpackIndex(index, `${baseUrl}/fnpack.json`, 'x64', 'src1');
  assert.equal(skipped.length, 0);
  assert.equal(apps.length, 1);
  const app = apps[0];
  assert.equal(app.key, 'fnpack:src1:demo');
  assert.equal(app.appName, 'fnpack:src1:demo');
  assert.equal(app.upstreamAppName, 'demo');
  assert.equal(app.name, 'Demo App');
  assert.equal(app.version, '1.0.0');
  assert.equal(app.arch, 'x86');
  assert.equal(app.compatible, true);
  assert.equal(app.downloadUrl, `${baseUrl}/demo.fpk`);
  assert.equal(app.sha256, fpkSha);
  assert.equal(app.size, fpkBytes.length);
  assert.equal(app.category, '开发工具');
});

test('fnpack 数组索引：坏条目跳过，合法条目保留', () => {
  const raw = {
    apps: [
      { name: 'broken', display_name: 'Broken', releases: { '1.0.0': { packages: { x86: { download_url: '' } } } } },
      { display_name: 'Good', releases: [{ version: '2.1.0', download_url: 'https://example.com/good.fpk', sha256: 'a'.repeat(64), size: 10 }] },
    ],
  };
  const { apps, skipped } = mod.parseFnpackIndex(raw, 'https://example.com/fnpack.json', 'x64', 'src2');
  assert.equal(apps.length, 1);
  assert.equal(apps[0].upstreamAppName, 'Good');
  assert.equal(apps[0].version, '2.1.0');
  assert.equal(skipped.length, 1);
  assert.match(skipped[0].reason, /没有合法版本或下载地址/);
});

test('fnpack 空列表、缺字段与非法版本均跳过且不整源失败', () => {
  const empty = mod.parseFnpackIndex({ apps: [] }, 'https://example.com/fnpack.json', 'x64', 'src-empty');
  assert.equal(empty.apps.length, 0);
  assert.equal(empty.skipped.length, 0);

  const missing = mod.parseFnpackIndex({ apps: { broken: { display_name: 'Broken' } } }, 'https://example.com/fnpack.json', 'x64', 'src-missing');
  assert.equal(missing.apps.length, 0);
  assert.equal(missing.skipped.length, 1);
  assert.match(missing.skipped[0].reason, /没有合法版本或下载地址/);

  const invalidVersion = mod.parseFnpackIndex({
    apps: [{ display_name: 'Bad Version', releases: { 'not-a-version': { download_url: 'https://example.com/a.fpk' } } }],
  }, 'https://example.com/fnpack.json', 'x64', 'src-invalid');
  assert.equal(invalidVersion.apps.length, 0);
  assert.equal(invalidVersion.skipped.length, 1);
});

test('fnpack 端口占位符与带协议后缀的端口被归一化', () => {
  const raw = {
    apps: {
      placeholder: { display_name: '占位端口', service_port: '${APP_PORT}', releases: { '1.0.0': { packages: { x86: { download_url: 'https://example.com/a.fpk' } } } } },
      tcp: { display_name: 'TCP 端口', service_port: '8080/tcp', releases: { '1.0.0': { packages: { x86: { download_url: 'https://example.com/b.fpk' } } } } },
    },
  };
  const { apps } = mod.parseFnpackIndex(raw, 'https://example.com/fnpack.json', 'x64', 'src-port');
  assert.equal(apps.find((app) => app.name === '占位端口')?.servicePort, '');
  assert.equal(apps.find((app) => app.name === 'TCP 端口')?.servicePort, '8080');
});

test('fnpack 架构不匹配时保留条目并标记不可安装', () => {
  const raw = { apps: { demo: { releases: { '1.0.0': { packages: { x86: { download_url: 'https://example.com/demo.fpk' } } } } } } };
  const { apps, skipped } = mod.parseFnpackIndex(raw, 'https://example.com/fnpack.json', 'arm64', 'src3');
  assert.equal(apps.length, 1);
  assert.equal(apps[0].compatible, false);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0].reason, /当前架构/);
});

test('fnpack URL 安全策略默认拒绝内网，显式放行后允许本机源', async () => {
  await assert.rejects(netSafe.assertSafeHttpUrl('http://127.0.0.1:1/fnpack.json', false), /内网/);
  await assert.rejects(netSafe.assertSafeHttpUrl('http://169.254.169.254/latest/meta-data', true), /云元数据/);
  const url = await netSafe.assertSafeHttpUrl(`${baseUrl}/fnpack.json`, true);
  assert.equal(url.hostname, '127.0.0.1');
});

test('fnpack 安全 DNS lookup 兼容 Node all 模式回调', async () => {
  const lookup = netSafe.createSafeLookup(true);
  const allAddresses = await new Promise((resolve, reject) => {
    lookup('localhost', { all: true }, (err, address) => (err ? reject(err) : resolve(address)));
  });
  assert.ok(Array.isArray(allAddresses));
  assert.ok(allAddresses.length > 0);
  for (const item of allAddresses) {
    assert.equal(typeof item.address, 'string');
    assert.equal(typeof item.family, 'number');
  }
  const singleAddress = await new Promise((resolve, reject) => {
    lookup('localhost', {}, (err, address) => (err ? reject(err) : resolve(address)));
  });
  assert.equal(typeof singleAddress, 'string');
});

test('fnpack 源 CRUD、同步、304 缓存、安装状态与删除', async () => {
  await assert.rejects(
    mod.createFnpackSource({ name: '错误类型', url: 'https://example.com/fnpack.json', type: 'other' }, 'unit'),
    /暂不支持该源类型/,
  );
  const created = await mod.createFnpackSource({
    name: '单元源', url: `${baseUrl}/fnpack.json`, priority: 20, enabled: true, allowInternal: true,
  }, 'unit');
  assert.equal(created.length, 1);
  const sourceId = created[0].id;

  const sync = await mod.syncFnpackSource(sourceId, 'unit');
  assert.equal(sync.cached, false);
  assert.equal(sync.apps.length, 1);
  assert.equal(sync.apps[0].sourceName, '单元源');

  const health = mod.fnpackSourceHealth();
  assert.equal(health[0].cacheAvailable, true);
  assert.equal(health[0].skippedCount, 0);
  assert.ok(health[0].cacheSha256);

  const second = await mod.syncFnpackSource(sourceId, 'unit');
  assert.equal(second.cached, true);

  await mod.updateFnpackSource(sourceId, { url: 'http://127.0.0.1:1/fnpack.json' }, 'unit');
  const offline = await mod.syncFnpackSource(sourceId, 'unit');
  assert.equal(offline.cached, true);
  assert.equal(offline.apps.length, 1);

  const installed = mod.loadFnpackApps(new Map([['demo', { appName: 'demo', version: '1.0.0' }]]));
  assert.equal(installed[0].installed, true);
  assert.equal(installed[0].canUpgrade, false);
  const upgrade = mod.loadFnpackApps(new Map([['demo', { appName: 'demo', version: '0.9.0' }]]));
  assert.equal(upgrade[0].canUpgrade, true);

  const updated = await mod.updateFnpackSource(sourceId, { name: '单元源改', enabled: false }, 'unit');
  assert.equal(updated[0].name, '单元源改');
  assert.equal(updated[0].enabled, false);

  const deleted = mod.deleteFnpackSource(sourceId, 'unit');
  assert.equal(deleted.length, 0);
  assert.equal(fs.existsSync(path.join(tmp, 'sources', `${sourceId}.json`)), false);
});

test('fnpack 安装预览与 APPLY 安装链路：摘要校验、下载、CLI、读回', async () => {
  const created = await mod.createFnpackSource({
    name: '安装源', url: `${baseUrl}/fnpack.json`, priority: 10, enabled: true, allowInternal: true,
  }, 'unit');
  const sourceId = created[0].id;
  await mod.syncFnpackSource(sourceId, 'unit');

  const preview = await mod.previewFnpackInstall(uid, { sourceId, appKey: 'demo', version: '1.0.0' });
  assert.equal(preview.installed, true);
  assert.equal(preview.currentVersion, '1.0.0');
  assert.equal(preview.app.upstreamAppName, 'demo');
  assert.match(preview.willWrite.downloadUrl, /\/demo\.fpk$/);
  assert.match(preview.willWrite.appDir, /demo$/);
  assert.ok(preview.risks.length >= 3);
  assert.match(preview.rollback, /卸载/);

  await assert.rejects(
    mod.applyFnpackInstall(uid, { sourceId, appKey: 'demo', version: '1.0.0', confirm: 'YES' }, 'unit'),
    /APPLY/,
  );

  const result = await mod.applyFnpackInstall(uid, { sourceId, appKey: 'demo', version: '1.0.0', confirm: 'APPLY' }, 'unit');
  assert.equal(result.action, 'install-fpk');
  assert.ok(fs.existsSync(result.path));
  assert.equal(result.readback.appName, 'demo');
  assert.equal(fs.statSync(result.path).size, fpkBytes.length);
});
