import { api } from './client';

export interface ManagedCert {
  domain: string;
  source: 'upload' | 'selfsigned' | 'acme' | 'adopted';
  createdAt: string;
  certPath: string;
  keyPath: string;
  altNames: string[];
  issuer: string;
  subject: string;
  fingerprint: string;
  expiresAt: string;
  daysLeft: number;
  state: 'ok' | 'warn' | 'bad';
  sites: string[];
  note: string;
  autoRenew: boolean;
  accountId?: string;
  copies?: number;
  groupDomains?: string[];
}

export interface DnsAccount {
  id: string;
  name: string;
  provider: 'aliyun';
  zone: string;
  accessKeyId: string;
  enabled: boolean;
  updatedAt: string;
}

export interface CertBundle {
  certificates: ManagedCert[];
  dnsAccounts: DnsAccount[];
}

export type CertActionName = 'adopt' | 'upload' | 'selfsign' | 'issue' | 'delete' | 'update';

export function fetchCertBundle(signal?: AbortSignal): Promise<CertBundle> {
  return api<CertBundle>('/api/v1/sites/certs', { signal });
}

export function runCertAction(action: CertActionName, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/cert', { method: 'POST', body: JSON.stringify({ action, ...payload }) });
}

export function fetchDnsAccounts(signal?: AbortSignal): Promise<DnsAccount[]> {
  return api<DnsAccount[]>('/api/v1/sites/dns', { signal });
}

export function saveDnsAccount(payload: Record<string, unknown>, confirm?: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/dns', { method: 'POST', body: JSON.stringify({ ...payload, confirm }), signal });
}

export function certDownloadUrl(domain: string): string {
  return `/app/fnbox/api/v1/sites/cert/download?domain=${encodeURIComponent(domain)}`;
}

export function batchApplyCert(files: string[], domain: string, confirm?: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/batch-cert', {
    method: 'POST',
    body: JSON.stringify({ files, domain, confirm }),
    signal
  });
}

export function fetchCertAdoptStatus(): Promise<{
  state: 'idle' | 'running' | 'done' | 'failed';
  startedAt?: string;
  finishedAt?: string;
  result?: Record<string, unknown>;
  error?: string;
}> {
  return api('/api/v1/sites/cert/adopt');
}

export interface AcmeAccountInfo {
  exists: boolean;
  ca: 'letsencrypt' | 'letsencrypt-staging';
  directory: string;
  email: string;
  kid: string;
  thumbprint: string;
  keyType: 'EC P-256';
  createdAt: string;
  alreadyExists?: boolean;
}

export function fetchAcmeAccount(): Promise<AcmeAccountInfo> {
  return api('/api/v1/sites/acme-account');
}

export function saveAcmeAccount(payload: {
  action: 'create' | 'update' | 'delete';
  email?: string;
  ca?: 'letsencrypt' | 'letsencrypt-staging';
  force?: boolean;
}, confirm?: string, signal?: AbortSignal): Promise<AcmeAccountInfo | { deleted: boolean }> {
  return api('/api/v1/sites/acme-account', {
    method: 'POST',
    body: JSON.stringify({ ...payload, confirm }),
    signal
  });
}
