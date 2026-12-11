import test from 'node:test';
import assert from 'node:assert/strict';

test('一次性容器命令参数规范化', async () => {
  const exec = await import('../../app/server/dist/domain/docker-exec-terminal.js');

  assert.deepEqual(
    exec.normalizeOnceExec({ command: '  ps aux  ', timeout: 15 }),
    { command: 'ps aux', timeoutMs: 15_000 }
  );
  assert.deepEqual(
    exec.normalizeOnceExec({ command: 'df -h' }),
    { command: 'df -h', timeoutMs: 30_000 }
  );
  assert.throws(() => exec.normalizeOnceExec({ command: '   ' }), /请输入/);
  assert.throws(() => exec.normalizeOnceExec({ command: 'x'.repeat(4001) }), /命令过长/);
  assert.throws(() => exec.normalizeOnceExec({ command: 'ps', timeout: 0 }), /超时/);
  assert.throws(() => exec.normalizeOnceExec({ command: 'ps', timeout: 121 }), /超时/);
});
