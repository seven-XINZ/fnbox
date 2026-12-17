import crypto from 'node:crypto';
import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import { mask, openSealed, seal } from '../core/secrets.js';
import { getSettings, saveSettings } from '../core/settings.js';

export type CredentialKind =
  | 'ai-primary'
  | 'ai-fallback'
  | 'ssh'
  | 'media'
  | 'webhook'
  | 'channel'
  | 'other';

export interface CredentialRecord {
  id: string;
  kind: CredentialKind;
  label: string;
  username?: string | undefined;
  secretSealed: string;
  masked: string;
  createdAt: string;
  updatedAt: string;
  lastRevealedAt?: string | null | undefined;
  revealCount: number;
}

export interface CredentialPublic {
  id: string;
  kind: CredentialKind;
  label: string;
  username?: string | undefined;
  hasSecret: boolean;
  masked: string;
  createdAt: string;
  updatedAt: string;
  lastRevealedAt?: string | null | undefined;
  revealCount: number;
}

export interface CredentialInput {
  id?: string | undefined;
  kind: CredentialKind;
  label: string;
  username?: string | undefined;
  secret?: string | undefined;
}

const FILE = () => dataPath('credentials.json');
const KINDS = new Set<CredentialKind>(['ai-primary', 'ai-fallback', 'ssh', 'media', 'webhook', 'channel', 'other']);
const ID_RE = /^[a-z0-9_-]{1,80}$/i;

function readAll(): CredentialRecord[] {
  const rows = readJson<unknown>(FILE(), []);
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is CredentialRecord => {
    const r = row as Partial<CredentialRecord>;
    return Boolean(r && typeof r.id === 'string' && typeof r.kind === 'string' && typeof r.secretSealed === 'string');
  });
}

function writeAll(rows: CredentialRecord[]): void {
  writeJson(FILE(), rows);
}

function toPublic(row: CredentialRecord): CredentialPublic {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    username: row.username,
    hasSecret: Boolean(row.secretSealed),
    masked: row.masked || mask(''),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastRevealedAt: row.lastRevealedAt ?? null,
    revealCount: row.revealCount ?? 0,
  };
}

type ValidatedCredentialInput = {
  kind: CredentialKind;
  label: string;
  id?: string | undefined;
  username?: string | undefined;
  secret: string;
};

function validateInput(input: CredentialInput, isUpdate: boolean): ValidatedCredentialInput {
  const kind = String(input.kind ?? '') as CredentialKind;
  if (!KINDS.has(kind)) throw new AppError('FNBOX_BAD_REQUEST', '凭据类型不支持', '选择 AI、SSH、媒体、Webhook、渠道或其他类型');
  const label = String(input.label ?? '').trim().slice(0, 80);
  if (!label) throw new AppError('FNBOX_BAD_REQUEST', '凭据名称不能为空', '填写便于识别的名称');
  const username = String(input.username ?? '').trim().slice(0, 120) || undefined;
  const secret = typeof input.secret === 'string' ? input.secret.slice(0, 500) : '';
  if (!isUpdate && !secret) throw new AppError('FNBOX_BAD_REQUEST', '凭据值不能为空', '新建凭据时填写密钥、密码或 Token');
  if (input.id && !ID_RE.test(input.id)) throw new AppError('FNBOX_BAD_REQUEST', '凭据 ID 格式不正确', '仅允许字母、数字、下划线和短横线');
  return { id: input.id, kind, label, username, secret };
}

