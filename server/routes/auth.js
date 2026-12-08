import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import { setPasswordFile, checkLogin, authEnabled, createSession, dropSession, sessionFrom } from '../lib/security.js';
import { listLocalUsers, publicLocalUsers, createLocalUser, updateLocalUser, deleteLocalUser, verifyLocalUser } from '../lib/localusers.js';
import { identityFromToken, nasIdentity, nasTokenPresent } from '../lib/nas-sso.js';
import { navFor } from '../core/perms.js';
import { rootStatus, setRootAuth, clearRootAuth, testRootAuth } from '../lib/rootauth.js';
import {
  FNOS_CLIENT_ID,
  FNOS_CLIENT_SECRET,
  FNOS_APP_NAME,
  buildAuthorizeUrl,
  oauthStatus,
  createOAuthState,
  exchangeCode,
  oauthOrigin,
  sanitizeOrigin,
  takeOAuthState,
  userInfo,
  fnosBrowserLoginUrl,
  fnosWebOrigin,
} from '../lib/fnos-oauth.js';

/**
 * 登录模型：
 * - 飞牛原生登录（主路径）：优先使用浏览器已有的 fnOS 桌面会话；没有会话时打开
 *   fnOS 自己的登录页，登录后共享 Cookie 自动回到 fnbox，不在 fnbox 内收集飞牛密码。
 * - fnOS 原生 OAuth：部署者配置 fnbox 自己的 client_id 后启用，与飞牛影视同一条
 *   /signin + 一次性 code + PKCE 授权链路，不冒充影视或 trim-cli。
 * - NAS 账号密码：仅作为原生登录窗口不可用时的降级入口。
 * - fnbox 其他账号：仅用于 fnbox 自身，账号在「设置 → 本地账号」创建，不写入 fnOS。
 * - 本机访问密码：未接管 fnOS 时的兼容模式。
 */
// 登录密码应用层加密：浏览器用 RSA-OAEP(SHA-256) 加密，私钥只存在本进程内存。
const LOGIN_KEY = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function loginPassword(body) {
  const enc = String(body.passwordEnc || '').trim();
  if (enc) {
    try {
      const out = crypto.privateDecrypt(
        { key: LOGIN_KEY.privateKey, oaepHash: 'sha256' },
        Buffer.from(enc, 'base64')
      ).toString('utf8');
      if (!out) throw new Error('empty');
      return out;
    } catch {
      throw Object.assign(new Error('登录密码解密失败，请刷新页面重试'), { status: 400, code: 'LOGIN_DECRYPT' });
    }
  }
  // 兼容旧客户端/本机 CLI：没有密文时才接受明文；登录页始终走密文。
  return String(body.password || '');
}

function authMode(ctx) {
  if (ctx.fnos.status().authAvailable) return 'fnos';
  if (ctx.authEnabled()) return 'local';
  if (listLocalUsers(ctx.etcDir).length) return 'account';
  return 'open';
}

function setSid(res, s, req) {
  const https = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  res.setHeader('Set-Cookie', `fnbox_sid=${s.sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${https ? '; Secure' : ''}`);
}

function loginSession(ctx, res, req, who, source, role) {
  const ip = req.socket.remoteAddress || 'unknown';
  const s = createSession({ ip, role, user: who, source, fnos: source === 'fnos' || source === 'nas-sso' });
  setSid(res, s, req);
  ctx.audit(role === 'admin' ? '管理员登录' : '只读登录', `${source} ${who} 来自 ${ip}`, { after: { fingerprint: s.fingerprint, source } });
  return s;
}

