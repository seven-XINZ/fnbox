import { api } from './client';

export type SshAuthType = 'password' | 'privateKey';
export type SshPrivilegeMode = 'direct' | 'sudo';

export interface SshHost {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  privilegeMode: SshPrivilegeMode;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasPassphrase: boolean;
  hasSudoPassword: boolean;
  fingerprint?: string;
  fingerprintAlgorithm?: string;
  fingerprintAt?: string;
  createdAt: string;
  updatedAt: string;
  lastConnectedAt?: string;
}

export interface SshHostInput {
  name: string;
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  privilegeMode?: SshPrivilegeMode;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  sudoPassword?: string;
  fingerprint?: string;
}

export function listSshHosts(): Promise<SshHost[]> {
  return api<SshHost[]>('/api/v1/ssh/hosts');
}

export function createSshHost(input: SshHostInput): Promise<SshHost> {
  return api<SshHost>('/api/v1/ssh/hosts', { method: 'POST', body: JSON.stringify(input) });
}

export function updateSshHost(id: string, input: Partial<SshHostInput>): Promise<SshHost> {
  return api<SshHost>(`/api/v1/ssh/hosts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) });
}

export function deleteSshHost(id: string): Promise<{ deleted: boolean }> {
  return api<{ deleted: boolean }>(`/api/v1/ssh/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface SshTestResult {
  ok: boolean;
  authType: SshAuthType;
  message: string;
  hint?: string;
  code?: string;
  allowedMethods?: string[];
  fingerprint?: string;
}

export function testSshHost(id: string): Promise<SshTestResult> {
  return api<SshTestResult>(`/api/v1/ssh/hosts/${encodeURIComponent(id)}/test`, { method: 'POST' });
}
