import path from 'node:path';
import { AppError } from '../core/errors.js';
import { dataPath, listJsonlFiles, readJsonl } from '../core/store.js';
import { listSiteBackups } from './sites.js';

export type SiteChangeEvent = {
  id: string;
  ts: string;
  kind: 'config' | 'reload' | 'lifecycle' | 'backup' | 'restore' | 'delete' | 'access' | 'certificate' | 'inventory' | 'logs' | 'metadata' | 'default' | 'engine' | 'other';
  title: string;
  actor: string;
  action: string;
  target: string;
  detail: Record<string, unknown>;
  source: 'audit' | 'backup';
};

export type SiteChangesResponse = {
  file: string;
  domain: string;
  generatedAt: string;
  events: SiteChangeEvent[];
};

const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,90}\.conf(?:\.disabled)?$/;

function normalizeSiteFile(input: string): string {
  const file = path.basename(String(input ?? '').trim());
  if (!FILE_RE.test(file)) throw new AppError('FNBOX_BAD_REQUEST', '站点配置文件名不合法', '只允许字母、数字、点、下划线、短横线，并以 .conf 结尾');
  return file;
}

function eventKind(action: string): SiteChangeEvent['kind'] {
  if (action === 'sites.save') return 'config';
  if (action === 'sites.reload' || action === 'sites.test') return 'reload';
  if (action === 'sites.backup') return 'backup';
  if (action === 'sites.restore') return 'restore';
  if (action === 'sites.delete') return 'delete';
  if (action === 'sites.access' || action === 'sites.access-clear') return 'access';
  if (action === 'sites.logs-clear') return 'logs';
  if (action === 'sites.meta') return 'metadata';
  if (action === 'sites.default' || action === 'sites.default-pages.set') return 'default';
  if (action === 'sites.inventory-import') return 'inventory';
  if (action === 'sites.engine.install') return 'engine';
  if (action.startsWith('certs.')) return 'certificate';
  if (['sites.start', 'sites.stop', 'sites.restart', 'sites.enable', 'sites.disable'].includes(action)) return 'lifecycle';
  return 'other';
}

function eventTitle(action: string, kind: SiteChangeEvent['kind']): string {
  const titles: Record<SiteChangeEvent['kind'], string> = {
    config: '配置保存',
    reload: '配置检查或重载',
    lifecycle: '站点启停',
    backup: '配置备份',
    restore: '备份恢复',
    delete: '站点删除',
    access: '访问控制变更',
    certificate: '证书变更',
    inventory: '接管登记',
    logs: '日志清理',
    metadata: '分组或备注变更',
    default: '默认站点变更',
    engine: '网站引擎安装',
    other: '站点相关操作',
  };
  return titles[kind] ?? action;
}

function rowMatchesSite(row: Record<string, unknown>, file: string, domain: string): boolean {
  const haystack = JSON.stringify(row).toLowerCase();
  if (haystack.includes(file.toLowerCase())) return true;
  return Boolean(domain && domain.length >= 3 && haystack.includes(domain.toLowerCase()));
}

function auditEvents(file: string, domain: string): SiteChangeEvent[] {
  const events: SiteChangeEvent[] = [];
  const files = listJsonlFiles('audit');

  files.forEach((auditFile, fileIndex) => {
    const rows = readJsonl<Record<string, unknown>>(dataPath('audit', auditFile), 500);
    rows.forEach((row, rowIndex) => {
      if (!rowMatchesSite(row, file, domain)) return;
      const action = String(row.action ?? 'unknown');
      const kind = eventKind(action);
      const detail = (row.detail && typeof row.detail === 'object' ? row.detail : {}) as Record<string, unknown>;
      events.push({
        id: `audit-${fileIndex}-${rowIndex}-${action}`,
        ts: String(row.ts ?? ''),
        kind,
        title: eventTitle(action, kind),
        actor: String(row.actor ?? 'unknown'),
        action,
        target: String(row.target ?? ''),
        detail,
        source: 'audit',
      });
    });
  });

  return events;
}

function backupEvents(file: string): SiteChangeEvent[] {
  return listSiteBackups(file).map((backup) => ({
    id: `backup-${backup.id}`,
    ts: backup.createdAt,
    kind: 'backup' as const,
    title: '配置备份文件',
    actor: 'system',
    action: 'sites.backup-file',
    target: backup.backup,
    detail: { bytes: backup.bytes, backup: backup.backup },
    source: 'backup' as const,
  }));
}

export function listSiteChanges(fileInput: string, domainInput = '', limitInput = 100): SiteChangesResponse {
  const file = normalizeSiteFile(fileInput);
  const domain = String(domainInput ?? '').trim().slice(0, 253);
  const limit = Math.min(200, Math.max(10, Number(limitInput) || 100));
  const events = [...auditEvents(file, domain), ...backupEvents(file)]
    .filter((event) => Boolean(event.ts))
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .slice(0, limit);

  return { file, domain, generatedAt: new Date().toISOString(), events };
}
