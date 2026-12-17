import test from 'node:test';
import assert from 'node:assert/strict';

const gateway = await import('../../app/server/dist/core/ws-gateway.js');

test('WebSocket 消息限流器在窗口内拒绝超额消息并在窗口后恢复', () => {
  const limit = gateway.createWsMessageLimiter(2, 1000);
  assert.equal(limit(1000), true);
  assert.equal(limit(1001), true);
  assert.equal(limit(1002), false);
  assert.equal(limit(2001), true);
});

test('WebSocket 升级拒绝返回 HTTP 状态行并关闭连接', () => {
  const writes = [];
  const socket = {
    destroyed: false,
    writableEnded: false,
    write(chunk) { writes.push(chunk); return true; },
    end() { this.ended = true; },
  };
  gateway.rejectWebSocketUpgrade(socket, 403, 'CSRF 失败');
  assert.equal(socket.ended, true);
  assert.match(String(writes[0]), /HTTP\/1\.1 403 Forbidden/);
  assert.match(String(writes[0]), /CSRF 失败/);
});
