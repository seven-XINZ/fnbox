import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { DATA_DIR } from '../config.js';
import { isPrivateOrLoopback, lookupGeoIp } from '../domain/geoip.js';
import { AppError } from './errors.js';
import { assertSafeHttpUrl, safeHttpRequest } from './net-safe.js';

export type IpdbMode = 'ip2region' | 'country-fallback' | 'unavailable';
export type IpGeoSource = 'ip2region-v4' | 'ip2region-v6' | 'offline-geoip-country' | 'local' | 'unknown';

export interface IpGeoResult {
  ip: string;
  family: 'ipv4' | 'ipv6';
  scope: 'loopback' | 'lan' | 'public' | 'unknown';
  country: string;
  countryName: string;
  province?: string;
  city?: string;
  isp?: string;
  countryCode?: string;
  lat: number | null;
  lon: number | null;
  source: IpGeoSource;
  degraded: boolean;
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
  mode: IpdbMode;
  degraded: boolean;
  checkedAt: string;
  files: IpdbFileStatus[];
  settings: IpdbSettings;
}

interface XdbHeader {
  version: number;
  indexPolicy: number;
  createdAt: number;
  start: number;
  end: number;
  ipVersion: 4 | 6;
  ptrBytes: number;
}

interface LoadedIpdb {
  searchers: Map<4 | 6, XdbSearcher>;
  files: IpdbFileStatus[];
  loadedAt: string;
}

const DEFAULT_SETTINGS: IpdbSettings = {
  v4Url: '',
  v4Sha256: '',
  v6Url: '',
  v6Sha256: '',
  updatedAt: null,
};

let cache: LoadedIpdb | null = null;
let refreshPromise: Promise<LoadedIpdb> | null = null;

export function ipdbDir(): string {
  return path.join(DATA_DIR, 'ipdb');
}

function settingsFile(): string {
  return path.join(ipdbDir(), 'ipdb-settings.json');
}

