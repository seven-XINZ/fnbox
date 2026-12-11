import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { APP_DEST } from '../config.js';
import { countries } from 'countries-list';

export interface GeoIpInfo {
  country: string;
  countryName: string;
  region?: string | undefined;
  lat: number | null;
  lon: number | null;
  source: 'offline-geoip-country';
}

let loader: Promise<{ lookup: (ip: string) => GeoipCountryResult | null }> | null = null;

interface GeoipCountryResult {
  country?: string;
  name?: string;
  continent_name?: string;
}

function candidateDataDirs(): string[] {
  return [
    path.join(APP_DEST, 'server', 'data', 'geoip-country'),
    path.join(APP_DEST, 'app', 'server', 'data', 'geoip-country'),
    path.join(process.cwd(), 'app', 'server', 'data', 'geoip-country')
  ];
}

function resolveDataDir(): string {
  const candidates = candidateDataDirs();
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'geoip-country.dat'))) ?? candidates[0]!;
}

async function loadGeoip(): Promise<{ lookup: (ip: string) => GeoipCountryResult | null }> {
  if (!loader) {
    loader = (async () => {
      process.env.GEOIP_DATADIR = resolveDataDir();
      const mod = await import('geoip-country');
      return mod as unknown as { lookup: (ip: string) => GeoipCountryResult | null };
    })();
  }
  return loader;
}

export function isPrivateOrLoopback(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (net.isIPv6(ip)) {
    const value = ip.toLowerCase();
    return value === '::1' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80:') || value.startsWith('::ffff:127.') || value.startsWith('::ffff:10.') || value.startsWith('::ffff:192.168.') || /^::ffff:172\.(1[6-9]|2\d|3[0-1])\./.test(value);
  }
  return false;
}

export async function lookupGeoIp(ip: string): Promise<GeoIpInfo | null> {
  if (net.isIP(ip) === 0 || isPrivateOrLoopback(ip)) return null;
  try {
    const geoip = await loadGeoip();
    const result = geoip.lookup(ip);
    const code = String(result?.country ?? '').toUpperCase();
    if (!code) return null;
    const country = countries[code as keyof typeof countries] as { name?: string; lat?: number; lng?: number } | undefined;
    return {
      country: code,
      countryName: result?.name ?? country?.name ?? code,
      ...(result?.continent_name ? { region: result.continent_name } : {}),
      lat: typeof country?.lat === 'number' ? country.lat : null,
      lon: typeof country?.lng === 'number' ? country.lng : null,
      source: 'offline-geoip-country'
    };
  } catch {
    return null;
  }
}
