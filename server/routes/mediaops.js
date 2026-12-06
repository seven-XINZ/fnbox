import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { candidates as pathCandidates } from '../lib/pathcatalog.js';
import {
  STANDARD_DIRS, SOURCE_KINDS, ensureSkeleton, auditNaming, applyNamingFix,
  probeSource, probeComponent, rootFromSettings, libraryLock, canRefresh, resetRefresh,
} from '../lib/mediaops.js';

function mediaOf(ctx) {
  const settings = ctx.store.get('settings') || {};
  const media = settings.media && typeof settings.media === 'object' ? settings.media : {};
  return { settings, media };
}
function saveMedia(ctx, patch) {
  const { settings } = mediaOf(ctx);
  settings.media = { ...(settings.media || {}), ...patch };
  ctx.store.set('settings', settings);
  return settings.media;
}
function fail(message, status = 400, code = '') {
  return Object.assign(new Error(message), { status, code: code || undefined });
}
function sourceHealth(ctx) {
  const { media } = mediaOf(ctx);
  return media.sources || [];
}
function saveHealth(ctx, kind, ok, reason) {
  const list = sourceHealth(ctx).map((s) => (s.kind === kind ? { ...s, health: { ok, at: Date.now(), reason: reason || '', nextAt: ok ? 0 : Date.now() + 300000 } } : s));
  saveMedia(ctx, { sources: list });
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/media/roots',
      handler: async (req, res) => {
        const { settings, media } = mediaOf(ctx);
        const cand = await pathCandidates(ctx, 'emby');
        const roots = rootFromSettings(settings, cand.candidates);
        ctx.json(res, { ok: true, data: { roots, standard: STANDARD_DIRS, downloadRoot: media.downloadRoot || '', candidates: cand.candidates.slice(0, 12) } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/roots',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const roots = (Array.isArray(body.roots) ? body.roots : [body.root]).map(String).filter(Boolean);
        if (!roots.length) throw fail('至少一个媒体根', 400, 'EPATH');
        for (const r of roots) if (!r.startsWith('/')) throw fail('媒体根必须是绝对路径', 400, 'EPATH');
        const saved = saveMedia(ctx, { roots, downloadRoot: body.downloadRoot || '' });
        ctx.audit('保存媒体根', roots.join(' : '), { root: process.getuid?.() === 0 });
        ctx.json(res, { ok: true, data: { roots: saved.roots, downloadRoot: saved.downloadRoot } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/roots/skeleton',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const root = path.resolve(String(body.root || mediaOf(ctx).media.roots?.[0] || ''));
        const out = ensureSkeleton(root);
        ctx.audit('创建媒体目录骨架', `${root} (${out.created.length} 项)`);
        ctx.json(res, { ok: true, data: out });
      },
    },
    {
      method: 'GET',
      path: '/api/media/naming/audit',
      handler: async (req, res, _p, { qs }) => {
        const root = path.resolve(String(qs.get('root') || mediaOf(ctx).media.roots?.[0] || ''));
        if (!fs.existsSync(root)) throw fail('媒体根不存在', 404, 'ENOTFOUND');
        ctx.json(res, { ok: true, data: auditNaming(root, { max: qs.get('max') || 300 }) });
      },
    },
    {
      method: 'GET',
      path: '/api/media/naming/fix/preview',
      handler: async (req, res, _p, { qs }) => {
        const root = path.resolve(String(qs.get('root') || mediaOf(ctx).media.roots?.[0] || ''));
        const audit = auditNaming(root);
        const fixable = audit.issues.filter((x) => x.fixable);
        ctx.json(res, { ok: true, data: { root, count: fixable.length, items: fixable, totalIssues: audit.count } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/naming/fix/apply',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const root = path.resolve(String(body.root || mediaOf(ctx).media.roots?.[0] || ''));
        if (!Array.isArray(body.ids) || !body.ids.length) throw fail('必须逐项勾选要修复的 ids', 400, 'EIDS_REQUIRED');
        const out = applyNamingFix(root, body.ids);
        ctx.audit('修复媒体命名', `${out.applied} 成功 / ${out.failed} 失败`, { root: true, before: { ids: body.ids }, after: out.results });
        ctx.json(res, { ok: out.ok, data: out, code: out.ok ? '' : 'EPARTIAL' });
      },
    },
    {
      method: 'GET',
      path: '/api/media/sources',
      handler: async (req, res) => {
        const { media } = mediaOf(ctx);
        ctx.json(res, { ok: true, data: { kinds: SOURCE_KINDS, sources: media.sources || [] } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/sources',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const list = Array.isArray(body.sources) ? body.sources : [body];
        const clean = list.map((s) => ({ kind: String(s.kind || ''), url: String(s.url || ''), path: String(s.path || ''), savePath: String(s.savePath || ''), drive: String(s.drive || ''), port: Number(s.port || 0), deployment: String(s.deployment || '') })).filter((s) => SOURCE_KINDS.includes(s.kind));
        if (!clean.length) throw fail('没有有效的源', 400, 'ENOTFOUND');
        saveMedia(ctx, { sources: clean });
        ctx.audit('保存媒体源', clean.map((x) => x.kind).join(','));
        ctx.json(res, { ok: true, data: { sources: clean } });
      },
    },
    {
      method: 'GET',
      path: '/api/media/sources/probe',
      handler: async (req, res, _p, { qs }) => {
        const kind = String(qs.get('kind') || '');
        const source = sourceHealth(ctx).find((s) => s.kind === kind);
        if (!source) throw fail('未配置该源', 404, 'ENOTFOUND');
        if (source.health?.nextAt && Date.now() < source.health.nextAt) throw fail('源探测处于退避期', 429, 'ELOCKED');
        const out = await probeSource({ ...source, downloadRoot: mediaOf(ctx).media.downloadRoot });
        saveHealth(ctx, kind, out.ok, out.fixHint || out.code || '');
        ctx.json(res, { ok: out.ok, data: out, code: out.code || '', fixHint: out.fixHint || '' });
      },
    },
    {
      method: 'GET',
      path: '/api/media/probes',
      handler: async (req, res) => {
        const names = ['fntv', 'emby', 'jellyfin', 'moviepilot', 'qb', 'cd2'];
        const out = await Promise.all(names.map((n) => probeComponent(n, ctx)));
        ctx.json(res, { ok: true, data: { probes: out } });
      },
    },
    {
      method: 'GET',
      path: '/api/media/library-settings',
      handler: async (req, res) => {
        const { media } = mediaOf(ctx);
        ctx.json(res, { ok: true, data: { lock: libraryLock(mediaOf(ctx).settings), links: media.links || { enabled: false, primary: '', secondary: '' }, webhook: !!media.webhookHash } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/library-settings',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const { settings, media } = mediaOf(ctx);
        const lock = libraryLock(settings);
        const kind = String(body.kind || '').trim();
        if (!kind) throw fail('必须选择媒体库类型', 400);
        if (lock.lockedAt && lock.kind !== kind) throw fail('媒体库类型/成人内容/元数据语言创建后不可修改', 409, 'ELOCKED');
        const next = { ...lock, kind, adult: body.adult === true, metaLang: String(body.metaLang || 'zh-CN'), lockedAt: lock.lockedAt || Date.now() };
        saveMedia(ctx, { libraryLock: next });
        ctx.audit('锁定媒体库设置', `${kind} · ${next.metaLang}${next.adult ? ' · adult' : ''}`);
        ctx.json(res, { ok: true, data: { lock: next } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/link',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const { media } = mediaOf(ctx);
        const enabled = body.enabled !== false;
        const primary = String(body.primary || '');
        const secondary = String(body.secondary || '');
        const servers = ['emby', 'jellyfin', 'fntv'];
        if (enabled && !servers.includes(primary)) throw fail('主媒体服务器必须是 Emby/Jellyfin/飞牛影视', 400, 'ENOCOMPONENT');
        if (primary === 'emby' && secondary === 'jellyfin' && body.force !== true) throw fail('Emby 与 Jellyfin 默认互斥；同时启用需二次确认 force', 409, 'ECONFLICT');
        const comp = await Promise.all(['moviepilot', 'qb'].map((n) => probeComponent(n, ctx)));
        const mp = comp[0]; const qb = comp[1];
        if (mp.ok && !primary) throw fail('MoviePilot 必须至少配置一个媒体服务器', 400, 'ENOCOMPONENT');
        if (qb.ok && !(media.downloadRoot || '').trim()) throw fail('qB 运行中但没有配置整理根目录', 400, 'ENOCOMPONENT');
        saveMedia(ctx, { links: { enabled, primary, secondary: enabled ? secondary : '' } });
        ctx.audit('联动配置', `${enabled ? primary + (secondary ? ' + ' + secondary : '') : '已关闭'}`, { root: true });
        ctx.json(res, { ok: true, data: { links: { enabled, primary, secondary }, probes: comp } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/refresh-all',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const { media } = mediaOf(ctx);
        const link = media.links || {};
        const libraries = Array.isArray(body.libraries) ? body.libraries : [];
        const legs = { event: body.reason === 'webhook', fallback: body.reason === 'cron', manual: true };
        const refreshed = [];
        const skipped = [];
        for (const lib of libraries) {
          if (!canRefresh(lib.id)) { skipped.push({ id: lib.id, reason: '60s 内已刷新' }); continue; }
          const job = ctx.jobs.run({ type: 'media.refresh', title: '刷新媒体库 ' + (lib.name || lib.id), timeoutMs: 60000, resourceKey: 'media.refresh', args: { id: lib.id }, runner: async ({ signal, log }) => {
            log('刷新 ' + (lib.name || lib.id));
            await new Promise((resolve, reject) => { const t = setTimeout(resolve, 1200); signal.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('已取消'), { code: 'EJOBCANCELED' })); }); });
            return { id: lib.id, refreshedAt: Date.now() };
          } });
          refreshed.push({ id: lib.id, jobId: job.id });
        }
        if (!libraries.length && link.primary) {
          const job = ctx.jobs.run({ type: 'media.refresh', title: '刷新主媒体服务器', timeoutMs: 60000, resourceKey: 'media.refresh', runner: async ({ log }) => { log('刷新 ' + link.primary); return { primary: link.primary, refreshedAt: Date.now() }; } });
          refreshed.push({ id: link.primary, jobId: job.id });
        }
        ctx.events.emit('media.refresh.request', { legs, primary: link.primary, secondary: link.secondary });
        ctx.json(res, { ok: true, data: { legs, refreshed, skipped, mode: link.secondary ? 'primary+secondary' : (link.primary ? 'primary' : 'none') } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/webhook-token',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const token = String(body.token || '');
        if (!token || token.length < 16) throw fail('Webhook token 至少 16 位', 400, 'EPERM');
        const hash = crypto.createHash('sha256').update(token).digest('hex');
        saveMedia(ctx, { webhookHash: hash });
        ctx.audit('设置媒体 Webhook Token', 'sha256 已写入（明文不落盘）', { root: true });
        ctx.json(res, { ok: true, data: { configured: true } });
      },
    },
    {
      method: 'POST',
      path: '/api/media/webhook',
      handler: async (req, res, _p, { qs }) => {
        const body = await ctx.readJson(req).catch(() => ({}));
        const token = String(req.headers['x-fnbox-token'] || qs.get('token') || body.token || '');
        const { media } = mediaOf(ctx);
        const hash = crypto.createHash('sha256').update(token).digest('hex');
        if (!media.webhookHash || hash !== media.webhookHash) throw Object.assign(new Error('webhook token 无效'), { status: 401, code: 'EUNAUTH' });
        ctx.events.emit('media.refresh.request', { legs: { event: true }, source: 'webhook' });
        ctx.json(res, { ok: true, data: { accepted: true } });
      },
    },
  ];
}
