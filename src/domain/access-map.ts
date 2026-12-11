import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { getFnosFlowAudit, getFnosIpBlockerSnapshot, type FnosIpBlockerSnapshot } from './fnos-firewall.js';
import { isPrivateOrLoopback } from './geoip.js';
import { lookupIpGeo, getIpdbStatus } from '../core/ip2region.js';
import { parseAccessLogLine, parseAccessLogText } from './access-log-parser.js';
import { execOnPrivilegedSshHost } from './ssh-exec.js';

const execFileAsync = promisify(execFile);

export interface AccessPort {
  port?: number;
  protocol: string;
  localPort?: number | undefined;
  remotePort?: number | undefined;
  state?: string | undefined;
  direction?: 'inbound' | 'outbound' | 'unknown' | undefined;
}

export interface AccessEvent {
  at: string;
  source: string;
  action: string;
  port?: number | undefined;
  protocol?: string | undefined;
  detail?: string | undefined;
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
  country?: string | undefined;
  countryName?: string | undefined;
  region?: string | undefined;
  province?: string | undefined;
  city?: string | undefined;
  isp?: string | undefined;
  countryCode?: string | undefined;
  degraded?: boolean | undefined;
  lat?: number | null | undefined;
  lon?: number | null | undefined;
  geoSource?: string | undefined;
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
    ipdb?: {
      mode: string;
      degraded: boolean;
      checkedAt: string;
      files: Array<{ name: string; ipVersion: number | null; loaded: boolean; error: string }>;
    };
    home: { lat: number; lon: number; label: string };
  };
}

interface ProcRow {
  localIp: string;
  localPort: number;
  remoteIp: string;
  remotePort: number;
  state: string;
  protocol: 'tcp' | 'udp';
}

interface AppRequestRecord {
  at: string;
  ip: string;
  method: string;
  path: string;
  status: number;
  user: string;
  ua: string;
}

const appRequests: AppRequestRecord[] = [];
const MAX_APP_REQUESTS = 1000;
const SERVICE_PORTS = new Set([22, 53, 80, 111, 123, 137, 138, 139, 443, 445, 2049, 3702, 4443, 5000, 5001, 5353, 5666, 8000, 8001, 9024]);
const TCP_STATES: Record<string, string> = {
  '01': 'ESTABLISHED', '02': 'SYN_SENT', '03': 'SYN_RECV', '04': 'FIN_WAIT1', '05': 'FIN_WAIT2',
  '06': 'TIME_WAIT', '07': 'CLOSE', '08': 'CLOSE_WAIT', '09': 'LAST_ACK', '0A': 'LISTEN', '0B': 'CLOSING'
};

function clientIp(req: IncomingMessage): string {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
  const real = String(req.headers['x-real-ip'] ?? '').trim();
  const socket = req.socket.remoteAddress ?? '';
  const ip = forwarded || real || socket;
  return ip.replace(/^::ffff:/, '');
}

export function trackAppRequest(req: IncomingMessage, res: ServerResponse, user: string): void {
  const ip = clientIp(req);
  if (!ip || net.isIP(ip) === 0) return;
  res.once('finish', () => {
    appRequests.push({
      at: new Date().toISOString(),
      ip,
      method: req.method ?? 'GET',
      path: (req.url ?? '/').split('?')[0]?.slice(0, 200) ?? '/',
      status: res.statusCode,
      user,
      ua: String(req.headers['user-agent'] ?? '').slice(0, 160)
    });
    if (appRequests.length > MAX_APP_REQUESTS) appRequests.splice(0, appRequests.length - MAX_APP_REQUESTS);
  });
}

function parseHexIpv4(hex: string): string {
  const value = Number.parseInt(hex, 16);
  return [(value & 255), ((value >> 8) & 255), ((value >> 16) & 255), ((value >> 24) & 255)].join('.');
}

