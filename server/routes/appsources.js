/**
 * 应用中心 2.0：应用源与本地 FPK。
 *
 * 原则：
 *  - 源只描述“有什么”，不在同步时执行任何包内内容；
 *  - FPK 上传只做 tar 列表与 manifest 预检，不执行安装脚本；
 *  - 安装必须二次确认，并调用 fnOS 原生 appcenter-cli；失败如实返回，不伪造成功。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { run as runCommand } from '../lib/exec.js';
import { pipeToFile } from '../lib/http.js';

const MAX_INDEX = 2 * 1024 * 1024;
const MAX_FPK = 1024 * 1024 * 1024;
const MAX_SOURCES = 50;
const MAX_FPK_RECORDS = 50;
const SOURCE_SCHEMA = 'fnbox.appsource.v1';

function privateV4(addr) {
  const p = addr.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || (p[0] === 198 && (p[1] === 18 || p[1] === 19));
}
function privateHost(raw) {
  const h = String(raw || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost') return true;
  if (h.startsWith('127.') || h.startsWith('0.') || h.startsWith('169.254.') || h.startsWith('10.') || h.startsWith('192.168.') || h.startsWith('172.') || h.startsWith('100.')) return privateV4(h);
  if (h.startsWith('::ffff:')) {
    const tail = h.slice(7);
    if (tail.includes('.')) return privateV4(tail);
    const hex = tail.split(':').map((x) => parseInt(x, 16));
    if (hex.length === 2 && hex.every((n) => Number.isInteger(n))) {
      const addr = [hex[0] >> 8, hex[0] & 255, hex[1] >> 8, hex[1] & 255].join('.');
      return privateV4(addr);
    }
  }
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:') || h.startsWith('ff') || h === '::1') return true;
  return false;
}

function bad(message, status = 400, code = '') {
  return Object.assign(new Error(message), { status, code: code || undefined });
}
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
      const s = fs.createReadStream(file);
    s.on('data', (c) => h.update(c));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}
function hash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}
function sourceList(ctx) {
  const v = ctx.store.get('appSources');
  return Array.isArray(v) ? v : [];
}
function sourceView(s) {
  return {
    id: s.id, name: s.name, url: s.url, enabled: s.enabled !== false,
    priority: Number(s.priority || 10), internal: !!s.internal,
    lastSyncAt: s.lastSyncAt || 0, lastError: s.lastError || '',
    apps: Array.isArray(s.apps) ? s.apps : [], count: Array.isArray(s.apps) ? s.apps.length : 0,
    updatedAt: s.updatedAt || 0,
  };
}
function validDownload(raw) {
  try {
    const u = new URL(String(raw || ''));
    return ['http:', 'https:'].includes(u.protocol) ? u.toString() : '';
  } catch { return ''; }
}
function normalizeIndex(body) {
  if (!body || typeof body !== 'object') throw bad('源索引不是 JSON 对象', 400, 'ESOURCE_SCHEMA');
  if (body.schema !== SOURCE_SCHEMA) throw bad(`源索引 schema 必须是 ${SOURCE_SCHEMA}`, 400, 'ESOURCE_SCHEMA');
  const rawApps = Array.isArray(body.apps) ? body.apps : null;
  if (!rawApps) throw bad('源索引缺少 apps 数组', 400, 'ESOURCE_SCHEMA');
  if (rawApps.length > 500) throw bad('单个源最多 500 个应用', 400, 'ESOURCE_LIMIT');
  const apps = rawApps.map((a, i) => {
    const id = String(a?.id || '').trim().slice(0, 80);
    const name = String(a?.name || '').trim().slice(0, 120);
    const version = String(a?.version || '').trim().slice(0, 64);
    const download = validDownload(a?.download);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id)) throw bad(`apps[${i}].id 无效`, 400, 'ESOURCE_APP');
    if (!name || !version) throw bad(`apps[${i}] 缺少 name/version`, 400, 'ESOURCE_APP');
    if (!download) throw bad(`apps[${i}].download 必须是 http(s) URL`, 400, 'ESOURCE_APP');
    const sha = String(a.sha256 || '').trim().toLowerCase();
    if (sha && !/^[a-f0-9]{64}$/.test(sha)) throw bad(`apps[${i}].sha256 格式无效`, 400, 'ESOURCE_APP');
    return {
      id, name, version, download, sha256: sha,
      arch: String(a.arch || '').trim().slice(0, 32),
      description: String(a.description || '').slice(0, 500),
      icon: validDownload(a.icon) || '',
      size: Number.isFinite(Number(a.size)) ? Number(a.size) : 0,
      minFnOS: String(a.minFnOS || '').slice(0, 64),
    };
  });
  return { name: String(body.name || '').slice(0, 80), updatedAt: body.updatedAt || '', apps };
}

async function validateSourceUrl(raw, internal) {
  let u;
  try { u = new URL(String(raw || '')); } catch { throw bad('源地址不是合法 URL', 400, 'ESOURCE_URL'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw bad('源地址仅支持 http/https', 400, 'ESOURCE_URL');
  if (!internal && u.protocol !== 'https:') throw bad('公网源必须使用 https；内网源请显式勾选“内网源”', 400, 'ESOURCE_HTTPS');
  if (/^(file|ftp|data):/.test(u.protocol)) throw bad('不支持 file/ftp/data 协议', 400, 'ESOURCE_URL');
  const host = u.hostname.toLowerCase();
  if (privateHost(host) && !internal) throw bad('公网源不能指向本机或内网地址；内网源请显式勾选“内网源”', 400, 'ESOURCE_SSRF');
  try {
    const addrs = await dns.lookup(host, { all: true });
    if (!internal && addrs.some((a) => privateHost(a.address))) throw bad('源地址解析到内网地址，已拒绝（SSRF 防护）', 400, 'ESOURCE_SSRF');
  } catch (e) {
    if (e.status) throw e;
    throw bad(`无法解析源地址：${e.message}`, 400, 'ESOURCE_DNS');
  }
  return u;
}

async function fetchIndex(rawUrl, internal) {
  let current = await validateSourceUrl(rawUrl, internal);
  for (let redirect = 0; redirect <= 3; redirect++) {
    let res;
    try {
      res = await fetch(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        headers: { Accept: 'application/json', 'User-Agent': 'fnbox-appsource/1.20' },
      });
    } catch (e) {
      throw bad(`源不可达：${e.message}`, 502, 'ESOURCE_UNREACHABLE');
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      if (redirect === 3) throw bad('源重定向超过 3 次', 502, 'ESOURCE_REDIRECT');
      current = await validateSourceUrl(new URL(res.headers.get('location'), current).toString(), internal);
      continue;
    }
    if (!res.ok) throw bad(`源返回 HTTP ${res.status}`, 502, 'ESOURCE_HTTP');
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_INDEX) throw bad('源索引超过 2 MB 上限', 413, 'ESOURCE_LIMIT');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_INDEX) throw bad('源索引超过 2 MB 上限', 413, 'ESOURCE_LIMIT');
    let body;
    try { body = JSON.parse(buf.toString('utf8')); } catch { throw bad('源索引不是合法 JSON', 502, 'ESOURCE_SCHEMA'); }
    return normalizeIndex(body);
  }
  throw bad('源重定向异常', 502, 'ESOURCE_REDIRECT');
}

async function syncSource(src) {
  try {
    const idx = await fetchIndex(src.url, src.internal);
    src.apps = idx.apps;
    src.lastSyncAt = Date.now();
    src.updatedAt = Date.now();
    src.lastError = '';
    if (idx.name && !src.name) src.name = idx.name;
    return { ok: true, source: src };
  } catch (e) {
    // 失败保留上次成功缓存，页面显示 lastError，不把列表清空。
    src.lastError = e.message || '同步失败';
    src.lastAttemptAt = Date.now();
    return { ok: false, error: e };
  }
}

function parseManifest(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^"|"$/g, '');
  }
  return out;
}

async function inspectFpk(file, name) {
  const stat = fs.statSync(file);
  const sha = await sha256File(file);
  const listed = await runCommand('tar', ['-tzf', file], { timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
  if (!listed.ok) throw bad('FPK 不是合法 tar.gz，或 tar 不可用', 415, 'EFPK_TAR');
  const entries = String(listed.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (!entries.length) throw bad('FPK 为空包', 415, 'EFPK_EMPTY');
  if (entries.length > 5000) throw bad('FPK 条目超过 5000，已拒绝', 415, 'EFPK_LIMIT');
  for (const e of entries) {
    if (path.isAbsolute(e) || e.split('/').some((x) => x === '..') || e.includes('\\') || /[\0-\x1f]/.test(e)) {
      throw bad(`FPK 包含非法路径：${e.slice(0, 80)}`, 415, 'EFPK_PATH');
    }
  }
  const manifestName = entries.find((e) => e === 'manifest' || e.endsWith('/manifest'));
  if (!manifestName) throw bad('FPK 缺少 manifest', 415, 'EFPK_MANIFEST');
  const tmp = fs.mkdtempSync(path.join(path.dirname(file), '.inspect-'));
  try {
    const ex = await runCommand('tar', ['-xzf', file, '-C', tmp, '--no-same-owner', '--no-same-permissions', manifestName], { timeout: 15000, maxBuffer: 1024 * 1024 });
    if (!ex.ok) throw bad('读取 FPK manifest 失败', 415, 'EFPK_MANIFEST');
    const manifestPath = path.join(tmp, manifestName);
    const text = fs.readFileSync(manifestPath, 'utf8');
    if (text.length > 100 * 1024) throw bad('manifest 超过 100 KB', 415, 'EFPK_MANIFEST');
    const manifest = parseManifest(text);
    if (!manifest.appname) throw bad('manifest 缺少 appname', 415, 'EFPK_MANIFEST');
    const signature = entries.some((e) => /(^|\/)(signature|manifest\.sig|app\.sig)$/i.test(e)) ? 'present-unverified' : 'none';
    return {
      name: name || path.basename(file),
      size: stat.size,
      sha256: sha,
      entries: entries.length,
      appname: manifest.appname,
      displayName: manifest.display_name || manifest.appname,
      version: manifest.version || '',
      platform: manifest.platform || '',
      arch: manifest.platform || '',
      minFnOS: manifest.os_min_version || '',
      checksum: manifest.checksum || '',
      servicePort: manifest.service_port || '',
      signature,
      manifest,
      installable: true,
      note: '预检不执行包内脚本；安装由 fnOS appcenter-cli 完成，失败会如实返回。',
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function trimFpkRecords(list) {
  const kept = list.slice(0, MAX_FPK_RECORDS);
  for (const rec of list.slice(MAX_FPK_RECORDS)) {
    try { fs.rmSync(rec.file, { force: true }); } catch {}
  }
  return kept;
}

function fpkList(ctx) {
  const v = ctx.store.get('fpkUploads');
  return Array.isArray(v) ? v : [];
}

export default function routes(ctx) {
  const dataDir = ctx.dataDir || '';
  const appDir = dataDir ? path.join(dataDir, 'apps') : '';
  const fpkDir = appDir ? path.join(appDir, 'fpk') : '';
  const uploadDir = fpkDir ? path.join(fpkDir, 'uploads') : '';
  if (uploadDir) fs.mkdirSync(uploadDir, { recursive: true });

  return [
    {
      method: 'GET', path: '/api/apps/sources',
      handler: async (req, res) => ctx.json(res, { ok: true, sources: sourceList(ctx).map(sourceView) }),
    },
    {
      method: 'POST', path: '/api/apps/sources',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const url = String(body.url || '').trim();
        const internal = body.internal === true;
        await validateSourceUrl(url, internal);
        const list = sourceList(ctx);
        if (list.length >= MAX_SOURCES) throw bad(`最多添加 ${MAX_SOURCES} 个应用源`, 400, 'ESOURCE_LIMIT');
        if (list.some((s) => s.url === url)) throw bad('该源地址已存在', 409, 'ESOURCE_DUP');
        const src = {
          id: 'src-' + crypto.randomBytes(4).toString('hex'),
          name: String(body.name || '').trim().slice(0, 80) || new URL(url).hostname,
          url,
          enabled: body.enabled !== false,
          priority: Math.max(0, Math.min(100, Number(body.priority ?? 10) || 10)),
          internal,
          apps: [], lastSyncAt: 0, lastError: '', updatedAt: Date.now(),
        };
        const synced = src.enabled ? await syncSource(src) : { ok: false, error: null };
        list.push(src);
        ctx.store.set('appSources', list);
        ctx.audit('应用源新增', `${src.name} · ${src.url}${synced.ok ? ' · ' + src.apps.length + ' 个应用' : ' · 首次同步失败'}`, { root: true, after: { sourceId: src.id, url: src.url, internal } });
        ctx.json(res, { ok: true, source: sourceView(src), synced: synced.ok, warn: synced.ok ? '' : src.lastError });
      },
    },
    {
      method: 'PUT', path: '/api/apps/sources/:id',
      handler: async (req, res, p, { session }) => {
        const body = await ctx.readJson(req);
        const list = sourceList(ctx);
        const src = list.find((s) => s.id === p.id);
        if (!src) throw bad('应用源不存在', 404, 'ESOURCE_NOTFOUND');
        const nextUrl = body.url !== undefined ? String(body.url) : src.url;
        const nextInternal = body.internal !== undefined ? body.internal === true : src.internal;
        if (body.url !== undefined || body.internal !== undefined) {
          await validateSourceUrl(nextUrl, nextInternal);
          if (nextUrl !== src.url) { src.apps = []; src.lastError = ''; }
          src.url = nextUrl;
        }
        if (body.name !== undefined) src.name = String(body.name).trim().slice(0, 80) || src.name;
        if (body.priority !== undefined) src.priority = Math.max(0, Math.min(100, Number(body.priority) || 0));
        src.internal = nextInternal;
        if (body.enabled !== undefined) src.enabled = body.enabled === true;
        src.updatedAt = Date.now();
        let synced = { ok: false, error: null };
        if (body.sync === true && src.enabled) synced = await syncSource(src);
        ctx.store.set('appSources', list);
        ctx.audit('应用源更新', `${src.name} · ${src.enabled ? '启用' : '停用'}${synced.ok ? ' · 已同步' : ''}`, { root: true, after: { sourceId: src.id, enabled: src.enabled, priority: src.priority } });
        ctx.json(res, { ok: true, source: sourceView(src), synced: synced.ok, warn: synced.ok ? '' : src.lastError });
      },
    },
    {
      method: 'DELETE', path: '/api/apps/sources/:id',
      handler: async (req, res, p, { session }) => {
        const list = sourceList(ctx);
        const src = list.find((s) => s.id === p.id);
        if (!src) throw bad('应用源不存在', 404, 'ESOURCE_NOTFOUND');
        ctx.store.set('appSources', list.filter((s) => s.id !== p.id));
        ctx.audit('应用源删除', `${src.name} · ${src.url}`, { root: true, before: { sourceId: src.id, url: src.url } });
        ctx.json(res, { ok: true, id: p.id });
      },
    },
    {
      method: 'POST', path: '/api/apps/sources/:id/sync',
      handler: async (req, res, p) => {
        const list = sourceList(ctx);
        const src = list.find((s) => s.id === p.id);
        if (!src) throw bad('应用源不存在', 404, 'ESOURCE_NOTFOUND');
        const synced = await syncSource(src);
        ctx.store.set('appSources', list);
        ctx.audit('应用源同步', `${src.name} · ${synced.ok ? src.apps.length + ' 个应用' : '失败：' + src.lastError}`, { root: true, result: synced.ok ? 'ok' : 'fail' });
        ctx.json(res, { ok: true, source: sourceView(src), synced: synced.ok, warn: synced.ok ? '' : src.lastError });
      },
    },
    {
      method: 'GET', path: '/api/apps/fpk',
      handler: async (req, res) => {
        const items = fpkList(ctx).map((x) => ({ ...x, file: undefined }));
        ctx.json(res, { ok: true, items, dir: fpkDir });
      },
    },
    {
      method: 'PUT', path: '/api/apps/fpk/upload',
      handler: async (req, res, _p, { qs, session }) => {
        if (!uploadDir) throw bad('数据目录未配置，无法接收 FPK', 500, 'EDATA_DIR');
        const rawName = String(qs.get('name') || '').trim();
        const name = path.basename(rawName);
        if (!name || name.length > 200 || !/\.fpk$/i.test(name)) throw bad('只接受 .fpk 文件', 400, 'EFPK_NAME');
        if (typeof fs.statfsSync === 'function') {
          try {
            const st = fs.statfsSync(uploadDir);
            if (st.bavail * st.bsize < MAX_FPK * 0.2) throw bad('数据目录可用空间不足 200 MB，已拒绝上传', 507, 'EDISK_FULL');
          } catch (e) { if (e.status) throw e; }
        }
        const id = 'fpk-' + crypto.randomBytes(5).toString('hex');
        const tmp = path.join(uploadDir, `${id}.part`);
        let size;
        try { size = await pipeToFile(req, tmp, MAX_FPK); }
        catch (e) { fs.rmSync(tmp, { force: true }); throw bad('上传失败：' + e.message, 400, 'EFPK_UPLOAD'); }
        if (size > MAX_FPK) { fs.rmSync(tmp, { force: true }); throw bad('FPK 超过 1 GB 上限', 413, 'EFPK_LIMIT'); }
        const file = path.join(uploadDir, `${id}.fpk`);
        fs.renameSync(tmp, file);
        let inspect;
        try { inspect = await inspectFpk(file, name); }
        catch (e) {
          const rec = { id, name, file, size, at: Date.now(), status: 'invalid', error: e.message, code: e.code || 'EFPK_INSPECT', sha256: '' };
          const list = trimFpkRecords([rec, ...fpkList(ctx)]); ctx.store.set('fpkUploads', list);
          ctx.audit('FPK 上传预检失败', `${name} · ${e.message}`, { root: true, result: 'fail' });
          throw Object.assign(e, { fpkId: id });
        }
        const rec = { id, name, file, size, sha256: inspect.sha256, at: Date.now(), status: 'ready', inspect };
        let list = fpkList(ctx); list.unshift(rec);
        list = trimFpkRecords(list);
        ctx.store.set('fpkUploads', list);
        ctx.audit('FPK 上传预检', `${inspect.displayName || inspect.appname} ${inspect.version || ''} · ${name} · ${inspect.sha256.slice(0, 12)}`, { root: true, after: { fpkId: id, sha256: inspect.sha256, appname: inspect.appname, version: inspect.version } });
        ctx.json(res, { ok: true, item: { ...rec, file: undefined } });
      },
    },
    {
      method: 'POST', path: '/api/apps/fpk/:id/install',
      handler: async (req, res, p, { session }) => {
        const body = await ctx.readJson(req);
        if (String(body.confirm || '') !== 'INSTALL') throw bad('安装确认词必须是 INSTALL', 400, 'EPERM');
        const list = fpkList(ctx);
        const rec = list.find((x) => x.id === p.id);
        if (!rec) throw bad('FPK 记录不存在', 404, 'EFPK_NOTFOUND');
        if (rec.status === 'invalid') throw bad(rec.error || 'FPK 预检未通过，禁止安装', 400, 'EFPK_INVALID');
        if (!fs.existsSync(rec.file)) throw bad('FPK 文件已不存在，请重新上传', 409, 'EFPK_MISSING');
        const sha = await sha256File(rec.file);
        if (sha !== rec.sha256) throw bad('FPK 文件 hash 已变化，请重新上传预检', 409, 'EFPK_CHANGED');
        const caps = await ctx.caps();
        if (!caps.appcenter) throw bad('fnOS 应用中心 CLI 不可用，无法自动安装；请用 fnOS 应用中心手动安装该 FPK', 503, 'EAPPCENTER_UNAVAILABLE');
        const cli = typeof caps.appcenter === 'object' && caps.appcenter.bin ? caps.appcenter.bin : 'appcenter-cli';
        let run;
        try {
          run = await runCommand(cli, ['install-fpk', rec.file, '-v', '1'], { timeout: 10 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
        } catch (e) {
          run = { ok: false, code: -1, stdout: '', stderr: `${cli} 不可用：${e.message}` };
        }
        const tail = String((run.stderr || '') + '\n' + (run.stdout || '')).trim().slice(-4000);
        if (!run.ok) {
          const unavailable = /命令不存在|ENOENT|not found|no such file/i.test(tail) || run.code === -1;
          rec.status = unavailable ? 'unavailable' : 'failed';
          rec.lastError = tail || 'appcenter-cli 安装失败';
          rec.installLog = tail;
          ctx.store.set('fpkUploads', list);
          ctx.audit('FPK 安装失败', `${rec.name} · ${rec.lastError.slice(0, 160)}`, { root: true, result: 'fail', after: { fpkId: rec.id, sha256: rec.sha256 } });
          throw bad(unavailable ? 'appcenter-cli 不可用，无法自动安装；请用 fnOS 应用中心手动安装该 FPK' : 'appcenter-cli 安装失败：' + rec.lastError.slice(0, 300), unavailable ? 503 : 502, unavailable ? 'EAPPCENTER_UNAVAILABLE' : 'EAPPCENTER_INSTALL_FAILED');
        }
        rec.status = 'installed';
        rec.installedAt = Date.now();
        rec.installLog = tail;
        rec.lastError = '';
        ctx.store.set('fpkUploads', list);
        ctx.audit('FPK 安装', `${rec.inspect?.displayName || rec.inspect?.appname} ${rec.inspect?.version || ''} · ${rec.name}`, { root: true, after: { fpkId: rec.id, sha256: rec.sha256, output: tail.slice(-500) } });
        ctx.json(res, { ok: true, item: { ...rec, file: undefined }, output: tail });
      },
    },
    {
      method: 'DELETE', path: '/api/apps/fpk/:id',
      handler: async (req, res, p) => {
        const list = fpkList(ctx);
        const rec = list.find((x) => x.id === p.id);
        if (!rec) throw bad('FPK 记录不存在', 404, 'EFPK_NOTFOUND');
        try { fs.rmSync(rec.file, { force: true }); } catch {}
        ctx.store.set('fpkUploads', list.filter((x) => x.id !== p.id));
        ctx.audit('FPK 删除', `${rec.name} · ${rec.sha256?.slice(0, 12) || ''}`, { root: true, before: { fpkId: rec.id } });
        ctx.json(res, { ok: true, id: p.id });
      },
    },
  ];
}
