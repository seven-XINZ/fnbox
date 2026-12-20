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

test('D3.14-03c-7 站点 DNS 账户保存计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.dns.save');
  assert.ok(executor, '必须注册 sites.dns.save 执行器');
  assert.equal(executor.id, 'sites.dns.save');

  await assert.rejects(
    executor.execute({
      plan: {
        id: 'PL-TEST-DNS-SAVE',
        kind: 'sites.dns.save',
        target: 'invalid-zone',
        params: { action: 'create', name: '无效区域', zone: 'not-a-domain', accessKeyId: 'AK', accessKeySecret: 'SK' },
        actor: 'seven'
      },
      actor: 'seven'
    }),
    /DNS 区域|域名/,
    '非法 DNS 区域必须由领域层拒绝，不能伪造保存成功'
  );
});

test('D3.14-03c-8 站点模板删除计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.template.delete');
  assert.ok(executor, '必须注册 sites.template.delete 执行器');
  assert.equal(executor.id, 'sites.template.delete');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-TPL', kind: 'sites.template.delete', target: 'builtin-static', params: { id: 'builtin-static' }, actor: 'seven' },
      actor: 'seven'
    }),
    /内置模板不可删除/,
    '内置模板必须由领域层拒绝，不能伪造删除成功'
  );
});

test('D3.14-03c-9 站点模板保存计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.template.save');
  assert.ok(executor, '必须注册 sites.template.save 执行器');
  assert.equal(executor.id, 'sites.template.save');

  await assert.rejects(
    executor.execute({
      plan: {
        id: 'PL-TEST-TPL-SAVE',
        kind: 'sites.template.save',
        target: 'invalid-template',
        params: { id: 'invalid-template', name: '', config: 'server {}' },
        actor: 'seven'
      },
      actor: 'seven'
    }),
    /模板名称不能为空/,
    '空模板名称必须由领域层拒绝，不能伪造保存成功'
  );
});

test('D3.14-03c-10 站点运行环境创建计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.runtime.create');
  assert.ok(executor, '必须注册 sites.runtime.create 执行器');
  assert.equal(executor.id, 'sites.runtime.create');

  await assert.rejects(
    executor.execute({
      plan: {
        id: 'PL-TEST-RUNTIME-CREATE',
        kind: 'sites.runtime.create',
        target: 'invalid-runtime-kind',
        params: { kind: 'Unsupported', name: '非法运行环境', image: 'example/invalid:latest' },
        actor: 'seven'
      },
      actor: 'seven'
    }),
    /不支持的运行环境类型/,
    '非法运行环境类型必须由领域层拒绝，不能伪造容器创建成功'
  );
});

test('D3.14-03c-11 站点运行环境动作计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.runtime.action');
  assert.ok(executor, '必须注册 sites.runtime.action 执行器');
  assert.equal(executor.id, 'sites.runtime.action');

  await assert.rejects(
    executor.execute({
      plan: {
        id: 'PL-TEST-RUNTIME-ACTION',
        kind: 'sites.runtime.action',
        target: 'runtime-invalid-action',
        params: { action: 'bogus', id: 'runtime-invalid-action' },
        actor: 'seven'
      },
      actor: 'seven'
    }),
    /未知运行环境动作/,
    '白名单外动作必须在执行器层拒绝，不能伪造 Docker 动作成功'
  );
});

test('D3.14-03c-12 站点 Basic Auth 计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.auth.save');
  assert.ok(executor, '必须注册 sites.auth.save 执行器');
  assert.equal(executor.id, 'sites.auth');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-AUTH-SAVE', kind: 'sites.auth.save', target: 'missing.conf', params: { file: '', username: 'admin', password: 'secret' }, actor: 'seven' },
      actor: 'seven'
    }),
    /缺少站点配置文件/,
    '缺少站点文件必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-AUTH-CLEAR', kind: 'sites.auth.clear', target: 'missing.conf', params: { file: '' }, actor: 'seven' },
      actor: 'seven'
    }),
    /缺少站点配置文件/,
    '关闭 Basic Auth 缺少站点文件时必须拒绝'
  );
});