function parseHexIpv6(hex: string): string {
  if (hex.length !== 32) return '';
  const words: string[] = [];
  for (let i = 0; i < 32; i += 8) {
    const word = hex.slice(i, i + 8);
    words.push(Buffer.from(word, 'hex').reverse().toString('hex'));
  }
  const ip = words.join(':');
  return net.isIPv6(ip) ? ip : '';
}

function parseAddress(value: string, family: 4 | 6): { ip: string; port: number } | null {
  const [hex, portHex] = value.split(':');
  if (!hex || !portHex) return null;
  const port = Number.parseInt(portHex, 16);
  const ip = family === 4 ? parseHexIpv4(hex) : parseHexIpv6(hex);
  return ip && Number.isInteger(port) ? { ip, port } : null;
}

function parseProcTable(file: string, protocol: 'tcp' | 'udp', family: 4 | 6): ProcRow[] {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const rows: ProcRow[] = [];
  for (const line of text.split('\n').slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const local = parseAddress(cols[1]!, family);
    const remote = parseAddress(cols[2]!, family);
    if (!local || !remote) continue;
    if (remote.ip === '0.0.0.0' || remote.ip === '::' || remote.port === 0) continue;
    const stateCode = cols[3]?.toUpperCase() ?? '';
    rows.push({
      localIp: local.ip,
      localPort: local.port,
      remoteIp: remote.ip,
      remotePort: remote.port,
      state: protocol === 'tcp' ? TCP_STATES[stateCode] ?? stateCode : 'UDP',
      protocol
    });
  }
  return rows;
}

function classifyScope(ip: string): AccessIpRecord['scope'] {
  if (ip === '127.0.0.1' || ip === '::1') return 'loopback';
  if (isPrivateOrLoopback(ip)) return 'lan';
  return net.isIP(ip) ? 'public' : 'unknown';
}

function directionOf(row: ProcRow): 'inbound' | 'outbound' | 'unknown' {
  if (SERVICE_PORTS.has(row.localPort)) return 'inbound';
  if (SERVICE_PORTS.has(row.remotePort)) return 'outbound';
  return 'unknown';
}

function ensureRecord(map: Map<string, AccessIpRecord>, ip: string, now: string): AccessIpRecord {
  const existing = map.get(ip);
  if (existing) return existing;
  const record: AccessIpRecord = {
    ip,
    family: net.isIPv6(ip) ? 'ipv6' : 'ipv4',
    scope: classifyScope(ip),
    firstSeen: now,
    lastSeen: now,
    eventCount: 0,
    activeConnections: 0,
    states: [],
    directions: [],
    ports: [],
    sources: [],
    blocked: false,
    allowed: false,
    events: [],
    sourceCoverage: []
  };
  map.set(ip, record);
  return record;
}

function addEvent(record: AccessIpRecord, event: AccessEvent): void {
  record.events.unshift(event);
  if (record.events.length > 30) record.events.length = 30;
}

function addPort(record: AccessIpRecord, port: AccessPort): void {
  const key = `${port.protocol}:${port.localPort ?? ''}:${port.remotePort ?? ''}:${port.state ?? ''}`;
  if (!record.ports.some((p) => `${p.protocol}:${p.localPort ?? ''}:${p.remotePort ?? ''}:${p.state ?? ''}` === key)) {
    record.ports.unshift(port);
    if (record.ports.length > 20) record.ports.length = 20;
  }
}

async function collectProcConnections(map: Map<string, AccessIpRecord>, now: string): Promise<number> {
  const files: Array<[string, 'tcp' | 'udp', 4 | 6]> = [
    ['/proc/net/tcp', 'tcp', 4],
    ['/proc/net/tcp6', 'tcp', 6],
    ['/proc/net/udp', 'udp', 4],
    ['/proc/net/udp6', 'udp', 6]
  ];
  let count = 0;
  for (const [file, protocol, family] of files) {
    const rows = parseProcTable(file, protocol, family);
    count += rows.length;
    for (const row of rows) {
      const record = ensureRecord(map, row.remoteIp, now);
      const direction = directionOf(row);
      record.eventCount += 1;
      record.lastSeen = now;
      if (!record.states.includes(row.state)) record.states.push(row.state);
      if (!record.directions.includes(direction)) record.directions.push(direction);
      if (row.state === 'ESTABLISHED' || protocol === 'udp') record.activeConnections += 1;
      if (!record.sources.includes('proc-net')) record.sources.push('proc-net');
      addPort(record, { protocol, localPort: row.localPort, remotePort: row.remotePort, state: row.state, direction });
      addEvent(record, { at: now, source: 'proc-net', action: 'connection', port: row.localPort, protocol, detail: `${row.state} → ${row.remoteIp}:${row.remotePort}` });
    }
  }
  return count;
}

