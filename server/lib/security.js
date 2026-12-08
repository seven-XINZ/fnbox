import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 认证与会话：
 * - 密码以 scrypt 散列存在 etc/auth.env（权限 600）
 * - 未设置密码时 authEnabled=false（内网可信场景）
 * - 会话保存在内存，12 小时过期；CSRF token 与会话绑定
 */
const sessions = new Map();
const SESSION_TTL = 12 * 3600 * 1000;

export function parseEnvFile(file) {
  const out = {};
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const i = t.indexOf('=');
      if (i < 0) continue;
      out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    }
  } catch {}
  return out;
}

export function hashPassword(pwd) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pwd), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(pwd, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  try {
    const calc = crypto.scryptSync(String(pwd), salt, 32);
    const expect = Buffer.from(hash, 'hex');
    return calc.length === expect.length && crypto.timingSafeEqual(calc, expect);
  } catch {
    return false;
  }
}

export function authEnabled(authFile) {
  const env = parseEnvFile(authFile);
  return env.FN_AUTH === '1' && !!env.FNPASS_HASH;
}

export function setPasswordFile(authFile, pwd) {
  path.dirname(authFile) && fs.mkdirSync(path.dirname(authFile), { recursive: true });
  const content = pwd
    ? `FN_AUTH=1\nFNPASS_HASH=${hashPassword(pwd)}\n`
    : `FN_AUTH=0\n`;
  fs.writeFileSync(authFile, content, { mode: 0o600 });
  try {
    fs.chmodSync(authFile, 0o600);
  } catch {}
}

export function checkLogin(pwd, authFile) {
  const env = parseEnvFile(authFile);
  if (env.FN_AUTH !== '1') return true;
  return verifyPassword(pwd, env.FNPASS_HASH);
}

/* ---------------- 会话 ---------------- */
export function createSession(meta = {}) {
  const sid = crypto.randomBytes(24).toString('hex');
  const csrf = crypto.randomBytes(18).toString('hex');
  const createdAt = Date.now();
  const fingerprint = crypto.createHash('sha256')
    .update(`${meta.source || ''}|${meta.user || ''}|${meta.ip || ''}|${createdAt}|${sid}`)
    .digest('hex').slice(0, 20);
  sessions.set(sid, { sid, csrf, createdAt, lastAt: createdAt, fingerprint, ...meta });
  return sessions.get(sid);
}

export function getSession(sid) {
  const s = sessions.get(sid);
  if (!s) return null;
  if (Date.now() - s.lastAt > SESSION_TTL) {
    sessions.delete(sid);
    return null;
  }
  s.lastAt = Date.now();
  return s;
}

export function listSessions() {
  return [...sessions.values()].map((s) => ({ sid: s.sid, user: s.user || 'local', role: s.role || 'admin', createdAt: s.createdAt, lastAt: s.lastAt, ua: s.ua || '', fingerprint: s.fingerprint || '', source: s.source || '' }));
}

export function dropSession(sid) {
  sessions.delete(sid);
}

export function cleanupSessions() {
  const now = Date.now();
  for (const [sid, s] of sessions) if (now - s.lastAt > SESSION_TTL) sessions.delete(sid);
}

setInterval(cleanupSessions, 10 * 60 * 1000).unref?.();

export function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionFrom(req) {
  const cookies = parseCookies(req);
  return getSession(cookies.fnbox_sid || '');
}
