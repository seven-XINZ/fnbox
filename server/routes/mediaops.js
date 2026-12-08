import crypto from 'node:crypto';
import { createPlan, consumePlan, hashInput } from '../lib/procedure.js';
import fs from 'node:fs';
import path from 'node:path';
import { candidates as pathCandidates } from '../lib/pathcatalog.js';
import { ecosystemList, ECOSYSTEM_CONFLICTS } from '../lib/media-ecosystem.js';
import * as dockercli from '../lib/dockercli.js';
import { normalizeDiskError } from '../core/errors.js';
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

function insideRoots(ctx, abs) {
  const roots = ctx.roots();
  return roots.some((r) => abs === r || abs.startsWith(r.replace(/\/+$/, '') + '/'));
}

function portFree(port) {
  return new Promise((resolve) => {
    import('node:net').then(({ createServer }) => {
      const srv = createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(port, '127.0.0.1');
    });
  });
}

function scanTree(root) {
  let count = 0; let bytes = 0; const lines = [];
  const walk = (dir, rel) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      const relPath = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isSymbolicLink()) throw fail('迁移目录包含符号链接，已拒绝以避免越界：' + relPath, 400, 'EPATH');
      if (ent.isDirectory()) walk(abs, relPath);
      else if (ent.isFile()) {
        const st = fs.statSync(abs);
        count++; bytes += st.size;
        lines.push(relPath + '\t' + st.size);
      }
    }
  };
  walk(root, '');
  lines.sort();
  return { count, bytes, manifestHash: hashInput(lines), manifest: lines.slice(0, 20) };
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
    {
      method: 'POST',
      path: '/api/media/roots/migrate/preview',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const from = path.resolve(String(body.from || ''));
        const to = path.resolve(String(body.to || ''));
        if (!body.from || !body.to) throw fail('请填写源目录和目标目录', 400, 'EPATH');
        if (from === to) throw fail('源目录和目标目录不能相同', 400, 'EPATH');
        let fromStat;
        try { fromStat = fs.statSync(from); }
        catch (e) { throw normalizeDiskError(e, { offlineOnMissing: true, message: '媒体根离线或挂载点不可达' }); }
        if (!fromStat.isDirectory()) throw fail('源目录不是目录', 400, 'EPATH');
        if (!insideRoots(ctx, from)) throw fail('源目录不在授权范围内', 403, 'EPATH');
        if (!insideRoots(ctx, to)) throw fail('目标目录不在授权范围内', 403, 'EPATH');
        if (to.startsWith(from + path.sep)) throw fail('目标目录不能位于源目录内部', 400, 'EPATH');
        if (fs.existsSync(to)) throw fail('目标目录已存在，请换一个目标或先手动处理', 409, 'EEXIST');
        const parent = path.dirname(to);
        const parentExists = fs.existsSync(parent);
        const sameDevice = parentExists ? fs.statSync(parent).dev === fs.statSync(from).dev : false;
        const scan = scanTree(from);
        const settings = ctx.store.get('settings') || {};
        const media = settings.media || {};
        const roots = Array.isArray(media.roots) ? media.roots : [];
        const affected = roots.filter((r) => r === from);
        const downloadRoot = String(media.downloadRoot || '');
        const dlAffected = downloadRoot === from || downloadRoot.startsWith(from + path.sep);
        const warnings = [];
        if (!roots.length) warnings.push('尚未保存媒体根，迁移后只移动目录，不修改媒体根设置。');
        if (!affected.length && roots.length) warnings.push('源目录不是已保存的媒体根，迁移后不会改动媒体根设置。');
        if (!sameDevice) warnings.push('源/目标不在同一设备：将复制并校验结构，源目录保留，需人工确认后删除。');
        if (!parentExists) warnings.push('目标父目录不存在，应用时将自动创建。');
        const confirm = 'MIGRATE ' + path.basename(from);
        const plan = createPlan({
          kind: 'media.root.migrate', target: from,
          hash: hashInput({ from, to, sameDevice, roots, downloadRoot }),
          preview: { from, to, sameDevice, fileCount: scan.count, bytes: scan.bytes, manifestHash: scan.manifestHash, affected, dlAffected, warnings },
          confirm,
          label: `迁移媒体根：${from} → ${to}`,
          apply: { path: '/api/media/roots/migrate/apply', body: { from, to } },
        });
        ctx.json(res, { ok: true, planId: plan.id, confirm, from, to, sameDevice, fileCount: scan.count, bytes: scan.bytes, manifestHash: scan.manifestHash, affected, dlAffected, warnings, expiresAt: plan.expiresAt });
      },
    },
    {
      method: 'POST',
      path: '/api/media/roots/migrate/apply',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const from = path.resolve(String(body.from || ''));
        const to = path.resolve(String(body.to || ''));
        if (!from || !to) throw fail('请填写源目录和目标目录', 400, 'EPATH');
        if (!insideRoots(ctx, from) || !insideRoots(ctx, to)) throw fail('目录不在授权范围内', 403, 'EPATH');
        let fromStat;
        try { fromStat = fs.statSync(from); }
        catch (e) { throw normalizeDiskError(e, { offlineOnMissing: true, message: '媒体根离线或挂载点不可达' }); }
        if (!fromStat.isDirectory()) throw fail('源目录不是目录', 400, 'EPATH');
        if (to.startsWith(from + path.sep)) throw fail('目标目录不能位于源目录内部', 400, 'EPATH');
        if (fs.existsSync(to)) throw fail('目标目录已存在，请重新预演', 409, 'EEXIST');
        const parent = path.dirname(to);
        const parentExists = fs.existsSync(parent);
        const sameDevice = parentExists ? fs.statSync(parent).dev === fs.statSync(from).dev : false;
        const settings = ctx.store.get('settings') || {};
        const media = settings.media || {};
        const roots = Array.isArray(media.roots) ? media.roots : [];
        const downloadRoot = String(media.downloadRoot || '');
        consumePlan(String(body.planId || ''), {
          kind: 'media.root.migrate', target: from,
          hash: hashInput({ from, to, sameDevice, roots, downloadRoot }),
          confirm: String(body.confirm || ''),
        });
        const before = scanTree(from);
        let mode = sameDevice ? 'rename' : 'copy';
        try {
          if (!parentExists) fs.mkdirSync(parent, { recursive: true });
          if (sameDevice) fs.renameSync(from, to);
          else fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: true });
        } catch (e) {
          if (!sameDevice && fs.existsSync(to)) { try { fs.rmSync(to, { recursive: true, force: true }); } catch {} }
          const disk = normalizeDiskError(e, { message: '磁盘写入失败，迁移未完成' });
          if (disk !== e) throw disk;
          throw Object.assign(e, { status: 500, code: 'EMIGRATE', mode, from, to });
        }
        const after = scanTree(to);
        if (after.count !== before.count || after.bytes !== before.bytes || after.manifestHash !== before.manifestHash) {
          if (!sameDevice) { try { fs.rmSync(to, { recursive: true, force: true }); } catch {} }
          throw fail('迁移校验失败（文件数/字节/结构不一致），已拒绝完成' + (sameDevice ? '' : '并清理目标目录'), 500, 'EVERIFY');
        }
        const nextRoots = roots.map((r) => (r === from ? to : r));
        const mediaPatch = { roots: nextRoots };
        if (downloadRoot === from || downloadRoot.startsWith(from + path.sep)) mediaPatch.downloadRoot = to + downloadRoot.slice(from.length);
        if (roots.length) {
          settings.media = { ...media, ...mediaPatch };
          ctx.store.set('settings', settings);
        }
        ctx.audit('迁移媒体库目录', `${from} -> ${to}`, { before, after, mode, danger: true, planId: body.planId });
        ctx.json(res, { ok: true, applied: true, mode, from, to, before: { count: before.count, bytes: before.bytes, manifestHash: before.manifestHash }, after: { count: after.count, bytes: after.bytes, manifestHash: after.manifestHash }, roots: roots.length ? mediaPatch.roots : roots, downloadRoot: mediaPatch.downloadRoot ?? downloadRoot, planId: body.planId });
      },
    },
    {
      method: 'POST',
      path: '/api/media/ecosystem/preflight',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).filter(Boolean);
        if (!ids.length) throw fail('请选择至少一个生态项目', 400, 'EINVAL');
        const all = ecosystemList();
        const selected = ids.map((id) => all.find((x) => x.id === id));
        if (selected.some((x) => !x)) throw fail('生态项目不存在：' + ids.filter((id) => !all.some((x) => x.id === id)).join(', '), 404, 'ENOTFOUND');
        const images = body.images && typeof body.images === 'object' ? body.images : {};
        const ports = body.ports && typeof body.ports === 'object' ? body.ports : {};
        const containers = await dockercli.ps(true).catch(() => []);
        const used = new Set();
        for (const c of containers) {
          for (const m of String(c.ports || '').matchAll(/(?:^|,)\s*(?:0\.0\.0\.0|127\.0\.0\.1|::):([0-9]{2,5})->/g)) used.add(Number(m[1]));
        }
        const warnings = [];
        const conflicts = [];
        const seen = new Set();
        for (const x of selected) for (const c of ECOSYSTEM_CONFLICTS[x.id] || []) {
          if (ids.includes(c)) {
            const key = [x.id, c].sort().join('|');
            if (!seen.has(key)) { seen.add(key); conflicts.push({ a: x.id, b: c, reason: '会接管同一影视入口/同一能力面，二选一' }); }
          }
        }
        if (ids.includes('fntv') && !ids.includes('danmu-api')) warnings.push('FNTV 弹幕能力需要 danmu_api；不选则客户端无弹幕源（可选）。');
        const portChecks = [];
        const services = [];
        for (const x of selected) {
          const image = String(images[x.id] || '').trim();
          const requestedPort = Number(ports[x.id] || x.defaultPort || 0);
          if (!image) warnings.push(`${x.name}: 未提供镜像，片段保留 REPLACE_ME_${x.id} 占位；fnbox 不猜测镜像地址。`);
          if (requestedPort) {
            const conflict = used.has(requestedPort);
            const free = await portFree(requestedPort);
            portChecks.push({ id: x.id, port: requestedPort, free, usedByContainer: conflict });
            if (conflict) warnings.push(`${x.name}: 端口 ${requestedPort} 已被容器占用。`);
            else if (!free) warnings.push(`${x.name}: 端口 ${requestedPort} 当前在本机不可用。`);
          }
          const sname = x.id.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
          services.push(`  ${sname}:\n    image: ${image || 'REPLACE_ME_' + x.id}\n    container_name: fnbox-eco-${sname}\n    restart: unless-stopped${requestedPort ? `\n    ports:\n      - "${requestedPort}:${requestedPort}"` : ''}\n    volumes:\n      - "./${sname}:/data"`);
        }
        const compose = `# fnbox 生态部署预检片段 — 不自动安装，请核对镜像/端口/卷后再部署\nservices:\n${services.join('\n')}\n`;
        ctx.json(res, { ok: true, data: { ids, services: selected.map((x) => ({ id: x.id, name: x.name, kind: x.kind, repo: x.repo, image: String(images[x.id] || '') || null, defaultPort: x.defaultPort || 0 })), compose, warnings, conflicts, portChecks, note: '只生成片段与预检，不创建 Compose、不拉镜像、不启动容器；镜像必须来自项目文档或用户输入。' } });
      },
    },
  ];
}