function mergeAppRequests(map: Map<string, AccessIpRecord>, now: string): number {
  for (const req of appRequests) {
    const record = ensureRecord(map, req.ip, now);
    record.eventCount += 1;
    record.lastSeen = req.at;
    if (!record.sources.includes('fnbox-request')) record.sources.push('fnbox-request');
    addEvent(record, { at: req.at, source: 'fnbox-request', action: req.method.toLowerCase(), protocol: 'http', detail: `${req.status} ${req.path} · ${req.user}` });
  }
  return appRequests.length;
}

async function enrichBlocker(map: Map<string, AccessIpRecord>, uid: string, now: string): Promise<{ snapshot: FnosIpBlockerSnapshot | null; error: string }> {
  try {
    const snapshot = await getFnosIpBlockerSnapshot(uid);
    for (const entry of snapshot.deny) {
      const record = ensureRecord(map, entry.ip, now);
      record.blocked = true;
      if (!record.sources.includes('fnos-ipblocker')) record.sources.push('fnos-ipblocker');
      addEvent(record, { at: entry.banBegin ? new Date(Number(entry.banBegin) * (Number(entry.banBegin) > 1e12 ? 1 : 1000)).toISOString() : now, source: 'fnos-ipblocker', action: 'deny', detail: `黑名单到期：${entry.banEnd ?? '永久'}` });
    }
    for (const entry of snapshot.allow) {
      const record = ensureRecord(map, entry.ip, now);
      record.allowed = true;
      if (!record.sources.includes('fnos-ipblocker')) record.sources.push('fnos-ipblocker');
      addEvent(record, { at: now, source: 'fnos-ipblocker', action: 'allow', detail: '飞牛白名单' });
    }
    return { snapshot, error: '' };
  } catch (error) {
    return { snapshot: null, error: error instanceof Error ? error.message : String(error) };
  }
}

async function enrichGeo(map: Map<string, AccessIpRecord>): Promise<void> {
  const publicRecords = [...map.values()].filter((r) => r.scope === 'public' && !r.country).slice(0, 500);
  await Promise.all(publicRecords.map(async (record) => {
    const geo = await lookupIpGeo(record.ip);
    if (geo) {
      record.country = geo.country;
      record.countryName = geo.countryName;
      record.region = geo.province ?? geo.countryName;
      record.province = geo.province;
      record.city = geo.city;
      record.isp = geo.isp;
      record.countryCode = geo.countryCode;
      record.degraded = geo.degraded;
      record.lat = geo.lat;
      record.lon = geo.lon;
      record.geoSource = geo.source;
    }
  }));
}

export function extractIps(text: string, limit = 300): string[] {
  const found = new Set<string>();
  const pattern = /\b(?:\d{1,3}\.){3}\d{1,3}\b|[0-9a-fA-F:]{2,45}/g;
  for (const candidate of text.match(pattern) ?? []) {
    if (net.isIP(candidate)) found.add(candidate);
    if (found.size >= limit) break;
  }
  return [...found];
}

