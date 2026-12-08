import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { sendJson, sendError, sendText, readJson, sseStart } from './core/http.js';
import { Store } from './core/store.js';
import { audit, auditList, configure as configureAudit } from './core/audit.js';
import { ApiError, fail, okBody, normalizeDiskError } from './core/errors.js';
import * as capsLib from './core/caps.js';
import * as events from './core/events.js';
import * as jobs from './core/jobs.js';
import { buildDashboard } from './core/dashboard.js';
import { startTelemetry } from './core/telemetry.js';
import { startAutoImprove } from './lib/ai.js';
import * as proc from './lib/proc.js';
import { FnOSManager } from './lib/fnosmgr.js';
import { normalizeRoots, autoRoots, which } from './lib/util.js';
import { listLocalUsers } from './lib/localusers.js';
import { authEnabled, sessionFrom } from './lib/security.js';
import { setRootEnabled, rootEnabled, rootState, requireRoot, assertRouteAllowed } from './lib/privilege.js';
import { procedureFor, assertProcedurePreconditions } from './lib/procedure/guard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const DATA_DIR = path.resolve(process.env.SS_DATA_DIR || path.join(ROOT, 'var'));
const ETC_DIR = path.resolve(process.env.SS_ETC_DIR || path.join(ROOT, 'etc'));
const AUTH_FILE = process.env.SS_AUTH_FILE || path.join(ETC_DIR, 'auth.env');
const PATHS_FILE = process.env.SS_PATHS_FILE || path.join(ETC_DIR, 'paths.env');
const PORT = Number(process.env.SS_PORT || 8620);
const BIND = process.env.SS_HOST || '127.0.0.1';
const BASE = process.env.SS_BASE || '/app/fnbox';
const SOCKETS = (process.env.SS_SOCKETS || '').split(':').filter(Boolean);

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(ETC_DIR, { recursive: true });

/* 一次性 ai-internal 令牌：每次启动轮换，0600 仅 root/应用用户可读。
 * 该令牌只授予 GET + public/*.read，不能调用写接口。 */
const INTERNAL_TOKEN_FILE = path.join(DATA_DIR, 'ai-internal.token');
const internalToken = crypto.randomBytes(32).toString('hex');
try {
  fs.writeFileSync(INTERNAL_TOKEN_FILE, internalToken + '\n', { mode: 0o600 });
  fs.chmodSync(INTERNAL_TOKEN_FILE, 0o600);
} catch (e) {
  console.warn('[fnbox] ai-internal token write failed:', e.message);
}
function readInternalToken() {
  try { return fs.readFileSync(INTERNAL_TOKEN_FILE, 'utf8').trim(); } catch { return ''; }
}
function tokenMatches(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function internalTokenId(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 16);
}
function isLoopbackPeer(addr) {
  const a = String(addr || '');
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

const store = new Store(DATA_DIR);
const fnos = new FnOSManager(DATA_DIR);

/* Root 权限开关：设置缺失时保持旧版行为；实际系统权限由进程身份决定，开关只做应用层闸门。 */
const initialSecurity = store.get('settings')?.security || {};
setRootEnabled(initialSecurity.rootEnabled !== false);

/* ---------------- 授权目录 ---------------- */
function loadRoots() {
  const fromEnv = process.env.SS_ROOTS ? process.env.SS_ROOTS.split(':') : null;
  let fromFile = null;
  try {
    for (const line of fs.readFileSync(PATHS_FILE, 'utf8').split('\n')) {
      if (/^SS_ROOTS\s*=/.test(line.trim())) fromFile = line.slice(line.indexOf('=') + 1).replace(/^"|"$/g, '');
    }
  } catch {}
  const settings = store.get('settings');
  const raw = fromEnv ?? (fromFile !== null ? fromFile.split(':') : settings.roots || []);
  let roots = normalizeRoots(raw || []);
  if (!roots.length) roots = autoRoots();
  return roots;
}

/* ---------------- 上下文 ---------------- */
/**
 * v1 响应适配：只对 `/api/v1/*` 生效，保留现有 `/api/*` 扁平响应不变。
 * 成功：{ok:true,data:<payload>,code}
 * 失败：{ok:false,data:null,code,error,message}
 */
function sendV1Json(res, body, status) {
  if (!res || !res._fnboxV1) return sendJson(res, body, status);
  if (!body || typeof body !== 'object') return sendJson(res, { ok: true, data: body ?? null, code: null }, status);
  if (body.ok === false) {
    return sendJson(res, { ...body, data: body.data ?? null }, status);
  }
  const { ok: _ok, code, data, ...rest } = body;
  const payload = data !== undefined ? (Object.keys(rest).length ? { ...data, ...rest } : data) : rest;
  return sendJson(res, { ok: true, data: payload ?? null, code: code ?? null }, status);
}

const ctx = {
  version: PKG.version,
  appName: 'fnbox',
  displayName: 'fnbox',
  root: ROOT,
  dataDir: DATA_DIR,
  etcDir: ETC_DIR,
  authFile: AUTH_FILE,
  store,
  fnos,
  roots: loadRoots,
  caps: () => capsLib.probe(),
  proc,
  audit: (action, detail, meta = {}) => audit(store, action, detail, meta),
  auditList: (n) => auditList(store, n),
  ok: (res, data, code) => sendV1Json(res, { ok: true, data, code: code || undefined }),
  fail,
  ApiError,
  events,
  jobs,
  dashboard: (session) => buildDashboard(ctx, session),
  authEnabled: () => authEnabled(AUTH_FILE),
  rootEnabled,
  rootState,
  requireRoot,
  json: sendV1Json,
  error: sendError,
  text: sendText,
  readJson,
  sse: sseStart,
  safeHooks: {},
  catalog: () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog.json'), 'utf8'));
    } catch {
      return [];
    }
  },
  which,
  localAccounts: () => listLocalUsers(ETC_DIR),
  hostname: os.hostname,
};

