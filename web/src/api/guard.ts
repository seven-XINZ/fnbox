import { api } from './client';

export interface GuardEntry {
  value: string;
  type?: 'IP' | 'UA' | string;
  reason?: string;
  expiresAt?: string;
  ts?: string;
  [key: string]: unknown;
}

export interface GuardRecord {
  at?: string;
  action?: string;
  type?: string;
  value?: string;
  actor?: string;
  reason?: string;
  [key: string]: unknown;
}

export interface GuardSnapshot {
  entries: GuardEntry[];
  records: GuardRecord[];
}

export interface GuardInput {
  value: string;
  type: 'IP' | 'UA';
  reason?: string;
  expiresAt?: string;
}

export function fetchGuard(): Promise<GuardSnapshot> {
  return api<GuardSnapshot>('/api/v1/guard');
}

export function addGuardEntry(input: GuardInput): Promise<{ id: string; state: string; result?: unknown }> {
  return api('/api/v1/guard', { method: 'POST', body: JSON.stringify(input) });
}

export function removeGuardEntry(value: string): Promise<{ id: string; state: string; result?: unknown }> {
  return api('/api/v1/guard/remove', { method: 'POST', body: JSON.stringify({ value }) });
}
