import fs from 'node:fs';
import path from 'node:path';
import { dataPath, appendJsonl, readJson } from './store.js';
import { cpu, memory, load, net, temp, appDataUsage } from '../adapters/t2.js';

export interface Sample {
  ts: string;
  cpu: number;
  mem: number;
  load1: number;
  temp: number | null;
  rx: number;
  tx: number;
  dataBytes: number;
}
const METRICS_DIR = dataPath('metrics');
const LEGACY = dataPath('metrics.json');
const MAX_MEMORY = 1440;
let samples: Sample[] = [];
let timer: NodeJS.Timeout | null = null;

function dayFile(day: string): string { return path.join(METRICS_DIR, `${day}.jsonl`); }

function loadRecent(days = 2): Sample[] {
  try {
    const files = fs.readdirSync(METRICS_DIR).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x)).sort().slice(-days);
    const rows: Sample[] = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(METRICS_DIR, f), 'utf8').trim();
      if (!text) continue;
      for (const line of text.split('\n')) { try { rows.push(JSON.parse(line) as Sample); } catch { /* skip bad line */ } }
    }
    return rows.slice(-MAX_MEMORY);
  } catch { return []; }
}

function migrateLegacy(): void {
  if (samples.length) return;
  const old = readJson<Sample[]>(LEGACY, []);
  if (!old.length) return;
  samples = old.slice(-MAX_MEMORY);
  for (const s of samples) appendJsonl(dayFile(s.ts.slice(0, 10)), s);
}

function prune(): void {
  try {
    const keepDays = 8;
    const cutoff = Date.now() - keepDays * 86400_000;
    for (const f of fs.readdirSync(METRICS_DIR)) {
      const m = f.match(/^(\d{4}-\d{2}-\d{2})\.jsonl$/); if (!m) continue;
      if (Date.parse(`${m[1]}T00:00:00Z`) < cutoff) { try { fs.unlinkSync(path.join(METRICS_DIR, f)); } catch { /* ignore */ } }
    }
  } catch { /* ignore */ }
}

export function collect(): Sample {
  const n = net().filter((x) => !/^(lo|veth|br-|docker|virbr|tun|tap|wg|zt)/.test(x.name));
  const rx = n.reduce((a, x) => a + x.rx, 0);
  const tx = n.reduce((a, x) => a + x.tx, 0);
  const s: Sample = {
    ts: new Date().toISOString(), cpu: cpu().usage, mem: memory().percent,
    load1: load()[0] ?? 0, temp: temp(), rx, tx, dataBytes: appDataUsage().bytes,
  };
  samples.push(s);
  if (samples.length > MAX_MEMORY) samples = samples.slice(-MAX_MEMORY);
  appendJsonl(dayFile(s.ts.slice(0, 10)), s);
  return s;
}

export function startCollector(intervalMs: number): void {
  if (timer) return;
  samples = loadRecent(2);
  migrateLegacy();
  prune();
  collect();
  timer = setInterval(() => { try { collect(); } catch { /* next */ } }, intervalMs);
  timer.unref();
}

export function recent(range: string): Sample[] {
  const ms = range === '7d' ? 7 * 86400_000 : range === '24h' ? 86400_000 : 3600_000;
  const cutoff = Date.now() - ms;
  if (ms > 86400_000 || !samples.length) {
    const days = ms >= 7 * 86400_000 ? 8 : 2;
    return loadRecent(days).filter((x) => Date.parse(x.ts) >= cutoff);
  }
  return samples.filter((x) => Date.parse(x.ts) >= cutoff);
}

export function summary(): Sample | null { return samples.at(-1) ?? null; }
