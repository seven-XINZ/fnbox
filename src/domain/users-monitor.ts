import { execOnPrivilegedSshHost } from './ssh-exec.js';

export interface UsersMonitorSnapshot {
  at: string;
  available: boolean;
  source: string;
  channel: 'ssh-privileged-readonly' | 'unavailable';
  hostId?: string;
  summary: string;
  users: Array<Record<string, unknown>>;
  groups: Array<Record<string, unknown>>;
  sessions: Array<Record<string, unknown>>;
  smbUsers: Array<Record<string, unknown>>;
  privilegedGroups: Array<Record<string, unknown>>;
  sudoRules: Array<Record<string, unknown>>;
  errors: string[];
}

interface RemoteUsersPayload {
  passwd?: string;
  group?: string;
  last?: string;
  pdbUsers?: string;
  sudoGroup?: string;
  wheelGroup?: string;
  sudoersMain?: string;
  sudoersD?: string;
  passwdStatus?: Record<string, string>;
  errors?: string[];
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {};
}

function parsePasswd(text: string, status: Record<string, string>): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const parts = line.split(':');
    if (parts.length < 7) continue;
    const name = parts[0] ?? '';
    const uid = parts[2] ?? '';
    const gid = parts[3] ?? '';
    const gecos = parts[4] ?? '';
    const home = parts[5] ?? '';
    const shell = parts[6] ?? '';
    const uidNumber = Number(uid);
    const kind = name === 'root' ? 'root' : uidNumber >= 1000 && uidNumber < 60000 ? '登录账号' : '系统账号';
    rows.push({
      用户名: name,
      UID: uid,
      GID: gid,
      类型: kind,
      备注: gecos,
      家目录: home,
      Shell: shell,
      密码状态: status[name] ?? '未采集'
    });
  }
  return rows;
}

function parseGroup(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const parts = line.split(':');
    if (parts.length < 4) continue;
    rows.push({ 组名: parts[0] ?? '', GID: parts[2] ?? '', 成员: parts[3] ?? '' });
  }
  return rows;
}

function parseLast(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || /^(wtmp begins|reboot\s+system boot)/.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 5) continue;
    const dashIndex = parts.indexOf('-');
    const stillIndex = parts.indexOf('still');
    const dateEnd = dashIndex >= 0 ? dashIndex : stillIndex >= 0 ? stillIndex : Math.min(parts.length, 7);
    const loginTime = parts.slice(3, dateEnd).join(' ');
    const logoutOrDuration = dashIndex >= 0
      ? parts.slice(dashIndex + 1).join(' ')
      : stillIndex >= 0 ? parts.slice(stillIndex).join(' ') : '';
    rows.push({
      用户: parts[0],
      终端: parts[1],
      来源: parts[2],
      登录时间: loginTime,
      '退出/时长': logoutOrDuration.slice(0, 120)
    });
  }
  return rows.slice(0, 20);
}

function parsePdbUsers(text: string): Array<Record<string, unknown>> {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split(':');
    return { 用户名: parts[0] ?? '', UID: parts[1] ?? '', 全名: parts[2] ?? '' };
  }).filter((row) => row.用户名);
}

function parsePrivilegedGroups(sudo: string, wheel: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const [name, text] of [['sudo', sudo], ['wheel', wheel]] as const) {
    const line = text.split('\n').map((item) => item.trim()).find(Boolean);
    if (!line) continue;
    const parts = line.split(':');
    rows.push({ 组名: name, GID: parts[2] ?? '', 成员: parts[3] ?? '' });
  }
  return rows;
}

function parseSudoRules(main: string, directory: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const [source, text] of [['/etc/sudoers', main], ['/etc/sudoers.d', directory]] as const) {
    let file: string = source;
    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim();
      if (line.startsWith('### ')) {
        file = line.slice(4).trim();
        continue;
      }
      if (!line || line.startsWith('#') || !/ALL\s*=/.test(line)) continue;
      rows.push({ 来源: file, 规则: line.slice(0, 300) });
    }
  }
  return rows;
}