function readSettings(): IpdbSettings {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) as Partial<IpdbSettings>;
    return {
      v4Url: String(raw.v4Url ?? ''),
      v4Sha256: String(raw.v4Sha256 ?? '').toLowerCase(),
      v6Url: String(raw.v6Url ?? ''),
      v6Sha256: String(raw.v6Sha256 ?? '').toLowerCase(),
      updatedAt: raw.updatedAt ? String(raw.updatedAt) : null,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveIpdbSettings(input: Partial<IpdbSettings>): IpdbSettings {
  const current = readSettings();
  const next: IpdbSettings = {
    v4Url: String(input.v4Url ?? current.v4Url).trim(),
    v4Sha256: String(input.v4Sha256 ?? current.v4Sha256).trim().toLowerCase(),
    v6Url: String(input.v6Url ?? current.v6Url).trim(),
    v6Sha256: String(input.v6Sha256 ?? current.v6Sha256).trim().toLowerCase(),
    updatedAt: new Date().toISOString(),
  };
  for (const [urlKey, hashKey] of [['v4Url', 'v4Sha256'], ['v6Url', 'v6Sha256']] as const) {
    const url = next[urlKey];
    const hash = next[hashKey];
    if (url) {
      if (!/^https?:\/\//i.test(url)) throw new AppError('FNBOX_BAD_REQUEST', '下载地址必须是 http(s) URL', '填写可访问的 xdb 下载地址');
      if (!/^[a-f0-9]{64}$/i.test(hash)) throw new AppError('FNBOX_BAD_REQUEST', '下载地址必须配置 SHA256', '填写 64 位十六进制 SHA256，更新前会校验');
    } else if (hash) {
      throw new AppError('FNBOX_BAD_REQUEST', '配置了 SHA256 但缺少下载地址', '同时填写 URL 与 SHA256');
    }
  }
  fs.mkdirSync(ipdbDir(), { recursive: true, mode: 0o700 });
  const tmp = `${settingsFile()}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, settingsFile());
  fs.chmodSync(settingsFile(), 0o600);
  return next;
}

function parseXdbHeader(buffer: Buffer, fileSize: number = buffer.length): XdbHeader {
  if (buffer.length < 256) throw new Error('xdb 文件小于 256 字节头');
  const version = buffer.readUInt16LE(0);
  const indexPolicy = buffer.readUInt16LE(2);
  const createdAt = buffer.readUInt32LE(4);
  const start = buffer.readUInt32LE(8);
  const end = buffer.readUInt32LE(12);
  const headerIpVersion = buffer.readUInt16LE(16);
  const ptrBytes = buffer.readUInt16LE(18);
  if (version !== 2 && version !== 3) throw new Error(`不支持的 xdb 结构版本：${version}`);
  let ipVersion: 4 | 6;
  if (version === 2) {
    ipVersion = 4;
  } else if (headerIpVersion === 4 || headerIpVersion === 6) {
    ipVersion = headerIpVersion;
  } else {
    throw new Error(`不支持的 xdb IP 版本：${headerIpVersion}`);
  }
  const indexSize = ipVersion === 4 ? 14 : 38;
  if (start < 256 || end > fileSize || end <= start || (end - start) % indexSize !== 0) {
    throw new Error('xdb 索引段边界或对齐异常');
  }
  const effectivePtrBytes = version === 2 ? 4 : ptrBytes;
  if (effectivePtrBytes < 1 || effectivePtrBytes > 8) throw new Error('xdb 指针字节数异常');
  const maxFileBytes = 2n ** BigInt(effectivePtrBytes * 8) - 1n;
  if (BigInt(fileSize) > maxFileBytes) throw new Error('xdb 文件超过当前指针宽度支持范围');
  return { version, indexPolicy, createdAt, start, end, ipVersion, ptrBytes: effectivePtrBytes };
}

function readXdbHeaderFile(file: string): { header: XdbHeader; bytes: number } {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(256);
    const read = fs.readSync(fd, buffer, 0, 256, 0);
    if (read !== 256) throw new Error('xdb 头读取不完整');
    const bytes = fs.fstatSync(fd).size;
    return { header: parseXdbHeader(buffer, bytes), bytes };
  } finally {
    fs.closeSync(fd);
  }
}

function parseIpv6Bytes(ip: string): Buffer {
  const parts = ip.split('::');
  if (parts.length > 2) throw new Error('非法 IPv6 地址');
  let groups: string[];
  if (parts.length === 2) {
    const left = (parts[0] ?? '').split(':');
    const right = (parts[1] ?? '').split(':');
    if (left.length + right.length > 8) throw new Error('非法 IPv6 地址');
    groups = [...left];
    for (let i = 0; i < 8 - left.length - right.length; i += 1) groups.push('');
    groups.push(...right);
  } else {
    groups = (parts[0] ?? '').split(':');
    if (groups.length !== 8) throw new Error('非法 IPv6 地址');
  }
  if (groups.length !== 8) throw new Error('非法 IPv6 地址');
  const bytes = Buffer.alloc(16);
  let offset = 0;
  for (const group of groups) {
    if (group.length === 0) {
      offset += 2;
      continue;
    }
    const value = Number.parseInt(group, 16);
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new Error('非法 IPv6 分组');
    bytes.writeUInt16BE(value, offset);
    offset += 2;
  }
  return bytes;
}

export function parseIpBytes(ip: string): Buffer {
  if (net.isIPv4(ip)) {
    return Buffer.from(Uint8Array.from(ip.split('.').map((part) => Number(part))));
  }
  if (net.isIPv6(ip)) {
    const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
    if (mapped?.[1] && net.isIPv4(mapped[1])) return Buffer.from(Uint8Array.from(mapped[1].split('.').map(Number)));
    return parseIpv6Bytes(ip);
  }
  throw new Error('非法 IP 地址');
}

function compareIndex(ip: Buffer, index: Buffer, offset: number, version: 4 | 6): number {
  if (version === 6) return ip.compare(index, offset, offset + 16);
  let j = offset + 3;
  for (let i = 0; i < 4; i += 1, j -= 1) {
    const a = ip[i] ?? 0;
    const b = index[j] ?? 0;
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

class XdbSearcher {
  constructor(
    private readonly ipVersion: 4 | 6,
    private readonly content: Buffer,
    private readonly header: XdbHeader,
  ) {}

  static load(file: string): XdbSearcher {
    const content = fs.readFileSync(file);
    const header = parseXdbHeader(content);
    return new XdbSearcher(header.ipVersion, content, header);
  }

  search(ip: string): string {
    const bytes = parseIpBytes(ip);
    const expectedBytes = this.ipVersion === 4 ? 4 : 16;
    if (bytes.length !== expectedBytes) throw new Error(`IP 版本与 xdb 不匹配：期望 IPv${this.ipVersion}`);
    const indexSize = this.ipVersion === 4 ? 14 : 38;
    const vectorIndex = bytes[0]! * 256 * 8 + bytes[1]! * 8;
    const startPointer = this.content.readUInt32LE(256 + vectorIndex);
    const endPointer = this.content.readUInt32LE(256 + vectorIndex + 4);
    if (!startPointer || !endPointer || endPointer <= startPointer) return '';
    const count = Math.floor((endPointer - startPointer) / indexSize);
    let left = 0;
    let right = count - 1;
    let dataLength = 0;
    let dataPointer = 0;
    while (left <= right) {
      const middle = (left + right) >> 1;
      const pointer = startPointer + middle * indexSize;
      const startComparison = compareIndex(bytes, this.content, pointer, this.ipVersion);
      if (startComparison < 0) {
        right = middle - 1;
      } else {
        const endComparison = compareIndex(bytes, this.content, pointer + bytes.length, this.ipVersion);
        if (endComparison > 0) {
          left = middle + 1;
        } else {
          dataLength = this.content.readUInt16LE(pointer + bytes.length * 2);
          dataPointer = this.content.readUInt32LE(pointer + bytes.length * 2 + 2);
          break;
        }
      }
    }
    if (!dataLength || dataPointer + dataLength > this.content.length) return '';
    return this.content.subarray(dataPointer, dataPointer + dataLength).toString('utf8');
  }
}

function cleanRegionField(value: string | undefined): string {
  const text = String(value ?? '').trim();
  if (!text || text === '0' || /^reserved$/i.test(text)) return '';
  return text;
}

function parseRegion(region: string, version: 4 | 6): Omit<IpGeoResult, 'ip' | 'family' | 'scope' | 'lat' | 'lon' | 'source' | 'degraded'> | null {
  const parts = region.split('|').map((part) => part.trim());
  if (parts.length < 4) return null;
  const country = cleanRegionField(parts[0]);
  if (!country) return null;
  const province = cleanRegionField(parts[1]);
  const city = cleanRegionField(parts[2]);
  const isp = cleanRegionField(parts[3]);
  const countryCode = cleanRegionField(parts[4]);
  return {
    country,
    countryName: country,
    ...(province ? { province } : {}),
    ...(city ? { city } : {}),
    ...(isp ? { isp } : {}),
    ...(countryCode ? { countryCode } : {}),
  };
}

function choosePreferred(files: Array<{ name: string; header: XdbHeader }>): Map<4 | 6, string> {
  const preferred = new Map<4 | 6, string>();
  const priority = (name: string): number => {
    const lower = name.toLowerCase();
    if (lower === 'ip2region_v4.xdb' || lower === 'ip2region_v6.xdb') return 0;
    if (lower === 'ip2region.xdb') return 1;
    return 2;
  };
  const sorted = [...files].sort((a, b) => priority(a.name) - priority(b.name));
  for (const file of sorted) {
    if (!preferred.has(file.header.ipVersion)) preferred.set(file.header.ipVersion, file.name);
  }
  return preferred;
}

async function loadIpdb(): Promise<LoadedIpdb> {
  const dir = ipdbDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const settings = readSettings();
  const names = fs.readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.xdb')).sort();
  const candidates: Array<{ name: string; file: string; header: XdbHeader; bytes: number }> = [];
  const statuses: IpdbFileStatus[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const { header, bytes } = readXdbHeaderFile(file);
      candidates.push({ name, file, header, bytes });
      statuses.push({
        name,
        path: file,
        ipVersion: header.ipVersion,
        structureVersion: header.version,
        createdAt: header.createdAt ? new Date(header.createdAt * 1000).toISOString() : null,
        bytes,
        sha256: null,
        loaded: false,
        error: '',
      });
    } catch (error) {
      const stat = fs.statSync(file);
      statuses.push({
        name,
        path: file,
        ipVersion: null,
        structureVersion: null,
        createdAt: null,
        bytes: stat.size,
        sha256: null,
        loaded: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const preferred = choosePreferred(candidates);
  const searchers = new Map<4 | 6, XdbSearcher>();
  for (const status of statuses) {
    if (!status.ipVersion) continue;
    const chosenName = preferred.get(status.ipVersion);
    if (status.name !== chosenName) {
      status.error = `同版本存在多个 xdb，已优先加载 ${chosenName ?? '其他文件'}`;
      continue;
    }
    const candidate = candidates.find((item) => item.name === status.name);
    if (!candidate) continue;
    try {
      const searcher = XdbSearcher.load(candidate.file);
      searchers.set(status.ipVersion, searcher);
      status.loaded = true;
      status.sha256 = crypto.createHash('sha256').update(fs.readFileSync(candidate.file)).digest('hex');
    } catch (error) {
      status.error = error instanceof Error ? error.message : String(error);
    }
  }
  return { searchers, files: statuses, loadedAt: new Date().toISOString() };
}

export async function refreshIpdb(force = false): Promise<LoadedIpdb> {
  if (cache && !force) return cache;
  if (refreshPromise) return refreshPromise;
  refreshPromise = loadIpdb().then((loaded) => {
    cache = loaded;
    return loaded;
  }).finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

export async function getIpdbStatus(): Promise<IpdbStatus> {
  const loaded = await refreshIpdb();
  const settings = readSettings();
  const mode: IpdbMode = loaded.searchers.size ? 'ip2region' : 'country-fallback';
  return {
    dir: ipdbDir(),
    mode,
    degraded: loaded.searchers.size === 0,
    checkedAt: loaded.loadedAt,
    files: loaded.files,
    settings,
  };
}

export async function initIpdb(): Promise<void> {
  try {
    await refreshIpdb(true);
  } catch (error) {
    console.error(`[fnbox] ip2region 初始化降级：${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function lookupIpGeo(ip: string): Promise<IpGeoResult> {
  const family: 'ipv4' | 'ipv6' = net.isIPv6(ip) ? 'ipv6' : 'ipv4';
  const base: IpGeoResult = {
    ip,
    family,
    scope: 'unknown',
    country: '未知',
    countryName: '未知',
    lat: null,
    lon: null,
    source: 'unknown',
    degraded: true,
  };
  if (net.isIP(ip) === 0) return { ...base, scope: 'unknown' };
  if (isPrivateOrLoopback(ip)) {
    return {
      ...base,
      family: net.isIPv6(ip) ? 'ipv6' : 'ipv4',
      scope: ip === '127.0.0.1' || ip === '::1' ? 'loopback' : 'lan',
      country: '内网',
      countryName: '内网/本机',
      source: 'local',
      degraded: false,
    };
  }
  const loaded = await refreshIpdb();
  const searcher = loaded.searchers.get(family === 'ipv4' ? 4 : 6);
  if (searcher) {
    try {
      const region = searcher.search(ip);
      const parsed = region ? parseRegion(region, family === 'ipv4' ? 4 : 6) : null;
      if (parsed) {
        return {
          ...base,
          scope: 'public',
          ...parsed,
          source: family === 'ipv4' ? 'ip2region-v4' : 'ip2region-v6',
          degraded: false,
        };
      }
    } catch {
      // 查询异常时继续走现有国家级离线库降级。
    }
  }
  const fallback = await lookupGeoIp(ip);
  if (fallback) {
    return {
      ...base,
      scope: 'public',
      country: fallback.country,
      countryName: fallback.countryName,
      ...(fallback.region ? { province: fallback.region } : {}),
      lat: fallback.lat,
      lon: fallback.lon,
      source: 'offline-geoip-country',
      degraded: true,
    };
  }
  return base;
}

export async function importIpdbFile(buffer: Buffer, expectedVersion?: 4 | 6): Promise<IpdbStatus> {
  if (buffer.length < 256) throw new AppError('FNBOX_BAD_REQUEST', 'xdb 文件过小', '选择有效的 ip2region xdb 文件');
  let header: XdbHeader;
  try {
    header = parseXdbHeader(buffer);
  } catch (error) {
    throw new AppError('FNBOX_BAD_REQUEST', 'xdb 校验失败', error instanceof Error ? error.message : '文件头或索引结构无效');
  }
  if (expectedVersion && header.ipVersion !== expectedVersion) {
    throw new AppError('FNBOX_BAD_REQUEST', 'xdb IP 版本不匹配', `期望 IPv${expectedVersion}，实际 IPv${header.ipVersion}`);
  }
  // 先在内存中完成搜索器构造，避免替换后才发现文件不可用。
  new XdbSearcher(header.ipVersion, buffer, header);
  const dir = ipdbDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const targetName = header.ipVersion === 4 ? 'ip2region_v4.xdb' : 'ip2region_v6.xdb';
  const target = path.join(dir, targetName);
  const tmp = path.join(dir, `import-${process.pid}-${crypto.randomBytes(4).toString('hex')}.xdb`);
  try {
    fs.writeFileSync(tmp, buffer, { mode: 0o600 });
    fs.renameSync(tmp, target);
    fs.chmodSync(target, 0o600);
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* 已 rename 或未生成 */ }
  }
  await refreshIpdb(true);
  return getIpdbStatus();
}

export async function updateIpdbFromSettings(version?: 4 | 6): Promise<Array<{ version: 4 | 6; bytes: number; sha256: string; status: IpdbStatus }>> {
  const settings = readSettings();
  const tasks: Array<{ version: 4 | 6; url: string; expectedSha256: string }> = [];
  if ((!version || version === 4) && settings.v4Url) tasks.push({ version: 4, url: settings.v4Url, expectedSha256: settings.v4Sha256 });
  if ((!version || version === 6) && settings.v6Url) tasks.push({ version: 6, url: settings.v6Url, expectedSha256: settings.v6Sha256 });
  if (!tasks.length) throw new AppError('FNBOX_BAD_REQUEST', '尚未配置下载地址', '先在离线库管理中填写 URL 与 SHA256');
  const results: Array<{ version: 4 | 6; bytes: number; sha256: string; status: IpdbStatus }> = [];
  for (const task of tasks) {
    await assertSafeHttpUrl(task.url, false);
    const response = await safeHttpRequest(task.url, { method: 'GET', timeoutMs: 30_000, maxRedirects: 3 });
    if (response.status < 200 || response.status >= 300) throw new AppError('FNBOX_CAPABILITY', `下载失败：HTTP ${response.status}`, task.url);
    if (response.body.length < 256 || response.body.length > 128 * 1024 * 1024) throw new AppError('FNBOX_BAD_REQUEST', 'xdb 体积异常', '检查下载地址与文件完整性');
    const sha256 = crypto.createHash('sha256').update(response.body).digest('hex');
    if (task.expectedSha256 && sha256 !== task.expectedSha256) {
      throw new AppError('FNBOX_BAD_REQUEST', 'SHA256 校验失败，旧库已保留', `期望 ${task.expectedSha256}，实际 ${sha256}`);
    }
    const status = await importIpdbFile(response.body, task.version);
    results.push({ version: task.version, bytes: response.body.length, sha256, status });
  }
  return results;
}
