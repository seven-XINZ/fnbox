import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeDockerLogs } from '../../app/server/dist/adapters/t3.js';

function frame(stream, text) {
  const payload = Buffer.from(text);
  const head = Buffer.alloc(8);
  head[0] = stream; head.writeUInt32BE(payload.length, 4);
  return Buffer.concat([head, payload]);
}

test('剥离 stdout/stderr 帧头并保留两路输出', () => {
  const buf = Buffer.concat([frame(1, 'out-1\n'), frame(2, 'err-2\n'), frame(1, 'out-3\n')]);
  assert.equal(decodeDockerLogs(buf), 'out-1\nerr-2\nout-3\n');
});

test('TTY 原始日志原样返回', () => {
  assert.equal(decodeDockerLogs(Buffer.from('Info App: started\nnext\n')), 'Info App: started\nnext\n');
});

test('截断帧不误吞后续文本', () => {
  const whole = frame(1, 'ok\n');
  assert.equal(decodeDockerLogs(whole.subarray(0, 10)), 'ok');
});
