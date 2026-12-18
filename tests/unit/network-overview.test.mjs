import test from 'node:test';
import assert from 'node:assert/strict';
import { collectNetworkOverview } from '../../app/server/dist/domain/network-overview.js';

test('网络概览聚合接口、流量、端口、路由和 DNS 且默认无降级', async () => {
  const snapshot = await collectNetworkOverview({
    interfaces: () => [{ name: 'eth0', address: '192.168.3.20', family: 'IPv4', internal: false, cidr: '192.168.3.0/24' }],
    traffic: () => [{ name: 'eth0', rx: 1024, tx: 2048 }],
    ports: () => [{ address: '0.0.0.0', port: 443, proto: 'tcp', process: 'nginx' }],
    routes: () => [{ iface: 'eth0', destination: '0.0.0.0', gateway: '192.168.3.1', flags: 'UG' }],
    dns: () => ['192.168.3.1'],
  });

  assert.match(snapshot.at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(snapshot.interfaces[0].name, 'eth0');
  assert.equal(snapshot.traffic[0].rx, 1024);
  assert.equal(snapshot.ports[0].port, 443);
  assert.equal(snapshot.routes[0].gateway, '192.168.3.1');
  assert.deepEqual(snapshot.dns, ['192.168.3.1']);
  assert.deepEqual(snapshot.degraded, []);
});

test('网络采集器失败或返回非法结构时安全降级并脱敏', async () => {
  const snapshot = await collectNetworkOverview({
    interfaces: () => { throw new Error('password=super-secret'); },
    traffic: () => null,
    ports: () => [{ address: '0.0.0.0', port: 'not-a-port', proto: 'tcp', process: 'x' }],
    routes: () => { throw new Error('route source unavailable'); },
    dns: () => [123],
  });

  assert.deepEqual(snapshot.interfaces, []);
  assert.deepEqual(snapshot.traffic, []);
  assert.deepEqual(snapshot.ports, []);
  assert.deepEqual(snapshot.routes, []);
  assert.deepEqual(snapshot.dns, []);
  assert.equal(snapshot.degraded.length, 5);
  assert.ok(snapshot.degraded.some((item) => item.includes('网络接口')));
  assert.ok(snapshot.degraded.some((item) => item.includes('网卡流量')));
  assert.ok(snapshot.degraded.some((item) => item.includes('监听端口')));
  assert.ok(snapshot.degraded.some((item) => item.includes('路由')));
  assert.ok(snapshot.degraded.some((item) => item.includes('DNS')));
  assert.ok(!JSON.stringify(snapshot).includes('super-secret'));
});
