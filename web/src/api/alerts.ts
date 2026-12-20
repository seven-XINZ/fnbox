import { api } from './client';

export interface AlertRow {
  id: string;
  ts?: string;
  time?: string;
  level?: string;
  source?: string;
  message?: string;
  status?: string;
  [key: string]: unknown;
}

export interface AlertRule {
  id: string;
  metric: 'cpu' | 'mem' | 'disk' | string;
  threshold: number;
  level: 'warn' | 'bad' | string;
  enabled: boolean;
  updatedAt?: string;
  [key: string]: unknown;
}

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
  [key: string]: unknown;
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

export function fetchAlerts(signal?: AbortSignal): Promise<AlertRow[]> {
  return api<AlertRow[]>('/api/v1/alerts', { signal });
}

export function fetchFnosNotifications(
  params: Record<string, string | number> = {},
  signal?: AbortSignal
): Promise<FnosNotificationSnapshot> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) query.set(key, String(value));
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return api<FnosNotificationSnapshot>(`/api/v1/alerts/fnos-notifications${suffix}`, { signal });
}

export function fetchAlertRules(signal?: AbortSignal): Promise<AlertRule[]> {
  return api<AlertRule[]>('/api/v1/alerts/rules', { signal });
}

export function createAlertRule(
  input: Pick<AlertRule, 'metric' | 'threshold' | 'level' | 'enabled'>,
  confirm = 'YES'
): Promise<{ id: string }> {
  return api('/api/v1/alerts/rules', { method: 'POST', body: JSON.stringify({ ...input, confirm }) });
}

export function updateAlertRule(
  id: string,
  input: Partial<Pick<AlertRule, 'metric' | 'threshold' | 'level' | 'enabled'>>,
  confirm = 'YES'
): Promise<{ id: string }> {
  return api(`/api/v1/alerts/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...input, confirm })
  });
}

export function deleteAlertRule(id: string): Promise<{ id: string }> {
  return api(`/api/v1/alerts/rules/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ confirm: 'APPLY' }) });
}

export function ackAlert(id: string): Promise<{ updated: boolean }> {
  return api(`/api/v1/alerts/${encodeURIComponent(id)}/ack`, { method: 'POST' });
}

export function closeAlert(id: string): Promise<{ updated: boolean }> {
  return api(`/api/v1/alerts/${encodeURIComponent(id)}/close`, { method: 'POST' });
}

export interface AlertChannelTestResult {
  status: number;
  ok: boolean;
}

export function testAlertChannel(signal?: AbortSignal): Promise<AlertChannelTestResult> {
  return api<AlertChannelTestResult>('/api/v1/alerts/channels/test', {
    method: 'POST',
    body: '{}',
    signal
  });
}
