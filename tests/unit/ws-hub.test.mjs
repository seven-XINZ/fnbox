import test from 'node:test';
import assert from 'node:assert/strict';

const hub = await import('../../app/server/dist/core/ws-hub.js');

test('WebSocket 业务推送集线器向已注册连接广播并在注销后停止', () => {
  const writes = [];
  const socket = {
    destroyed: false,
    writableEnded: false,
    write(chunk) { writes.push(chunk); return true; },
  };
  const unregister = hub.registerWsClient(socket);
  hub.broadcastWs('notification', { id: 'N-1', title: '测试' });
  assert.equal(writes.length, 1);
  assert.match(String(writes[0]), /"type":"notification"/);
  assert.match(String(writes[0]), /"id":"N-1"/);
  unregister();
  hub.broadcastWs('notification', { id: 'N-2' });
  assert.equal(writes.length, 1);
});
