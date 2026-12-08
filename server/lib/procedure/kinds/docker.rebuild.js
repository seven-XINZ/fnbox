/**
 * Docker 容器重建 Procedure：预览 → 一次性计划 → 执行 → 回滚。
 *
 * 预览复用 dockercli.rebuildContainer(dryRun:true) 的完整校验与变更说明；
 * 执行前再次 inspect，容器 ID 变化即 EPLANSTALE；实际替换/回滚由 dockercli 内部完成。
 */
import * as dockercli from '../../dockercli.js';
import { createPlan, consumePlan, hashInput } from '../index.js';

export const KIND = 'docker.container.rebuild';
export const CONFIRM = 'REBUILD_CONTAINER';
export const STAGES = ['preview', 'plan', 'execute', 'rollback'];

function argsOf(body = {}) {
  const args = {};
  if (body.image !== undefined) args.image = String(body.image);
  if (body.restartPolicy !== undefined) args.restartPolicy = String(body.restartPolicy);
  if (body.maximumRetryCount !== undefined) args.maximumRetryCount = Number(body.maximumRetryCount);
  if (body.cpus !== undefined) args.cpus = body.cpus;
  if (body.memoryMb !== undefined) args.memoryMb = body.memoryMb;
  return args;
}

export async function preview(id, body = {}) {
  const args = argsOf(body);
  const result = await dockercli.rebuildContainer(id, { ...args, dryRun: true });
  if (!result || result.preview !== true || !result.id) {
    throw Object.assign(new Error('重建预检未返回可执行计划'), { status: 500, code: 'EPROCEDURE' });
  }
  const plan = createPlan({
    kind: KIND,
    target: id,
    hash: hashInput({ id, args, snapshot: result.id }),
    preview: { ...result, args },
    confirm: CONFIRM,
    label: `重建容器 ${result.name || result.containerName || id}`,
    apply: { path: `/api/docker/${encodeURIComponent(id)}/rebuild`, body: {} },
  });
  return { result, planId: plan.id, confirm: plan.confirm, expiresAt: plan.expiresAt };
}

export async function execute(id, body = {}) {
  let plan;
  try {
    plan = consumePlan(String(body.planId || ''), {
      kind: KIND,
      target: id,
      confirm: String(body.confirm || ''),
    });
  } catch (e) {
    e.planId = String(body.planId || '');
    throw e;
  }
  const stored = plan.preview || {};
  const args = stored.args || {};
  const fresh = await dockercli.inspect(id);
  if (!fresh || !fresh.id || fresh.id !== stored.id) {
    throw Object.assign(new Error('容器在预演后已变化，请重新预检'), { status: 409, code: 'EPLANSTALE', planId: plan.id });
  }
  try {
    const r = await dockercli.rebuildContainer(id, { ...args, confirm: CONFIRM });
    return { ...r, planId: plan.id };
  } catch (e) {
    e.planId = plan.id;
    e.rollback = { rolledBack: !!e.rollback?.rolledBack, oldName: e.rollback?.oldName || '', oldId: stored.id };
    throw e;
  }
}

/** dockercli 已在执行阶段完成改名/启动失败回滚；这里只返回可审计的回滚快照。 */
export function rollbackInfo(err, snapshot = {}) {
  return { rolledBack: !!err?.rollback?.rolledBack, oldName: err?.rollback?.oldName || '', oldId: snapshot.id || '' };
}
