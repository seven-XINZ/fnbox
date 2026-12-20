import test from 'node:test';
import assert from 'node:assert/strict';
import { matchPlanExecutor } from '../../app/server/dist/core/plan-executor-registry.js';
import '../../app/server/dist/domain/plan-executors.js';

test('D3.14-03c-1 站点 DNS 删除计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.dns.delete');
  assert.ok(executor, '必须注册 sites.dns.delete 执行器');
  assert.equal(executor.id, 'sites.dns.delete');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST', kind: 'sites.dns.delete', target: 'dns-missing', params: { id: 'dns-missing' }, actor: 'seven' },
      actor: 'seven'
    }),
    /DNS 账户不存在/,
    '不存在的 DNS 账户必须由领域层拒绝，不能伪造成功'
  );
});

test('D3.14-03c-2 站点证书删除计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.cert.delete');
  assert.ok(executor, '必须注册 sites.cert.delete 执行器');
  assert.equal(executor.id, 'sites.cert.delete');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-CERT', kind: 'sites.cert.delete', target: 'cert-missing.example', params: { domain: 'cert-missing.example' }, actor: 'seven' },
      actor: 'seven'
    }),
    /证书库中没有该域名/,
    '不存在的证书必须由领域层拒绝，不能伪造成功'
  );
});