test('D3.14-03c-13 默认站点设置计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.default-set');
  assert.ok(executor, '必须注册 sites.default-set 执行器');
  assert.equal(executor.id, 'sites.default-set');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-DEFAULT', kind: 'sites.default-set', target: 'bad name.conf', params: { file: 'bad name.conf' }, actor: 'seven' },
      actor: 'seven'
    }),
    /默认站点文件名不合法/,
    '非法默认站点文件名必须在执行器层拒绝'
  );
});

test('D3.14-03c-14 站点启停计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.site.toggle');
  assert.ok(executor, '必须注册 sites.site.toggle 执行器');
  assert.equal(executor.id, 'sites.site.toggle');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SITE-TOGGLE', kind: 'sites.site.toggle', target: 'demo.conf', params: { action: 'restart', file: 'demo.conf' }, actor: 'seven' },
      actor: 'seven'
    }),
    /站点启停动作不合法/,
    '非法启停动作必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SITE-TOGGLE-NOFILE', kind: 'sites.site.toggle', target: 'demo.conf', params: { action: 'enable', file: '' }, actor: 'seven' },
      actor: 'seven'
    }),
    /缺少站点配置文件/,
    '缺少站点文件必须在执行器层拒绝'
  );
});

test('D3.14-03c-15 站点批量动作计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.batch.action');
  assert.ok(executor, '必须注册 sites.batch.action 执行器');
  assert.equal(executor.id, 'sites.batch.action');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SITE-BATCH-BADACTION', kind: 'sites.batch.action', target: 'bad', params: { action: 'restart', files: ['a.conf'] }, actor: 'seven' },
      actor: 'seven'
    }),
    /批量站点动作不合法/,
    '非法批量动作必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SITE-BATCH-EMPTY', kind: 'sites.batch.action', target: 'empty', params: { action: 'enable', files: [] }, actor: 'seven' },
      actor: 'seven'
    }),
    /没有选中站点/,
    '空文件列表必须在执行器层拒绝'
  );
});

test('D3.14-03c-16 ACME 账户创建与邮箱更新计划注册到统一执行器', async () => {
  const createExecutor = matchPlanExecutor('sites.acme-account.create');
  assert.ok(createExecutor, '必须注册 sites.acme-account.create 执行器');
  assert.equal(createExecutor.id, 'sites.acme-account.create');

  await assert.rejects(
    createExecutor.execute({
      plan: { id: 'PL-TEST-ACME-CREATE-BAD', kind: 'sites.acme-account.create', target: 'bad', params: { email: 'bad', ca: 'letsencrypt' }, actor: 'seven' },
      actor: 'seven'
    }),
    /ACME 邮箱格式不正确/,
    '非法 ACME 邮箱必须在领域执行前拒绝'
  );

  const updateExecutor = matchPlanExecutor('sites.acme-account.email-update');
  assert.ok(updateExecutor, '必须注册 sites.acme-account.email-update 执行器');
  assert.equal(updateExecutor.id, 'sites.acme-account.email-update');

  await assert.rejects(
    updateExecutor.execute({
      plan: { id: 'PL-TEST-ACME-EMAIL-BAD', kind: 'sites.acme-account.email-update', target: 'bad', params: { email: 'bad' }, actor: 'seven' },
      actor: 'seven'
    }),
    /ACME 邮箱格式不正确/,
    '非法更新邮箱必须在领域执行前拒绝'
  );
});

test('D3.14-03c-17 站点备份与恢复计划注册到统一执行器', async () => {
  const backupExecutor = matchPlanExecutor('sites.backup.create');
  assert.ok(backupExecutor, '必须注册 sites.backup.create 执行器');
  assert.equal(backupExecutor.id, 'sites.backup.create');

  await assert.rejects(
    backupExecutor.execute({
      plan: { id: 'PL-TEST-SITE-BACKUP-BAD', kind: 'sites.backup.create', target: 'bad name.conf', params: { file: 'bad name.conf' }, actor: 'seven' },
      actor: 'seven'
    }),
    /站点配置文件名不合法/,
    '非法备份文件名必须在执行器层拒绝'
  );

  const restoreExecutor = matchPlanExecutor('sites.backup.restore');
  assert.ok(restoreExecutor, '必须注册 sites.backup.restore 执行器');
  assert.equal(restoreExecutor.id, 'sites.backup.restore');

  await assert.rejects(
    restoreExecutor.execute({
      plan: { id: 'PL-TEST-SITE-RESTORE-BAD', kind: 'sites.backup.restore', target: '../evil.conf', params: { id: '../evil.conf' }, actor: 'seven' },
      actor: 'seven'
    }),
    /备份文件名不合法/,
    '非法恢复备份名必须在执行器层拒绝'
  );
});

