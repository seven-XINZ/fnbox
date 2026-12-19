import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { AppError } from '../core/errors.js';
import { audit, dataPath } from '../core/store.js';
import { run as nativeRun } from '../adapters/native.js';
import { request as t5Request } from '../adapters/t5.js';
import { t1 } from '../adapters/t1.js';
import { execOnPreferredSshHost, execOnPrivilegedSshHost, execSshCommand } from './ssh-exec.js';
import { listSshHosts } from './ssh-hosts.js';

const FIREWALL_ENDPOINTS = new Set([
  'appcgi.security.firewall.getting',
  'appcgi.security.firewall.setting',
  'appcgi.security.firewall.iflist',
  'appcgi.security.firewall.ifstat',
  'appcgi.security.firewall.servlist',
  'appcgi.security.flowaudit.traffic'
]);

const IPBLOCKER_ENDPOINTS = new Set([
  'appcgi.ipblocker.autoBlock',
  'appcgi.ipblocker.autoBlockRule',
  'appcgi.ipblocker.queryAutoBlockRule',
  'appcgi.ipblocker.addAllowList',
  'appcgi.ipblocker.deleteAllowList',
  'appcgi.ipblocker.queryAllowList',
  'appcgi.ipblocker.addDenyList',
  'appcgi.ipblocker.deleteDenyList',
  'appcgi.ipblocker.queryDenyList'
]);

// 飞牛官方 Uo 枚举：0 永久、1 小时、2 天、3 七天、4 三十天。
const FNOS_BAN_PERIODS = new Set([0, 1, 2, 3, 4]);

export interface FnosFirewallRule {
  id: string;
  profile: string;
  direction: 'inbound' | 'outbound' | 'unknown';
  directionRaw: number | string;
  protocol: 'tcp' | 'udp' | 'all' | 'unknown';
  protocolRaw: number | string;
  action: 'allow' | 'deny' | 'unknown';
  enabled: boolean;
  ports: { type: 'list' | 'range' | 'unknown'; text: string; values: number[]; from?: number; to?: number };
  source: { text: string; ip?: string | undefined; cidr?: string | undefined };
  priority: number;
  memo: string;
  raw: Record<string, unknown>;
}

export interface FnosFirewallSnapshot {
  at: string;
  available: boolean;
  source: string;
  profiles: Array<Record<string, unknown>>;
  rules: FnosFirewallRule[];
  interfaces: unknown;
  services: unknown;
  errors: string[];
  readOnly?: boolean;
  writable?: boolean;
  channel?: string;
  hostId?: string;
  writeHostId?: string | undefined;
}

export interface FnosIpBlockerEntry {
  ip: string;
  banBegin?: string | number | undefined;
  banEnd?: string | number | undefined;
  remaining?: string | undefined;
  raw: Record<string, unknown>;
}

export interface FnosIpBlockerSnapshot {
  at: string;
  available: boolean;
  source: string;
  deny: FnosIpBlockerEntry[];
  allow: FnosIpBlockerEntry[];
  autoRule: Record<string, unknown> | null;
  errors: string[];
  readOnly?: boolean;
  writable?: boolean;
  channel?: string;
  hostId?: string;
}

export interface FnosBatchResult {
  endpoint: string;
  requested: number;
  succeeded: number;
  failed: number;
  results: unknown[];
  readbackOk?: boolean;
  readbackError?: string | undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function assertFnosWriteConfirm(confirm: unknown): asserts confirm is 'APPLY' {
  if (confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '飞牛防火墙写操作需要 APPLY 确认', '前端必须要求输入 APPLY，服务端在官方接口或 SSH 写入前校验');
  }
}

function sanitizeFnosError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/(password|token|api[_-]?key|secret)\s*[=:]\s*[^\s&]+/gi, '$1=[redacted]')
    .slice(0, 160);
}

async function readbackIpBlockerWrite(
  uid: string,
  hostId: string | undefined,
  kind: 'deny-add' | 'deny-delete' | 'allow-add' | 'allow-delete' | 'auto-rule',
  ips: string[],
  payload: Record<string, unknown> = {},
): Promise<{ ok: boolean; error?: string }> {
  try {
    const after = await getFnosIpBlockerSnapshot(uid, hostId);
    const deny = new Set(after.deny.map((entry) => entry.ip));
    const allow = new Set(after.allow.map((entry) => entry.ip));
    let ok = true;
    if (kind === 'deny-add') ok = ips.every((ip) => deny.has(ip));
    if (kind === 'deny-delete') ok = ips.every((ip) => !deny.has(ip));
    if (kind === 'allow-add') ok = ips.every((ip) => allow.has(ip));
    if (kind === 'allow-delete') ok = ips.every((ip) => !allow.has(ip));
    if (kind === 'auto-rule') {
      const rule = after.autoRule ?? {};
      if (payload.enable !== undefined && Boolean(rule.enable) !== Boolean(payload.enable)) ok = false;
      if (payload.time !== undefined && Number(rule.time) !== Number(payload.time)) ok = false;
      if (payload.failedCount !== undefined && Number(rule.failedCount) !== Number(payload.failedCount)) ok = false;
      if (payload.banPeriod !== undefined && Number(rule.banPeriod) !== Number(payload.banPeriod)) ok = false;
    }
    return { ok };
  } catch (error) {
    return { ok: false, error: sanitizeFnosError(error) };
  }
}

function unwrapData(value: unknown): unknown {
  const record = asRecord(value);
  if (record && 'data' in record) return record.data;
  return value;
}

function findArray(value: unknown, keys: string[]): unknown[] {
  if (Array.isArray(value)) return value;
  const record = asRecord(value);
  if (!record) return [];
  for (const key of keys) {
    const candidate = record[key];
    if (Array.isArray(candidate)) return candidate;
  }
  for (const key of keys) {
    const nested = asRecord(record[key]);
    if (nested) {
      const found = findArray(nested, keys);
      if (found.length) return found;
    }
  }
  return [];
}

function assertFnosEnvelope(value: unknown, endpoint: string): void {
  const envelope = asRecord(value);
  if (envelope && 'errno' in envelope && Number(envelope.errno) !== 0) {
    throw new AppError('FNBOX_CAPABILITY', `飞牛安全接口返回错误：${endpoint}`, String(envelope.errmsg ?? envelope.errno));
  }
}

async function callRaw(uid: string, endpoint: string, payload: Record<string, unknown> = {}): Promise<unknown> {
  const allowed = FIREWALL_ENDPOINTS.has(endpoint) || IPBLOCKER_ENDPOINTS.has(endpoint);
  if (!allowed) throw new AppError('FNBOX_BAD_REQUEST', '未登记的飞牛安全接口', endpoint);
  try {
    const result = await nativeRun(uid, ['raw', endpoint, '--json', JSON.stringify(payload), '--yes'], { timeoutMs: 25_000 });
    if (!result.ok) throw new Error(result.stderr || `退出码 ${result.code}`);
    assertFnosEnvelope(result.data, endpoint);
    return result.data;
  } catch (nativeError) {
    const attempts: string[] = [`官方 CLI：${nativeError instanceof Error ? nativeError.message : String(nativeError)}`];
    try {
      const data = await t5Request(uid, endpoint, payload, 25_000);
      assertFnosEnvelope(data, endpoint);
      return data;
    } catch (t5Error) {
      attempts.push(`T5 网关：${t5Error instanceof Error ? t5Error.message : String(t5Error)}`);
    }
    if (t1.available()) {
      try {
        const data = await t1.callTrimApp(endpoint, payload, 25_000);
        assertFnosEnvelope(data, endpoint);
        return data;
      } catch (t1Error) {
        attempts.push(`本地开放 API：${t1Error instanceof Error ? t1Error.message : String(t1Error)}`);
      }
    }
    throw new AppError('FNBOX_CAPABILITY', `飞牛安全接口调用失败：${endpoint}`, attempts.join('；'));
  }
}

