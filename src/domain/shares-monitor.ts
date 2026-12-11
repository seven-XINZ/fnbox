import { execOnPrivilegedSshHost } from './ssh-exec.js';

export interface SharesMonitorSnapshot {
  at: string;
  available: boolean;
  source: string;
  channel: 'ssh-privileged-readonly' | 'unavailable';
  hostId?: string;
  summary: string;
  services: Array<Record<string, unknown>>;
  shares: Array<Record<string, unknown>>;
  smbSessions: Array<Record<string, unknown>>;
  nfsExports: Array<Record<string, unknown>>;
  listeners: Array<Record<string, unknown>>;
  smbUsers: Array<Record<string, unknown>>;
  errors: string[];
}

interface RemoteSharesPayload {
  services?: Record<string, string>;
  testparm?: string;
  smbSessions?: string;
  nfsExports?: string;
  listeners?: string;
  pdbUsers?: string;
  errors?: string[];
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {};
}

function parseTestparm(text: string): Array<Record<string, unknown>> {
  const shares: Array<Record<string, unknown>> = [];
  let current: Record<string, string> | null = null;
  const flush = () => {
    if (!current) return;
    const name = current.__name ?? '';
    shares.push({
      共享: name === 'global' ? '[global]' : name,
      路径: current.path ?? (name === 'global' ? '全局配置' : ''),
      来宾访问: /^(yes|true|1)$/i.test(current['guest ok'] ?? '') || /^(yes|true|1)$/i.test(current.public ?? '') ? '允许' : '禁止',
      只读: /^(yes|true|1)$/i.test(current['read only'] ?? '') ? '是' : '否',
      可浏览: /^(no|false|0)$/i.test(current.browseable ?? '') ? '隐藏' : '是',
      有效用户: current['valid users'] ?? '',
      允许主机: current.hostsallow ?? current['hosts allow'] ?? '',
      原始配置: Object.entries(current).filter(([key]) => key !== '__name').map(([key, value]) => `${key}=${value}`).join('；').slice(0, 700)
    });
    current = null;
  };
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    const section = line.match(/^\[([^\]]+)\]$/);
    if (section) {
      flush();
      current = { __name: section[1] ?? '' };
      continue;
    }
    if (!current || !line || line.startsWith('#') || line.startsWith(';')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase().replace(/\s+/g, ' ');
    const value = line.slice(eq + 1).trim();
    current[key] = value;
  }
  flush();
  return shares;
}

function parseSmbSessions(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!/^\d+\s+/.test(line)) continue;
    const parts = line.split(/\s{2,}/).map((part) => part.trim()).filter(Boolean);
    if (parts.length < 3) continue;
    rows.push({
      PID: parts[0],
      用户: parts[1] ?? '',
      用户组: parts[2] ?? '',
      来源: parts[3] ?? '',
      协议: parts[4] ?? '',
      加密: parts[5] ?? '',
      签名: parts[6] ?? ''
    });
  }
  return rows;
}

function parseNfsExports(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const match = line.match(/^(\S+)\s+(\S+)\s*\(([^)]*)\)/);
    if (!match) continue;
    rows.push({ 路径: match[1], 客户端: match[2], 选项: match[3] });
  }
  return rows;
}

function parseListeners(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!/^(tcp|udp)/i.test(line)) continue;
    const parts = line.split(/\s+/);
    const local = parts[3] ?? '';
    if (!/: (139|445|2049)$/.test(local) && !/:(139|445|2049)$/.test(local)) continue;
    rows.push({
      协议: parts[0],
      本地地址: local,
      进程: parts[parts.length - 1] ?? ''
    });
  }
  return rows;
}

function parsePdbUsers(text: string): Array<Record<string, unknown>> {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split(':');
    return { 用户名: parts[0] ?? '', UID: parts[1] ?? '', 全名: parts[2] ?? '' };
  }).filter((row) => row.用户名);
}

