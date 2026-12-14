import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-site-changes-'));
process.env.TRIM_PKGVAR = dataDir;

fs.mkdirSync(path.join(dataDir, 'audit'), { recursive: true });
fs.mkdirSync(path.join(dataDir, 'site-backups'), { recursive: true });

const auditRows = [
  {
    ts: '2026-12-14T08:00:00.000Z',
    actor: 'seven',
    action: 'sites.save',
    target: 'openresty/a.conf',
    detail: { bytes: 123 },
  },
  {
    ts: '2026-12-14T09:00:00.000Z',
    actor: 'seven',
    action: 'certs.apply',
    target: 'a.example.com',
    detail: { domain: 'a.example.com' },
  },
  {
    ts: '2026-12-14T10:00:00.000Z',
    actor: 'seven',
    action: 'sites.save',
    target: 'openresty/other.conf',
    detail: { bytes: 456 },
  },
];

fs.writeFileSync(path.join(dataDir, 'audit', '2026-12-14.jsonl'), auditRows.map((row) => JSON.stringify(row)).join('\n') + '\n');
const backupFile = path.join(dataDir, 'site-backups', 'a-2026-12-14T07-00-00.000Z.conf');
fs.writeFileSync(backupFile, 'server {}\n');
fs.utimesSync(backupFile, new Date('2026-12-14T07:00:00.000Z'), new Date('2026-12-14T07:00:00.000Z'));

test('站点变更时间线聚合审计和备份并按时间倒序', async () => {
  const { listSiteChanges } = await import('../../app/server/dist/domain/site-changes.js');
  const result = listSiteChanges('a.conf', 'a.example.com', 100);

  assert.equal(result.file, 'a.conf');
  assert.equal(result.events.length, 3);
  assert.deepEqual(result.events.map((event) => event.action), [
    'certs.apply',
    'sites.save',
    'sites.backup-file',
  ]);
  assert.equal(result.events[0].kind, 'certificate');
  assert.equal(result.events[1].kind, 'config');
  assert.equal(result.events[2].source, 'backup');
});

test('站点变更接口拒绝非法文件名', async () => {
  const { listSiteChanges } = await import('../../app/server/dist/domain/site-changes.js');
  assert.throws(() => listSiteChanges('../etc/passwd'), /站点配置文件名不合法/);
});
