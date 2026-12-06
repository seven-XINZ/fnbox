import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { FnOSClient } from './fnosws.js';

const run = promisify(execFile);
const CACHE = new Map();
const CACHE_TTL = 45 * 1000;

function cookieValue(req, names) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (!names.includes(name)) continue;
    try {
      return decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      return part.slice(i + 1).trim();
    }
  }
  return '';
}

function clean(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
}

function truthy(v) {
  return [true, 1, '1', 'true', 'yes', 'admin', 'administrator', 'superuser'].includes(String(v).toLowerCase());
}

function parseIdentity(data, fallbackUser) {
  if (!data || typeof data !== 'object') return null;
  let admin = undefined;
  for (const k of ['is_admin', 'isAdmin', 'admin', 'is_superuser', 'isSuperuser']) {
    if (data[k] !== undefined) {
      admin = truthy(data[k]);
      break;
    }
  }
  if (admin === undefined && data.user && typeof data.user === 'object') {
    for (const k of ['is_admin', 'isAdmin', 'admin', 'is_superuser', 'isSuperuser']) {
      if (data.user[k] !== undefined) {
        admin = truthy(data.user[k]);
        break;
      }
    }
  }
  const user =
    (typeof data.user === 'string' && data.user) ||
    data.user?.username ||
    data.user?.name ||
    data.username ||
    data.name ||
    fallbackUser ||
    '';
  const uid = Number(data.uid ?? data.user?.uid ?? 0) || null;
  if (!user) return null;
  return { user, uid, admin: admin === true };
}

/**
 * 用 fnOS 自带的 check_token 校验浏览器携带的 `ost` 令牌。
 * 这是最可靠的一键登录方式：不接触 NAS 密码，也不把浏览器令牌写盘。
 */
async function checkFnOSToken(token) {
  const bin = '/usr/trim/bin/check_token';
  if (!fs.existsSync(bin) || !token) return null;
  try {
    const shim = new URL('./check_token_shim.so', import.meta.url).pathname;
    const env = {
      ...process.env,
      LD_LIBRARY_PATH: ['/usr/trim/lib', '/usr/trim/lib/trim', process.env.LD_LIBRARY_PATH || '']
        .filter(Boolean)
        .join(':'),
    };
    // fnOS 部分版本的 check_token 与 libntoken 的 C++ ABI 不一致；
    // 打包的 x86/arm 同名 shim 只做符号转发，失败时仍回落到 WebSocket tokenLogin。
    if (process.arch === 'x64') {
      try { fs.accessSync(shim, fs.constants.R_OK); env.LD_PRELOAD = shim; } catch {}
    }
    const { stdout } = await run(bin, [token], {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      env,
    });
    const text = clean(stdout);
    if (!text) return null;
    // 实际输出形如：[tokensrv_query2] uid:1000, is_admin:1, username:seven
    const m = text.match(/uid\s*[:=]\s*(\d+)\s*,\s*is_admin\s*[:=]\s*(\d+)\s*,\s*username\s*[:=]\s*([^,\s]+)/i);
    if (m) return { user: m[3], uid: Number(m[1]), admin: truthy(m[2]) };
    const obj = {};
    for (const line of text.split(/\r?\n/)) {
      const kv = line.match(/^\s*([A-Za-z_]+)\s*[:=]\s*(.+?)\s*$/);
      if (kv) obj[kv[1]] = kv[2];
    }
    if (text.startsWith('{')) {
      try { Object.assign(obj, JSON.parse(text)); } catch {}
    }
    if (!obj.uid && !obj.username && !obj.user) return null;
    obj.admin = obj.admin ?? obj.is_admin ?? obj.isAdmin ?? (String(obj.role || '').toLowerCase() === 'admin');
    return parseIdentity(obj);
  } catch {
    return null;
  }
}

async function wsTokenIdentity(host, accessToken, longToken) {
  let client = null;
  try {
    client = new FnOSClient(host, 5666, 7000);
    await client.connect('main');
    if (accessToken) {
      client.token = accessToken;
      try {
        const info = await client.userInfo();
        const id = parseIdentity(info, '');
        if (id) return id;
      } catch {}
    }
    if (longToken) {
      await client.tokenLogin(longToken);
      const info = await client.userInfo();
      const id = parseIdentity(info, '');
      if (id) return id;
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      client?.close();
    } catch {}
  }
}

/**
 * 从当前 HTTP 请求解析飞牛登录身份。
 * 返回 null 表示浏览器没有可用的 fnOS 会话。
 */
export async function nasIdentity(req) {
  const tokens = [];
  const raw = [
    ['ost', cookieValue(req, ['ost'])],
    ['fnos-token', cookieValue(req, ['fnos-token', 'fnos_token'])],
    ['osrt', cookieValue(req, ['osrt'])],
    ['fnos-long-token', cookieValue(req, ['fnos-long-token', 'fnos_long_token'])],
  ].filter(([, v]) => v);

  for (const [kind, token] of raw) {
    const key = crypto.createHash('sha256').update(kind + ':' + token).digest('hex');
    const hit = CACHE.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.identity;
    let identity = null;
    if (token.length === 44 || token.length >= 20) identity = await checkFnOSToken(token);
    if (!identity) {
      const access = kind === 'ost' || kind === 'fnos-token' ? token : '';
      const long = kind === 'osrt' || kind === 'fnos-long-token' ? token : '';
      identity = await wsTokenIdentity('127.0.0.1', access, long);
    }
    if (identity) {
      CACHE.set(key, { at: Date.now(), identity });
      return identity;
    }
  }
  return null;
}

export async function identityFromToken(token) {
  const t = String(token || '').trim();
  if (!t || t.length < 20 || t.length > 4096) return null;
  let identity = null;
  if (t.length === 44 || /^[A-Za-z0-9+/=_-]{40,}$/.test(t)) identity = await checkFnOSToken(t);
  if (!identity) identity = await wsTokenIdentity('127.0.0.1', t, t);
  return identity;
}

export function nasTokenPresent(req) {
  return !!(
    cookieValue(req, ['ost']) ||
    cookieValue(req, ['fnos-token', 'fnos_token']) ||
    cookieValue(req, ['osrt']) ||
    cookieValue(req, ['fnos-long-token', 'fnos_long_token'])
  );
}

