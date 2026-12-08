import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readReleaseGate } from '../../server/lib/release-gate-state.js';

test('release gate 缺失/正常/版本过期三种状态', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-gate-'));
  assert.equal(readReleaseGate(root, '1.20.1').status, 'missing');
  fs.mkdirSync(path.join(root, 'release'), { recursive: true });
  fs.writeFileSync(path.join(root, 'release/release-gate-latest.json'), JSON.stringify({ version: '1.20.0', pass: true, procedureHash: 'a'.repeat(20) }));
  const stale = readReleaseGate(root, '1.20.1');
  assert.equal(stale.status, 'stale');
  assert.deepEqual(stale.warnings, ['RELEASE_GATE_VERSION_MISMATCH:1.20.0!=1.20.1']);
  fs.rmSync(root, { recursive: true, force: true });
});
