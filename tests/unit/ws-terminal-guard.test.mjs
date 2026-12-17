import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalWsGuard, isOversizedWsFrame } from '../../app/server/dist/core/ws-terminal.js';
import { parseWsFrames } from '../../app/server/dist/core/ws.js';

function createMockSocket() {
  const writes = [];
  const socket = {
    destroyed: false,
    writableEnded: false,
    write(buffer) {
      writes.push(Buffer.from(buffer));
      return true;
    },
    end() {
      this.writableEnded = true;
    },
  };
  return { socket, writes };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function closeCode(writes) {
  const frame = parseWsFrames(Buffer.concat(writes)).frames.find((item) => item.opcode === 0x8);
  return frame ? frame.payload.readUInt16BE(0) : null;
}

test('终端帧超过 256KiB 时判定为超大帧', () => {
  assert.equal(isOversizedWsFrame(256 * 1024), false);
  assert.equal(isOversizedWsFrame(256 * 1024 + 1), true);
  assert.equal(isOversizedWsFrame(Number.NaN), false);
});

test('终端守护在心跳无 Pong 时以 1001 关闭', async () => {
  const { socket, writes } = createMockSocket();
  const guard = createTerminalWsGuard(socket, { heartbeatIntervalMs: 20, idleTimeoutMs: 10_000 });
  await wait(70);
  guard.stop();
  assert.equal(socket.writableEnded, true);
  assert.equal(closeCode(writes), 1001);
});

test('终端守护收到 Pong 后保持连接', async () => {
  const { socket, writes } = createMockSocket();
  const guard = createTerminalWsGuard(socket, { heartbeatIntervalMs: 20, idleTimeoutMs: 10_000 });
  const pongTimer = setInterval(() => guard.markPong(), 10);
  await wait(70);
  clearInterval(pongTimer);
  guard.stop();
  assert.equal(socket.writableEnded, false);
  assert.ok(writes.some((buffer) => parseWsFrames(buffer).frames.some((frame) => frame.opcode === 0x9)));
});

test('终端守护在空闲超时后以 1001 关闭', async () => {
  const { socket, writes } = createMockSocket();
  const guard = createTerminalWsGuard(socket, { heartbeatIntervalMs: 100_000, idleTimeoutMs: 30 });
  await wait(260);
  guard.stop();
  assert.equal(socket.writableEnded, true);
  assert.equal(closeCode(writes), 1001);
});

test('终端守护 stop 后不再发送关闭帧', async () => {
  const { socket, writes } = createMockSocket();
  const guard = createTerminalWsGuard(socket, { heartbeatIntervalMs: 20, idleTimeoutMs: 10_000 });
  guard.stop();
  await wait(50);
  assert.equal(socket.writableEnded, false);
  assert.equal(writes.length, 0);
});
