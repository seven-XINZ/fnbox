import { api } from './client';

export type CredentialKind =
  | 'ai-primary'
  | 'ai-fallback'
  | 'ssh'
  | 'media'
  | 'webhook'
  | 'channel'
  | 'other';

export interface Credential {
  id: string;
  kind: CredentialKind;
  label: string;
  username?: string;
  hasSecret: boolean;
  masked: string;
  createdAt: string;
  updatedAt: string;
  lastRevealedAt?: string | null;
  revealCount: number;
}

export interface CredentialInput {
  id?: string;
  kind: CredentialKind;
  label: string;
  username?: string;
  secret?: string;
}

export interface CredentialReveal {
  id: string;
  secret: string;
  expiresInSec: number;
  revealedAt: string;
}

export function listCredentials(): Promise<Credential[]> {
  return api<Credential[]>('/api/v1/config/credentials');
}

export function saveCredential(input: CredentialInput): Promise<Credential> {
  return api<Credential>('/api/v1/config/credentials', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function deleteCredential(id: string): Promise<{ deleted: boolean }> {
  return api<{ deleted: boolean }>(`/api/v1/config/credentials/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function revealCredential(id: string): Promise<CredentialReveal> {
  return api<CredentialReveal>(`/api/v1/config/credentials/${encodeURIComponent(id)}/reveal`, {
    method: 'POST',
  });
}

export function migrateAiCredentials(): Promise<{ migrated: number; skipped: number }> {
  return api<{ migrated: number; skipped: number }>('/api/v1/config/credentials/migrate-ai', {
    method: 'POST',
  });
}
