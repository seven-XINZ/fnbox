import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../core/errors.js';
import { dataPath, readJson } from '../core/store.js';
import { docker } from '../adapters/t3.js';
import { getPlan } from './plans.js';
import { openPlanParams } from '../core/plan-secrets.js';
import { listBackups } from './backups.js';
import { listTasks } from './tasks-store.js';
import { acmeAccountStatus } from './acme.js';
import { dnsAccounts, managedCertificates } from './certs.js';
import { listRuntimes, listSiteTemplates } from './site-extras.js';
import { listSiteBackups, readSiteConfig, siteAction, siteLogFileStatus } from './sites.js';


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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function makeCheck(name: string, ok: boolean, detail: string, expected?: unknown, actual?: unknown): PlanVerificationCheck {
  return { name, ok, detail, expected, actual };
}

function readJsonArray(file: string): Array<Record<string, unknown>> {
  return readJson<Array<Record<string, unknown>>>(file, []);
}

function countBackupFiles(dir: string): number {
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) count += countBackupFiles(fullPath);
    else if (/\.(json|jsonl)$/.test(entry.name)) count += 1;
  }
  return count;
}

async function verifyDockerPlan(kind: string, target: string): Promise<PlanVerificationCheck[]> {
  const expectedStatus = kind === 'docker.container.start' || kind === 'docker.container.restart'
    ? 'running'
    : kind === 'docker.container.stop' ? 'exited' : '';
  try {
    const info = await docker.inspect(target);
    const state = asRecord(info.State);
    const status = String(state?.Status ?? '');
    if (!expectedStatus) {
      return [makeCheck('Docker 容器状态', Boolean(status), `容器 ${target} 当前状态：${status || '未知'}`, undefined, status)];
    }
    return [makeCheck(
      'Docker 容器状态',
      status === expectedStatus,
      `容器 ${target} 期望 ${expectedStatus}，实际 ${status || '未知'}`,
      expectedStatus,
      status
    )];
  } catch (error) {
    return [makeCheck('Docker 容器状态', false, error instanceof Error ? error.message : 'Docker 状态读取失败', expectedStatus, 'unavailable')];
  }
}

