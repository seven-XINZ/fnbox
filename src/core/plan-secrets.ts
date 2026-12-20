import { openSealed, seal } from './secrets.js';

export const PLAN_SECRET_MARKER = '__fnboxPlanSecret';
export const PLAN_SECRET_REDACTED = '__fnboxPlanSecretRedacted';

const EXACT_SENSITIVE_KEYS = new Set([
  'cert',
  'certificate',
  'key',
  'privatekey',
  'secret',
  'password',
  'passwd',
  'token',
  'apikey',
  'accesskey',
  'secretkey',
  'clientsecret',
  'authorization',
  'cookie',
  'webhook',
  'webhookurl',
  'env',
  'environment',
  'content',
]);

const SENSITIVE_KEY_PATTERN = /(secret|token|password|passwd|privatekey|apikey|accesskey|authorization|cookie|webhook)/i;

export function isSensitivePlanKey(key: string): boolean {
  const normalized = String(key ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return EXACT_SENSITIVE_KEYS.has(normalized) || SENSITIVE_KEY_PATTERN.test(normalized);
}

function isSealedMarker(value: unknown): value is { [PLAN_SECRET_MARKER]: true; value: string } {
  return Boolean(value && typeof value === 'object' && (value as Record<string, unknown>)[PLAN_SECRET_MARKER] === true && typeof (value as Record<string, unknown>).value === 'string');
}

function isRedactedMarker(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && (value as Record<string, unknown>)[PLAN_SECRET_REDACTED] === true);
}

function sealValue(value: string): Record<string, unknown> {
  return { [PLAN_SECRET_MARKER]: true, alg: 'aes-256-gcm', value: seal(value) };
}

export function sealPlanParams<T>(value: T, key = ''): T {
  if (typeof value === 'string') {
    return (key && isSensitivePlanKey(key) && value ? sealValue(value) : value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sealPlanParams(item, key)) as T;
  }
  if (value && typeof value === 'object') {
    if (isSealedMarker(value) || isRedactedMarker(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      out[childKey] = sealPlanParams(childValue, childKey);
    }
    return out as T;
  }
  return value;
}

export function openPlanParams<T>(value: T): T {
  if (isSealedMarker(value)) return openSealed(value.value) as T;
  if (Array.isArray(value)) {
    return value.map((item) => openPlanParams(item)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, childValue] of Object.entries(value as Record<string, unknown>)) {
      out[key] = openPlanParams(childValue);
    }
    return out as T;
  }
  return value;
}

export function redactPlanParams<T>(value: T): T {
  if (isSealedMarker(value)) {
    return { [PLAN_SECRET_REDACTED]: true, alg: 'aes-256-gcm' } as T;
  }
  if (isRedactedMarker(value)) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactPlanParams(item)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, childValue] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactPlanParams(childValue);
    }
    return out as T;
  }
  return value;
}