function normalizePorts(value: unknown): FnosFirewallRule['ports'] {
  const ports = asRecord(value);
  if (!ports) return { type: 'unknown', text: '—', values: [] };
  const ranges = asRecord(ports.ranges);
  const range = asRecord(ranges?.range);
  if (Number(ports.type) === 1 && range) {
    const from = Number(range.from ?? 0);
    const to = Number(range.to ?? 0);
    return { type: 'range', text: `${from}-${to}`, values: [], from, to };
  }
  const list = Array.isArray(ranges?.ports) ? ranges.ports : Array.isArray(ports.ports) ? ports.ports : [];
  const values = list.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0);
  return { type: 'list', text: values.length ? values.join(', ') : '全部端口', values };
}

function normalizeSource(value: unknown): FnosFirewallRule['source'] {
  const ips = asRecord(value);
  if (!ips) return { text: '任意来源' };
  if (Number(ips.type) === 0) return { text: '任意来源', ip: String(ips.ip ?? '') };
  const cidr = asRecord(ips.cidr);
  const text = String(ips.ip ?? cidr?.net ?? '指定来源');
  return { text, ip: String(ips.ip ?? ''), ...(cidr ? { cidr: String(cidr.net ?? '') } : {}) };
}

function normalizeFirewallRule(profile: Record<string, unknown>, rule: unknown, index: number): FnosFirewallRule | null {
  const raw = asRecord(rule);
  if (!raw) return null;
  const directionRaw = raw.flowdir ?? raw.direction ?? '';
  const protocolRaw = raw.pro ?? raw.protocol ?? '';
  const actionRaw = raw.allow ?? raw.action;
  return {
    id: `${String(profile.profile ?? 'default')}-${index}`,
    profile: String(profile.profile ?? 'default'),
    direction: directionRaw === 1 || directionRaw === '1' ? 'inbound' : directionRaw === 0 || directionRaw === '0' ? 'outbound' : 'unknown',
    directionRaw: directionRaw as number | string,
    protocol: protocolRaw === 0 || protocolRaw === '0' ? 'all' : protocolRaw === 1 || protocolRaw === '1' ? 'tcp' : protocolRaw === 2 || protocolRaw === '2' ? 'udp' : 'unknown',
    protocolRaw: protocolRaw as number | string,
    action: actionRaw === true || actionRaw === 1 || actionRaw === '1' || actionRaw === 'allow' ? 'allow'
      : actionRaw === false || actionRaw === 0 || actionRaw === '0' || actionRaw === 'deny' ? 'deny' : 'unknown',
    enabled: raw.enable !== false && raw.enable !== 0 && raw.enabled !== false && raw.enabled !== 0,
    ports: normalizePorts(raw.ports),
    source: normalizeSource(raw.ips),
    priority: Number(raw.priority ?? index),
    memo: String(raw.memo ?? ''),
    raw
  };
}

function privilegedFirewallHostId(hostId?: string): string | undefined {
  const hosts = listSshHosts();
  if (hostId) {
    const explicit = hosts.find((host) => host.id === hostId);
    if (explicit && (explicit.privilegeMode === 'sudo' || explicit.username === 'root')) return explicit.id;
  }
  return hosts.find((host) => host.privilegeMode === 'sudo' || host.username === 'root')?.id;
}

async function readFnosFirewallViaSsh(officialError: unknown, hostId?: string): Promise<FnosFirewallSnapshot | null> {
  try {
    const result = hostId
      ? await execSshCommand(hostId, 'cat /usr/trim/etc/fw.conf', { timeoutMs: 12_000 })
      : await execOnPreferredSshHost('cat /usr/trim/etc/fw.conf', 12_000);
    if (!result || result.code !== 0 || !result.stdout.trim()) return null;
    const parsed: unknown = JSON.parse(result.stdout);
    const profiles = Array.isArray(parsed)
      ? parsed.map((x) => asRecord(x)).filter((x): x is Record<string, unknown> => Boolean(x))
      : [];
    if (!profiles.length) return null;
    const rules: FnosFirewallRule[] = [];
    for (const profile of profiles) {
      const profileRules = findArray(profile.rules, ['rules', 'list']);
      profileRules.forEach((rule, index) => {
        const normalized = normalizeFirewallRule(profile, rule, index);
        if (normalized) rules.push(normalized);
      });
    }
    const writeHostId = privilegedFirewallHostId(hostId);
    const officialMessage = officialError instanceof Error ? officialError.message : String(officialError);
    return {
      at: new Date().toISOString(),
      available: true,
      source: writeHostId ? 'SSH 特权文件 /usr/trim/etc/fw.conf（sudo）' : 'SSH 只读 /usr/trim/etc/fw.conf',
      profiles,
      rules,
      interfaces: null,
      services: null,
      errors: [
        `官方安全接口不可用：${officialMessage}`,
        writeHostId
          ? '当前通过特权 SSH 受控写入 fw.conf：写前备份、原子替换、重启 security_service 并回读校验。'
          : '当前为 SSH 只读快照：可展示飞牛原生 Profile 与规则；配置写入需要 sudo/root 特权 SSH 主机。',
      ],
      readOnly: !writeHostId,
      writable: Boolean(writeHostId),
      channel: 'ssh-file',
      hostId: result.hostId,
      writeHostId,
    };
  } catch {
    return null;
  }
}

export interface FnosSshProbeResult {
  hostId: string;
  host: string;
  username: string;
  privilegeMode: 'direct' | 'sudo';
  code: number;
  ok: boolean;
  stdout: string;
  stderr: string;
  sections: Record<string, string>;
}

export function buildFnosSshProbeScript(): string {
  return `set +e
probe_tmp=/tmp/fnbox-security-probe-$$
printf '@@META@@\\n'
printf 'uid=%s\\n' "$(id -u)"
printf 'user=%s\\n' "$(id -un)"
printf 'host=%s\\n' "$(hostname)"
printf 'sudo=%s\\n' "$(command -v sudo 2>/dev/null || true)"
printf '@@SOCKETS@@\\n'
for s in /run/trim_app_cgi/security /run/trim_app_cgi/ipblocker /run/trim_ipblocker.sock; do
  if [ -e "$s" ]; then ls -ld "$s"; else printf 'missing %s\\n' "$s"; fi
done
printf '@@FILES@@\\n'
ls -l /usr/trim/etc/fw.conf /var/trim/ipblocker 2>&1
printf '@@CURL_SECURITY@@\\n'
for p in / /appcgi.security.firewall.getting /cgi-bin/appcgi.security.firewall.getting /appcgi/security/firewall/getting; do
  printf -- '--- PATH %s\\n' "$p"
  curl -sS -m 3 --unix-socket /run/trim_app_cgi/security -o "$probe_tmp-sec" -w 'http=%{http_code} size=%{size_download}\\n' "http://localhost$p" 2>&1
  head -c 1200 "$probe_tmp-sec" 2>/dev/null; printf '\\n'
done
printf '@@CURL_IPBLOCKER@@\\n'
for s in /run/trim_app_cgi/ipblocker /run/trim_ipblocker.sock; do
  for p in / /appcgi.ipblocker.queryDenyList /cgi-bin/appcgi.ipblocker.queryDenyList; do
    printf -- '--- SOCKET %s PATH %s\\n' "$s" "$p"
    curl -sS -m 3 --unix-socket "$s" -o "$probe_tmp-ip" -w 'http=%{http_code} size=%{size_download}\\n' "http://localhost$p" 2>&1
    head -c 1200 "$probe_tmp-ip" 2>/dev/null; printf '\\n'
  done
done
printf '@@CLI@@\\n'
cli_path="$(command -v fnos-cli 2>/dev/null || true)"
for candidate in "$cli_path" /vol1/@appcenter/fnbox/server/bin/linux-x64/fnos-cli /usr/trim/bin/fnos-cli; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    printf -- 'CLI=%s\\n' "$candidate"
    "$candidate" --version 2>&1 | head -20
  fi
done
rm -f "$probe_tmp-sec" "$probe_tmp-ip"
printf '@@END@@\\n'`;
}

