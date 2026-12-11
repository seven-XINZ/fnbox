import { api } from './client';

export type ResticRepoType = 'local' | 'sftp' | 'webdav' | 's3';
export type ResticCompression = 'auto' | 'off' | 'max';
export type ResticRestoreMode = 'temp' | 'original';

export interface ResticRuntime {
  available: boolean;
  mode: 'docker' | 'unavailable';
  image: string;
  reason: string;
  dockerVersion?: string;
}

export interface ResticRepo {
  id: string;
  name: string;
  type: ResticRepoType;
  location: string;
  username?: string;
  accessKeyId?: string;
  hasPassword: boolean;
  passwordMasked: string;
  createdAt: string;
  updatedAt: string;
  lastTestAt?: string | null;
  lastTestStatus?: 'success' | 'failed' | null;
  lastTestError?: string;
}

export interface ResticJob {
  id: string;
  repoId: string;
  name: string;
  paths: string[];
  excludes: string[];
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  compression: ResticCompression;
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string | null;
}

export interface ResticSnapshot {
  id: string;
  shortId: string;
  time: string;
  hostname: string;
  paths: string[];
  tags: string[];
  size?: number | null;
  files?: number | null;
}

export interface ResticTreeNode {
  name: string;
  path: string;
  type: string;
  size: number;
  mtime: string;
}

export interface ResticDryRun {
  repoId: string;
  jobId?: string;
  paths: string[];
  excludes: string[];
  fileCount: number;
  totalBytes: number;
  durationMs: number;
  command: string[];
  output: string;
  sourceWalkFallback: boolean;
}

export interface ResticBackupResult {
  repoId: string;
  jobId: string;
  snapshotId: string;
  shortId: string;
  filesNew: number;
  filesChanged: number;
  totalBytesProcessed: number;
  durationMs: number;
  retention?: unknown;
  output: string;
}

export interface ResticRestoreResult {
  repoId: string;
  snapshotId: string;
  mode: ResticRestoreMode;
  restoreDir: string;
  fileCount: number;
  totalBytes: number;
  sampled: number;
  matched: number;
  mismatches: string[];
  durationMs: number;
  verified: boolean;
  reason?: string;
  output: string;
}

export interface BackrestStatus {
  running: boolean;
  detectedAt: string;
  processes: string[];
  configPath?: string;
  config?: unknown;
  repos: Array<{
    id: string;
    name: string;
    uri: string;
    type: string;
    snapshots: ResticSnapshot[];
    error?: string;
  }>;
  readOnly: true;
  note: string;
}

export interface ResticStatusResponse {
  runtime: ResticRuntime;
  repos: ResticRepo[];
  jobs: ResticJob[];
  runs: Array<Record<string, unknown>>;
  restores: Array<Record<string, unknown>>;
}

export function fetchResticStatus(): Promise<ResticStatusResponse> {
  return api<ResticStatusResponse>('/api/v1/restic/status');
}

export function createResticRepo(input: {
  name: string;
  type: ResticRepoType;
  location: string;
  password: string;
  username?: string;
  accessKeyId?: string;
}): Promise<{ repo: ResticRepo }> {
  return api('/api/v1/restic/repos', { method: 'POST', body: JSON.stringify(input) });
}

export function updateResticRepo(id: string, input: Partial<{
  name: string;
  location: string;
  password: string;
  username: string;
  accessKeyId: string;
}>): Promise<{ repo: ResticRepo }> {
  return api(`/api/v1/restic/repos/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) });
}

export function deleteResticRepo(id: string): Promise<{ deleted: string }> {
  return api(`/api/v1/restic/repos/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function initResticRepo(id: string): Promise<{ repo: ResticRepo }> {
  return api(`/api/v1/restic/repos/${encodeURIComponent(id)}/init`, { method: 'POST' });
}

export function testResticRepo(id: string): Promise<{ repo: ResticRepo }> {
  return api(`/api/v1/restic/repos/${encodeURIComponent(id)}/test`, { method: 'POST' });
}

export function unlockResticRepo(id: string): Promise<{ repoId: string; output: string; durationMs: number }> {
  return api(`/api/v1/restic/repos/${encodeURIComponent(id)}/unlock`, { method: 'POST' });
}

export function createResticJob(input: {
  repoId: string;
  name: string;
  paths: string[];
  excludes?: string[];
  keepDaily?: number;
  keepWeekly?: number;
  keepMonthly?: number;
  compression?: ResticCompression;
}): Promise<{ job: ResticJob }> {
  return api('/api/v1/restic/jobs', { method: 'POST', body: JSON.stringify(input) });
}

export function updateResticJob(id: string, input: Partial<{
  repoId: string;
  name: string;
  paths: string[];
  excludes: string[];
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  compression: ResticCompression;
}>): Promise<{ job: ResticJob }> {
  return api(`/api/v1/restic/jobs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) });
}

export function deleteResticJob(id: string): Promise<{ deleted: string }> {
  return api(`/api/v1/restic/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function dryRunResticJob(id: string): Promise<ResticDryRun> {
  return api(`/api/v1/restic/jobs/${encodeURIComponent(id)}/dry-run`, { method: 'POST' });
}

export function runResticJob(id: string): Promise<ResticBackupResult> {
  return api(`/api/v1/restic/jobs/${encodeURIComponent(id)}/run`, { method: 'POST' });
}

export function fetchResticSnapshots(repoId: string): Promise<{ snapshots: ResticSnapshot[] }> {
  return api(`/api/v1/restic/repos/${encodeURIComponent(repoId)}/snapshots`);
}

export function fetchResticSnapshotTree(repoId: string, snapshotId: string, path = ''): Promise<{ nodes: ResticTreeNode[] }> {
  const query = path ? `?path=${encodeURIComponent(path)}` : '';
  return api(`/api/v1/restic/repos/${encodeURIComponent(repoId)}/snapshots/${encodeURIComponent(snapshotId)}/tree${query}`);
}

export function deleteResticSnapshot(repoId: string, snapshotId: string, confirm: string): Promise<{ deleted: string; snapshots: ResticSnapshot[]; repoBytes: number }> {
  return api(`/api/v1/restic/repos/${encodeURIComponent(repoId)}/snapshots/${encodeURIComponent(snapshotId)}`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm }),
  });
}

export function restoreResticSnapshot(input: {
  repoId: string;
  snapshotId: string;
  mode?: ResticRestoreMode;
  targetPath?: string;
  confirm?: string;
  overwriteOriginal?: boolean;
  sourcePaths?: string[];
}): Promise<ResticRestoreResult> {
  return api('/api/v1/restic/restore', { method: 'POST', body: JSON.stringify(input) });
}

export function fetchBackrestStatus(): Promise<BackrestStatus> {
  return api('/api/v1/restic/backrest');
}
