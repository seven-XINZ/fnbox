import { execOnPrivilegedSshHost } from './ssh-exec.js';

export interface StorageMonitorSnapshot {
  at: string;
  available: boolean;
  source: string;
  channel: 'ssh-privileged-readonly' | 'unavailable';
  hostId?: string;
  summary: string;
  disks: Array<Record<string, unknown>>;
  smart: Array<Record<string, unknown>>;
  raids: Array<Record<string, unknown>>;
  lvm: Array<Record<string, unknown>>;
  power: Array<Record<string, unknown>>;
  errors: string[];
}

interface RemoteStoragePayload {
  lsblk?: unknown;
  smart?: Array<{ device?: string; type?: string; json?: unknown }>;
  raids?: Array<{ device?: string; detail?: string }>;
  lvm?: { pvs?: string; vgs?: string; lvs?: string };
  power?: Record<string, string>;
  btrfs?: string;
  errors?: string[];
}

function formatBytes(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let size = bytes;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {};
}

function flattenBlockDevices(nodes: unknown, output: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  if (!Array.isArray(nodes)) return output;
  for (const node of nodes) {
    const item = asRecord(node);
    output.push(item);
    if (Array.isArray(item.children)) flattenBlockDevices(item.children, output);
  }
  return output;
}

function parseDelimitedLines(text: string | undefined, columns: string[]): Array<Record<string, string>> {
  if (!text) return [];
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split('|').map((part) => part.trim());
    const row: Record<string, string> = {};
    columns.forEach((column, index) => { row[column] = parts[index] ?? ''; });
    return row;
  }).filter((row) => Object.values(row).some(Boolean));
}

function parseRaidDetail(device: string, detail: string): Record<string, unknown> {
  const pick = (pattern: RegExp): string => detail.match(pattern)?.[1]?.trim() ?? '';
  return {
    设备: device,
    级别: pick(/Raid Level\s*:\s*(.+)/i),
    状态: pick(/State\s*:\s*(.+)/i),
    容量: pick(/Array Size\s*:\s*([\d.]+\s*[KMGTP]B)/i),
    成员: pick(/Raid Devices\s*:\s*(\d+)/i),
    UUID: pick(/Array UUID\s*:\s*(\S+)/i),
    详情: detail.split('\n').filter((line) => /State|Raid Level|Array Size|Total Devices|Active Devices|Working Devices|Failed Devices|UUID/i.test(line)).map((line) => line.trim()).join('；').slice(0, 500)
  };
}

function parsePower(power: Record<string, string> | undefined): Array<Record<string, unknown>> {
  if (!power) return [];
  const rows: Array<Record<string, unknown>> = [];
  if (power.boot?.trim()) rows.push({ 项目: '最近启动时间', 值: power.boot.trim(), 说明: 'uptime -s' });
  if (power.uptime?.trim()) rows.push({ 项目: '当前运行时长', 值: power.uptime.trim().replace(/\s+/g, ' '), 说明: 'uptime' });
  if (power.system?.trim()) rows.push({ 项目: 'systemd 运行状态', 值: power.system.trim(), 说明: 'is-system-running' });
  if (power.who?.trim()) rows.push({ 项目: '系统启动记录', 值: power.who.trim().replace(/\s+/g, ' '), 说明: 'who -b' });
  const lastLines = (power.last ?? '').split('\n').map((line) => line.trim()).filter((line) => /reboot|shutdown/i.test(line)).slice(0, 8);
  for (const line of lastLines) rows.push({ 项目: '重启/关机记录', 值: line.slice(0, 220), 说明: 'last -x' });
  return rows;
}

