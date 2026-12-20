import { api } from './client';

export interface SiteInfo {
  file: string;
  domain: string;
  listen: string;
  tls: boolean;
  upstream: string;
  root: string;
  certificate: string;
  block: number;
  enabled: boolean;
  global: boolean;
  type: '反向代理' | '静态' | '其他';
  group: string;
  note: string;
}

export interface OpenRestyContainer {
  id: string;
  shortId: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  confDir: string;
  managedBy: string;
}

export interface SiteCertificateSummary {
  path: string;
  domain: string;
  subject: string;
  issuer: string;
  expiresAt: string;
  daysLeft: number;
  state: 'ok' | 'warn' | 'bad' | 'missing';
}

export interface OpenRestySnapshot {
  provider: 'openresty' | 'nginx' | 'none';
  container: OpenRestyContainer | null;
  sites: SiteInfo[];
  globals: SiteInfo[];
  certificates: SiteCertificateSummary[];
  version: string;
  checkedAt: string;
  error?: string;
}

export interface SiteConfig {
  file: string;
  content: string;
  enabled: boolean;
}

export interface SiteLogFile {
  path: string;
  kind: 'access' | 'error' | 'other';
  content: string;
  bytes: number;
}

export interface SiteLogSummary {
  totalLines: number;
  accessLines: number;
  errorLines: number;
  otherLines: number;
  status4xx: number;
  status5xx: number;
  statusCounts: Record<string, number>;
  topStatuses: Array<{ status: string; count: number }>;
  errorLevelCounts: Record<string, number>;
  recentErrors: string[];
  hasErrors: boolean;
}

export interface SiteLogsResponse {
  file: string;
  logs: SiteLogFile[];
  generatedAt: string;
  summary: SiteLogSummary;
}

export interface SiteChangeEvent {
  id: string;
  ts: string;
  kind: string;
  title: string;
  actor: string;
  action: string;
  target: string;
  detail: Record<string, unknown>;
  source: 'audit' | 'backup';
}

export interface SiteChangesResponse {
  file: string;
  domain: string;
  generatedAt: string;
  events: SiteChangeEvent[];
}

export type SiteActionName =
  | 'test' | 'reload' | 'restart' | 'start' | 'stop' | 'save' | 'delete'
  | 'enable' | 'disable' | 'meta' | 'access' | 'access-get' | 'access-clear'
  | 'default-set' | 'default-get' | 'pages-get' | 'pages-set' | 'logs-clear';

export function fetchSitesSnapshot(refresh = false): Promise<OpenRestySnapshot> {
  return api<OpenRestySnapshot>(`/api/v1/sites/data${refresh ? '?refresh=1' : ''}`);
}

export type SiteInventoryStatus = 'registered' | 'external' | 'disabled' | 'global' | 'unparsed';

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
  conflictGroups: Array<{ domain: string; files: string[] }>;
}

export function fetchSiteInventory(refresh = false): Promise<SiteInventoryReport> {
  return api<SiteInventoryReport>(`/api/v1/sites/inventory${refresh ? '?refresh=1' : ''}`);
}

export function importSiteInventory(files: string[]): Promise<{ imported: string[]; skipped: string[]; report: SiteInventoryReport }> {
  return api('/api/v1/sites/inventory/import', { method: 'POST', body: JSON.stringify({ files, confirm: 'APPLY' }) });
}

export function fetchSiteConfig(file: string, signal?: AbortSignal): Promise<SiteConfig> {
  return api<SiteConfig>(`/api/v1/sites/config?file=${encodeURIComponent(file)}`, { signal });
}

export function fetchSiteLogs(file: string, tail = 300, since?: string, signal?: AbortSignal): Promise<SiteLogsResponse> {
  const query = new URLSearchParams({ file, tail: String(tail) });
  if (since) query.set('since', since);
  return api<SiteLogsResponse>(`/api/v1/sites/logs?${query.toString()}`, { signal });
}

export function fetchSiteChanges(file: string, domain = '', limit = 100, signal?: AbortSignal): Promise<SiteChangesResponse> {
  const query = new URLSearchParams({ file, limit: String(limit) });
  if (domain) query.set('domain', domain);
  return api<SiteChangesResponse>(`/api/v1/sites/changes?${query.toString()}`, { signal });
}

export function runSiteAction(action: SiteActionName, payload: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/action', { method: 'POST', body: JSON.stringify({ action, ...payload }), signal });
}

export function runSiteBatch(action: 'enable' | 'disable' | 'delete', files: string[], confirm?: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/batch', { method: 'POST', body: JSON.stringify({ action, files, confirm }), signal });
}

export function installOpenResty(): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/install', { method: 'POST', body: JSON.stringify({ confirm: 'APPLY' }) });
}

export function backupSite(file: string): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/backups', { method: 'POST', body: JSON.stringify({ action: 'backup', file }) });
}

