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

const SENSITIVE_AUDIT_KEYS = new Set([
  'password', 'passwd', 'secret', 'token', 'apikey', 'api_key', 'authorization',
  'privatekey', 'private_key', 'cookie', 'session', 'csrf', 'credential', 'sealed',
]);
const SENSITIVE_AUDIT_KEY_PATTERN = /(password|passwd|secret|token|apikey|privatekey|authorization|cookie|csrf|credential)$/i;
const SENSITIVE_AUDIT_VALUE_PATTERNS = [
  /^v1:[A-Za-z0-9:_-]+$/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

export function redactAuditValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[REDACTED]';
  if (Array.isArray(value)) return value.map((item) => redactAuditValue(item, depth + 1));
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const normalizedKey = key.toLowerCase();
      if (SENSITIVE_AUDIT_KEYS.has(normalizedKey) || SENSITIVE_AUDIT_KEY_PATTERN.test(normalizedKey)) {
        result[key] = '[REDACTED]';
      } else {
        result[key] = redactAuditValue(item, depth + 1);
      }
    }
    return result;
  }
  if (typeof value === 'string' && SENSITIVE_AUDIT_VALUE_PATTERNS.some((pattern) => pattern.test(value.trim()))) {
    return '[REDACTED]';
  }
  return value;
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
  const safeDetail = redactAuditValue(detail);
  const safeExtra = redactAuditValue(extra) as Record<string, unknown>;
  const base = { ts, actor, action, target, detail: safeDetail, deviceUser: actor, ...safeExtra, prevHash };
  const hash = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex');
  appendJsonl(file, { ...base, hash });
}

export function securityEvent(actor: string, action: string, target: string, detail: unknown, extra: Record<string, unknown> = {}): void {
  const safeDetail = redactAuditValue(detail);
  const safeExtra = redactAuditValue(extra) as Record<string, unknown>;
  appendJsonl(dataPath('security', `${today()}.jsonl`), {
    ts: new Date().toISOString(),
    actor,
    action,
    target,
    detail: safeDetail,
    deviceUser: actor,
    ...safeExtra,
  });
}

export interface AuditChainVerification {
  ok: boolean;
  files: number;
  entries: number;
  brokenAt?: string;
  reason?: string;
}

export function verifyAuditChain(): AuditChainVerification {
  const files = listJsonlFiles('audit').sort();
  let entries = 0;
  for (const file of files) {
    const rows = readJsonl<Record<string, unknown>>(dataPath('audit', file), 100000);
    let prevHash = 'GENESIS';
    for (const row of rows) {
      entries += 1;
      const expectedHash = String(row.hash ?? '');
      const { hash: _hash, ...base } = row;
      const recomputed = crypto.createHash('sha256').update(JSON.stringify({ ...base, prevHash })).digest('hex');
      if (row.prevHash !== prevHash || expectedHash !== recomputed) {
        return { ok: false, files: files.length, entries, brokenAt: file, reason: 'audit hash chain mismatch' };
      }
      prevHash = expectedHash;
    }
  }
  return { ok: true, files: files.length, entries };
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
