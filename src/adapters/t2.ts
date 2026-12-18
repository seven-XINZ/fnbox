import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA_DIR } from '../config.js';

const run = promisify(execFile);
const ALLOWED = new Set(['df', 'lsblk', 'free', 'uptime', 'ss', 'ip', 'smartctl']);
let lastCpu = cpuTimes();

function cpuTimes(): { idle: number; total: number } {
  const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0] ?? '';
  const nums = line.split(/\s+/).slice(1).map(Number);
  const idle = (nums[3] ?? 0) + (nums[4] ?? 0);
  return { idle, total: nums.reduce((a, b) => a + b, 0) };
}

export async function command(name: string, args: string[], timeout = 8000): Promise<string> {
  if (!ALLOWED.has(name)) throw new Error(`命令不允许：${name}`);
  const { stdout } = await run(name, args, { timeout, maxBuffer: 4 * 1024 * 1024 });
  return stdout;
}

export function cpu(): { usage: number; cores: number } {
  const now = cpuTimes();
  const dt = now.total - lastCpu.total;
  const di = now.idle - lastCpu.idle;
  lastCpu = now;
  return { usage: dt > 0 ? Math.max(0, Math.min(100, (1 - di / dt) * 100)) : 0, cores: os.cpus().length };
}

export function memory(): { total: number; free: number; used: number; percent: number } {
  const info = fs.readFileSync('/proc/meminfo', 'utf8');
  const total = Number(info.match(/MemTotal:\s+(\d+)/)?.[1] ?? 0) * 1024;
  const avail = Number(info.match(/MemAvailable:\s+(\d+)/)?.[1] ?? 0) * 1024;
  return { total, free: avail, used: total - avail, percent: total ? (total - avail) / total * 100 : 0 };
}

export function load(): number[] {
  return os.loadavg();
}

export function uptime(): number { return os.uptime(); }

export function net(): Array<{ name: string; rx: number; tx: number }> {
  const rows: Array<{ name: string; rx: number; tx: number }> = [];
  const text = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2);
  for (const line of text) {
    const [namePart, numsPart] = line.split(':');
    if (!namePart || !numsPart) continue;
    const n = numsPart.trim().split(/\s+/).map(Number);
    rows.push({ name: namePart.trim(), rx: n[0] ?? 0, tx: n[8] ?? 0 });
  }
  return rows;
}

export function netErrors(): Array<{ name: string; errors: number; drops: number; packets: number }> {
  const rows: Array<{ name: string; errors: number; drops: number; packets: number }> = [];
  try {
    const text = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2);
    for (const line of text) {
      const [namePart, numsPart] = line.split(':');
      if (!namePart || !numsPart) continue;
      const n = numsPart.trim().split(/\s+/).map(Number);
      rows.push({ name: namePart.trim(), errors: (n[2] ?? 0) + (n[10] ?? 0), drops: (n[3] ?? 0) + (n[11] ?? 0), packets: (n[1] ?? 0) + (n[9] ?? 0) });
    }
  } catch { /* unavailable */ }
  return rows;
}

export interface NetworkInterfaceRow {
  name: string;
  address: string;
  family: string;
  internal: boolean;
  cidr: string;
}

export function networkInterfaces(): NetworkInterfaceRow[] {
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).map((item) => ({
    name,
    address: item.address,
    family: item.family,
    internal: item.internal,
    cidr: item.cidr ?? '',
  })));
}

export async function disk(): Promise<Array<{ fs: string; size: number; used: number; avail: number; mount: string }>> {
  try {
    const out = await command('df', ['-kP']);
    return out.split('\n').slice(1).filter(Boolean).map((l) => {
      const p = l.trim().split(/\s+/);
      return { fs: p[0] ?? '', size: Number(p[1] ?? 0) * 1024, used: Number(p[2] ?? 0) * 1024, avail: Number(p[3] ?? 0) * 1024, mount: p[5] ?? '' };
    });
  } catch { return []; }
}

export function temp(): number | null {
  for (const p of ['/sys/class/thermal/thermal_zone0/temp', '/sys/class/hwmon/hwmon0/temp1_input']) {
    try {
      const v = Number(fs.readFileSync(p, 'utf8').trim());
      return v > 1000 ? v / 1000 : v;
    } catch { /* next */ }
  }
  return null;
}

