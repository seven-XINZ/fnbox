import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, SYS_VERSION, APP_VERSION } from '../config.js';
import { AppError } from '../core/errors.js';
import { dataPath, readJson, writeJson } from '../core/store.js';

const CLIENT_ID = 'YJNMPJUGA9';
const DIR = dataPath('t5');
const TIER_SCOPES: Record<number, string[]> = {
  1: ['trim.user.all', 'trim.file.read', 'trim.system.all', 'trim.log.all'],
  2: ['trim.user.all', 'trim.file.read', 'trim.file.write', 'trim.system.all', 'trim.log.all', 'trim.storage.all', 'trim.docker.all', 'trim.download.all'],
  3: ['trim.user.all', 'trim.file.read', 'trim.file.write', 'trim.system.all', 'trim.log.all', 'trim.storage.all', 'trim.docker.all', 'trim.download.all', 'trim.appcenter.all', 'trim.photo.all', 'trim.baidu_netdisk.all'],
};

export interface T5Session {
  accessToken: string; refreshToken: string; expiresAt: number;
  endpoint: string; scopes: string[]; tier: number; deviceId: string;
  authorizedAt: string; user?: Record<string, unknown>; invalidAt?: string;
}
interface Pending { state: string; verifier: string; endpoint: string; scopes: string[]; tier: number; deviceId: string; uid: string; expiresAt: number; }

export class T5Error extends AppError {
  constructor(message: string, hint = '', code: 'FNBOX_UNAUTHORIZED' | 'FNBOX_CAPABILITY' | 'FNBOX_BAD_REQUEST' = 'FNBOX_CAPABILITY') {
    super(code, message, hint, code !== 'FNBOX_BAD_REQUEST');
  }
}

function sessionFile(uid: string): string { return path.join(DIR, `u${crypto.createHash('sha256').update(uid).digest('hex').slice(0, 24)}.json`); }
function pendingFile(state: string): string { return path.join(DIR, 'pending', `${state}.json`); }
function deviceFile(uid: string): string { return path.join(DIR, 'devices', `${crypto.createHash('sha256').update(uid).digest('hex').slice(0, 24)}`); }
function ensure(dir: string): void { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); }

function deviceId(uid: string): string {
  try {
    const existing = fs.readFileSync(deviceFile(uid), 'utf8').trim();
    if (existing) return existing;
  } catch { /* create */ }
  const id = crypto.randomBytes(12).toString('hex');
  ensure(path.dirname(deviceFile(uid)));
  fs.writeFileSync(deviceFile(uid), id, { mode: 0o600 });
  return id;
}

function normalizeEndpoint(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new T5Error('授权地址不是有效 URL', '填写飞牛网关地址，例如 https://nas.example.com:4443', 'FNBOX_BAD_REQUEST'); }
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/') throw new T5Error('授权地址只能是站点根地址', '不要带路径、查询参数或账号密码', 'FNBOX_BAD_REQUEST');
  const local = ['127.0.0.1', 'localhost', '::1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new T5Error('授权地址必须使用 HTTPS', '本机 127.0.0.1 调试可用 HTTP；其他地址请用 HTTPS', 'FNBOX_BAD_REQUEST');
  return u.origin;
}

function parseExpiry(data: Record<string, unknown>): number {
  const raw = data.expires_at ?? data.expiresAt;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
  return Math.floor(Date.now() / 1000) + (Number(data.expires_in ?? data.expiresIn ?? 0) || 0);
}

function tokenEnvelope(envelope: unknown, previousRefresh = ''): T5Session | null {
  const obj = Array.isArray(envelope) ? envelope[0] : envelope;
  const data = (obj as { data?: Record<string, unknown> })?.data ?? obj as Record<string, unknown>;
  if (!data || typeof data.access_token !== 'string') return null;
  const refresh = typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : previousRefresh;
  if (!refresh) return null;
  const expiresAt = parseExpiry(data);
  if (!expiresAt || expiresAt <= Math.floor(Date.now() / 1000)) return null;
  return { accessToken: data.access_token, refreshToken: refresh, expiresAt, endpoint: '', scopes: Array.isArray(data.scope) ? data.scope.map(String) : String(data.scope ?? '').split(' ').filter(Boolean), tier: 0, deviceId: '', authorizedAt: new Date().toISOString() };
}