async function collectLoginSources(map: Map<string, AccessIpRecord>, now: string): Promise<AccessSourceCoverage> {
  try {
    let stdout = '';
    try {
      ({ stdout } = await execFileAsync('last', ['-i', '-n', '200'], { timeout: 8_000, maxBuffer: 1_000_000 }));
    } catch {
      ({ stdout } = await execFileAsync('last', ['-n', '200'], { timeout: 8_000, maxBuffer: 1_000_000 }));
    }
    let count = 0;
    for (const line of stdout.split('\n')) {
      if (!line.trim() || /^(reboot|wtmp|runlevel)/.test(line.trim())) continue;
      const ip = extractIps(line, 1)[0];
      if (!ip) continue;
      const cols = line.trim().split(/\s+/);
      const record = ensureRecord(map, ip, now);
      if (!record.sources.includes('ssh-host')) record.sources.push('ssh-host');
      record.eventCount += 1;
      record.lastSeen = now;
      addEvent(record, { at: now, source: 'ssh-host', action: 'login-session', detail: `${cols[0] ?? 'user'} · ${cols[1] ?? 'tty'} · ${cols[2] ?? ''}`.trim() });
      count += 1;
    }
    return { source: 'ssh-host', label: 'SSH 主机来源', ok: true, detail: `last 最近 ${count} 条登录会话`, lastAt: now };
  } catch (error) {
    return { source: 'ssh-host', label: 'SSH 主机来源', ok: false, detail: `无法读取 last：${error instanceof Error ? error.message : String(error)}` };
  }
}

const HOST_LOG_FILES = [
  { label: '系统登录', path: '/var/log/auth.log' },
  { label: '系统安全', path: '/var/log/secure' },
  { label: 'Nginx 访问', path: '/var/log/nginx/access.log' },
  { label: '飞牛网关', path: '/var/log/trim_open_gateway/info.log' },
  { label: '飞牛连接', path: '/var/log/trim-connect/info.log' },
  { label: '飞牛二次验证', path: '/var/log/trim_tfa/info.log' }
];

function readTail(file: string, maxBytes = 262_144): string {
  const stat = fs.statSync(file);
  const length = Math.min(stat.size, maxBytes);
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, Math.max(0, stat.size - length));
    return buffer.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

async function collectHostLogSources(map: Map<string, AccessIpRecord>, now: string): Promise<AccessSourceCoverage> {
  const readable: string[] = [];
  const unavailable: string[] = [];
  for (const item of HOST_LOG_FILES) {
    try {
      const text = readTail(item.path);
      const entries = parseAccessLogText(text, item.label, 500);
      if (entries.length) {
        for (const entry of entries) {
          const record = ensureRecord(map, entry.ip, now);
          if (!record.sources.includes('host-log')) record.sources.push('host-log');
          record.eventCount += 1;
          const eventAt = entry.ts ?? now;
          record.lastSeen = eventAt > record.lastSeen ? eventAt : record.lastSeen;
          addEvent(record, {
            at: eventAt,
            source: 'host-log',
            action: entry.decision === 'unknown' ? 'access-log' : entry.decision,
            detail: `${item.label}${entry.decision === 'unknown' ? '' : ` · ${entry.decision}`}`,
          });
        }
        readable.push(`${item.label} ${entries.length}`);
      } else {
        const ips = extractIps(text, 500);
        for (const ip of ips) {
          const record = ensureRecord(map, ip, now);
          if (!record.sources.includes('host-log')) record.sources.push('host-log');
          record.eventCount += 1;
          record.lastSeen = now;
          addEvent(record, { at: now, source: 'host-log', action: 'access-log', detail: item.label });
        }
        readable.push(`${item.label} ${ips.length}`);
      }
    } catch (error) {
      unavailable.push(`${item.label}(${error instanceof Error && 'code' in error ? String((error as NodeJS.ErrnoException).code) : '不可读'})`);
    }
  }
  return {
    source: 'host-log',
    label: '宿主访问日志',
    ok: readable.length > 0,
    detail: readable.length ? `最近日志提取：${readable.join('；')}` : `当前进程暂无权限读取：${unavailable.slice(0, 3).join('；')}`,
    lastAt: now
  };
}

interface PrivilegedHostLogFile {
  path: string;
  label: string;
  ips: string[];
}

