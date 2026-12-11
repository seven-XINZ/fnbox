import { api } from './client';

export type LogSource = 'events' | 'audit' | 'changes';
export type LogRow = Record<string, unknown>;

export function fetchLogs(source: LogSource, q = ''): Promise<LogRow[]> {
  const params = new URLSearchParams({ source });
  if (q.trim()) params.set('q', q.trim());
  return api<LogRow[]>(`/api/v1/logs/search?${params.toString()}`);
}

export function exportAuditLogs(): Promise<LogRow[]> {
  return api<LogRow[]>('/api/v1/audit/export');
}
