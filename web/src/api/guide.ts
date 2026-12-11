import { api } from './client';

export type CheckLevel = 'ok' | 'warn' | 'bad' | 'info' | 'limited';

export interface CheckEvidence {
  type: string;
  ref: string;
  ts?: string;
  excerpt?: string;
}

export interface CheckResult {
  id: string;
  domain: string;
  title: string;
  why: string;
  level: CheckLevel;
  detail: string;
  advice: string;
  evidence: CheckEvidence[];
}

export interface CheckDomainSummary {
  name: string;
  total: number;
  ok: number;
  warn: number;
  bad: number;
  info: number;
  limited: number;
}

export interface CheckReport {
  at: string;
  summary: Record<string, number>;
  score: number;
  coverage: number;
  verified: number;
  verifiable: number;
  boundary: number;
  checks: CheckResult[];
  domains: CheckDomainSummary[];
}

export interface PlanRecord {
  id: string;
  kind: string;
  target: string;
  risk: 'green' | 'yellow' | 'red' | 'black';
  summary: string;
  state: 'planned' | 'applied' | 'failed';
  actor: string;
  createdAt: string;
  expiresAt?: string;
  result?: unknown;
  impacts?: string[];
}

export function fetchChecks(): Promise<CheckReport> {
  return api<CheckReport>('/api/v1/checks');
}

export function runChecks(): Promise<CheckReport> {
  return api<CheckReport>('/api/v1/checks/run', { method: 'POST' });
}

export function fetchPlans(): Promise<PlanRecord[]> {
  return api<PlanRecord[]>('/api/v1/plans');
}
