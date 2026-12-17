import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { stringify } from 'yaml';
import { AppError } from '../core/errors.js';
import { audit, change, dataPath, readJson, writeJson } from '../core/store.js';
import { mask, openSealed, seal } from '../core/secrets.js';
import { docker } from '../adapters/t3.js';
import { listeningPorts } from '../adapters/t2.js';
import { assertSafeHttpUrl, safeHttpRequest } from '../core/net-safe.js';
import { TIMEZONE } from '../config.js';
import { upgradeComposeProject, validateComposeYaml } from './docker-compose.js';

export type MediaServiceKind =
  | 'jellyfin' | 'emby' | 'plex' | 'qbittorrent' | 'transmission'
  | 'moviepilot' | 'sonarr' | 'radarr' | 'prowlarr' | 'navidrome' | 'audiobookshelf';

export type MediaRestartPolicy = 'unless-stopped' | 'always' | 'on-failure' | 'no';
export type MediaPlanRisk = 'yellow' | 'red';
export type MediaPlanState = 'planned' | 'applied' | 'failed';

export interface MediaImageOption {
  value: string;
  label: string;
  source: 'official' | 'linuxserver' | 'community';
  recommended?: boolean;
  note?: string;
}

export interface MediaServiceCatalogItem {
  kind: MediaServiceKind;
  label: string;
  description: string;
  defaultPort: number;
  containerPort: number;
  image: string;
  imageOptions: MediaImageOption[];
}

export interface MediaServiceConfig {
  enabled: boolean;
  image: string;
  hostPort: number;
  containerPort: number;
  baseUrl: string;
  apiKeySealed?: string | undefined;
  volumePath: string;
}

export interface MediaLibraryConfig {
  schema: 'fnbox-media-library/v1';
  updatedAt: string;
  downloadRoots: string[];
  libraryRoots: string[];
  tempRoots: string[];
  composeProject: string;
  composeDir: string;
  timezone: string;
  puid: number;
  pgid: number;
  restartPolicy: MediaRestartPolicy;
  services: Record<MediaServiceKind, MediaServiceConfig>;
  workflow: {
    hardlink: boolean;
    copyFallback: boolean;
    organize: boolean;
    requireConfirm: boolean;
  };
}

export type MediaLibraryPublicConfig = Omit<MediaLibraryConfig, 'services'> & {
  services: Record<MediaServiceKind, Omit<MediaServiceConfig, 'apiKeySealed'> & {
    hasApiKey: boolean;
    apiKeyMasked: string;
  }>;
  catalog: MediaServiceCatalogItem[];
};

export interface MediaContainerMount {
  source: string;
  destination: string;
  mode: string;
  rw: boolean;
}

export interface MediaContainerPort {
  hostIp: string;
  hostPort: number;
  containerPort: number;
  proto: string;
}

export interface MediaContainerSnapshot {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  media: boolean;
  mounts: MediaContainerMount[];
  ports: MediaContainerPort[];
}

export interface MediaPathSnapshot {
  path: string;
  exists: boolean;
  isDirectory: boolean;
  dev: number | null;
  mode: string;
  readable: boolean;
  writable: boolean;
  error?: string;
}

export interface MediaServerStatus {
  kind: MediaServiceKind;
  label: string;
  baseUrl: string;
  reachable: boolean;
  authenticated?: boolean;
  status?: number;
  version?: string;
  error?: string | undefined;
}

export interface MediaCheck {
  id: string;
  level: 'ok' | 'warn' | 'bad';
  title: string;
  detail: string;
}

export interface MediaLibrarySnapshot {
  generatedAt: string;
  config: MediaLibraryPublicConfig;
  dockerAvailable: boolean;
  dockerError?: string | undefined;
  containers: MediaContainerSnapshot[];
  paths: MediaPathSnapshot[];
  servers: MediaServerStatus[];
  checks: MediaCheck[];
  hardware: { renderDri: boolean };
}

export interface MediaScanFile {
  path: string;
  relativePath: string;
  size: number;
  extension: string;
}

export interface MediaScanResult {
  scannedAt: string;
  roots: string[];
  fileCount: number;
  mediaCount: number;
  totalBytes: number;
  truncated: boolean;
  files: MediaScanFile[];
  errors: string[];
}

export interface MediaComposePreview {
  generatedAt: string;
  project: string;
  composeDir: string;
  composeYaml: string;
  services: MediaServiceKind[];
  checks: MediaCheck[];
  warnings: string[];
}

export interface MediaHardlinkItem {
  source: string;
  target: string;
  relativePath: string;
  size: number;
  action: 'link' | 'copy' | 'skip-exists' | 'skip-same-inode' | 'error';
  detail?: string;
}

export interface MediaHardlinkPlan {
  sourceRoot: string;
  targetRoot: string;
  mode: 'hardlink' | 'copy';
  sameVolume: boolean;
  fileCount: number;
  totalBytes: number;
  items: MediaHardlinkItem[];
  warnings: string[];
}

export interface MediaPlan {
  id: string;
  kind: string;
  target: string;
  risk: MediaPlanRisk;
  summary: string;
  params: Record<string, unknown>;
  diff: Record<string, unknown>;
  impacts: string[];
  rollback: string;
  actor: string;
  createdAt: string;
  expiresAt: string;
  resourceVersion: string;
  state: MediaPlanState;
  appliedAt?: string | undefined;
  result?: unknown;
  error?: string | undefined;
}

interface ServiceTemplate {
  kind: MediaServiceKind;
  label: string;
  image: string;
  imageOptions: MediaImageOption[];
  defaultPort: number;
  containerPort: number;
  configSubdir: string;
  usesDownload: boolean;
  usesLibrary: boolean;
  ports: Array<{ containerPort: number; proto?: string }>;
  description: string;
}

const CONFIG_FILE = () => dataPath('media-library.json');
const PLANS_FILE = () => dataPath('media-library-plans.json');
const SCAN_FILE = () => dataPath('media-library-scan.json');
const MAX_PLANS = 200;
const MAX_SCAN_FILES = 2000;
const MAX_HARDLINK_ITEMS = 200;
const MEDIA_EXTENSIONS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.ts', '.m4v', '.mpg', '.mpeg', '.webm', '.m2ts', '.iso']);
const MEDIA_IMAGE_RE = /jellyfin|emby|plex|navidrome|qbittorrent|moviepilot|audiobookshelf|sonarr|radarr|prowlarr|transmission/i;

function imageOption(value: string, label: string, source: MediaImageOption['source'], extra: Partial<MediaImageOption> = {}): MediaImageOption {
  return { value, label, source, ...extra };
}

