import { lookupIpGeo, type IpGeoResult } from '../core/ip2region.js';
import type { AccessIpRecord, AccessPort } from './access-map.js';

export type AccessDecision = 'allow' | 'deny' | 'unknown';
export type AccessRange = '24h' | '7d' | '30d';

export interface AccessAggregateInput {
  ip: string;
  ts?: string;
  decision?: AccessDecision;
  eventCount?: number;
  lastSeen?: string;
  sources?: string[];
  ports?: AccessPort[];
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
  decision: AccessDecision;
  eventCount: number;
  lastSeen: string;
  sources: string[];
  ports: AccessPort[];
  geoSource: string;
  degraded: boolean;
}

export interface AccessAggregateResult {
  range: AccessRange;
  generatedAt: string;
  totalRecords: number;
  matchedRecords: number;
  unknownCount: number;
  page: number;
  pageSize: number;
  totalCities: number;
  cities: CityAggregate[];
  cityKey?: string | undefined;
  city?: CityAggregate;
  details?: AccessIpDetail[];
}

export interface AggregateOptions {
  range?: AccessRange;
  decision?: AccessDecision | 'all';
  page?: number;
  pageSize?: number;
  cityKey?: string | undefined;
  now?: Date;
  geoResolver?: (ip: string) => IpGeoResult | Promise<IpGeoResult>;
}

const RANGE_MS: Record<AccessRange, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

const UNKNOWN_CITY_KEY = '未知|未知|未知|未知';
const GEO_BATCH_SIZE = 256;

export function rangeCutoff(range: AccessRange, now: Date = new Date()): number {
  return now.getTime() - RANGE_MS[range];
}

function latestEventTime(record: AccessIpRecord): number {
  let latest = 0;
  for (const event of record.events) {
    const time = Date.parse(event.at);
    if (Number.isFinite(time) && time > latest) latest = time;
  }
  return latest;
}

function decisionOfRecord(record: AccessIpRecord): AccessDecision {
  if (record.blocked) return 'deny';
  if (record.allowed) return 'allow';
  if (record.events.some((event) => event.action === 'deny')) return 'deny';
  if (record.events.some((event) => event.action === 'allow')) return 'allow';
  return 'unknown';
}

function normalizeInput(source: AccessIpRecord | AccessAggregateInput): AccessAggregateInput {
  if ('events' in source) {
    const record = source as AccessIpRecord;
    const eventTime = latestEventTime(record);
    return {
      ip: record.ip,
      ts: eventTime ? new Date(eventTime).toISOString() : record.lastSeen,
      decision: decisionOfRecord(record),
      eventCount: record.eventCount,
      lastSeen: record.lastSeen,
      sources: record.sources,
      ports: record.ports,
    };
  }
  return source;
}

export function cityKeyOf(geo: Pick<IpGeoResult, 'country' | 'province' | 'city' | 'isp'>): string {
  return [geo.country || '未知', geo.province || '未知', geo.city || '未知', geo.isp || '未知'].join('|');
}

function normalizePage(value: unknown, fallback: number, max: number): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return fallback;
  return Math.min(max, Math.floor(number));
}