interface PrivilegedHostLogCache {
  expiresAt: number;
  coverage: AccessSourceCoverage;
  files: PrivilegedHostLogFile[];
}

let privilegedHostLogCache: PrivilegedHostLogCache | null = null;
const PRIVILEGED_HOST_LOG_TTL_MS = 60_000;
const PRIVILEGED_HOST_LOG_FAILURE_TTL_MS = 30_000;

export function selectHostLogCoverage(local: AccessSourceCoverage, privileged: AccessSourceCoverage): AccessSourceCoverage {
  return privileged.ok ? privileged : local;
}

export function parsePrivilegedHostLogOutput(stdout: string): PrivilegedHostLogFile[] {
  const blockPattern = /FNBOXFILEBEGIN\s+(\S+)\n([\s\S]*?)\nFNBOXFILEEND/g;
  const files: PrivilegedHostLogFile[] = [];
  for (const match of stdout.matchAll(blockPattern)) {
    const path = match[1]?.trim() ?? '';
    const encoded = (match[2] ?? '').replace(/\s+/g, '');
    if (!path || encoded.length < 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) continue;
    let text = '';
    try {
      text = Buffer.from(encoded, 'base64').toString('utf8');
    } catch {
      continue;
    }
    if (!text) continue;
    const label = HOST_LOG_FILES.find((item) => item.path === path)?.label ?? path;
    files.push({ path, label, ips: extractIps(text, 500) });
  }
  return files;
}

function buildPrivilegedHostLogCommand(): string {
  const paths = HOST_LOG_FILES.map((item) => item.path).join(' ');
  return `for f in ${paths}; do if [ -r "$f" ]; then printf 'FNBOXFILEBEGIN %s\\n' "$f"; tail -c 262144 "$f" 2>/dev/null | base64 -w0; printf '\\nFNBOXFILEEND\\n'; fi; done`;
}

async function collectPrivilegedHostLogs(map: Map<string, AccessIpRecord>, now: string): Promise<AccessSourceCoverage> {
  const cached = privilegedHostLogCache;
  if (cached && cached.expiresAt > Date.now()) {
    for (const file of cached.files) {
      for (const ip of file.ips) {
        const record = ensureRecord(map, ip, now);
        if (!record.sources.includes('host-log-priv')) record.sources.push('host-log-priv');
        record.eventCount += 1;
        record.lastSeen = now;
        addEvent(record, { at: now, source: 'host-log-priv', action: 'privileged-log', detail: file.label });
      }
    }
    return { ...cached.coverage, lastAt: now };
  }

  let files: PrivilegedHostLogFile[] = [];
  let coverage: AccessSourceCoverage;
  try {
    const result = await execOnPrivilegedSshHost(buildPrivilegedHostLogCommand(), 20_000);
    if (!result) {
      coverage = { source: 'host-log-priv', label: '宿主访问日志（特权 SSH）', ok: false, detail: '未配置 sudo/root SSH 主机，无法读取受限宿主日志' };
    } else if (result.code !== 0) {
      coverage = { source: 'host-log-priv', label: '宿主访问日志（特权 SSH）', ok: false, detail: `特权 SSH 读取失败：${result.stderr.slice(0, 180) || `exit ${result.code}`}` };
    } else {
      files = parsePrivilegedHostLogOutput(result.stdout);
      const summary = files.map((file) => `${file.label} ${file.ips.length}`);
      coverage = {
        source: 'host-log-priv',
        label: '宿主访问日志（特权 SSH）',
        ok: files.length > 0,
        detail: files.length ? `sudo SSH 最近日志提取：${summary.join('；')}` : 'sudo SSH 未发现可读的宿主访问日志',
        lastAt: now
      };
    }
  } catch (error) {
    coverage = { source: 'host-log-priv', label: '宿主访问日志（特权 SSH）', ok: false, detail: `特权 SSH 不可用：${error instanceof Error ? error.message : String(error)}` };
  }

  privilegedHostLogCache = {
    expiresAt: Date.now() + (coverage.ok ? PRIVILEGED_HOST_LOG_TTL_MS : PRIVILEGED_HOST_LOG_FAILURE_TTL_MS),
    coverage,
    files
  };
  for (const file of files) {
    for (const ip of file.ips) {
      const record = ensureRecord(map, ip, now);
      if (!record.sources.includes('host-log-priv')) record.sources.push('host-log-priv');
      record.eventCount += 1;
      record.lastSeen = now;
      addEvent(record, { at: now, source: 'host-log-priv', action: 'privileged-log', detail: file.label });
    }
  }
  return coverage;
}

