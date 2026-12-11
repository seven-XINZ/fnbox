import { request, status as t5Status } from '../adapters/t5.js';

export interface FnosNotificationModule {
  id: number;
  label: string;
}

export interface FnosNotification {
  id: string;
  title: string;
  content: string;
  level: 'info' | 'warn' | 'bad';
  levelValue: number;
  module: number;
  moduleLabel: string;
  username: string;
  eventtm: number;
  at: string;
  source: 'fnos-eventlogger';
  raw: unknown;
}

export interface FnosNotificationSnapshot {
  available: boolean;
  authorized: boolean;
  source: 't5-eventlogger';
  total: number;
  page: number;
  pageSize: number;
  modules: FnosNotificationModule[];
  items: FnosNotification[];
  error?: string;
}

const DEFAULT_MODULES: FnosNotificationModule[] = [
  { id: -1, label: '全部' },
  { id: 0, label: '系统' },
  { id: 1, label: '登录连接' },
  { id: 2, label: '文件传输' },
  { id: 3, label: '硬盘存储' }
];

const MODULE_FALLBACK_LABELS: Record<number, string> = {
  '-1': '全部',
  0: '系统',
  1: '登录连接',
  2: '文件传输',
  3: '硬盘存储'
};

export function clampQueryInt(value: string | null, min: number, max: number, fallback: number): number {
  if (value === null || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function normalizeFnosModules(value: unknown): FnosNotificationModule[] {
  const rows = asArray(asRecord(value).data ?? value);
  const modules = rows
    .map((row) => {
      const item = asRecord(row);
      const id = Number(item.id);
      const label = String(item.label ?? item.name ?? '').trim();
      return Number.isFinite(id) && label ? { id, label } : null;
    })
    .filter((item): item is FnosNotificationModule => Boolean(item));
  return modules.length ? modules : DEFAULT_MODULES;
}

export function normalizeFnosNotifications(input: {
  rows?: unknown;
  total?: unknown;
  modules?: unknown;
  page?: number;
  pageSize?: number;
}): Pick<FnosNotificationSnapshot, 'total' | 'modules' | 'items'> {
  const modules = normalizeFnosModules(input.modules);
  const moduleLabels = new Map(modules.map((item) => [item.id, item.label]));
  const rows = asArray(input.rows);
  const items: FnosNotification[] = rows.map((row, index) => {
    const item = asRecord(row);
    const eventtm = Number(item.eventtm ?? item.time ?? 0);
    const levelValue = Number(item.level ?? 0);
    const parsedModule = Number(item.module);
    const module = Number.isFinite(parsedModule) ? parsedModule : -1;
    const moduleLabel = module >= 0
      ? (moduleLabels.get(module) ?? MODULE_FALLBACK_LABELS[module] ?? '飞牛通知')
      : '飞牛通知';
    const content = String(item.content ?? item.message ?? item.title ?? '飞牛通知').trim();
    const id = String(item.id ?? `${eventtm || 'no-time'}-${module}-${index}-${content.slice(0, 48)}`);
    const level: FnosNotification['level'] = levelValue >= 2 ? 'bad' : levelValue === 1 ? 'warn' : 'info';
    return {
      id,
      title: moduleLabel,
      content,
      level,
      levelValue,
      module,
      moduleLabel,
      username: String(item.username ?? item.user ?? 'system'),
      eventtm: Number.isFinite(eventtm) ? eventtm : 0,
      at: eventtm > 0 ? new Date(eventtm * 1000).toISOString() : '',
      source: 'fnos-eventlogger',
      raw: row
    };
  });
  const total = Number(input.total ?? items.length);
  return { total: Number.isFinite(total) ? total : items.length, modules, items };
}

export async function getFnosNotifications(uid: string, query: URLSearchParams): Promise<FnosNotificationSnapshot> {
  const page = clampQueryInt(query.get('page'), 1, 1000, 1);
  const pageSize = clampQueryInt(query.get('pageSize'), 10, 200, 50);
  const level = clampQueryInt(query.get('level'), -1, 3, -1);
  const module = clampQueryInt(query.get('module'), -1, 3, -1);
  const session = t5Status(uid);
  if (!session.authorized) {
    return {
      available: false,
      authorized: false,
      source: 't5-eventlogger',
      total: 0,
      page,
      pageSize,
      modules: DEFAULT_MODULES,
      items: [],
      error: '尚未完成飞牛 T5 日志授权；在「接入与令牌」完成授权后即可读取飞牛通知。'
    };
  }

  const [modulesResult, listResult] = await Promise.allSettled([
    request(uid, 'appcgi.eventlogger.common.moduleList', { locale: 'zh-CN' }),
    request(uid, 'appcgi.eventlogger.common.list', {
      level,
      module,
      page,
      pageSize,
      locale: 'zh-CN'
    })
  ]);

  const modules = modulesResult.status === 'fulfilled'
    ? normalizeFnosModules(modulesResult.value)
    : DEFAULT_MODULES;

  if (listResult.status === 'rejected') {
    const error = listResult.reason instanceof Error ? listResult.reason.message : String(listResult.reason);
    return {
      available: false,
      authorized: true,
      source: 't5-eventlogger',
      total: 0,
      page,
      pageSize,
      modules,
      items: [],
      error: `飞牛通知读取失败：${error}`
    };
  }

  const envelope = asRecord(listResult.value);
  const data = asRecord(envelope.data ?? envelope);
  const normalized = normalizeFnosNotifications({
    rows: data.rows,
    total: data.total,
    modules,
    page,
    pageSize
  });

  return {
    available: true,
    authorized: true,
    source: 't5-eventlogger',
    total: normalized.total,
    page,
    pageSize,
    modules: normalized.modules,
    items: normalized.items
  };
}
