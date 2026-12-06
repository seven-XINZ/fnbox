import fs from 'node:fs';
import path from 'node:path';

/** 只允许访问授权根内的真实路径；软链解析后再次校验。 */
export function resolveInside(base, candidate) {
  const root = path.resolve(base);
  const raw = String(candidate || '').trim();
  if (!raw || raw.includes('\0')) throw Object.assign(new Error('非法路径'), { status: 400, code: 'EPERM' });
  const joined = path.resolve(root, raw.replace(/^\/+/, ''));
  let real;
  try { real = fs.realpathSync(joined); } catch { real = joined; }
  const ok = real === root || real.startsWith(root + path.sep);
  if (!ok) throw Object.assign(new Error('路径越界，已拒绝'), { status: 403, code: 'EPERM' });
  return real;
}

export function rootOf(paths = []) { return paths.filter(Boolean).map((p) => path.resolve(p)); }

export function isInside(base, candidate) {
  try { resolveInside(base, candidate); return true; } catch { return false; }
}
