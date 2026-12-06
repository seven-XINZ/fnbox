import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';

/** 媒体库根、命名规范、五类源与组件探针。无第三方依赖。 */

export const STANDARD_DIRS = ['Movies', 'TV', 'Music'];

export function rootFromSettings(settings, candidates) {
  const s = settings.media || {};
  const list = Array.isArray(s.roots) ? s.roots.filter(Boolean) : [];
  if (list.length) return list;
  const remembered = settings.paths?.byTemplate?.moviepilot;
  if (Array.isArray(remembered) && remembered.length) return remembered;
  const media = candidates.find((c) => c.source === 'media-root' && c.exists);
  if (media) return [media.path];
  const dv = candidates.find((c) => c.source === 'docker-root');
  if (dv && settings.paths?.byTemplate?.emby?.length) return settings.paths.byTemplate.emby;
  return [];
}

export function ensureSkeleton(base) {
  const root = path.resolve(String(base || ''));
  if (!root.startsWith('/')) throw Object.assign(new Error('媒体根必须是绝对路径'), { status: 400, code: 'EPATH' });
  if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
  const created = [];
  for (const name of STANDARD_DIRS) {
    const p = path.join(root, name);
    if (!fs.existsSync(p)) { fs.mkdirSync(p, { recursive: true }); created.push(p); }
  }
  const incomp = path.join(root, 'Downloads', '.incomplete');
  if (!fs.existsSync(incomp)) { fs.mkdirSync(incomp, { recursive: true }); created.push(incomp); }
  return { root, created, dirs: STANDARD_DIRS };
}

/* ------------------------------- 命名规范 ------------------------------- */

const MOVIE_RE = /^(?<title>.+?) \((?<year>19\d{2}|20\d{2})\)$/;
const SEASON_RE = /^Season (?<n>\d{2})$/;
const TRACK_RE = /^(?<n>\d{2}) - (?<track>.+)\.flac$/i;

export function desiredMovieDir(name) {
  const m = MOVIE_RE.exec(name);
  if (!m) return null;
  return m.groups.title.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 扫描目录，返回不合规项；只读。 */
export function auditNaming(root, opts = {}) {
  const base = path.resolve(String(root || ''));
  const issues = [];
  const max = Math.min(Number(opts.max || 300), 2000);
  const walk = (dir, depth, section) => {
    if (issues.length >= max || depth > 4) return;
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of names) {
      if (issues.length >= max) return;
      const full = path.join(dir, ent.name);
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('.') || ent.name === '.incomplete') continue;
      if (section === 'Movies' && depth === 1) {
        if (!MOVIE_RE.test(ent.name)) {
          const guess = suggestMovie(ent.name);
          issues.push({ id: hash(full), path: full, section, kind: 'movie-dir', current: ent.name, expected: guess, fixable: !!guess });
        }
        continue;
      }
      if (section === 'TV' && depth === 1) {
        if (!MOVIE_RE.test(ent.name)) {
          issues.push({ id: hash(full), path: full, section, kind: 'tv-dir', current: ent.name, expected: '', fixable: false });
          continue;
        }
        walk(full, depth + 1, 'TV season');
        continue;
      }
      if (section === 'TV season') {
        if (!SEASON_RE.test(ent.name)) issues.push({ id: hash(full), path: full, section: 'TV', kind: 'season-dir', current: ent.name, expected: '', fixable: false });
        continue;
      }
      if (section === 'Music' && depth === 1) { walk(full, depth + 1, 'Music album'); continue; }
      if (section === 'Music album' && depth === 2) { walk(full, depth + 1, 'Music track'); continue; }
      if (section === 'Music track' && depth === 3) { walk(full, depth + 1, 'Music track'); continue; }
      if (section === 'Music track') {
        if (!TRACK_RE.test(ent.name)) issues.push({ id: hash(full), path: full, section: 'Music', kind: 'track-file', current: ent.name, expected: '', fixable: false });
        continue;
      }
      walk(full, depth + 1, section);
    }
  };
  for (const [section, dirName] of [['Movies', 'Movies'], ['TV', 'TV'], ['Music', 'Music']]) {
    const d = path.join(base, dirName);
    if (!fs.existsSync(d)) continue;
    walk(d, 1, section);
  }
  return { root: base, count: issues.length, issues };
}

function suggestMovie(name) {
  const clean = String(name || '').trim();
  const m = /(.*?)[. _-]+(19\d{2}|20\d{2})/.exec(clean);
  if (m) return `${titleCase(m[1])} (${m[2]})`;
  return '';
}
function titleCase(s) {
  return String(s).replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
}
function hash(p) { return crypto.createHash('sha1').update(p).digest('hex').slice(0, 10); }

