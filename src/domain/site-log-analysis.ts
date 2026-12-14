export type SiteLogFileLike = {
  path: string;
  kind: 'access' | 'error' | 'other';
  content: string;
  bytes: number;
};

export type SiteLogSummary = {
  totalLines: number;
  accessLines: number;
  errorLines: number;
  otherLines: number;
  status4xx: number;
  status5xx: number;
  statusCounts: Record<string, number>;
  topStatuses: Array<{ status: string; count: number }>;
  errorLevelCounts: Record<string, number>;
  recentErrors: string[];
  hasErrors: boolean;
};

const MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

export function parseLogTimestamp(line: string): number | null {
  const access = line.match(/\[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})\s+([+-]\d{4})\]/);
  if (access && access[1] && access[2] && access[3] && access[4] && access[5] && access[6] && access[7]) {
    const day = access[1];
    const monthName = access[2];
    const year = access[3];
    const hour = access[4];
    const minute = access[5];
    const second = access[6];
    const offset = access[7];
    const month = MONTHS[monthName];
    if (month === undefined) return null;
    const sign = offset.startsWith('-') ? -1 : 1;
    const offsetMinutes = Number(offset.slice(1, 3)) * 60 + Number(offset.slice(3, 5));
    const utc = Date.UTC(Number(year), month, Number(day), Number(hour), Number(minute), Number(second))
      - sign * offsetMinutes * 60_000;
    return Number.isFinite(utc) ? utc : null;
  }

  const error = line.match(/^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (error) {
    const [, year, month, day, hour, minute, second] = error;
    const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
    return Number.isFinite(utc) ? utc : null;
  }

  return null;
}

export function filterLogContentSince(content: string, sinceMs: number): string {
  const lines = content.split(/\r?\n/);
  let currentTimestamp: number | null = null;
  const kept: string[] = [];

  for (const line of lines) {
    const timestamp = parseLogTimestamp(line);
    if (timestamp !== null) currentTimestamp = timestamp;
    if (currentTimestamp !== null && currentTimestamp >= sinceMs) kept.push(line);
  }

  return kept.join('\n');
}

export function filterSiteLogsSince<T extends SiteLogFileLike>(logs: T[], sinceIso: string): T[] {
  const sinceMs = Date.parse(sinceIso);
  if (!Number.isFinite(sinceMs)) return logs;

  return logs
    .map((log) => {
      const content = filterLogContentSince(log.content, sinceMs);
      return { ...log, content, bytes: Buffer.byteLength(content, 'utf8') };
    })
    .filter((log) => log.content.trim().length > 0);
}

function countStatus(line: string): string | null {
  const quoted = line.match(/"(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|CONNECT|TRACE)[^"]*"\s+(\d{3})(?:\s+\d+|-)?/i);
  if (quoted?.[1]) return quoted[1];
  const fallback = line.match(/\s(\d{3})\s+(?:\d+|-)\s/);
  return fallback?.[1] ?? null;
}

function countErrorLevel(line: string): string | null {
  const match = line.match(/\[(emerg|alert|crit|error|warn|notice|info|debug)\]/i);
  return match?.[1]?.toLowerCase() ?? null;
}

export function summarizeSiteLogs(logs: SiteLogFileLike[]): SiteLogSummary {
  const statusCounts: Record<string, number> = {};
  const errorLevelCounts: Record<string, number> = {};
  const recentErrors: string[] = [];
  let totalLines = 0;
  let accessLines = 0;
  let errorLines = 0;
  let otherLines = 0;
  let status4xx = 0;
  let status5xx = 0;

  for (const log of logs) {
    const lines = log.content.split(/\r?\n/).filter((line) => line.trim().length > 0);
    totalLines += lines.length;

    for (const line of lines) {
      if (log.kind === 'access') {
        accessLines += 1;
        const status = countStatus(line);
        if (status) {
          statusCounts[status] = (statusCounts[status] ?? 0) + 1;
          if (status.startsWith('4')) status4xx += 1;
          if (status.startsWith('5')) status5xx += 1;
          if (status.startsWith('4') || status.startsWith('5')) {
            recentErrors.push(line.trim().slice(0, 240));
          }
        }
      } else if (log.kind === 'error') {
        errorLines += 1;
        const level = countErrorLevel(line);
        if (level) errorLevelCounts[level] = (errorLevelCounts[level] ?? 0) + 1;
        if (level === 'emerg' || level === 'alert' || level === 'crit' || level === 'error') {
          recentErrors.push(line.trim().slice(0, 240));
        }
      } else {
        otherLines += 1;
      }
    }
  }

  const topStatuses = Object.entries(statusCounts)
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status))
    .slice(0, 8);

  return {
    totalLines,
    accessLines,
    errorLines,
    otherLines,
    status4xx,
    status5xx,
    statusCounts,
    topStatuses,
    errorLevelCounts,
    recentErrors: recentErrors.slice(-8).reverse(),
    hasErrors: errorLines > 0 || status4xx > 0 || status5xx > 0,
  };
}
