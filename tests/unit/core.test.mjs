import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError, asAppError } from '../../app/server/dist/core/errors.js';

test('未知异常收敛为 AppError', () => {
  const e = asAppError(new Error('boom'));
  assert.equal(e.code, 'FNBOX_INTERNAL');
  assert.match(e.message, /boom/);
});
test('AppError 带 hint 与可重试位', () => {
  const e = new AppError('FNBOX_CONFLICT', '版本冲突', '刷新后重试');
  assert.equal(e.code, 'FNBOX_CONFLICT');
  assert.equal(e.hint, '刷新后重试');
});
