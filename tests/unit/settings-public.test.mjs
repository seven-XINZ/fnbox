import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('公开设置掩码 AI Key 与 Webhook URL，不泄露密文库存在性之外的明文', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-settings-public-'));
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
      apiKey: 'plain-ai-key',
      fallback: { enabled: false, name: '', baseUrl: '', model: '', apiKey: '' },
    },
    notify: { enabled: true, webhookUrl: 'https://hooks.example.invalid/secret-token' },
  }));
  fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify([
    { id: 'ai-primary', kind: 'ai-primary', label: '主模型', secretSealed: 'v1:fake-cipher', masked: '••••••', createdAt: '2026-12-18T00:00:00.000Z', updatedAt: '2026-12-18T00:00:00.000Z', revealCount: 0 },
  ]));

  const settings = await import('../../app/server/dist/core/settings.js');
  const pub = settings.publicSettings();

  assert.equal(pub.ai.apiKey, '••••••');
  assert.equal(pub.ai.fallback.apiKey, '');
  assert.equal(pub.notify.webhookUrl, '••••••');
  assert.doesNotMatch(JSON.stringify(pub), /plain-ai-key|secret-token|v1:fake-cipher/);

  fs.rmSync(dir, { recursive: true, force: true });
});
