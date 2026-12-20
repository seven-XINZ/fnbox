import crypto from 'node:crypto';
import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import { broadcastWs } from '../core/ws-hub.js';

export type NotificationLevel = 'info' | 'success' | 'warn' | 'bad';

export interface AppNotification {
  id: string;
  at: string;
  level: NotificationLevel;
  title: string;
  body: string;
  source: string;
  ref?: string | undefined;
  read: boolean;
  readAt?: string | undefined;
  actor?: string | undefined;
  data?: unknown;
  dedupKey?: string | undefined;
  dedupCount?: number | undefined;
  lastDedupAt?: string | undefined;
  deduped?: boolean | undefined;
}

export interface NotificationInput {
  level?: NotificationLevel;
  title: string;
  body?: string;
  source?: string;
  ref?: string;
  data?: unknown;
  dedupKey?: string;
  dedupWindowMs?: number;
}

const FILE = () => dataPath('notifications.json');
const LEVELS = new Set<NotificationLevel>(['info', 'success', 'warn', 'bad']);
const MAX_ROWS = 200;
const DEFAULT_DEDUP_WINDOW_MS = 5 * 60 * 1000;
const MAX_DEDUP_WINDOW_MS = 24 * 60 * 60 * 1000;

function readAll(): AppNotification[] {
  const rows = readJson<unknown>(FILE(), []);
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is AppNotification => {
    const item = row as Partial<AppNotification>;
    return Boolean(item && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.at === 'string');
  });
}

function writeAll(rows: AppNotification[]): void {
  writeJson(FILE(), rows.slice(0, MAX_ROWS));
}

function normalizeLevel(value: unknown): NotificationLevel {
  return LEVELS.has(value as NotificationLevel) ? value as NotificationLevel : 'info';
}

export function listNotifications(limit = 50): AppNotification[] {
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  return readAll()
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, safeLimit);
}

export function unreadNotificationCount(): number {
  return readAll().filter((item) => !item.read).length;
}

function normalizeDedupWindow(input: number | undefined): number {
  if (input === undefined || !Number.isFinite(input)) return DEFAULT_DEDUP_WINDOW_MS;
  return Math.max(1_000, Math.min(MAX_DEDUP_WINDOW_MS, Math.floor(input)));
}

function findDedupCandidate(rows: AppNotification[], dedupKey: string, windowMs: number, now: number): AppNotification | undefined {
  return rows.find((item) => {
    if (item.dedupKey !== dedupKey || item.read) return false;
    const age = now - Date.parse(item.at);
    return Number.isFinite(age) && age >= 0 && age <= windowMs;
  });
}

export function createNotification(input: NotificationInput, actor = 'system'): AppNotification {
  const title = String(input.title ?? '').trim().slice(0, 160);
  if (!title) throw new AppError('FNBOX_BAD_REQUEST', '通知标题不能为空', '填写便于识别的标题');
  const dedupKey = input.dedupKey ? String(input.dedupKey).trim().slice(0, 200) : '';
  const windowMs = normalizeDedupWindow(input.dedupWindowMs);
  const now = Date.now();
  const rows = readAll();

  if (dedupKey) {
    const existing = findDedupCandidate(rows, dedupKey, windowMs, now);
    if (existing) {
      existing.level = normalizeLevel(input.level);
      existing.title = title;
      existing.body = String(input.body ?? '').trim().slice(0, 1000);
      existing.source = String(input.source ?? existing.source).trim().slice(0, 80) || existing.source;
      existing.ref = input.ref ? String(input.ref).slice(0, 200) : existing.ref;
      existing.data = input.data ?? existing.data ?? null;
      existing.dedupCount = (Number(existing.dedupCount) || 1) + 1;
      existing.lastDedupAt = new Date(now).toISOString();
      existing.read = false;
      existing.readAt = undefined;
      writeAll(rows);
      audit(actor, 'notification.dedup', existing.id, {
        dedupKey,
        count: existing.dedupCount,
        source: existing.source,
        title: existing.title
      });
      broadcastWs('notification', existing);
      return { ...existing, deduped: true };
    }
  }

  const item: AppNotification = {
    id: `N-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`,
    at: new Date(now).toISOString(),
    level: normalizeLevel(input.level),
    title,
    body: String(input.body ?? '').trim().slice(0, 1000),
    source: String(input.source ?? 'system').trim().slice(0, 80) || 'system',
    ref: input.ref ? String(input.ref).slice(0, 200) : undefined,
    read: false,
    actor: actor.slice(0, 80),
    data: input.data ?? null,
    ...(dedupKey ? { dedupKey, dedupCount: 1 } : {}),
  };
  rows.unshift(item);
  writeAll(rows);
  audit(actor, 'notification.create', item.id, { level: item.level, source: item.source, title: item.title, dedupKey: dedupKey || undefined });
  broadcastWs('notification', item);
  return item;
}

export function markNotificationRead(id: string, actor: string): AppNotification {
  const rows = readAll();
  const item = rows.find((row) => row.id === id);
  if (!item) throw new AppError('FNBOX_NOT_FOUND', '通知不存在', '刷新通知中心后重试');
  if (!item.read) {
    item.read = true;
    item.readAt = new Date().toISOString();
    writeAll(rows);
    audit(actor, 'notification.read', item.id, { source: item.source });
    broadcastWs('notification.read', { id: item.id, read: true });
  }
  return item;
}

export function markAllNotificationsRead(actor: string): number {
  const rows = readAll();
  const now = new Date().toISOString();
  let count = 0;
  for (const item of rows) {
    if (!item.read) {
      item.read = true;
      item.readAt = now;
      count += 1;
    }
  }
  if (count) {
    writeAll(rows);
    audit(actor, 'notification.read-all', 'notifications', { count });
    broadcastWs('notification.read-all', { count });
  }
  return count;
}

export function deleteNotification(id: string, actor: string): void {
  const rows = readAll();
  const next = rows.filter((row) => row.id !== id);
  if (next.length === rows.length) throw new AppError('FNBOX_NOT_FOUND', '通知不存在', '刷新通知中心后重试');
  writeAll(next);
  audit(actor, 'notification.delete', id, {});
  broadcastWs('notification.delete', { id });
}
