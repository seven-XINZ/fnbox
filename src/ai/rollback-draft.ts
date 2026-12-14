import crypto from 'node:crypto';
import { describePlan, getPlan, planKinds, type Plan } from '../domain/plans.js';
import { AppError } from '../core/errors.js';
import type { AiPlanDraft } from './plan-draft.js';

interface RollbackCandidate {
  kind: string;
  target: string;
  params: Record<string, unknown>;
  reason: string;
  evidence: string[];
  confidence: 'high' | 'medium' | 'low';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function candidateFor(plan: Plan): RollbackCandidate | null {
  const params = asRecord(plan.params);
  const result = asRecord(plan.result);
  const planId = plan.id;

  if (plan.kind === 'docker.container.stop') {
    return {
      kind: 'docker.container.start',
      target: plan.target,
      params: {},
      reason: `原计划停止了容器 ${plan.target}；回滚草案建议重新启动该容器。`,
      evidence: [`原计划：${planId}`, `原动作：${plan.kind}`],
      confidence: 'high',
    };
  }
  if (plan.kind === 'docker.container.start') {
    return {
      kind: 'docker.container.stop',
      target: plan.target,
      params: {},
      reason: `原计划启动了容器 ${plan.target}；回滚草案建议停止该容器，执行前仍需确认服务中断影响。`,
      evidence: [`原计划：${planId}`, `原动作：${plan.kind}`],
      confidence: 'medium',
    };
  }
  if (plan.kind === 'guard.add') {
    return {
      kind: 'guard.remove',
      target: plan.target,
      params: { type: text(params.type ?? 'IP'), reason: `AI 回滚 ${planId}` },
      reason: `原计划把 ${plan.target} 加入防护名单；回滚草案建议移除该条目。`,
      evidence: [`原计划：${planId}`, `原动作：${plan.kind}`],
      confidence: 'high',
    };
  }
  if (plan.kind === 'guard.remove') {
    return {
      kind: 'guard.add',
      target: plan.target,
      params: {
        type: text(params.type ?? 'IP'),
        reason: text(params.reason ?? `AI 回滚 ${planId}`),
        expiresAt: text(params.expiresAt ?? ''),
      },
      reason: `原计划移除了 ${plan.target} 的防护条目；回滚草案建议按原参数重新加入。`,
      evidence: [`原计划：${planId}`, `原动作：${plan.kind}`],
      confidence: 'medium',
    };
  }
  if (plan.kind === 'task.create') {
    const taskId = text(result.id ?? params.id);
    if (!taskId) return null;
    return {
      kind: 'task.delete',
      target: taskId,
      params: {},
      reason: `原计划创建了任务 ${taskId}；回滚草案建议删除该任务。`,
      evidence: [`原计划：${planId}`, `新建任务：${taskId}`],
      confidence: 'high',
    };
  }
  if (plan.kind === 'files.move') {
    const destination = text(params.dest);
    if (!destination) return null;
    return {
      kind: 'files.move',
      target: destination,
      params: { dest: plan.target },
      reason: `原计划把 ${plan.target} 移动到 ${destination}；回滚草案建议反向移动回原路径。`,
      evidence: [`原计划：${planId}`, `原路径：${plan.target}`, `目标路径：${destination}`],
      confidence: 'medium',
    };
  }
  if (plan.kind === 'files.copy') {
    const destination = text(params.dest);
    if (!destination) return null;
    return {
      kind: 'files.delete',
      target: destination,
      params: {},
      reason: `原计划复制到 ${destination}；回滚草案建议把副本移入回收站，不会直接物理删除。`,
      evidence: [`原计划：${planId}`, `复制目标：${destination}`],
      confidence: 'medium',
    };
  }
  if (plan.kind === 'files.delete') {
    const trashId = text(result.id);
    if (!trashId) return null;
    return {
      kind: 'files.restore',
      target: trashId,
      params: {},
      reason: `原计划把 ${plan.target} 移入回收站；回滚草案建议从回收站恢复。`,
      evidence: [`原计划：${planId}`, `回收站条目：${trashId}`],
      confidence: 'high',
    };
  }
  return null;
}

export function buildPlanRollbackDraft(planId: string): AiPlanDraft {
  const plan = getPlan(planId);
  if (plan.state !== 'applied') {
    throw new AppError('FNBOX_PRECONDITION', '只有已执行计划可生成回滚草案', '先执行计划并完成执行后核验');
  }
  const candidate = candidateFor(plan);
  if (!candidate) {
    throw new AppError('FNBOX_NOT_IMPLEMENTED', '该计划暂不支持自动回滚草案', '请参考计划卡片中的回滚说明，或在对应管理页面手动恢复');
  }
  const def = new Map(planKinds().map((item) => [item.kind, item])).get(candidate.kind);
  if (!def?.implemented) {
    throw new AppError('FNBOX_NOT_IMPLEMENTED', '回滚动作尚未接通', '请使用对应管理页面的已接通操作');
  }
  const described = describePlan(candidate.kind, candidate.target);
  return {
    id: `DRAFT-RB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    kind: candidate.kind,
    target: candidate.target,
    params: candidate.params,
    risk: def.risk,
    implemented: true,
    title: `回滚：${described.summary}`,
    reason: candidate.reason,
    evidence: candidate.evidence,
    impacts: described.impacts,
    rollback: described.rollback,
    confidence: candidate.confidence,
    requiresConfirm: def.risk === 'red' || def.risk === 'black',
    blockedByExperimental: def.risk === 'black',
  };
}