export function normalizeStorageMonitorPayload(payload: unknown, meta: { hostId?: string; source?: string } = {}): StorageMonitorSnapshot {
  const data = asRecord(payload) as RemoteStoragePayload;
  const lsblk = asRecord(data.lsblk);
  const disks = flattenBlockDevices(lsblk.blockdevices).map((item) => ({
    设备: String(item.name ?? ''),
    类型: String(item.type ?? ''),
    容量: formatBytes(item.size),
    挂载: String(item.mountpoint ?? item.mount ?? ''),
    型号: String(item.model ?? ''),
    旋转: item.rota === true ? 'HDD' : item.rota === false ? 'SSD' : '—',
    序列号: String(item.serial ?? ''),
    状态: String(item.state ?? ''),
    文件系统: String(item.fstype ?? '')
  })).filter((row) => row.设备);

  const smart = (Array.isArray(data.smart) ? data.smart : []).map((entry) => {
    const json = asRecord(entry.json);
    const health = asRecord(json.smart_status);
    const temperature = asRecord(json.temperature);
    const powerOn = asRecord(json.power_on_time);
    const device = asRecord(json.device);
    const passed = health.passed === true;
    return {
      设备: String(entry.device ?? device.name ?? ''),
      型号: String(json.model_name ?? device.model ?? ''),
      序列号: String(json.serial_number ?? ''),
      健康: passed ? '通过' : health.passed === false ? '异常' : '未知',
      温度: temperature.current != null ? `${temperature.current}℃` : '—',
      通电小时: powerOn.hours != null ? String(powerOn.hours) : '—',
      状态: String(json.smartctl?.status ?? (passed ? 'OK' : 'UNKNOWN')),
      来源: 'smartctl 只读'
    };
  }).filter((row) => row.设备);

  const raids = (Array.isArray(data.raids) ? data.raids : []).map((entry) => parseRaidDetail(String(entry.device ?? ''), String(entry.detail ?? ''))).filter((row) => row.设备);
  const lvm = [
    ...parseDelimitedLines(data.lvm?.pvs, ['物理卷', '卷组', '物理卷大小', '剩余空间']).map((row) => ({ 类型: 'PV', ...row })),
    ...parseDelimitedLines(data.lvm?.vgs, ['卷组', '卷组大小', '剩余空间', '逻辑卷数']).map((row) => ({ 类型: 'VG', ...row })),
    ...parseDelimitedLines(data.lvm?.lvs, ['逻辑卷', '卷组', '逻辑卷大小', '段数']).map((row) => ({ 类型: 'LV', ...row }))
  ];
  const power = parsePower(data.power);
  const errors = Array.isArray(data.errors) ? data.errors.map(String) : [];
  const smartErrors = smart.length ? [] : ['未取得 SMART 数据；可能是设备不支持、权限不足或 smartctl 扫描为空。'];
  const summary = `磁盘 ${disks.length} · SMART ${smart.length} · RAID ${raids.length} · LVM ${lvm.length} · 电源记录 ${power.length}`;

  return {
    at: new Date().toISOString(),
    available: true,
    source: meta.source ?? 'sudo SSH 固定只读脚本（lsblk/smartctl/mdadm/LVM/last）',
    channel: 'ssh-privileged-readonly',
    ...(meta.hostId ? { hostId: meta.hostId } : {}),
    summary,
    disks,
    smart,
    raids,
    lvm,
    power,
    errors: [...errors, ...smartErrors]
  };
}

