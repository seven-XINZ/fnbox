import { defineStore } from 'pinia';
import { fetchDockerResource, type DockerResourceKind } from '../api/docker';

export interface DockerImageRow {
  id: string;
  shortId: string;
  ref: string;
  tags: string[];
  size: string;
  sizeBytes: number;
  created: string;
  containers: number;
  raw: Record<string, unknown>;
}

export interface DockerVolumeContainer {
  name: string;
  state: string;
  destination: string;
  readOnly: boolean;
}

export interface DockerVolumeRow {
  name: string;
  driver: string;
  mountpoint: string;
  created: string;
  containers: DockerVolumeContainer[];
  raw: Record<string, unknown>;
}

export interface DockerNetworkRow {
  id: string;
  shortId: string;
  name: string;
  driver: string;
  scope: string;
  containerCount: number;
  raw: Record<string, unknown>;
}

export interface DockerStackRow {
  name: string;
  containers: number;
}

interface DockerResourcesState {
  imagesRaw: Array<Record<string, unknown>>;
  volumesRaw: Array<Record<string, unknown>>;
  networksRaw: Array<Record<string, unknown>>;
  stacksRaw: DockerStackRow[];
  loading: Record<DockerResourceKind, boolean>;
  error: Record<DockerResourceKind, string>;
  lastUpdated: Record<DockerResourceKind, string>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

export function formatDockerBytes(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 100 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

function formatUnixTime(value: unknown): string {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false });
}

function formatIsoTime(value: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

function normalizeImage(raw: Record<string, unknown>): DockerImageRow {
  const tags = Array.isArray(raw.RepoTags) ? raw.RepoTags.map(String).filter(Boolean) : [];
  const id = String(raw.Id ?? '');
  return {
    id,
    shortId: id.replace(/^sha256:/, '').slice(0, 12),
    ref: tags[0] ?? id.replace(/^sha256:/, '').slice(0, 12),
    tags,
    size: formatDockerBytes(raw.Size),
    sizeBytes: Number(raw.Size ?? 0),
    created: formatUnixTime(raw.Created),
    containers: Number(raw.Containers ?? 0),
    raw
  };
}

function normalizeVolume(raw: Record<string, unknown>): DockerVolumeRow {
  const containers = Array.isArray(raw.containers)
    ? raw.containers.map((item) => {
        const container = asRecord(item);
        return {
          name: String(container.name ?? '—'),
          state: String(container.state ?? ''),
          destination: String(container.destination ?? ''),
          readOnly: container.readOnly === true
        };
      })
    : [];
  return {
    name: String(raw.Name ?? '—'),
    driver: String(raw.Driver ?? 'local'),
    mountpoint: String(raw.Mountpoint ?? '—'),
    created: formatIsoTime(raw.CreatedAt),
    containers,
    raw
  };
}

function normalizeNetwork(raw: Record<string, unknown>): DockerNetworkRow {
  const containers = asRecord(raw.Containers);
  const id = String(raw.Id ?? '');
  return {
    id,
    shortId: id.slice(0, 12),
    name: String(raw.Name ?? '—'),
    driver: String(raw.Driver ?? '—'),
    scope: String(raw.Scope ?? '—'),
    containerCount: Object.keys(containers).length,
    raw
  };
}

function normalizeStack(raw: unknown): DockerStackRow {
  const row = asRecord(raw);
  return {
    name: String(row.name ?? '—'),
    containers: Number(row.containers ?? 0)
  };
}

export const useDockerResourcesStore = defineStore('dockerResources', {
  state: (): DockerResourcesState => ({
    imagesRaw: [],
    volumesRaw: [],
    networksRaw: [],
    stacksRaw: [],
    loading: { images: false, volumes: false, networks: false, stacks: false },
    error: { images: '', volumes: '', networks: '', stacks: '' },
    lastUpdated: { images: '', volumes: '', networks: '', stacks: '' }
  }),
  getters: {
    images(state): DockerImageRow[] {
      return state.imagesRaw.map(normalizeImage);
    },
    volumes(state): DockerVolumeRow[] {
      return state.volumesRaw.map(normalizeVolume);
    },
    networks(state): DockerNetworkRow[] {
      return state.networksRaw.map(normalizeNetwork);
    },
    stacks(state): DockerStackRow[] {
      return state.stacksRaw.map(normalizeStack);
    }
  },
  actions: {
    async load(kind: DockerResourceKind, options: { soft?: boolean } = {}): Promise<void> {
      if (!options.soft) this.loading[kind] = true;
      this.error[kind] = '';
      try {
        const data = await fetchDockerResource<unknown>(kind);
        if (kind === 'images') this.imagesRaw = asArray(data);
        if (kind === 'volumes') {
          const payload = asRecord(data);
          this.volumesRaw = Array.isArray(payload.Volumes) ? asArray(payload.Volumes) : asArray(data);
        }
        if (kind === 'networks') this.networksRaw = asArray(data);
        if (kind === 'stacks') this.stacksRaw = Array.isArray(data) ? data.map(normalizeStack) : [];
        this.lastUpdated[kind] = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      } catch (error) {
        this.error[kind] = error instanceof Error ? error.message : 'Docker 资源加载失败';
      } finally {
        this.loading[kind] = false;
      }
    }
  }
});