export function parseFnosSshProbeOutput(output: string): Record<string, string> {
  const markers = ['META', 'SOCKETS', 'FILES', 'CURL_SECURITY', 'CURL_IPBLOCKER', 'CLI', 'END'];
  const sections: Record<string, string> = {};
  for (let i = 0; i < markers.length - 1; i += 1) {
    const marker = markers[i]!;
    const start = output.indexOf(`@@${marker}@@`);
    if (start < 0) continue;
    const contentStart = start + marker.length + 4;
    let end = -1;
    for (let j = i + 1; j < markers.length; j += 1) {
      const candidate = output.indexOf(`@@${markers[j]}@@`, contentStart);
      if (candidate >= 0 && (end < 0 || candidate < end)) end = candidate;
    }
    if (end >= 0) sections[marker.toLowerCase()] = output.slice(contentStart, end).trim();
  }
  return sections;
}

export async function probeFnosSecurityViaSsh(hostId: string, actor: string): Promise<FnosSshProbeResult> {
  const result = await execSshCommand(hostId, buildFnosSshProbeScript(), { timeoutMs: 35_000 });
  audit(actor, 'firewall.fnos.ssh_probe', hostId, { code: result.code, privilegeMode: result.privilegeMode, host: result.host });
  return {
    hostId: result.hostId,
    host: result.host,
    username: result.username,
    privilegeMode: result.privilegeMode,
    code: result.code,
    ok: result.code === 0,
    stdout: result.stdout,
    stderr: result.stderr,
    sections: parseFnosSshProbeOutput(result.stdout),
  };
}

export async function getFnosFirewallSnapshot(uid: string, hostId?: string): Promise<FnosFirewallSnapshot> {
  const errors: string[] = [];
  const [configResult, iflistResult, servlistResult] = await Promise.allSettled([
    callRaw(uid, 'appcgi.security.firewall.getting'),
    callRaw(uid, 'appcgi.security.firewall.iflist'),
    callRaw(uid, 'appcgi.security.firewall.servlist')
  ]);
  if (configResult.status === 'rejected') {
    const sshSnapshot = await readFnosFirewallViaSsh(configResult.reason, hostId);
    if (sshSnapshot) return sshSnapshot;
    throw configResult.reason instanceof AppError ? configResult.reason : new AppError('FNBOX_CAPABILITY', '读取飞牛原生防火墙失败', String(configResult.reason));
  }
  if (iflistResult.status === 'rejected') errors.push(`网卡列表：${iflistResult.reason instanceof Error ? iflistResult.reason.message : String(iflistResult.reason)}`);
  if (servlistResult.status === 'rejected') errors.push(`服务列表：${servlistResult.reason instanceof Error ? servlistResult.reason.message : String(servlistResult.reason)}`);

  const config = unwrapData(configResult.value);
  const profiles = findArray(config, ['config', 'profiles', 'firewalls', 'list']).map((x) => asRecord(x)).filter((x): x is Record<string, unknown> => Boolean(x));
  const rules: FnosFirewallRule[] = [];
  for (const profile of profiles) {
    const profileRules = findArray(profile.rules, ['rules', 'list']);
    profileRules.forEach((rule, index) => {
      const normalized = normalizeFirewallRule(profile, rule, index);
      if (normalized) rules.push(normalized);
    });
  }
  return {
    at: new Date().toISOString(),
    available: true,
    source: 'official fnos-cli / appcgi.security.firewall',
    profiles,
    rules,
    interfaces: unwrapData(iflistResult.status === 'fulfilled' ? iflistResult.value : null),
    services: unwrapData(servlistResult.status === 'fulfilled' ? servlistResult.value : null),
    errors
  };
}

function normalizeBlockerEntry(value: unknown): FnosIpBlockerEntry | null {
  const record = asRecord(value);
  if (!record) {
    const ip = String(value ?? '').trim();
    return ip ? { ip, raw: { ip } } : null;
  }
  const ip = String(record.ip ?? record.addr ?? record.address ?? '').trim();
  if (!ip) return null;
  return {
    ip,
    banBegin: (record.banBegin ?? record.begin ?? record.start ?? record.ban_start) as string | number | undefined,
    banEnd: (record.banEnd ?? record.end ?? record.expire ?? record.ban_end) as string | number | undefined,
    ...(record.remaining ? { remaining: String(record.remaining) } : {}),
    raw: record
  };
}

const FNOS_IPBLOCKER_DIR = '/var/trim/ipblocker';
const FNOS_IPBLOCKER_BACKUP_DIR = '/vol1/@appdata/fnbox/firewall-backups/ipblocker';
const FNOS_BAN_PERIOD_SECONDS: Record<number, number> = { 0: 0, 1: 3600, 2: 86400, 3: 604800, 4: 2592000 };

function parseSshMarkerSection(output: string, marker: string, nextMarkers: string[]): string {
  const start = output.indexOf(`@@${marker}@@`);
  if (start < 0) return '';
  const contentStart = start + marker.length + 4;
  let end = -1;
  for (const next of nextMarkers) {
    const candidate = output.indexOf(`@@${next}@@`, contentStart);
    if (candidate >= 0 && (end < 0 || candidate < end)) end = candidate;
  }
  return (end >= 0 ? output.slice(contentStart, end) : output.slice(contentStart)).trim();
}

function parseJsonSection(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const value = JSON.parse(trimmed);
    return asRecord(value);
  } catch {
    return null;
  }
}

function normalizeSshBanEntry(ip: string, value: unknown): FnosIpBlockerEntry {
  const record = asRecord(value) ?? {};
  return {
    ip,
    banBegin: record.banBegin as string | number | undefined,
    banEnd: record.banEnd as string | number | undefined,
    raw: record,
  };
}

