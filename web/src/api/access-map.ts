import { api } from './client';

export interface AccessPort {
  port: number;
  protocol: string;
  localPort?: number;
  remotePort?: number;
  state?: string;
  direction?: 'inbound' | 'outbound' | 'unknown';
}

export interface AccessEvent {
  at: string;
  source: string;
  action: string;
  port?: number;
  protocol?: string;
  detail?: string;
}

export interface AccessSourceCoverage {
  source: string;
  label: string;
  ok: boolean;
  detail: string;
  lastAt?: string;
}

export interface AccessIpRecord {
  ip: string;
  family: 'ipv4' | 'ipv6';
  scope: 'loopback' | 'lan' | 'public' | 'unknown';
  country?: string;
  countryName?: string;
  region?: string;
  lat?: number | null;
  lon?: number | null;
  geoSource?: string;
  firstSeen: string;
  lastSeen: string;
  eventCount: number;
  activeConnections: number;
  states: string[];
  directions: Array<'inbound' | 'outbound' | 'unknown'>;
  ports: AccessPort[];
  sources: string[];
  blocked: boolean;
  allowed: boolean;
  events: AccessEvent[];
  sourceCoverage: AccessSourceCoverage[];
}

export interface AccessMapSnapshot {
  at: string;
  total: number;
  filtered: number;
  records: AccessIpRecord[];
  sources: AccessSourceCoverage[];
  meta: {
    range: string;
    history: boolean;
    geo: string;
    animation: boolean;
    home: { lat: number; lon: number; label: string };
  };
}

export function fetchAccessMap(params: Record<string, string> = {}): Promise<AccessMapSnapshot> {
  const query = new URLSearchParams(params).toString();
  return api<AccessMapSnapshot>(`/api/v1/access-map${query ? `?${query}` : ''}`);
}