function publicSession(ctx, req) {
  const mode = authMode(ctx);
  const enabled = ctx.authEnabled();
  const fnosOn = ctx.fnos.status().authAvailable;
  const accounts = listLocalUsers(ctx.etcDir);
  return {
    ok: true,
    authEnabled: enabled || fnosOn || accounts.length > 0,
    authMode: mode,
    localAuthEnabled: enabled && !fnosOn,
    fnosAuthEnabled: fnosOn,
    nasSso: fnosOn,
    nasSession: nasTokenPresent(req),
    desktopSso: fnosOn,
    oauthEnabled: oauthStatus().enabled,
    nasBrowserEnabled: fnosOn && !!fnosBrowserLoginUrl(req, ctx.fnos.status()),
    loginMethods: {
      nasPassword: fnosOn,
      desktopSession: fnosOn,
      nasBrowser: fnosOn,
      oauth: oauthStatus().enabled,
      localAccount: accounts.some((a) => a.enabled),
    },
    localAccounts: accounts.filter((a) => a.enabled).length,
    loggedIn: mode === 'open' ? true : !!sessionFrom(req),
    appName: ctx.displayName,
    serverName: process.env.FNBOX_SERVER_NAME || os.hostname().replace(/\.local$/i, ''),
    version: ctx.version,
    base: process.env.SS_BASE || '/app/fnbox',
  };
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/session/public',
      handler: async (req, res, _p, { session }) => {
        if (session) {
          ctx.json(res, { ...publicSession(ctx, req), loggedIn: true });
          return;
        }
        ctx.json(res, publicSession(ctx, req));
      },
    },
    {
      method: 'GET',
      path: '/api/session',
      handler: async (req, res, _p, { session }) => {
        const mode = authMode(ctx);
        if (!session && mode !== 'open') {
          ctx.json(res, { ok: false, error: '未登录', code: 'UNAUTHORIZED', message: '未登录' }, 401);
          return;
        }
        const role = session ? session.role : 'admin';
        const ui = ctx.store.get('settings') || {};
        ctx.json(res, {
          ...publicSession(ctx, req),
          loggedIn: true,
          role,
          roleLabel: role === 'admin' ? '管理员' : role === 'operator' ? '运维' : role === 'viewer' ? '只读' : '',
          nav: navFor(role || 'viewer'),
          user: session ? session.user || '' : '',
          source: session ? session.source || '' : 'open',
          csrf: session ? session.csrf : '',
          ui: { theme: ui.theme || 'dark', accent: ui.accent || '#4f8cff', hasBackground: !!ui.background },
        });
      },
    },
    {
      method: 'GET',
      path: '/api/login/key',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, algorithm: 'RSA-OAEP-256', publicKey: LOGIN_KEY.publicKey });
      },
    },
    {
      method: 'GET',
      path: '/api/auth/accounts/public',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, accounts: publicLocalUsers(ctx.etcDir) });
      },
    },
    {
      /* 使用 NAS 账号登录：有 fnbox 自有 OAuth client 时走原生授权弹窗；
         没有时打开 fnOS 自己的登录页，由 fnOS 完成认证，fnbox 只接收共享会话。 */
      method: 'GET',
      path: '/api/login/nas/start',
      handler: async (req, res, _p, { qs }) => {
        const st = ctx.fnos.status();
        if (!st.authAvailable) {
          throw Object.assign(new Error('当前未检测到本机 fnOS 认证，无法使用 NAS 账号登录'), { status: 501, code: 'FNOS_UNAVAILABLE' });
        }
        const origin = sanitizeOrigin(qs.get('origin') || '', req) || oauthOrigin(req);
        if (!origin) throw Object.assign(new Error('无法确定 fnbox 访问地址'), { status: 400, code: 'NO_ORIGIN' });

        if (!oauthStatus().enabled) {
          const url = fnosBrowserLoginUrl(req, st, origin);
          if (!url) throw Object.assign(new Error('无法确定 fnOS 登录页地址，请使用 NAS 账号密码'), { status: 501, code: 'NAS_BROWSER_UNAVAILABLE' });
          ctx.json(res, { ok: true, mode: 'browser', url, appName: FNOS_APP_NAME });
          return;
        }

        const base = String(process.env.SS_BASE || '/app/fnbox').replace(/\/+$/, '');
        const redirectUri = `${origin}${base}/api/login/nas/oauth`;
        const oauth = createOAuthState(origin, redirectUri);
        ctx.json(res, {
          ok: true,
          mode: 'oauth',
          url: buildAuthorizeUrl({ origin: fnosWebOrigin(req, st, origin) || origin, redirectUri, state: oauth.state, challenge: oauth.challenge }),
          state: oauth.state,
          clientId: FNOS_CLIENT_ID,
          clientSecretSet: !!FNOS_CLIENT_SECRET,
          appName: FNOS_APP_NAME,
          redirectUri,
        });
      },
    },
    {
      /* 桌面会话令牌登录：从飞牛桌面内嵌页读取 fnos-token / ost，服务端用 check_token 校验。
         不保存令牌，只保留校验结果；令牌失效即回到原生授权页。 */
      method: 'POST',
      path: '/api/login/nas/token',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const token = String(body.token || '').trim();
        if (!token) throw Object.assign(new Error('缺少飞牛会话令牌'), { status: 400, code: 'NO_NAS_TOKEN' });
        const who = await identityFromToken(token);
        if (!who) throw Object.assign(new Error('飞牛会话已失效，请重新登录飞牛桌面或使用授权登录'), { status: 401, code: 'NAS_TOKEN_INVALID' });
        loginSession(ctx, res, req, who.user, 'nas-token', who.admin ? 'admin' : 'viewer');
        ctx.audit('NAS 桌面令牌登录', `${who.user}`);
        ctx.json(res, { ok: true, user: who.user, admin: !!who.admin });
      },
    },
    {
      /* 第二步：fnOS 授权后回调。授权码只在服务端换取 token，不进入前端、不写盘。 */
      method: 'GET',
      path: '/api/login/nas/oauth',
      handler: async (req, res, _p, { qs }) => {
        const code = String(qs.get('code') || '').trim();
        const state = String(qs.get('state') || '').trim();
        const saved = takeOAuthState(state);
        const fail = (msg, detail = '') => {
          const target = `${saved?.origin || oauthOrigin(req)}${String(process.env.SS_BASE || '/app/fnbox').replace(/\/+$/, '')}/login?oauth_error=${encodeURIComponent(msg)}`;
          res.writeHead(302, { Location: target });
          res.end();
          if (detail) console.error('[fnbox] oauth callback', detail);
        };
        if (!code) return fail('没有收到飞牛授权码');
        if (!saved) return fail('授权状态已过期，请重新点击使用 NAS 账号登录');
        try {
          let who = null;
          try { who = await nasIdentity(req); } catch {}
          if (!who) {
            const ex = await exchangeCode({ code, redirectUri: saved.redirectUri, codeVerifier: saved.verifier });
            who = await userInfo(ex.token);
          }
          if (!who) throw Object.assign(new Error('无法读取飞牛账号身份'), { code: 'OAUTH_NO_USER' });
          const s = loginSession(ctx, res, req, who.user, 'nas-sso', who.admin ? 'admin' : 'viewer');
          ctx.audit('飞牛原生授权登录', `${who.user} · ${FNOS_APP_NAME}`);
          res.writeHead(302, { Location: `${saved.origin}${String(process.env.SS_BASE || '/app/fnbox').replace(/\/+$/, '')}/` });
          res.end();
          void s;
        } catch (e) {
          try {
            fs.writeFileSync(`${ctx.dataDir}/oauth-error.json`, JSON.stringify({ at: new Date().toISOString(), message: e.message, code: e.code, attempts: e.attempts || [] }, null, 2));
          } catch {}
          return fail(e.message || '飞牛授权失败', JSON.stringify(e.attempts || ''));
        }
      },
    },
    {
      method: 'POST',
      path: '/api/login',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const ip = req.socket.remoteAddress || 'unknown';
        const fnosOn = ctx.fnos.status().authAvailable;
        const localOn = authEnabled(ctx.authFile);
        const kind = body.kind || (body.username ? 'fnos' : 'local');

        /* ---- NAS 桌面一键登录：只接受浏览器已有的 fnOS 会话 ---- */
        if (kind === 'nas' || kind === 'nas-sso') {
          if (!fnosOn) throw Object.assign(new Error('当前版本未检测到本机 fnOS 认证，请使用 fnbox 本地账号登录'), { status: 400, code: 'NAS_SSO_OFF' });
          const who = await nasIdentity(req);
          if (!who) {
            ctx.audit('登录失败', `未检测到 fnOS 会话 来自 ${ip}`);
            throw Object.assign(new Error('还未检测到飞牛登录状态，请先在飞牛登录页完成登录'), { status: 401, code: 'NO_NAS_SESSION' });
          }
          const s = loginSession(ctx, res, req, who.user, 'nas-sso', who.admin ? 'admin' : 'viewer');
          ctx.json(res, { ok: true, role: s.role, user: s.user, csrf: s.csrf, authMode: 'fnos' });
          return;
        }

        /* ---- fnbox 本地其他账号 ---- */
        if (kind === 'account' || body.account) {
          const username = String(body.username || body.account || '').trim();
          const password = loginPassword(body);
          if (!username || !password) throw Object.assign(new Error('请输入 fnbox 账号与密码'), { status: 400 });
          const who = verifyLocalUser(ctx.etcDir, username, password);
          if (!who) {
            await new Promise((r) => setTimeout(r, 600));
            throw Object.assign(new Error('fnbox 账号或密码错误'), { status: 401 });
          }
          const s = loginSession(ctx, res, req, who.username, 'fnbox-user', ['admin', 'operator', 'viewer'].includes(who.role) ? who.role : 'viewer');
          ctx.json(res, { ok: true, role: s.role, user: s.user, csrf: s.csrf, authMode: 'local-account' });
          return;
        }

        /* ---- 飞牛账号密码（兼容没有桌面会话的场景） ---- */
        if (kind === 'fnos') {
          if (!fnosOn) throw Object.assign(new Error('尚未配置 fnOS 连接，请使用 fnbox 账号登录'), { status: 400 });
          const username = String(body.username || '').trim();
          const password = loginPassword(body);
          if (!username || !password) throw Object.assign(new Error('请输入飞牛账号与密码'), { status: 400 });
          let who;
          try {
            who = await ctx.fnos.loginAs(username, password);
          } catch (e) {
            ctx.audit('登录失败', `fnOS 账号 ${username} 来自 ${ip}：${e.message}`);
            await new Promise((r) => setTimeout(r, 600));
            throw Object.assign(new Error(`飞牛账号验证失败：${e.message}`), { status: 401 });
          }
          const s = loginSession(ctx, res, req, who.user, 'fnos', who.admin ? 'admin' : 'viewer');
          ctx.json(res, { ok: true, role: s.role, user: s.user, csrf: s.csrf, authMode: 'fnos' });
          return;
        }

        /* ---- 兼容：本机访问密码 ---- */
        if (fnosOn) throw Object.assign(new Error('权限由飞牛原生管理员账户接管，请使用 NAS 一键登录或 fnbox 账号'), { status: 403 });
        if (!localOn) {
          const s = loginSession(ctx, res, req, 'local', 'open', 'admin');
          ctx.json(res, { ok: true, role: 'admin', csrf: s.csrf, authMode: 'open' });
          return;
        }
        const password = loginPassword(body);
        if (!password) throw Object.assign(new Error('请输入访问密码'), { status: 400 });
        if (!checkLogin(password, ctx.authFile)) {
          ctx.audit('登录失败', `本机密码 来自 ${ip}`);
          await new Promise((r) => setTimeout(r, 600));
          throw Object.assign(new Error('密码错误'), { status: 401 });
        }
        const s = loginSession(ctx, res, req, 'local', 'local', 'admin');
        ctx.json(res, { ok: true, role: 'admin', csrf: s.csrf, authMode: 'local' });
      },
    },
    {
      method: 'POST',
      path: '/api/logout',
      handler: async (req, res, _p, { session }) => {
        if (session) {
          dropSession(session.sid);
          ctx.audit('退出登录', session.user || '');
        }
        res.setHeader('Set-Cookie', 'fnbox_sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'POST',
      path: '/api/auth/password',
      handler: async (req, res, _p, { session }) => {
        if (ctx.fnos.status().authAvailable) throw Object.assign(new Error('权限由飞牛原生管理员账户接管，本机访问密码已停用'), { status: 403 });
        if (session && session.role !== 'admin') throw Object.assign(new Error('只读账号不能修改访问密码'), { status: 403 });
        const body = await ctx.readJson(req);
        const enabled = ctx.authEnabled();
        if (enabled && !checkLogin(String(body.current || ''), ctx.authFile)) {
          throw Object.assign(new Error('当前密码不正确'), { status: 401 });
        }
        const next = String(body.password || '');
        if (next && next.length < 6) throw Object.assign(new Error('新密码至少 6 位'), { status: 400 });
        setPasswordFile(ctx.authFile, next);
        ctx.audit('修改访问密码', (next ? '已启用密码' : '已关闭密码') + (session ? ` · ${session.user || ''}` : ''));
        ctx.json(res, { ok: true, authEnabled: !!next });
      },
    },

    /* ---------------- fnbox 本地账号管理 ---------------- */
    {
      method: 'GET',
      path: '/api/auth/accounts',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, accounts: listLocalUsers(ctx.etcDir) });
      },
    },
    {
      method: 'POST',
      path: '/api/auth/accounts',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const u = createLocalUser(ctx.etcDir, body);
        ctx.audit('创建 fnbox 本地账号', `${u.username} · ${u.role}`);
        ctx.json(res, { ok: true, account: u });
      },
    },
    {
      method: 'PATCH',
      path: '/api/auth/accounts/:id',
      handler: async (req, res, params) => {
        const body = await ctx.readJson(req);
        const u = updateLocalUser(ctx.etcDir, params.id, body);
        ctx.audit('更新 fnbox 本地账号', `${u.username} · ${u.role}`);
        ctx.json(res, { ok: true, account: u });
      },
    },
    {
      method: 'DELETE',
      path: '/api/auth/accounts/:id',
      handler: async (req, res, params) => {
        const u = deleteLocalUser(ctx.etcDir, params.id);
        ctx.audit('删除 fnbox 本地账号', u.username);
        ctx.json(res, { ok: true });
      },
    },

    /* ---------------- Root 受控授权 ---------------- */
    {
      method: 'GET',
      path: '/api/auth/root',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, ...rootStatus(ctx.etcDir), sudoAvailable: ctx.which('sudo') || '' });
      },
    },
    {
      method: 'POST',
      path: '/api/auth/root',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const status = await setRootAuth(ctx.etcDir, body);
        try {
          const test = await testRootAuth(ctx.etcDir);
          ctx.audit('设置 root 授权', '保存后已自动校验 root');
          ctx.json(res, { ok: true, ...status, verified: true, uid: test.uid });
        } catch (e) {
          clearRootAuth(ctx.etcDir);
          ctx.audit('设置 root 授权失败', e.message);
          throw Object.assign(new Error('root 校验失败，凭据未保存：' + e.message), { status: 400, code: 'ROOT_INVALID' });
        }
      },
    },
    {
      method: 'POST',
      path: '/api/auth/root/test',
      handler: async (req, res) => {
        const r = await testRootAuth(ctx.etcDir);
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'DELETE',
      path: '/api/auth/root',
      handler: async (req, res) => {
        await clearRootAuth(ctx.etcDir);
        ctx.audit('清除 root 授权', '只删除 fnbox 保存的凭据');
        ctx.json(res, { ok: true });
      },
    },
  ];
}
