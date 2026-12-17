import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-appstore-action-'));
process.env.TRIM_PKGVAR = tmp;
const callLog = path.join(tmp, 'cli-calls.log');
process.env.CALL_LOG = callLog;
process.env.FNBOX_NATIVE_CLI = path.join(tmp, 'bin', 'fnos-cli');

const mod = await import('../../app/server/dist/domain/appstore.js');

fs.mkdirSync(path.join(tmp, 'bin'), { recursive: true });
fs.writeFileSync(process.env.FNBOX_NATIVE_CLI, `#!/bin/sh
echo "$@" >> "$CALL_LOG"
if [ "$1" = "--profile" ]; then shift 2; fi
if [ "$1" = "app" ]; then
  echo '{"ok":true,"action":"fixture"}'
  exit 0
fi
echo '{"ok":false}' >&2
exit 1
`, { mode: 0o755 });

const uid = '1000';
const t5Dir = path.join(tmp, 't5');
fs.mkdirSync(t5Dir, { recursive: true });
const sessionFile = path.join(t5Dir, `u${crypto.createHash('sha256').update(uid).digest('hex').slice(0, 24)}.json`);
fs.writeFileSync(sessionFile, JSON.stringify({
  accessToken: 'unit-access',
  refreshToken: 'unit-refresh',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  endpoint: 'http://127.0.0.1:1',
  scopes: ['trim.appcenter.all'],
  tier: 3,
  deviceId: 'unit-device',
  authorizedAt: new Date().toISOString(),
  user: { uid: 1000, user: 'seven' },
}), { mode: 0o600 });

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function readCalls() {
  try { return fs.readFileSync(callLog, 'utf8').trim().split('\n').filter(Boolean); }
  catch { return []; }
}

function findAuditLines() {
  const auditDir = path.join(tmp, 'audit');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.jsonl')) files.push(full);
    }
  };
  try { walk(auditDir); } catch { return []; }
  return files.flatMap((file) => fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean));
}

test('appstore 红/黄动作确认词在调用原生 CLI 前校验，成功动作写审计', async () => {
  await assert.rejects(
    mod.appAction(uid, { action: 'install', appName: 'demo', version: '1.0.0' }, 'unit', ''),
    /APPLY/,
  );
  await assert.rejects(
    mod.appAction(uid, { action: 'start', appName: 'demo' }, 'unit', 'APPLY'),
    /YES/,
  );
  assert.deepEqual(readCalls(), [], '确认词缺失时不得调用原生应用中心 CLI');

  const started = await mod.appAction(uid, { action: 'start', appName: 'demo' }, 'unit', 'YES');
  assert.equal(started.action, 'start');
  assert.match(readCalls().at(-1) ?? '', /app start demo --yes/);

  const uninstalled = await mod.appAction(uid, { action: 'uninstall', appName: 'demo' }, 'unit', 'APPLY');
  assert.equal(uninstalled.action, 'uninstall');
  assert.match(readCalls().at(-1) ?? '', /app uninstall demo --yes/);

  const auditLines = findAuditLines();
  assert.ok(auditLines.some((line) => line.includes('appstore.action') && line.includes('"target":"start"') && line.includes('"ok":true')));
  assert.ok(auditLines.some((line) => line.includes('appstore.action') && line.includes('"target":"uninstall"') && line.includes('"ok":true')));
});
