import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { listDir, resolveInside, statSafe, toAbs, ensureDir, bytes } from '../lib/util.js';
import { pipeToFile } from '../lib/http.js';

const TEXT_EXT = /\.(txt|md|log|json|yml|yaml|conf|ini|env|csv|xml|html|css|js|mjs|sh|py|toml|properties|nfo|srt|ass)$/i;
const MAX_READ = 1024 * 1024;

function safeName(name) {
  const n = String(name || '').trim();
  if (!n || n.includes('/') || n.includes('\\') || n.includes('\0') || n === '.' || n === '..') {
    throw Object.assign(new Error('文件名无效'), { status: 400 });
  }
  if (n.length > 200) throw Object.assign(new Error('文件名过长'), { status: 400 });
  return n;
}

const ROOT_HIDDEN = new Set(['proc', 'sys', 'dev', 'run', 'boot']);
const ROOT_BLOCKED = new Set(['/proc', '/sys', '/dev', '/run', '/boot', '/etc/shadow', '/etc/gshadow']);

function scopedRoots(ctx, scope = 'fnos') {
  if (scope === 'root') return ['/'];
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
  if (ROOT_BLOCKED.has(abs) || [...ROOT_BLOCKED].some((p) => abs.startsWith(p + '/'))) {
    throw Object.assign(new Error('该根目录系统区不可在 FnBox 中浏览'), { status: 403, code: 'ROOT_BLOCKED' });
  }
  return abs;
}

function resolveScoped(input, roots, scope = 'fnos') {
  return scope === 'root' ? rootPath(input) : resolveInside(input, roots);
}

