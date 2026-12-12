import net from 'node:net';
import os from 'node:os';
import { docker } from '../adapters/t3.js';
import { DOCKER_SOCKET } from '../config.js';
import { safeHttpRequest } from '../core/net-safe.js';

export type MediaStackInspectionLevel = 'ok' | 'warn' | 'bad' | 'info';
export type MediaStackLinkStatus = 'ok' | 'warn' | 'bad' | 'unknown';

export interface MediaStackInspectionFinding {
  id: string;
  level: MediaStackInspectionLevel;
  code: string;
  title: string;
  detail: string;
  serviceIds: string[];
  suggestion?: string;
}

export interface MediaStackInspectionMount {
  source: string;
  destination: string;
  mode: string;
  rw: boolean;
}

export interface MediaStackInspectionPort {
  hostIp: string;
  hostPort: number;
  containerPort: number;
  proto: string;
}

export interface MediaStackEndpointProbe {
  host: string;
  port: number;
  reachable: boolean;
  httpStatus?: number;
  error?: string;
}

export interface MediaStackInspectionContainer {
  expectedId: string;
  expectedName: string;
  matched: boolean;
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  networkMode: string;
  expectedPorts: number[];
  ports: MediaStackInspectionPort[];
  mounts: MediaStackInspectionMount[];
  probe?: MediaStackEndpointProbe | undefined;
  findings: MediaStackInspectionFinding[];
}

export interface MediaStackInspectionLink {
  id: string;
  label: string;
  from: string;
  to: string;
  expectedUrl: string;
  status: MediaStackLinkStatus;
  detail: string;
  probe?: MediaStackEndpointProbe | undefined;
}

export interface MediaStackInspectionSummary {
  total: number;
  matched: number;
  running: number;
  stopped: number;
  missing: number;
  reachableEndpoints: number;
  totalEndpoints: number;
  linksOk: number;
  linksWarn: number;
  linksBad: number;
  ok: number;
  warn: number;
  bad: number;
}

export interface MediaStackInspection {
  generatedAt: string;
  readOnly: true;
  dockerAvailable: boolean;
  dockerSocket: string;
  dockerError?: string | undefined;
  containers: MediaStackInspectionContainer[];
  links: MediaStackInspectionLink[];
  findings: MediaStackInspectionFinding[];
  summary: MediaStackInspectionSummary;
  boundary: string[];
}

interface StackSpec {
  id: string;
  name: string;
  namePatterns: string[];
  imagePatterns: string[];
  preferredPorts: number[];
  alternatePorts?: number[];
  probePath?: string;
  requiredMounts?: string[];
  mountAnyOf?: Array<{ destinations: string[]; label: string }>;
}

interface RawStackContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  networkMode: string;
  mounts: MediaStackInspectionMount[];
  ports: MediaStackInspectionPort[];
}

const STACK_SPECS: StackSpec[] = [
  {
    id: 'moviepilot',
    name: 'MoviePilot V3',
    namePatterns: ['moviepilot-v3', 'moviepilot'],
    imagePatterns: ['jxxghp/moviepilot-v3', 'jxxghp/moviepilot'],
    preferredPorts: [3000, 3001],
    probePath: '/api/v1/system/version',
    requiredMounts: ['/media', '/config'],
  },
  {
    id: 'emby',
    name: 'Emby Server',
    namePatterns: ['emby'],
    imagePatterns: ['amilys/embyserver', 'emby/embyserver'],
    preferredPorts: [8096, 8920],
    probePath: '/System/Info/Public',
    requiredMounts: ['/media', '/config'],
  },
  {
    id: 'qbittorrent',
    name: 'qBittorrent',
    namePatterns: ['qbittorrent'],
    imagePatterns: ['helloz/qbittorrent', 'linuxserver/qbittorrent', 'qbittorrentofficial/qbittorrent-nox'],
    preferredPorts: [18080, 8080],
    probePath: '/api/v2/app/version',
    mountAnyOf: [
      { destinations: ['/media', '/media/movi', '/media/tv', '/media/links', '/downloads', '/data'], label: '下载或媒体目录' },
      { destinations: ['/config', '/etc/qBittorrent', '/data'], label: 'qBittorrent 配置目录' },
    ],
  },
  {
    id: 'jackett',
    name: 'Jackett',
    namePatterns: ['jackett'],
    imagePatterns: ['lscr.io/linuxserver/jackett', 'linuxserver/jackett'],
    preferredPorts: [9117],
    probePath: '/UI/Dashboard',
    requiredMounts: ['/config'],
  },
  {
    id: 'flaresolverr',
    name: 'FlareSolverr',
    namePatterns: ['flaresolverr'],
    imagePatterns: ['ghcr.io/flaresolverr/flaresolverr', 'flaresolverr/flaresolverr'],
    preferredPorts: [8191],
  },
  {
    id: 'subfinder-pro',
    name: 'SubFinderPro',
    namePatterns: ['subfinder-pro', 'subfinder'],
    imagePatterns: ['subfinder-pro'],
    preferredPorts: [19040],
    probePath: '/docs',
    requiredMounts: ['/config'],
    mountAnyOf: [
      { destinations: ['/media', '/media/movi', '/media/tv', '/media/links'], label: '字幕扫描媒体目录' },
    ],
  },
];

