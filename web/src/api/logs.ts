import { api } from './client';

export type LogSource = 'events' | 'audit' | 'changes';
export type LogRow = Record<string, unknown>;

export interface LogQuery {
  from?: string;
  to?: string;
  limit?: number;
}

export function fetchLogs(source: LogSource, q = '', query: LogQuery = {}): Promise<LogRow[]> {
  const params = new URLSearchParams({ source });
  if (q.trim()) params.set('q', q.trim().slice(0, 200));
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.limit) params.set('limit', String(query.limit));
  return api<LogRow[]>(`/api/v1/logs/search?${params.toString()}`);
}

export function exportAuditLogs(): Promise<LogRow[]> {
  return api<LogRow[]>('/api/v1/audit/export');
}