function requestScope(qs, body, fallback = 'fnos') {
  const s = String((body && body.scope) || (qs && qs.get('scope')) || fallback);
  return s === 'root' ? 'root' : 'fnos';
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
          ctx.json(res, { ok: true, scope, roots: [], path: '', parent: '', items: [], reason: '尚未授权目录' });
          return;
        }
        const dir = resolveScoped(input, roots, scope);
        const st = statSafe(dir);
        if (!st) throw Object.assign(new Error('目录不存在'), { status: 404 });
        if (!st.isDirectory()) throw Object.assign(new Error('该路径不是目录'), { status: 400 });
        const items = (await listDir(dir)).filter((i) => !(scope === 'root' && dir === '/' && ROOT_HIDDEN.has(i.name)));
        const parent = path.dirname(dir) === dir ? '' : path.dirname(dir);
        ctx.json(res, {
          ok: true,
          scope,
          roots,
          path: dir,
          parent,
          items: items.map((i) => ({ ...i, sizeText: i.dir ? '-' : bytes(i.size), mtimeText: new Date(i.mtime).toISOString() })),
          count: items.length,
          writable: scope !== 'root' && (() => { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; } })(),
        });
      },
    },
    {
      method: 'GET',
      path: '/api/files/scopes',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, fnos: ctx.roots(), root: ['/'], layers: [{ id: 'fnos', name: '飞牛层目录' }, { id: 'root', name: '根目录层' }] });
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
        if (!TEXT_EXT.test(p) && !/text\//.test('')) throw Object.assign(new Error('该文件类型不支持在线预览，可下载后打开'), { status: 415 });
        const buf = fs.readFileSync(p);
        // 二进制探测
        if (buf.includes(0)) throw Object.assign(new Error('疑似二进制文件，不支持在线预览'), { status: 415 });
        ctx.json(res, { ok: true, scope, path: p, size: st.size, content: buf.toString('utf8') });
      },
    },
    {
      method: 'PUT',
      path: '/api/files/write',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        if (scope === 'root') throw Object.assign(new Error('根目录层为只读视图；如需修改系统文件，请到飞牛层或使用 root 终端'), { status: 403 });
        const p = resolveScoped(qs.get('path'), requireRoots(ctx, scope), scope);
        const st = statSafe(p);
        if (st && st.isDirectory()) throw Object.assign(new Error('目标是目录'), { status: 400 });
        const body = await ctx.readJson(req, 8 * 1024 * 1024);
        await ensureDir(path.dirname(p));
        fs.writeFileSync(p, String(body.content ?? ''), 'utf8');
        ctx.audit('写入文件', p);
        ctx.json(res, { ok: true, path: p, size: fs.statSync(p).size });
      },
    },
    {
      method: 'POST',
      path: '/api/files/mkdir',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        if (scope === 'root') throw Object.assign(new Error('根目录层为只读视图'), { status: 403 });
        const roots = requireRoots(ctx, scope);
        let target;
        if (body.path) target = resolveInside(body.path, roots);
        else {
          const parent = resolveInside(body.parent, roots);
          target = path.join(parent, safeName(body.name));
        }
        if (statSafe(target)) throw Object.assign(new Error('同名文件或目录已存在'), { status: 409 });
        await ensureDir(target);
        ctx.audit('创建目录', target);
        ctx.json(res, { ok: true, path: target });
      },
    },
    {
      method: 'POST',
      path: '/api/files/rename',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        if (scope === 'root') throw Object.assign(new Error('根目录层为只读视图'), { status: 403 });
        const roots = requireRoots(ctx, scope);
        const src = resolveScoped(body.path, roots, scope);
        const name = safeName(body.name);
        const dst = path.join(path.dirname(src), name);
        if (statSafe(dst)) throw Object.assign(new Error('目标名称已存在'), { status: 409 });
        fs.renameSync(src, dst);
        ctx.audit('重命名', `${src} → ${name}`);
        ctx.json(res, { ok: true, path: dst });
      },
    },
    {
      method: 'POST',
      path: '/api/files/move',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        if (scope === 'root') throw Object.assign(new Error('根目录层为只读视图'), { status: 403 });
        const roots = requireRoots(ctx, scope);
        const src = resolveScoped(body.from, roots, scope);
        const dstDir = resolveScoped(body.to, roots, scope);
        const dst = path.join(dstDir, path.basename(src));
        if (statSafe(dst)) throw Object.assign(new Error('目标目录已存在同名项'), { status: 409 });
        fs.renameSync(src, dst);
        ctx.audit('移动', `${src} → ${dst}`);
        ctx.json(res, { ok: true, path: dst });
      },
    },
    {
      method: 'POST',
      path: '/api/files/delete',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const scope = requestScope(null, body, 'fnos');
        if (scope === 'root') throw Object.assign(new Error('根目录层为只读视图'), { status: 403 });
        const roots = requireRoots(ctx, scope);
        const list = Array.isArray(body.paths) ? body.paths : [body.path];
        let n = 0;
        for (const p of list.slice(0, 200)) {
          const abs = resolveScoped(p, roots, scope);
          const st = statSafe(abs);
          if (!st) continue;
          fs.rmSync(abs, { recursive: true, force: true });
          n++;
        }
        ctx.audit('删除', `${n} 项`);
        ctx.json(res, { ok: true, deleted: n });
      },
    },
    {
      method: 'PUT',
      path: '/api/files/upload',
      handler: async (req, res, _p, { qs }) => {
        const scope = requestScope(qs);
        if (scope === 'root') throw Object.assign(new Error('根目录层为只读视图'), { status: 403 });
        const roots = requireRoots(ctx, scope);
        const dir = resolveScoped(qs.get('path'), roots, scope);
        const name = safeName(qs.get('name'));
        const st = statSafe(dir);
        if (!st || !st.isDirectory()) throw Object.assign(new Error('目标目录不存在'), { status: 404 });
        const dst = path.join(dir, name);
        const overwrite = qs.get('overwrite') === '1';
        if (statSafe(dst) && !overwrite) throw Object.assign(new Error('同名文件已存在'), { status: 409 });
        const tmp = `${dst}.fnbox-upload-${Date.now()}`;
        const size = await pipeToFile(req, tmp);
        if (statSafe(dst)) fs.rmSync(dst, { force: true });
        fs.renameSync(tmp, dst);
        ctx.audit('上传文件', `${name} (${bytes(size)})`);
        ctx.json(res, { ok: true, path: dst, size, sizeText: bytes(size) });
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
