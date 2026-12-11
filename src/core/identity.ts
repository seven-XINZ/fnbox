import crypto from 'node:crypto';
import { IncomingMessage } from 'node:http';
import { DEV_IDENTITY } from '../config.js';
import { AppError } from './errors.js';

export interface Principal {
  uid: string;
  username: string;
  isAdmin: boolean;
  source: 'gateway' | 'dev';
}

interface Session {
  uid: string;
  csrf: string;
  createdAt: number;
  lastSeen: number;
}

const sessions = new Map<string, Session>();
const IDLE_MS = 8 * 3600_000;
const ABSOLUTE_MS = 12 * 3600_000;

function pruneSessions(): void {
  const now = Date.now();
  for (const [token, s] of sessions) if (now - s.lastSeen >= IDLE_MS || now - s.createdAt >= ABSOLUTE_MS) sessions.delete(token);
}

function header(req: IncomingMessage, name: string): string {
  const v = req.headers[name];
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

function cookie(req: IncomingMessage, name: string): string {
  return header(req, 'cookie').split(';').map((x) => x.trim()).find((x) => x.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); } catch { return false; }
}

export function principalOf(req: IncomingMessage): Principal {
  const uid = header(req, 'x-trim-userid').trim();
  const username = header(req, 'x-trim-username').trim();
  const isAdmin = /^(1|true|yes)$/i.test(header(req, 'x-trim-isadmin').trim());
  if (uid) return { uid, username: username || `user-${uid}`, isAdmin, source: 'gateway' };
  if (DEV_IDENTITY) return { uid: 'dev', username: 'dev', isAdmin: true, source: 'dev' };
  throw new AppError('FNBOX_UNAUTHORIZED', '缺少可信身份', '请从飞牛桌面或飞牛 App 打开 fnbox');
}

export function createSession(p: Principal, req?: IncomingMessage): { token: string; csrf: string } {
  pruneSessions();
  if (req) {
    const token = cookie(req, 'fnbox_session');
    const old = token ? sessions.get(token) : undefined;
    if (token && old && old.uid === p.uid) {
      old.lastSeen = Date.now();
      return { token, csrf: old.csrf };
    }
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  sessions.set(token, { uid: p.uid, csrf, createdAt: Date.now(), lastSeen: Date.now() });
  return { token, csrf };
}

export function csrfFor(p: Principal, req?: IncomingMessage): string {
  return createSession(p, req).csrf;
}

export function verifyCsrf(req: IncomingMessage, p: Principal): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
  pruneSessions();
  const token = cookie(req, 'fnbox_session');
  const session = token ? sessions.get(token) : undefined;
  const headerCsrf = header(req, 'x-fnbox-csrf');
  const cookieCsrf = cookie(req, 'fnbox_csrf');
  if (!session || session.uid !== p.uid || Date.now() - session.createdAt >= ABSOLUTE_MS) {
    throw new AppError('FNBOX_UNAUTHORIZED', '会话已过期', '刷新页面重新建立会话');
  }
  if (!safeEqual(headerCsrf, session.csrf) || !safeEqual(cookieCsrf, session.csrf)) {
    throw new AppError('FNBOX_FORBIDDEN', 'CSRF 校验失败', '刷新页面后重试；非 GET 请求必须携带 X-Fnbox-Csrf');
  }
  session.lastSeen = Date.now();
}

export function verifyWebSocketCsrf(req: IncomingMessage, p: Principal, csrf: string): void {
  pruneSessions();
  const token = cookie(req, 'fnbox_session');
  const session = token ? sessions.get(token) : undefined;
  if (!session || session.uid !== p.uid || Date.now() - session.createdAt >= ABSOLUTE_MS) {
    throw new AppError('FNBOX_UNAUTHORIZED', '会话已过期', '刷新页面重新建立会话');
  }
  if (!safeEqual(csrf, session.csrf)) {
    throw new AppError('FNBOX_FORBIDDEN', 'WebSocket CSRF 校验失败', '刷新页面后重试');
  }
  session.lastSeen = Date.now();
}

export function requireAdmin(p: Principal): void {
  if (!p.isAdmin) throw new AppError('FNBOX_FORBIDDEN', '仅管理员可执行', '请让飞牛管理员在应用设置中授权');
}

export function revokeSessions(uid: string): number {
  let n = 0;
  for (const [token, s] of sessions) if (s.uid === uid) { sessions.delete(token); n += 1; }
  return n;
}

export function sessionCookie(token: string, csrf: string, secure: boolean): string[] {
  const base = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  return [`fnbox_session=${token}; ${base}`, `fnbox_csrf=${csrf}; ${base}`];
}

export function clearSessionCookie(secure: boolean): string[] {
  const base = `Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  return [`fnbox_session=; ${base}`, `fnbox_csrf=; ${base}`];
}

export function requestIsSecure(req: IncomingMessage): boolean {
  if ((req.socket as { encrypted?: boolean }).encrypted) return true;
  return /^https$/i.test(header(req, 'x-forwarded-proto').split(',')[0]?.trim() ?? '');
}