export function normalizeUsersMonitorPayload(payload: unknown, meta: { hostId?: string; source?: string } = {}): UsersMonitorSnapshot {
  const data = asRecord(payload) as RemoteUsersPayload;
  const users = parsePasswd(data.passwd ?? '', data.passwdStatus ?? {});
  const groups = parseGroup(data.group ?? '');
  const sessions = parseLast(data.last ?? '');
  const smbUsers = parsePdbUsers(data.pdbUsers ?? '');
  const privilegedGroups = parsePrivilegedGroups(data.sudoGroup ?? '', data.wheelGroup ?? '');
  const sudoRules = parseSudoRules(data.sudoersMain ?? '', data.sudoersD ?? '');
  const errors = Array.isArray(data.errors) ? data.errors.map(String) : [];
  const humanCount = users.filter((row) => row.类型 === '登录账号').length;
  const summary = `登录账号 ${humanCount} · 本地用户 ${users.length} · 用户组 ${groups.length} · 最近会话 ${sessions.length} · SMB 用户 ${smbUsers.length}`;
  return {
    at: new Date().toISOString(),
    available: true,
    source: meta.source ?? 'sudo SSH 固定只读脚本（getent/passwd -S/last/pdbedit）',
    channel: 'ssh-privileged-readonly',
    ...(meta.hostId ? { hostId: meta.hostId } : {}),
    summary,
    users,
    groups,
    sessions,
    smbUsers,
    privilegedGroups,
    sudoRules,
    errors
  };
}

export function buildUsersMonitorSshCommand(): string {
  const script = [
    "const { execFileSync } = require('node:child_process');",
    "function runOutput(cmd, args, timeout = 8000) { try { return { ok: true, stdout: execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { ok: false, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || e) }; } }",
    "function run(cmd, args, timeout = 8000) { const r = runOutput(cmd, args, timeout); return r.stdout || r.stderr || ''; }",
    "const result = { errors: [], passwdStatus: {} };",
    "result.passwd = run('getent', ['passwd'], 8000);",
    "result.group = run('getent', ['group'], 8000);",
    "result.last = run('last', ['-x', '-n', '20'], 8000);",
    "result.pdbUsers = run('pdbedit', ['-L'], 8000);",
    "result.sudoGroup = run('getent', ['group', 'sudo'], 5000);",
    "result.wheelGroup = run('getent', ['group', 'wheel'], 5000);",
    "result.sudoersMain = run('cat', ['/etc/sudoers'], 5000);",
    "result.sudoersD = run('sh', ['-c', 'for f in /etc/sudoers.d/*; do if [ -f \"$f\" ]; then echo \"### $f\"; cat \"$f\"; fi; done'], 8000);",
    "for (const line of result.passwd.split('\\n')) { const p = line.split(':'); if (p.length >= 7 && (p[0] === 'root' || Number(p[2]) >= 1000)) result.passwdStatus[p[0]] = run('passwd', ['-S', p[0]], 5000).trim(); }",
    "process.stdout.write('@@USERS_MONITOR_JSON@@' + JSON.stringify(result));"
  ].join('\n');
  return `echo ${JSON.stringify(Buffer.from(script, 'utf8').toString('base64'))} | base64 -d | node -`;
}

let cache: { at: number; data: UsersMonitorSnapshot } | null = null;
const CACHE_TTL_MS = 30_000;

export async function getUsersMonitorSnapshot(force = false): Promise<UsersMonitorSnapshot> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;
  const at = new Date().toISOString();
  try {
    const ssh = await execOnPrivilegedSshHost(buildUsersMonitorSshCommand(), 35_000);
    if (!ssh) {
      return { at, available: false, source: '未配置 sudo/root SSH 主机', channel: 'unavailable', summary: '特权只读用户监控不可用', users: [], groups: [], sessions: [], smbUsers: [], privilegedGroups: [], sudoRules: [], errors: ['请在终端页配置具备免密 sudo 的 SSH 主机；本功能只执行只读采集命令。'] };
    }
    const marker = '@@USERS_MONITOR_JSON@@';
    const index = ssh.stdout.indexOf(marker);
    if (index < 0) {
      return { at, available: false, source: `SSH 退出码 ${ssh.code}`, channel: 'unavailable', ...(ssh.hostId ? { hostId: ssh.hostId } : {}), summary: '特权只读用户监控返回格式异常', users: [], groups: [], sessions: [], smbUsers: [], privilegedGroups: [], sudoRules: [], errors: [ssh.stderr.slice(0, 500) || ssh.stdout.slice(0, 500) || `exit ${ssh.code}`] };
    }
    const payload = JSON.parse(ssh.stdout.slice(index + marker.length)) as unknown;
    const data = normalizeUsersMonitorPayload(payload, { hostId: ssh.hostId });
    cache = { at: Date.now(), data };
    return data;
  } catch (error) {
    return { at, available: false, source: '特权只读用户监控失败', channel: 'unavailable', summary: error instanceof Error ? error.message : String(error), users: [], groups: [], sessions: [], smbUsers: [], privilegedGroups: [], sudoRules: [], errors: [error instanceof Error ? error.message : String(error)] };
  }
}
