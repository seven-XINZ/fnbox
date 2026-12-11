import { api } from './client';

export type TaskAction = 'checks' | 'report' | 'probe' | 'backup' | 'cert-renew';

export interface Task {
  id: string;
  name: string;
  action: TaskAction;
  intervalMinutes: number;
  enabled: boolean;
  lastRun?: string;
  nextRun?: string;
  status?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRun {
  id: string;
  taskId: string;
  name: string;
  action: TaskAction;
  at: string;
  status: 'success' | 'failed';
  result: unknown;
}

export interface BackupRecord {
  id: string;
  name: string;
  at: string;
  path: string;
  bytes: number;
  files: number;
  status: 'success' | 'failed';
  error?: string;
}

export interface BackupVerification {
  id: string;
  backupId: string;
  target: string;
  result: 'pass' | 'fail';
  detail: string;
  at: string;
}

export interface TasksResponse {
  tasks: Task[];
  runs: TaskRun[];
}

export interface BackupsResponse {
  backups: BackupRecord[];
  verifications: BackupVerification[];
}

export function fetchTasks(): Promise<TasksResponse> {
  return api<TasksResponse>('/api/v1/tasks');
}

export function createTask(input: Pick<Task, 'name' | 'action' | 'intervalMinutes' | 'enabled'>): Promise<Task> {
  return api<Task>('/api/v1/tasks', { method: 'POST', body: JSON.stringify(input) });
}

export function updateTask(id: string, input: Partial<Pick<Task, 'name' | 'action' | 'intervalMinutes' | 'enabled'>>): Promise<Task> {
  return api<Task>(`/api/v1/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) });
}

export function deleteTask(id: string): Promise<{ id: string }> {
  return api(`/api/v1/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function runTask(id: string): Promise<TaskRun> {
  return api<TaskRun>(`/api/v1/tasks/${encodeURIComponent(id)}/run`, { method: 'POST' });
}

export function fetchBackups(): Promise<BackupsResponse> {
  return api<BackupsResponse>('/api/v1/backups');
}

export function createBackup(name: string): Promise<BackupRecord> {
  return api<BackupRecord>('/api/v1/backups', { method: 'POST', body: JSON.stringify({ name }) });
}

export function verifyBackup(id: string): Promise<BackupVerification> {
  return api<BackupVerification>(`/api/v1/backups/${encodeURIComponent(id)}/verify`, { method: 'POST' });
}
