import net from 'node:net';

export type AccessLogDecision = 'allow' | 'deny' | 'unknown';

export interface ParsedAccessLogEntry {
  ts: string | null;
  ip: string;
  decision: AccessLogDecision;
  source: string;
  detail: string;
}

const MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

function parseNginxTimestamp(line: string): string | null {
  const match = line.match(/\[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\s+([+-]\d{4}))?\]/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = MONTHS[match[2] ?? ''];
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month === undefined || !Number.isFinite(day)) return null;
  const date = new Date(Date.UTC(year, month, day, hour, minute, second));
  const offset = match[7];
  if (offset) {
    const sign = offset.startsWith('-') ? -1 : 1;
    const hours = Number(offset.slice(1, 3));
    const minutes = Number(offset.slice(3, 5));
    date.setUTCMinutes(date.getUTCMinutes() - sign * (hours * 60 + minutes));
  }
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseSyslogTimestamp(line: string, now: Date): string | null {
  const match = line.match(/^([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!match) return null;
  const month = MONTHS[match[1] ?? ''];
  const day = Number(match[2]);
  const hour = Number(match[3]);
  const minute = Number(match[4]);
  const second = Number(match[5]);
  if (month === undefined) return null;
  const date = new Date(now.getFullYear(), month, day, hour, minute, second);
  if (date.getTime() - now.getTime() > 24 * 60 * 60 * 1000) date.setFullYear(now.getFullYear() - 1);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseIsoTimestamp(line: string): string | null {
  const match = line.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/);
  if (!match) return null;
  const time = Date.parse(match[0]);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

export function extractFirstIp(line: string): string | null {
  const pattern = /\b(?:\d{1,3}\.){3}\d{1,3}\b|[0-9a-fA-F:]{2,45}/g;
  for (const candidate of line.match(pattern) ?? []) {
    if (net.isIP(candidate)) return candidate.replace(/^::ffff:/, '');
  }
  return null;
}

function decisionFromLine(line: string): AccessLogDecision {
  if (/\b(deny|denied|blocked|rejected|forbidden)\b|\b403\b|拒绝|拦截/i.test(line)) return 'deny';
  if (/\b(allow|allowed|accepted|permitted)\b|放行/i.test(line)) return 'allow';
  return 'unknown';
}

export function parseAccessLogLine(line: string, source: string, now: Date = new Date()): ParsedAccessLogEntry | null {
  const ip = extractFirstIp(line);
  if (!ip) return null;
  const ts = parseIsoTimestamp(line) ?? parseNginxTimestamp(line) ?? parseSyslogTimestamp(line, now);
  return {
    ts,
    ip,
    decision: decisionFromLine(line),
    source,
    detail: line.slice(0, 240),
  };
}

export function parseAccessLogText(text: string, source: string, limit = 2000): ParsedAccessLogEntry[] {
  const seen = new Set<string>();
  const entries: ParsedAccessLogEntry[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const entry = parseAccessLogLine(line, source);
    if (!entry) continue;
    const key = `${entry.ip}|${entry.ts ?? ''}|${entry.decision}|${entry.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
    if (entries.length >= limit) break;
  }
  return entries;
}