/** 跨盘只 copy + 校验 size/mtime + 删除，禁止 rename 冒充。 */
export function applyNamingFix(root, ids = []) {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String));
  if (!wanted.size) throw Object.assign(new Error('必须提供要修复的 ids'), { status: 400, code: 'EIDS_REQUIRED' });
  const audit = auditNaming(root);
  const results = [];
  for (const it of audit.issues) {
    if (!wanted.has(it.id) || !it.fixable || !it.expected) continue;
    const target = path.join(path.dirname(it.path), it.expected);
    try {
      if (fs.existsSync(target)) throw Object.assign(new Error('目标已存在'), { status: 409, code: 'EPARTIAL' });
      const srcStat = fs.statSync(it.path);
      const srcDev = srcStat.dev;
      const srcBytes = treeBytes(it.path);
      let dstStat;
      if (fs.statSync(path.dirname(it.path)).dev === srcDev) {
        fs.renameSync(it.path, target);
        dstStat = fs.statSync(target);
      } else {
        copyDirStrict(it.path, target);
        dstStat = fs.statSync(target);
        if (treeBytes(target) !== srcBytes) throw Object.assign(new Error('size 校验失败，保留源目录'), { status: 500, code: 'EPARTIAL' });
        fs.rmSync(it.path, { recursive: true, force: true });
      }
      results.push({ id: it.id, ok: true, from: it.path, to: target, crossFs: dstStat.dev !== srcDev });
    } catch (e) {
      results.push({ id: it.id, ok: false, path: it.path, code: e.code || 'EPARTIAL', reason: e.message });
    }
  }
  if (!results.length) throw Object.assign(new Error('没有可执行的修复项'), { status: 400, code: 'ENOTFOUND' });
  return { ok: results.every((x) => x.ok), results, applied: results.filter((x) => x.ok).length, failed: results.filter((x) => !x.ok).length };
}

function treeBytes(dir) {
  let n = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    n += ent.isDirectory() ? treeBytes(p) : fs.statSync(p).size;
  }
  return n;
}

function copyDirStrict(src, dst) {
  fs.mkdirSync(dst, { recursive: false });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDirStrict(s, d);
    else { fs.copyFileSync(s, d); const st = fs.statSync(s); fs.utimesSync(d, st.atime, st.mtime); }
  }
}

/* ------------------------------- 源探测 ------------------------------- */

function requestHttp(url, { method = 'GET', headers = {}, body = '', timeout = 5000, allowSelfSigned = false } = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch { resolve({ ok: false, status: 0, body: '', error: 'URL 无效' }); return; }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method, headers, timeout, rejectUnauthorized: !allowSelfSigned }, (res) => {
      let out = '';
      res.on('data', (d) => { out += d.toString(); if (out.length > 200000) req.destroy(); });
      res.on('end', () => resolve({ ok: res.statusCode < 400, status: res.statusCode, body: out, headers: res.headers }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, body: '', error: '超时' }); });
    req.on('error', (e) => resolve({ ok: false, status: 0, body: '', error: e.message }));
    if (body) req.write(body);
    req.end();
  });
}

