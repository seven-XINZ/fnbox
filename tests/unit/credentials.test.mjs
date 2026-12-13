import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('凭据中心：加密存储、掩码、限时查看、更新保留与删除', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-credentials-test-'));
  const etc = path.join(dir, 'etc');
  fs.mkdirSync(etc, { recursive: true });
  process.env.TRIM_PKGVAR = dir;
  process.env.TRIM_PKGETC = etc;
  const credentials = await import('../../app/server/dist/domain/credentials.js');

  const created = credentials.upsertCredential({
    kind: 'ai-primary',
    label: '主模型',
    username: 'primary',
    secret: 'sk-test-secret-123456',
  }, 'tester');
  assert.equal(created.hasSecret, true);
  assert.match(created.masked, /sk-t/);
  assert.doesNotMatch(JSON.stringify(created), /sk-test-secret-123456/);

  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  assert.equal(raw.length, 1);
  assert.match(raw[0].secretSealed, /^v1:/);
  assert.doesNotMatch(JSON.stringify(raw), /sk-test-secret-123456/);

  const revealed = credentials.revealCredential(created.id, 'tester');
  assert.equal(revealed.secret, 'sk-test-secret-123456');
  assert.equal(revealed.expiresInSec, 30);
  const auditLines = fs.readFileSync(path.join(dir, 'audit', `${new Date().toISOString().slice(0, 10)}.jsonl`), 'utf8');
  assert.match(auditLines, /credential\.reveal/);
  assert.match(auditLines, /ai-primary/);

  const updated = credentials.upsertCredential({ id: created.id, kind: 'ai-primary', label: '主模型改名', username: 'primary' }, 'tester');
  assert.equal(updated.label, '主模型改名');
  assert.equal(updated.hasSecret, true);
  assert.equal(credentials.revealCredential(created.id, 'tester').secret, 'sk-test-secret-123456');

  credentials.deleteCredential(created.id, 'tester');
  assert.deepEqual(credentials.listCredentials(), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
