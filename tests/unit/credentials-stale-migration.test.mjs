import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('凭据中心：密文库已有 AI 记录时清空 settings.json 历史明文', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-credentials-stale-'));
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
      apiKey: 'stale-plain-primary-key',
      fallback: { enabled: false, name: '', baseUrl: '', model: '', apiKey: '' },
    },
  }));
  fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify([
    {
      id: 'ai-primary',
      kind: 'ai-primary',
      label: '已有主模型',
      secretSealed: 'v1:fake-cipher',
      masked: '••••••',
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
      lastRevealedAt: null,
      revealCount: 0,
    },
  ]));

  const credentials = await import('../../app/server/dist/domain/credentials.js');
  const result = credentials.migrateAiCredentials('system');
  assert.equal(result.migrated, 0);
  assert.equal(result.skipped, 2);
  assert.equal(result.cleared, 1);

  const settings = JSON.parse(fs.readFileSync(path.join(etc, 'settings.json'), 'utf8'));
  assert.equal(settings.ai.apiKey, '');
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, 'ai-primary');
  assert.equal(stored[0].secretSealed, 'v1:fake-cipher');
  fs.rmSync(dir, { recursive: true, force: true });
});