async function postJson(url: string, body: Record<string, unknown>, timeout = 15000): Promise<{ status: number; json: unknown; text: string }> {
  const res = await fetch(url, {
    method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
}

export async function startAuthorization(uid: string, endpointRaw: string, tier = 2): Promise<{ url: string; state: string; expiresAt: string; scopes: string[] }> {
  const endpoint = normalizeEndpoint(endpointRaw);
  if (![1, 2, 3].includes(tier)) throw new T5Error('授权等级不合法', '选择 1、2 或 3 级', 'FNBOX_BAD_REQUEST');
  const scopes = TIER_SCOPES[tier]!;
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomBytes(18).toString('base64url');
  const id = deviceId(uid);
  const expiresAt = Date.now() + 5 * 60_000;
  const u = new URL('/signin', endpoint);
  u.searchParams.set('client_id', CLIENT_ID);
  u.searchParams.set('scope', scopes.join(' '));
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('device_id', id);
  u.searchParams.set('device_name', 'fnbox');
  u.searchParams.set('device_model', 'fnOS App');
  u.searchParams.set('device_os', 'Linux');
  ensure(path.join(DIR, 'pending'));
  const pending: Pending = { state, verifier, endpoint, scopes, tier, deviceId: id, uid, expiresAt };
  writeJson(pendingFile(state), pending);
  return { url: u.href.replace(/\+/g, '%20'), state, expiresAt: new Date(expiresAt).toISOString(), scopes };
}

export async function finishAuthorization(uid: string, state: string, code: string): Promise<ReturnType<typeof status>> {
  const pending = readJson<Pending | null>(pendingFile(state), null);
  if (!pending || pending.uid !== uid) throw new T5Error('授权会话不存在', '重新生成授权链接');
  if (Date.now() >= pending.expiresAt) throw new T5Error('授权码已过期', '重新生成授权链接后尽快完成');
  const clean = code.trim();
  if (!clean) throw new T5Error('请填写授权码', '从飞牛授权页复制授权码');
  const r = await postJson(new URL('/oauthapi/third-part/token', pending.endpoint).href, {
    client_id: CLIENT_ID, code: clean, code_verifier: pending.verifier, device_id: pending.deviceId,
    device_name: 'fnbox', device_model: 'fnOS App', device_os: 'Linux',
  });
  const session = tokenEnvelope(r.json);
  if (!session) throw new T5Error('授权码换取令牌失败', `飞牛网关返回 HTTP ${r.status}；确认授权码只使用一次且未过期`);
  session.endpoint = pending.endpoint; session.scopes = session.scopes.length ? session.scopes : pending.scopes;
  session.tier = pending.tier; session.deviceId = pending.deviceId;
  ensure(DIR);
  writeJson(sessionFile(uid), session);
  try { fs.unlinkSync(pendingFile(state)); } catch { /* one-shot */ }
  try {
    const user = await request(uid, 'user.info', {});
    const s = readJson<T5Session>(sessionFile(uid), session);
    s.user = user as Record<string, unknown>;
    writeJson(sessionFile(uid), s);
  } catch { /* status still authorized; system info will surface errors */ }
  return status(uid);
}

export function getSession(uid: string): T5Session | null {
  return readJson<T5Session | null>(sessionFile(uid), null);
}

export function saveTokens(uid: string, tokens: { accessToken: string; refreshToken?: string; expiresAt: number }): void {
  const s = getSession(uid);
  if (!s) return;
  s.accessToken = tokens.accessToken;
  if (tokens.refreshToken) s.refreshToken = tokens.refreshToken;
  s.expiresAt = tokens.expiresAt;
  delete s.invalidAt;
  writeJson(sessionFile(uid), s);
}

export async function refresh(uid: string, session: T5Session): Promise<T5Session> {
  if (!session.refreshToken) throw new T5Error('刷新令牌缺失', '重新授权');
  const r = await postJson(new URL('/oauthapi/refresh', session.endpoint).href, { client_id: CLIENT_ID, device_id: session.deviceId, refresh_token: session.refreshToken, grant_type: 'refresh_token' });
  const next = tokenEnvelope(r.json, session.refreshToken);
  if (!next) throw new T5Error('刷新令牌失败', '飞牛账号可能已撤销授权，请重新授权', 'FNBOX_UNAUTHORIZED');
  const merged: T5Session = { ...session, ...next, endpoint: session.endpoint, scopes: session.scopes, tier: session.tier, deviceId: session.deviceId, ...(session.user ? { user: session.user } : {}) };
  writeJson(sessionFile(uid), merged);
  return merged;
}

export async function request(uid: string, req: string, payload: Record<string, unknown> = {}, timeout = 10000): Promise<unknown> {
  let session = readJson<T5Session | null>(sessionFile(uid), null);
  if (!session) throw new T5Error('尚未授权 T5', '在设置页完成飞牛账号设备授权');
  if (session.invalidAt) throw new T5Error('T5 授权已失效', '重新授权后再试', 'FNBOX_UNAUTHORIZED');
  if (session.expiresAt <= Math.floor(Date.now() / 1000) + 60) session = await refresh(uid, session);
  const send = async (token: string) => fetch(new URL('/ogh/ac/w', session!.endpoint), {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...payload, req, reqid: `${Date.now()}${crypto.randomBytes(6).toString('hex')}` }),
    redirect: 'manual', signal: AbortSignal.timeout(timeout),
  });
  let res = await send(session.accessToken);
  if (res.status === 401) {
    try { session = await refresh(uid, session); } catch (e) {
      session.invalidAt = new Date().toISOString(); writeJson(sessionFile(uid), session);
      throw e instanceof AppError ? e : new T5Error('刷新令牌失败', '重新授权后再试', 'FNBOX_UNAUTHORIZED');
    }
    res = await send(session.accessToken);
    if (res.status === 401) {
      session.invalidAt = new Date().toISOString(); writeJson(sessionFile(uid), session);
      throw new T5Error('飞牛网关拒绝访问', '重新授权后再试', 'FNBOX_UNAUTHORIZED');
    }
  }
  if (!res.ok) throw new T5Error(`飞牛网关请求失败（HTTP ${res.status}）`, `${req} 未执行；请检查网关与授权等级`);
  let data: unknown;
  try { data = await res.json(); } catch { throw new T5Error('飞牛网关返回非 JSON', `${req} 响应无法解析`); }
  const one = Array.isArray(data) ? data[0] : data;
  const obj = one as Record<string, unknown>;
  if (obj && typeof obj === 'object' && ('result' in obj || 'errno' in obj)) {
    if (obj.result !== undefined && obj.result !== 'succ' && obj.result !== 0) throw new T5Error(String(obj.errmsg ?? obj.msg ?? '飞牛接口返回失败'), `${req} code=${String(obj.errno ?? obj.code ?? 'unknown')}`);
  }
  return one;
}