const SERVICE_CATALOG: ServiceTemplate[] = [
  {
    kind: 'jellyfin', label: 'Jellyfin', image: 'jellyfin/jellyfin:latest', defaultPort: 8096, containerPort: 8096, configSubdir: 'jellyfin/config', usesDownload: false, usesLibrary: true,
    imageOptions: [
      imageOption('jellyfin/jellyfin:latest', 'Jellyfin 官方镜像', 'official', { recommended: true, note: '官方维护，适合标准 /config 与 /media 挂载。' }),
      imageOption('lscr.io/linuxserver/jellyfin:latest', 'LinuxServer 社区镜像', 'linuxserver', { note: '社区维护，挂载约定与权限模型需按 LinuxServer 文档核对。' }),
    ],
    ports: [{ containerPort: 8096 }], description: '开源媒体服务器，支持硬解与库扫描。',
  },
  {
    kind: 'emby', label: 'Emby', image: 'emby/embyserver:latest', defaultPort: 8096, containerPort: 8096, configSubdir: 'emby/config', usesDownload: false, usesLibrary: true,
    imageOptions: [
      imageOption('emby/embyserver:latest', 'Emby 官方镜像', 'official', { recommended: true }),
      imageOption('lscr.io/linuxserver/emby:latest', 'LinuxServer 社区镜像', 'linuxserver', { note: '社区维护，适合熟悉 LinuxServer 目录约定的部署。' }),
    ],
    ports: [{ containerPort: 8096 }], description: 'Emby 媒体服务器。',
  },
  {
    kind: 'plex', label: 'Plex Media Server', image: 'plexinc/pms-docker:latest', defaultPort: 32400, containerPort: 32400, configSubdir: 'plex/config', usesDownload: false, usesLibrary: true,
    imageOptions: [
      imageOption('plexinc/pms-docker:latest', 'Plex 官方镜像', 'official', { recommended: true }),
      imageOption('lscr.io/linuxserver/plex:latest', 'LinuxServer 社区镜像', 'linuxserver', { note: '社区维护，权限与配置目录需按镜像说明核对。' }),
    ],
    ports: [{ containerPort: 32400 }], description: 'Plex 媒体服务器。',
  },
  {
    kind: 'qbittorrent', label: 'qBittorrent', image: 'linuxserver/qbittorrent:latest', defaultPort: 8080, containerPort: 8080, configSubdir: 'qbittorrent/config', usesDownload: true, usesLibrary: false,
    imageOptions: [
      imageOption('linuxserver/qbittorrent:latest', 'LinuxServer 社区镜像', 'linuxserver', { recommended: true, note: '默认镜像，常见 /config 与 /downloads 挂载。' }),
      imageOption('qbittorrentofficial/qbittorrent-nox:latest', 'qBittorrent 官方 nox 镜像', 'official', { note: '官方无界面镜像，目录与权限需按官方文档调整。' }),
    ],
    ports: [{ containerPort: 8080 }, { containerPort: 6881, proto: 'tcp' }, { containerPort: 6881, proto: 'udp' }], description: '下载器，下载目录应与媒体库同卷以便硬链接。',
  },
  {
    kind: 'transmission', label: 'Transmission', image: 'linuxserver/transmission:latest', defaultPort: 9091, containerPort: 9091, configSubdir: 'transmission/config', usesDownload: true, usesLibrary: false,
    imageOptions: [
      imageOption('linuxserver/transmission:latest', 'LinuxServer 社区镜像', 'linuxserver', { recommended: true, note: '默认镜像，包含常见 Web UI 与 /config、/downloads 约定。' }),
    ],
    ports: [{ containerPort: 9091 }, { containerPort: 51413, proto: 'tcp' }, { containerPort: 51413, proto: 'udp' }], description: '轻量 BT 下载器。',
  },
  {
    kind: 'moviepilot', label: 'MoviePilot', image: 'jxxghp/moviepilot-v3:latest', defaultPort: 3000, containerPort: 3000, configSubdir: 'moviepilot/config', usesDownload: true, usesLibrary: true,
    imageOptions: [
      imageOption('jxxghp/moviepilot-v3:latest', 'MoviePilot v3 镜像', 'community', { recommended: true, note: '当前默认 v3 镜像；标签与配置结构以项目官方文档为准。' }),
      imageOption('jxxghp/moviepilot:latest', 'MoviePilot v2 兼容镜像', 'community', { note: '旧版标签，仅用于兼容既有 v2 配置，不建议新部署使用。' }),
    ],
    ports: [{ containerPort: 3000 }], description: '媒体自动化整理与下载编排；镜像标签需按官方文档核对。',
  },
  {
    kind: 'sonarr', label: 'Sonarr', image: 'linuxserver/sonarr:latest', defaultPort: 8989, containerPort: 8989, configSubdir: 'sonarr/config', usesDownload: true, usesLibrary: true,
    imageOptions: [
      imageOption('linuxserver/sonarr:latest', 'LinuxServer 社区镜像', 'linuxserver', { recommended: true }),
      imageOption('ghcr.io/hotio/sonarr:release', 'hotio 社区镜像', 'community', { note: 'Servarr 官方文档列出的第三方镜像；release 标签、挂载与权限需按 hotio 文档核对。' }),
    ],
    ports: [{ containerPort: 8989 }], description: '剧集自动化管理。',
  },
  {
    kind: 'radarr', label: 'Radarr', image: 'linuxserver/radarr:latest', defaultPort: 7878, containerPort: 7878, configSubdir: 'radarr/config', usesDownload: true, usesLibrary: true,
    imageOptions: [
      imageOption('linuxserver/radarr:latest', 'LinuxServer 社区镜像', 'linuxserver', { recommended: true }),
      imageOption('ghcr.io/hotio/radarr:release', 'hotio 社区镜像', 'community', { note: 'Servarr 官方文档列出的第三方镜像；release 标签、挂载与权限需按 hotio 文档核对。' }),
    ],
    ports: [{ containerPort: 7878 }], description: '电影自动化管理。',
  },
  {
    kind: 'prowlarr', label: 'Prowlarr', image: 'linuxserver/prowlarr:latest', defaultPort: 9696, containerPort: 9696, configSubdir: 'prowlarr/config', usesDownload: false, usesLibrary: false,
    imageOptions: [
      imageOption('linuxserver/prowlarr:latest', 'LinuxServer 社区镜像', 'linuxserver', { recommended: true }),
      imageOption('ghcr.io/hotio/prowlarr:release', 'hotio 社区镜像', 'community', { note: 'Servarr 官方文档列出的第三方镜像；release 标签、挂载与权限需按 hotio 文档核对。' }),
    ],
    ports: [{ containerPort: 9696 }], description: '索引器统一管理。',
  },
  {
    kind: 'navidrome', label: 'Navidrome', image: 'deluan/navidrome:latest', defaultPort: 4533, containerPort: 4533, configSubdir: 'navidrome/config', usesDownload: false, usesLibrary: true,
    imageOptions: [
      imageOption('deluan/navidrome:latest', 'Navidrome 官方镜像', 'official', { recommended: true }),
    ],
    ports: [{ containerPort: 4533 }], description: '音乐媒体服务器。',
  },
  {
    kind: 'audiobookshelf', label: 'Audiobookshelf', image: 'advplyr/audiobookshelf:latest', defaultPort: 13378, containerPort: 13378, configSubdir: 'audiobookshelf/config', usesDownload: false, usesLibrary: true,
    imageOptions: [
      imageOption('advplyr/audiobookshelf:latest', 'Audiobookshelf 官方镜像', 'official', { recommended: true }),
    ],
    ports: [{ containerPort: 13378 }], description: '有声书与播客服务器。',
  },
];

