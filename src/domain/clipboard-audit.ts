import { AppError } from '../core/errors.js';
import { audit } from '../core/store.js';

export type ClipboardScope = 'secret' | 'config' | 'log' | 'command' | 'share-link' | 'error' | 'other';

export interface ClipboardCopyInput {
  scope?: unknown;
  source?: unknown;
  sensitive?: unknown;
  length?: unknown;
  success?: unknown;
}

const SCOPES = new Set<ClipboardScope>(['secret', 'config', 'log', 'command', 'share-link', 'error', 'other']);
const MAX_LENGTH = 100_000;

export function recordClipboardCopy(input: ClipboardCopyInput, actor: string, principalIsAdmin = false): { ok: true; scope: ClipboardScope; success: boolean } {
  const scope = String(input.scope ?? 'other') as ClipboardScope;
  if (!SCOPES.has(scope)) {
    throw new AppError('FNBOX_BAD_REQUEST', '复制类型不支持', '选择 secret、config、log、command、share-link、error 或 other');
  }
  const source = String(input.source ?? '').trim().slice(0, 80) || 'unknown';
  const sensitive = input.sensitive === true;
  if (sensitive && !principalIsAdmin) {
    throw new AppError('FNBOX_FORBIDDEN', '普通用户不能审计敏感明文复制', '敏感内容复制仅允许管理员会话');
  }
  const length = Number(input.length);
  if (!Number.isInteger(length) || length < 0 || length > MAX_LENGTH) {
    throw new AppError('FNBOX_BAD_REQUEST', '复制长度不合法', `length 必须是 0–${MAX_LENGTH} 的整数`);
  }
  const success = input.success !== false;
  audit(actor, 'clipboard.copy', scope, {
    scope,
    source,
    sensitive,
    length,
    success,
  });
  return { ok: true, scope, success };
}
