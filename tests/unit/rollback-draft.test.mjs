import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-rollback-'));
process.env.TRIM_PKGVAR = tmp;

const { createPlan, getPlan } = await import('../../app/server/dist/domain/plans.js');
const { buildPlanRollbackDraft } = await import('../../app/server/dist/ai/rollback-draft.js');

async function appliedPlan(kind, target, params, result = {}) {
  const created = await createPlan({
    kind,
    target,
    params,
    actor: 'seven',
    idempotencyKey: `${kind}-${Math.random().toString(36).slice(2)}`
  });
  const plan = getPlan(created.id);
  plan.state = 'applied';
  plan.result = result;
  return plan;
}

test('D3.14-03c-22 站点启停计划生成相反动作回滚草案', async () => {
  const enabled = await appliedPlan('sites.site.toggle', 'demo.example.conf', {
    action: 'enable',
    file: 'demo.example.conf'
  });
  const draft = buildPlanRollbackDraft(enabled.id);
  assert.equal(draft.kind, 'sites.site.toggle');
  assert.equal(draft.target, 'demo.example.conf');
  assert.equal(draft.params.action, 'disable');
  assert.equal(draft.params.file, 'demo.example.conf');
  assert.equal(draft.confidence, 'high');
  assert.equal(draft.requiresConfirm, true);

  const disabled = await appliedPlan('sites.site.toggle', 'api.example.conf', {
    action: 'disable',
    file: 'api.example.conf'
  });
  const inverse = buildPlanRollbackDraft(disabled.id);
  assert.equal(inverse.params.action, 'enable');
});

test('D3.14-03c-22 批量启停与默认站点生成回滚草案', async () => {
  const batch = await appliedPlan('sites.batch.action', 'batch', {
    action: 'enable',
    files: ['a.example.conf', 'b.example.conf']
  });
  const draft = buildPlanRollbackDraft(batch.id);
  assert.equal(draft.kind, 'sites.batch.action');
  assert.equal(draft.params.action, 'disable');
  assert.deepEqual(draft.params.files, ['a.example.conf', 'b.example.conf']);

  const defaultSite = await appliedPlan('sites.default-set', 'demo.example.conf', {
    file: 'demo.example.conf'
  });
  const defaultDraft = buildPlanRollbackDraft(defaultSite.id);
  assert.equal(defaultDraft.kind, 'sites.default-set');
  assert.equal(defaultDraft.params.file, '');
});

test('D3.14-03c-22 Basic Auth、DNS 创建和运行环境创建生成低/中置信回滚草案', async () => {
  const auth = await appliedPlan('sites.auth.save', 'demo.example.conf', {
    file: 'demo.example.conf',
    username: 'admin',
    password: 'secret-value'
  });
  const authDraft = buildPlanRollbackDraft(auth.id);
  assert.equal(authDraft.kind, 'sites.auth.clear');
  assert.equal(authDraft.params.file, 'demo.example.conf');
  assert.equal(authDraft.confidence, 'low');

  const dns = await appliedPlan('sites.dns.save', 'dns-1', {
    action: 'create',
    id: 'dns-1',
    name: 'Aliyun',
    zone: 'example.com',
    accessKeyId: 'ak',
    accessKeySecret: 'sk'
  }, { id: 'dns-1' });
  const dnsDraft = buildPlanRollbackDraft(dns.id);
  assert.equal(dnsDraft.kind, 'sites.dns.delete');
  assert.equal(dnsDraft.params.id, 'dns-1');

  const runtime = await appliedPlan('sites.runtime.create', 'rt-1', {
    kind: 'php',
    name: 'php-runtime'
  }, { id: 'rt-1' });
  const runtimeDraft = buildPlanRollbackDraft(runtime.id);
  assert.equal(runtimeDraft.kind, 'sites.runtime.action');
  assert.equal(runtimeDraft.params.action, 'delete');
  assert.equal(runtimeDraft.params.id, 'rt-1');
});

test('D3.14-03c-22 运行环境启停生成相反动作，不可恢复动作不虚构草案', async () => {
  const started = await appliedPlan('sites.runtime.action', 'rt-1', {
    action: 'start',
    id: 'rt-1'
  });
  const draft = buildPlanRollbackDraft(started.id);
  assert.equal(draft.kind, 'sites.runtime.action');
  assert.equal(draft.params.action, 'stop');

  const logs = await appliedPlan('sites.logs.clear', 'demo.example.conf', {
    file: 'demo.example.conf',
    logPath: '/var/log/access.log'
  });
  assert.throws(
    () => buildPlanRollbackDraft(logs.id),
    /暂不支持自动回滚草案/,
    '日志截断不得生成虚假内容恢复草案'
  );
});