async function readFnosIpBlockerViaSsh(hostId?: string, officialError?: unknown): Promise<FnosIpBlockerSnapshot | null> {
  const command = `printf '@@BAN@@\\n'; cat ${FNOS_IPBLOCKER_DIR}/ban_list.conf 2>/dev/null || true; printf '\\n@@ALLOW@@\\n'; cat ${FNOS_IPBLOCKER_DIR}/allow_list.conf 2>/dev/null || true; printf '\\n@@AUTO@@\\n'; cat ${FNOS_IPBLOCKER_DIR}/auto_ban.conf 2>/dev/null || true; printf '\\n@@END@@\\n'`;
  let result = hostId ? await execSshCommand(hostId, command, { timeoutMs: 18_000 }) : await execOnPrivilegedSshHost(command, 18_000);
  if ((!result || result.code !== 0) && hostId) {
    result = await execOnPrivilegedSshHost(command, 18_000);
  }
  if (!result || result.code !== 0 || !result.stdout.includes('@@BAN@@')) return null;

  const ban = parseJsonSection(parseSshMarkerSection(result.stdout, 'BAN', ['ALLOW', 'AUTO', 'END'])) ?? {};
  const allow = parseJsonSection(parseSshMarkerSection(result.stdout, 'ALLOW', ['AUTO', 'END'])) ?? {};
  const autoRaw = parseJsonSection(parseSshMarkerSection(result.stdout, 'AUTO', ['END'])) ?? {};
  const deny: FnosIpBlockerEntry[] = [];
  for (const family of ['ipv4', 'ipv6'] as const) {
    const map = asRecord(ban[family]);
    if (!map) continue;
    for (const [ip, value] of Object.entries(map)) deny.push(normalizeSshBanEntry(ip, value));
  }
  const allowEntries: FnosIpBlockerEntry[] = [];
  for (const family of ['ipv4', 'ipv6'] as const) {
    const list = Array.isArray(allow[family]) ? allow[family] : [];
    for (const ip of list) {
      if (typeof ip === 'string' && ip.trim()) allowEntries.push({ ip: ip.trim(), raw: { family } });
    }
  }
  const autoRule: Record<string, unknown> = { ...autoRaw };
  if (autoRaw.failedPeriodMin !== undefined && autoRule.time === undefined) autoRule.time = autoRaw.failedPeriodMin;
  const errors = officialError === undefined ? [] : [`官方安全接口不可用：${officialError instanceof Error ? officialError.message : String(officialError)}`];
  errors.push('当前通过特权 SSH 直接读取飞牛 IP 防护配置文件；写入前会备份，写入后重启 ipblocker 服务并回读校验。');
  return {
    at: new Date().toISOString(),
    available: true,
    source: 'SSH 特权文件 /var/trim/ipblocker（sudo）',
    deny,
    allow: allowEntries,
    autoRule,
    errors,
    readOnly: false,
    writable: true,
    channel: 'ssh-privileged-file',
    hostId: result.hostId,
  };
}

export type FnosIpBlockerSshWriteAction = 'deleteDeny' | 'deleteAllow' | 'addDeny' | 'addAllow' | 'autoRule';

export interface FnosIpBlockerSshWritePayload {
  ips?: string[];
  banPeriod?: number;
  rule?: Record<string, unknown>;
}

export function buildFnosIpBlockerSshWriteCommand(action: FnosIpBlockerSshWriteAction, payload: FnosIpBlockerSshWritePayload): string {
  const jsSource = `
const fs = require('node:fs');
const cp = require('node:child_process');
const path = require('node:path');
const net = require('node:net');
const payload = JSON.parse(Buffer.from(process.argv[2] || '', 'base64').toString('utf8'));
const dir = '${FNOS_IPBLOCKER_DIR}';
const backupDir = '${FNOS_IPBLOCKER_BACKUP_DIR}';
fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file, value) {
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  try { fs.chownSync(file, 0, 0); } catch (e) {}
}
function backup(file) {
  if (!fs.existsSync(file)) return null;
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '');
  const dest = path.join(backupDir, path.basename(file) + '.' + stamp + '.bak');
  fs.copyFileSync(file, dest);
  return dest;
}
function restartIpBlocker() {
  cp.execFileSync('systemctl', ['restart', 'ipblocker.service'], { stdio: 'pipe', timeout: 30000 });
  cp.execFileSync('sleep', ['1.5'], { stdio: 'ignore', timeout: 5000 });
  return cp.execFileSync('systemctl', ['is-active', 'ipblocker.service'], { encoding: 'utf8' }).trim();
}
function familiesFor(ip) { return net.isIPv4(ip) ? ['ipv4'] : ['ipv6']; }
const out = { action: payload.action, requested: (payload.ips || []).length, removed: [], added: [], missing: [], backup: null, restarted: false, active: false, autoRule: null, errors: [] };
try {
  if (payload.action === 'deleteDeny' || payload.action === 'addDeny') {
    const file = path.join(dir, 'ban_list.conf');
    const ban = readJson(file, { ipv4: {}, ipv6: {} });
    ban.ipv4 = ban.ipv4 || {}; ban.ipv6 = ban.ipv6 || {};
    out.backup = backup(file);
    if (payload.action === 'deleteDeny') {
      for (const ip of payload.ips || []) {
        let found = false;
        for (const family of familiesFor(ip)) {
          if (Object.prototype.hasOwnProperty.call(ban[family], ip)) { delete ban[family][ip]; out.removed.push(ip); found = true; }
        }
        if (!found) out.missing.push(ip);
      }
    } else {
      const now = Math.floor(Date.now() / 1000);
      const ttlMap = { 0: 0, 1: 3600, 2: 86400, 3: 604800, 4: 2592000 };
      const ttl = ttlMap[Number(payload.banPeriod || 0)] || 0;
      for (const ip of payload.ips || []) {
        const family = familiesFor(ip)[0];
        ban[family][ip] = { banBegin: now, banEnd: ttl ? now + ttl : 0 };
        out.added.push(ip);
      }
    }
    writeJson(file, ban);
    out.restarted = true; out.active = restartIpBlocker();
  } else if (payload.action === 'deleteAllow' || payload.action === 'addAllow') {
    const file = path.join(dir, 'allow_list.conf');
    const allow = readJson(file, { ipv4: [], ipv6: [] });
    allow.ipv4 = Array.isArray(allow.ipv4) ? allow.ipv4 : [];
    allow.ipv6 = Array.isArray(allow.ipv6) ? allow.ipv6 : [];
    out.backup = backup(file);
    if (payload.action === 'deleteAllow') {
      for (const ip of payload.ips || []) {
        const family = familiesFor(ip)[0];
        const before = allow[family].length;
        allow[family] = allow[family].filter((item) => item !== ip);
        if (allow[family].length < before) out.removed.push(ip); else out.missing.push(ip);
      }
    } else {
      for (const ip of payload.ips || []) {
        const family = familiesFor(ip)[0];
        if (!allow[family].includes(ip)) { allow[family].push(ip); out.added.push(ip); }
      }
    }
    writeJson(file, allow);
    out.restarted = true; out.active = restartIpBlocker();
  } else if (payload.action === 'autoRule') {
    const file = path.join(dir, 'auto_ban.conf');
    const rule = readJson(file, { enable: false, banPeriod: 3, failedPeriodMin: 5, failedCount: 10 });
    out.backup = backup(file);
    const input = payload.rule || {};
    if (input.enable !== undefined) rule.enable = Boolean(input.enable);
    if (input.time !== undefined) rule.failedPeriodMin = Number(input.time);
    if (input.failedCount !== undefined) rule.failedCount = Number(input.failedCount);
    if (input.banPeriod !== undefined) rule.banPeriod = Number(input.banPeriod);
    writeJson(file, rule);
    out.restarted = true; out.active = restartIpBlocker(); out.autoRule = rule;
  }
  console.log(JSON.stringify(out));
} catch (error) {
  out.errors.push(error && error.stack ? error.stack : String(error));
  console.log(JSON.stringify(out));
  process.exit(1);
}
`;
  const scriptB64 = Buffer.from(jsSource, 'utf8').toString('base64');
  const payloadB64 = Buffer.from(JSON.stringify({ ...payload, action }), 'utf8').toString('base64');
  return `echo ${scriptB64} | base64 -d | node - ${payloadB64}`;
}

