import crypto from 'node:crypto';

/**
 * 飞牛 fnOS 原生 OAuth 登录。
 *
 * 与飞牛影视 /signin 的登录方式保持一致：
 *   GET  /signin?client_id=...&redirect_uri=...&app_name=...
 *   用户确认授权后，fnOS 将 code 追加到 redirect_uri；
 *   fnbox 服务端用授权码换取 access token，再读取 /oauthapi/userinfo。
 *
 * 重要：fnOS 目前没有公开“第三方应用注册 OAuth client”的入口，不能复用飞牛影视的
 * client_id/secret，否则授权弹窗会显示“飞牛影视”，属于身份冒充且会把他人客户端凭据
 * 写进仓库。只有部署者显式配置 FNBOX_FNOS_CLIENT_ID 与 FNBOX_FNOS_CLIENT_SECRET 时，
 * 原生 OAuth 才启用；默认走“飞牛桌面会话令牌”或“NAS 账号密码直连”。
 */
export const FNOS_CLIENT_ID = String(process.env.FNBOX_FNOS_CLIENT_ID || '').trim();
export const FNOS_CLIENT_SECRET = String(process.env.FNBOX_FNOS_CLIENT_SECRET || '').trim();
export const FNOS_APP_NAME = String(process.env.FNBOX_FNOS_CLIENT_APP_NAME || 'fnbox').trim() || 'fnbox';
export const FNOS_OAUTH_ENABLED = !!(FNOS_CLIENT_ID && FNOS_CLIENT_SECRET);

export function oauthStatus() {
  return {
    enabled: FNOS_OAUTH_ENABLED,
    appName: FNOS_APP_NAME,
    clientIdHint: FNOS_CLIENT_ID ? `${FNOS_CLIENT_ID.slice(0, 4)}…` : '',
  };
}

const STATE_TTL = 10 * 60 * 1000;
const states = new Map();

function pruneStates() {
  const now = Date.now();
  for (const [k, v] of states) if (now - v.at > STATE_TTL) states.delete(k);
}

export function createOAuthState(origin, redirectUri) {
  pruneStates();
  const state = crypto.randomBytes(24).toString('hex');
  states.set(state, { at: Date.now(), origin, redirectUri });
  return state;
}

export function takeOAuthState(state) {
  if (!state) return null;
  const v = states.get(state);
  if (!v) return null;
  if (Date.now() - v.at > STATE_TTL) {
    states.delete(state);
    return null;
  }
  states.delete(state);
  return v;
}

export function oauthOrigin(req) {
  const env = String(process.env.FNBOX_PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  if (env) return env;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (host) return `${proto || (host.includes(':4443') ? 'https' : 'http')}://${host}`;
  return '';
}

export function buildAuthorizeUrl({ origin, redirectUri, state }) {
  if (!FNOS_OAUTH_ENABLED) {
    throw Object.assign(new Error('未配置 fnOS OAuth 客户端，原生授权登录不可用'), { status: 501, code: 'OAUTH_NOT_CONFIGURED' });
  }
  const qs = new URLSearchParams({
    client_id: FNOS_CLIENT_ID,
    redirect_uri: redirectUri,
    app_name: FNOS_APP_NAME,
  });
  if (state) qs.set('state', state);
  return `${origin.replace(/\/+$/, '')}/signin?${qs.toString()}`;
}

function json(res) {
  return res.json().catch(() => null);
}

async function postJson(url, body, headers = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  return { status: r.status, data: await json(r), text: '' };
}

async function postForm(url, body, headers = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(8000),
  });
  return { status: r.status, data: await json(r), text: '' };
}

/**
 * 授权码换 token。fnOS 的 token 端点在不同版本有 /oauthapi/token 与
 * /oauthapi/third-part/token 两种；按兼容顺序尝试，只有明确成功才返回。
 */
export async function exchangeCode({ code, redirectUri, clientId = FNOS_CLIENT_ID, clientSecret = FNOS_CLIENT_SECRET }) {
  if (!FNOS_OAUTH_ENABLED) {
    throw Object.assign(new Error('未配置 fnOS OAuth 客户端，不能换取授权码'), { status: 501, code: 'OAUTH_NOT_CONFIGURED' });
  }
  if (!code) throw Object.assign(new Error('授权码为空'), { status: 400, code: 'OAUTH_NO_CODE' });
  const base = 'http://127.0.0.1:5666';
  const attempts = [];
  const common = { client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri };

  const tryOne = async (name, fn) => {
    try {
      const r = await fn();
      attempts.push({ name, status: r.status, code: r.data?.code, msg: r.data?.msg });
      const d = r.data || {};
      const token = d.access_token || d.token || d.data?.access_token || d.data?.token;
      if (token) return { token, raw: d, attempt: name };
      return null;
    } catch (e) {
      attempts.push({ name, error: e.message });
      return null;
    }
  };

  let hit = await tryOne('token-json', () =>
    postJson(`${base}/oauthapi/token`, { grant_type: 'authorization_code', ...common })
  );
  if (hit) return { ...hit, attempts };

  hit = await tryOne('token-form', () =>
    postForm(`${base}/oauthapi/token`, { grant_type: 'authorization_code', ...common })
  );
  if (hit) return { ...hit, attempts };

  hit = await tryOne('third-part-json', () => postJson(`${base}/oauthapi/third-part/token`, common));
  if (hit) return { ...hit, attempts };

  throw Object.assign(new Error('fnOS 授权码换取登录令牌失败'), {
    status: 401,
    code: 'OAUTH_EXCHANGE_FAILED',
    attempts,
  });
}

export async function userInfo(token) {
  if (!token) return null;
  const r = await fetch('http://127.0.0.1:5666/oauthapi/userinfo', {
    headers: { Authorization: `Bearer ${token}`, 'X-Token': token },
    signal: AbortSignal.timeout(6000),
  });
  const d = await json(r);
  if (!d) return null;
  const body = d.data || d;
  const user = body.username || body.user || body.name || body.user_name || '';
  const uid = Number(body.uid || body.user_id || 0) || null;
  const admin = [true, 1, '1', 'true', 'admin', 'administrator', 'superuser'].includes(
    String(body.is_admin ?? body.isAdmin ?? body.admin ?? body.role ?? '').toLowerCase()
  );
  if (!user) return null;
  return { user, uid, admin, raw: body };
}

export function sanitizeOrigin(value, req) {
  const s = String(value || '').trim().replace(/\/+$/, '');
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    if (!u.host) return '';
    if (u.username || u.password) return '';
    // 优先允许当前请求 Host；同时允许显式配置的公网 Origin。
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const allowed = String(process.env.FNBOX_PUBLIC_ORIGIN || '').trim();
    if (host && u.host === host) return `${u.protocol}//${u.host}`;
    if (allowed) {
      const a = new URL(allowed);
      if (u.host === a.host) return `${u.protocol}//${u.host}`;
    }
    // 反代网关下 Node 看到的 Host 可能是 127.0.0.1，而浏览器 Origin 是公网域名。
    if (/^https?:$/.test(u.protocol) && u.hostname && !/^(127\.|localhost$|\[::1\])/.test(u.hostname)) {
      return `${u.protocol}//${u.host}`;
    }
  } catch {}
  return '';
}
