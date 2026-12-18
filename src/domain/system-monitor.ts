export interface SystemCpuSnapshot {
  usage: number;
  cores: number;
}

export interface SystemMemorySnapshot {
  total: number;
  free: number;
  used: number;
  percent: number;
}

export interface SystemDiskSnapshot {
  fs: string;
  size: number;
  used: number;
  avail: number;
  mount: string;
}

export interface SystemBlockDeviceSnapshot {
  name: string;
  type: string;
  size: number;
  mount: string;
  model: string;
  rota: boolean;
}

export interface SystemNetSnapshot {
  name: string;
  rx: number;
  tx: number;
}

export interface SystemProcessSnapshot {
  pid: number;
  name: string;
  cpu: number;
  mem: number;
  rss: number;
  state: string;
}

export interface SystemPortSnapshot {
  address: string;
  port: number;
  proto: string;
  process: string;
}

export interface SystemRouteSnapshot {
  iface: string;
  destination: string;
  gateway: string;
  flags: string;
}

export interface SystemMonitorSnapshot {
  at: string;
  cpu: SystemCpuSnapshot;
  memory: SystemMemorySnapshot;
  load: number[];
  uptime: number;
  temp: number | null;
  disks: SystemDiskSnapshot[];
  blockDevices: SystemBlockDeviceSnapshot[];
  nets: SystemNetSnapshot[];
  processes: SystemProcessSnapshot[];
  ports: SystemPortSnapshot[];
  routes: SystemRouteSnapshot[];
  dns: string[];
  degraded: string[];
}

export interface SystemMonitorCollectors {
  cpu: () => SystemCpuSnapshot | Promise<SystemCpuSnapshot>;
  memory: () => SystemMemorySnapshot | Promise<SystemMemorySnapshot>;
  load: () => number[] | Promise<number[]>;
  uptime: () => number | Promise<number>;
  temp: () => number | null | Promise<number | null>;
  disks: () => SystemDiskSnapshot[] | Promise<SystemDiskSnapshot[]>;
  blockDevices: () => SystemBlockDeviceSnapshot[] | Promise<SystemBlockDeviceSnapshot[]>;
  nets: () => SystemNetSnapshot[] | Promise<SystemNetSnapshot[]>;
  processes: () => SystemProcessSnapshot[] | Promise<SystemProcessSnapshot[]>;
  ports: () => SystemPortSnapshot[] | Promise<SystemPortSnapshot[]>;
  routes: () => SystemRouteSnapshot[] | Promise<SystemRouteSnapshot[]>;
  dns: () => string[] | Promise<string[]>;
}

export function sanitizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/(password|token|api[_-]?key|secret)\s*[=:]\s*[^\s&]+/gi, '$1=[redacted]')
    .replace(/\s+/g, ' ')
    .slice(0, 160);
}

export async function collectSystemMonitor(collectors: SystemMonitorCollectors): Promise<SystemMonitorSnapshot> {
  const degraded: string[] = [];

  async function safeCollect<T>(
    label: string,
    collect: () => T | Promise<T>,
    fallback: T,
    validate?: (value: T) => boolean,
  ): Promise<T> {
    try {
      const value = await collect();
      if (validate && !validate(value)) throw new Error('采集结果格式无效');
      return value;
    } catch (error) {
      degraded.push(`${label}采集失败：${sanitizeError(error)}`);
      return fallback;
    }
  }

  const [
    cpu,
    memory,
    load,
    uptime,
    temp,
    disks,
    blockDevices,
    nets,
    processes,
    ports,
    routes,
    dns,
  ] = await Promise.all([
    safeCollect('CPU', collectors.cpu, { usage: 0, cores: 0 }),
    safeCollect('内存', collectors.memory, { total: 0, free: 0, used: 0, percent: 0 }),
    safeCollect('负载', collectors.load, [], (value) => Array.isArray(value)),
    safeCollect('运行时长', collectors.uptime, 0),
    safeCollect('温度', collectors.temp, null),
    safeCollect('磁盘', collectors.disks, [], (value) => Array.isArray(value)),
    safeCollect('块设备', collectors.blockDevices, [], (value) => Array.isArray(value)),
    safeCollect('网络接口', collectors.nets, [], (value) => Array.isArray(value)),
    safeCollect('进程', collectors.processes, [], (value) => Array.isArray(value)),
    safeCollect('监听端口', collectors.ports, [], (value) => Array.isArray(value)),
    safeCollect('路由', collectors.routes, [], (value) => Array.isArray(value)),
    safeCollect('DNS', collectors.dns, [], (value) => Array.isArray(value)),
  ]);

  return {
    at: new Date().toISOString(),
    cpu,
    memory,
    load,
    uptime,
    temp,
    disks,
    blockDevices,
    nets,
    processes,
    ports,
    routes,
    dns,
    degraded,
  };
}