ctx.aiRead = async (input) => {
  let u;
  try { u = new URL(String(input || ''), 'http://127.0.0.1'); } catch { throw new Error('只读 API 路径无效'); }
  if (u.hostname !== '127.0.0.1' || !u.pathname.startsWith('/api/')) throw new Error('只读 API 仅允许本站 /api/ 路径');
  if (/(stream|download|export|raw|archive|events)/i.test(u.pathname)) throw new Error('该路径不是可读取的 JSON API');
  const perm = permFor('GET', u.pathname);
  if (!(perm === 'public' || String(perm || '').endsWith('.read'))) throw new Error('该 API 不允许 AI 只读访问');
  const current = readInternalToken();
  if (!current) throw new Error('ai-internal 令牌不可用');
  const res = await fetch(`http://127.0.0.1:${PORT}${BASE}${u.pathname}${u.search}`, {
    headers: { 'x-fnbox-internal-token': current, accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const ct = String(res.headers.get('content-type') || '');
  if (!ct.includes('application/json')) throw new Error('该 API 不返回 JSON');
  const len = Number(res.headers.get('content-length') || 0);
  if (len > 1_000_000) throw new Error('该 API 响应超过 1MB，已拒绝');
  const text = await res.text();
  if (text.length > 1_000_000) throw new Error('该 API 响应超过 1MB，已拒绝');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('该 API 响应不是合法 JSON'); }
  const summary = JSON.stringify(data).slice(0, 600);
  ctx.audit('AI 只读 API', `${u.pathname}${u.search}`, {
    who: 'ai-steward', actor: 'ai-steward', target: u.pathname,
    after: {
      path: u.pathname, bytes: text.length, summary,
      peer: '127.0.0.1', channel: 'loopback-token', tokenId: internalTokenId(current),
    },
  });
  return data;
};

events.configure({ dataDir: DATA_DIR });
configureAudit({ dataDir: DATA_DIR });
jobs.configure({
  dataDir: DATA_DIR,
  events,
  onFailure: (job) => {
    const reason = String(job.failureReason || '');
    audit(store, '任务失败', job.title, {
      who: 'system',
      actor: 'system',
      target: job.id,
      jobId: job.id,
      result: 'failed',
      danger: true,
      after: { errCode: job.errCode, reason, diskRef: job.diskRef || '' },
      jobFailed: reason ? { reason, diskRef: job.diskRef || '' } : null,
    });
  },
});

/* ---------------- 路由注册 ---------------- */
import authRoutes from './routes/auth.js';
import systemRoutes from './routes/system.js';
import monitorRoutes from './routes/monitor.js';
import storageRoutes from './routes/storage.js';
import dockerRoutes from './routes/docker.js';
import appsRoutes from './routes/apps.js';
import appsourcesRoutes from './routes/appsources.js';
import filesRoutes from './routes/files.js';
import usersRoutes from './routes/users.js';
import networkRoutes from './routes/network.js';
import mapRoutes from './routes/map.js';
import logsRoutes from './routes/logs.js';
import tasksRoutes from './routes/tasks.js';
import alertsRoutes from './routes/alerts.js';
import backupsRoutes from './routes/backups.js';
import settingsRoutes from './routes/settings.js';
import fnosRoutes from './routes/fnos.js';
import checkupRoutes from './routes/checkup.js';
import mediaRoutes from './routes/media.js';
import pathsRoutes from './routes/paths.js';
import opsRoutes from './routes/ops.js';
import updateRoutes from './routes/update.js';
import streamRoutes from './routes/stream.js';
import guardRoutes from './routes/guard.js';
import jobsRoutes from './routes/jobs.js';
import auditRoutes from './routes/audit.js';
import mediaOpsRoutes from './routes/mediaops.js';
import adminOpsRoutes from './routes/adminops.js';
import orchRoutes from './routes/orch.js';
import metaRoutes from './routes/meta.js';
import mcpRoutes from './routes/mcp.js';
import terminalRoutes from './routes/terminal.js';
import aiRoutes from './routes/ai.js';
import weatherRoutes from './routes/weather.js';
import { permFor, can, tokenPermits } from './core/perms.js';

const table = [];
const modules = [
  authRoutes,
  systemRoutes,
  monitorRoutes,
  storageRoutes,
  dockerRoutes,
  appsRoutes,
  appsourcesRoutes,
  filesRoutes,
  usersRoutes,
  networkRoutes,
  mapRoutes,
  logsRoutes,
  tasksRoutes,
  alertsRoutes,
  backupsRoutes,
  settingsRoutes,
  weatherRoutes,
  fnosRoutes,
  checkupRoutes,
  mediaRoutes,
  pathsRoutes,
  opsRoutes,
  updateRoutes,
  streamRoutes,
  guardRoutes,
  jobsRoutes,
  auditRoutes,
  mediaOpsRoutes,
  adminOpsRoutes,
  orchRoutes,
  metaRoutes,
  mcpRoutes,
  terminalRoutes,
  aiRoutes,
];

for (const mod of modules) {
  for (const r of mod(ctx)) {
    const keys = [];
    const re = new RegExp(
      '^' +
        r.path
          .split('/')
          .map((seg) => {
            if (seg.startsWith(':')) {
              keys.push(seg.slice(1));
              return '([^/]+)';
            }
            return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          })
          .join('/') +
        '$'
    );
    const perm = r.perm || permFor(r.method, r.path);
    if (!perm) throw new Error(`[perms] 路由未声明权限: ${r.method} ${r.path}`);
    table.push({ ...r, re, keys, perm });
  }
}

/* ---------------- 静态资源 ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const PUBLIC = new Set(['/api/session/public', '/api/health', '/api/healthz', '/api/readyz', '/api/login', '/api/login/key', '/api/logout', '/api/auth/accounts/public', '/api/login/nas/start', '/api/login/nas/oauth', '/api/login/nas/token', '/api/media/webhook']);

function serveStatic(req, res, urlPath) {
  let rel = urlPath;
  if (rel === '/' || rel === '') rel = '/index.html';
  if (rel === '/login') rel = '/login.html';
  if (!rel.startsWith('/')) rel = '/' + rel;
  // 防目录穿越
  if (rel.includes('..') || rel.includes('\0')) {
    sendText(res, 'Bad Request', 400);
    return true;
  }
  const file = path.join(ROOT, 'web', rel);
  if (!file.startsWith(path.join(ROOT, 'web'))) {
    sendText(res, 'Forbidden', 403);
    return true;
  }
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return false;
  }
  if (!st.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  if (ext === '.html') {
    // 注入 <base> 与 app-base：桌面网关前缀下前端才能正确解析相对地址
    let html = fs.readFileSync(file, 'utf8');
    // 统一版本戳，避免升级后浏览器命中旧模块缓存
    html = html.replace(/\?v=[^"']*/g, `?v=${PKG.version}`);
    const href = (BASE && BASE !== '/' ? BASE : '') + '/';
    if (!/<base /i.test(html)) {
      html = html.replace(/<head(\s*[^>]*)>/i, (m) => `${m}\n  <base href="${href}">\n  <meta name="app-base" content="${href}">`);
    }
    const body = Buffer.from(html, 'utf8');
    res.writeHead(200, {
      'Content-Type': MIME['.html'],
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
    return true;
  }
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
  return true;
}

/* ---------------- 请求处理 ---------------- */
async function handle(req, res) {
  const started = Date.now();
  let urlPath = (req.url || '/').split('?')[0];
  const qs = new URLSearchParams((req.url || '').split('?')[1] || '');

  // 网关前缀剥离
  if (BASE && BASE !== '/' && urlPath.startsWith(BASE)) urlPath = urlPath.slice(BASE.length) || '/';
  if (urlPath === '/app/fnbox' || urlPath === '/app/fnbox/') urlPath = '/';

  // /api/v1 是稳定别名：内部复用现有 /api 路由，只在响应层包一层 data
  if (urlPath === '/api/v1' || urlPath.startsWith('/api/v1/')) {
    res._fnboxV1 = true;
    urlPath = '/api' + urlPath.slice('/api/v1'.length);
  }

  // 安全头
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  const isApi = urlPath.startsWith('/api/');

  if (isApi) {
    // 访问控制：本机密码或 fnOS 管理员账号任一启用，都要求先登录
    const needAuth = (ctx.authEnabled() || ctx.fnos.status().authAvailable || ctx.localAccounts().length > 0) && !PUBLIC.has(urlPath);
    let session = sessionFrom(req);
    const internalHeader = String(req.headers['x-fnbox-internal-token'] || '');
    if (internalHeader) {
      const perm = permFor(req.method, urlPath);
      const loopback = isLoopbackPeer(req.socket.remoteAddress);
      const valid = loopback && tokenMatches(internalHeader, readInternalToken());
      if (valid && req.method === 'GET' && (perm === 'public' || String(perm || '').endsWith('.read'))) {
        const token = readInternalToken();
        session = {
          sid: 'internal', user: 'ai-steward', role: 'admin', csrf: '', token: true,
          source: 'ai-internal', internal: true, tokenId: internalTokenId(token),
          perms: ['*'],
        };
      } else if (!PUBLIC.has(urlPath)) {
        ctx.audit('AI 内部令牌拒绝', `${req.method} ${urlPath}`, {
          actor: 'ai-steward', target: urlPath,
          after: {
            reason: !loopback ? 'peer-not-loopback' : !valid ? 'token-mismatch' : 'method-or-perm',
            peer: String(req.socket.remoteAddress || ''), channel: 'loopback-token',
            tokenId: internalTokenId(internalHeader), perm: String(perm || ''),
          },
        });
        ctx.json(res, { ok: false, error: '内部通道校验失败', code: 'EINTERNAL', message: '内部通道校验失败' }, 403);
        return;
      }
    }
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!session && bearer) {
      try {
        const crypto = await import('node:crypto');
        const settings = store.get('settings') || {};
        const hash = crypto.createHash('sha256').update(bearer).digest('hex');
        const hit = (settings.access?.tokens || []).find((t) => t.hash === hash);
        if (hit) {
          if (!Number(hit.expiresAt)) {
            ctx.json(res, { ok: false, error: 'Token 缺少有效期，已拒绝', code: 'ETOKENEXPIRED', message: 'Token 缺少有效期，已拒绝' }, 401);
            return;
          }
          if (Date.now() >= Number(hit.expiresAt)) {
            ctx.json(res, { ok: false, error: 'Token 已过期', code: 'ETOKENEXPIRED', message: 'Token 已过期' }, 401);
            return;
          }
          if (!Array.isArray(hit.perms) || !hit.perms.length) {
            ctx.json(res, { ok: false, error: 'Token 缺少权限快照，请重新创建', code: 'EPERM', message: 'Token 缺少权限快照，请重新创建' }, 403);
            return;
          }
          hit.lastAt = Date.now();
          store.set('settings', settings);
          session = {
            sid: 'token:' + hit.id,
            user: hit.name,
            role: hit.role,
            csrf: '',
            token: true,
            tokenId: hit.id,
            tokenName: hit.name,
            perms: hit.perms,
          };
        }
      } catch {}
    }
    if (needAuth && !session) {
      ctx.json(res, { ok: false, error: '未登录', code: 'UNAUTHORIZED', message: '未登录' }, 401);
      return;
    }
    const route = table.find((r) => r.method === req.method && r.re.exec(urlPath));
    if (!route) {
      ctx.json(res, { ok: false, error: '接口不存在', code: 'NOT_FOUND', message: '接口不存在' }, 404);
      return;
    }
    // CSRF + 角色：写操作需携带会话 token；读/写都由路由权限声明决定
    if (session) {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        const token = req.headers['x-csrf-token'];
        if (!session.token && !PUBLIC.has(urlPath) && token !== session.csrf) {
          ctx.json(res, { ok: false, error: 'CSRF 校验失败，请刷新页面', code: 'CSRF', message: 'CSRF 校验失败，请刷新页面' }, 403);
          return;
        }
      }
      const tokenDenied = !!(session.token && !tokenPermits(session, route.perm));
      const permOk = can(session.role, route.perm, req.method, urlPath) && !tokenDenied;
      const previewOk = !!route.previewRead && req.method === 'POST'
        && !tokenDenied && can(session.role, route.perm, 'GET', urlPath);
      if (!permOk && !previewOk) {
        const readonly = session.role === 'viewer' || tokenDenied;
        ctx.json(res, { ok: false, error: '当前角色无权执行该操作', code: readonly ? 'READONLY' : 'EPERM', message: '当前角色无权执行该操作' }, 403);
        return;
      }
    }

    const m = route.re.exec(urlPath);
    const params = {};
    route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));

    try {
      assertRouteAllowed(req.method, urlPath, route.perm, route.previewRead);
      const procedure = procedureFor(req.method, urlPath);
      if (procedure) {
        try {
          await assertProcedurePreconditions(ctx, procedure);
        } catch (e) {
          ctx.audit('Procedure 前置校验拒绝', `${procedure.kind} · ${e.code || 'EPRECONDITION'}`, {
            target: urlPath, result: 'failed', danger: true,
            after: { kind: procedure.kind, code: e.code || 'EPRECONDITION', missing: e.missing || [] },
          });
          throw e;
        }
      }
      await route.handler(req, res, params, { qs, session, ctx });
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        ctx.events.publish('change', { method: req.method, path: urlPath, scope: urlPath.split('/')[2] || '', at: Date.now() });
        // G8：所有写请求自动落一条审计；业务路由可再写带 before/after 的明细。
        try {
          const danger = !['POST', 'PUT', 'PATCH'].includes(req.method) || /delete|prune|uninstall|stop|remove|clear/i.test(urlPath);
          audit(store, `${req.method} ${urlPath}`, '', {
            who: session?.token ? `token:${session.tokenName || session.user}` : (session?.user || 'unknown'),
            actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'unknown'),
            ip: req.socket?.remoteAddress || '',
            ua: String(req.headers['user-agent'] || '').slice(0, 300),
            target: urlPath,
            result: res.statusCode < 400 ? 'ok' : 'fail',
            danger,
            after: { status: res.statusCode },
          });
        } catch {}
      }
    } catch (e) {
      const normalized = normalizeDiskError(e);
      if (!res.headersSent) sendError(res, normalized);
      else res.end();
      if (process.env.SS_DEBUG) console.error('[route]', route.path, normalized, e);
    }
    if (process.env.SS_DEBUG) {
      console.log(`${req.method} ${urlPath} ${res.statusCode} ${Date.now() - started}ms`);
    }
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    if (serveStatic(req, res, urlPath)) return;
    if (urlPath !== '/' && !urlPath.startsWith('/api')) {
      // SPA 兜底
      if (serveStatic(req, res, '/index.html')) return;
    }
  }
  sendText(res, 'Not Found', 404);
}