export function normalizeSharesMonitorPayload(payload: unknown, meta: { hostId?: string; source?: string } = {}): SharesMonitorSnapshot {
  const data = asRecord(payload) as RemoteSharesPayload;
  const services = Object.entries(data.services ?? {}).map(([服务, 状态]) => ({ 服务, 状态: String(状态 || 'unknown'), 说明: 'systemctl is-active 只读探测' }));
  const shares = parseTestparm(data.testparm ?? '');
  const smbSessions = parseSmbSessions(data.smbSessions ?? '');
  const nfsExports = parseNfsExports(data.nfsExports ?? '');
  const listeners = parseListeners(data.listeners ?? '');
  const smbUsers = parsePdbUsers(data.pdbUsers ?? '');
  const errors = Array.isArray(data.errors) ? data.errors.map(String) : [];
  const summary = `SMB 共享 ${shares.length} · SMB 会话 ${smbSessions.length} · NFS 导出 ${nfsExports.length} · 协议监听 ${listeners.length} · SMB 用户 ${smbUsers.length}`;
  return {
    at: new Date().toISOString(),
    available: true,
    source: meta.source ?? 'sudo SSH 固定只读脚本（testparm/smbstatus/exportfs/ss/pdbedit）',
    channel: 'ssh-privileged-readonly',
    ...(meta.hostId ? { hostId: meta.hostId } : {}),
    summary,
    services,
    shares,
    smbSessions,
    nfsExports,
    listeners,
    smbUsers,
    errors
  };
}

export function buildSharesMonitorSshCommand(): string {
  const script = [
    "const { execFileSync } = require('node:child_process');",
    "function runOutput(cmd, args, timeout = 8000) { try { return { ok: true, stdout: execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { ok: false, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || e) }; } }",
    "function run(cmd, args, timeout = 8000) { const r = runOutput(cmd, args, timeout); return r.stdout || r.stderr || ''; }",
    "const result = { errors: [], services: {} };",
    "for (const name of ['smbd', 'nmbd', 'smb', 'nfs-server']) result.services[name] = run('systemctl', ['is-active', name], 5000).trim();",
    "result.testparm = run('testparm', ['-s'], 10000);",
    "result.smbSessions = run('smbstatus', ['-b'], 10000);",
    "result.nfsExports = run('exportfs', ['-v'], 8000);",
    "result.listeners = run('ss', ['-lntp'], 8000);",
    "result.pdbUsers = run('pdbedit', ['-L'], 8000);",
    "process.stdout.write('@@SHARES_MONITOR_JSON@@' + JSON.stringify(result));"
  ].join('\n');
  return `echo ${JSON.stringify(Buffer.from(script, 'utf8').toString('base64'))} | base64 -d | node -`;
}

let cache: { at: number; data: SharesMonitorSnapshot } | null = null;
const CACHE_TTL_MS = 30_000;

export async function getSharesMonitorSnapshot(force = false): Promise<SharesMonitorSnapshot> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;
  const at = new Date().toISOString();
  try {
    const ssh = await execOnPrivilegedSshHost(buildSharesMonitorSshCommand(), 35_000);
    if (!ssh) {
      return { at, available: false, source: '未配置 sudo/root SSH 主机', channel: 'unavailable', summary: '特权只读共享监控不可用', services: [], shares: [], smbSessions: [], nfsExports: [], listeners: [], smbUsers: [], errors: ['请在终端页配置具备免密 sudo 的 SSH 主机；本功能只执行只读采集命令。'] };
    }
    const marker = '@@SHARES_MONITOR_JSON@@';
    const index = ssh.stdout.indexOf(marker);
    if (index < 0) {
      return { at, available: false, source: `SSH 退出码 ${ssh.code}`, channel: 'unavailable', ...(ssh.hostId ? { hostId: ssh.hostId } : {}), summary: '特权只读共享监控返回格式异常', services: [], shares: [], smbSessions: [], nfsExports: [], listeners: [], smbUsers: [], errors: [ssh.stderr.slice(0, 500) || ssh.stdout.slice(0, 500) || `exit ${ssh.code}`] };
    }
    const payload = JSON.parse(ssh.stdout.slice(index + marker.length)) as unknown;
    const data = normalizeSharesMonitorPayload(payload, { hostId: ssh.hostId });
    cache = { at: Date.now(), data };
    return data;
  } catch (error) {
    return { at, available: false, source: '特权只读共享监控失败', channel: 'unavailable', summary: error instanceof Error ? error.message : String(error), services: [], shares: [], smbSessions: [], nfsExports: [], listeners: [], smbUsers: [], errors: [error instanceof Error ? error.message : String(error)] };
  }
}