const LINK_SPECS = [
  { id: 'mp-jackett', label: '订阅搜索：MoviePilot → Jackett', from: 'moviepilot', to: 'jackett', port: 9117, expectedUrl: 'http://127.0.0.1:9117' },
  { id: 'jackett-flaresolverr', label: '索引器挑战：Jackett → FlareSolverr', from: 'jackett', to: 'flaresolverr', port: 8191, expectedUrl: 'http://127.0.0.1:8191' },
  { id: 'mp-qbittorrent', label: '下载下发：MoviePilot → qBittorrent', from: 'moviepilot', to: 'qbittorrent', port: 18080, alternatePorts: [8080], expectedUrl: 'http://127.0.0.1:18080' },
  { id: 'mp-emby', label: '入库媒体库：MoviePilot → Emby', from: 'moviepilot', to: 'emby', port: 8096, expectedUrl: 'http://127.0.0.1:8096' },
  { id: 'mp-subfinder', label: '字幕联动：MoviePilot → SubFinderPro', from: 'moviepilot', to: 'subfinder-pro', port: 19040, expectedUrl: 'http://127.0.0.1:19040' },
] as const;

const BOUNDARY = [
  '只读巡检：仅读取 Docker /containers/json?all=1，并对本机端口做 TCP/HTTP GET 探测。',
  '不读取容器环境变量、MoviePilot user.db/app.env、SubFinderPro settings.json、qBittorrent.conf 或任何密钥。',
  '不启动、停止、重启容器，不写入 Compose，不移动媒体文件，不清理字幕或数据库。',
  '端口可达只证明网络层可连接，不代表 MoviePilot 内已完成地址、API Key、路径前缀和联动插件配置。',
];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/^\//, '').trim();
}

function normalizeSource(value: string): string {
  return value.replace(/\/+$/, '');
}

function normalizeContainer(raw: Record<string, unknown>): RawStackContainer {
  const hostConfig = asRecord(raw.HostConfig);
  const mounts: MediaStackInspectionMount[] = asArray(raw.Mounts).map((item) => {
    const row = asRecord(item);
    return {
      source: asString(row.Source),
      destination: asString(row.Destination),
      mode: asString(row.Mode, 'rw'),
      rw: row.RW !== false,
    };
  }).filter((m) => m.source && m.destination);
  const ports: MediaStackInspectionPort[] = asArray(raw.Ports).map((item) => {
    const row = asRecord(item);
    return {
      hostIp: asString(row.IP, '0.0.0.0'),
      hostPort: Number(row.PublicPort ?? 0),
      containerPort: Number(row.PrivatePort ?? 0),
      proto: asString(row.Type, 'tcp'),
    };
  }).filter((p) => p.containerPort > 0);
  const names = asArray(raw.Names).map((name) => normalizeName(asString(name))).filter(Boolean);
  return {
    id: asString(raw.Id ?? raw.id),
    name: names[0] ?? asString(raw.Name ?? raw.id),
    image: asString(raw.Image ?? raw.image),
    state: asString(raw.State ?? raw.state, 'unknown'),
    status: asString(raw.Status ?? raw.status),
    networkMode: asString(hostConfig.NetworkMode, 'bridge'),
    mounts,
    ports,
  };
}