/* ---------------- 启动 ---------------- */
const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error('[server]', e);
    try {
      sendError(res, e);
    } catch {}
  });
});

server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

let bound = 0;
for (const sock of SOCKETS) {
  try {
    fs.mkdirSync(path.dirname(sock), { recursive: true });
    try {
      fs.unlinkSync(sock);
    } catch {}
    const s = http.createServer(server.listeners('request')[0]);
    s.listen(sock, () => {
      try {
        fs.chmodSync(sock, 0o666);
      } catch {}
      console.log(`[fnbox] listening on unix socket ${sock}`);
    });
    s.on('error', (e) => console.error('[fnbox] socket error', sock, e.message));
    bound++;
  } catch (e) {
    console.error('[fnbox] socket bind failed', sock, e.message);
  }
}

try {
  const { ensureSchema } = await import('./lib/migrate.js');
  ensureSchema(ctx);
} catch (e) {
  console.error('[fnbox] config schema migrate failed', e.message);
}

/* 1.20：一次性清理永久/验收 Token，并给旧 Token 固化角色权限快照。 */
try {
  const { migrateAccess } = await import('./lib/access-policy.js');
  const settings = store.get('settings') || {};
  const migrated = migrateAccess(settings.access || { roles: {}, tokens: [] });
  if (migrated.changed) {
    settings.access = migrated.access;
    store.set('settings', settings);
    if (migrated.revoked.length) {
      audit(store, 'token.migrate 清理旧 Token', `${migrated.revoked.length} 个`, {
        who: 'system', actor: 'system', result: 'ok', root: true,
        after: { revoked: migrated.revoked },
      });
      console.warn(`[fnbox] token migration revoked ${migrated.revoked.length} legacy token(s)`);
    }
  }
} catch (e) {
  console.error('[fnbox] token migration failed', e.message);
}

