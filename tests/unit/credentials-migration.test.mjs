import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('凭据中心：旧 AI Key 迁移到密文库并从 settings.json 移除', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-credentials-migrate-'));
  const etc = path.join(dir, 'etc');
  fs.mkdirSync(etc, { recursive: true });
  process.env.TRIM_PKGVAR = dir;
  process.env.TRIM_PKGETC = etc;
  fs.writeFileSync(path.join(etc, 'settings.json'), JSON.stringify({
    ai: {
      enabled: true,
      provider: 'openai-compatible',
      name: '主模型',
      baseUrl: 'https://example.invalid/v1',
      model: 'model-a',
      apiKey: 'plain-primary-key',
      fallback: { enabled: true, name: '备用', baseUrl: 'http://127.0.0.1:1/v1', model: 'model-b', apiKey: 'plain-fallback-key' },
    },
  }));
  const credentials = await import('../../app/server/dist/domain/credentials.js');

  const result = credentials.migrateAiCredentials('system');
  assert.equal(result.migrated, 2);
  assert.equal(result.skipped, 0);
  assert.equal(credentials.resolveAiCredential('primary'), 'plain-primary-key');
  assert.equal(credentials.resolveAiCredential('fallback'), 'plain-fallback-key');

  const settings = JSON.parse(fs.readFileSync(path.join(etc, 'settings.json'), 'utf8'));
  assert.equal(settings.ai.apiKey, '');
  assert.equal(settings.ai.fallback.apiKey, '');
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  assert.equal(stored.length, 2);
  assert.ok(stored.every((row) => /^v1:/.test(row.secretSealed)));
  assert.doesNotMatch(JSON.stringify(stored), /plain-(primary|fallback)-key/);

  const second = credentials.migrateAiCredentials('system');
  assert.equal(second.migrated, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