export async function verifyAppliedPlan(planId: string): Promise<PlanVerification> {
  const plan = getPlan(planId);
  plan.params = openPlanParams(plan.params) as Record<string, unknown>;
  if (plan.state !== 'applied') {
    throw new AppError('FNBOX_PRECONDITION', '只有已执行计划可以核验', `当前计划状态为 ${plan.state}`);
  }

  const checks: PlanVerificationCheck[] = [
    makeCheck('计划执行状态', true, `计划 ${plan.id} 已进入 applied 状态`, 'applied', plan.state),
  ];
  const result = asRecord(plan.result);

  if (plan.kind === 'backup.create') {
    const backupId = String(result?.id ?? plan.params.backupId ?? '');
    const record = listBackups().find((item) => item.id === backupId);
    if (!record) {
      checks.push(makeCheck('备份记录', false, `未找到备份记录 ${backupId}`, 'backup record', 'missing'));
    } else {
      let fileCount = 0;
      let directoryOk = false;
      try {
        directoryOk = fs.existsSync(record.path) && fs.statSync(record.path).isDirectory();
        if (directoryOk) fileCount = countBackupFiles(record.path);
      } catch {
        directoryOk = false;
      }
      const ok = record.status === 'success' && record.files > 0 && directoryOk && fileCount > 0;
      checks.push(makeCheck(
        '备份记录与快照目录',
        ok,
        `备份 ${record.id} 状态 ${record.status}，记录 ${record.files} 个文件，目录可读文件 ${fileCount} 个`,
        'success + non-empty snapshot',
        { status: record.status, files: record.files, directoryOk, fileCount }
      ));
    }
  } else if (plan.kind.startsWith('docker.container.')) {
    checks.push(...await verifyDockerPlan(plan.kind, plan.target));
  } else if (plan.kind === 'docker.prune') {
    const reclaimed = result?.SpaceReclaimed ?? result?.spaceReclaimed;
    checks.push(makeCheck(
      'Docker 清理结果',
      Boolean(result),
      result ? `Docker 已返回清理结果${reclaimed === undefined ? '' : `，回收空间 ${String(reclaimed)}`}` : 'Docker 未返回清理结果',
      'result object',
      result ?? null
    ));
  } else if (plan.kind === 'alerts.ack' || plan.kind === 'alerts.close') {
    const expectedStatus = plan.kind === 'alerts.ack' ? 'ack' : 'closed';
    const alert = readJsonArray(dataPath('alerts.json')).find((item) => String(item.id) === plan.target);
    const actualStatus = alert ? String(alert.status ?? '') : '';
    checks.push(makeCheck(
      '告警状态',
      actualStatus === expectedStatus,
      `告警 ${plan.target} 期望 ${expectedStatus}，实际 ${actualStatus || '不存在'}`,
      expectedStatus,
      actualStatus || 'missing'
    ));
  } else if (plan.kind === 'guard.add' || plan.kind === 'guard.remove') {
    const entries = readJsonArray(dataPath('guard.json'));
    const found = entries.some((item) => String(item.value) === plan.target);
    const expectedPresent = plan.kind === 'guard.add';
    checks.push(makeCheck(
      '防护名单',
      found === expectedPresent,
      `防护值 ${plan.target} 期望${expectedPresent ? '存在' : '不存在'}，实际${found ? '存在' : '不存在'}`,
      expectedPresent ? 'present' : 'absent',
      found ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'task.create' || plan.kind === 'task.update' || plan.kind === 'task.delete') {
    const taskId = String(result?.id ?? plan.target);
    const task = listTasks().find((item) => item.id === taskId);
    const expectedPresent = plan.kind !== 'task.delete';
    checks.push(makeCheck(
      '计划任务记录',
      Boolean(task) === expectedPresent,
      `任务 ${taskId} 期望${expectedPresent ? '存在' : '已删除'}，实际${task ? '存在' : '不存在'}`,
      expectedPresent ? 'present' : 'absent',
      task ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'task.run') {
    const status = String(result?.status ?? '');
    checks.push(makeCheck(
      '任务运行结果',
      status === 'success',
      status ? `任务运行状态为 ${status}` : '任务执行结果缺少 status 字段',
      'success',
      status || 'missing'
    ));
  } else if (plan.kind === 'sites.dns.delete') {
    const dnsId = String(result?.id ?? plan.target);
    const exists = dnsAccounts().some((account) => account.id === dnsId);
    checks.push(makeCheck(
      'DNS 账户删除读回',
      !exists,
      `DNS 账户 ${dnsId} 期望已不存在，实际${exists ? '仍存在' : '已删除'}`,
      'absent',
      exists ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'sites.cert.delete') {
    const domain = String(result?.domain ?? plan.target);
    const certificates = await managedCertificates();
    const exists = certificates.some((certificate) => certificate.domain === domain);
    checks.push(makeCheck(
      '证书删除读回',
      !exists,
      `证书 ${domain} 期望已从证书库移除，实际${exists ? '仍存在' : '已移除'}`,
      'absent',
      exists ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'sites.dns.save') {
    const id = String(result?.id ?? plan.target);
    const accounts = dnsAccounts();
    const exists = accounts.some((account) => account.id === id);
    checks.push(makeCheck(
      'DNS 账户保存读回',
      exists,
      `DNS 账户 ${id} 期望已写入账户列表，实际${exists ? '已存在' : '缺失'}`,
      'present',
      exists ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'sites.cert.selfsign' || plan.kind === 'sites.cert.upload') {
    const domain = String(result?.domain ?? plan.target);
    const certificates = await managedCertificates();
    const exists = certificates.some((certificate) => certificate.domain === domain);
    const label = plan.kind === 'sites.cert.upload' ? '上传证书入库读回' : '自签证书入库读回';
    checks.push(makeCheck(
      label,
      exists,
      `证书 ${domain} 期望已写入证书库，实际${exists ? '已存在' : '缺失'}`,
      'present',
      exists ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'sites.cert.acme-issue') {
    const domain = String(result?.domain ?? plan.target);
    const certificates = await managedCertificates();
    const certificate = certificates.find((item) => item.domain === domain);
    const site = String(result?.site ?? plan.params.site ?? '');
    let siteOk = true;
    let siteDetail = '未选择站点，仅验证证书入库';
    if (site && certificate) {
      const config = await readSiteConfig(site);
      const expectedLine = `ssl_certificate ${certificate.certPath};`;
      siteOk = config.content.includes(expectedLine);
      siteDetail = siteOk ? `${site} 已引用 ${certificate.certPath}` : `${site} 未引用 ${certificate.certPath}`;
    }
    const ok = Boolean(certificate && certificate.source === 'acme' && certificate.state !== 'bad' && siteOk);
    checks.push(makeCheck(
      'ACME 证书签发读回',
      ok,
      certificate
        ? `证书 ${domain} 来源 ${certificate.source}、状态 ${certificate.state}；${siteDetail}`
        : `证书库中未找到 ${domain}`,
      'acme-valid',
      certificate ? { source: certificate.source, state: certificate.state, certPath: certificate.certPath, site: site || null } : 'missing'
    ));
  } else if (plan.kind === 'sites.acme-account.delete') {
    const status = acmeAccountStatus();
    checks.push(makeCheck(
      'ACME 账户删除读回',
      status.exists === false,
      `ACME 本地账户期望已删除，实际${status.exists ? '仍存在' : '不存在'}`,
      'absent',
      status.exists ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'sites.acme-account.create') {
    const requestedCa = String(plan.params.ca ?? 'letsencrypt').trim().toLowerCase();
    const expectedCa = requestedCa === 'letsencrypt-staging' || requestedCa === 'staging' ? 'letsencrypt-staging' : 'letsencrypt';
    const expectedEmail = String(plan.params.email ?? '').trim();
    const status = acmeAccountStatus();
    const ok = status.exists && status.ca === expectedCa && (!expectedEmail || status.email === expectedEmail);
    checks.push(makeCheck(
      'ACME 账户创建读回',
      ok,
      `ACME 账户期望存在于 ${expectedCa}${expectedEmail ? ` 且邮箱为 ${expectedEmail}` : ''}，实际${status.exists ? `${status.ca}/${status.email || '无邮箱'}` : '不存在'}`,
      expectedCa,
      status.exists ? { ca: status.ca, email: status.email, kid: status.kid } : null
    ));
  } else if (plan.kind === 'sites.acme-account.email-update') {
    const expectedEmail = String(plan.params.email ?? '').trim();
    const status = acmeAccountStatus();
    const ok = status.exists && status.email === expectedEmail;
    checks.push(makeCheck(
      'ACME 账户邮箱更新读回',
      ok,
      `ACME 账户邮箱期望为 ${expectedEmail || '空'}，实际${status.exists ? status.email || '空' : '账户不存在'}`,
      expectedEmail || 'empty',
      status.exists ? { email: status.email, kid: status.kid } : null
    ));
  } else if (plan.kind === 'sites.backup.create') {
    const backupId = String(result?.backup ?? result?.id ?? '');
    const file = String(result?.file ?? plan.params.file ?? '');
    const backups = listSiteBackups(file);
    const found = backups.find((item) => item.id === backupId);
    const ok = Boolean(found && found.bytes > 0);
    checks.push(makeCheck(
      '站点备份列表读回',
      ok,
      `备份 ${backupId} 期望出现在 ${file} 的备份列表中且字节数大于 0，实际${found ? `${found.bytes} 字节` : '未找到'}`,
      backupId,
      found ?? null
    ));
  } else if (plan.kind === 'sites.backup.restore') {
    const restoredFrom = String(result?.restoredFrom ?? plan.params.id ?? '');
    const file = String(result?.file ?? plan.params.file ?? '');
    const backupPath = dataPath('site-backups', path.basename(restoredFrom));
    const backupContent = fs.existsSync(backupPath) ? fs.readFileSync(backupPath, 'utf8') : '';
    const config = await readSiteConfig(file);
    const ok = Boolean(backupContent) && config.content === backupContent;
    checks.push(makeCheck(
      '站点备份恢复内容读回',
      ok,
      `站点 ${file} 期望与备份 ${restoredFrom} 内容一致，实际${ok ? '一致' : `配置长度 ${config.content.length}，备份长度 ${backupContent.length}`}`,
      restoredFrom,
      { file: config.file, bytes: config.content.length }
    ));
  } else if (plan.kind === 'sites.logs.clear') {
    const file = String(result?.file ?? plan.params.file ?? plan.target);
    const logPath = String(result?.path ?? plan.params.logPath ?? plan.params.path ?? '');
    const status = await siteLogFileStatus(file, logPath);
    const ok = status.exists && status.size === 0;
    checks.push(makeCheck(
      '站点日志清空读回',
      ok,
      `日志 ${logPath} 期望截断为 0 字节，实际${status.exists ? `${status.size} 字节` : '文件不存在'}`,
      'empty',
      status
    ));
  } else if (plan.kind === 'sites.save') {
    const file = String(result?.file ?? plan.params.file ?? plan.target);
    const expectedContent = String(plan.params.content ?? '');
    const expectedEnabled = plan.params.enabled !== false;
    const config = await readSiteConfig(file);
    const ok = config.content === expectedContent && config.enabled === expectedEnabled;
    checks.push(makeCheck(
      '站点配置保存读回',
      ok,
      `站点 ${file} 期望内容长度 ${expectedContent.length}、${expectedEnabled ? '启用' : '停用'}，实际长度 ${config.content.length}、${config.enabled ? '启用' : '停用'}`,
      expectedEnabled ? 'enabled' : 'disabled',
      { file: config.file, enabled: config.enabled, bytes: config.content.length }
    ));
  } else if (plan.kind === 'certs.batch-apply') {
    const domain = String(result?.domain ?? plan.target);
    const certificates = await managedCertificates();
    const certificate = certificates.find((item) => item.domain === domain);
    const resultRows = Array.isArray(result?.results) ? result.results as Array<Record<string, unknown>> : [];
    const files = resultRows.length
      ? resultRows.filter((row) => row.ok === true).map((row) => String(row.file ?? ''))
      : (Array.isArray(plan.params.files) ? plan.params.files.map((item) => String(item)) : []);
    if (!certificate) {
      checks.push(makeCheck('批量证书应用读回', false, `证书库中未找到 ${domain}`, 'certificate', 'missing'));
    } else if (!files.length) {
      checks.push(makeCheck('批量证书应用读回', false, '执行结果缺少成功站点列表', 'sites', 'missing'));
    } else {
      const failures: string[] = [];
      for (const file of files) {
        try {
          const config = await readSiteConfig(file);
          const expectedLine = `ssl_certificate ${certificate.certPath};`;
          if (!config.content.includes(expectedLine)) failures.push(`${file} 未引用 ${certificate.certPath}`);
        } catch (error) {
          failures.push(`${file} 读取失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      checks.push(makeCheck(
        '批量证书应用读回',
        failures.length === 0,
        failures.length ? failures.join('；') : `${files.length} 个站点均引用 ${certificate.certPath}`,
        certificate.certPath,
        failures.length ? failures : `${files.length} sites`
      ));
    }
  } else if (plan.kind === 'sites.template.delete') {
    const id = String(result?.id ?? plan.target);
    const exists = listSiteTemplates().some((template) => template.id === id);
    checks.push(makeCheck(
      '站点模板删除读回',
      exists === false,
      `站点模板 ${id} 期望已删除，实际${exists ? '仍存在' : '不存在'}`,
      'absent',
      exists ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'sites.template.save') {
    const id = String(result?.id ?? plan.params.id ?? plan.target);
    const saved = listSiteTemplates().find((template) => template.id === id);
    checks.push(makeCheck(
      '站点模板保存读回',
      Boolean(saved && saved.name === String(result?.name ?? plan.params.name ?? saved.name)),
      `站点模板 ${id} 期望保存到模板库，实际${saved ? `名称为 ${saved.name}` : '不存在'}`,
      'saved',
      saved ? 'present' : 'absent'
    ));
  } else if (plan.kind === 'sites.runtime.create') {
    const id = String(result?.id ?? plan.target);
    const runtime = (await listRuntimes()).find((item) => item.id === id);
    checks.push(makeCheck(
      '运行环境创建读回',
      Boolean(runtime),
      `运行环境 ${id} 期望出现在 Docker 运行环境列表，实际${runtime ? `状态为 ${runtime.state}` : '不存在'}`,
      'present',
      runtime ? runtime.state : 'absent'
    ));
  } else if (plan.kind === 'sites.runtime.action') {
    const action = String(plan.params.action ?? '');
    const id = String(result?.id ?? plan.params.id ?? plan.target);
    const runtime = (await listRuntimes()).find((item) => item.id === id);
    if (action === 'delete') {
      checks.push(makeCheck(
        '运行环境删除读回',
        runtime === undefined,
        `运行环境 ${id} 期望已删除，实际${runtime ? `仍存在，状态 ${runtime.state}` : '不存在'}`,
        'absent',
        runtime ? runtime.state : 'absent'
      ));
    } else {
      const expectedState = action === 'stop' ? 'exited' : undefined;
      const ok = Boolean(runtime) && (expectedState ? runtime!.state === expectedState : true);
      checks.push(makeCheck(
        '运行环境动作读回',
        ok,
        `运行环境 ${id} 执行 ${action} 后期望${expectedState ?? '存在'}，实际${runtime ? `状态为 ${runtime.state}` : '不存在'}`,
        expectedState ?? 'present',
        runtime ? runtime.state : 'absent'
      ));
    }
  } else if (plan.kind === 'sites.auth.save' || plan.kind === 'sites.auth.clear') {
    const file = String(result?.file ?? plan.params.file ?? plan.target);
    const status = await siteAction('access-get', { file }, plan.actor);
    const users = Array.isArray(status.users) ? status.users.map(String) : [];
    const expectedEnabled = plan.kind === 'sites.auth.save';
    const username = String(plan.params.username ?? '');
    const ok = Boolean(status.enabled) === expectedEnabled && (!expectedEnabled || users.includes(username));
    checks.push(makeCheck(
      expectedEnabled ? '站点访问控制启用读回' : '站点访问控制关闭读回',
      ok,
      `站点 ${file} 期望 Basic Auth ${expectedEnabled ? `启用且包含 ${username}` : '关闭'}，实际${status.enabled ? `启用，用户 ${users.join(',') || '无'}` : '关闭'}`,
      expectedEnabled ? 'enabled' : 'disabled',
      status.enabled ? { enabled: true, users } : { enabled: false }
    ));
  } else if (plan.kind === 'sites.default-set') {
    const expectedFile = String(result?.file ?? plan.params.file ?? '').trim();
    const status = await siteAction('default-get', {}, plan.actor);
    const files = Array.isArray(status.files) ? status.files.map(String) : [];
    const ok = expectedFile ? files.includes(expectedFile) : files.length === 0;
    checks.push(makeCheck(
      '默认站点设置读回',
      ok,
      expectedFile
        ? `默认站点期望为 ${expectedFile}，实际${files.length ? files.join(',') : '无默认站点'}`
        : `默认站点期望已清空，实际${files.length ? files.join(',') : '无默认站点'}`,
      expectedFile || 'empty',
      files
    ));
  } else if (plan.kind === 'sites.site.toggle') {
    const expectedAction = String(plan.params.action ?? 'enable');
    const expectedEnabled = expectedAction === 'enable';
    const file = String(result?.file ?? plan.params.file ?? plan.target);
    const config = await readSiteConfig(file);
    const ok = Boolean(config.enabled) === expectedEnabled;
    checks.push(makeCheck(
      expectedEnabled ? '站点启用状态读回' : '站点停用状态读回',
      ok,
      `站点 ${file} 期望${expectedEnabled ? '启用' : '停用'}，实际${config.enabled ? '启用' : '停用'}`,
      expectedEnabled ? 'enabled' : 'disabled',
      { file: config.file, enabled: config.enabled }
    ));
  } else if (plan.kind === 'sites.batch.action') {
    const action = String(result?.action ?? plan.params.action ?? 'enable');
    const files = Array.isArray(result?.files)
      ? result.files.map(String)
      : Array.isArray(plan.params.files) ? plan.params.files.map(String) : [];
    const outcomes: Array<{ file: string; ok: boolean; detail: string }> = [];
    for (const file of files) {
      try {
        const config = await readSiteConfig(file);
        if (action === 'delete') {
          outcomes.push({ file, ok: false, detail: `删除后仍可读取 ${config.file}` });
        } else {
          const expectedEnabled = action === 'enable';
          outcomes.push({
            file,
            ok: Boolean(config.enabled) === expectedEnabled,
            detail: `期望${expectedEnabled ? '启用' : '停用'}，实际${config.enabled ? '启用' : '停用'}`
          });
        }
      } catch (error) {
        if (action === 'delete' && error instanceof AppError && error.code === 'FNBOX_NOT_FOUND') {
          outcomes.push({ file, ok: true, detail: '配置已不存在' });
        } else {
          throw error;
        }
      }
    }
    const failed = outcomes.filter((item) => !item.ok);
    checks.push(makeCheck(
      `批量站点${action === 'delete' ? '删除' : action === 'disable' ? '停用' : '启用'}读回`,
      files.length > 0 && failed.length === 0,
      failed.length
        ? `${failed.length}/${files.length} 个站点读回不符合预期：${failed.map((item) => `${item.file}(${item.detail})`).join('；')}`
        : `${files.length} 个站点均已读回符合预期`,
      action,
      outcomes
    ));
  } else if (plan.kind === 'settings.update') {
    const settings = asRecord(result);
    const keys = ['theme', 'accessMode', 'port'] as const;
    for (const key of keys) {
      if (plan.params[key] === undefined) continue;
      const expected = plan.params[key];
      const actual = settings?.[key];
      checks.push(makeCheck(`设置项 ${key}`, actual === expected, `设置 ${key} 期望 ${String(expected)}，实际 ${String(actual ?? '未知')}`, expected, actual));
    }
    if (checks.length === 1) {
      checks.push(makeCheck('设置更新结果', Boolean(settings), '设置更新已返回公开设置快照', 'settings object', settings ?? null));
    }
  } else {
    checks.push(makeCheck('执行结果留痕', result !== undefined && result !== null, result !== undefined && result !== null ? '计划执行结果已写入变更账本' : '该动作无结构化返回值，以计划状态和审计记录为准', 'result recorded', result ?? null));
  }

  const ok = checks.every((check) => check.ok);
  const failed = checks.filter((check) => !check.ok);
  const summary = ok
    ? `已核验 ${checks.length} 项，执行结果与本机状态一致。`
    : `${failed.length}/${checks.length} 项核验未通过：${failed.map((check) => check.name).join('、')}`;

  return {
    planId: plan.id,
    state: plan.state,
    verifiedAt: new Date().toISOString(),
    ok,
    summary,
    checks,
  };
}
