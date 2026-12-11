import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDockerOverview } from '../../app/server/dist/domain/docker-overview.js';

test('Docker 概览归一化引擎、计数、Compose 项目与磁盘占用', () => {
  const overview = normalizeDockerOverview({
    info: {
      Name: 'xinz-fnos',
      ID: 'engine-id',
      ServerVersion: '27.5.1',
      OperatingSystem: 'Debian GNU/Linux 12',
      Architecture: 'x86_64',
      KernelVersion: '6.18.18',
      Driver: 'overlay2',
      DockerRootDir: '/vol1/@appdata/docker',
      CgroupDriver: 'systemd',
      CgroupVersion: '2',
      LoggingDriver: 'json-file',
      LiveRestoreEnabled: true,
      RegistryConfig: { Mirrors: ['https://mirror.example'], InsecureRegistryCIDRs: ['10.0.0.0/8'] }
    },
    df: {
      LayersSize: 1024,
      Images: [{ Size: 512 }, { Size: 256 }],
      Containers: [{ Size: 128 }],
      Volumes: [{ Size: 64 }],
      BuildCache: [{ Size: 32 }]
    },
    containers: [
      { Id: 'c1', State: 'running', Labels: { 'com.docker.compose.project': 'media' } },
      { Id: 'c2', State: 'exited', Labels: { 'com.docker.compose.project': 'media' } },
      { Id: 'c3', State: 'running', Labels: {} }
    ],
    images: [{ Id: 'i1' }, { Id: 'i2' }],
    volumes: { Volumes: [{ Name: 'v1' }] },
    networks: [{ Id: 'n1' }, { Id: 'n2' }]
  });

  assert.equal(overview.daemon.version, '27.5.1');
  assert.equal(overview.daemon.driver, 'overlay2');
  assert.deepEqual(overview.daemon.mirrors, ['https://mirror.example']);
  assert.equal(overview.counts.containers, 3);
  assert.equal(overview.counts.running, 2);
  assert.equal(overview.counts.stopped, 1);
  assert.equal(overview.counts.images, 2);
  assert.equal(overview.counts.volumes, 1);
  assert.equal(overview.counts.networks, 2);
  assert.equal(overview.counts.stacks, 1);
  assert.equal(overview.disk.images.count, 2);
  assert.equal(overview.disk.images.size, 768);
  assert.equal(overview.disk.volumes.size, 64);
});

test('Docker 概览在空数据时不伪造引擎信息', () => {
  const overview = normalizeDockerOverview({});
  assert.equal(overview.daemon.version, '');
  assert.equal(overview.counts.containers, 0);
  assert.equal(overview.disk.layersSize, 0);
  assert.deepEqual(overview.daemon.mirrors, []);
});
