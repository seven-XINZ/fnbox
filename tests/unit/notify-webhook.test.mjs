import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-notify-webhook-'));
const etc = path.join(dir, 'etc');
fs.mkdirSync(etc, { recursive: true });
process.env.TRIM_PKGVAR = dir;
process.env.TRIM_PKGETC = etc;

const channels = await import('../../app/server/dist/domain/notify-channels.js');

test('P2-09 Webhook 保存到密文库且 settings.json 不留明文', () => {
  const result = channels.saveNotifyWebhook('https://hooks.example.invalid/secret?token=abc', 'tester');
  assert.equal(result.hasWebhook, true);
  assert.equal(result.masked, '••••••');

  const settings = JSON.parse(fs.readFileSync(path.join(etc, 'settings.json'), 'utf8'));
  assert.equal(settings.notify.webhookUrl, '');
  assert.doesNotMatch(JSON.stringify(settings), /secret\?token=abc/);

  const credentials = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  const webhook = credentials.find((item) => item.id === 'notify-webhook');
  assert.ok(webhook);
  assert.equal(webhook.kind, 'webhook');
  assert.match(webhook.secretSealed, /^v1:/);
  assert.equal(channels.resolveNotifyWebhookUrl(), 'https://hooks.example.invalid/secret?token=abc');
});

test('P2-09 Webhook 非法协议拒绝且不写密文', () => {
  assert.throws(
    () => channels.saveNotifyWebhook('ftp://hooks.example.invalid/x', 'tester'),
    (error) => error.code === 'FNBOX_BAD_REQUEST',
  );
  const credentialsPath = path.join(dir, 'credentials.json');
  const credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
  assert.equal(credentials.some((item) => item.id === 'notify-webhook'), true);
});

test('P2-09 清空 Webhook 删除密文与设置字段', () => {
  const result = channels.clearNotifyWebhook('tester');
  assert.equal(result.hasWebhook, false);
  assert.equal(channels.resolveNotifyWebhookUrl(), '');
  const credentials = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  assert.equal(credentials.some((item) => item.id === 'notify-webhook'), false);
  const settings = JSON.parse(fs.readFileSync(path.join(etc, 'settings.json'), 'utf8'));
  assert.equal(settings.notify.webhookUrl, '');
});

test('P2-09 历史明文 Webhook 启动迁移到密文库', () => {
  fs.writeFileSync(path.join(etc, 'settings.json'), JSON.stringify({
    notify: { enabled: true, webhookUrl: 'https://legacy.example.invalid/hook' },
  }));
  const result = channels.migrateNotifyWebhook('system');
  assert.equal(result.migrated, 1);
  assert.equal(result.cleared, 1);
  assert.equal(channels.resolveNotifyWebhookUrl(), 'https://legacy.example.invalid/hook');
  const settings = JSON.parse(fs.readFileSync(path.join(etc, 'settings.json'), 'utf8'));
  assert.equal(settings.notify.webhookUrl, '');
  const credentials = JSON.parse(fs.readFileSync(path.join(dir, 'credentials.json'), 'utf8'));
  assert.match(credentials.find((item) => item.id === 'notify-webhook').secretSealed, /^v1:/);
});
