import { api } from './client';

export type FileScope = 'app' | 'granted';

export interface FileEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'link';
  size: number;
  mtime: string;
}

export interface FileFolder {
  name: string;
  path: string;
}

export interface FileListResponse {
  scope: FileScope;
  path?: string;
  entries?: FileEntry[];
  folders?: FileFolder[];
}

export interface FilePlan {
  id: string;
  kind: string;
  target: string;
  risk: 'green' | 'yellow' | 'red' | 'black';
  summary: string;
  impacts: string[];
  rollback: string;
  resourceVersion: string;
  state: 'planned' | 'applied' | 'failed';
}

export interface TrashEntry {
  id: string;
  original: string;
  trash: string;
  name: string;
  type: 'file' | 'dir';
  at: string;
  actor: string;
}

export function fetchFiles(scope: FileScope, path?: string): Promise<FileListResponse> {
  const params = new URLSearchParams({ scope });
  if (path) params.set('path', path);
  return api<FileListResponse>(`/api/v1/files?${params.toString()}`);
}

export function createFilePlan(kind: 'files.copy' | 'files.move' | 'files.delete', target: string, params: Record<string, unknown> = {}): Promise<FilePlan> {
  return api<FilePlan>('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind, target, params })
  });
}

export function applyFilePlan(planId: string, expectedVersion: string, confirm: string): Promise<FilePlan> {
  return api<FilePlan>(`/api/v1/plans/${encodeURIComponent(planId)}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, confirm })
  });
}

export function fetchTrash(): Promise<{ entries: TrashEntry[] }> {
  return api<{ entries: TrashEntry[] }>('/api/v1/files/trash');
}

export function downloadFileUrl(path: string): string {
  return `${import.meta.env.BASE_URL}api/v1/files/download?path=${encodeURIComponent(path)}`;
}

export function uploadFile(dir: string, file: File, overwrite = false, confirm: 'YES' | 'APPLY' = 'YES'): Promise<{ path: string; name: string; size: number }> {
  const params = new URLSearchParams({ path: dir, confirm });
  if (overwrite) params.set('overwrite', '1');
  return api(`/api/v1/files/upload?${params.toString()}`, {
    method: 'POST',
    body: file,
    headers: { 'content-type': 'application/octet-stream', 'x-filename': file.name }
  });
}

export function fetchFileContent(path: string): Promise<{ path: string; content: string; size: number; mtime: string }> {
  return api(`/api/v1/files/content?path=${encodeURIComponent(path)}`);
}

export function saveFileContent(path: string, content: string, confirm: 'YES' = 'YES'): Promise<{ path: string; size: number; mtime: string }> {
  return api('/api/v1/files/content', {
    method: 'POST',
    body: JSON.stringify({ path, content, confirm })
  });
}

export function nativeFileAction(action: string, params: Record<string, unknown>, confirm: 'YES' | 'APPLY'): Promise<unknown> {
  return api('/api/v1/native/action', {
    method: 'POST',
    body: JSON.stringify({ action, params, confirm })
  });
}
