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

export function verifyAppliedPlan(planId: string): Promise<PlanVerification> {
  return api<PlanVerification>(`/api/v1/plans/${encodeURIComponent(planId)}/verify`);
}
