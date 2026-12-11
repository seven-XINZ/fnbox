import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from '../config.js';

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

export function dataPath(...parts: string[]): string {
  return path.join(DATA_DIR, ...parts);
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(file: string, value: unknown): void {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

export function appendJsonl(file: string, value: unknown): void {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 });
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function audit(actor: string, action: string, target: string, detail: unknown, extra: Record<string, unknown> = {}): void {
  const file = dataPath('audit', `${today()}.jsonl`);
  let prevHash = 'GENESIS';
  try {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    const last = lines.at(-1);
    if (last) prevHash = String((JSON.parse(last) as { hash?: string }).hash ?? 'GENESIS');
  } catch { /* first entry */ }
  const ts = new Date().toISOString();
  const base = { ts, actor, action, target, detail, deviceUser: actor, ...extra, prevHash };
  const hash = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex');
  appendJsonl(file, { ...base, hash });
}

export function change(actor: string, target: string, before: unknown, after: unknown, planId: string): void {
  appendJsonl(dataPath('changes', `${today()}.jsonl`), {
    ts: new Date().toISOString(), actor, target, before, after, planId,
  });
}

export function event(kind: string, message: string, data: Record<string, unknown> = {}): void {
  appendJsonl(dataPath('events', `${today()}.jsonl`), {
    ts: new Date().toISOString(), kind, message, ...data,
  });
}

export function readJsonl<T>(file: string, limit = 200): T[] {
  try {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).map((x) => JSON.parse(x) as T);
  } catch {
    return [];
  }
}

export function listJsonlFiles(prefix: string): string[] {
  try {
    return fs.readdirSync(dataPath(prefix)).filter((x) => x.endsWith('.jsonl')).sort();
  } catch {
    return [];
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