function mediaCatalogPublic(): MediaServiceCatalogItem[] {
  return SERVICE_CATALOG.map((template) => ({
    kind: template.kind,
    label: template.label,
    description: template.description,
    defaultPort: template.defaultPort,
    containerPort: template.containerPort,
    image: template.image,
    imageOptions: template.imageOptions,
  }));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function asArray(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function asString(value: unknown, fallback = ''): string { return typeof value === 'string' ? value : fallback; }
function asNumber(value: unknown, fallback = 0): number { const n = Number(value); return Number.isFinite(n) ? n : fallback; }
function asBool(value: unknown, fallback = false): boolean { return value === undefined ? fallback : value === true || value === 'true' || value === 1 || value === '1'; }
function nowIso(): string { return new Date().toISOString(); }
function shortHash(value: unknown): string { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16); }

export function normalizeMediaPath(input: unknown, field = '路径'): string {
  const raw = String(input ?? '').trim();
  if (!raw || raw.length > 4096 || /[\0-\x1f]/.test(raw)) {
    throw new AppError('FNBOX_BAD_REQUEST', `${field}不合法`, '填写 /vol 存储卷内的绝对路径');
  }
  const resolved = path.resolve('/', raw);
  if (!mediaPathAllowed(resolved)) {
    throw new AppError('FNBOX_BAD_REQUEST', `${field}只允许 /vol 存储卷内路径`, '不要填写系统目录、宿主敏感目录或相对路径');
  }
  return resolved;
}

function normalizePathList(input: unknown): string[] {
  const values = asArray(input).map((item) => normalizeMediaPath(item, '媒体目录')).filter(Boolean);
  return [...new Set(values)];
}

function mediaPathAllowed(resolved: string): boolean {
  if (/^\/vol\d+(?:\/|$)/.test(resolved)) return true;
  const extraRoots = (process.env.FNBOX_MEDIA_ALLOWED_ROOTS ?? '').split(':').map((item) => item.trim()).filter(Boolean);
  return extraRoots.some((root) => {
    const rel = path.relative(path.resolve(root), resolved);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

function normalizeProjectName(input: unknown): string {
  const name = String(input ?? '').trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'Compose 项目名不合法', '只允许字母、数字、点、下划线和短横线，长度 1-64');
  }
  return name;
}

function normalizePort(input: unknown, fallback: number): number {
  const n = asNumber(input, fallback);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new AppError('FNBOX_BAD_REQUEST', '端口不合法', '填写 1-65535 的整数端口');
  return n;
}

function normalizeImageRef(input: unknown, fallback: string): string {
  const value = asString(input, fallback).trim().slice(0, 250);
  if (!value || /[\0-\x1f]/.test(value) || /\s/.test(value) || value.includes('//') || value.includes('..')) {
    throw new AppError('FNBOX_BAD_REQUEST', '镜像引用不合法', '填写合法的 Docker 镜像名:标签，例如 jellyfin/jellyfin:latest');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/.test(value)) {
    throw new AppError('FNBOX_BAD_REQUEST', '镜像引用不合法', '镜像名只能包含字母、数字、点、下划线、短横线、斜杠、冒号和 @');
  }
  return value;
}

function normalizeRestartPolicy(input: unknown): MediaRestartPolicy {
  const value = String(input ?? 'unless-stopped');
  return (['unless-stopped', 'always', 'on-failure', 'no'] as const).includes(value as MediaRestartPolicy) ? value as MediaRestartPolicy : 'unless-stopped';
}

function defaultService(template: ServiceTemplate): MediaServiceConfig {
  return {
    enabled: false,
    image: template.image,
    hostPort: template.defaultPort,
    containerPort: template.containerPort,
    baseUrl: '',
    volumePath: template.usesLibrary ? '/media' : template.usesDownload ? '/downloads' : '/config',
  };
}

export function defaultMediaLibraryConfig(): MediaLibraryConfig {
  const services = {} as Record<MediaServiceKind, MediaServiceConfig>;
  for (const template of SERVICE_CATALOG) services[template.kind] = defaultService(template);
  return {
    schema: 'fnbox-media-library/v1',
    updatedAt: nowIso(),
    downloadRoots: [],
    libraryRoots: [],
    tempRoots: [],
    composeProject: 'fnbox-media',
    composeDir: '',
    timezone: TIMEZONE || 'Asia/Shanghai',
    puid: 1000,
    pgid: 1000,
    restartPolicy: 'unless-stopped',
    services,
    workflow: { hardlink: true, copyFallback: false, organize: false, requireConfirm: true },
  };
}

function mergeConfig(input: unknown, current?: MediaLibraryConfig): MediaLibraryConfig {
  const root = asRecord(input);
  const base = current ?? defaultMediaLibraryConfig();
  const servicesInput = asRecord(root.services);
  const services = { ...base.services };
  for (const template of SERVICE_CATALOG) {
    const incoming = asRecord(servicesInput[template.kind]);
    const old = base.services[template.kind] ?? defaultService(template);
    services[template.kind] = {
      enabled: asBool(incoming.enabled, old.enabled),
      image: normalizeImageRef(incoming.image, old.image),
      hostPort: normalizePort(incoming.hostPort, old.hostPort),
      containerPort: normalizePort(incoming.containerPort, old.containerPort),
      baseUrl: asString(incoming.baseUrl, old.baseUrl).trim().slice(0, 300),
      apiKeySealed: typeof incoming.apiKeySealed === 'string' && incoming.apiKeySealed ? incoming.apiKeySealed : old.apiKeySealed,
      volumePath: asString(incoming.volumePath, old.volumePath).trim().slice(0, 200) || old.volumePath,
    };
  }
  const workflowInput = asRecord(root.workflow);
  return {
    schema: 'fnbox-media-library/v1',
    updatedAt: nowIso(),
    downloadRoots: normalizePathList(root.downloadRoots ?? base.downloadRoots),
    libraryRoots: normalizePathList(root.libraryRoots ?? base.libraryRoots),
    tempRoots: normalizePathList(root.tempRoots ?? base.tempRoots),
    composeProject: normalizeProjectName(root.composeProject ?? base.composeProject),
    composeDir: root.composeDir ? normalizeMediaPath(root.composeDir, 'Compose 目录') : base.composeDir,
    timezone: asString(root.timezone, base.timezone).slice(0, 80) || TIMEZONE,
    puid: Math.max(0, Math.min(65535, asNumber(root.puid, base.puid))),
    pgid: Math.max(0, Math.min(65535, asNumber(root.pgid, base.pgid))),
    restartPolicy: normalizeRestartPolicy(root.restartPolicy ?? base.restartPolicy),
    services,
    workflow: {
      hardlink: asBool(workflowInput.hardlink, base.workflow.hardlink),
      copyFallback: asBool(workflowInput.copyFallback, base.workflow.copyFallback),
      organize: asBool(workflowInput.organize, base.workflow.organize),
      requireConfirm: asBool(workflowInput.requireConfirm, base.workflow.requireConfirm),
    },
  };
}

export function getMediaLibraryConfig(): MediaLibraryConfig {
  const raw = readJson<unknown>(CONFIG_FILE(), null);
  if (!raw) return defaultMediaLibraryConfig();
  try { return mergeConfig(raw); } catch { return defaultMediaLibraryConfig(); }
}

export function toPublicMediaConfig(config: MediaLibraryConfig): MediaLibraryPublicConfig {
  const services = {} as MediaLibraryPublicConfig['services'];
  for (const [kind, service] of Object.entries(config.services) as Array<[MediaServiceKind, MediaServiceConfig]>) {
    services[kind] = {
      enabled: service.enabled,
      image: service.image,
      hostPort: service.hostPort,
      containerPort: service.containerPort,
      baseUrl: service.baseUrl,
      volumePath: service.volumePath,
      hasApiKey: Boolean(service.apiKeySealed),
      apiKeyMasked: service.apiKeySealed ? mask(openSealed(service.apiKeySealed), 2) : '',
    };
  }
  return { ...config, services, catalog: mediaCatalogPublic() };
}

export function saveMediaLibraryConfig(input: unknown, actor: string): MediaLibraryPublicConfig {
  const current = getMediaLibraryConfig();
  const config = mergeConfig(input, current);
  const servicesInput = asRecord(asRecord(input).services);
  for (const template of SERVICE_CATALOG) {
    const incoming = asRecord(servicesInput[template.kind]);
    const apiKey = asString(incoming.apiKey);
    if (apiKey && !apiKey.includes('•')) config.services[template.kind]!.apiKeySealed = seal(apiKey.slice(0, 500));
    else if (apiKey === '') delete config.services[template.kind]!.apiKeySealed;
  }
  writeJson(CONFIG_FILE(), config);
  audit(actor, 'media-library.config.save', config.composeProject, {
    downloadRoots: config.downloadRoots.length,
    libraryRoots: config.libraryRoots.length,
    enabledServices: SERVICE_CATALOG.filter((t) => config.services[t.kind]?.enabled).map((t) => t.kind),
  });
  return toPublicMediaConfig(config);
}

export function revealMediaLibraryApiKey(kind: string, actor: string): { kind: MediaServiceKind; apiKey: string; expiresInSec: number; revealedAt: string } {
  const serviceKind = kind as MediaServiceKind;
  if (!SERVICE_CATALOG.some((template) => template.kind === serviceKind)) {
    throw new AppError('FNBOX_BAD_REQUEST', '未知媒体服务', '选择已支持的媒体服务');
  }
  const config = getMediaLibraryConfig();
  const sealed = config.services[serviceKind]?.apiKeySealed;
  if (!sealed) throw new AppError('FNBOX_NOT_FOUND', '未配置 API Key', '先保存媒体服务配置');
  const apiKey = openSealed(sealed);
  const revealedAt = new Date().toISOString();
  audit(actor, 'media-library.api-key.reveal', serviceKind, { service: serviceKind, revealed: true });
  return { kind: serviceKind, apiKey, expiresInSec: 30, revealedAt };
}

function containerRecord(value: unknown): Record<string, unknown> { return asRecord(value); }
function stringList(value: unknown): string[] { return asArray(value).map((x) => asString(x)).filter(Boolean); }

function normalizeContainerPorts(container: Record<string, unknown>, inspect?: Record<string, unknown>): MediaContainerPort[] {
  const out: MediaContainerPort[] = [];
  const network = asRecord(inspect?.NetworkSettings);
  const ports = asRecord(network.Ports);
  for (const [key, bindings] of Object.entries(ports)) {
    const [containerPortRaw, proto = 'tcp'] = key.split('/');
    const containerPort = Number(containerPortRaw);
    for (const binding of asArray(bindings)) {
      const b = asRecord(binding);
      if (Number.isFinite(containerPort)) out.push({ hostIp: asString(b.HostIp, '0.0.0.0'), hostPort: Number(b.HostPort ?? 0), containerPort, proto });
    }
  }
  if (out.length) return out;
  for (const p of asArray(container.Ports)) {
    const row = asRecord(p);
    const containerPort = Number(row.PrivatePort ?? row.containerPort ?? 0);
    const hostPort = Number(row.PublicPort ?? row.hostPort ?? 0);
    if (containerPort) out.push({ hostIp: asString(row.IP, '0.0.0.0'), hostPort, containerPort, proto: asString(row.Type, 'tcp') });
  }
  return out;
}

async function normalizeContainers(containers: Array<Record<string, unknown>>): Promise<MediaContainerSnapshot[]> {
  const result: MediaContainerSnapshot[] = [];
  for (const container of containers) {
    const id = asString(container.Id ?? container.id);
    const name = asString(asArray(container.Names)[0] ?? container.Name ?? id).replace(/^\//, '');
    const image = asString(container.Image ?? container.image);
    const media = MEDIA_IMAGE_RE.test(image) || MEDIA_IMAGE_RE.test(name);
    let inspect: Record<string, unknown> | undefined;
    if (media && id) {
      const settled = await Promise.allSettled([docker.inspect(id)]);
      if (settled[0]!.status === 'fulfilled') inspect = settled[0]!.value;
    }
    const mounts: MediaContainerMount[] = [];
    const rawMounts = inspect ? asArray(inspect.Mounts) : asArray(container.Mounts);
    for (const m of rawMounts) {
      const row = asRecord(m);
      const source = asString(row.Source);
      const destination = asString(row.Destination);
      if (source && destination) mounts.push({ source, destination, mode: asString(row.Mode, 'rw'), rw: row.RW !== false });
    }
    result.push({
      id,
      name,
      image,
      state: asString(container.State ?? container.state, 'unknown'),
      status: asString(container.Status ?? container.status, ''),
      media,
      mounts,
      ports: normalizeContainerPorts(container, inspect),
    });
  }
  return result;
}

function inspectMediaPath(input: string): MediaPathSnapshot {
  try {
    const st = fs.statSync(input);
    let readable = false;
    let writable = false;
    try { fs.accessSync(input, fs.constants.R_OK); readable = true; } catch { /* no permission */ }
    try { fs.accessSync(input, fs.constants.W_OK); writable = true; } catch { /* no permission */ }
    return { path: input, exists: true, isDirectory: st.isDirectory(), dev: st.dev, mode: `0${(st.mode & 0o777).toString(8)}`, readable, writable };
  } catch (error) {
    return { path: input, exists: false, isDirectory: false, dev: null, mode: '', readable: false, writable: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function probeMediaServer(kind: MediaServiceKind, label: string, baseUrl: string): Promise<MediaServerStatus> {
  if (!baseUrl) return { kind, label, baseUrl: '', reachable: false, error: '未配置地址' };
  const paths: Record<MediaServiceKind, string> = {
    jellyfin: '/System/Info/Public', emby: '/System/Info/Public', plex: '/identity',
    qbittorrent: '/api/v2/app/version', transmission: '/transmission/rpc', moviepilot: '/api/v1/system/version',
    sonarr: '/api/v3/system/status', radarr: '/api/v3/system/status', prowlarr: '/api/v1/system/status',
    navidrome: '/rest/ping', audiobookshelf: '/api/status',
  };
  try {
    const url = new URL(paths[kind], baseUrl);
    const response = await safeHttpRequest(url.toString(), { method: 'GET', timeoutMs: 3500, allowInternal: true });
    const text = response.body.toString('utf8').slice(0, 500);
    let version = '';
    try { const json = JSON.parse(text) as Record<string, unknown>; version = asString(json.Version ?? json.version ?? json.serverVersion); } catch { /* non-json */ }
    return {
      kind, label, baseUrl, reachable: response.status < 500,
      authenticated: response.status !== 401 && response.status !== 403,
      status: response.status, version,
      error: response.status >= 400 ? `HTTP ${response.status}` : undefined,
    };
  } catch (error) {
    return { kind, label, baseUrl, reachable: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function addCheck(checks: MediaCheck[], id: string, level: MediaCheck['level'], title: string, detail: string): void {
  checks.push({ id, level, title, detail });
}

function buildSnapshotChecks(config: MediaLibraryConfig, containers: MediaContainerSnapshot[], paths: MediaPathSnapshot[], servers: MediaServerStatus[], dockerAvailable: boolean): MediaCheck[] {
  const checks: MediaCheck[] = [];
  if (!dockerAvailable) addCheck(checks, 'docker', 'warn', 'Docker 能力不可用', '无法读取媒体容器与端口；请检查 docker.sock 权限。');
  const mediaContainers = containers.filter((c) => c.media);
  addCheck(checks, 'containers', mediaContainers.length ? 'ok' : 'warn', '媒体容器', `${mediaContainers.length} 个媒体相关容器，${mediaContainers.filter((c) => c.state === 'running').length} 个运行中。`);
  const missing = paths.filter((p) => !p.exists && config.downloadRoots.concat(config.libraryRoots).includes(p.path));
  if (missing.length) addCheck(checks, 'paths-missing', 'bad', '媒体目录不存在', missing.map((p) => p.path).join('、'));
  else addCheck(checks, 'paths', 'ok', '媒体目录', '已配置目录均可读取或已由容器挂载。');
  const existingDownloads = paths.filter((p) => config.downloadRoots.includes(p.path) && p.exists);
  const existingLibraries = paths.filter((p) => config.libraryRoots.includes(p.path) && p.exists);
  const downloadDevs = new Set(existingDownloads.map((p) => p.dev));
  const libraryDevs = new Set(existingLibraries.map((p) => p.dev));
  if (existingDownloads.length && existingLibraries.length && ![...downloadDevs].some((d) => libraryDevs.has(d))) {
    addCheck(checks, 'hardlink-volume', 'warn', '下载与媒体库跨卷', '跨卷无法使用硬链接，只能复制；复制会额外占用空间且整理速度更慢。');
  } else if (existingDownloads.length && existingLibraries.length) {
    addCheck(checks, 'hardlink-volume', 'ok', '硬链接同卷条件', '下载目录与媒体库存在相同文件系统设备，具备硬链接条件。');
  }
  const portOwners = new Map<number, Set<string>>();
  for (const c of containers) for (const p of c.ports) if (p.hostPort > 0) {
    const owners = portOwners.get(p.hostPort) ?? new Set<string>(); owners.add(`容器 ${c.name}`); portOwners.set(p.hostPort, owners);
  }
  for (const template of SERVICE_CATALOG) {
    const service = config.services[template.kind];
    if (service?.enabled) {
      const owners = portOwners.get(service.hostPort) ?? new Set<string>(); owners.add(`配置 ${template.label}`); portOwners.set(service.hostPort, owners);
    }
  }
  const conflicts = [...portOwners.entries()].filter(([, owners]) => owners.size > 1);
  if (conflicts.length) addCheck(checks, 'ports', 'warn', '端口占用/冲突', conflicts.map(([port, owners]) => `${port}: ${[...owners].join(' / ')}`).join('；'));
  else addCheck(checks, 'ports', 'ok', '端口检查', '未发现已登记的宿主端口冲突。');
  const unreachable = servers.filter((s) => !s.reachable);
  if (unreachable.length) addCheck(checks, 'servers', 'warn', '媒体服务未连通', unreachable.map((s) => `${s.label}：${s.error ?? '未知错误'}`).join('；'));
  else if (servers.length) addCheck(checks, 'servers', 'ok', '媒体服务状态', `${servers.length} 个已启用服务可访问。`);
  if (fs.existsSync('/dev/dri/renderD128')) addCheck(checks, 'hardware', 'ok', '硬件转码设备', '发现 /dev/dri/renderD128。');
  else addCheck(checks, 'hardware', 'warn', '硬件转码设备', '未发现 /dev/dri/renderD128；容器可能只能使用软件转码。');
  return checks;
}

export async function getMediaLibrarySnapshot(): Promise<MediaLibrarySnapshot> {
  const config = getMediaLibraryConfig();
  const [dockerSettled, portsSettled] = await Promise.allSettled([docker.containers(), listeningPorts()]);
  let containers: MediaContainerSnapshot[] = [];
  let dockerAvailable = true;
  let dockerError: string | undefined;
  if (dockerSettled.status === 'fulfilled') containers = await normalizeContainers(dockerSettled.value);
  else { dockerAvailable = false; dockerError = dockerSettled.reason instanceof Error ? dockerSettled.reason.message : String(dockerSettled.reason); }
  const portRows = portsSettled.status === 'fulfilled' ? portsSettled.value : [];
  const pathInputs = new Set<string>([...config.downloadRoots, ...config.libraryRoots, ...config.tempRoots]);
  for (const c of containers) for (const m of c.mounts) if (m.source.startsWith('/vol')) pathInputs.add(m.source);
  const paths = [...pathInputs].map(inspectMediaPath);
  const servers = await Promise.all(SERVICE_CATALOG.filter((t) => config.services[t.kind]?.enabled).map((t) => probeMediaServer(t.kind, t.label, config.services[t.kind]!.baseUrl)));
  const checks = buildSnapshotChecks(config, containers, paths, servers, dockerAvailable);
  if (portRows.length) checks.push({ id: 'listening-ports', level: 'ok', title: '宿主监听端口', detail: `ss 只读枚举到 ${portRows.length} 个监听项。` });
  return { generatedAt: nowIso(), config: toPublicMediaConfig(config), dockerAvailable, dockerError, containers, paths, servers, checks, hardware: { renderDri: fs.existsSync('/dev/dri/renderD128') } };
}

function walkMediaFiles(root: string, maxFiles: number, maxDepth: number): { files: MediaScanFile[]; truncated: boolean; errors: string[] } {
  const files: MediaScanFile[] = [];
  const errors: string[] = [];
  let truncated = false;
  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  while (stack.length) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(current.dir, { withFileTypes: true }); } catch (error) { errors.push(`${current.dir}: ${error instanceof Error ? error.message : String(error)}`); continue; }
    for (const entry of entries) {
      const full = path.join(current.dir, entry.name);
      if (entry.isDirectory()) {
        if (current.depth < maxDepth) stack.push({ dir: full, depth: current.depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!MEDIA_EXTENSIONS.has(ext)) continue;
      try {
        const st = fs.statSync(full);
        files.push({ path: full, relativePath: path.relative(root, full), size: st.size, extension: ext });
        if (files.length >= maxFiles) { truncated = true; return { files, truncated, errors }; }
      } catch (error) { errors.push(`${full}: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  return { files, truncated, errors };
}

export async function scanMediaLibrary(input: unknown): Promise<MediaScanResult> {
  const rootInput = asRecord(input);
  const config = getMediaLibraryConfig();
  const roots = asArray(rootInput.roots).map((x) => normalizeMediaPath(x, '扫描目录')).filter(Boolean);
  const selectedRoots = roots.length ? roots : config.libraryRoots;
  if (!selectedRoots.length) throw new AppError('FNBOX_BAD_REQUEST', '没有可扫描的媒体目录', '先在媒体库配置中添加 /vol 媒体目录');
  const maxFiles = Math.max(1, Math.min(MAX_SCAN_FILES, asNumber(rootInput.maxFiles, MAX_SCAN_FILES)));
  const maxDepth = Math.max(1, Math.min(12, asNumber(rootInput.maxDepth, 6)));
  const allFiles: MediaScanFile[] = [];
  const errors: string[] = [];
  let truncated = false;
  let totalBytes = 0;
  for (const root of selectedRoots) {
    const result = walkMediaFiles(root, maxFiles - allFiles.length, maxDepth);
    allFiles.push(...result.files);
    errors.push(...result.errors);
    truncated = truncated || result.truncated;
    totalBytes += result.files.reduce((sum, file) => sum + file.size, 0);
    if (allFiles.length >= maxFiles) break;
  }
  const result: MediaScanResult = { scannedAt: nowIso(), roots: selectedRoots, fileCount: allFiles.length, mediaCount: allFiles.length, totalBytes, truncated, files: allFiles.slice(0, 500), errors: errors.slice(0, 50) };
  writeJson(SCAN_FILE(), result);
  return result;
}

function selectedServiceKeys(input: unknown, config: MediaLibraryConfig): MediaServiceKind[] {
  const requested = asArray(asRecord(input).services).map((x) => asString(x)).filter(Boolean);
  const source = requested.length ? requested : SERVICE_CATALOG.filter((t) => config.services[t.kind]?.enabled).map((t) => t.kind);
  const valid = new Set(SERVICE_CATALOG.map((t) => t.kind));
  const keys = [...new Set(source)].filter((k): k is MediaServiceKind => valid.has(k as MediaServiceKind));
  if (!keys.length) throw new AppError('FNBOX_BAD_REQUEST', '未选择媒体服务', '至少选择一个服务，或先在配置中启用服务');
  return keys;
}

export async function previewMediaCompose(input: unknown): Promise<MediaComposePreview> {
  const config = getMediaLibraryConfig();
  const body = asRecord(input);
  const project = normalizeProjectName(asString(body.project, config.composeProject));
  const composeDir = body.composeDir ? normalizeMediaPath(body.composeDir, 'Compose 目录') : config.composeDir;
  const keys = selectedServiceKeys(input, config);
  const services: Record<string, unknown> = {};
  const warnings: string[] = [];
  const checks: MediaCheck[] = [];
  for (const kind of keys) {
    const template = SERVICE_CATALOG.find((t) => t.kind === kind)!;
    const service = config.services[kind]!;
    const volumes: string[] = [];
    if (template.usesDownload && config.downloadRoots[0]) volumes.push(`${config.downloadRoots[0]}:/downloads`);
    if (template.usesLibrary && config.libraryRoots[0]) volumes.push(`${config.libraryRoots[0]}:/media`);
    volumes.push(`${composeDir || `/vol/PLACEHOLDER/${project}`}/${template.configSubdir}:/config`);
    const ports = template.ports.map((p) => `${service.hostPort}:${p.containerPort}${p.proto ? `/${p.proto}` : ''}`);
    services[kind] = {
      image: service.image,
      container_name: `${project}-${kind}`,
      restart: config.restartPolicy,
      environment: { PUID: String(config.puid), PGID: String(config.pgid), TZ: config.timezone },
      volumes,
      ports,
    };
    if (service.image.endsWith(':latest')) warnings.push(`${template.label} 使用 latest 标签，正式部署前应核对并固定版本。`);
  }
  const composeYaml = stringify({ services }, { lineWidth: 140 });
  validateComposeYaml(composeYaml);
  if (!composeDir) warnings.push('尚未填写 Compose 目录；预览中的配置目录为占位路径，写入前必须指定真实 /vol 目录。');
  if (!config.downloadRoots.length) warnings.push('未配置下载目录；下载器卷映射会缺失。');
  if (!config.libraryRoots.length) warnings.push('未配置媒体库目录；媒体服务器卷映射会缺失。');
  const [dockerSettled, portsSettled] = await Promise.allSettled([docker.containers(), listeningPorts()]);
  const occupied = new Map<number, string[]>();
  if (dockerSettled.status === 'fulfilled') {
    const containers = await normalizeContainers(dockerSettled.value);
    for (const c of containers) for (const p of c.ports) if (p.hostPort > 0) occupied.set(p.hostPort, [...(occupied.get(p.hostPort) ?? []), `容器 ${c.name}`]);
  }
  if (portsSettled.status === 'fulfilled') for (const p of portsSettled.value) if (p.port > 0) occupied.set(p.port, [...(occupied.get(p.port) ?? []), `ss ${p.process || p.proto}`]);
  for (const kind of keys) {
    const port = config.services[kind]!.hostPort;
    const owners = occupied.get(port);
    if (owners?.length) addCheck(checks, `port-${kind}`, 'warn', `${SERVICE_CATALOG.find((t) => t.kind === kind)?.label} 端口 ${port}`, `已被占用：${[...new Set(owners)].join('、')}`);
  }
  if (!checks.length) addCheck(checks, 'compose-preview', 'ok', 'Compose 预览', 'YAML 语法、服务选择和基础端口检查通过；尚未写入或启动。');
  return { generatedAt: nowIso(), project, composeDir, composeYaml, services: keys, checks, warnings: [...new Set(warnings)] };
}

function planHardlinks(params: Record<string, unknown>): MediaHardlinkPlan {
  const sourceRoot = normalizeMediaPath(params.sourceRoot, '源目录');
  const targetRoot = normalizeMediaPath(params.targetRoot, '目标媒体库');
  const mode = asString(params.mode, 'hardlink') === 'copy' ? 'copy' : 'hardlink';
  const maxFiles = Math.max(1, Math.min(MAX_SCAN_FILES, asNumber(params.maxFiles, 1000)));
  const sourceStat = fs.statSync(sourceRoot);
  if (!sourceStat.isDirectory()) throw new AppError('FNBOX_BAD_REQUEST', '源目录不是文件夹', '选择下载目录');
  let targetParent = targetRoot;
  while (!fs.existsSync(targetParent)) targetParent = path.dirname(targetParent);
  const targetParentStat = fs.statSync(targetParent);
  const sameVolume = sourceStat.dev === targetParentStat.dev;
  if (mode === 'hardlink' && !sameVolume) throw new AppError('FNBOX_PRECONDITION', '源目录与目标目录跨卷，硬链接不可用', '改用 copy 模式，或把下载目录与媒体库放到同一存储卷');
  const walked = walkMediaFiles(sourceRoot, maxFiles, 8);
  const items: MediaHardlinkItem[] = [];
  let totalBytes = 0;
  for (const file of walked.files) {
    const target = path.join(targetRoot, file.relativePath);
    totalBytes += file.size;
    if (fs.existsSync(target)) {
      try {
        const targetStat = fs.statSync(target);
        const sourceStatFile = fs.statSync(file.path);
        if (targetStat.dev === sourceStatFile.dev && targetStat.ino === sourceStatFile.ino) items.push({ source: file.path, target, relativePath: file.relativePath, size: file.size, action: 'skip-same-inode' });
        else items.push({ source: file.path, target, relativePath: file.relativePath, size: file.size, action: 'skip-exists', detail: '目标已存在，不会覆盖' });
      } catch { items.push({ source: file.path, target, relativePath: file.relativePath, size: file.size, action: 'skip-exists' }); }
    } else {
      items.push({ source: file.path, target, relativePath: file.relativePath, size: file.size, action: mode === 'copy' ? 'copy' : 'link' });
    }
    if (items.length >= MAX_HARDLINK_ITEMS) break;
  }
  const warnings: string[] = [];
  if (walked.truncated) warnings.push('文件数量达到预览上限，实际执行会重新遍历并处理更多文件。');
  if (walked.errors.length) warnings.push(`${walked.errors.length} 个文件读取失败，执行时会记录错误。`);
  return { sourceRoot, targetRoot, mode, sameVolume, fileCount: walked.files.length, totalBytes, items, warnings };
}

function applyHardlinks(params: Record<string, unknown>): { created: number; skipped: number; errors: number; bytes: number; items: MediaHardlinkItem[] } {
  const sourceRoot = normalizeMediaPath(params.sourceRoot, '源目录');
  const targetRoot = normalizeMediaPath(params.targetRoot, '目标媒体库');
  const mode = asString(params.mode, 'hardlink') === 'copy' ? 'copy' : 'hardlink';
  const maxFiles = Math.max(1, Math.min(MAX_SCAN_FILES, asNumber(params.maxFiles, 1000)));
  const walked = walkMediaFiles(sourceRoot, maxFiles, 8);
  const items: MediaHardlinkItem[] = [];
  let created = 0;
  let skipped = 0;
  let errors = 0;
  let bytes = 0;
  for (const file of walked.files) {
    const target = path.join(targetRoot, file.relativePath);
    try {
      if (fs.existsSync(target)) {
        const sourceStat = fs.statSync(file.path);
        const targetStat = fs.statSync(target);
        if (sourceStat.dev === targetStat.dev && sourceStat.ino === targetStat.ino) { skipped += 1; items.push({ source: file.path, target, relativePath: file.relativePath, size: file.size, action: 'skip-same-inode' }); }
        else { skipped += 1; items.push({ source: file.path, target, relativePath: file.relativePath, size: file.size, action: 'skip-exists', detail: '目标已存在，未覆盖' }); }
        continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
      if (mode === 'copy') {
        fs.copyFileSync(file.path, target);
        const after = fs.statSync(target);
        if (after.size !== file.size) throw new Error('复制后大小不一致');
      } else {
        const sourceStat = fs.statSync(file.path);
        const parentStat = fs.statSync(path.dirname(target));
        if (sourceStat.dev !== parentStat.dev) throw new Error('跨卷不能创建硬链接');
        fs.linkSync(file.path, target);
        const after = fs.statSync(target);
        if (after.ino !== sourceStat.ino) throw new Error('硬链接 inode 校验失败');
      }
      created += 1;
      bytes += file.size;
      items.push({ source: file.path, target, relativePath: file.relativePath, size: file.size, action: mode === 'copy' ? 'copy' : 'link' });
    } catch (error) {
      errors += 1;
      items.push({ source: file.path, target, relativePath: file.relativePath, size: file.size, action: 'error', detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return { created, skipped, errors, bytes, items: items.slice(0, MAX_HARDLINK_ITEMS) };
}

function listPlans(): MediaPlan[] { return readJson<MediaPlan[]>(PLANS_FILE(), []); }
function persistPlans(plans: MediaPlan[]): void { writeJson(PLANS_FILE(), plans.slice(-MAX_PLANS)); }

function planSummary(kind: string, target: string): string {
  const map: Record<string, string> = {
    'media.directories.ensure': `创建/校验媒体目录 ${target}`,
    'media.compose.write': `写入媒体 Compose 文件 ${target}`,
    'media.hardlink.apply': `联动媒体文件到 ${target}`,
    'media.compose.up': `启动媒体 Compose 项目 ${target}`,
    'media.server.scan': `触发媒体服务器扫描 ${target}`,
  };
  return map[kind] ?? `${kind} ${target}`;
}

function planImpacts(kind: string, target: string): string[] {
  if (kind === 'media.directories.ensure') return [`会在 ${target} 下递归创建缺失目录`, '只新增目录，不删除或移动现有文件'];
  if (kind === 'media.compose.write') return [`会写入 ${target} 下的 docker-compose.yml`, '已有文件会先备份到 fnbox 应用数据目录'];
  if (kind === 'media.hardlink.apply') return [`会在 ${target} 中创建硬链接或复制文件`, '不会删除源文件，不会覆盖已存在目标'];
  if (kind === 'media.compose.up') return [`会通过 Docker Compose 启动 ${target}`, '可能拉取镜像、占用端口并产生容器运行开销'];
  if (kind === 'media.server.scan') return [`会向 ${target} 媒体服务器发起库刷新请求`, '只触发扫描，不删除媒体库内容'];
  return [`目标：${target}`];
}

function planRollback(kind: string): string {
  if (kind === 'media.directories.ensure') return '新增空目录可在飞牛文件管理中手动删除；fnbox 不自动删除用户目录。';
  if (kind === 'media.compose.write') return '可从 fnbox 数据目录 media-library/compose-backups 恢复旧 Compose 文件。';
  if (kind === 'media.hardlink.apply') return '硬链接目标可手动删除；删除链接不会删除源文件。复制模式需手动删除新复制文件。';
  if (kind === 'media.compose.up') return '可在 Docker 页停止对应 Compose 项目；fnbox 不自动删除容器和卷。';
  if (kind === 'media.server.scan') return '扫描请求不可撤销，但不会删除媒体文件。';
  return '结果写入审计与变更账本，可按记录人工回滚。';
}

export function createMediaPlan(input: { kind: string; params?: Record<string, unknown>; actor: string }): MediaPlan {
  const kind = String(input.kind ?? '');
  const params = input.params ?? {};
  const allowed = new Set(['media.directories.ensure', 'media.compose.write', 'media.hardlink.apply', 'media.compose.up', 'media.server.scan']);
  if (!allowed.has(kind)) throw new AppError('FNBOX_BAD_REQUEST', '未知媒体编排动作', '使用媒体库页面提供的动作');
  const config = getMediaLibraryConfig();
  let target = '';
  let risk: MediaPlanRisk = 'yellow';
  let diff: Record<string, unknown> = { params };
  if (kind === 'media.directories.ensure') {
    const paths = asArray(params.paths).map((x) => normalizeMediaPath(x, '媒体目录'));
    const roots = paths.length ? paths : [...config.downloadRoots, ...config.libraryRoots, ...config.tempRoots];
    if (!roots.length) throw new AppError('FNBOX_BAD_REQUEST', '没有可创建的媒体目录', '先保存下载/媒体库目录');
    target = roots.join(',');
    diff = { paths: roots, existing: roots.filter((p) => fs.existsSync(p)) };
  } else if (kind === 'media.compose.write') {
    const composeDir = normalizeMediaPath(params.composeDir ?? config.composeDir, 'Compose 目录');
    const project = normalizeProjectName(params.project ?? config.composeProject);
    const composeYaml = String(params.composeYaml ?? '');
    validateComposeYaml(composeYaml);
    target = path.join(composeDir, 'docker-compose.yml');
    diff = { project, composeDir, bytes: Buffer.byteLength(composeYaml, 'utf8'), composeYaml };
  } else if (kind === 'media.hardlink.apply') {
    const preview = planHardlinks(params);
    target = preview.targetRoot;
    risk = 'red';
    diff = { preview };
  } else if (kind === 'media.compose.up') {
    const composeDir = normalizeMediaPath(params.composeDir ?? config.composeDir, 'Compose 目录');
    const project = normalizeProjectName(params.project ?? config.composeProject);
    target = path.join(composeDir, 'docker-compose.yml');
    if (!fs.existsSync(target)) throw new AppError('FNBOX_NOT_FOUND', 'Compose 文件不存在', '先预览并写入 Compose 文件');
    risk = 'red';
    diff = { project, composeDir, file: target };
  } else if (kind === 'media.server.scan') {
    const serviceKind = String(params.service ?? '');
    if (!SERVICE_CATALOG.some((t) => t.kind === serviceKind)) throw new AppError('FNBOX_BAD_REQUEST', '未知媒体服务', '选择已配置的媒体服务器');
    const service = config.services[serviceKind as MediaServiceKind]!;
    if (!service.enabled || !service.baseUrl) throw new AppError('FNBOX_PRECONDITION', '媒体服务未启用或未配置地址', '先保存服务配置');
    if (!service.apiKeySealed) throw new AppError('FNBOX_PRECONDITION', '缺少媒体服务器 API Key', '在服务配置中填写令牌');
    target = `${serviceKind}:${service.baseUrl}`;
    risk = 'yellow';
    diff = { service: serviceKind, baseUrl: service.baseUrl };
  }
  const now = new Date();
  const plan: MediaPlan = {
    id: `MP-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    kind, target, risk, summary: planSummary(kind, target), params, diff,
    impacts: planImpacts(kind, target), rollback: planRollback(kind), actor: input.actor,
    createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
    resourceVersion: shortHash({ kind, target, params, diff }), state: 'planned',
  };
  const plans = listPlans();
  plans.push(plan);
  persistPlans(plans);
  audit(input.actor, 'media.plan.create', plan.target, { planId: plan.id, kind, risk });
  return plan;
}

export function listMediaPlans(): MediaPlan[] { return listPlans().slice().reverse(); }

async function writeComposeFromPlan(plan: MediaPlan, actor: string): Promise<{ file: string; backup: string | null; bytes: number }> {
  const composeDir = normalizeMediaPath(plan.params.composeDir, 'Compose 目录');
  const composeYaml = String(plan.params.composeYaml ?? '');
  validateComposeYaml(composeYaml);
  fs.mkdirSync(composeDir, { recursive: true, mode: 0o755 });
  const file = path.join(composeDir, 'docker-compose.yml');
  let backup: string | null = null;
  if (fs.existsSync(file)) {
    const backupDir = dataPath('media-library', 'compose-backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    backup = path.join(backupDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-docker-compose.yml`);
    fs.copyFileSync(file, backup);
  }
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, composeYaml, { mode: 0o644 });
  fs.renameSync(tmp, file);
  const readBack = fs.readFileSync(file, 'utf8');
  if (readBack !== composeYaml) throw new AppError('FNBOX_INTERNAL', 'Compose 回读不一致', '检查文件系统或权限');
  audit(actor, 'media.compose.write', file, { bytes: Buffer.byteLength(composeYaml, 'utf8'), backup });
  return { file, backup, bytes: Buffer.byteLength(composeYaml, 'utf8') };
}

async function triggerServerScan(serviceKind: MediaServiceKind, actor: string): Promise<{ service: string; status: number }> {
  const config = getMediaLibraryConfig();
  const service = config.services[serviceKind]!;
  if (!service.apiKeySealed) throw new AppError('FNBOX_PRECONDITION', '缺少 API Key', '重新保存媒体服务配置');
  const key = openSealed(service.apiKeySealed);
  const base = await assertSafeHttpUrl(service.baseUrl, true);
  const endpoint = serviceKind === 'plex' ? '/library/sections/all/refresh' : '/Library/Refresh';
  const url = new URL(endpoint, base);
  const headers: Record<string, string> = serviceKind === 'plex' ? { 'X-Plex-Token': key } : { 'X-Emby-Token': key };
  const response = await fetch(url, { method: 'POST', headers, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new AppError('FNBOX_CAPABILITY', `媒体服务器扫描失败 HTTP ${response.status}`, text.slice(0, 200) || '检查令牌与服务状态');
  }
  audit(actor, 'media.server.scan', serviceKind, { status: response.status });
  return { service: serviceKind, status: response.status };
}

export async function applyMediaPlan(id: string, input: { actor: string; uid: string; expectedVersion: string; confirm?: string }): Promise<MediaPlan> {
  const plans = listPlans();
  const plan = plans.find((p) => p.id === id);
  if (!plan) throw new AppError('FNBOX_NOT_FOUND', '媒体编排计划不存在', '重新生成计划');
  if (plan.state === 'applied') return plan;
  if (Date.now() > Date.parse(plan.expiresAt)) throw new AppError('FNBOX_CONFLICT', '计划已过期', '重新生成计划');
  if (input.expectedVersion !== plan.resourceVersion) throw new AppError('FNBOX_PRECONDITION', '资源版本已变化', '重新预览并生成计划');
  if (plan.risk === 'red' && input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '高危动作需要确认词 APPLY', '确认影响清单后传入 confirm=APPLY');
  if (plan.risk === 'yellow' && input.confirm !== 'YES') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 YES', '确认影响后传入 confirm=YES');
  let result: unknown;
  try {
    if (plan.kind === 'media.directories.ensure') {
      const paths = asArray(plan.params.paths).map((x) => normalizeMediaPath(x, '媒体目录'));
      const created: string[] = [];
      const existing: string[] = [];
      for (const dir of paths) {
        if (fs.existsSync(dir)) existing.push(dir);
        else { fs.mkdirSync(dir, { recursive: true, mode: 0o755 }); created.push(dir); }
      }
      result = { created, existing };
    } else if (plan.kind === 'media.compose.write') {
      result = await writeComposeFromPlan(plan, input.actor);
    } else if (plan.kind === 'media.hardlink.apply') {
      result = applyHardlinks(plan.params);
    } else if (plan.kind === 'media.compose.up') {
      const composeDir = normalizeMediaPath(plan.params.composeDir, 'Compose 目录');
      const project = normalizeProjectName(plan.params.project);
      const file = path.join(composeDir, 'docker-compose.yml');
      result = await upgradeComposeProject(input.uid, project, file, { engine: 'auto', build: false }, input.actor);
    } else if (plan.kind === 'media.server.scan') {
      result = await triggerServerScan(asString(plan.params.service) as MediaServiceKind, input.actor);
    } else {
      throw new AppError('FNBOX_NOT_IMPLEMENTED', '未知媒体编排动作', '重新生成计划');
    }
    plan.state = 'applied';
    plan.appliedAt = nowIso();
    plan.result = result;
    plan.error = undefined;
  } catch (error) {
    plan.state = 'failed';
    plan.error = error instanceof Error ? error.message : String(error);
    persistPlans(plans);
    audit(input.actor, 'media.plan.apply.failed', plan.target, { planId: plan.id, error: plan.error });
    throw error;
  }
  persistPlans(plans);
  change(input.actor, plan.target, null, result, plan.id);
  audit(input.actor, 'media.plan.apply', plan.target, { planId: plan.id, kind: plan.kind, risk: plan.risk });
  return plan;
}
