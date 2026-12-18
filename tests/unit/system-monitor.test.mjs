import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSystemMonitor } from '../../app/server/dist/domain/system-monitor.js';

function successfulCollectors() {
  return {
    cpu: () => ({ usage: 12.5, cores: 4 }),
    memory: () => ({ total: 8000, free: 4000, used: 4000, percent: 50 }),
    load: () => [0.5, 0.4, 0.3],
    uptime: () => 3600,
    temp: () => 42,
    disks: () => [{ fs: '/dev/sda1', size: 1000, used: 200, avail: 800, mount: '/' }],
    blockDevices: () => [{ name: 'sda', type: 'disk', size: 1000, mount: '/', model: 'Test', rota: false }],
    nets: () => [{ name: 'eth0', rx: 100, tx: 200 }],
    processes: () => [{ pid: 1, name: 'node', cpu: 1, mem: 2, rss: 3, state: 'S' }],
    ports: () => [{ address: '0.0.0.0', port: 80, proto: 'tcp', process: 'nginx' }],
    routes: () => [{ iface: 'eth0', destination: '0.0.0.0', gateway: '192.168.1.1', flags: 'UG' }],
    dns: () => ['1.1.1.1'],
  };
}

test('系统监控采集器保留完整快照并默认无降级', async () => {
  const snapshot = await collectSystemMonitor(successfulCollectors());
  assert.equal(snapshot.cpu.cores, 4);
  assert.equal(snapshot.memory.percent, 50);
  assert.deepEqual(snapshot.load, [0.5, 0.4, 0.3]);
  assert.equal(snapshot.uptime, 3600);
  assert.equal(snapshot.temp, 42);
  assert.equal(snapshot.disks.length, 1);
  assert.equal(snapshot.blockDevices.length, 1);
  assert.equal(snapshot.nets.length, 1);
  assert.equal(snapshot.processes.length, 1);
  assert.equal(snapshot.ports.length, 1);
  assert.equal(snapshot.routes.length, 1);
  assert.deepEqual(snapshot.dns, ['1.1.1.1']);
  assert.deepEqual(snapshot.degraded, []);
  assert.match(snapshot.at, /^\d{4}-\d{2}-\d{2}T/);
});

test('系统监控采集器对单个来源失败做安全降级且不伪造数据', async () => {
  const collectors = successfulCollectors();
  collectors.cpu = () => { throw new Error('cpu source unavailable'); };
  collectors.disks = async () => { throw new Error('df permission denied'); };
  collectors.load = () => { throw new Error('load invalid'); };
  collectors.nets = () => ({ name: 'bad' });

  const snapshot = await collectSystemMonitor(collectors);
  assert.deepEqual(snapshot.cpu, { usage: 0, cores: 0 });
  assert.deepEqual(snapshot.load, []);
  assert.deepEqual(snapshot.disks, []);
  assert.deepEqual(snapshot.nets, []);
  assert.equal(snapshot.degraded.length, 4);
  assert.ok(snapshot.degraded.some((item) => item.includes('CPU')));
  assert.ok(snapshot.degraded.some((item) => item.includes('磁盘')));
  assert.ok(snapshot.degraded.some((item) => item.includes('负载')));
  assert.ok(snapshot.degraded.some((item) => item.includes('网络接口')));
  assert.ok(!snapshot.degraded.some((item) => /password|token|secret/i.test(item)));
});
