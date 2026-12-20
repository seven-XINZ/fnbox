import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSensitivePlanKey,
  openPlanParams,
  redactPlanParams,
  sealPlanParams,
  PLAN_SECRET_MARKER,
  PLAN_SECRET_REDACTED,
} from '../../app/server/dist/core/plan-secrets.js';

test('计划参数敏感字段识别覆盖证书、私钥、令牌和 Webhook', () => {
  for (const key of ['cert', 'key', 'privateKey', 'apiKey', 'accessKey', 'secretKey', 'token', 'password', 'webhookUrl', 'authorization', 'env', 'environment', 'content']) {
    assert.equal(isSensitivePlanKey(key), true, `${key} 应被识别为敏感字段`);
  }
  for (const key of ['domain', 'days', 'site', 'force', 'altNames', 'enabled']) {
    assert.equal(isSensitivePlanKey(key), false, `${key} 不应被误判为密钥`);
  }
});

test('计划参数密封后可在执行期解密，API 脱敏不返回密文', () => {
  const input = {
    domain: 'upload.example',
    cert: '-----BEGIN CERTIFICATE-----\nCERT-BODY\n-----END CERTIFICATE-----',
    key: '-----BEGIN PRIVATE KEY-----\nKEY-BODY\n-----END PRIVATE KEY-----',
    env: 'DB_PASSWORD=env-test-secret\nNODE_ENV=production',
    content: 'server { listen 80; proxy_set_header Authorization "Bearer test"; }',
    nested: { apiKey: 'sk-test-secret', days: 365 },
  };
  const sealed = sealPlanParams(input);

  assert.equal(sealed.domain, 'upload.example');
  assert.equal(sealed.cert[PLAN_SECRET_MARKER], true);
  assert.match(sealed.cert.value, /^v1:/);
  assert.equal(sealed.key[PLAN_SECRET_MARKER], true);
  assert.equal(sealed.env[PLAN_SECRET_MARKER], true);
  assert.equal(sealed.content[PLAN_SECRET_MARKER], true);
  assert.equal(sealed.nested.apiKey[PLAN_SECRET_MARKER], true);
  assert.equal(sealed.nested.days, 365);
  assert.doesNotMatch(JSON.stringify(sealed), /CERT-BODY|KEY-BODY|sk-test-secret|env-test-secret|Bearer test/);

  const opened = openPlanParams(sealed);
  assert.equal(opened.cert, input.cert);
  assert.equal(opened.key, input.key);
  assert.equal(opened.env, input.env);
  assert.equal(opened.content, input.content);
  assert.equal(opened.nested.apiKey, 'sk-test-secret');

  const redacted = redactPlanParams(sealed);
  assert.equal(redacted.cert[PLAN_SECRET_REDACTED], true);
  assert.equal(redacted.key[PLAN_SECRET_REDACTED], true);
  assert.equal(redacted.env[PLAN_SECRET_REDACTED], true);
  assert.equal(redacted.content[PLAN_SECRET_REDACTED], true);
  assert.equal(redacted.nested.apiKey[PLAN_SECRET_REDACTED], true);
  assert.equal(redacted.domain, 'upload.example');
  assert.doesNotMatch(JSON.stringify(redacted), /v1:|CERT-BODY|KEY-BODY|sk-test-secret|env-test-secret|Bearer test/);
});

test('计划参数密封保持数组和普通对象结构', () => {
  const sealed = sealPlanParams({ items: [{ token: 'abc' }, { domain: 'example.com' }] });
  assert.equal(Array.isArray(sealed.items), true);
  assert.equal(sealed.items[0].token[PLAN_SECRET_MARKER], true);
  assert.equal(sealed.items[1].domain, 'example.com');
  assert.equal(openPlanParams(sealed).items[0].token, 'abc');
});
