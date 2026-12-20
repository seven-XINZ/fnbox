import { api } from './client';

export type NotificationLevel = 'info' | 'success' | 'warn' | 'bad';

export interface AppNotification {
  id: string;
  at: string;
  level: NotificationLevel;
  title: string;
  body: string;
  source: string;
  ref?: string;
  read: boolean;
  readAt?: string;
  actor?: string;
  data?: unknown;
  dedupKey?: string;
  dedupCount?: number;
  lastDedupAt?: string;
  deduped?: boolean;
}

export interface NotificationList {
  items: AppNotification[];
  unread: number;
}

export interface NotificationInput {
  level?: NotificationLevel;
  title: string;
  body?: string;
  source?: string;
  ref?: string;
  data?: unknown;
}

export function listNotifications(limit = 50): Promise<NotificationList> {
  return api<NotificationList>(`/api/v1/notifications?limit=${limit}`);
}

export function createNotification(input: NotificationInput): Promise<AppNotification> {
  return api<AppNotification>('/api/v1/notifications', { method: 'POST', body: JSON.stringify(input) });
}

export function markNotificationRead(id: string): Promise<AppNotification> {
  return api<AppNotification>('/api/v1/notifications/read', { method: 'POST', body: JSON.stringify({ id }) });
}

export function markAllNotificationsRead(): Promise<{ updated: number }> {
  return api<{ updated: number }>('/api/v1/notifications/read', { method: 'POST', body: JSON.stringify({}) });
}

export function deleteNotification(id: string): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>(`/api/v1/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
