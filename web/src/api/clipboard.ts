import { api } from './client';

export type ClipboardScope = 'secret' | 'config' | 'log' | 'command' | 'share-link' | 'error' | 'other';

export interface ClipboardCopyReport {
  scope: ClipboardScope;
  source?: string;
  sensitive?: boolean;
  length: number;
  success: boolean;
}

export function reportClipboardCopy(input: ClipboardCopyReport): Promise<{ ok: true; scope: ClipboardScope; success: boolean }> {
  return api('/api/v1/audit/copy', { method: 'POST', body: JSON.stringify(input) });
}
