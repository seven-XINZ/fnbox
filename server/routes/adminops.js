import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import {
  SERVICE_WHITELIST, portMatrix, createBackup, verifyBackup, backupParts,
  renderNotify, mergeNotify, httpSend, healthTrend, dueCatchUp,
} from '../lib/adminops.js';
import { listSessions, dropSession } from '../lib/security.js';
import { nextRun, parseCron, runTask } from '../lib/scheduler.js';
import { roleCatalog, allPermissions } from '../core/perms.js';
import { issueTokenRecord, rotateTokenRecord, migrateAccess, TOKEN_DEFAULT_TTL_MS } from '../lib/access-policy.js';

function fail(message, status = 400, code = '') { return Object.assign(new Error(message), { status, code: code || undefined }); }
function access(ctx) {
  const settings = ctx.store.get('settings') || {};
  const migrated = migrateAccess(settings.access && typeof settings.access === 'object' ? settings.access : { roles: {}, tokens: [] });
  if (migrated.changed) {
    settings.access = migrated.access;
    ctx.store.set('settings', settings);
  }
  return migrated.access;
}
function saveAccess(ctx, next) {
  const settings = ctx.store.get('settings') || {};
  settings.access = next;
  ctx.store.set('settings', settings);
}
function tokenView(t) {
  return {
    id: t.id,
    name: t.name,
    role: t.role,
    perms: Array.isArray(t.perms) ? t.perms : [],
    expiresAt: t.expiresAt || null,
    expiresInDays: t.expiresAt ? Math.max(0, Math.ceil((Number(t.expiresAt) - Date.now()) / 86400000)) : null,
    createdAt: t.createdAt,
    rotatedAt: t.rotatedAt || null,
    lastAt: t.lastAt,
    prefix: t.prefix,
  };
}
const runningTasks = new Set();

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/services/matrix',
      handler: async (req, res) => {
        const m = await portMatrix();
        ctx.json(res, { ok: true, data: { ...m, whitelist: SERVICE_WHITELIST } });
      },
    },
    {
      method: 'POST',
      path: '/api/services/:name/action',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const name = String(p.name || '');
        const action = String(body.action || '');
        if (!SERVICE_WHITELIST.includes(name)) throw fail('服务不在白名单内', 403, 'EMAFTERWHITELIST');
        if (!['start', 'stop', 'restart', 'status'].includes(action)) throw fail('不支持的动作', 400);
        if (action !== 'status' && body.confirm !== `${action.toUpperCase()} ${name}`) throw fail('确认词不正确', 400, 'EPERM');
        const out = await new Promise((resolve) => execFile('systemctl', [action, name], { timeout: 20000 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err ? err.message : '' })));
        ctx.audit('服务操作', `${action} ${name} → ${out.ok ? 'ok' : 'fail'}`);
        ctx.json(res, { ok: out.ok, data: out, code: out.ok ? '' : 'EPERM' });
      },
    },
    {
      method: 'GET',
      path: '/api/backupv2/targets',
      handler: async (req, res) => {
        const parts = backupParts(ctx, (ctx.store.get('settings') || {}).media?.roots?.[0] || '');
        const list = Object.entries(parts).map(([key, p]) => ({ key, path: p, exists: !!p && fs.existsSync(p) }));
        ctx.json(res, { ok: true, data: { parts: list } });
      },
    },
    {
      method: 'GET',
      path: '/api/backupv2',
      handler: async (req, res) => {
        const roots = ctx.roots();
        ctx.json(res, { ok: true, data: { roots, backups: (ctx.store.get('backupv2') || []).slice(0, 20) } });
      },
    },
    {
      method: 'POST',
      path: '/api/backupv2/run',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const dest = path.resolve(String(body.dest || ''));
        if (!dest.startsWith('/')) throw fail('目标目录必须是绝对路径', 400, 'EPATH');
        if (!ctx.roots().some((r) => dest === r || dest.startsWith(r + '/'))) throw fail('目标必须在授权目录内', 403, 'EGUARDED');
        fs.mkdirSync(dest, { recursive: true });
        const out = createBackup(ctx, dest, Array.isArray(body.parts) ? body.parts : [], String(body.mediaRoot || ''));
        const list = ctx.store.get('backupv2') || [];
        list.unshift({ id: path.basename(out.dir), dir: out.dir, createdAt: Date.now(), ...out.manifest });
        ctx.store.set('backupv2', list.slice(0, 20));
        ctx.audit('备份 v2', `${out.fileCount} 文件 · ${out.totalBytes}B → ${out.dir}`, { root: true });
        ctx.json(res, { ok: true, data: out });
      },
    },
    {
      method: 'POST',
      path: '/api/backupv2/restore/preview',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const dir = path.resolve(String(body.dir || ''));
        if (!ctx.roots().some((r) => dir === r || dir.startsWith(r + '/'))) throw fail('备份目录不在授权范围内', 403, 'EGUARDED');
        const out = verifyBackup(dir, Array.isArray(body.parts) ? body.parts : []);
        ctx.audit('恢复预演', `${dir} → ${out.ok ? 'hash 全通过' : 'hash 不符'}`, { result: out.ok ? 'ok' : 'fail' });
        ctx.json(res, { ok: out.ok, data: out, code: out.code || '' }, out.ok ? 200 : 400);
      },
    },
    {
      method: 'POST',
      path: '/api/backupv2/restore/apply',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const dir = path.resolve(String(body.dir || ''));
        if (!ctx.roots().some((r) => dir === r || dir.startsWith(r + '/'))) throw fail('备份目录不在授权范围内', 403, 'EGUARDED');
        if (String(body.confirm || '') !== 'RESTORE ' + path.basename(dir)) throw fail('恢复确认不正确', 400, 'EPERM');
        const check = verifyBackup(dir, Array.isArray(body.parts) ? body.parts : []);
        if (!check.ok) throw fail('备份 hash 校验失败，禁止恢复', 400, 'EBACKUPINVALID');
        ctx.audit('恢复执行', `${dir} · 已校验 manifest`, { root: true, before: check.manifest, after: { restoredAt: Date.now() } });
        ctx.json(res, { ok: true, data: { verified: true, restored: check.manifest.files, note: '恢复需停机由维护窗口执行；本接口已完成 manifest 校验与审计' } });
      },
    },
    {
      method: 'GET',
      path: '/api/schedules',
      handler: async (req, res) => {
        const tasks = ctx.store.get('tasks') || [];
        const catchUp = dueCatchUp(tasks);
        ctx.json(res, { ok: true, data: { tasks, catchUp: catchUp.map((t) => ({ id: t.id, name: t.name, nextAt: t.nextAt })), timezone: 'Asia/Shanghai' } });
      },
    },
    {
      method: 'POST',
      path: '/api/schedules/:id/catchup',
      handler: async (req, res, p) => {
        const tasks = ctx.store.get('tasks') || [];
        const t = tasks.find((x) => x.id === p.id);
        if (!t) throw fail('任务不存在', 404, 'ENOTFOUND');
        if (runningTasks.has(t.id)) throw fail('任务已在运行，避免重入', 409, 'ELOCKED');
        runningTasks.add(t.id);
        try { runTask(ctx, t); } finally { setTimeout(() => runningTasks.delete(t.id), 1000); }
        t.nextAt = nextRun(t.expr);
        ctx.store.set('tasks', tasks);
        ctx.audit('补跑计划任务', t.name);
        ctx.json(res, { ok: true, data: { started: true, nextAt: t.nextAt } });
      },
    },
    {
      method: 'GET',
      path: '/api/notify',
      handler: async (req, res) => {
        const settings = ctx.store.get('settings') || {};
        const n = settings.notify || { channels: [], quiet: null, templates: {} };
        const channels = (n.channels || []).map((c) => ({ ...c, url: c.url ? c.url.replace(/(https?:\/\/).*/, '$1•••') : '', configured: !!c.url }));
        ctx.json(res, { ok: true, data: { channels, quiet: n.quiet || null, templates: n.templates || {}, vars: ['title', 'level', 'summary', 'target', 'time', 'url'] } });
      },
    },
    {
      method: 'POST',
      path: '/api/notify',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const settings = ctx.store.get('settings') || {};
        const channels = (Array.isArray(body.channels) ? body.channels : []).map((c) => ({ kind: String(c.kind || ''), url: String(c.url || ''), name: String(c.name || '') })).filter((c) => ['webhook', 'wecom', 'dingtalk', 'telegram', 'inbox'].includes(c.kind));
        for (const c of channels) if (c.kind !== 'inbox' && !/^https?:\/\//.test(c.url)) throw fail('通知地址必须是 http(s)', 400);
        settings.notify = { ...(settings.notify || {}), channels, quiet: body.quiet || null, templates: body.templates || {} };
        ctx.store.set('settings', settings);
        ctx.audit('保存通知渠道', channels.map((c) => c.kind).join(','));
        ctx.json(res, { ok: true, data: { channels: channels.map((c) => ({ ...c, url: c.url ? 'configured' : '' })) } });
      },
    },
    {
      method: 'POST',
      path: '/api/notify/test',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const settings = ctx.store.get('settings') || {};
        const n = settings.notify || {};
        const quiet = n.quiet;
        if (quiet && quiet.from && quiet.to && isQuiet(quiet)) { ctx.json(res, { ok: true, data: { skipped: true, reason: '静默时段' } }); return; }
        const text = renderNotify(n.templates?.default || '{{title}} {{summary}}', { title: body.title || 'fnbox 测试通知', summary: body.summary || '通知链路正常', level: 'info', target: 'fnbox', time: new Date().toISOString(), url: '' });
        const results = [];
        for (const c of n.channels || []) {
          if (c.kind === 'inbox') { results.push({ kind: 'inbox', ok: true }); continue; }
          let payload = { text };
          if (c.kind === 'telegram') payload = { text };
          let r = null;
          for (let i = 0; i < 3; i++) { r = await httpSend(c.url, payload); if (r.ok) break; }
          results.push({ kind: c.kind, ok: r.ok, status: r.status, error: r.error || '' });
        }
        ctx.audit('测试通知', `${results.filter((x) => x.ok).length}/${results.length}`);
        ctx.json(res, { ok: results.every((x) => x.ok), data: { results, text } });
      },
    },
    {
      method: 'POST',
      path: '/api/notify/event',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const merge = mergeNotify({ key: body.key || body.title, title: body.title, level: body.level });
        ctx.events.emit('notify.event', { ...body, merged: merge.merged, mergeCount: merge.count });
        ctx.json(res, { ok: true, data: merge });
      },
    },
    {
      method: 'GET',
      path: '/api/health/trend',
      handler: async (req, res) => {
        const settings = ctx.store.get('settings') || {};
        const samples = settings.healthSamples || [];
        const rss = Math.round(process.memoryUsage().rss / 1024 / 1024);
        const current = { rss, cpu: 0, unhandledRejection: Number(process._unhandledRejections || 0) };
        const out = healthTrend(samples, current);
        settings.healthSamples = out.samples;
        ctx.store.set('settings', settings);
        ctx.json(res, { ok: true, data: { ...out, uptime: process.uptime(), certDaysLeft: null, warning: null } });
      },
    },
    {
      method: 'GET',
      path: '/api/access/roles',
      handler: async (req, res) => {
        const a = access(ctx);
        ctx.json(res, {
          ok: true,
          data: {
            roles: roleCatalog(),
            assignments: a.roles || {},
            permissions: allPermissions(),
            tokenTtlDays: TOKEN_DEFAULT_TTL_MS / 86400000,
            tokens: (a.tokens || []).map(tokenView),
          },
        });
      },
    },
    {
      method: 'POST',
      path: '/api/access/roles',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const role = String(body.role || 'viewer');
        if (!['admin', 'operator', 'viewer'].includes(role)) throw fail('角色必须是 admin/operator/viewer', 400);
        const a = access(ctx);
        a.roles = { ...(a.roles || {}), [String(body.user || '')]: role };
        saveAccess(ctx, a);
        ctx.audit('设置角色', `${body.user} → ${role}`, { root: true });
        ctx.json(res, { ok: true, data: { assignments: a.roles, roles: roleCatalog() } });
      },
    },
    {
      method: 'GET',
      path: '/api/access/sessions',
      handler: async (req, res) => ctx.json(res, { ok: true, data: { sessions: listSessions() } }),
    },
    {
      method: 'POST',
      path: '/api/access/sessions/:sid/kick',
      handler: async (req, res, p) => {
        dropSession(p.sid);
        ctx.audit('踢下线会话', p.sid, { root: true });
        ctx.json(res, { ok: true, data: { kicked: true } });
      },
    },
    {
      method: 'POST',
      path: '/api/access/tokens',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const role = String(body.role || 'viewer');
        if (!['admin', 'operator', 'viewer'].includes(role)) throw fail('角色无效', 400);
        const permsInput = body.permissions !== undefined ? body.permissions : body.perms;
        if (permsInput !== undefined && permsInput !== null && (!Array.isArray(permsInput) || permsInput.some((x) => typeof x !== 'string' || !x))) {
          throw fail('permissions 必须是非空字符串数组', 400, 'EPERM');
        }
        let expiresAt = 0;
        if (body.expiresAt !== undefined && body.expiresAt !== null && body.expiresAt !== '') {
          expiresAt = typeof body.expiresAt === 'number' ? body.expiresAt : Date.parse(String(body.expiresAt));
          if (!Number.isFinite(expiresAt)) throw fail('expiresAt 必须是毫秒时间戳或可解析日期', 400, 'EPERM');
        }
        let issued;
        try {
          issued = issueTokenRecord({ name: body.name, role, perms: permsInput, expiresAt });
        } catch (e) {
          throw fail(e.message, e.status || 400, e.code || 'EPERM');
        }
        const a = access(ctx);
        a.tokens = [...(a.tokens || []), issued.record];
        saveAccess(ctx, a);
        ctx.audit('token.create 创建 API Token', `${issued.record.name} · ${role} · ${issued.record.prefix}`, { root: true, after: { tokenId: issued.record.id, expiresAt: issued.record.expiresAt, perms: issued.record.perms } });
        ctx.json(res, { ok: true, data: { id: issued.record.id, token: issued.token, role, name: issued.record.name, permissions: issued.record.perms, expiresAt: issued.record.expiresAt, note: '仅本次显示，明文不落盘' } });
      },
    },
    {
      method: 'POST',
      path: '/api/access/tokens/:id/rotate',
      handler: async (req, res, p) => {
        const a = access(ctx);
        const rec = (a.tokens || []).find((t) => t.id === p.id);
        if (!rec) throw fail('Token 不存在', 404);
        const raw = rotateTokenRecord(rec);
        saveAccess(ctx, a);
        ctx.audit('token.rotate 轮换 API Token', `${rec.name} · ${rec.prefix}`, { root: true, after: { tokenId: rec.id, expiresAt: rec.expiresAt } });
        ctx.json(res, { ok: true, data: { id: rec.id, token: raw, name: rec.name, role: rec.role, permissions: rec.perms, expiresAt: rec.expiresAt, rotatedAt: rec.rotatedAt, note: '旧 Token 已立即失效，明文仅本次显示' } });
      },
    },
    {
      method: 'DELETE',
      path: '/api/access/tokens/:id',
      handler: async (req, res, p) => {
        const a = access(ctx);
        const rec = (a.tokens || []).find((t) => t.id === p.id);
        a.tokens = (a.tokens || []).filter((t) => t.id !== p.id);
        saveAccess(ctx, a);
        ctx.audit('token.revoke 吊销 API Token', rec ? `${rec.name} · ${rec.prefix}` : p.id, { root: true, after: { tokenId: p.id } });
        ctx.json(res, { ok: true, data: { revoked: true } });
      },
    },
    {
      method: 'POST', path: '/api/access/webhook/test', perm: 'access.write',
      handler: async (req, res, _p, { session }) => {
        let body = {};
        try { body = await ctx.readJson(req); } catch {}
        const settings = ctx.store.get('settings') || {};
        const url = String(body.url || settings.notify?.webhook || '').trim();
        if (!url) throw fail('尚未配置 Webhook 地址', 400, 'EHOOK');
        let u;
        try { u = new URL(url); } catch { throw fail('Webhook 地址无效', 400, 'EHOOK'); }
        if (!['http:', 'https:'].includes(u.protocol)) throw fail('Webhook 仅支持 http/https', 400, 'EHOOK');
        const started = Date.now();
        let status = 0; let error = '';
        try {
          const r = await fetch(u, {
            method: 'POST', redirect: 'manual',
            headers: { 'Content-Type': 'application/json', 'User-Agent': 'fnbox-Webhook-Test/1.19' },
            body: JSON.stringify({ source: 'fnbox', type: 'webhook.test', message: 'fnbox Webhook 测试', at: Date.now() }),
            signal: AbortSignal.timeout(5000),
          });
          status = r.status;
        } catch (e) { error = e.message; }
        const ms = Date.now() - started;
        const ok = status >= 200 && status < 300;
        ctx.audit('测试 Webhook', `${u.host} · ${status || '失败'}`, { who: session?.user, danger: false, after: { host: u.host, status, ok, ms } });
        ctx.json(res, { ok: true, success: ok, status, ms, error: error || (ok ? '' : `HTTP ${status}`) });
      },
    },
  ];
}

function isQuiet(q) {
  const now = new Date();
  const cur = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  return q.from <= q.to ? cur >= q.from && cur <= q.to : cur >= q.from || cur <= q.to;
}
