import crypto from 'node:crypto';

/**
 * 飞牛 fnOS 原生 OAuth 登录（与飞牛影视同一条链路）。
 *
 * 授权页：GET /signin?client_id=...&redirect_uri=...&response_type=code
 *          &code_challenge=...&code_challenge_method=S256&state=...
 * 用户确认后 fnOS 把一次性 code 追加到 redirect_uri；
 * fnbox 服务端用 code + code_verifier 调 /oauthapi/third-part/token 换 token。
 *
 * fnOS 的第三方客户端是公共客户端（PKCE，不强制 client_secret），因此只要求
 * FNBOX_FNOS_CLIENT_ID；client_secret 可选，仅用于兼容部分版本的机密客户端。
 * 严禁复用飞牛影视或 trim-cli 的 client_id：授权弹窗会显示别人的应用名，属于身份冒充。
 * 没有自己的 client_id 时，不伪造原生授权弹窗，改用 fnOS 原生登录页 + 共享会话。
 */
export const FNOS_CLIENT_ID = String(process.env.FNBOX_FNOS_CLIENT_ID || '').trim();
export const FNOS_CLIENT_SECRET = String(process.env.FNBOX_FNOS_CLIENT_SECRET || '').trim();
export const FNOS_APP_NAME = String(process.env.FNBOX_FNOS_CLIENT_APP_NAME || 'fnbox').trim() || 'fnbox';
export const FNOS_OAUTH_ENABLED = !!FNOS_CLIENT_ID;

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