server.listen(PORT, BIND, () => {
  console.log(`[fnbox] v${PKG.version} listening on http://${BIND}:${PORT} (base ${BASE})`);
  console.log(`[fnbox] data=${DATA_DIR} roots=${ctx.roots().join(':') || '(none)'}`);
  proc.resetPrev();
  startTelemetry(ctx);
  startAutoImprove(ctx);
  // 启动自检：不阻塞端口，不改变 fnOS 配置；结果落 compat.last 供设置页展示
  import('./lib/compat.js').then(({ probe, startMonitor }) => probe(ctx, { force: true }).then((r) => {
    const snap = { at: r.at, healthy: r.healthy, checks: r.checks, host: r.host, port: r.port, node: r.node, fnosVersion: r.fnosVersion };
    store.set('compat.last', snap);
    store.set('compat.live', snap);
    startMonitor(ctx, 60000);
    if (!r.healthy) {
      const bad = r.checks.filter((c) => c.ok === false).map((c) => `${c.id}:${c.message}`).join('; ');
      console.warn(`[fnbox] compat degraded: ${bad || 'unknown'}`);
    }
    return r;
  }).catch((e) => console.warn('[fnbox] compat probe skipped:', e.message)));
});

/* 指标采样：每 2 秒，供历史曲线 */
setInterval(() => {
  try {
    proc.sample();
  } catch {}
}, 2000).unref();

/* 告警巡检：每 30 秒 */
import('./lib/alerts.js').then(({ evaluate }) => {
  setInterval(() => {
    evaluate(ctx).catch(() => {});
  }, 30000).unref?.();
});

/* 计划任务调度：每 30 秒 */
import('./lib/scheduler.js').then(({ tick }) => {
  setInterval(() => {
    try {
      tick(ctx);
    } catch {}
    }, 30000).unref?.();
});

function shutdown(sig) {
  console.log(`[fnbox] ${sig} received, shutting down`);
  try {
    store.flushAll();
  } catch {}
  for (const sock of SOCKETS) {
    try {
      fs.unlinkSync(sock);
    } catch {}
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (e) => console.error('[fnbox] uncaught', e));
process.on('unhandledRejection', (e) => console.error('[fnbox] unhandled', e));
