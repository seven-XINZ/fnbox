import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSharesMonitorPayload } from '../../app/server/dist/domain/shares-monitor.js';

test('共享监控归一化 SMB 配置、会话、NFS 导出与监听', () => {
  const snapshot = normalizeSharesMonitorPayload({
    services: { smbd: 'active', nmbd: 'active', nfsServer: 'inactive' },
    testparm: [
      'Load smb config files',
      '[global]',
      '   workgroup = WORKGROUP',
      '[media]',
      '   path = /vol1/1000/media',
      '   guest ok = no',
      '   read only = no',
      '   valid users = seven',
      '   hosts allow = 192.168.3.'
    ].join('\n'),
    smbSessions: [
      'PID     Username     Group        Machine                                   Protocol Version',
      '------------------------------------------------------------------------------------------------',
      '12345   seven        seven        192.168.3.20 (ipv4:192.168.3.20:51000)   SMB3_11'
    ].join('\n'),
    nfsExports: '/vol1/1000/share 192.168.3.0/24(rw,sync,no_root_squash)',
    listeners: 'tcp 0 0 0.0.0.0:445 0.0.0.0:* LISTEN 123/smbd\ntcp 0 0 0.0.0.0:2049 0.0.0.0:* LISTEN 456/nfsd',
    pdbUsers: 'seven:1000:Seven\nadmin:1001:Admin'
  }, { hostId: 'ssh-test' });

  assert.equal(snapshot.available, true);
  assert.equal(snapshot.services.length, 3);
  assert.equal(snapshot.shares.length, 2);
  assert.equal(snapshot.shares[0].共享, '[global]');
  assert.equal(snapshot.shares[0].路径, '全局配置');
  const media = snapshot.shares.find((row) => row.共享 === 'media');
  assert.equal(media.路径, '/vol1/1000/media');
  assert.equal(media.来宾访问, '禁止');
  assert.equal(media.只读, '否');
  assert.equal(media.有效用户, 'seven');
  assert.equal(snapshot.smbSessions.length, 1);
  assert.equal(snapshot.smbSessions[0].用户, 'seven');
  assert.equal(snapshot.nfsExports[0].客户端, '192.168.3.0/24');
  assert.equal(snapshot.listeners.length, 2);
  assert.equal(snapshot.smbUsers.length, 2);
  assert.match(snapshot.summary, /SMB 共享 2/);
});

test('共享监控在空输出时不伪造会话和导出', () => {
  const snapshot = normalizeSharesMonitorPayload({ services: {}, testparm: '', smbSessions: '', nfsExports: '', listeners: '', pdbUsers: '' });
  assert.equal(snapshot.shares.length, 0);
  assert.equal(snapshot.smbSessions.length, 0);
  assert.equal(snapshot.nfsExports.length, 0);
  assert.equal(snapshot.listeners.length, 0);
});
