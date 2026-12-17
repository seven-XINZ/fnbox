import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-audit-'));
process.env.TRIM_PKGVAR = tmp;
const { audit, verifyAuditChain, redactAuditValue, dataPath } = await import('../../app/server/dist/core/store.js');

test('审计详情和扩展字段递归脱敏', () => {
  const redacted = redactAuditValue({
    password: 'plain-password',
    nested: { apiKey: 'secret-key', token: 'token-value' },
    safe: 'visible',
    sealed: 'v1:iv:tag:cipher',
  });
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.nested.apiKey, '[REDACTED]');
  assert.equal(redacted.nested.token, '[REDACTED]');
  assert.equal(redacted.safe, 'visible');
  assert.equal(redacted.sealed, '[REDACTED]');
  assert.equal(redactAuditValue('-----BEGIN PRIVATE KEY-----\nabc'), '[REDACTED]');
});

test('audit 写入脱敏 JSONL 并保持哈希链可校验', () => {
  audit('seven', 'test.sensitive', 'target-1', {
    password: 'plain-password',
    apiKey: 'secret-key',
    note: 'safe-detail',
  }, { requestId: 'req-audit-1234567890', csrf: 'csrf-value' });
  audit('seven', 'test.second', 'target-2', { ok: true });

  const file = dataPath('audit', `${new Date().toISOString().slice(0, 10)}.jsonl`);
  const raw = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /plain-password|secret-key|csrf-value/);
  const rows = raw.trim().split('\n').map(JSON.parse);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].detail.password, '[REDACTED]');
  assert.equal(rows[0].detail.apiKey, '[REDACTED]');
  assert.equal(rows[0].csrf, '[REDACTED]');
  assert.equal(rows[0].requestId, 'req-audit-1234567890');
  assert.equal(verifyAuditChain().ok, true);
});

test('审计哈希链被篡改后可定位', () => {
  const file = dataPath('audit', `${new Date().toISOString().slice(0, 10)}.jsonl`);
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
  rows[0].action = 'tampered.action';
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  const result = verifyAuditChain();
  assert.equal(result.ok, false);
  assert.equal(result.brokenAt, path.basename(file));
});