function pkcePair() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function createOAuthState(origin, redirectUri) {
  pruneStates();
  const state = crypto.randomBytes(24).toString('hex');
  const { verifier, challenge } = pkcePair();
  states.set(state, { at: Date.now(), origin, redirectUri, verifier });
  return { state, challenge };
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

export function buildAuthorizeUrl({ origin, redirectUri, state, challenge }) {
  if (!FNOS_OAUTH_ENABLED) {
    throw Object.assign(new Error('未配置 fnOS OAuth 客户端，原生授权登录不可用'), { status: 501, code: 'OAUTH_NOT_CONFIGURED' });
  }
  const qs = new URLSearchParams({
    client_id: FNOS_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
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
  return { status: r.status, data: await json(r) };
}

async function postForm(url, body, headers = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(8000),
  });
  return { status: r.status, data: await json(r) };
}

/**
 * 授权码换 token。第三方公共客户端优先走 /oauthapi/third-part/token（PKCE），
 * 再兼容 /oauthapi/token；只有明确拿到 access_token 才算成功。
 */
export async function exchangeCode({ code, redirectUri, codeVerifier, clientId = FNOS_CLIENT_ID, clientSecret = FNOS_CLIENT_SECRET }) {
  if (!FNOS_OAUTH_ENABLED) {
    throw Object.assign(new Error('未配置 fnOS OAuth 客户端，不能换取授权码'), { status: 501, code: 'OAUTH_NOT_CONFIGURED' });
  }
  if (!code) throw Object.assign(new Error('授权码为空'), { status: 400, code: 'OAUTH_NO_CODE' });
  if (!codeVerifier) throw Object.assign(new Error('缺少 PKCE 校验串，请重新发起授权'), { status: 400, code: 'OAUTH_NO_VERIFIER' });

  const base = 'http://127.0.0.1:5666';
  const attempts = [];
  const third = {
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  };
  if (clientSecret) third.client_secret = clientSecret;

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

  let hit = await tryOne('third-part-json', () => postJson(`${base}/oauthapi/third-part/token`, third));
  if (hit) return { ...hit, attempts };

  hit = await tryOne('third-part-form', () => postForm(`${base}/oauthapi/third-part/token`, third));
  if (hit) return { ...hit, attempts };

  const legacy = { ...third };
  delete legacy.code_verifier;
  hit = await tryOne('token-json', () => postJson(`${base}/oauthapi/token`, legacy));
  if (hit) return { ...hit, attempts };

  hit = await tryOne('token-form', () => postForm(`${base}/oauthapi/token`, legacy));
  if (hit) return { ...hit, attempts };

  throw Object.assign(new Error('fnOS 授权码换取登录令牌失败'), {
    status: 401,
    code: 'OAUTH_EXCHANGE_FAILED',
    attempts,
  });
}

export async function userInfo(token) {
  if (!token) return null;
  // fnOS 的 userinfo 只接受 POST（GET 会 404），同时带上 Bearer 与 X-Token 兼容不同版本。
  const r = await fetch('http://127.0.0.1:5666/oauthapi/userinfo', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Token': token, 'Content-Type': 'application/json' },
    body: '{}',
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

/**
 * 无自有 OAuth client 时的合法降级：打开 fnOS 自己的登录页。
 * 浏览器在 fnOS 登录成功后，同一主机（Cookie 不区分端口）会带上 fnos-token，
 * fnbox 轮询 /api/session/public 即可自动完成登录。不伪造授权弹窗、不收集密码。
 */
export function fnosWebOrigin(req, fnosStatus, browserOrigin = '') {
  const explicit = String(process.env.FNBOX_FNOS_WEB_URL || '').trim();
  if (explicit) {
    try {
      const u = new URL(explicit);
      if (['http:', 'https:'].includes(u.protocol) && u.hostname && !u.username && !u.password) {
        return u.origin;
      }
    } catch {}
  }
  let hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  let browserScheme = '';
  try {
    const u = new URL(String(browserOrigin || ''));
    if (['http:', 'https:'].includes(u.protocol) && u.hostname && !u.username && !u.password) {
      hostHeader = u.host;
      browserScheme = u.protocol.replace(':', '');
    }
  } catch {}
  let browserHost = '';
  let browserPort = 0;
  try {
    const u = new URL(`http://${hostHeader}`);
    browserHost = u.hostname;
    browserPort = Number(u.port || 0) || 0;
  } catch {}
  const loopback = (h) => !h || /^(127\.|localhost$|\[::1\]|::1$)/i.test(h);
  const fnosHost = fnosStatus?.host && !loopback(fnosStatus.host) ? fnosStatus.host : browserHost;
  if (!fnosHost) return '';
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const scheme = browserScheme === 'https' || forwardedProto === 'https' || String(process.env.FNBOX_FNOS_WEB_SCHEME || 'http').trim() === 'https' ? 'https' : 'http';
  const servicePort = Number(process.env.SS_PORT || 8621) || 8621;
  const fnosPort = Number(process.env.FNBOX_FNOS_WEB_PORT || fnosStatus?.port || 5666) || 5666;

  // 通过 fnOS 桌面 / 反向代理访问时，请求 Host 很可能就是 fnOS 的 80/443，
  // 这时不能硬拼 :5666，否则会把用户带到未开放的端口。若当前端口本身就是
  // fnOS 端口，也直接复用当前 origin；只有访问的是 fnbox 自己的 8621 端口时，
  // 才回落到同主机的 fnOS 端口。
  if (!browserPort || browserPort === 80 || browserPort === 443) {
    return `${scheme}://${browserHost}`;
  }
  if (browserPort === fnosPort) {
    const p = (scheme === 'http' && fnosPort === 80) || (scheme === 'https' && fnosPort === 443) ? '' : `:${fnosPort}`;
    return `${scheme}://${browserHost}${p}`;
  }
  if (browserPort !== servicePort) {
    // 访问端口既不是 fnOS 自身端口，也不是 fnbox 的 8621：很可能是飞牛影视等
    // 同主机应用（例如 5667）。此时必须回到 fnOS 桌面端口，避免把用户带到影视登录页。
    const fnosScheme = fnosPort === 443 ? 'https' : 'http';
    const portPart = (fnosScheme === 'http' && fnosPort === 80) || (fnosScheme === 'https' && fnosPort === 443) ? '' : `:${fnosPort}`;
    return `${fnosScheme}://${browserHost}${portPart}`;
  }
  const portPart = (scheme === 'http' && fnosPort === 80) || (scheme === 'https' && fnosPort === 443) ? '' : `:${fnosPort}`;
  return `${scheme}://${fnosHost}${portPart}`;
}

export function fnosBrowserLoginUrl(req, fnosStatus, browserOrigin = '') {
  const origin = fnosWebOrigin(req, fnosStatus, browserOrigin);
  return origin ? `${origin}/` : '';
}