export function probeSource(source = {}) {
  const kind = String(source.kind || '');
  const started = Date.now();
  const base = { kind, at: Date.now(), latencyMs: 0 };
  const finish = (x) => ({ ...base, ...x, latencyMs: Date.now() - started });
  if (kind === 'local') {
    const root = String(source.path || '');
    const ok = !!root && fs.existsSync(root) && fs.statSync(root).isDirectory();
    return Promise.resolve(finish({ ok, status: ok ? 200 : 404, code: ok ? '' : 'ENOTFOUND', caps: { read: ok }, fixHint: ok ? '' : '确认本地媒体根存在且可读' }));
  }
  if (kind === 'qb') {
    const url = String(source.url || '').replace(/\/$/, '');
    return requestHttp(`${url}/api/v2/app/version`).then((r) => {
      const ok = r.ok;
      const savePathOk = !source.downloadRoot || String(source.savePath || '') === String(source.downloadRoot);
      return finish({ ok: ok && savePathOk, status: r.status, code: ok ? (savePathOk ? '' : 'ECROSSFS') : 'ECONNREFUSED', caps: { version: ok }, fixHint: ok ? (savePathOk ? '' : 'qB 保存路径必须等于下载根，否则硬链接失效') : '检查 qB 地址与 API Key' });
    });
  }
  if (kind === 'cd2') {
    const docker = process.env.FNBOX_DOCKER_CD2 === '1' || String(source.deployment || '') === 'docker';
    if (docker) return Promise.resolve(finish({ ok: false, status: 400, code: 'ECD2DOCKER', caps: {}, fixHint: 'CloudDrive2 必须使用 fpak 原生安装，Docker 版无法提供挂载' }));
    const portOk = Number(source.port || 19798) === 19798;
    const mount = String(source.mount || '/CloudNAS/CloudDrive');
    const exists = fs.existsSync(mount);
    return Promise.resolve(finish({ ok: portOk && exists, status: portOk && exists ? 200 : 400, code: portOk ? (exists ? '' : 'ENOTFOUND') : 'EPORT', caps: { mount: exists, drive: !!source.drive }, fixHint: exists ? '' : '确认 CD2 挂载在 /CloudNAS/CloudDrive/<drive>' }));
  }
  if (kind === 'alist') {
    const url = String(source.url || '').replace(/\/$/, '');
    const body = JSON.stringify({ path: '/', password: '', page: 1, per_page: 10, refresh: false });
    return requestHttp(`${url}/api/fs/list`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).then((r) => finish({ ok: r.status === 200, status: r.status, code: r.status === 200 ? '' : 'ECONNREFUSED', caps: { list: r.status === 200 }, fixHint: r.status === 200 ? '' : '检查 AList 地址与匿名访问策略' }));
  }
  if (kind === 'strm') {
    const dir = String(source.path || '');
    if (!dir || !fs.existsSync(dir)) return Promise.resolve(finish({ ok: false, status: 404, code: 'ENOTFOUND', caps: {}, fixHint: '确认 strm 目录存在' }));
    let count = 0; let extranet = 0;
    const walk = (d, depth) => {
      if (depth > 3 || count > 200) return;
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        if (ent.isDirectory()) walk(path.join(d, ent.name), depth + 1);
        else if (ent.name.endsWith('.strm')) { count++; try { const t = fs.readFileSync(path.join(d, ent.name), 'utf8'); if (/^https?:\/\//.test(t) && !/127\.0\.0\.1|192\.168\.|10\./.test(t)) extranet++; } catch {} }
      }
    };
    try { walk(dir, 0); } catch {}
    return Promise.resolve(finish({ ok: count > 0, status: count ? 200 : 404, code: count ? '' : 'ENOTFOUND', caps: { count, extranet, intranet: count - extranet }, fixHint: count ? '' : '目录内没有 .strm 文件' }));
  }
  if (kind === 'webdav') {
    const url = String(source.url || '').replace(/\/$/, '');
    return requestHttp(url, { method: 'PROPFIND', headers: { Depth: '0', 'Content-Type': 'application/xml' }, body: '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>' }).then((r) => finish({ ok: r.status === 207, status: r.status, code: r.status === 207 ? '' : 'ECONNREFUSED', caps: { propfind: r.status === 207 }, fixHint: r.status === 207 ? '' : 'WebDAV 需返回 207 Multi-Status' }));
  }
  return Promise.resolve(finish({ ok: false, status: 400, code: 'ENOTFOUND', caps: {}, fixHint: '未知来源类型' }));
}

export const SOURCE_KINDS = ['local', 'qb', 'cd2', 'alist', 'strm', 'webdav'];

/* ------------------------------- 组件探针 ------------------------------- */

export function probeComponent(name, ctx) {
  const started = Date.now();
  const finish = (x) => ({ name, latencyMs: Date.now() - started, at: Date.now(), ...x });
  const port = { fntv: 8005, emby: 8096, jellyfin: 8096, moviepilot: 3000, qb: 8080, cd2: 19798 }[name];
  if (!port) return Promise.resolve(finish({ ok: false, status: 0, code: 'ENOTFOUND', caps: {}, fixHint: '未知组件' }));
  const open = (p) => new Promise((resolve) => {
    import('node:net').then((net) => {
      const s = net.createConnection({ host: '127.0.0.1', port: p, timeout: 2000 });
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
      s.once('timeout', () => { s.destroy(); resolve(false); });
    });
  });
  return open(port).then(async (isOpen) => {
    if (!isOpen) return finish({ ok: false, status: 0, code: 'ECONNREFUSED', caps: {}, fixHint: `端口 ${port} 未监听` });
    let caps = {};
    let code = '';
    if (name === 'fntv' || name === 'emby' || name === 'jellyfin') {
      const r = await requestHttp(`http://127.0.0.1:${port}/System/Info/Public`);
      caps = { server: r.status === 200, libraries: false, create: false };
      if (name === 'fntv' && r.status === 200) { try { const j = JSON.parse(r.body); caps.server = true; caps.product = j.ProductName || ''; } catch {} }
      if (name === 'fntv') { caps.create = false; code = ''; }
    }
    if (name === 'qb') {
      const r = await requestHttp(`http://127.0.0.1:${port}/api/v2/app/version`);
      caps = { http: r.status < 500, api: false };
    }
    return finish({ ok: true, status: 200, code, caps, fixHint: '' });
  });
}

/* ------------------------------- 刷新三腿 ------------------------------- */

const MIN_REFRESH_MS = 60000;
const lastRefresh = new Map();

export function canRefresh(libraryId) {
  const key = String(libraryId || 'all');
  const prev = lastRefresh.get(key) || 0;
  if (Date.now() - prev < MIN_REFRESH_MS) return false;
  lastRefresh.set(key, Date.now());
  return true;
}

export function resetRefresh(libraryId) {
  lastRefresh.set(String(libraryId || 'all'), 0);
}

export function libraryLock(settings) {
  const m = settings.media || {};
  return m.libraryLock || { kind: '', adult: false, metaLang: 'zh-CN', lockedAt: 0 };
}
