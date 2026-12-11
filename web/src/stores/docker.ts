import { defineStore } from 'pinia';
import { fetchContainers } from '../api/docker';

export interface DockerContainerRow {
  id: string;
  fullId: string;
  name: string;
  image: string;
  state: string;
  status: string;
  created: string;
  ports: string;
  project: string;
  raw: Record<string, unknown>;
}

interface DockerState {
  items: DockerContainerRow[];
  loading: boolean;
  error: string;
  lastUpdated: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function formatCreated(value: unknown): string {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false });
}

function normalizeContainer(raw: Record<string, unknown>): DockerContainerRow {
  const names = Array.isArray(raw.Names) ? raw.Names.map(String) : [];
  const labels = asRecord(raw.Labels);
  const ports = Array.isArray(raw.Ports)
    ? raw.Ports.map((item) => {
        const port = asRecord(item);
        const privatePort = String(port.PrivatePort ?? '');
        const type = String(port.Type ?? 'tcp');
        return port.PublicPort ? `${port.PublicPort}→${privatePort}/${type}` : `${privatePort}/${type}`;
      }).join('，')
    : '';
  const fullId = String(raw.Id ?? '');
  return {
    id: fullId.slice(0, 12),
    fullId,
    name: String(names[0] ?? fullId.slice(0, 12)).replace(/^\//, ''),
    image: String(raw.Image ?? '—'),
    state: String(raw.State ?? 'unknown'),
    status: String(raw.Status ?? '—'),
    created: formatCreated(raw.Created),
    ports: ports || '—',
    project: String(labels['com.docker.compose.project'] ?? ''),
    raw
  };
}

export const useDockerStore = defineStore('docker', {
  state: (): DockerState => ({
    items: [],
    loading: false,
    error: '',
    lastUpdated: ''
  }),
  getters: {
    runningCount(state): number {
      return state.items.filter((item) => item.state === 'running').length;
    },
    stoppedCount(state): number {
      return state.items.filter((item) => item.state !== 'running').length;
    },
    projectCount(state): number {
      return new Set(state.items.map((item) => item.project).filter(Boolean)).size;
    }
  },
  actions: {
    async load(options: { soft?: boolean } = {}): Promise<void> {
      if (!options.soft) this.loading = true;
      this.error = '';
      try {
        const raw = await fetchContainers();
        this.items = raw.map(normalizeContainer);
        this.lastUpdated = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      } catch (error) {
        this.error = error instanceof Error ? error.message : 'Docker 容器加载失败';
      } finally {
        this.loading = false;
      }
    },
    patchContainer(fullId: string, patch: Partial<DockerContainerRow>): void {
      const target = this.items.find((item) => item.fullId === fullId);
      if (target) Object.assign(target, patch);
    }
  }
});
