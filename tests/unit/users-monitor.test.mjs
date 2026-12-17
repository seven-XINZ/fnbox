import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUsersMonitorPayload } from '../../app/server/dist/domain/users-monitor.js';

test('用户监控归一化账号、组、会话、SMB 用户与特权组', () => {
  const snapshot = normalizeUsersMonitorPayload({
    passwd: [
      'root:x:0:0:root:/root:/bin/bash',
      'seven:x:1000:1000:Seven:/home/seven:/bin/bash',
      'nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin',
      'libvirt-qemu:x:64055:64055:libvirt-qemu:/var/lib/libvirt:/usr/sbin/nologin',
      'daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin'
    ].join('\n'),
    group: [
      'root:x:0:',
      'seven:x:1000:seven',
      'sudo:x:27:seven'
    ].join('\n'),
    last: [
      'seven    pts/0        192.168.3.20     Fri Dec 11 15:30   still logged in',
      'reboot   system boot  6.18.18          Wed Dec  2 00:08   still running',
      'wtmp begins Wed Dec  2 00:08:12 2026'
    ].join('\n'),
    pdbUsers: 'seven:1000:Seven\nanna:4294967295:',
    sudoGroup: 'sudo:x:27:seven',
    wheelGroup: '',
    sudoersMain: '%sudo ALL=(ALL:ALL) ALL',
    sudoersD: '### /etc/sudoers.d/fnbox-seven\nseven ALL=(ALL) NOPASSWD:ALL',
    passwdStatus: { seven: 'seven P 2026-12-01 00:00:00 0 99999 7 -1' }
  }, { hostId: 'ssh-test' });

  assert.equal(snapshot.available, true);
  assert.equal(snapshot.users.length, 5);
  assert.equal(snapshot.users.find((row) => row.用户名 === 'seven').类型, '登录账号');
  assert.equal(snapshot.users.find((row) => row.用户名 === 'nobody').类型, '系统账号');
  assert.equal(snapshot.users.find((row) => row.用户名 === 'libvirt-qemu').类型, '系统账号');
  assert.match(snapshot.users.find((row) => row.用户名 === 'seven').密码状态, /^seven P/);
  assert.equal(snapshot.groups.length, 3);
  assert.equal(snapshot.sessions.length, 1);
  assert.equal(snapshot.sessions[0].用户, 'seven');
  assert.equal(snapshot.sessions[0].登录时间, 'Fri Dec 11 15:30');
  assert.match(snapshot.sessions[0]['退出/时长'], /still logged in/);
  assert.equal(snapshot.smbUsers.length, 2);
  assert.equal(snapshot.privilegedGroups.length, 1);
  assert.equal(snapshot.privilegedGroups[0].成员, 'seven');
  assert.equal(snapshot.sudoRules.length, 2);
  assert.equal(snapshot.sudoRules[1].来源, '/etc/sudoers.d/fnbox-seven');
  assert.match(snapshot.sudoRules[1].规则, /NOPASSWD:ALL/);
  assert.match(snapshot.summary, /登录账号 1/);
});

test('用户监控空输出不伪造登录会话', () => {
  const snapshot = normalizeUsersMonitorPayload({ passwd: '', group: '', last: '', pdbUsers: '', sudoGroup: '', wheelGroup: '' });
  assert.equal(snapshot.users.length, 0);
  assert.equal(snapshot.groups.length, 0);
  assert.equal(snapshot.sessions.length, 0);
  assert.equal(snapshot.smbUsers.length, 0);
});

test('用户监控不回传 passwd 第二字段中的密码哈希', () => {
  const secretHash = '$6$saltsalt$abcdefghijklmnopqrstuvwxyz';
  const snapshot = normalizeUsersMonitorPayload({
    passwd: `seven:${secretHash}:1000:1000:Seven:/home/seven:/bin/bash`,
    group: '',
    last: '',
    pdbUsers: '',
    sudoGroup: '',
    wheelGroup: ''
  });
  assert.equal(snapshot.users.length, 1);
  assert.equal(snapshot.users[0].用户名, 'seven');
  assert.equal(snapshot.users[0].密码状态, '未采集');
  assert.ok(!JSON.stringify(snapshot).includes(secretHash));
});