function maxIso(a: string, b: string): string {
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

export async function aggregateAccessRecords(
  sources: Array<AccessIpRecord | AccessAggregateInput>,
  options: AggregateOptions = {},
): Promise<AccessAggregateResult> {
  const range = options.range ?? '24h';
  const decisionFilter = options.decision ?? 'all';
  const page = normalizePage(options.page, 1, 10000);
  const pageSize = normalizePage(options.pageSize, 20, 100);
  const now = options.now ?? new Date();
  const cutoff = rangeCutoff(range, now);
  const resolver = options.geoResolver ?? lookupIpGeo;
  const targetCityKey = options.cityKey?.trim() || undefined;

  const byIp = new Map<string, AccessAggregateInput>();
  for (const source of sources) {
    const input = normalizeInput(source);
    if (!input.ip) continue;
    const existing = byIp.get(input.ip);
    if (!existing) {
      byIp.set(input.ip, input);
      continue;
    }
    existing.eventCount = (existing.eventCount ?? 0) + (input.eventCount ?? 0);
    existing.lastSeen = maxIso(
      existing.lastSeen ?? input.lastSeen ?? now.toISOString(),
      input.lastSeen ?? existing.lastSeen ?? now.toISOString(),
    );
    existing.sources = [...new Set([...(existing.sources ?? []), ...(input.sources ?? [])])];
    existing.ports = [...(existing.ports ?? []), ...(input.ports ?? [])].slice(0, 20);
    if (!existing.ts && input.ts) existing.ts = input.ts;
  }

  const matched: AccessAggregateInput[] = [];
  for (const input of byIp.values()) {
    const time = Date.parse(input.ts ?? input.lastSeen ?? '');
    if (Number.isFinite(time) && time < cutoff) continue;
    if (decisionFilter !== 'all' && (input.decision ?? 'unknown') !== decisionFilter) continue;
    matched.push(input);
  }

  const groups = new Map<string, CityAggregate>();
  const targetDetails: AccessIpDetail[] = [];
  let unknownCount = 0;

  const consumeBatch = async (batch: AccessAggregateInput[]): Promise<void> => {
    const batchResults = batch.map((input) => resolver(input.ip));
    const resolved = batchResults.some((result) => result instanceof Promise)
      ? await Promise.all(batchResults)
      : (batchResults as IpGeoResult[]);

    for (let index = 0; index < batch.length; index += 1) {
      const input = batch[index]!;
      const geo = resolved[index]!;
      const key = cityKeyOf(geo);
      if (geo.country === '未知' || key === UNKNOWN_CITY_KEY) unknownCount += 1;
      if (targetCityKey && key !== targetCityKey) continue;

      const decision = input.decision ?? 'unknown';
      const lastSeen = input.lastSeen ?? input.ts ?? now.toISOString();
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          country: geo.country || '未知',
          province: geo.province || '未知',
          city: geo.city || '未知',
          isp: geo.isp || '未知',
          total: 0,
          allow: 0,
          deny: 0,
          unknown: 0,
          ips: 0,
          lastSeen,
        };
        groups.set(key, group);
      }
      group.total += 1;
      group.ips += 1;
      group[decision] += 1;
      group.lastSeen = maxIso(group.lastSeen, lastSeen);

      if (targetCityKey) {
        targetDetails.push({
          ip: input.ip,
          country: geo.country,
          countryName: geo.countryName,
          ...(geo.province ? { province: geo.province } : {}),
          ...(geo.city ? { city: geo.city } : {}),
          ...(geo.isp ? { isp: geo.isp } : {}),
          ...(geo.countryCode ? { countryCode: geo.countryCode } : {}),
          decision,
          eventCount: input.eventCount ?? 1,
          lastSeen,
          sources: input.sources ?? [],
          ports: input.ports ?? [],
          geoSource: geo.source,
          degraded: geo.degraded,
        });
      }
    }
  };

  for (let offset = 0; offset < matched.length; offset += GEO_BATCH_SIZE) {
    await consumeBatch(matched.slice(offset, offset + GEO_BATCH_SIZE));
  }

  const cities = [...groups.values()].sort(
    (a, b) => b.total - a.total || Date.parse(b.lastSeen) - Date.parse(a.lastSeen),
  );
  const totalCities = cities.length;
  const pagedCities = targetCityKey ? cities : cities.slice((page - 1) * pageSize, page * pageSize);
  const result: AccessAggregateResult = {
    range,
    generatedAt: now.toISOString(),
    totalRecords: sources.length,
    matchedRecords: matched.length,
    unknownCount,
    page,
    pageSize,
    totalCities,
    cities: pagedCities,
  };

  if (targetCityKey) {
    const city = cities.find((item) => item.key === targetCityKey);
    result.cityKey = targetCityKey;
    if (city) {
      result.city = city;
      const details = targetDetails.sort(
        (a, b) => b.eventCount - a.eventCount || b.lastSeen.localeCompare(a.lastSeen),
      );
      result.details = details.slice((page - 1) * pageSize, page * pageSize);
    } else {
      result.details = [];
    }
  }
  return result;
}
