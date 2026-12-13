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

// IMP-004a：tasks/backups 写操作统一为“创建计划 → 预览 → apply”两步流。
// 旧 URL（POST/PATCH/DELETE /api/v1/tasks|backups）仅作为 createPlan 兼容入口，
// 执行统一走 POST /api/v1/plans/:id/apply；fetch 与 /run 保持不变。
export interface TaskPlan {
  id: string;
  kind: string;
  target: string;
  risk: 'green' | 'yellow' | 'red' | 'black';
  summary: string;
  impacts: string[];
  rollback: string;
  resourceVersion: string;
  state: 'planned' | 'applied' | 'failed';
  result?: unknown;
}

export function fetchTasks(): Promise<TasksResponse> {
  return api<TasksResponse>('/api/v1/tasks');
}

export function createTaskPlan(input: Pick<Task, 'name' | 'action' | 'intervalMinutes' | 'enabled'>): Promise<TaskPlan> {
  return api<TaskPlan>('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'task.create', target: input.name, params: input })
  });
}

export function applyTaskCreatePlan(planId: string, expectedVersion: string, confirm?: string): Promise<TaskPlan> {
  return api<TaskPlan>(`/api/v1/plans/${encodeURIComponent(planId)}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, ...(confirm ? { confirm } : {}) })
  });
}

export function createTaskUpdatePlan(id: string, input: Partial<Pick<Task, 'name' | 'action' | 'intervalMinutes' | 'enabled'>>): Promise<TaskPlan> {
  return api<TaskPlan>('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'task.update', target: id, params: input })
  });
}

export function applyTaskUpdatePlan(planId: string, expectedVersion: string, confirm?: string): Promise<TaskPlan> {
  return api<TaskPlan>(`/api/v1/plans/${encodeURIComponent(planId)}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, ...(confirm ? { confirm } : {}) })
  });
}

export function createTaskDeletePlan(id: string): Promise<TaskPlan> {
  return api<TaskPlan>('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'task.delete', target: id, params: {} })
  });
}

export function applyTaskDeletePlan(planId: string, expectedVersion: string, confirm?: string): Promise<TaskPlan> {
  return api<TaskPlan>(`/api/v1/plans/${encodeURIComponent(planId)}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, ...(confirm ? { confirm } : {}) })
  });
}

export function runTask(id: string): Promise<TaskRun> {
  return api<TaskRun>(`/api/v1/tasks/${encodeURIComponent(id)}/run`, { method: 'POST' });
}

export function fetchBackups(): Promise<BackupsResponse> {
  return api<BackupsResponse>('/api/v1/backups');
}

export function createBackupPlan(name: string): Promise<TaskPlan> {
  return api<TaskPlan>('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'backup.create', target: name, params: { name } })
  });
}

export function applyBackupCreatePlan(planId: string, expectedVersion: string, confirm?: string): Promise<TaskPlan> {
  return api<TaskPlan>(`/api/v1/plans/${encodeURIComponent(planId)}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, ...(confirm ? { confirm } : {}) })
  });
}

export function createBackupVerifyPlan(id: string): Promise<TaskPlan> {
  return api<TaskPlan>('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'backup.verify', target: id, params: {} })
  });
}

export function applyBackupVerifyPlan(planId: string, expectedVersion: string, confirm?: string): Promise<TaskPlan> {
  return api<TaskPlan>(`/api/v1/plans/${encodeURIComponent(planId)}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, ...(confirm ? { confirm } : {}) })
  });
}
