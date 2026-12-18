import { api } from './client';

export interface NetworkInterface {
  name: string;
  address: string;
  family: string;
  internal: boolean;
  cidr: string;
}

export interface NetworkTraffic {
  name: string;
  rx: number;
  tx: number;
}

export interface NetworkPort {
  address: string;
  port: number;
  proto: string;
  process: string;
}

export interface NetworkRoute {
  iface: string;
  destination: string;
  gateway: string;
  flags: string;
}

export interface NetworkOverview {
  at: string;
  interfaces: NetworkInterface[];
  traffic: NetworkTraffic[];
  ports: NetworkPort[];
  routes: NetworkRoute[];
  dns: string[];
  degraded: string[];
}

export function fetchNetworkOverview(signal?: AbortSignal): Promise<NetworkOverview> {
  return api<NetworkOverview>('/api/v1/network/overview', { signal });
}
