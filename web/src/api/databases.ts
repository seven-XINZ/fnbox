import { api } from './client';

export type DatabaseEngine = 'mysql' | 'mariadb' | 'postgres' | 'redis' | 'mongodb' | 'unknown';

export interface DatabasePort {
  host?: string;
  container: string;
  protocol: string;
}

export interface DatabaseInstance {
  id: string;
  name: string;
  image: string;
  engine: DatabaseEngine;
  version: string;
  state: string;
  status: string;
  running: boolean;
  ports: DatabasePort[];
  envKeys: string[];
  credentials: { user?: string; database?: string; hasPassword: boolean };
  labels: Record<string, string>;
  createdAt?: string;
}

export interface DatabaseQueryResult {
  engine: DatabaseEngine;
  exitCode: number;
  output: string;
  truncated: boolean;
  durationMs: number;
  write: boolean;
}

export function fetchDatabases(signal?: AbortSignal): Promise<DatabaseInstance[]> {
  return api<DatabaseInstance[]>('/api/v1/databases', { signal });
}

export function runDatabaseQuery(
  id: string,
  input: { query: string; database?: string; confirm?: 'APPLY'; timeout?: number },
  signal?: AbortSignal,
): Promise<DatabaseQueryResult> {
  return api<DatabaseQueryResult>(`/api/v1/databases/${encodeURIComponent(id)}/query`, {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  });
}