function containerMatches(spec: StackSpec, container: RawStackContainer): boolean {
  const name = normalizeName(container.name);
  const image = container.image.toLowerCase();
  return spec.namePatterns.some((pattern) => name === pattern || name.includes(pattern))
    || spec.imagePatterns.some((pattern) => image.includes(pattern));
}

function probeForSpec(spec: StackSpec, probes: Record<number, MediaStackEndpointProbe>): MediaStackEndpointProbe | undefined {
  const ports = [...spec.preferredPorts, ...(spec.alternatePorts ?? [])];
  for (const port of ports) {
    const probe = probes[port];
    if (probe?.reachable) return probe;
  }
  for (const port of ports) {
    if (probes[port]) return probes[port];
  }
  return undefined;
}

function addFinding(list: MediaStackInspectionFinding[], finding: Omit<MediaStackInspectionFinding, 'id'> & { id?: string }): void {
  list.push({ id: finding.id ?? `finding-${list.length + 1}`, ...finding });
}

function buildContainerInspection(
  spec: StackSpec,
  container: RawStackContainer | undefined,
  probes: Record<number, MediaStackEndpointProbe>,
): MediaStackInspectionContainer {
  const expectedPorts = [...spec.preferredPorts, ...(spec.alternatePorts ?? [])];
  if (!container) {
    return {
      expectedId: spec.id,
      expectedName: spec.name,
      matched: false,
      id: '',
      name: '',
      image: '',
      state: 'missing',
      status: '',
      networkMode: '',
      expectedPorts,
      ports: [],
      mounts: [],
      findings: [{
        id: `stack-${spec.id}-missing`,
        level: 'bad',
        code: 'container-missing',
        title: `${spec.name} 容器未发现`,
        detail: `Docker 列表中未匹配到 ${spec.name}；请确认容器名称、镜像标签和 Docker Socket 权限。`,
        serviceIds: [spec.id],
        suggestion: '先在“容器配置引导”中核对镜像、端口和挂载，再由管理员决定是否启动或部署。',
      }],
    };
  }

  const findings: MediaStackInspectionFinding[] = [];
  const probe = probeForSpec(spec, probes);
  const destinations = new Set(container.mounts.map((m) => m.destination));
  const publishedPorts = new Set(container.ports.filter((p) => p.hostPort > 0).map((p) => p.hostPort));
  const hasProbeData = Object.keys(probes).length > 0;

  if (container.state !== 'running') {
    addFinding(findings, {
      id: `stack-${spec.id}-stopped`,
      level: 'warn',
      code: 'container-stopped',
      title: `${spec.name} 当前未运行`,
      detail: `容器状态为 ${container.state}${container.status ? `：${container.status}` : ''}；联动链路在该状态下不可用。`,
      serviceIds: [spec.id],
      suggestion: '确认是否为计划内停机；启动容器属于写操作，应在 fnbox Docker 页或 NAS 中由管理员执行。',
    });
  }

  const imageMatched = spec.imagePatterns.some((pattern) => container.image.toLowerCase().includes(pattern));
  if (!imageMatched) {
    addFinding(findings, {
      id: `stack-${spec.id}-image`,
      level: 'info',
      code: 'image-custom',
      title: `${spec.name} 使用非标准镜像引用`,
      detail: `观察到镜像 ${container.image}；已按容器名匹配，升级前应核对官方文档和镜像来源。`,
      serviceIds: [spec.id],
    });
  }

  const portReachable = expectedPorts.some((port) => probes[port]?.reachable);
  const portPublished = expectedPorts.some((port) => publishedPorts.has(port));
  const portOk = portReachable || (portPublished && !hasProbeData);
  if (container.state === 'running' && !portOk) {
    addFinding(findings, {
      id: `stack-${spec.id}-port`,
      level: 'warn',
      code: 'port-not-reachable',
      title: `${spec.name} 预期端口未探测到`,
      detail: `预期端口：${expectedPorts.join('、')}；Docker 发布端口：${[...publishedPorts].join('、') || '无'}。`,
      serviceIds: [spec.id],
      suggestion: '检查容器网络模式、WebUI 端口、绑定地址和防火墙；host 网络容器可能不显示 Docker 端口映射。',
    });
  }

  for (const destination of spec.requiredMounts ?? []) {
    if (!destinations.has(destination)) {
      addFinding(findings, {
        id: `stack-${spec.id}-mount-${destination.replace(/[^a-z0-9]+/gi, '-')}`,
        level: 'warn',
        code: 'mount-missing',
        title: `${spec.name} 缺少 ${destination} 挂载`,
        detail: `未在 Docker 挂载列表中发现容器路径 ${destination}；配置目录或媒体目录可能未持久化。`,
        serviceIds: [spec.id],
        suggestion: '重建或修改容器前先备份现有配置，不要覆盖已有 user.db、settings.json 或 qBittorrent.conf。',
      });
    }
  }

  for (const group of spec.mountAnyOf ?? []) {
    if (!group.destinations.some((destination) => destinations.has(destination))) {
      addFinding(findings, {
        id: `stack-${spec.id}-mount-any-${group.label.length}`,
        level: 'warn',
        code: 'mount-group-missing',
        title: `${spec.name} 缺少${group.label}`,
        detail: `应至少挂载以下容器路径之一：${group.destinations.join('、')}。`,
        serviceIds: [spec.id],
      });
    }
  }

  return {
    expectedId: spec.id,
    expectedName: spec.name,
    matched: true,
    id: container.id,
    name: container.name,
    image: container.image,
    state: container.state,
    status: container.status,
    networkMode: container.networkMode,
    expectedPorts,
    ports: container.ports,
    mounts: container.mounts,
    probe,
    findings,
  };
}