export async function runFnosIpBlockerSshWrite(
  hostId: string | undefined,
  action: FnosIpBlockerSshWriteAction,
  payload: FnosIpBlockerSshWritePayload
): Promise<FnosBatchResult | Record<string, unknown>> {
  const command = buildFnosIpBlockerSshWriteCommand(action, payload);
  const result = hostId
    ? await execSshCommand(hostId, command, { timeoutMs: 45_000 })
    : await execOnPrivilegedSshHost(command, 45_000);
  if (!result || result.code !== 0) {
    throw new AppError('FNBOX_CAPABILITY', '特权 SSH 写入 IP 防护失败', result?.stderr || result?.stdout || '未找到可用的 sudo/root SSH 主机');
  }
  const lines = result.stdout.trim().split(/\r?\n/).filter(Boolean);
  const parsed = JSON.parse(lines[lines.length - 1] ?? '{}') as Record<string, unknown>;
  if (Array.isArray(parsed.errors) && parsed.errors.length) {
    throw new AppError('FNBOX_CAPABILITY', '特权 SSH 写入 IP 防护失败', String(parsed.errors[0]));
  }
  if (parsed.active !== 'active') {
    throw new AppError('FNBOX_CAPABILITY', '特权 SSH 写入后 ipblocker 服务未处于 active 状态', String(parsed.active ?? 'unknown'));
  }
  if (action === 'autoRule') return parsed;
  const requested = Number(parsed.requested ?? payload.ips?.length ?? 0);
  const resolved = action.startsWith('delete')
    ? (Array.isArray(parsed.removed) ? parsed.removed.length : 0) + (Array.isArray(parsed.missing) ? parsed.missing.length : 0)
    : (Array.isArray(parsed.added) ? parsed.added.length : 0);
  return {
    endpoint: `ssh-file:${action}`,
    requested,
    succeeded: resolved,
    failed: Math.max(0, requested - resolved),
    results: [parsed],
  };
}

export async function getFnosIpBlockerSnapshot(uid: string, hostId?: string): Promise<FnosIpBlockerSnapshot> {
  const errors: string[] = [];
  const [denyResult, allowResult, autoResult] = await Promise.allSettled([
    callRaw(uid, 'appcgi.ipblocker.queryDenyList'),
    callRaw(uid, 'appcgi.ipblocker.queryAllowList'),
    callRaw(uid, 'appcgi.ipblocker.queryAutoBlockRule')
  ]);
  if (denyResult.status === 'rejected') {
    const sshSnapshot = await readFnosIpBlockerViaSsh(hostId, denyResult.reason);
    if (sshSnapshot) return sshSnapshot;
    throw denyResult.reason instanceof AppError ? denyResult.reason : new AppError('FNBOX_CAPABILITY', '读取飞牛黑名单失败', String(denyResult.reason));
  }
  if (allowResult.status === 'rejected') errors.push(`白名单：${allowResult.reason instanceof Error ? allowResult.reason.message : String(allowResult.reason)}`);
  if (autoResult.status === 'rejected') errors.push(`自动封禁：${autoResult.reason instanceof Error ? autoResult.reason.message : String(autoResult.reason)}`);

  const denyData = unwrapData(denyResult.value);
  const allowData = allowResult.status === 'fulfilled' ? unwrapData(allowResult.value) : null;
  const autoData = autoResult.status === 'fulfilled' ? unwrapData(autoResult.value) : null;
  const deny = findArray(denyData, ['list', 'denyList', 'items']).map(normalizeBlockerEntry).filter((x): x is FnosIpBlockerEntry => Boolean(x));
  const allow = findArray(allowData, ['list', 'allowList', 'items']).map(normalizeBlockerEntry).filter((x): x is FnosIpBlockerEntry => Boolean(x));
  return {
    at: new Date().toISOString(),
    available: true,
    source: 'official fnos-cli / appcgi.ipblocker',
    deny,
    allow,
    autoRule: asRecord(autoData),
    errors
  };
}

export async function getFnosFlowAudit(uid: string): Promise<unknown> {
  return callRaw(uid, 'appcgi.security.flowaudit.traffic', {});
}

export function validateIpList(values: unknown): string[] {
  if (!Array.isArray(values)) throw new AppError('FNBOX_BAD_REQUEST', 'IP 列表必须是数组');
  const ips = values.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (!ips.length) throw new AppError('FNBOX_BAD_REQUEST', '至少选择一个 IP');
  if (ips.length > 500) throw new AppError('FNBOX_BAD_REQUEST', '单次最多处理 500 个 IP');
  for (const ip of ips) {
    const [address, prefix] = ip.split('/');
    if (!address || net.isIP(address) === 0) throw new AppError('FNBOX_BAD_REQUEST', `IP 或 CIDR 不合法：${ip}`);
    if (prefix !== undefined) {
      const maxPrefix = net.isIPv4(address) ? 32 : 128;
      if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > maxPrefix) {
        throw new AppError('FNBOX_BAD_REQUEST', `CIDR 前缀不合法：${ip}`);
      }
    }
  }
  return [...new Set(ips)];
}

async function chunkedCall(uid: string, endpoint: string, ips: string[], extra: Record<string, unknown>): Promise<FnosBatchResult> {
  const chunks: string[][] = [];
  for (let i = 0; i < ips.length; i += 100) chunks.push(ips.slice(i, i + 100));
  const results: unknown[] = [];
  let failed = 0;
  for (const chunk of chunks) {
    try {
      results.push(await callRaw(uid, endpoint, { list: chunk, ...extra }));
    } catch (error) {
      failed += chunk.length;
      results.push({ ok: false, error: error instanceof Error ? error.message : String(error), ips: chunk });
    }
  }
  return { endpoint, requested: ips.length, succeeded: ips.length - failed, failed, results };
}

async function fallbackIpBlockerWrite<T extends FnosBatchResult>(
  hostId: string | undefined,
  action: FnosIpBlockerSshWriteAction,
  payload: FnosIpBlockerSshWritePayload,
  officialError: unknown
): Promise<T> {
  try {
    return await runFnosIpBlockerSshWrite(hostId, action, payload) as T;
  } catch (sshError) {
    throw new AppError(
      'FNBOX_CAPABILITY',
      '飞牛 IP 防护写入失败：官方接口与特权 SSH 文件通道均不可用',
      `官方：${officialError instanceof Error ? officialError.message : String(officialError)}；特权 SSH：${sshError instanceof Error ? sshError.message : String(sshError)}`
    );
  }
}

