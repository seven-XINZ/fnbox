import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { listDir, resolveInside, statSafe, ensureDir, bytes } from '../lib/util.js';
import { pipeToFile } from '../lib/http.js';
import { createPlan, consumePlan, hashInput } from '../lib/procedure/index.js';
import { rootEnabled, isSystemPath } from '../lib/privilege.js';

const TEXT_EXT = /\.(txt|md|log|json|yml|yaml|conf|ini|env|csv|xml|html|css|js|mjs|sh|py|toml|properties|nfo|srt|ass)$/i;
const MAX_READ = 1024 * 1024;
const PAGE_SIZE = 200;
const TRASH_KEEP = 2000;

function safeName(name) {
  const n = String(name || '').trim();
  if (!n || n.includes('/') || n.includes('\\') || n.includes('\0') || n === '.' || n === '..') {
    throw Object.assign(new Error('文件名无效'), { status: 400 });
  }
  if (n.length > 200) throw Object.assign(new Error('文件名过长'), { status: 400 });
  return n;
}

// 只在根目录列表中折叠，不再作为读写门槛。
const ROOT_HIDDEN = new Set(['proc', 'sys', 'dev', 'run', 'boot']);
// 系统敏感文件仍然不提供在线读取，避免把 shadow 哈希暴露到 Web。
const READ_SENSITIVE = new Set(['/etc/shadow', '/etc/gshadow', '/root/.ssh']);
// 破坏性写入需要显式 override；列表与读取不受影响。
const GUARDED = new Set([
  '/etc', '/boot', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/proc', '/sys', '/dev',
  '/vol1/@appcenter', '/vol1/@appdata',
]);

export function isGuarded(abs) {
  const p = path.resolve(abs);
  for (const g of GUARDED) {
    if (p === g || p.startsWith(g + '/')) return true;
  }
  return false;
}

function assertNotSymlink(p) {
  try {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) throw Object.assign(new Error('符号链接只展示，不允许作为写入目标'), { status: 400, code: 'SYMLINK' });
  } catch (e) {
    if (e.code === 'ENOENT') return;
    if (e.status) throw e;
  }
}

function guardWrite(abs, override) {
  if (isGuarded(abs) && !override) {
    throw Object.assign(
      new Error(`系统保护目录：${abs}。确认写入需要显式 override，并会记录审计。`),
      { status: 403, code: 'EGUARDED', guarded: true }
    );
  }
}

function scopedRoots(ctx, scope = 'fnos') {
  if (scope === 'root' || scope === 'all') {
    if (!ctx.rootEnabled()) throw Object.assign(new Error('Root 权限已关闭：根目录层与全盘写入不可用'), { status: 403, code: 'EROOTDISABLED' });
    return ['/'];
  }
  return ctx.roots();
}

function requireRoots(ctx, scope = 'fnos') {
  const roots = scopedRoots(ctx, scope);
  if (!roots.length) {
    throw Object.assign(
      new Error('尚未授权任何目录。请在「应用设置 → 可访问的文件」中授权，或到本应用「设置 → 存储授权」查看。'),
      { status: 403 }
    );
  }
  return roots;
}

function rootPath(input) {
  const abs = path.resolve(String(input || '/'));
  for (const p of READ_SENSITIVE) {
    if (abs === p || abs.startsWith(p + '/')) {
      throw Object.assign(new Error('该敏感系统文件不在 fnbox 中提供读取'), { status: 403, code: 'ROOT_BLOCKED' });
    }
  }
  return abs;
}

function resolveScoped(input, roots, scope = 'fnos') {
  const abs = scope === 'root' || scope === 'all' ? rootPath(input) : resolveInside(input, roots);
  if (!rootEnabled() && isSystemPath(abs)) {
    throw Object.assign(new Error('Root 权限已关闭：系统目录不可访问'), { status: 403, code: 'EROOTDISABLED' });
  }
  return abs;
}

function requestScope(qs, body, fallback = 'fnos') {
  const s = String((body && body.scope) || (qs && qs.get('scope')) || fallback);
  if (s === 'root') return 'root';
  if (s === 'all') return 'all';
  return 'fnos';
}

function bool(v) {
  return v === true || v === '1' || v === 'true';
}

function trashRoot(ctx) {
  return path.join(ctx.dataDir, 'trash');
}

function readTrash(ctx) {
  return ctx.store.get('trash') || [];
}

function saveTrash(ctx, list) {
  ctx.store.set('trash', list.slice(0, TRASH_KEEP));
}