function dockerJson(pathname: string): Promise<unknown> {
  const socket = process.env.FNBOX_DOCKER_SOCKET || '/var/run/docker.sock';
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: socket, path: pathname, method: 'GET', timeout: 8_000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`Docker HTTP ${res.statusCode}`));
          return;
        }
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Docker socket 超时')); });
    req.end();
  });
}

async function collectDockerPortOwners(map: Map<string, AccessIpRecord>, now: string): Promise<AccessSourceCoverage> {
  try {
    const containers = await dockerJson('/containers/json?all=1') as Array<{ Names?: string[]; Id?: string; Ports?: Array<{ PublicPort?: number; PrivatePort?: number; Type?: string }> }>;
    const owners = new Map<number, string[]>();
    let published = 0;
    for (const container of containers) {
      const name = String(container.Names?.[0] ?? container.Id?.slice(0, 12) ?? 'container').replace(/^\//, '');
      for (const port of container.Ports ?? []) {
        if (!port.PublicPort || !port.PrivatePort) continue;
        const list = owners.get(port.PublicPort) ?? [];
        if (!list.includes(name)) list.push(name);
        owners.set(port.PublicPort, list);
        published += 1;
      }
    }
    for (const record of map.values()) {
      for (const port of record.ports) {
        if (!port.localPort) continue;
        const names = owners.get(port.localPort);
        if (!names?.length) continue;
        if (!record.sources.includes('docker')) record.sources.push('docker');
        addEvent(record, { at: now, source: 'docker', action: 'port-owner', port: port.localPort, protocol: port.protocol, detail: names.join(', ') });
      }
    }
    return { source: 'docker', label: 'Docker 端口归属', ok: true, detail: `${containers.length} 个容器 · ${published} 个发布端口`, lastAt: now };
  } catch (error) {
    return { source: 'docker', label: 'Docker 端口归属', ok: false, detail: `Docker socket 不可用：${error instanceof Error ? error.message : String(error)}` };
  }
}

async function enrichFnosFlow(map: Map<string, AccessIpRecord>, uid: string, now: string): Promise<AccessSourceCoverage> {
  try {
    const data = await getFnosFlowAudit(uid);
    const ips = extractIps(JSON.stringify(data ?? {}), 300);
    for (const ip of ips) {
      const record = ensureRecord(map, ip, now);
      if (!record.sources.includes('fnos-log')) record.sources.push('fnos-log');
      record.eventCount += 1;
      addEvent(record, { at: now, source: 'fnos-log', action: 'flowaudit', detail: '飞牛流量审计返回的来源 IP' });
    }
    return { source: 'fnos-log', label: '飞牛日志/流量审计', ok: true, detail: `流量审计返回 ${ips.length} 个 IP 字段`, lastAt: now };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const detail = /403|Forbidden|Not Found|flowaudit/i.test(message)
      ? '官方流量审计接口未授权（安全 scope 403/Not Found）；实时连接、登录会话与特权 SSH 日志已补充来源'
      : message;
    return { source: 'fnos-log', label: '飞牛日志/流量审计', ok: false, detail };
  }
}

export async function collectAccessMapRecords(uid: string): Promise<{ records: AccessIpRecord[]; sourceCoverage: AccessSourceCoverage[]; now: string }> {
  const now = new Date().toISOString();
  const map = new Map<string, AccessIpRecord>();
  const procCount = await collectProcConnections(map, now);
  const appCount = mergeAppRequests(map, now);
  const blocker = await enrichBlocker(map, uid, now);
  const [flowCoverage, loginCoverage, dockerCoverage, localHostLogCoverage, privilegedHostLogCoverage] = await Promise.all([
    enrichFnosFlow(map, uid, now),
    collectLoginSources(map, now),
    collectDockerPortOwners(map, now),
    collectHostLogSources(map, now),
    collectPrivilegedHostLogs(map, now)
  ]);
  const hostLogCoverage = selectHostLogCoverage(localHostLogCoverage, privilegedHostLogCoverage);
  await enrichGeo(map);

  const sourceCoverage: AccessSourceCoverage[] = [
    { source: 'proc-net', label: '实时连接', ok: true, detail: `读取 /proc/net 共 ${procCount} 条连接`, lastAt: now },
    { source: 'fnos-ipblocker', label: '飞牛 IP 防护', ok: Boolean(blocker.snapshot), detail: blocker.snapshot ? `黑名单 ${blocker.snapshot.deny.length} · 白名单 ${blocker.snapshot.allow.length}` : blocker.error || 'T5 未授权', lastAt: now },
    { source: 'fnbox-request', label: 'fnbox 访问', ok: true, detail: `内存最近 ${appCount} 条 API 请求`, lastAt: now },
    flowCoverage,
    loginCoverage,
    dockerCoverage,
    hostLogCoverage
  ];
  for (const record of map.values()) record.sourceCoverage = sourceCoverage;
  return { records: [...map.values()], sourceCoverage, now };
}

export async function getAccessMap(uid: string, query: URLSearchParams): Promise<AccessMapSnapshot> {
  const { records: allRecords, sourceCoverage, now } = await collectAccessMapRecords(uid);
  const source = query.get('source') ?? '';
  const status = query.get('status') ?? '';
  const q = query.get('q')?.trim().toLowerCase() ?? '';
  const includeOutbound = query.get('includeOutbound') === '1';
  let records = [...allRecords];
  if (!includeOutbound) records = records.filter((r) => !r.directions.length || !r.directions.every((d) => d === 'outbound'));
  if (source) records = records.filter((r) => r.sources.includes(source));
  if (status === 'blocked') records = records.filter((r) => r.blocked);
  if (status === 'allowed') records = records.filter((r) => r.allowed);
  if (status === 'active') records = records.filter((r) => r.activeConnections > 0);
  if (status === 'lan') records = records.filter((r) => r.scope === 'lan' || r.scope === 'loopback');
  if (q) records = records.filter((r) => [r.ip, r.country, r.countryName, r.region, ...r.ports.map((p) => String(p.port))].join(' ').toLowerCase().includes(q));
  records.sort((a, b) => b.activeConnections - a.activeConnections || b.eventCount - a.eventCount || b.lastSeen.localeCompare(a.lastSeen));
  records = records.slice(0, 1000);

  const ipdb = await getIpdbStatus();
  return {
    at: now,
    total: allRecords.length,
    filtered: records.length,
    records,
    sources: sourceCoverage,
    meta: {
      range: query.get('range') ?? 'live',
      history: false,
      geo: ipdb.mode === 'ip2region' ? 'ip2region' : 'offline-geoip-country',
      animation: true,
      ipdb: {
        mode: ipdb.mode,
        degraded: ipdb.degraded,
        checkedAt: ipdb.checkedAt,
        files: ipdb.files.map((file) => ({ name: file.name, ipVersion: file.ipVersion, loaded: file.loaded, error: file.error })),
      },
      home: {
        lat: Number.isFinite(Number(process.env.FNBOX_MAP_HOME_LAT)) ? Number(process.env.FNBOX_MAP_HOME_LAT) : 30.5728,
        lon: Number.isFinite(Number(process.env.FNBOX_MAP_HOME_LON)) ? Number(process.env.FNBOX_MAP_HOME_LON) : 104.0668,
        label: process.env.FNBOX_MAP_HOME_LABEL || '飞牛宿主（默认中心）'
      }
    }
  };
}
