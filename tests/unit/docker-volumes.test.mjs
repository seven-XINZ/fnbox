import test from 'node:test';
import assert from 'node:assert/strict';
import { attachVolumeContainers } from '../../app/server/dist/domain/docker-volumes.js';

test('数据卷聚合容器挂载关系，无挂载时返回空数组', () => {
  const result = attachVolumeContainers(
    {
      Volumes: [
        { Name: 'used-volume', Driver: 'local', Mountpoint: '/data/used' },
        { Name: 'unused-volume', Driver: 'local', Mountpoint: '/data/unused' }
      ],
      Warnings: null
    },
    [
      {
        Names: ['/web'],
        State: 'running',
        Mounts: [
          { Type: 'bind', Source: '/host', Destination: '/app' },
          { Type: 'volume', Name: 'used-volume', Destination: '/var/lib/data', RW: true }
        ]
      },
      {
        Name: '/stopped-db',
        State: 'exited',
        Mounts: [
          { Type: 'volume', Name: 'used-volume', Destination: '/db', RW: false }
        ]
      }
    ]
  );

  assert.equal(result.Volumes.length, 2);
  const used = result.Volumes.find((v) => v.Name === 'used-volume');
  const unused = result.Volumes.find((v) => v.Name === 'unused-volume');
  assert.deepEqual(used.containers, [
    { name: 'web', state: 'running', destination: '/var/lib/data', readOnly: false },
    { name: 'stopped-db', state: 'exited', destination: '/db', readOnly: true }
  ]);
  assert.deepEqual(unused.containers, []);
  assert.equal(result.Warnings, null);
});

test('数据卷接口为空或容器列表异常时不抛错', () => {
  const result = attachVolumeContainers({}, null);
  assert.deepEqual(result.Volumes, []);
});