export function listCredentials(): CredentialPublic[] {
  return readAll().map(toPublic).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function upsertCredential(input: CredentialInput, actor: string): CredentialPublic {
  const rows = readAll();
  const id = input.id?.trim() || `cred-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const existing = rows.find((row) => row.id === id);
  const clean = validateInput({ ...input, id }, Boolean(existing));
  const now = new Date().toISOString();
  const secret = clean.secret?.trim() ?? '';
  const record: CredentialRecord = existing
    ? {
        ...existing,
        kind: clean.kind,
        label: clean.label,
        username: clean.username,
        secretSealed: secret ? seal(secret) : existing.secretSealed,
        masked: secret ? mask(secret) : existing.masked,
        updatedAt: now,
      }
    : {
        id,
        kind: clean.kind,
        label: clean.label,
        username: clean.username,
        secretSealed: seal(secret),
        masked: mask(secret),
        createdAt: now,
        updatedAt: now,
        lastRevealedAt: null,
        revealCount: 0,
      };
  const next = existing ? rows.map((row) => (row.id === id ? record : row)) : [...rows, record];
  writeAll(next);
  audit(actor, existing ? 'credential.update' : 'credential.create', id, {
    kind: record.kind,
    label: record.label,
    username: Boolean(record.username),
    rotated: Boolean(secret),
  });
  return toPublic(record);
}

export function deleteCredential(id: string, actor: string): { deleted: boolean } {
  const rows = readAll();
  const existing = rows.find((row) => row.id === id);
  if (!existing) throw new AppError('FNBOX_NOT_FOUND', '凭据不存在', '刷新凭据列表后重试');
  writeAll(rows.filter((row) => row.id !== id));
  audit(actor, 'credential.delete', id, { kind: existing.kind, label: existing.label });
  return { deleted: true };
}

export function revealCredential(id: string, actor: string): { id: string; secret: string; expiresInSec: number; revealedAt: string } {
  const rows = readAll();
  const existing = rows.find((row) => row.id === id);
  if (!existing) throw new AppError('FNBOX_NOT_FOUND', '凭据不存在', '刷新凭据列表后重试');
  const secret = openSealed(existing.secretSealed);
  const revealedAt = new Date().toISOString();
  const updated: CredentialRecord = { ...existing, lastRevealedAt: revealedAt, revealCount: existing.revealCount + 1 };
  writeAll(rows.map((row) => (row.id === id ? updated : row)));
  audit(actor, 'credential.reveal', id, { kind: existing.kind, revealCount: updated.revealCount });
  return { id, secret, expiresInSec: 30, revealedAt };
}

export function resolveCredentialSecret(id: string): string | null {
  const existing = readAll().find((row) => row.id === id);
  return existing ? openSealed(existing.secretSealed) : null;
}

export function hasCredential(id: string): boolean {
  return readAll().some((row) => row.id === id);
}

export function migrateAiCredentials(actor = 'system'): { migrated: number; skipped: number; cleared: number } {
  const settings = getSettings();
  const rows = readAll();
  const candidates: Array<{ id: string; kind: CredentialKind; label: string; secret: string }> = [
    { id: 'ai-primary', kind: 'ai-primary', label: settings.ai.name || 'AI 主模型', secret: settings.ai.apiKey },
    { id: 'ai-fallback', kind: 'ai-fallback', label: settings.ai.fallback.name || 'AI 备用模型', secret: settings.ai.fallback.apiKey },
  ];
  let migrated = 0;
  let skipped = 0;
  let shouldClearSettings = false;
  for (const candidate of candidates) {
    if (!candidate.secret) { skipped += 1; continue; }
    const existing = rows.find((row) => row.id === candidate.id);
    if (!existing) {
      upsertCredential({ id: candidate.id, kind: candidate.kind, label: candidate.label, secret: candidate.secret }, actor);
      migrated += 1;
    } else {
      // 密文库已有权威记录时，settings.json 中的历史明文必须清空，避免双份密钥。
      skipped += 1;
    }
    shouldClearSettings = true;
  }
  let cleared = 0;
  if (shouldClearSettings) {
    const current = getSettings();
    cleared = Number(Boolean(current.ai.apiKey)) + Number(Boolean(current.ai.fallback.apiKey));
    saveSettings({
      ai: {
        ...current.ai,
        apiKey: '',
        fallback: { ...current.ai.fallback, apiKey: '' },
      },
    });
  }
  return { migrated, skipped, cleared };
}

export function resolveAiCredential(which: 'primary' | 'fallback'): string {
  const id = which === 'primary' ? 'ai-primary' : 'ai-fallback';
  const row = readAll().find((item) => item.id === id);
  if (row) return openSealed(row.secretSealed);
  const settings = getSettings();
  return which === 'primary' ? settings.ai.apiKey : settings.ai.fallback.apiKey;
}
