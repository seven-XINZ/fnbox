import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-site-inventory-'));
process.env.TRIM_PKGVAR = dataDir;

function site(file, domain, overrides = {}) {
  return {
    file,
    domain,
    listen: '80',
    tls: false,
    upstream: '',
    root: '/srv/site',
    certificate: '',
    block: 1,
    enabled: true,
    global: false,
    type: '静态',
    group: '',
    note: '',
    ...overrides
  };
}

const snapshot = {
  checkedAt: '2026-12-14T00:00:00.000Z',
  sites: [
    site('a.conf', 'a.example.com'),
    site('b.conf', 'a.example.com'),
    site('disabled.conf', 'off.example.com', { enabled: false }),
    site('proxy.conf', 'proxy.example.com', { type: '反向代理', root: '', upstream: 'http://127.0.0.1:8080' })
  ],
  globals: [site('00-global.conf', 'global', { global: true, type: '其他', root: '', upstream: '' })]
};

test('站点接管扫描分类未登记、停用、全局和重复域名', async () => {
  const { buildSiteInventory } = await import('../../app/server/dist/domain/site-inventory.js');
  const report = buildSiteInventory(snapshot, {});
  assert.equal(report.total, 5);
  assert.equal(report.external, 3);
  assert.equal(report.disabled, 1);
  assert.equal(report.global, 1);
  assert.equal(report.conflicts, 1);
  assert.deepEqual(report.conflictGroups[0].files, ['a.conf', 'b.conf']);
  const conflictItems = report.items.filter((item) => item.conflict);
  assert.equal(conflictItems.length, 2);
});

test('站点导入登记只写 fnbox 数据并跳过全局配置', async () => {
  const { importSiteInventory } = await import('../../app/server/dist/domain/site-inventory.js');
  const result = await importSiteInventory(['a.conf', '00-global.conf', 'missing.conf'], snapshot, 'tester');
  assert.deepEqual(result.imported, ['a.conf']);
  assert.deepEqual(result.skipped, ['00-global.conf', 'missing.conf']);
  assert.equal(result.report.registered, 1);
  const file = path.join(dataDir, 'sites-inventory.json');
  assert.ok(fs.existsSync(file));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved['a.conf'].status, 'registered');
  assert.equal(saved['a.conf'].actor, 'tester');
});

test('空选择不会写入登记文件', async () => {
  const { importSiteInventory } = await import('../../app/server/dist/domain/site-inventory.js');
  await assert.rejects(() => importSiteInventory([], snapshot, 'tester'), /请选择要登记的站点/);
});