test('D3.14-03c-18 站点日志清空计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.logs.clear');
  assert.ok(executor, '必须注册 sites.logs.clear 执行器');
  assert.equal(executor.id, 'sites.logs.clear');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SITE-LOG-BADFILE', kind: 'sites.logs.clear', target: 'bad name.conf', params: { file: 'bad name.conf', logPath: '/var/log/access.log' }, actor: 'seven' },
      actor: 'seven'
    }),
    /站点配置文件名不合法/,
    '非法站点文件名必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SITE-LOG-NOPATH', kind: 'sites.logs.clear', target: 'demo.conf', params: { file: 'demo.conf', logPath: '' }, actor: 'seven' },
      actor: 'seven'
    }),
    /缺少日志文件路径/,
    '缺少日志路径必须在执行器层拒绝'
  );
});

test('D3.14-03c-19 站点配置保存计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.save');
  assert.ok(executor, '必须注册 sites.save 执行器');
  assert.equal(executor.id, 'sites.save');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SITE-SAVE-BADFILE', kind: 'sites.save', target: 'bad name.conf', params: { file: 'bad name.conf', content: 'server {}' }, actor: 'seven' },
      actor: 'seven'
    }),
    /站点配置文件名不合法/,
    '非法站点文件名必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-SITE-SAVE-EMPTY', kind: 'sites.save', target: 'demo.conf', params: { file: 'demo.conf', content: '   ' }, actor: 'seven' },
      actor: 'seven'
    }),
    /配置内容为空/,
    '空配置内容必须在执行器层拒绝'
  );
});

test('D3.14-03c-20 批量证书应用计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('certs.batch-apply');
  assert.ok(executor, '必须注册 certs.batch-apply 执行器');
  assert.equal(executor.id, 'certs.batch-apply');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-CERT-BATCH-DOMAIN', kind: 'certs.batch-apply', target: 'bad', params: { domain: 'bad', files: ['demo.conf'] }, actor: 'seven' },
      actor: 'seven'
    }),
    /证书域名不合法/,
    '非法证书域名必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-CERT-BATCH-EMPTY', kind: 'certs.batch-apply', target: 'app.example.com', params: { domain: 'app.example.com', files: [] }, actor: 'seven' },
      actor: 'seven'
    }),
    /没有选中站点/,
    '空站点列表必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-CERT-BATCH-FILE', kind: 'certs.batch-apply', target: 'app.example.com', params: { domain: 'app.example.com', files: ['../evil.conf'] }, actor: 'seven' },
      actor: 'seven'
    }),
    /站点配置文件名不合法/,
    '非法站点文件名必须在执行器层拒绝'
  );
});

test('D3.14-03c-21 ACME 签发计划注册到统一执行器', async () => {
  const executor = matchPlanExecutor('sites.cert.acme-issue');
  assert.ok(executor, '必须注册 sites.cert.acme-issue 执行器');
  assert.equal(executor.id, 'sites.cert.acme-issue');

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-ACME-BADDOMAIN', kind: 'sites.cert.acme-issue', target: 'bad', params: { domain: 'bad', accountId: 'dns-1' }, actor: 'seven' },
      actor: 'seven'
    }),
    /证书域名不合法/,
    '非法域名必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-ACME-NOACCOUNT', kind: 'sites.cert.acme-issue', target: 'app.example.com', params: { domain: 'app.example.com', accountId: '' }, actor: 'seven' },
      actor: 'seven'
    }),
    /缺少 DNS 账户/,
    '缺少 DNS 账户必须在执行器层拒绝'
  );

  await assert.rejects(
    executor.execute({
      plan: { id: 'PL-TEST-ACME-BADSITE', kind: 'sites.cert.acme-issue', target: 'app.example.com', params: { domain: 'app.example.com', accountId: 'dns-1', site: '../evil.conf' }, actor: 'seven' },
      actor: 'seven'
    }),
    /站点配置文件名不合法/,
    '非法站点文件名必须在执行器层拒绝'
  );
});
