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

test('WebSocket 集线器支持按 uid 定向广播并保留全局广播', () => {
  const writesA = [];
  const writesB = [];
  const socketA = { destroyed: false, writableEnded: false, write(chunk) { writesA.push(chunk); return true; } };
  const socketB = { destroyed: false, writableEnded: false, write(chunk) { writesB.push(chunk); return true; } };
  const unregisterA = hub.registerWsClient(socketA, { uid: 'u-a' });
  const unregisterB = hub.registerWsClient(socketB, { uid: 'u-b' });

  hub.broadcastWs('notification', { id: 'N-A' }, { uid: 'u-a' });
  assert.equal(writesA.length, 1);
  assert.equal(writesB.length, 0);
  assert.match(String(writesA[0]), /"id":"N-A"/);

  hub.broadcastWs('notification', { id: 'N-ALL' });
  assert.equal(writesA.length, 2);
  assert.equal(writesB.length, 1);

  unregisterA();
  unregisterB();
});
