import crypto from 'node:crypto';

const N = 32768;
const R = 8;
const P = 1;
const KEYLEN = 32;

function derive(secret: string, salt: Buffer, n = N, r = R, p = P): Buffer {
  return crypto.scryptSync(secret, salt, KEYLEN, { N: n, r, p, maxmem: 64 * 1024 * 1024 });
}

/** New format: scrypt$N$r$p$salt$hash. Legacy 64-char hex is still accepted for migration. */
export function hashPassword(secret: string): string {
  const salt = crypto.randomBytes(16);
  const hash = derive(secret, salt);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function isLegacyHash(stored: string): boolean {
  return /^[a-f0-9]{64}$/i.test(stored);
}

export function verifyPassword(secret: string, stored: string): { ok: boolean; legacy: boolean } {
  if (!stored) return { ok: false, legacy: false };
  if (isLegacyHash(stored)) {
    const given = crypto.createHash('sha256').update(secret).digest('hex');
    return { ok: safeEqualHex(given, stored.toLowerCase()), legacy: true };
  }
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return { ok: false, legacy: false };
  const n = Number(parts[1]); const r = Number(parts[2]); const p = Number(parts[3]);
  if (![n, r, p].every(Number.isFinite) || n < 1024 || r < 1 || p < 1) return { ok: false, legacy: false };
  const salt = Buffer.from(parts[4]!, 'base64url');
  const expected = Buffer.from(parts[5]!, 'base64url');
  const actual = derive(secret, salt, n, r, p);
  return { ok: actual.length === expected.length && crypto.timingSafeEqual(actual, expected), legacy: false };
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); } catch { return false; }
}
