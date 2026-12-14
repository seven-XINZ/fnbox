import test from 'node:test';
import assert from 'node:assert/strict';

const mod = await import('../../app/server/dist/domain/media-stack-inspection.js');
const { buildMediaStackInspection } = mod;

function probe(port, reachable = true, httpStatus = 200) {
  return { host: '127.0.0.1', port, reachable, ...(reachable ? { httpStatus } : { error: '连接被拒绝' }) };
}

function healthyContainers() {
  return [
    {
      Id: 'c-mp', Names: ['/moviepilot-v3'], Image: 'jxxghp/moviepilot-v3:latest',
      State: 'running', Status: 'Up', HostConfig: { NetworkMode: 'host' }, Ports: [],
      Mounts: [
        { Source: '/vol1/1000/media', Destination: '/media', Mode: 'rw', RW: true },
        { Source: '/vol1/1000/docker/website-engine/apps/moviepilot-v3/config', Destination: '/config', Mode: 'rw', RW: true },
      ],
    },
    {
      Id: 'c-emby', Names: ['/Emby'], Image: 'amilys/embyserver:latest',
      State: 'running', Status: 'Up', HostConfig: { NetworkMode: 'bridge' },
      Ports: [{ IP: '192.168.3.20', PrivatePort: 8096, PublicPort: 8096, Type: 'tcp' }],
      Mounts: [
        { Source: '/vol1/1000/media', Destination: '/media', Mode: 'rw', RW: true },
        { Source: '/vol1/1000/docker/website-engine/apps/embyks/config', Destination: '/config', Mode: 'rw', RW: true },
      ],
    },
    {
      Id: 'c-qb', Names: ['/qbittorrent'], Image: 'helloz/qbittorrent:latest',
      State: 'running', Status: 'Up', HostConfig: { NetworkMode: 'host' }, Ports: [],
      Mounts: [
        { Source: '/vol1/1000/media/movi', Destination: '/media/movi', Mode: 'rw', RW: true },
        { Source: '/vol1/1000/media/tv', Destination: '/media/tv', Mode: 'rw', RW: true },
        { Source: '/vol1/1000/media/links', Destination: '/media/links', Mode: 'rw', RW: true },
        { Source: '/vol1/1000/docker/website-engine/apps/qBittorrent/config', Destination: '/config', Mode: 'rw', RW: true },
      ],
    },
    {
      Id: 'c-jackett', Names: ['/jackett'], Image: 'lscr.io/linuxserver/jackett:latest',
      State: 'running', Status: 'Up', HostConfig: { NetworkMode: 'host' }, Ports: [],
      Mounts: [{ Source: '/vol1/1000/docker/website-engine/apps/jackett/config', Destination: '/config', Mode: 'rw', RW: true }],
    },
    {
      Id: 'c-flare', Names: ['/flaresolverr'], Image: 'ghcr.io/flaresolverr/flaresolverr:latest',
      State: 'running', Status: 'Up', HostConfig: { NetworkMode: 'host' }, Ports: [], Mounts: [],
    },
    {
      Id: 'c-sub', Names: ['/subfinder-pro'], Image: 'subfinder-pro:latest',
      State: 'running', Status: 'Up', HostConfig: { NetworkMode: 'bridge' },
      Ports: [{ IP: '0.0.0.0', PrivatePort: 19040, PublicPort: 19040, Type: 'tcp' }],
      Mounts: [
        { Source: '/vol1/1000/docker/website-engine/apps/subfinder-pro/config', Destination: '/config', Mode: 'rw', RW: true },
        { Source: '/vol1/1000/media/movi', Destination: '/media/movi', Mode: 'rw', RW: true },
      ],
    },
  ];
}

function healthyProbes() {
  return {
    3000: probe(3000), 3001: probe(3001), 8096: probe(8096), 8920: probe(8920),
    18080: probe(18080), 8080: probe(8080), 9117: probe(9117), 8191: probe(8191), 19040: probe(19040),
  };
}

test('Docker 不可用时返回六个缺失容器和只读边界', () => {
  const result = buildMediaStackInspection({
    dockerAvailable: false,
    dockerError: 'permission denied',
    containers: [],
    probes: {},
  });
  assert.equal(result.readOnly, true);
  assert.equal(result.dockerAvailable, false);
  assert.equal(result.containers.length, 6);
  assert.equal(result.summary.missing, 6);
  assert.equal(result.links.length, 5);
  assert.ok(result.findings.some((finding) => finding.code === 'docker-unavailable'));
  assert.ok(result.boundary.some((item) => item.includes('不读取容器环境变量')));
  assert.ok(!JSON.stringify(result).includes('Env'));
});

test('健康栈匹配六容器、五条链路且不产生异常发现', () => {
  const result = buildMediaStackInspection({
    dockerAvailable: true,
    containers: healthyContainers(),
    probes: healthyProbes(),
  });
  assert.equal(result.summary.matched, 6);
  assert.equal(result.summary.running, 6);
  assert.equal(result.summary.missing, 0);
  assert.equal(result.summary.linksOk, 5);
  assert.equal(result.summary.linksBad, 0);
  assert.equal(result.summary.bad, 0);
  assert.equal(result.links.every((link) => link.status === 'ok'), true);
  assert.ok(result.containers.every((container) => container.matched));
  assert.ok(result.containers.every((container) => container.mounts.length >= 1 || container.expectedId === 'flaresolverr'));
});

test('停止、缺失和端口不可达会生成可执行巡检发现', () => {
  const containers = healthyContainers().filter((container) => container.Id !== 'c-mp');
  const qb = containers.find((container) => container.Id === 'c-qb');
  qb.State = 'exited';
  qb.Status = 'Exited (0)';
  const probes = healthyProbes();
  for (const port of [18080, 8080, 8096, 8920]) probes[port] = probe(port, false);

  const result = buildMediaStackInspection({ dockerAvailable: true, containers, probes });
  assert.ok(result.findings.some((finding) => finding.code === 'container-missing' && finding.serviceIds.includes('moviepilot')));
  assert.ok(result.findings.some((finding) => finding.code === 'container-stopped' && finding.serviceIds.includes('qbittorrent')));
  assert.ok(result.findings.some((finding) => finding.code === 'port-not-reachable'));
  assert.ok(result.links.some((link) => link.status === 'bad' || link.status === 'warn'));
  assert.ok(result.summary.bad >= 1);
});

test('MoviePilot 与 Emby 媒体根不一致时给出挂载一致性警告', () => {
  const containers = healthyContainers();
  const emby = containers.find((container) => container.Id === 'c-emby');
  emby.Mounts[0].Source = '/vol1/other/media';
  const result = buildMediaStackInspection({
    dockerAvailable: true,
    containers,
    probes: healthyProbes(),
  });
  assert.ok(result.findings.some((finding) => finding.code === 'media-root-mismatch'));
});
