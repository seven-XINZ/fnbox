import { sanitizeError } from './system-monitor.js';

export interface NetworkInterfaceSnapshot {
  name: string;
  address: string;
  family: string;
  internal: boolean;
  cidr: string;
}

export interface NetworkTrafficSnapshot {
  name: string;
  rx: number;
  tx: number;
}

export interface NetworkPortSnapshot {
  address: string;
  port: number;
  proto: string;
  process: string;
}

export interface NetworkRouteSnapshot {
  iface: string;
  destination: string;
  gateway: string;
  flags: string;
}

export interface NetworkOverviewSnapshot {
  at: string;
  interfaces: NetworkInterfaceSnapshot[];
  traffic: NetworkTrafficSnapshot[];
  ports: NetworkPortSnapshot[];
  routes: NetworkRouteSnapshot[];
  dns: string[];
  degraded: string[];
}

export interface NetworkOverviewCollectors {
  interfaces: () => NetworkInterfaceSnapshot[] | Promise<NetworkInterfaceSnapshot[]>;
  traffic: () => NetworkTrafficSnapshot[] | Promise<NetworkTrafficSnapshot[]>;
  ports: () => NetworkPortSnapshot[] | Promise<NetworkPortSnapshot[]>;
  routes: () => NetworkRouteSnapshot[] | Promise<NetworkRouteSnapshot[]>;
  dns: () => string[] | Promise<string[]>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validInterfaces(value: unknown): value is NetworkInterfaceSnapshot[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.name === 'string' && typeof item.address === 'string');
}

function validTraffic(value: unknown): value is NetworkTrafficSnapshot[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.name === 'string');
}

function validPorts(value: unknown): value is NetworkPortSnapshot[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && Number.isFinite(Number(item.port)));
}

function validRoutes(value: unknown): value is NetworkRouteSnapshot[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.iface === 'string');
}

function validDns(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export async function collectNetworkOverview(collectors: NetworkOverviewCollectors): Promise<NetworkOverviewSnapshot> {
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

  const [interfaces, traffic, ports, routes, dns] = await Promise.all([
    safeCollect('网络接口', collectors.interfaces, [], validInterfaces),
    safeCollect('网卡流量', collectors.traffic, [], validTraffic),
    safeCollect('监听端口', collectors.ports, [], validPorts),
    safeCollect('路由', collectors.routes, [], validRoutes),
    safeCollect('DNS', collectors.dns, [], validDns),
  ]);

  return {
    at: new Date().toISOString(),
    interfaces,
    traffic,
    ports,
    routes,
    dns,
    degraded,
  };
}