export function status(uid: string): { authorized: boolean; tier: number; scopes: string[]; expiresAt: string | null; user: Record<string, unknown> | null; endpoint: string | null; error: string | null } {
  const s = readJson<T5Session | null>(sessionFile(uid), null);
  if (!s) return { authorized: false, tier: 0, scopes: [], expiresAt: null, user: null, endpoint: null, error: null };
  const authorized = !s.invalidAt && Boolean(s.refreshToken);
  return { authorized, tier: s.tier, scopes: s.scopes, expiresAt: new Date(s.expiresAt * 1000).toISOString(), user: s.user ?? null, endpoint: s.endpoint, error: s.invalidAt ? '授权已失效，请重新授权' : null };
}

export function anyAuthorized(): boolean {
  try {
    for (const f of fs.readdirSync(DIR)) {
      if (!/^u[a-f0-9]+\.json$/.test(f)) continue;
      const s = readJson<T5Session | null>(path.join(DIR, f), null);
      if (s && !s.invalidAt && s.refreshToken) return true;
    }
  } catch { /* none */ }
  return false;
}

export function revoke(uid: string): boolean {
  try { fs.unlinkSync(sessionFile(uid)); return true; } catch { return false; }
}

export async function systemInfo(uid: string): Promise<Record<string, unknown>> {
  const [host, version, hardware, uptime, machine] = await Promise.all([
    request(uid, 'appcgi.sysinfo.getHostName', {}), request(uid, 'appcgi.sysinfo.getTrimVersion', {}),
    request(uid, 'appcgi.sysinfo.getHardwareInfo', {}), request(uid, 'appcgi.sysinfo.getUptime', {}),
    request(uid, 'appcgi.sysinfo.getMachineId', {}),
  ]);
  return { host, version, hardware, uptime, machine, source: 'T5', fnbox: APP_VERSION, local: SYS_VERSION };
}
