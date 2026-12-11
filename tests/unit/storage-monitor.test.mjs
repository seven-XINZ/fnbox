import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeStorageMonitorPayload } from '../../app/server/dist/domain/storage-monitor.js';

test('存储监控归一化磁盘、SMART、RAID、LVM 与只读电源记录', () => {
  const snapshot = normalizeStorageMonitorPayload({
    lsblk: {
      blockdevices: [
        { name: 'sda', type: 'disk', size: 128849018880, model: 'Samsung SSD', rota: false, serial: 'S1', children: [
          { name: 'sda2', type: 'part', size: 68681457664, mountpoint: '/' }
        ] },
        { name: 'sdb', type: 'disk', size: 4000787030016, model: 'ST4000', rota: true, serial: 'Z1' }
      ]
    },
    smart: [{
      device: '/dev/sda',
      type: 'scsi',
      json: {
        model_name: 'Samsung SSD',
        serial_number: 'S1',
        smart_status: { passed: true },
        temperature: { current: 36 },
        power_on_time: { hours: 1234 },
        device: { name: '/dev/sda' }
      }
    }],
    raids: [{
      device: '/dev/md0',
      detail: 'Raid Level : raid1\nState : clean\nArray Size : 3907029168\nRaid Devices : 2\nArray UUID : 84b3:2304'
    }],
    lvm: {
      pvs: '/dev/sdb1|trim-vg|4000787030016|1048576',
      vgs: 'trim-vg|4000787030016|1048576|1',
      lvs: 'trim_vol|trim-vg|4000787030016|1'
    },
    power: {
      boot: '2026-12-10 01:00:00',
      uptime: 'up 1 day, 2 hours',
      system: 'running',
      who: 'system boot  2026-12-10 01:00',
      last: 'reboot   system boot  6.18.18 2026-12-10 01:00'
    }
  }, { hostId: 'ssh-test' });

  assert.equal(snapshot.available, true);
  assert.equal(snapshot.channel, 'ssh-privileged-readonly');
  assert.equal(snapshot.hostId, 'ssh-test');
  assert.ok(snapshot.disks.some((row) => row.设备 === 'sda2' && row.挂载 === '/'));
  assert.equal(snapshot.smart[0].健康, '通过');
  assert.equal(snapshot.smart[0].温度, '36℃');
  assert.equal(snapshot.raids[0].级别, 'raid1');
  assert.equal(snapshot.raids[0].状态, 'clean');
  assert.equal(snapshot.lvm.length, 3);
  assert.ok(snapshot.power.some((row) => row.项目 === 'systemd 运行状态' && row.值 === 'running'));
  assert.ok(snapshot.power.some((row) => row.项目 === '重启/关机记录'));
});

test('存储监控在缺少 SMART 时保留只读覆盖状态而不是伪造健康', () => {
  const snapshot = normalizeStorageMonitorPayload({
    lsblk: { blockdevices: [{ name: 'sdb', type: 'disk', size: 1000, rota: true }] },
    smart: [],
    raids: [],
    lvm: {},
    power: {}
  });
  assert.equal(snapshot.disks.length, 1);
  assert.equal(snapshot.smart.length, 0);
  assert.match(snapshot.errors.join(' '), /SMART/);
});
