import { registerPlanExecutor } from '../core/plan-executor-registry.js';
import { AppError } from '../core/errors.js';
import { dataPath, readJson, writeJson } from '../core/store.js';
import { createAcmeAccount, deleteAcmeAccount, updateAcmeAccountEmail } from './acme.js';
import { batchApplyCert, certDelete, certIssue, certSelfSign, certUpload, dnsSave } from './certs.js';
import { createRuntime, deleteSiteTemplate, runtimeAction, saveSiteTemplate } from './site-extras.js';
import { backupSite, clearSiteLog, restoreSiteBackup, siteAction, siteBatch } from './sites.js';

registerPlanExecutor({
  id: 'alerts.status',
  kinds: ['alerts.ack', 'alerts.close'],
  async execute({ plan }) {
    const file = dataPath('alerts.json');
    const alerts = readJson<Array<Record<string, unknown>>>(file, []);
    const found = alerts.find((alert) => String(alert.id) === plan.target) ?? null;
    if (found) {
      found.status = plan.kind === 'alerts.ack' ? 'ack' : 'closed';
      writeJson(file, alerts);
    }
    return {
      before: found,
      result: { updated: Boolean(found) },
    };
  },
});

registerPlanExecutor({
  id: 'sites.dns.delete',
  kinds: ['sites.dns.delete'],
  async execute({ plan, actor }) {
    const id = String(plan.target || plan.params.id || '');
    const result = dnsSave({ action: 'delete', id, confirm: 'APPLY' }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.dns.save',
  kinds: ['sites.dns.save'],
  async execute({ plan, actor }) {
    const result = dnsSave({
      action: String(plan.params.action ?? 'create'),
      id: String(plan.params.id ?? plan.target ?? ''),
      name: String(plan.params.name ?? ''),
      zone: String(plan.params.zone ?? ''),
      accessKeyId: String(plan.params.accessKeyId ?? ''),
      accessKeySecret: String(plan.params.accessKeySecret ?? ''),
      enabled: plan.params.enabled !== false,
      confirm: 'APPLY'
    }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.cert.delete',
  kinds: ['sites.cert.delete'],
  async execute({ plan, actor }) {
    const domain = String(plan.target || plan.params.domain || '');
    const force = plan.params.force === true || plan.params.force === 'YES';
    const result = await certDelete({ domain, force, confirm: 'DELETE' }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.cert.selfsign',
  kinds: ['sites.cert.selfsign'],
  async execute({ plan, actor }) {
    const domain = String(plan.target || plan.params.domain || '');
    const result = await certSelfSign({
      domain,
      altNames: String(plan.params.altNames ?? ''),
      days: Number(plan.params.days ?? 365),
      site: String(plan.params.site ?? '')
    }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.cert.upload',
  kinds: ['sites.cert.upload'],
  async execute({ plan, actor }) {
    const domain = String(plan.target || plan.params.domain || '');
    const result = await certUpload({
      domain,
      altNames: String(plan.params.altNames ?? ''),
      cert: String(plan.params.cert ?? ''),
      key: String(plan.params.key ?? ''),
      site: String(plan.params.site ?? ''),
      source: 'upload'
    }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.cert.acme-issue',
  kinds: ['sites.cert.acme-issue'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const domain = String(p.domain ?? plan.target ?? '').trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9.-]{0,251})$/.test(domain) || !domain.includes('.')) {
      throw new AppError('FNBOX_BAD_REQUEST', '证书域名不合法', '填写类似 app.example.com 的完整域名');
    }
    const accountId = String(p.accountId ?? '').trim();
    if (!accountId) throw new AppError('FNBOX_BAD_REQUEST', '缺少 DNS 账户', '先在 DNS 账户中创建并启用阿里云账户');
    const site = String(p.site ?? '').trim();
    if (site && !/^[A-Za-z0-9._-]+\.conf(?:\.disabled)?$/.test(site)) {
      throw new AppError('FNBOX_BAD_REQUEST', '站点配置文件名不合法', '选择需要应用证书的站点，或留空仅入库');
    }
    const result = await certIssue({
      domain,
      altNames: String(p.altNames ?? ''),
      accountId,
      site
    }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.acme-account.delete',
  kinds: ['sites.acme-account.delete'],
  async execute({ plan, actor }) {
    const result = deleteAcmeAccount(actor, 'APPLY');
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.acme-account.create',
  kinds: ['sites.acme-account.create'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const result = await createAcmeAccount({
      email: String(p.email ?? ''),
      ca: String(p.ca ?? 'letsencrypt'),
      force: p.force === true || p.force === 'YES',
      confirm: 'APPLY'
    }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.acme-account.email-update',
  kinds: ['sites.acme-account.email-update'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const result = await updateAcmeAccountEmail(String(p.email ?? ''), actor, 'APPLY');
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.backup.create',
  kinds: ['sites.backup.create'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const file = String(p.file ?? plan.target ?? '').trim();
    if (!file || !/^[A-Za-z0-9._-]+\.conf(?:\.disabled)?$/.test(file)) {
      throw new AppError('FNBOX_BAD_REQUEST', '站点配置文件名不合法', '选择需要备份的站点配置');
    }
    const result = await backupSite(file, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.backup.restore',
  kinds: ['sites.backup.restore'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const id = String(p.id ?? plan.target ?? '').trim();
    if (!id || !/^[A-Za-z0-9._-]+\.conf$/.test(id)) {
      throw new AppError('FNBOX_BAD_REQUEST', '备份文件名不合法', '从站点备份列表选择');
    }
    const result = await restoreSiteBackup(id, actor, 'APPLY');
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.logs.clear',
  kinds: ['sites.logs.clear'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const file = String(p.file ?? plan.target ?? '').trim();
    const logPath = String(p.logPath ?? p.path ?? '').trim();
    if (!file || !/^[A-Za-z0-9._-]+\.conf(?:\.disabled)?$/.test(file)) {
      throw new AppError('FNBOX_BAD_REQUEST', '站点配置文件名不合法', '选择需要清空日志的站点');
    }
    if (!logPath) throw new AppError('FNBOX_BAD_REQUEST', '缺少日志文件路径', '从站点日志列表选择可清空的文件');
    const result = await clearSiteLog(file, logPath, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.save',
  kinds: ['sites.save'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const file = String(p.file ?? plan.target ?? '').trim();
    const content = String(p.content ?? '');
    if (!file || !/^[A-Za-z0-9._-]+\.conf(?:\.disabled)?$/.test(file)) {
      throw new AppError('FNBOX_BAD_REQUEST', '站点配置文件名不合法', '选择需要保存的站点配置');
    }
    if (!content.trim()) throw new AppError('FNBOX_BAD_REQUEST', '配置内容为空', '填写 Nginx server 配置');
    if (content.length > 120_000) throw new AppError('FNBOX_BAD_REQUEST', '配置超过 120KB', '拆分或精简配置');
    if (content.includes('\0')) throw new AppError('FNBOX_BAD_REQUEST', '配置包含非法空字符', '移除空字符');
    const result = await siteAction('save', { file, content, enabled: p.enabled !== false, confirm: 'APPLY' }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'certs.batch-apply',
  kinds: ['certs.batch-apply'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const domain = String(p.domain ?? plan.target ?? '').trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9.-]{0,251})$/.test(domain) || !domain.includes('.')) {
      throw new AppError('FNBOX_BAD_REQUEST', '证书域名不合法', '填写类似 app.example.com 的完整域名');
    }
    const rawFiles = Array.isArray(p.files) ? p.files : [];
    const files = [...new Set(rawFiles.map((item) => String(item ?? '').trim()).filter(Boolean))].slice(0, 20);
    if (!files.length) throw new AppError('FNBOX_BAD_REQUEST', '没有选中站点', '先勾选需要应用证书的站点');
    for (const file of files) {
      if (!/^[A-Za-z0-9._-]+\.conf(?:\.disabled)?$/.test(file)) {
        throw new AppError('FNBOX_BAD_REQUEST', '站点配置文件名不合法', '只允许选择 OpenResty 站点配置文件');
      }
    }
    const result = await batchApplyCert(files, domain, actor, 'APPLY');
    if (Number(result.failed ?? 0) > 0) {
      const firstFailure = Array.isArray(result.results)
        ? result.results.find((item) => item && item.ok === false) as { file?: string; reason?: string } | undefined
        : undefined;
      throw new AppError(
        'FNBOX_PRECONDITION',
        `批量证书应用存在失败站点：${firstFailure?.file ?? ''} ${firstFailure?.reason ?? ''}`.trim(),
        '检查站点 HTTPS 配置、证书路径和 reload 错误；已成功站点不会自动回滚'
      );
    }
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.template.delete',
  kinds: ['sites.template.delete'],
  async execute({ plan, actor }) {
    const id = String(plan.target || plan.params.id || '');
    const result = deleteSiteTemplate(id, actor, 'APPLY');
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.template.save',
  kinds: ['sites.template.save'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const result = saveSiteTemplate({
      id: String(p.id ?? ''),
      name: String(p.name ?? ''),
      type: String(p.type ?? ''),
      summary: String(p.summary ?? ''),
      config: String(p.config ?? ''),
      files: (p.files as Record<string, string> | undefined) ?? {},
      vars: p.vars,
      zipBase64: String(p.zipBase64 ?? ''),
    }, actor, 'APPLY');
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.runtime.create',
  kinds: ['sites.runtime.create'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const result = await createRuntime({
      kind: String(p.kind ?? ''),
      name: String(p.name ?? ''),
      image: String(p.image ?? ''),
      port: Number(p.port ?? 0),
      containerPort: Number(p.containerPort ?? 0),
      env: String(p.env ?? ''),
      command: String(p.command ?? ''),
      memoryMb: Number(p.memoryMb ?? 0),
      cpus: Number(p.cpus ?? 0),
    }, actor, 'APPLY');
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.runtime.action',
  kinds: ['sites.runtime.action'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const action = String(p.action ?? plan.target ?? '');
    const allowed = new Set(['start', 'stop', 'restart', 'delete', 'ext', 'cache']);
    if (!allowed.has(action)) {
      throw new AppError('FNBOX_BAD_REQUEST', '未知运行环境动作', '使用 start/stop/restart/delete/ext/cache');
    }
    const id = String(p.id ?? plan.target ?? '');
    const result = await runtimeAction(action, id, actor, {
      extension: String(p.extension ?? ''),
      source: String(p.source ?? 'builtin'),
      confirm: 'APPLY',
    });
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.auth',
  kinds: ['sites.auth.save', 'sites.auth.clear'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const file = String(p.file ?? plan.target ?? '').trim();
    if (!file) throw new AppError('FNBOX_BAD_REQUEST', '缺少站点配置文件', '选择需要设置访问控制的站点');

    if (plan.kind === 'sites.auth.save') {
      const username = String(p.username ?? '').trim();
      const password = String(p.password ?? '');
      if (!username || !/^[A-Za-z0-9_.-]{1,64}$/.test(username)) {
        throw new AppError('FNBOX_BAD_REQUEST', 'Basic Auth 用户名不合法', '使用 1-64 位字母、数字、点、下划线或连字符');
      }
      if (!password || password.length > 128 || /\n/.test(password)) {
        throw new AppError('FNBOX_BAD_REQUEST', '密码长度需为 1-128 位且不能换行', '修改密码后重试');
      }
      const result = await siteAction('access', { file, username, password, confirm: 'APPLY' }, actor);
      return { result, before: null };
    }

    const result = await siteAction('access-clear', { file, confirm: 'APPLY' }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.default-set',
  kinds: ['sites.default-set'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const file = String(p.file ?? plan.target ?? '').trim();
    if (file && !/^[A-Za-z0-9._-]+\.conf$/.test(file)) {
      throw new AppError('FNBOX_BAD_REQUEST', '默认站点文件名不合法', '选择站点配置文件或清空默认站点');
    }
    const result = await siteAction('default-set', { file, confirm: 'APPLY' }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.site.toggle',
  kinds: ['sites.site.toggle'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const action = String(p.action ?? '').trim();
    if (!['enable', 'disable'].includes(action)) {
      throw new AppError('FNBOX_BAD_REQUEST', '站点启停动作不合法', '使用 enable 或 disable');
    }
    const file = String(p.file ?? plan.target ?? '').trim();
    if (!file) throw new AppError('FNBOX_BAD_REQUEST', '缺少站点配置文件', '选择需要启用或停用的站点');
    const result = await siteAction(action as 'enable' | 'disable', { file, confirm: 'APPLY' }, actor);
    return { result, before: null };
  },
});

registerPlanExecutor({
  id: 'sites.batch.action',
  kinds: ['sites.batch.action'],
  async execute({ plan, actor }) {
    const p = plan.params as Record<string, unknown>;
    const action = String(p.action ?? '').trim();
    if (!['enable', 'disable', 'delete'].includes(action)) {
      throw new AppError('FNBOX_BAD_REQUEST', '批量站点动作不合法', '使用 enable、disable 或 delete');
    }
    const files = Array.isArray(p.files)
      ? [...new Set(p.files.map((item) => String(item ?? '').trim()).filter(Boolean))].slice(0, 50)
      : [];
    if (!files.length) throw new AppError('FNBOX_BAD_REQUEST', '没有选中站点', '先勾选至少一个站点');
    const result = await siteBatch(action as 'enable' | 'disable' | 'delete', files, actor, 'APPLY');
    return { result, before: null };
  },
});
