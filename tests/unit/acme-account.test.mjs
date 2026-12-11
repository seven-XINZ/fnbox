import test from 'node:test';
import assert from 'node:assert/strict';

test('ACME CA 与邮箱规范化', async () => {
  const acme = await import('../../app/server/dist/domain/acme.js');

  assert.equal(acme.normalizeAcmeCa(''), 'letsencrypt');
  assert.equal(acme.normalizeAcmeCa('PROD'), 'letsencrypt');
  assert.equal(acme.normalizeAcmeCa('staging'), 'letsencrypt-staging');
  assert.throws(() => acme.normalizeAcmeCa('zerossl'), /不支持的 ACME CA/);

  assert.equal(acme.normalizeAcmeEmail('  admin@example.com  '), 'admin@example.com');
  assert.equal(acme.normalizeAcmeEmail(''), '');
  assert.throws(() => acme.normalizeAcmeEmail('not-an-email'), /邮箱格式不正确/);
});
