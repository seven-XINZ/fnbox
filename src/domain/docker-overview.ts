import { docker } from '../adapters/t3.js';

export interface DockerOverviewDiskItem {
  count: number;
  size: number;
}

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
    images: DockerOverviewDiskItem;
    containers: DockerOverviewDiskItem;
    volumes: DockerOverviewDiskItem;
    buildCache: DockerOverviewDiskItem;
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function number(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function stringList(value: unknown): string[] {
  return array(value).map((item) => string(item)).filter(Boolean);
}

function diskItem(value: unknown): DockerOverviewDiskItem {
  const rows = array(value);
  return { count: rows.length, size: rows.reduce<number>((sum, row) => sum + number(record(row).Size), 0) };
}

export function normalizeDockerOverview(input: {
  info?: unknown;
  df?: unknown;
  containers?: unknown;
  images?: unknown;
  volumes?: unknown;
  networks?: unknown;
}): DockerOverview {
  const info = record(input.info);
  const registry = record(info.RegistryConfig);
  const containers = array(input.containers).map(record);
  const images = array(input.images);
  const volumesPayload = record(input.volumes);
  const volumes = Array.isArray(volumesPayload.Volumes) ? volumesPayload.Volumes : array(input.volumes);
  const networks = array(input.networks);
  const df = record(input.df);
  const stackNames = new Set(
    containers
      .map((container) => string(record(container.Labels)['com.docker.compose.project']))
      .filter(Boolean)
  );

  return {
    generatedAt: new Date().toISOString(),
    daemon: {
      name: string(info.Name),
      id: string(info.ID),
      version: string(info.ServerVersion || info.Version),
      os: string(info.OperatingSystem),
      architecture: string(info.Architecture),
      kernel: string(info.KernelVersion),
      driver: string(info.Driver),
      rootDir: string(info.DockerRootDir),
      cgroupDriver: string(info.CgroupDriver),
      cgroupVersion: string(info.CgroupVersion),
      loggingDriver: string(info.LoggingDriver),
      liveRestore: Boolean(info.LiveRestoreEnabled),
      mirrors: stringList(registry.Mirrors),
      insecureRegistries: stringList(registry.InsecureRegistryCIDRs).concat(stringList(registry.IndexConfigs)).filter((value, index, all) => all.indexOf(value) === index),
    },
    counts: {
      containers: containers.length,
      running: containers.filter((container) => string(container.State) === 'running').length,
      stopped: containers.filter((container) => string(container.State) !== 'running').length,
      images: images.length,
      volumes: volumes.length,
      networks: networks.length,
      stacks: stackNames.size,
    },
    disk: {
      layersSize: number(df.LayersSize),
      images: diskItem(df.Images),
      containers: diskItem(df.Containers),
      volumes: diskItem(df.Volumes),
      buildCache: diskItem(df.BuildCache),
    },
  };
}

export async function getDockerOverview(): Promise<DockerOverview> {
  const [info, df, containers, images, volumes, networks] = await Promise.all([
    docker.info(),
    docker.systemDf(),
    docker.containers(),
    docker.images(),
    docker.volumes(),
    docker.networks(),
  ]);
  return normalizeDockerOverview({ info, df, containers, images, volumes, networks });
}