export async function deleteFnosDenyIps(uid: string, rawIps: unknown, actor: string, hostId?: string, confirm?: unknown): Promise<FnosBatchResult> {
  const ips = validateIpList(rawIps);
  assertFnosWriteConfirm(confirm);
  try {
    let officialError: unknown;
    try {
      const result = await chunkedCall(uid, 'appcgi.ipblocker.deleteDenyList', ips, {});
      if (result.failed < result.requested) {
        const readback = await readbackIpBlockerWrite(uid, hostId, 'deny-delete', ips);
        audit(actor, 'firewall.ipblocker.deny.delete', 'fnos-ipblocker', { count: result.requested, succeeded: result.succeeded, failed: result.failed, channel: 'official', readbackOk: readback.ok, readbackError: readback.error });
        return { ...result, readbackOk: readback.ok, readbackError: readback.error };
      }
      officialError = new Error(result.results.map((item) => asRecord(item)?.error).filter(Boolean).join('；') || '官方接口全部失败');
    } catch (error) {
      officialError = error;
    }
    const result = await fallbackIpBlockerWrite<FnosBatchResult>(hostId, 'deleteDeny', { ips }, officialError);
    const readback = await readbackIpBlockerWrite(uid, hostId, 'deny-delete', ips);
    audit(actor, 'firewall.ipblocker.deny.delete', 'fnos-ipblocker', { count: result.requested, succeeded: result.succeeded, failed: result.failed, channel: 'ssh-privileged-file', ipsHash: `${ips.length} ips`, readbackOk: readback.ok, readbackError: readback.error });
    return { ...result, readbackOk: readback.ok, readbackError: readback.error };
  } catch (error) {
    audit(actor, 'firewall.ipblocker.deny.delete', 'fnos-ipblocker', { count: ips.length, ok: false, error: sanitizeFnosError(error) });
    throw error;
  }
}

export async function deleteFnosAllowIps(uid: string, rawIps: unknown, actor: string, hostId?: string, confirm?: unknown): Promise<FnosBatchResult> {
  const ips = validateIpList(rawIps);
  assertFnosWriteConfirm(confirm);
  try {
    let officialError: unknown;
    try {
      const result = await chunkedCall(uid, 'appcgi.ipblocker.deleteAllowList', ips, {});
      if (result.failed < result.requested) {
        const readback = await readbackIpBlockerWrite(uid, hostId, 'allow-delete', ips);
        audit(actor, 'firewall.ipblocker.allow.delete', 'fnos-ipblocker', { count: result.requested, succeeded: result.succeeded, failed: result.failed, channel: 'official', readbackOk: readback.ok, readbackError: readback.error });
        return { ...result, readbackOk: readback.ok, readbackError: readback.error };
      }
      officialError = new Error(result.results.map((item) => asRecord(item)?.error).filter(Boolean).join('；') || '官方接口全部失败');
    } catch (error) {
      officialError = error;
    }
    const result = await fallbackIpBlockerWrite<FnosBatchResult>(hostId, 'deleteAllow', { ips }, officialError);
    const readback = await readbackIpBlockerWrite(uid, hostId, 'allow-delete', ips);
    audit(actor, 'firewall.ipblocker.allow.delete', 'fnos-ipblocker', { count: result.requested, succeeded: result.succeeded, failed: result.failed, channel: 'ssh-privileged-file', readbackOk: readback.ok, readbackError: readback.error });
    return { ...result, readbackOk: readback.ok, readbackError: readback.error };
  } catch (error) {
    audit(actor, 'firewall.ipblocker.allow.delete', 'fnos-ipblocker', { count: ips.length, ok: false, error: sanitizeFnosError(error) });
    throw error;
  }
}

export async function addFnosDenyIps(uid: string, rawIps: unknown, banPeriod: number, actor: string, hostId?: string, confirm?: unknown): Promise<FnosBatchResult> {
  const ips = validateIpList(rawIps);
  if (!Number.isInteger(banPeriod) || !FNOS_BAN_PERIODS.has(banPeriod)) {
    throw new AppError('FNBOX_BAD_REQUEST', '封禁时长必须是飞牛官方枚举：0/1/2/3/4');
  }
  assertFnosWriteConfirm(confirm);
  try {
    let officialError: unknown;
    try {
      const result = await chunkedCall(uid, 'appcgi.ipblocker.addDenyList', ips, { banPeriod });
      if (result.failed < result.requested) {
        const readback = await readbackIpBlockerWrite(uid, hostId, 'deny-add', ips);
        audit(actor, 'firewall.ipblocker.deny.add', 'fnos-ipblocker', { count: result.requested, banPeriod, succeeded: result.succeeded, failed: result.failed, channel: 'official', readbackOk: readback.ok, readbackError: readback.error });
        return { ...result, readbackOk: readback.ok, readbackError: readback.error };
      }
      officialError = new Error(result.results.map((item) => asRecord(item)?.error).filter(Boolean).join('；') || '官方接口全部失败');
    } catch (error) {
      officialError = error;
    }
    const result = await fallbackIpBlockerWrite<FnosBatchResult>(hostId, 'addDeny', { ips, banPeriod }, officialError);
    const readback = await readbackIpBlockerWrite(uid, hostId, 'deny-add', ips);
    audit(actor, 'firewall.ipblocker.deny.add', 'fnos-ipblocker', { count: result.requested, banPeriod, succeeded: result.succeeded, failed: result.failed, channel: 'ssh-privileged-file', readbackOk: readback.ok, readbackError: readback.error });
    return { ...result, readbackOk: readback.ok, readbackError: readback.error };
  } catch (error) {
    audit(actor, 'firewall.ipblocker.deny.add', 'fnos-ipblocker', { count: ips.length, banPeriod, ok: false, error: sanitizeFnosError(error) });
    throw error;
  }
}

export async function addFnosAllowIps(uid: string, rawIps: unknown, actor: string, hostId?: string, confirm?: unknown): Promise<FnosBatchResult> {
  const ips = validateIpList(rawIps);
  assertFnosWriteConfirm(confirm);
  try {
    let officialError: unknown;
    try {
      const result = await chunkedCall(uid, 'appcgi.ipblocker.addAllowList', ips, {});
      if (result.failed < result.requested) {
        const readback = await readbackIpBlockerWrite(uid, hostId, 'allow-add', ips);
        audit(actor, 'firewall.ipblocker.allow.add', 'fnos-ipblocker', { count: result.requested, succeeded: result.succeeded, failed: result.failed, channel: 'official', readbackOk: readback.ok, readbackError: readback.error });
        return { ...result, readbackOk: readback.ok, readbackError: readback.error };
      }
      officialError = new Error(result.results.map((item) => asRecord(item)?.error).filter(Boolean).join('；') || '官方接口全部失败');
    } catch (error) {
      officialError = error;
    }
    const result = await fallbackIpBlockerWrite<FnosBatchResult>(hostId, 'addAllow', { ips }, officialError);
    const readback = await readbackIpBlockerWrite(uid, hostId, 'allow-add', ips);
    audit(actor, 'firewall.ipblocker.allow.add', 'fnos-ipblocker', { count: result.requested, succeeded: result.succeeded, failed: result.failed, channel: 'ssh-privileged-file', readbackOk: readback.ok, readbackError: readback.error });
    return { ...result, readbackOk: readback.ok, readbackError: readback.error };
  } catch (error) {
    audit(actor, 'firewall.ipblocker.allow.add', 'fnos-ipblocker', { count: ips.length, ok: false, error: sanitizeFnosError(error) });
    throw error;
  }
}

