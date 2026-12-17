import path from 'node:path';
import fs from 'node:fs';
import { ETC_DIR, ACCESS_MODE, SERVICE_PORT } from '../config.js';
import { dataPath, readJson, writeJson } from './store.js';

export interface AiSettings {
  enabled: boolean;
  provider: 'none' | 'local' | 'openai-compatible';
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  fallback: { enabled: boolean; name: string; baseUrl: string; model: string; apiKey: string };
}

export interface Settings {
  accessMode: 'gateway' | 'port';
  port: number;
  ai: AiSettings;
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
  updatedAt: new Date().toISOString(),
};

export function getSettings(): Settings {
  const s = readJson<Partial<Settings> & { adminPasswordHash?: string }>(FILE, {});
  delete s.adminPasswordHash;
  return { ...DEFAULT, ...s, ai: { ...DEFAULT.ai, ...(s.ai ?? {}), fallback: { ...DEFAULT.ai.fallback, ...((s.ai as Partial<AiSettings> | undefined)?.fallback ?? {}) } }, retention: { ...DEFAULT.retention, ...(s.retention ?? {}) }, notify: { ...DEFAULT.notify, ...(s.notify ?? {}) }, backup: { ...DEFAULT.backup, ...(s.backup ?? {}) }, roles: { ...DEFAULT.roles, ...(s.roles ?? {}) }, t5: { ...DEFAULT.t5, ...(s.t5 ?? {}) }, dashboard: { ...DEFAULT.dashboard, ...(s.dashboard ?? {}) } };
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const cur = getSettings();
  const next: Settings = { ...cur, ...patch, ai: { ...cur.ai, ...(patch.ai ?? {}), fallback: { ...cur.ai.fallback, ...(patch.ai?.fallback ?? {}) } }, retention: { ...cur.retention, ...(patch.retention ?? {}) }, notify: { ...cur.notify, ...(patch.notify ?? {}) }, backup: { ...cur.backup, ...(patch.backup ?? {}) }, roles: { ...cur.roles, ...(patch.roles ?? {}) }, experimental: { ...DEFAULT.experimental, ...cur.experimental, ...(patch.experimental ?? {}) }, t5: { ...DEFAULT.t5, ...cur.t5, ...(patch.t5 ?? {}) }, dashboard: { ...cur.dashboard, ...(patch.dashboard ?? {}) }, updatedAt: new Date().toISOString() };
  writeJson(FILE, next);
  try { fs.chmodSync(FILE, 0o600); } catch { /* ignore */ }
  return next;
}

export function saveAiSettings(input: Partial<AiSettings> & { clearApiKeys?: boolean }): Settings {
  const cur = getSettings();
  const nextAi: AiSettings = {
    ...cur.ai,
    enabled: input.enabled ?? cur.ai.enabled,
    provider: input.provider ?? cur.ai.provider,
    name: typeof input.name === 'string' ? input.name.trim().slice(0, 80) : cur.ai.name,
    baseUrl: typeof input.baseUrl === 'string' ? input.baseUrl.trim().slice(0, 500) : cur.ai.baseUrl,
    model: typeof input.model === 'string' ? input.model.trim().slice(0, 120) : cur.ai.model,
    apiKey: input.clearApiKeys
      ? ''
      : typeof input.apiKey === 'string' && input.apiKey.trim() ? input.apiKey.trim().slice(0, 500) : cur.ai.apiKey,
    fallback: {
      ...cur.ai.fallback,
      enabled: input.fallback?.enabled ?? cur.ai.fallback.enabled,
      name: typeof input.fallback?.name === 'string' ? input.fallback.name.trim().slice(0, 80) : cur.ai.fallback.name,
      baseUrl: typeof input.fallback?.baseUrl === 'string' ? input.fallback.baseUrl.trim().slice(0, 500) : cur.ai.fallback.baseUrl,
      model: typeof input.fallback?.model === 'string' ? input.fallback.model.trim().slice(0, 120) : cur.ai.fallback.model,
      apiKey: input.clearApiKeys
        ? ''
        : typeof input.fallback?.apiKey === 'string' && input.fallback.apiKey.trim() ? input.fallback.apiKey.trim().slice(0, 500) : cur.ai.fallback.apiKey,
    },
  };
  return saveSettings({ ai: nextAi });
}

function hasSealedCredential(id: string): boolean {
  try {
    const rows = readJson<unknown>(dataPath('credentials.json'), []);
    return Array.isArray(rows) && rows.some((row) => {
      const record = row as { id?: unknown; secretSealed?: unknown };
      return record.id === id && typeof record.secretSealed === 'string' && record.secretSealed.startsWith('v1:');
    });
  } catch {
    return false;
  }
}

export function publicSettings(): Record<string, unknown> {
  const s = getSettings();
  const primaryMasked = s.ai.apiKey || hasSealedCredential('ai-primary') ? '••••••' : '';
  const fallbackMasked = s.ai.fallback.apiKey || hasSealedCredential('ai-fallback') ? '••••••' : '';
  const webhookMasked = s.notify.webhookUrl || hasSealedCredential('notify-webhook') ? '••••••' : '';
  return {
    ...s,
    ai: {
      ...s.ai,
      apiKey: primaryMasked,
      fallback: { ...s.ai.fallback, apiKey: fallbackMasked },
    },
    notify: {
      ...s.notify,
      webhookUrl: webhookMasked,
    },
  };
}