function moveIntoTrash(ctx, abs, st, scope) {
  const id = Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
  const dir = path.join(trashRoot(ctx), String(Date.now()));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, `${path.basename(abs)}.${id}`);
  try {
    fs.renameSync(abs, target);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    // 系统盘与数据盘跨设备时先复制再删除；目录保留权限与时间。
    fs.cpSync(abs, target, { recursive: true, preserveTimestamps: true, errorOnExist: true });
    fs.rmSync(abs, { recursive: true, force: true });
  }
  const rec = {
    id, original: abs, name: path.basename(abs), trashPath: target,
    size: st.isDirectory() ? 0 : st.size, sizeText: st.isDirectory() ? '-' : bytes(st.size),
    dir: st.isDirectory(), at: Date.now(), scope,
  };
  const list = readTrash(ctx);
  list.unshift(rec);
  saveTrash(ctx, list);
  return rec;
}

function restoreOne(ctx, rec) {
  if (!rootEnabled() && (rec.scope === 'root' || rec.scope === 'all' || isSystemPath(rec.original))) {
    throw Object.assign(new Error('Root 权限已关闭：不能还原根目录层或系统路径'), { status: 403, code: 'EROOTDISABLED' });
  }
  if (statSafe(rec.original)) throw Object.assign(new Error(`原位置已存在同名项：${rec.original}`), { status: 409 });
  fs.mkdirSync(path.dirname(rec.original), { recursive: true });
  try {
    fs.renameSync(rec.trashPath, rec.original);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(rec.trashPath, rec.original, { recursive: true, preserveTimestamps: true, errorOnExist: true });
    fs.rmSync(rec.trashPath, { recursive: true, force: true });
  }
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/files',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        const roots = scopedRoots(ctx, scope);
        const input = qs.get('path') || (roots[0] ? roots[0] : '');
        if (!roots.length) {
          ctx.json(res, { ok: true, scope, roots: [], path: '', parent: '', items: [], count: 0, page: 1, pages: 0, reason: '尚未授权目录' });
          return;
        }
        const dir = resolveScoped(input, roots, scope);
        const st = statSafe(dir);
        if (!st) throw Object.assign(new Error('目录不存在'), { status: 404 });
        if (!st.isDirectory()) throw Object.assign(new Error('该路径不是目录'), { status: 400 });
        const all = (await listDir(dir)).filter((i) => !(scope === 'root' && dir === '/' && ROOT_HIDDEN.has(i.name)));
        const pageSize = Math.min(500, Math.max(1, Number(qs.get('pageSize') || PAGE_SIZE)));
        const pages = Math.max(1, Math.ceil(all.length / pageSize));
        const page = Math.min(pages, Math.max(1, Number(qs.get('page') || 1)));
        const items = all.slice((page - 1) * pageSize, page * pageSize);
        const parent = path.dirname(dir) === dir ? '' : path.dirname(dir);
        ctx.json(res, {
          ok: true,
          scope,
          roots,
          path: dir,
          parent,
          items: items.map((i) => ({ ...i, sizeText: i.dir ? '-' : bytes(i.size), mtimeText: new Date(i.mtime).toISOString() })),
          count: all.length,
          total: all.length,
          page,
          pages,
          pageSize,
          writable: (() => { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; } })(),
          guarded: isGuarded(dir),
          overrideRequired: isGuarded(dir),
        });
      },
    },
    {
      method: 'GET',
      path: '/api/files/scopes',
      handler: async (req, res) => {
        const uid = typeof process.getuid === 'function' ? process.getuid() : null;
        ctx.json(res, {
          ok: true,
          uid,
          fnos: ctx.roots(),
          root: ['/'],
          all: ['/'],
          layers: [
            { id: 'fnos', name: '飞牛层目录', desc: '仅授权目录，日常使用' },
            { id: 'root', name: '根目录层', desc: '系统分区与挂载点，可写但受保护' },
            { id: 'all', name: '全盘可写', desc: 'root 运行下的完整文件系统' },
          ],
        });
      },
    },
    {
      method: 'GET',
      path: '/api/files/stat',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        const p = resolveScoped(qs.get('path'), requireRoots(ctx, scope), scope);
        const st = statSafe(p);
        if (!st) throw Object.assign(new Error('文件不存在'), { status: 404 });
        ctx.json(res, {
          ok: true,
          scope,
          path: p,
          dir: st.isDirectory(),
          size: st.size,
          sizeText: bytes(st.size),
          mtime: st.mtimeMs,
          mode: st.mode,
          sha256: st.isFile() && st.size < 64 * 1024 * 1024 ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null,
        });
      },
    },
    {
      method: 'GET',
      path: '/api/files/read',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        const p = resolveScoped(qs.get('path'), requireRoots(ctx, scope), scope);
        const st = statSafe(p);
        if (!st || !st.isFile()) throw Object.assign(new Error('文件不存在'), { status: 404 });
        if (st.size > MAX_READ) throw Object.assign(new Error('文件超过 1MB，请下载后查看'), { status: 413 });
        if (!TEXT_EXT.test(p)) throw Object.assign(new Error('该文件类型不支持在线预览，可下载后打开'), { status: 415 });
        const buf = fs.readFileSync(p);
        if (buf.includes(0)) throw Object.assign(new Error('疑似二进制文件，不支持在线预览'), { status: 415 });
        ctx.json(res, { ok: true, scope, path: p, size: st.size, content: buf.toString('utf8') });
      },
    },
    {
      method: 'PUT',
      path: '/api/files/write',
      handler: async (req, res, _p, { qs }) => {
        const body = await ctx.readJson(req, 8 * 1024 * 1024);
        const scope = requestScope(qs, body);
        const p = resolveScoped(qs.get('path'), requireRoots(ctx, scope), scope);
        assertNotSymlink(p);
        guardWrite(p, bool(body.override) || bool(qs.get('override')));
        const st = statSafe(p);
        if (st && st.isDirectory()) throw Object.assign(new Error('目标是目录'), { status: 400 });
        await ensureDir(path.dirname(p));
        fs.writeFileSync(p, String(body.content ?? ''), 'utf8');
        ctx.audit('写入文件', `${p}${isGuarded(p) ? ' · override' : ''}`, { root: true, before: null, after: { size: fs.statSync(p).size } });
        ctx.json(res, { ok: true, path: p, size: fs.statSync(p).size, guarded: isGuarded(p) });
      },
    },
    {
      method: 'POST',
      path: '/api/files/mkdir',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        const roots = requireRoots(ctx, scope);
        let target;
        if (body.path) target = resolveScoped(body.path, roots, scope);
        else {
          const parent = resolveScoped(body.parent, roots, scope);
          target = path.join(parent, safeName(body.name));
        }
        guardWrite(target, bool(body.override));
        if (statSafe(target)) throw Object.assign(new Error('同名文件或目录已存在'), { status: 409 });
        await ensureDir(target);
        ctx.audit('创建目录', `${target}${isGuarded(target) ? ' · override' : ''}`, { root: true });
        ctx.json(res, { ok: true, path: target });
      },
    },
    {
      method: 'POST',
      path: '/api/files/rename',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        const roots = requireRoots(ctx, scope);
        const src = resolveScoped(body.path, roots, scope);
        guardWrite(src, bool(body.override));
        const name = safeName(body.name);
        const dst = path.join(path.dirname(src), name);
        guardWrite(dst, bool(body.override));
        assertNotSymlink(src);
        if (statSafe(dst)) throw Object.assign(new Error('目标名称已存在'), { status: 409 });
        fs.renameSync(src, dst);
        ctx.audit('重命名', `${src} → ${name}${isGuarded(src) ? ' · override' : ''}`, { root: true });
        ctx.json(res, { ok: true, path: dst });
      },
    },
    {
      method: 'POST',
      path: '/api/files/move',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        const roots = requireRoots(ctx, scope);
        const src = resolveScoped(body.from, roots, scope);
        const dstDir = resolveScoped(body.to, roots, scope);
        guardWrite(src, bool(body.override));
        assertNotSymlink(src);
        const dst = path.join(dstDir, path.basename(src));
        guardWrite(dst, bool(body.override));
        if (statSafe(dst)) throw Object.assign(new Error('目标目录已存在同名项'), { status: 409 });
        fs.renameSync(src, dst);
        ctx.audit('移动', `${src} → ${dst}`, { root: true });
        ctx.json(res, { ok: true, path: dst });
      },
    },
    {
      method: 'POST',
      path: '/api/files/delete/preview',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        const roots = requireRoots(ctx, scope);
        const abs = resolveScoped(body.path, roots, scope);
        if (abs === '/') throw Object.assign(new Error('不能删除根目录'), { status: 400 });
        guardWrite(abs, bool(body.override));
        assertNotSymlink(abs);
        const st = statSafe(abs);
        if (!st) throw Object.assign(new Error('目标不存在'), { status: 404 });
        const hash = hashInput({ path: abs, size: st.size, mtimeMs: st.mtimeMs, ino: st.ino });
        const plan = createPlan({
          kind: 'files.delete', target: abs, hash,
          preview: { path: abs, name: path.basename(abs), dir: st.isDirectory(), size: st.size, sizeText: st.isDirectory() ? '-' : bytes(st.size), scope },
          confirm: 'TRASH',
          label: `移入回收站：${abs}`,
          apply: { path: '/api/files/delete/apply', body: { path: abs, scope } },
        });
        ctx.json(res, { ok: true, planId: plan.id, confirm: plan.confirm, expiresAt: plan.expiresAt, preview: plan.preview });
      },
    },
    {
      method: 'POST',
      path: '/api/files/delete/apply',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        const roots = requireRoots(ctx, scope);
        const abs = resolveScoped(body.path, roots, scope);
        const st = statSafe(abs);
        if (!st) throw Object.assign(new Error('目标已变化，请重新预演'), { status: 409, code: 'EPLANSTALE' });
        consumePlan(String(body.planId || ''), {
          kind: 'files.delete', target: abs,
          hash: hashInput({ path: abs, size: st.size, mtimeMs: st.mtimeMs, ino: st.ino }),
          confirm: String(body.confirm || ''),
        });
        const rec = moveIntoTrash(ctx, abs, st, scope);
        ctx.audit('文件移入回收站', `${abs} · plan ${body.planId}`, { root: true, target: abs, after: { trashId: rec.id, trashPath: rec.trashPath, scope } });
        ctx.json(res, { ok: true, applied: true, path: abs, trashId: rec.id, trashPath: rec.trashPath });
      },
    },
    {
      method: 'POST',
      path: '/api/files/delete',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        const roots = requireRoots(ctx, scope);
        const list = (Array.isArray(body.paths) ? body.paths : [body.path]).slice(0, 200);
        if (!list.length) throw Object.assign(new Error('未选择文件'), { status: 400 });
        const hard = bool(body.hard);
        if (hard && list.length !== 1) throw Object.assign(new Error('永久删除一次只能选择一个文件'), { status: 400 });
        if (hard) {
          const base = path.basename(String(list[0]));
          if (String(body.confirm || '') !== base) throw Object.assign(new Error('永久删除确认名不匹配'), { status: 400, code: 'CONFIRM_MISMATCH' });
        }
        const deleted = [];
        for (const p of list) {
          const abs = resolveScoped(p, roots, scope);
          if (abs === '/') throw Object.assign(new Error('不能删除根目录'), { status: 400 });
          guardWrite(abs, bool(body.override));
          assertNotSymlink(abs);
          const st = statSafe(abs);
          if (!st) continue;
          if (hard) {
            fs.rmSync(abs, { recursive: true, force: true });
            deleted.push({ path: abs, hard: true });
          } else {
            const rec = moveIntoTrash(ctx, abs, st, scope);
            deleted.push({ path: abs, hard: false, trashId: rec.id, trashPath: rec.trashPath });
          }
        }
        ctx.audit(hard ? '永久删除' : '移入回收站', `${deleted.length} 项${isGuarded(list[0]) ? ' · override' : ''}`, { root: true, after: deleted });
        ctx.json(res, { ok: true, deleted: deleted.length, hard, items: deleted });
      },
    },
    {
      method: 'PUT',
      path: '/api/files/upload',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        const roots = requireRoots(ctx, scope);
        const dir = resolveScoped(qs.get('path'), roots, scope);
        const name = safeName(qs.get('name'));
        const st = statSafe(dir);
        if (!st || !st.isDirectory()) throw Object.assign(new Error('目标目录不存在'), { status: 404 });
        const dst = path.join(dir, name);
        guardWrite(dst, bool(qs.get('override')));
        assertNotSymlink(dst);
        const overwrite = qs.get('overwrite') === '1';
        if (statSafe(dst) && !overwrite) throw Object.assign(new Error('同名文件已存在'), { status: 409 });
        const tmp = `${dst}.fnbox-upload-${Date.now()}`;
        const size = await pipeToFile(req, tmp);
        if (statSafe(dst)) fs.rmSync(dst, { force: true });
        fs.renameSync(tmp, dst);
        ctx.audit('上传文件', `${dst} (${bytes(size)})`, { root: true });
        ctx.json(res, { ok: true, path: dst, size, sizeText: bytes(size) });
      },
    },
    {
      method: 'GET',
      path: '/api/files/trash',
      handler: async (req, res) => {
        const list = readTrash(ctx).map((r) => ({
          ...r, atText: new Date(r.at).toISOString(),
        }));
        ctx.json(res, { ok: true, items: list, count: list.length, dir: trashRoot(ctx) });
      },
    },
    {
      method: 'POST',
      path: '/api/files/restore',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const id = String(body.id || '');
        const list = readTrash(ctx);
        const rec = list.find((r) => r.id === id);
        if (!rec) throw Object.assign(new Error('回收站记录不存在'), { status: 404 });
        restoreOne(ctx, rec);
        saveTrash(ctx, list.filter((r) => r.id !== id));
        ctx.audit('从回收站还原', rec.original, { root: true });
        ctx.json(res, { ok: true, path: rec.original });
      },
    },
    {
      method: 'DELETE',
      path: '/api/files/trash/:id',
      handler: async (req, res, params) => {
        const list = readTrash(ctx);
        const rec = list.find((r) => r.id === params.id);
        if (!rec) throw Object.assign(new Error('回收站记录不存在'), { status: 404 });
        fs.rmSync(rec.trashPath, { recursive: true, force: true });
        saveTrash(ctx, list.filter((r) => r.id !== rec.id));
        ctx.audit('清空回收站项目', rec.original, { root: true });
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'GET',
      path: '/api/files/download',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        const p = resolveScoped(qs.get('path'), requireRoots(ctx, scope), scope);
        const st = statSafe(p);
        if (!st || !st.isFile()) throw Object.assign(new Error('文件不存在'), { status: 404 });
        const name = path.basename(p);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': st.size,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(p).pipe(res);
      },
    },
    {
      method: 'GET',
      path: '/api/files/stream',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        const p = resolveScoped(qs.get('path'), requireRoots(ctx, scope), scope);
        const st = statSafe(p);
        if (!st || !st.isFile()) throw Object.assign(new Error('文件不存在'), { status: 404 });
        const mime = /\.(mp4|m4v)$/i.test(p) ? 'video/mp4'
          : /\.(webm)$/i.test(p) ? 'video/webm'
          : /\.(mkv)$/i.test(p) ? 'video/x-matroska'
          : /\.(mov)$/i.test(p) ? 'video/quicktime'
          : /\.(mp3)$/i.test(p) ? 'audio/mpeg'
          : /\.(m4a|aac)$/i.test(p) ? 'audio/mp4'
          : /\.(flac)$/i.test(p) ? 'audio/flac'
          : /\.(wav)$/i.test(p) ? 'audio/wav'
          : 'application/octet-stream';
        const range = String(req.headers.range || '');
        const startMatch = range.match(/bytes=(\d+)-(\d*)/);
        const start = startMatch ? Number(startMatch[1]) : 0;
        const end = startMatch && startMatch[2] ? Math.min(Number(startMatch[2]), st.size - 1) : st.size - 1;
        if (startMatch && (start >= st.size || end < start)) {
          res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
          res.end();
          return;
        }
        const headers = {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(path.basename(p))}`,
        };
        if (startMatch) {
          headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
          headers['Content-Length'] = end - start + 1;
          res.writeHead(206, headers);
          fs.createReadStream(p, { start, end }).pipe(res);
        } else {
          headers['Content-Length'] = st.size;
          res.writeHead(200, headers);
          fs.createReadStream(p).pipe(res);
        }
      },
    },
    {
      method: 'GET',
      path: '/api/files/search',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        const roots = requireRoots(ctx, scope);
        const q = String(qs.get('q') || '').trim().toLowerCase();
        if (!q) throw Object.assign(new Error('请输入搜索关键词'), { status: 400 });
        const base = resolveScoped(qs.get('path') || roots[0], roots, scope);
        const limit = Math.min(300, Number(qs.get('limit') || 100));
        const results = [];
        const walk = (dir, depth) => {
          if (depth > 5 || results.length >= limit) return;
          let items;
          try {
            items = fs.readdirSync(dir, { withFileTypes: true });
          } catch {
            return;
          }
          for (const it of items) {
            if (results.length >= limit) return;
            if (it.name.startsWith('.')) continue;
            const full = path.join(dir, it.name);
            if (it.name.toLowerCase().includes(q)) {
              const st = statSafe(full);
              results.push({ path: full, name: it.name, dir: it.isDirectory(), size: st ? st.size : 0, sizeText: st && !it.isDirectory() ? bytes(st.size) : '-' });
            }
            if (it.isDirectory()) walk(full, depth + 1);
          }
        };
        walk(base, 0);
        ctx.json(res, { ok: true, scope, q, base, results, count: results.length, truncated: results.length >= limit });
      },
    },
    {
      method: 'GET',
      path: '/api/files/du',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        const p = resolveScoped(qs.get('path'), requireRoots(ctx, scope), scope);
        const { sh } = await import('../lib/util.js');
        const r = await sh('du', ['-sh', p], { timeout: 60000 });
        ctx.json(res, { ok: r.ok, output: r.stdout.trim() || r.stderr.trim() });
      },
    },
  ];
}