function buildLinks(
  inspections: MediaStackInspectionContainer[],
  probes: Record<number, MediaStackEndpointProbe>,
  dockerAvailable: boolean,
): { links: MediaStackInspectionLink[]; findings: MediaStackInspectionFinding[] } {
  const byId = new Map(inspections.map((item) => [item.expectedId, item]));
  const findings: MediaStackInspectionFinding[] = [];
  const links: MediaStackInspectionLink[] = LINK_SPECS.map((linkSpec) => {
    const target = byId.get(linkSpec.to);
    const source = byId.get(linkSpec.from);
    const targetSpec = STACK_SPECS.find((spec) => spec.id === linkSpec.to)!;
    const probe = target ? probeForSpec(targetSpec, probes) : undefined;
    let status: MediaStackLinkStatus = 'unknown';
    let detail = 'Docker 能力不可用，未执行链路探测。';

    if (dockerAvailable && target) {
      if (!target.matched) {
        status = 'bad';
        detail = `目标容器 ${target.expectedName} 未发现，无法验证 ${linkSpec.expectedUrl}。`;
      } else if (target.state !== 'running') {
        status = 'warn';
        detail = `目标容器 ${target.name} 当前为 ${target.state}，端口探测可能失败。`;
      } else if (probe?.reachable) {
        status = probe.httpStatus && probe.httpStatus >= 500 ? 'warn' : 'ok';
        detail = `目标端口 ${probe.host}:${probe.port} TCP 可达${probe.httpStatus ? `，HTTP ${probe.httpStatus}` : ''}；仅证明网络层可连接。`;
      } else {
        status = 'bad';
        detail = `目标端口 ${linkSpec.port} 不可达；检查容器状态、监听地址、网络模式和本机防火墙。`;
      }

      if (source?.matched && source.state !== 'running' && status === 'ok') {
        status = 'warn';
        detail += ` 源容器 ${source.name} 未运行，联动链路当前不完整。`;
      }
    }

    if (status === 'bad' || status === 'warn') {
      addFinding(findings, {
        id: `stack-link-${linkSpec.id}`,
        level: status,
        code: 'link-unhealthy',
        title: linkSpec.label,
        detail,
        serviceIds: [linkSpec.from, linkSpec.to],
        suggestion: '先按“容器配置引导”核对两端地址、端口、网络模式和凭据；fnbox 不会自动修改容器配置。',
      });
    }

    return {
      id: linkSpec.id,
      label: linkSpec.label,
      from: linkSpec.from,
      to: linkSpec.to,
      expectedUrl: linkSpec.expectedUrl,
      status,
      detail,
      probe,
    };
  });
  return { links, findings };
}

