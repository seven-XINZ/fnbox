import { api } from './client';

export interface DockerLogsResponse {
  id: string;
  tail: string | number;
  logs: string;
  bytes: number;
  truncated: boolean;
  lines: number;
}

export type DockerResourceKind = 'images' | 'volumes' | 'networks' | 'stacks';

export interface DockerOverview {
  generatedAt: string;
  daemon: {
    name: string;
    id: string;
    version: string;
    os: string;
    architecture: string;
    kernel: string;
    driver: string;
    rootDir: string;
    cgroupDriver: string;
    cgroupVersion: string;
    loggingDriver: string;
    liveRestore: boolean;
    mirrors: string[];
    insecureRegistries: string[];
  };
  counts: {
    containers: number;
    running: number;
    stopped: number;
    images: number;
    volumes: number;
    networks: number;
    stacks: number;
  };
  disk: {
    layersSize: number;
    images: { count: number; size: number };
    containers: { count: number; size: number };
    volumes: { count: number; size: number };
    buildCache: { count: number; size: number };
  };
}

export function fetchContainers(): Promise<Array<Record<string, unknown>>> {
  return api<Array<Record<string, unknown>>>('/api/v1/docker/containers');
}

export function fetchDockerOverview(): Promise<DockerOverview> {
  return api<DockerOverview>('/api/v1/docker/overview');
}

export interface DockerRegistryItem {
  name: string;
  description: string;
  stars: number | null;
  pulls: number | null;
  official: boolean;
  owner: string;
  kind: string;
}

export function searchDockerRegistry(query: string, limit = 12): Promise<{ q: string; items: DockerRegistryItem[] }> {
  return api<{ q: string; items: Array<Partial<DockerRegistryItem>> }>(
    `/api/v1/docker/registry?q=${encodeURIComponent(query)}&limit=${limit}`
  ).then((result) => ({
    q: result.q,
    items: result.items.map((item) => ({
      name: String(item.name ?? ''),
      description: String(item.description ?? ''),
      stars: Number(item.stars ?? 0),
      pulls: Number(item.pulls ?? 0),
      official: Boolean(item.official),
      owner: String(item.owner ?? 'library'),
      kind: String(item.kind ?? 'registry')
    }))
  }));
}

export function fetchDockerResource<T = unknown>(kind: DockerResourceKind): Promise<T> {
  return api<T>(`/api/v1/docker/${kind}`);
}

export function createDockerVolume(name: string, driver = 'local', confirm: 'YES' = 'YES'): Promise<Record<string, unknown>> {
  return api('/api/v1/docker/volumes', {
    method: 'POST',
    body: JSON.stringify({ name, driver, confirm })
  });
}

export function deleteDockerVolume(name: string, force = true, confirm: 'APPLY' = 'APPLY'): Promise<{ name: string; removed: boolean }> {
  return api(`/api/v1/docker/volumes/${encodeURIComponent(name)}/delete`, {
    method: 'POST',
    body: JSON.stringify({ force, confirm })
  });
}

export interface ComposeFileResponse {
  project: string;
  file: string;
  folder: string;
  content: string;
  source: 'local' | 'native';
  bytes: number;
  updatedAt: string | null;
  backup?: string | null;
  warnings?: string[];
}

export interface ComposeUpgradeResponse {
  project: string;
  file: string;
  steps: Array<{ action: string; ok: boolean; ms: number; result: unknown }>;
  status: string;
}

export function fetchComposeFile(project: string, file?: string): Promise<ComposeFileResponse> {
  const query = file ? `?file=${encodeURIComponent(file)}` : '';
  return api<ComposeFileResponse>(`/api/v1/docker/compose/projects/${encodeURIComponent(project)}/file${query}`);
}

export function saveComposeFile(project: string, content: string, file?: string): Promise<ComposeFileResponse> {
  return api<ComposeFileResponse>(`/api/v1/docker/compose/projects/${encodeURIComponent(project)}/file`, {
    method: 'POST',
    body: JSON.stringify({ project, file, content, confirm: 'APPLY' })
  });
}

export function upgradeComposeProject(project: string, file?: string, options: { build?: boolean; restart?: boolean } = {}): Promise<ComposeUpgradeResponse> {
  return api<ComposeUpgradeResponse>(`/api/v1/docker/compose/projects/${encodeURIComponent(project)}/upgrade`, {
    method: 'POST',
    body: JSON.stringify({ project, file, confirm: 'APPLY', build: options.build !== false, restart: options.restart !== false })
  });
}

export function fetchContainerLogs(id: string, tail: number | 'all' = 100): Promise<DockerLogsResponse> {
  const query = tail === 'all' ? 'all' : String(tail);
  return api<DockerLogsResponse>(`/api/v1/docker/containers/${encodeURIComponent(id)}/logs?tail=${encodeURIComponent(query)}`);
}

export function fetchContainerInspect(id: string): Promise<Record<string, unknown>> {
  return api<Record<string, unknown>>(`/api/v1/docker/containers/${encodeURIComponent(id)}/inspect`);
}

export function fetchContainerStats(id: string): Promise<Record<string, unknown>> {
  return api<Record<string, unknown>>(`/api/v1/docker/containers/${encodeURIComponent(id)}/stats`);
}

export interface ContainerExecOnceResponse {
  id: string;
  exitCode: number;
  output: string;
  bytes: number;
  truncated: boolean;
  durationMs: number;
}

export function execContainerOnce(id: string, command: string, timeoutSeconds = 30): Promise<ContainerExecOnceResponse> {
  return api<ContainerExecOnceResponse>(`/api/v1/docker/containers/${encodeURIComponent(id)}/exec`, {
    method: 'POST',
    body: JSON.stringify({ command, timeout: timeoutSeconds })
  });
}

export function dockerExecWsUrl(containerId: string, csrf: string, cols: number, rows: number, shell = '/bin/sh'): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const params = new URLSearchParams({
    containerId,
    csrf,
    cols: String(cols),
    rows: String(rows),
    shell,
  });
  return `${proto}://${window.location.host}${import.meta.env.BASE_URL}ws/docker-exec?${params.toString()}`;
}

export function renameContainer(id: string, name: string): Promise<{ id: string; name: string }> {
  return api(`/api/v1/docker/containers/${encodeURIComponent(id)}/rename`, {
    method: 'POST',
    body: JSON.stringify({ name })
  });
}

export function commitContainer(id: string, repo: string, tag: string): Promise<unknown> {
  return api(`/api/v1/docker/containers/${encodeURIComponent(id)}/commit`, {
    method: 'POST',
    body: JSON.stringify({ repo, tag })
  });
}

export function nativeDockerAction(
  action: string,
  params: Record<string, unknown>,
  confirm: 'YES' | 'APPLY'
): Promise<unknown> {
  return api('/api/v1/native/action', {
    method: 'POST',
    body: JSON.stringify({ action, params, confirm })
  });
}
