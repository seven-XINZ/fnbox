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
    ipdb?: {
      mode: string;
      degraded: boolean;
      files: Array<{ name: string; loaded: boolean; error: string }>;
    };
  };
}

export interface IpdbFileStatus {
  name: string;
  path: string;
  ipVersion: 4 | 6 | null;
  structureVersion: number | null;
  createdAt: string | null;
  bytes: number;
  sha256: string | null;
  loaded: boolean;
  error: string;
}

export interface IpdbSettings {
  v4Url: string;
  v4Sha256: string;
  v6Url: string;
  v6Sha256: string;
  updatedAt: string | null;
}

export interface IpdbStatus {
  dir: string;
  mode: 'ip2region' | 'country-fallback' | 'unavailable';
  degraded: boolean;
  checkedAt: string;
  files: IpdbFileStatus[];
  settings: IpdbSettings;
}

export interface CityAggregate {
  key: string;
  country: string;
  province: string;
  city: string;
  isp: string;
  total: number;
  allow: number;
  deny: number;
  unknown: number;
  ips: number;
  lastSeen: string;
}

export interface AccessIpDetail {
  ip: string;
  country: string;
  countryName: string;
  province?: string;
  city?: string;
  isp?: string;
  countryCode?: string;
  decision: 'allow' | 'deny' | 'unknown';
  eventCount: number;
  lastSeen: string;
  sources: string[];
  ports: AccessPort[];
  geoSource: string;
  degraded: boolean;
}

export interface AccessAggregateResult {
  range: '24h' | '7d' | '30d';
  generatedAt: string;
  totalRecords: number;
  matchedRecords: number;
  unknownCount: number;
  page: number;
  pageSize: number;
  totalCities: number;
  cities: CityAggregate[];
  cityKey?: string;
  city?: CityAggregate;
  details?: AccessIpDetail[];
}

export function fetchAccessMap(params: Record<string, string> = {}): Promise<AccessMapSnapshot> {
  const query = new URLSearchParams(params).toString();
  return api<AccessMapSnapshot>(`/api/v1/access-map${query ? `?${query}` : ''}`);
}

export function fetchIpdbStatus(): Promise<IpdbStatus> {
  return api<IpdbStatus>('/api/v1/access-map/ipdb/status');
}

export function importIpdbFile(file: File, version: 4 | 6 | 0): Promise<{ status: IpdbStatus; bytes: number }> {
  return api<{ status: IpdbStatus; bytes: number }>(
    `/api/v1/access-map/ipdb/import?version=${version}`,
    { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' } },
  );
}

export function saveIpdbSettings(settings: Partial<IpdbSettings>): Promise<{ settings: IpdbSettings }> {
  return api<{ settings: IpdbSettings }>('/api/v1/access-map/ipdb/settings', {
    method: 'PATCH',
    body: JSON.stringify(settings),
  });
}

export function updateIpdb(version: 4 | 6 | 0): Promise<{ results: Array<{ version: 4 | 6; bytes: number; sha256: string }> }> {
  return api<{ results: Array<{ version: 4 | 6; bytes: number; sha256: string }> }>(
    '/api/v1/access-map/ipdb/update',
    { method: 'POST', body: JSON.stringify({ version }) },
  );
}

export function fetchAccessAggregates(params: Record<string, string> = {}): Promise<AccessAggregateResult> {
  const query = new URLSearchParams(params).toString();
  return api<AccessAggregateResult>(`/api/v1/access-map/aggregates${query ? `?${query}` : ''}`);
}