export async function saveFnosAutoBlockRule(
  uid: string,
  input: { enable?: boolean | undefined; time?: number | undefined; failedCount?: number | undefined; banPeriod?: number | undefined },
  actor: string,
  hostId?: string,
  confirm?: unknown,
): Promise<{ readbackOk?: boolean; readbackError?: string | undefined; result: unknown }> {
  if (input.time !== undefined && (!Number.isInteger(input.time) || input.time < 1 || input.time > 99)) {
    throw new AppError('FNBOX_BAD_REQUEST', '统计分钟必须在 1-99 之间');
  }
  if (input.failedCount !== undefined && (!Number.isInteger(input.failedCount) || input.failedCount < 1 || input.failedCount > 99)) {
    throw new AppError('FNBOX_BAD_REQUEST', '失败次数必须在 1-99 之间');
  }
  if (input.banPeriod !== undefined && (!Number.isInteger(input.banPeriod) || !FNOS_BAN_PERIODS.has(input.banPeriod))) {
    throw new AppError('FNBOX_BAD_REQUEST', '自动封禁时长必须是飞牛官方枚举：0/1/2/3/4');
  }
  assertFnosWriteConfirm(confirm);
  const payload: Record<string, unknown> = {};
  if (input.enable !== undefined) payload.enable = Boolean(input.enable);
  if (input.time !== undefined) payload.time = Number(input.time);
  if (input.failedCount !== undefined) payload.failedCount = Number(input.failedCount);
  if (input.banPeriod !== undefined) payload.banPeriod = Number(input.banPeriod);
  const endpoint = input.enable !== undefined && input.time === undefined && input.failedCount === undefined
    ? 'appcgi.ipblocker.autoBlock'
    : 'appcgi.ipblocker.autoBlockRule';
  try {
    let result: unknown;
    let channel: 'official' | 'ssh-privileged-file' = 'official';
    try {
      result = await callRaw(uid, endpoint, payload);
    } catch (officialError) {
      channel = 'ssh-privileged-file';
      result = await runFnosIpBlockerSshWrite(hostId, 'autoRule', { rule: payload });
    }
    const readback = await readbackIpBlockerWrite(uid, hostId, 'auto-rule', [], payload);
    audit(actor, 'firewall.ipblocker.auto-rule', 'fnos-ipblocker', { ...payload, channel, readbackOk: readback.ok, readbackError: readback.error });
    return { result, readbackOk: readback.ok, readbackError: readback.error };
  } catch (error) {
    audit(actor, 'firewall.ipblocker.auto-rule', 'fnos-ipblocker', { ...payload, ok: false, error: sanitizeFnosError(error) });
    throw error;
  }
}

export interface FnosFirewallRuleInput {
  profile?: string;
  ifname?: string;
  direction: 0 | 1;
  protocol: 0 | 1 | 2 | 3 | 4;
  action: boolean;
  sourceType?: 0 | 1 | 2;
  source?: string;
  cidr?: string;
  country?: string;
  ports?: number[];
  portFrom?: number | undefined;
  portTo?: number | undefined;
  memo?: string;
  enable?: boolean;
}

export interface FnosFirewallWriteResult {
  backup: string;
  saved: Record<string, unknown>;
  after?: FnosFirewallSnapshot | null;
  readbackOk?: boolean;
  readbackError?: string | undefined;
}

type FnosFirewallReadbackVerifier = (after: FnosFirewallSnapshot | null) => { ok: boolean; error: string | undefined };

function backupFnosFirewall(snapshot: FnosFirewallSnapshot): string {
  const dir = dataPath('firewall-backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `fnos-firewall-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), snapshot }, null, 2) + '\n', { mode: 0o600 });
  return file;
}

export function buildFnosFirewallSshWriteCommand(profiles: Record<string, unknown>[]): string {
  const jsSource = `
const fs = require('node:fs');
const cp = require('node:child_process');
const path = require('node:path');
const crypto = require('node:crypto');
const profiles = JSON.parse(Buffer.from(process.argv[2] || '', 'base64').toString('utf8'));
if (!Array.isArray(profiles)) throw new Error('fw.conf payload must be an array');
const file = '/usr/trim/etc/fw.conf';
const backupDir = '/vol1/@appdata/fnbox/firewall-backups/fnos-firewall';
fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
const beforeText = fs.readFileSync(file, 'utf8');
const beforeProfiles = JSON.parse(beforeText);
if (!Array.isArray(beforeProfiles)) throw new Error('existing fw.conf is not an array');
const stamp = new Date().toISOString().replace(/[^0-9]/g, '');
const backup = path.join(backupDir, 'fw.conf.' + stamp + '.bak');
fs.writeFileSync(backup, beforeText, { mode: 0o600 });
const stat = fs.statSync(file);
const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
fs.writeFileSync(tmp, JSON.stringify(profiles, null, 2));
fs.chmodSync(tmp, stat.mode & 0o777);
try { fs.chownSync(tmp, stat.uid, stat.gid); } catch (e) {}
fs.renameSync(tmp, file);
cp.execFileSync('systemctl', ['restart', 'security_service.service'], { stdio: 'pipe', timeout: 30000 });
cp.execFileSync('sleep', ['3'], { stdio: 'ignore', timeout: 6000 });
const active = cp.execFileSync('systemctl', ['is-active', 'security_service.service'], { encoding: 'utf8' }).trim();
const afterText = fs.readFileSync(file, 'utf8');
const afterProfiles = JSON.parse(afterText);
console.log(JSON.stringify({ ok: true, backup, active, count: afterProfiles.length, hash: crypto.createHash('sha256').update(afterText).digest('hex') }));
`;
  const scriptB64 = Buffer.from(jsSource, 'utf8').toString('base64');
  const payloadB64 = Buffer.from(JSON.stringify(profiles), 'utf8').toString('base64');
  return `echo ${scriptB64} | base64 -d | node - ${payloadB64}`;
}

export async function runFnosFirewallSshWrite(hostId: string | undefined, profiles: Record<string, unknown>[]): Promise<Record<string, unknown>> {
  const command = buildFnosFirewallSshWriteCommand(profiles);
  const result = hostId
    ? await execSshCommand(hostId, command, { timeoutMs: 50_000 })
    : await execOnPrivilegedSshHost(command, 50_000);
  if (!result || result.code !== 0) {
    throw new AppError('FNBOX_CAPABILITY', '特权 SSH 写入飞牛防火墙失败', result?.stderr || result?.stdout || '未找到可用的 sudo/root SSH 主机');
  }
  const lines = result.stdout.trim().split(/\r?\n/).filter(Boolean);
  const parsed = JSON.parse(lines[lines.length - 1] ?? '{}') as Record<string, unknown>;
  if (parsed.ok !== true) throw new AppError('FNBOX_CAPABILITY', '特权 SSH 写入飞牛防火墙失败', String(parsed.error ?? result.stdout));
  if (parsed.active !== 'active') {
    throw new AppError('FNBOX_CAPABILITY', '特权 SSH 写入后 security_service 未处于 active 状态', String(parsed.active ?? 'unknown'));
  }
  return parsed;
}

function selectFnosProfile(snapshot: FnosFirewallSnapshot, profileId?: string): Record<string, unknown> {
  if (!snapshot.profiles.length) throw new AppError('FNBOX_CAPABILITY', '飞牛未返回防火墙 Profile');
  const wanted = profileId?.trim() || 'default';
  return snapshot.profiles.find((profile) => String(profile.profile ?? '') === wanted) ?? snapshot.profiles[0]!;
}

async function saveFnosFirewallProfile(
  uid: string,
  profile: Record<string, unknown>,
  actor: string,
  action: string,
  hostId?: string,
  verifyReadback?: FnosFirewallReadbackVerifier
): Promise<FnosFirewallWriteResult> {
  const before = await getFnosFirewallSnapshot(uid, hostId);
  const ruleCount = Array.isArray(profile.rules) ? profile.rules.length : 0;
  const profileId = String(profile.profile ?? 'default');
  const channel = before.channel === 'ssh-file' ? 'ssh-privileged-file' : 'official';
  let backup = '';
  let saved: Record<string, unknown> = {};
  try {
    if (before.channel === 'ssh-file') {
      const profiles = before.profiles.map((item) => String(item.profile ?? '') === profileId ? profile : item);
      const remote = await runFnosFirewallSshWrite(before.writeHostId ?? hostId, profiles);
      backup = String(remote.backup ?? '');
      saved = remote;
    } else {
      backup = backupFnosFirewall(before);
      saved = await callRaw(uid, 'appcgi.security.firewall.setting', { data: [profile] }) as Record<string, unknown>;
    }

    let after: FnosFirewallSnapshot | null = null;
    let readbackOk = false;
    let readbackError: string | undefined;
    try {
      after = await getFnosFirewallSnapshot(uid, hostId);
      if (verifyReadback) {
        const verified = verifyReadback(after);
        readbackOk = verified.ok;
        readbackError = verified.error;
      } else {
        readbackOk = Boolean(after.profiles.find((item) => String(item.profile ?? '') === profileId));
        if (!readbackOk) readbackError = '写后快照未找到目标 Profile，请重新读取核对';
      }
    } catch (readbackCaught) {
      readbackError = sanitizeFnosError(readbackCaught);
    }

    audit(actor, action, 'fnos-firewall', {
      profile: profileId,
      backup,
      ruleCount,
      channel,
      readbackOk,
      readbackError,
    });
    return { backup, saved, after, readbackOk, readbackError };
  } catch (error) {
    audit(actor, action, 'fnos-firewall', { profile: profileId, ruleCount, channel, ok: false, error: sanitizeFnosError(error) });
    throw error;
  }
}

export async function setFnosFirewallEnabled(uid: string, enable: boolean, actor: string, confirm?: unknown, hostId?: string): Promise<FnosFirewallWriteResult> {
  assertFnosWriteConfirm(confirm);
  const before = await getFnosFirewallSnapshot(uid, hostId);
  const profile = JSON.parse(JSON.stringify(selectFnosProfile(before))) as Record<string, unknown>;
  const profileId = String(profile.profile ?? 'default');
  profile.enable = enable;
  return saveFnosFirewallProfile(uid, profile, actor, 'firewall.fnos.enable', hostId, (after) => {
    const afterProfile = after?.profiles.find((item) => String(item.profile ?? 'default') === profileId);
    const readbackOk = Boolean(afterProfile && Boolean(afterProfile.enable) === enable);
    return { ok: readbackOk, error: readbackOk ? undefined : '写后快照未匹配防火墙启用状态，请重新读取核对' };
  });
}

function buildFnosRulePorts(input: FnosFirewallRuleInput): Record<string, unknown> {
  if (input.protocol === 0) return { type: 0, ranges: { ports: [] } };
  if (input.portFrom !== undefined || input.portTo !== undefined) {
    const from = Number(input.portFrom);
    const to = Number(input.portTo ?? input.portFrom);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > 65535 || from > to) {
      throw new AppError('FNBOX_BAD_REQUEST', '端口范围不合法');
    }
    return { type: 1, ranges: { range: { from, to } } };
  }
  const ports = [...new Set((input.ports ?? []).map(Number).filter((port) => Number.isInteger(port) && port >= 1 && port <= 65535))];
  if (ports.length > 40) throw new AppError('FNBOX_BAD_REQUEST', '单次最多 40 个端口');
  if (ports.length) return { type: 0, ranges: { ports } };
  return { type: 3, ranges: { range: { from: 1, to: 65535 } } };
}

