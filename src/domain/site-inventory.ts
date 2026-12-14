import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import type { OpenRestySnapshot, SiteInfo } from './sites.js';

export type SiteInventoryStatus = 'registered' | 'external' | 'disabled' | 'global' | 'unparsed';

export interface SiteInventoryRecord {
  file: string;
  domains: string[];
  type: string;
  target: string;
  certificate: string;
  source: 'scan';
  status: 'registered';
  importedAt: string;
  updatedAt: string;
  actor: string;
  note?: string;
}

export interface SiteInventoryItem {
  file: string;
  domain: string;
  domains: string[];
  type: string;
  enabled: boolean;
  global: boolean;
  target: string;
  certificate: string;
  status: SiteInventoryStatus;
  registered: boolean;
  conflict: boolean;
  conflictDomains: string[];
  importedAt?: string;
  note?: string;
}

export interface SiteInventoryConflictGroup {
  domain: string;
  files: string[];
}

export interface SiteInventoryReport {
  checkedAt: string;
  total: number;
  registered: number;
  external: number;
  disabled: number;
  global: number;
  unparsed: number;
  conflicts: number;
  items: SiteInventoryItem[];
  conflictGroups: SiteInventoryConflictGroup[];
}

const INVENTORY_FILE = () => dataPath('sites-inventory.json');

export function readSiteInventory(): Record<string, SiteInventoryRecord> {
  return readJson<Record<string, SiteInventoryRecord>>(INVENTORY_FILE(), {});
}

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^\*\./, '');
}

function siteDomains(site: SiteInfo): string[] {
  return [...new Set(site.domain.split(/[，,\s]+/).map((item) => item.trim()).filter(Boolean))];
}

function conflictGroupsFor(sites: SiteInfo[]): SiteInventoryConflictGroup[] {
  const byDomain = new Map<string, string[]>();
  for (const site of sites.filter((item) => item.enabled && !item.global)) {
    for (const domain of siteDomains(site)) {
      const key = normalizeDomain(domain);
      if (!key || key === '_') continue;
      const files = byDomain.get(key) ?? [];
      if (!files.includes(site.file)) files.push(site.file);
      byDomain.set(key, files);
    }
  }
  return [...byDomain.entries()]
    .filter(([, files]) => files.length > 1)
    .map(([domain, files]) => ({ domain, files: [...files].sort() }))
    .sort((a, b) => a.domain.localeCompare(b.domain, 'zh-CN'));
}

export function buildSiteInventory(
  snapshot: Pick<OpenRestySnapshot, 'sites' | 'globals' | 'checkedAt'>,
  records: Record<string, SiteInventoryRecord> = readSiteInventory()
): SiteInventoryReport {
  const all = [...snapshot.sites, ...snapshot.globals];
  const conflictGroups = conflictGroupsFor(snapshot.sites);
  const conflictFiles = new Set(conflictGroups.flatMap((group) => group.files));
  const items: SiteInventoryItem[] = all.map((site) => {
    const record = records[site.file];
    const conflict = conflictFiles.has(site.file);
    let status: SiteInventoryStatus;
    if (record) status = 'registered';
    else if (site.global) status = 'global';
    else if (!site.enabled) status = 'disabled';
    else if (site.type === '其他' && !site.upstream && !site.root) status = 'unparsed';
    else status = 'external';
    return {
      file: site.file,
      domain: site.domain,
      domains: siteDomains(site),
      type: site.type,
      enabled: site.enabled,
      global: site.global,
      target: site.upstream || site.root || '',
      certificate: site.certificate,
      status,
      registered: Boolean(record),
      conflict,
      conflictDomains: conflictGroups.filter((group) => group.files.includes(site.file)).map((group) => group.domain),
      ...(record?.importedAt ? { importedAt: record.importedAt } : {}),
      note: record?.note || site.note || ''
    };
  });

  const count = (status: SiteInventoryStatus) => items.filter((item) => item.status === status).length;
  return {
    checkedAt: snapshot.checkedAt,
    total: items.length,
    registered: count('registered'),
    external: count('external'),
    disabled: count('disabled'),
    global: count('global'),
    unparsed: count('unparsed'),
    conflicts: conflictGroups.length,
    items,
    conflictGroups
  };
}

export async function importSiteInventory(
  files: string[],
  snapshot: OpenRestySnapshot,
  actor: string
): Promise<{ imported: string[]; skipped: string[]; report: SiteInventoryReport }> {
  const wanted = [...new Set(files.map((file) => String(file).trim()).filter(Boolean))];
  if (!wanted.length) throw new AppError('FNBOX_BAD_REQUEST', '请选择要登记的站点', '至少选择一个当前快照中的业务站点配置');

  const records = readSiteInventory();
  const byFile = new Map([...snapshot.sites, ...snapshot.globals].map((site) => [site.file, site]));
  const imported: string[] = [];
  const skipped: string[] = [];
  const now = new Date().toISOString();

  for (const file of wanted) {
    const site = byFile.get(file);
    if (!site || site.global) {
      skipped.push(file);
      continue;
    }
    records[file] = {
      file,
      domains: siteDomains(site),
      type: site.type,
      target: site.upstream || site.root || '',
      certificate: site.certificate,
      source: 'scan',
      status: 'registered',
      importedAt: records[file]?.importedAt ?? now,
      updatedAt: now,
      actor,
      note: records[file]?.note || site.note || ''
    };
    imported.push(file);
  }

  if (!imported.length) {
    throw new AppError('FNBOX_BAD_REQUEST', '没有可导入的站点', '只支持当前快照中的业务站点配置；全局配置和不存在的文件会被跳过');
  }

  writeJson(INVENTORY_FILE(), records);
  audit(actor, 'sites.inventory-import', 'sites-inventory', { imported, skipped }, { count: imported.length });
  return { imported, skipped, report: buildSiteInventory(snapshot, records) };
}