export function buildStorageMonitorSshCommand(): string {
  const script = [
    "const { execFileSync } = require('node:child_process');",
    "function runOutput(cmd, args, timeout = 8000) { try { return { ok: true, stdout: execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { ok: false, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || e) }; } }",
    "function run(cmd, args, timeout = 8000) { const r = runOutput(cmd, args, timeout); return r.stdout || r.stderr || ''; }",
    "function json(cmd, args, timeout = 10000) { const r = runOutput(cmd, args, timeout); try { return JSON.parse(r.stdout); } catch (e) { return { __error: r.stderr || r.stdout || String(e.message) }; } }",
    "const result = { errors: [] };",
    "result.lsblk = json('lsblk', ['-J', '-o', 'NAME,TYPE,SIZE,MOUNTPOINT,MODEL,ROTA,SERIAL,STATE,FSTYPE,UUID'], 10000);",
    "const scan = run('smartctl', ['--scan'], 8000);",
    "const devices = [];",
    "for (const line of scan.split(/\\n/)) { const m = line.match(/^(\\/dev\\/\\S+)\\s+-d\\s+(\\S+)/); if (m) devices.push({ device: m[1], type: m[2] }); }",
    "result.smart = devices.map((d) => ({ device: d.device, type: d.type, json: json('smartctl', ['-H', '-A', '-j', d.device], 12000) }));",
    "const mdScan = run('mdadm', ['--detail', '--scan'], 8000);",
    "const mdDevices = Array.from(mdScan.matchAll(/^ARRAY\\s+(\\/dev\\/\\S+)/gm)).map((m) => m[1]);",
    "result.raids = mdDevices.map((device) => ({ device, detail: run('mdadm', ['--detail', device], 8000) }));",
    "result.lvm = { pvs: run('pvs', ['--noheadings', '--units', 'b', '--separator', '|', '-o', 'pv_name,vg_name,pv_size,pv_free'], 8000), vgs: run('vgs', ['--noheadings', '--units', 'b', '--separator', '|', '-o', 'vg_name,vg_size,vg_free,lv_count'], 8000), lvs: run('lvs', ['--noheadings', '--units', 'b', '--separator', '|', '-o', 'lv_name,vg_name,lv_size,seg_count'], 8000) };",
    "result.btrfs = run('btrfs', ['filesystem', 'show'], 8000);",
    "result.power = { boot: run('uptime', ['-s'], 5000), uptime: run('uptime', [], 5000), who: run('who', ['-b'], 5000), last: run('last', ['-x', '-n', '8', 'reboot', 'shutdown'], 5000), system: run('systemctl', ['is-system-running'], 5000) };",
    "process.stdout.write('@@STORAGE_MONITOR_JSON@@' + JSON.stringify(result));"
  ].join('\n');
  return `echo ${JSON.stringify(Buffer.from(script, 'utf8').toString('base64'))} | base64 -d | node -`;
}

let cache: { at: number; data: StorageMonitorSnapshot } | null = null;
const CACHE_TTL_MS = 30_000;

export async function getStorageMonitorSnapshot(force = false): Promise<StorageMonitorSnapshot> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;
  const at = new Date().toISOString();
  try {
    const ssh = await execOnPrivilegedSshHost(buildStorageMonitorSshCommand(), 35_000);
    if (!ssh) {
      return {
        at, available: false, source: '未配置 sudo/root SSH 主机', channel: 'unavailable',
        summary: '特权只读存储监控不可用', disks: [], smart: [], raids: [], lvm: [], power: [],
        errors: ['请在终端页配置具备免密 sudo 的 SSH 主机；本功能只执行只读采集命令。']
      };
    }
    const marker = '@@STORAGE_MONITOR_JSON@@';
    const index = ssh.stdout.indexOf(marker);
    if (index < 0) {
      return {
        at, available: false, source: `SSH 退出码 ${ssh.code}`, channel: 'unavailable', hostId: ssh.hostId,
        summary: '特权只读存储监控返回格式异常', disks: [], smart: [], raids: [], lvm: [], power: [],
        errors: [ssh.stderr.slice(0, 500) || ssh.stdout.slice(0, 500) || `exit ${ssh.code}`]
      };
    }
    const payload = JSON.parse(ssh.stdout.slice(index + marker.length)) as unknown;
    const data = normalizeStorageMonitorPayload(payload, { hostId: ssh.hostId });
    cache = { at: Date.now(), data };
    return data;
  } catch (error) {
    return {
      at, available: false, source: '特权只读存储监控失败', channel: 'unavailable',
      summary: error instanceof Error ? error.message : String(error), disks: [], smart: [], raids: [], lvm: [], power: [],
      errors: [error instanceof Error ? error.message : String(error)]
    };
  }
}
