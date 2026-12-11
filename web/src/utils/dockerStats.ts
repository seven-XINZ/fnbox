export interface DockerContainerStats {
  cpuPercent: number;
  memoryUsed: number;
  memoryLimit: number;
  memoryPercent: number;
  networkRx: number;
  networkTx: number;
  blockRead: number;
  blockWrite: number;
  pids: number;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function number(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeContainerStats(raw: Record<string, unknown>): DockerContainerStats {
  const cpuStats = record(raw.cpu_stats);
  const preCpuStats = record(raw.precpu_stats);
  const cpuUsage = record(cpuStats.cpu_usage);
  const preCpuUsage = record(preCpuStats.cpu_usage);
  const cpuDelta = number(cpuUsage.total_usage) - number(preCpuUsage.total_usage);
  const systemDelta = number(cpuStats.system_cpu_usage) - number(preCpuStats.system_cpu_usage);
  const percpu = Array.isArray(cpuUsage.percpu_usage) ? cpuUsage.percpu_usage.length : 0;
  const onlineCpus = number(cpuStats.online_cpus, percpu || 1);
  const cpuPercent = systemDelta > 0 && cpuDelta >= 0 ? (cpuDelta / systemDelta) * onlineCpus * 100 : 0;

  const memoryStats = record(raw.memory_stats);
  const memoryStatsDetail = record(memoryStats.stats);
  const memoryLimit = number(memoryStats.limit);
  const memoryUsageRaw = number(memoryStats.usage);
  const cache = number(memoryStatsDetail.cache);
  const memoryUsed = Math.max(0, memoryUsageRaw - cache);
  const memoryPercent = memoryLimit > 0 ? (memoryUsed / memoryLimit) * 100 : 0;

  const networks = record(raw.networks);
  let networkRx = 0;
  let networkTx = 0;
  for (const value of Object.values(networks)) {
    const network = record(value);
    networkRx += number(network.rx_bytes);
    networkTx += number(network.tx_bytes);
  }

  const blkio = record(raw.blkio_stats);
  const ioEntries = Array.isArray(blkio.io_service_bytes_recursive) ? blkio.io_service_bytes_recursive : [];
  let blockRead = 0;
  let blockWrite = 0;
  for (const entry of ioEntries) {
    const item = record(entry);
    const op = String(item.op ?? '').toLowerCase();
    const value = number(item.value);
    if (op === 'read') blockRead += value;
    if (op === 'write') blockWrite += value;
  }

  const pidsStats = record(raw.pids_stats);
  return {
    cpuPercent: Math.min(999, Math.max(0, cpuPercent)),
    memoryUsed,
    memoryLimit,
    memoryPercent: Math.min(100, Math.max(0, memoryPercent)),
    networkRx,
    networkTx,
    blockRead,
    blockWrite,
    pids: number(pidsStats.current),
  };
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let n = value;
  let unit = 0;
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024;
    unit += 1;
  }
  return `${n >= 100 ? n.toFixed(0) : n.toFixed(1)} ${units[unit]}`;
}

export interface DockerStatsSample {
  t: number;
  cpu: number;
  memory: number;
  netIn: number;
  netOut: number;
  diskRead: number;
  diskWrite: number;
  pids: number;
}

export interface DockerStatsCounter {
  t: number;
  networkRx: number;
  networkTx: number;
  blockRead: number;
  blockWrite: number;
}

export function buildStatsSample(stats: DockerContainerStats, previous: DockerStatsCounter | null, now = Date.now()): DockerStatsSample {
  const dt = previous ? Math.max(1, (now - previous.t) / 1000) : 0;
  const rate = (current: number, last: number | undefined): number => {
    if (!previous || last === undefined || dt <= 0 || current < last) return 0;
    return (current - last) / dt;
  };
  return {
    t: now,
    cpu: stats.cpuPercent,
    memory: stats.memoryPercent,
    netIn: rate(stats.networkRx, previous?.networkRx),
    netOut: rate(stats.networkTx, previous?.networkTx),
    diskRead: rate(stats.blockRead, previous?.blockRead),
    diskWrite: rate(stats.blockWrite, previous?.blockWrite),
    pids: stats.pids
  };
}

export function pushStatsSample(history: DockerStatsSample[], sample: DockerStatsSample, max = 60): DockerStatsSample[] {
  return [...history, sample].slice(-max);
}
