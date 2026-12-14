import { api } from './client';

export interface PlanVerificationCheck {
  name: string;
  ok: boolean;
  detail: string;
  expected?: unknown;
  actual?: unknown;
}

export interface PlanVerification {
  planId: string;
  state: string;
  verifiedAt: string;
  ok: boolean;
  summary: string;
  checks: PlanVerificationCheck[];
}

export interface AiPlanDraft {
  id: string;
  kind: string;
  target: string;
  params: Record<string, unknown>;
  risk: 'green' | 'yellow' | 'red' | 'black';
  implemented: boolean;
  title: string;
  reason: string;
  evidence: string[];
  impacts: string[];
  rollback: string;
  confidence: 'high' | 'medium' | 'low';
  requiresConfirm: boolean;
  blockedByExperimental: boolean;
}

export interface PlanRollbackDraftResult {
  generator: 'rule-engine';
  generatedAt: string;
  planId: string;
  draft: AiPlanDraft;
}

export function verifyAppliedPlan(planId: string): Promise<PlanVerification> {
  return api<PlanVerification>(`/api/v1/plans/${encodeURIComponent(planId)}/verify`);
}

export function createPlanRollbackDraft(planId: string): Promise<PlanRollbackDraftResult> {
  return api<PlanRollbackDraftResult>(`/api/v1/plans/${encodeURIComponent(planId)}/rollback-draft`, {
    method: 'POST',
  });
}