export interface SiteBackup {
  id: string;
  file: string;
  backup: string;
  bytes: number;
  createdAt: string;
}

export function fetchSiteBackups(file?: string, signal?: AbortSignal): Promise<SiteBackup[]> {
  const query = file ? `?file=${encodeURIComponent(file)}` : '';
  return api<SiteBackup[]>(`/api/v1/sites/backups${query}`, { signal });
}

export function restoreSiteBackup(id: string, confirm?: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/backups', {
    method: 'POST',
    body: JSON.stringify({ action: 'restore', id, confirm }),
    signal,
  });
}

export interface SiteAccessStatus {
  action: string;
  file: string;
  enabled: boolean;
  users: string[];
}

export interface DefaultSiteStatus {
  action: string;
  files: string[];
  defaultFile: string;
}

export interface DefaultPagesStatus {
  indexHtml: string;
  notFoundHtml: string;
  applied: boolean;
  defaultFile: string;
}

export function fetchSiteAccess(file: string, signal?: AbortSignal): Promise<SiteAccessStatus> {
  return runSiteAction('access-get', { file }, signal) as Promise<SiteAccessStatus>;
}

export function saveSiteAccess(file: string, username: string, password: string, confirm?: string, signal?: AbortSignal): Promise<SiteAccessStatus> {
  return runSiteAction('access', { file, username, password, confirm }, signal) as Promise<SiteAccessStatus>;
}

export function clearSiteAccess(file: string, confirm?: string, signal?: AbortSignal): Promise<SiteAccessStatus> {
  return runSiteAction('access-clear', { file, confirm: confirm ?? 'APPLY' }, signal) as Promise<SiteAccessStatus>;
}

export function clearSiteLog(file: string, logPath: string, confirm?: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return runSiteAction('logs-clear', { file, logPath, confirm: confirm ?? 'APPLY' }, signal);
}

export function fetchDefaultSite(): Promise<DefaultSiteStatus> {
  return runSiteAction('default-get');
}

export function setDefaultSite(file: string): Promise<Record<string, unknown>> {
  return runSiteAction('default-set', { file, confirm: 'APPLY' });
}

export function fetchDefaultPages(): Promise<DefaultPagesStatus> {
  return runSiteAction('pages-get');
}

export function saveDefaultPages(indexHtml: string, notFoundHtml: string): Promise<DefaultPagesStatus> {
  return runSiteAction('pages-set', { indexHtml, notFoundHtml, confirm: 'APPLY' });
}

export interface SiteTemplateVar {
  name: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'textarea';
  defaultValue: string;
  options: string[];
  required: boolean;
}

export interface SiteTemplate {
  id: string;
  name: string;
  type: string;
  summary: string;
  config: string;
  files?: Record<string, string>;
  vars?: SiteTemplateVar[];
  createdAt: string;
  updatedAt: string;
}

export interface RuntimeInfo {
  id: string;
  name: string;
  kind: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  created: string;
  command: string;
  dir?: string;
  source?: string;
  version?: string;
  note?: string;
}

export interface RuntimeActionResponse {
  action: string;
  name?: string;
  state?: string;
  logs?: string;
  output?: string;
  freedKb?: number;
  extension?: string;
  [key: string]: unknown;
}

export interface CreateRuntimePayload {
  kind: string;
  name?: string;
  image?: string;
  port?: number;
  containerPort?: number;
  env?: string;
  command?: string;
  memoryMb?: number;
  cpus?: number;
}

export function fetchSiteTemplates(signal?: AbortSignal): Promise<SiteTemplate[]> {
  return api('/api/v1/sites/templates', { signal });
}

export function saveSiteTemplate(payload: {
  id?: string;
  name: string;
  type: string;
  summary?: string;
  config: string;
  vars?: unknown;
}, confirm?: string, signal?: AbortSignal): Promise<SiteTemplate> {
  return api('/api/v1/sites/templates', { method: 'POST', body: JSON.stringify({ action: 'save', ...payload, confirm }), signal });
}

export function deleteSiteTemplate(id: string, confirm?: string, signal?: AbortSignal): Promise<{ id: string; deleted: boolean }> {
  return api('/api/v1/sites/templates', { method: 'POST', body: JSON.stringify({ action: 'delete', id, confirm }), signal });
}

export function fetchRuntimes(signal?: AbortSignal): Promise<RuntimeInfo[]> {
  return api('/api/v1/sites/runtimes', { signal });
}

export function runRuntimeAction(action: string, id: string, payload: Record<string, unknown> = {}, signal?: AbortSignal): Promise<RuntimeActionResponse> {
  return api('/api/v1/sites/runtime', { method: 'POST', body: JSON.stringify({ action, id, ...payload }), signal });
}

export function createRuntime(payload: CreateRuntimePayload, confirm?: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return api('/api/v1/sites/runtime', { method: 'POST', body: JSON.stringify({ action: 'create', ...payload, confirm }), signal });
}
