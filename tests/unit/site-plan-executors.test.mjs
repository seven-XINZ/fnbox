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

test('D3.14-03c-3 站点自签证书计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.cert.selfsign');
  assert.ok(executor, '必须注册 sites.cert.selfsign 执行器');
  assert.equal(executor.id, 'sites.cert.selfsign');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SELF', kind: 'sites.cert.selfsign', target: 'selfsign-missing.example', params: { domain: 'selfsign-missing.example', days: 365 }, actor: 'seven' },
      actor: 'seven'
    }),
    /OpenResty|证书|容器/,
    '缺少 OpenResty 或证书校验失败时必须拒绝，不能伪造成功'
  );
});

test('D3.14-03c-5 站点证书上传计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.cert.upload');
  assert.ok(executor, '必须注册 sites.cert.upload 执行器');
  assert.equal(executor.id, 'sites.cert.upload');

  await assert.rejects(
    executor.execute({
      plan: {
        id: 'PL-TEST-UPLOAD',
        kind: 'sites.cert.upload',
        target: 'upload-missing.example',
        params: { domain: 'upload-missing.example', cert: 'bad-cert', key: 'bad-key' },
        actor: 'seven'
      },
      actor: 'seven'
    }),
    /PEM|证书|私钥/,
    '非法 PEM 必须由领域层拒绝，不能伪造上传成功'
  );
});

test('D3.14-03c-6 站点 ACME 账户删除计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.acme-account.delete');
  assert.ok(executor, '必须注册 sites.acme-account.delete 执行器');
  assert.equal(executor.id, 'sites.acme-account.delete');

  const output = await executor.execute({
    plan: { id: 'PL-TEST-ACME', kind: 'sites.acme-account.delete', target: 'local-acme', params: {}, actor: 'seven' },
    actor: 'seven'
  });
  assert.equal(typeof output.result.deleted, 'boolean');
});
