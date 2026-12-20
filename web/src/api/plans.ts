import { api } from './client';
import type { PlanVerification, PlanRollbackDraftResult } from './ai';

export type PlanRisk = 'green' | 'yellow' | 'red' | 'black';
export type PlanState = 'planned' | 'applied' | 'failed' | 'canceled';

export interface PlanRecord {
  id: string;
  kind: string;
  target: string;
  params: Record<string, unknown>;
  risk: PlanRisk;
  summary: string;
  diff?: unknown;
  impacts: string[];
  etaSec: number;
  rollback: string;
  actor: string;
  createdAt: string;
  expiresAt: string;
  resourceVersion: string;
  state: PlanState;
  result?: unknown;
  error?: { code: string; message: string };
  canceledAt?: string;
  canceledBy?: string;
  cancelReason?: string;
}

export interface CreatePlanInput {
  kind: string;
  target: string;
  params: Record<string, unknown>;
}

export function listPlans(signal?: AbortSignal): Promise<PlanRecord[]> {
  return api<PlanRecord[]>('/api/v1/plans', { signal });
}

export function getPlan(planId: string, signal?: AbortSignal): Promise<PlanRecord> {
  return api<PlanRecord>(`/api/v1/plans/${encodeURIComponent(planId)}`, { signal });
}

export function createPlan(input: CreatePlanInput): Promise<PlanRecord> {
  return api<PlanRecord>('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function applyPlan(planId: string, expectedVersion: string, confirm?: string): Promise<PlanRecord> {
  return api<PlanRecord>(`/api/v1/plans/${encodeURIComponent(planId)}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, ...(confirm ? { confirm } : {}) })
  });
}

export function cancelPlan(planId: string, expectedVersion: string, reason: string): Promise<PlanRecord> {
  return api<PlanRecord>(`/api/v1/plans/${encodeURIComponent(planId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion, reason })
  });
}

export function verifyPlan(planId: string): Promise<PlanVerification> {
  return api<PlanVerification>(`/api/v1/plans/${encodeURIComponent(planId)}/verify`);
}

export function createRollbackDraft(planId: string): Promise<PlanRollbackDraftResult> {
  return api<PlanRollbackDraftResult>(`/api/v1/plans/${encodeURIComponent(planId)}/rollback-draft`, {
    method: 'POST'
  });
}