function buildMediaRootFindings(inspections: MediaStackInspectionContainer[]): MediaStackInspectionFinding[] {
  const findings: MediaStackInspectionFinding[] = [];
  const byId = new Map(inspections.map((item) => [item.expectedId, item]));
  const moviepilot = byId.get('moviepilot');
  const emby = byId.get('emby');
  const mpMedia = moviepilot?.mounts.find((mount) => mount.destination === '/media');
  const embyMedia = emby?.mounts.find((mount) => mount.destination === '/media');

  if (mpMedia && embyMedia && normalizeSource(mpMedia.source) !== normalizeSource(embyMedia.source)) {
    addFinding(findings, {
      id: 'stack-media-root-emby-mismatch',
      level: 'warn',
      code: 'media-root-mismatch',
      title: 'MoviePilot 与 Emby 的 /media 源目录不一致',
      detail: `MoviePilot：${mpMedia.source} → /media；Emby：${embyMedia.source} → /media。两者应指向同一物理媒体根，否则硬链接和入库路径可能不一致。`,
      serviceIds: ['moviepilot', 'emby'],
      suggestion: '先备份容器配置，再统一 Compose 挂载；不要直接删除或移动现有媒体文件。',
    });
  }

  if (mpMedia) {
    const root = normalizeSource(mpMedia.source);
    for (const item of inspections) {
      for (const mount of item.mounts) {
        if (!mount.destination.startsWith('/media/') || !mount.source) continue;
        const child = normalizeSource(mount.source);
        if (!child.startsWith(`${root}/`)) {
          addFinding(findings, {
            id: `stack-media-root-${item.expectedId}-${mount.destination.replace(/[^a-z0-9]+/gi, '-')}`,
            level: 'warn',
            code: 'media-child-root-mismatch',
            title: `${item.expectedName} 的 ${mount.destination} 未位于 MoviePilot 媒体根下`,
            detail: `MoviePilot /media 源为 ${mpMedia.source}；${item.expectedName} 挂载为 ${mount.source} → ${mount.destination}。`,
            serviceIds: [item.expectedId, 'moviepilot'],
            suggestion: '核对共享媒体根和容器内路径前缀；跨卷挂载会影响硬链接，不应在未备份前调整。',
          });
        }
      }
    }
  }
  return findings;
}