export function dockerUsable(): { ok: boolean; reason: string } {
  try {
    fs.accessSync('/var/run/docker.sock', fs.constants.R_OK | fs.constants.W_OK);
    return { ok: true, reason: 'docker socket 可读写' };
  } catch {
    return { ok: false, reason: '当前应用用户无权访问 /var/run/docker.sock；这不是可自助修复项，请使用飞牛原生 Docker 管理或由管理员调整应用权限' };
  }
}



export interface RouteRow { iface: string; destination: string; gateway: string; flags: string }
export function routes(): RouteRow[] {
  try {
    const text = fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1).filter(Boolean);
    return text.map((line) => {
      const p = line.trim().split(/\s+/);
      const hex = (v: string): string => {
        const n = parseInt(v, 16);
        return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255].join('.');
      };
      return { iface: p[0] ?? '', destination: hex(p[1] ?? '0'), gateway: hex(p[2] ?? '0'), flags: p[3] ?? '' };
    }).filter((r) => r.destination !== '0.0.0.0' || r.gateway !== '0.0.0.0');
  } catch { return []; }
}

export function dns(): string[] {
  try {
    const text = fs.readFileSync('/etc/resolv.conf', 'utf8');
    return [...text.matchAll(/^nameserver\s+([^\s#]+)/gm)].map((m) => m[1]!).slice(0, 6);
  } catch { return []; }
}

export interface ProcessRow { pid: number; name: string; cpu: number; mem: number; rss: number; state: string }
export function processes(limit = 15): ProcessRow[] {
  const page = 4096; const clk = 100; const totalMem = memory().total;
  const rows: ProcessRow[] = [];
  let names: string[] = [];
  try { names = fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)); } catch { return []; }
  const uptimeSec = os.uptime();
  for (const pid of names.slice(0, 400)) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').trim().split(' ');
      const comm = (stat[1] ?? '').replace(/[()]/g, '');
      const utime = Number(stat[13] ?? 0); const stime = Number(stat[14] ?? 0);
      const start = Number(stat[21] ?? 0) / clk;
      const elapsed = Math.max(1, uptimeSec - start);
      const rss = Number(stat[23] ?? 0) * page;
      rows.push({ pid: Number(pid), name: comm, cpu: Math.min(999, (utime + stime) / clk / elapsed * 100), mem: totalMem ? rss / totalMem * 100 : 0, rss, state: stat[2] ?? '' });
    } catch { /* process exited */ }
  }
  return rows.sort((a, b) => (b.cpu + b.mem) - (a.cpu + a.mem)).slice(0, limit);
}

export interface BlockRow { name: string; type: string; size: number; mount: string; model: string; rota: boolean }
export async function blockDevices(): Promise<BlockRow[]> {
  try {
    const out = await command('lsblk', ['-J', '-b', '-o', 'NAME,TYPE,SIZE,MOUNTPOINT,MODEL,ROTA']);
    const parsed = JSON.parse(out) as { blockdevices?: Array<Record<string, unknown>> };
    const flat: BlockRow[] = [];
    const walk = (list: Array<Record<string, unknown>>): void => {
      for (const d of list) {
        flat.push({ name: String(d.name ?? ''), type: String(d.type ?? ''), size: Number(d.size ?? 0), mount: String(d.mountpoint ?? ''), model: String(d.model ?? '').trim(), rota: Number(d.rota ?? 0) === 1 });
        if (Array.isArray(d.children)) walk(d.children as Array<Record<string, unknown>>);
      }
    };
    walk(parsed.blockdevices ?? []);
    return flat;
  } catch { return []; }
}

export async function listeningPorts(): Promise<Array<{ address: string; port: number; proto: string; process: string }>> {
  try {
    const out = await command('ss', ['-ltnup']);
    return out.split('\n').slice(1).filter(Boolean).map((line) => {
      const p = line.trim().split(/\s+/);
      const local = p[3] ?? '';
      const idx = local.lastIndexOf(':');
      return { address: local.slice(0, idx), port: Number(local.slice(idx + 1)), proto: p[0] === 'udp' ? 'udp' : 'tcp', process: p.at(-1) ?? '' };
    }).filter((x) => Number.isFinite(x.port) && x.port > 0);
  } catch { return []; }
}


export function appDataUsage(): { path: string; bytes: number } {
  let bytes = 0;
  try {
    for (const ent of fs.readdirSync(DATA_DIR, { withFileTypes: true })) {
      if (ent.isFile()) bytes += fs.statSync(path.join(DATA_DIR, ent.name)).size;
    }
  } catch { /* ignore */ }
  return { path: DATA_DIR, bytes };
}
