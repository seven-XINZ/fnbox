import { api } from './client';

export interface MetricSample {
  ts: string;
  cpu: number;
  mem: number;
  load1: number;
  temp: number | null;
  rx: number;
  tx: number;
  dataBytes: number;
}

export interface MonitorSystem {
  at: string;
  cpu: { usage: number; cores: number };
  memory: { total: number; free: number; used: number; percent: number };
  load: number[];
  uptime: number;
  temp: number | null;
  disks: Array<{ fs: string; size: number; used: number; avail: number; mount: string }>;
  blockDevices: Array<{ name: string; type: string; size: number; mount: string; model: string; rota: boolean }>;
  nets: Array<{ name: string; rx: number; tx: number }>;
  processes: Array<{ pid: number; name: string; cpu: number; mem: number; rss: number; state: string }>;
  ports: Array<{ address: string; port: number; proto: string; process: string }>;
  routes: Array<{ iface: string; destination: string; gateway: string; flags: string }>;
  dns: string[];
}

export function fetchMetrics(range: '1h' | '24h' | '7d'): Promise<{ range: string; samples: MetricSample[] }> {
  return api(`/api/v1/metrics?range=${encodeURIComponent(range)}`);
}

export function fetchMonitorSystem(): Promise<MonitorSystem> {
  return api<MonitorSystem>('/api/v1/monitor/system');
}