function buildFnosRuleSource(input: FnosFirewallRuleInput): Record<string, unknown> {
  const sourceType = input.sourceType ?? 0;
  if (sourceType === 1) {
    const cidr = String(input.cidr ?? '').trim();
    const [address, prefix] = cidr.split('/');
    if (!address || net.isIP(address) === 0 || !prefix || !/^\d{1,3}$/.test(prefix)) {
      throw new AppError('FNBOX_BAD_REQUEST', 'CIDR 来源不合法');
    }
    const maxPrefix = net.isIPv4(address) ? 32 : 128;
    if (Number(prefix) > maxPrefix) throw new AppError('FNBOX_BAD_REQUEST', 'CIDR 前缀不合法');
    return { type: 1, cidr: { net: address, len: Number(prefix) } };
  }
  if (sourceType === 2) {
    const country = String(input.country ?? '').trim().toUpperCase();
    if (!/^[A-Z!]{1,3}$/.test(country)) throw new AppError('FNBOX_BAD_REQUEST', '国家/地区来源不合法');
    return { type: 2, country };
  }
  const source = String(input.source ?? '').trim();
  if (source && net.isIP(source) === 0) throw new AppError('FNBOX_BAD_REQUEST', '来源 IP 不合法');
  return { type: 0, ip: source || '0.0.0.0' };
}

export async function addFnosFirewallRule(uid: string, input: FnosFirewallRuleInput, actor: string, hostId?: string, confirm?: unknown): Promise<FnosFirewallWriteResult> {
  if (![0, 1].includes(input.direction)) throw new AppError('FNBOX_BAD_REQUEST', '方向必须是 0 出站或 1 入站');
  if (![0, 1, 2, 3, 4].includes(input.protocol)) throw new AppError('FNBOX_BAD_REQUEST', '协议必须是 0-4');
  if (typeof input.action !== 'boolean') throw new AppError('FNBOX_BAD_REQUEST', '动作必须是放行或拒绝');
  assertFnosWriteConfirm(confirm);
  const memo = String(input.memo ?? '').slice(0, 200);
  const before = await getFnosFirewallSnapshot(uid, hostId);
  const profile = JSON.parse(JSON.stringify(selectFnosProfile(before, input.profile))) as Record<string, unknown>;
  const rules = Array.isArray(profile.rules) ? profile.rules as Array<Record<string, unknown>> : [];
  const priority = rules.reduce((max, rule) => Math.max(max, Number(rule.priority ?? 0)), -1) + 1;
  const rule: Record<string, unknown> = {
    ifname: String(input.ifname ?? profile.ifname ?? ''),
    flowdir: input.direction,
    pro: input.protocol,
    ports: buildFnosRulePorts(input),
    ips: buildFnosRuleSource(input),
    allow: input.action ? 1 : 0,
    enable: input.enable !== false ? 1 : 0,
    priority,
    memo
  };
  profile.rules = [...rules, rule];
  const expectedDirection = input.direction === 1 ? 'inbound' : 'outbound';
  const expectedAction = input.action ? 'allow' : 'deny';
  return saveFnosFirewallProfile(uid, profile, actor, 'firewall.fnos.rule.add', hostId, (after) => {
    const matched = after?.rules.find((item) => (
      item.memo === memo
      && item.direction === expectedDirection
      && item.action === expectedAction
    ));
    const readbackOk = Boolean(matched);
    return { ok: readbackOk, error: readbackOk ? undefined : '写后快照未匹配新增规则，请重新读取核对' };
  });
}
