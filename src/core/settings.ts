import path from 'node:path';
import fs from 'node:fs';
import { ETC_DIR, ACCESS_MODE, SERVICE_PORT } from '../config.js';
import { readJson, writeJson } from './store.js';

export interface Settings {
  accessMode: 'gateway' | 'port';
  port: number;
  ai: { enabled: boolean; provider: 'none' | 'local' | 'openai-compatible'; name: string; baseUrl: string; model: string; apiKey: string; fallback: { enabled: boolean; name: string; baseUrl: string; model: string; apiKey: string } };
  retention: { metricsDays: number; auditDays: number };
  theme: 'auto' | 'light' | 'dark';
  density: 'comfortable' | 'compact';
  notify: { enabled: boolean; webhookUrl: string };
  backup: { enabled: boolean; path: string; retentionDays: number };
  dockerDataRoot: string;
  roles: { admin: string[]; operator: string[]; viewer: string[] };
  experimental: { t4: boolean; black: boolean };
  t5: { endpoint: string; tier: number };
  uiTheme: Record<string, unknown>;
  dashboard: { showGreeting: boolean; showWeather: boolean };
  adminPasswordHash: string;
  updatedAt: string;
}
const FILE = path.join(ETC_DIR, 'settings.json');
const DEFAULT: Settings = {
  accessMode: ACCESS_MODE === 'port' ? 'port' : 'gateway', port: SERVICE_PORT || 8621,
  ai: { enabled: false, provider: 'none', name: '自建 one-api', baseUrl: '', model: '', apiKey: '', fallback: { enabled: false, name: '火山方舟', baseUrl: '', model: '', apiKey: '' } },
  retention: { metricsDays: 7, auditDays: 30 }, theme: 'auto', density: 'comfortable',
  notify: { enabled: false, webhookUrl: '' }, backup: { enabled: false, path: 'backups', retentionDays: 30 },
  dockerDataRoot: '',
  roles: { admin: ['全部管理动作'], operator: ['只读、体检、报告、低风险动作'], viewer: ['只读'] },
  experimental: { t4: false, black: false },
  t5: { endpoint: '', tier: 2 },
  uiTheme: {},
  dashboard: { showGreeting: true, showWeather: true },
  adminPasswordHash: '', updatedAt: new Date().toISOString(),
};

export function getSettings(): Settings {
  const s = readJson<Partial<Settings>>(FILE, {});
  return { ...DEFAULT, ...s, ai: { ...DEFAULT.ai, ...(s.ai ?? {}), fallback: { ...DEFAULT.ai.fallback, ...((s.ai as typeof DEFAULT.ai | undefined)?.fallback ?? {}) } }, retention: { ...DEFAULT.retention, ...(s.retention ?? {}) }, notify: { ...DEFAULT.notify, ...(s.notify ?? {}) }, backup: { ...DEFAULT.backup, ...(s.backup ?? {}) }, roles: { ...DEFAULT.roles, ...(s.roles ?? {}) }, t5: { ...DEFAULT.t5, ...(s.t5 ?? {}) }, dashboard: { ...DEFAULT.dashboard, ...(s.dashboard ?? {}) } };
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const cur = getSettings();
  const next: Settings = { ...cur, ...patch, ai: { ...cur.ai, ...(patch.ai ?? {}), fallback: { ...cur.ai.fallback, ...(patch.ai?.fallback ?? {}) } }, retention: { ...cur.retention, ...(patch.retention ?? {}) }, notify: { ...cur.notify, ...(patch.notify ?? {}) }, backup: { ...cur.backup, ...(patch.backup ?? {}) }, roles: { ...cur.roles, ...(patch.roles ?? {}) }, experimental: { ...DEFAULT.experimental, ...cur.experimental, ...(patch.experimental ?? {}) }, t5: { ...DEFAULT.t5, ...cur.t5, ...(patch.t5 ?? {}) }, dashboard: { ...cur.dashboard, ...(patch.dashboard ?? {}) }, updatedAt: new Date().toISOString() };
  writeJson(FILE, next);
  try { fs.chmodSync(FILE, 0o600); } catch { /* ignore */ }
  return next;
}

export function publicSettings(): Record<string, unknown> {
  const s = getSettings();
  return { ...s, ai: { ...s.ai, apiKey: s.ai.apiKey ? '••••••' : '', fallback: { ...s.ai.fallback, apiKey: s.ai.fallback.apiKey ? '••••••' : '' } }, adminPasswordHash: s.adminPasswordHash ? '••••••' : '' };
}