export function buildMediaStackInspection(input: {
  generatedAt?: string;
  dockerAvailable: boolean;
  dockerError?: string | undefined;
  dockerSocket?: string;
  containers: Array<Record<string, unknown>>;
  probes?: Record<number, MediaStackEndpointProbe>;
}): MediaStackInspection {
  const probes = input.probes ?? {};
  const rawContainers = input.containers.map(normalizeContainer);
  const inspections = STACK_SPECS.map((spec) => {
    const matches = rawContainers.filter((container) => containerMatches(spec, container));
    const running = matches.find((container) => container.state === 'running');
    return buildContainerInspection(spec, running ?? matches[0], probes);
  });

  const { links, findings: linkFindings } = buildLinks(inspections, probes, input.dockerAvailable);
  const rootFindings = buildMediaRootFindings(inspections);
  const containerFindings = inspections.flatMap((item) => item.findings);
  const findings = [...containerFindings, ...linkFindings, ...rootFindings];

  if (!input.dockerAvailable) {
    findings.unshift({
      id: 'stack-docker-unavailable',
      level: 'warn',
      code: 'docker-unavailable',
      title: 'Docker Socket 不可用',
      detail: input.dockerError || '无法读取 /var/run/docker.sock；请检查 fnbox 应用用户的 docker 组权限和 Docker 引擎状态。',
      serviceIds: STACK_SPECS.map((spec) => spec.id),
      suggestion: '本功能只读，不会自行提权或修改系统权限；请由管理员在 NAS 上核对应用权限。',
    });
  }

  const matched = inspections.filter((item) => item.matched);
  const running = matched.filter((item) => item.state === 'running');
  const reachableEndpoints = Object.values(probes).filter((probe) => probe.reachable).length;
  const summary: MediaStackInspectionSummary = {
    total: STACK_SPECS.length,
    matched: matched.length,
    running: running.length,
    stopped: matched.length - running.length,
    missing: STACK_SPECS.length - matched.length,
    reachableEndpoints,
    totalEndpoints: Object.keys(probes).length,
    linksOk: links.filter((link) => link.status === 'ok').length,
    linksWarn: links.filter((link) => link.status === 'warn').length,
    linksBad: links.filter((link) => link.status === 'bad').length,
    ok: findings.filter((finding) => finding.level === 'ok').length,
    warn: findings.filter((finding) => finding.level === 'warn').length,
    bad: findings.filter((finding) => finding.level === 'bad').length,
  };

  return {
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    readOnly: true,
    dockerAvailable: input.dockerAvailable,
    dockerSocket: input.dockerSocket ?? DOCKER_SOCKET,
    dockerError: input.dockerError,
    containers: inspections,
    links,
    findings,
    summary,
    boundary: BOUNDARY,
  };
}

function lanIPv4Addresses(): string[] {
  const result: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    if (!list) continue;
    for (const item of list) {
      if (item.family === 'IPv4' && !item.internal) result.push(item.address);
    }
  }
  return result;
}

async function probeTcpPort(port: number, probePath?: string): Promise<MediaStackEndpointProbe> {
  const hosts = ['127.0.0.1', ...lanIPv4Addresses()];
  let lastError = '连接被拒绝或超时';
  for (const host of [...new Set(hosts)]) {
    const connected = await new Promise<boolean>((resolve) => {
      const socket = net.createConnection({ host, port }, () => {
        socket.setTimeout(1_200);
        resolve(true);
      });
      socket.setTimeout(1_200, () => {
        lastError = `连接 ${host}:${port} 超时`;
        socket.destroy();
        resolve(false);
      });
      socket.on('error', (error) => {
        lastError = error.message;
        socket.destroy();
        resolve(false);
      });
    });
    if (!connected) continue;

    const probe: MediaStackEndpointProbe = { host, port, reachable: true };
    if (probePath) {
      try {
        const response = await safeHttpRequest(`http://${host}:${port}${probePath}`, {
          method: 'GET',
          timeoutMs: 2_500,
          allowInternal: true,
          maxRedirects: 0,
        });
        probe.httpStatus = response.status;
      } catch (error) {
        probe.error = error instanceof Error ? error.message : String(error);
      }
    }
    return probe;
  }
  return { host: '127.0.0.1', port, reachable: false, error: lastError };
}

export async function getMediaStackInspection(): Promise<MediaStackInspection> {
  let dockerAvailable = true;
  let dockerError: string | undefined;
  let containers: Array<Record<string, unknown>> = [];
  try {
    containers = await docker.containers();
  } catch (error) {
    dockerAvailable = false;
    dockerError = error instanceof Error ? error.message : String(error);
  }

  const probeByPort = new Map<number, string | undefined>();
  for (const spec of STACK_SPECS) {
    for (const port of [...spec.preferredPorts, ...(spec.alternatePorts ?? [])]) {
      if (!probeByPort.has(port)) probeByPort.set(port, spec.probePath);
    }
  }

  const probes: Record<number, MediaStackEndpointProbe> = {};
  if (dockerAvailable) {
    await Promise.all([...probeByPort.entries()].map(async ([port, path]) => {
      probes[port] = await probeTcpPort(port, path);
    }));
  }

  return buildMediaStackInspection({
    generatedAt: new Date().toISOString(),
    dockerAvailable,
    dockerError,
    dockerSocket: DOCKER_SOCKET,
    containers,
    probes,
  });
}
