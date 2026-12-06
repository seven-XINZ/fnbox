import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';

/** 服务/端口、备份 manifest、通知与健康趋势的后端能力，零依赖。 */

export const SERVICE_WHITELIST = ['fnbox', 'docker', 'nginx', 'smbd', 'nmbd', 'fnos-media'];

export function portMatrix() {
  return new Promise((resolve) => {
    execFile('ss', ['-lntup'], { timeout: 8000 }, (err, stdout) => {
      if (err) return resolve({ ok: false, error: err.message, list: [] });
      const list = [];
      for (const line of String(stdout).split('\n').slice(1)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 5) continue;
        const local = cols[3] || '';
        const idx = local.lastIndexOf(':');
        const port = Number(local.slice(idx + 1));
        if (!Number.isInteger(port)) continue;
        list.push({ proto: cols[0], local, port, process: cols[5] || '', raw: line.trim() });
      }
      resolve({ ok: true, list, port: 8621 });
    });
  });
}

/* ------------------------------ 备份 v2 ------------------------------ */

function hashFile(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function walkFiles(root, base = root, out = [], limit = 20000) {
  if (out.length >= limit) return out;
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '.cache') continue;
    const p = path.join(root, ent.name);
    if (ent.isDirectory()) walkFiles(p, base, out, limit);
    else if (ent.isFile()) out.push({ abs: p, rel: path.relative(base, p), size: fs.statSync(p).size });
  }
  return out;
}

export function backupParts(ctx, mediaRoot = '') {
  const parts = {
    config: ctx.etcDir,
    data: ctx.dataDir,
    'media-meta': mediaRoot ? path.join(mediaRoot, '.fnbox-meta') : '',
    deploy: fs.existsSync(path.join(ctx.dataDir, 'stacks')) ? path.join(ctx.dataDir, 'stacks') : '',
  };
    return parts;
}

export function createBackup(ctx, dest, selected = [], mediaRoot = '') {
  const parts = backupParts(ctx, mediaRoot);
  const picked = (selected.length ? selected : Object.keys(parts)).filter((k) => parts[k] && fs.existsSync(parts[k]));
  if (!picked.length) throw Object.assign(new Error('没有可备份的目录'), { status: 400, code: 'ENOTFOUND' });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(dest, `fnbox-backup-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (const key of picked) {
    const src = parts[key];
    for (const f of walkFiles(src)) {
      const rel = path.join(key, f.rel);
      const target = path.join(dir, 'payload', rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(f.abs, target);
      files.push({ part: key, rel, size: f.size, sha256: hashFile(target) });
    }
  }
  const manifest = { version: '1.8.0', createdAt: Date.now(), parts: picked, files, totalBytes: files.reduce((n, f) => n + f.size, 0), hashAlgorithm: 'sha256' };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  // 自动快照保留 5
  const snapshots = fs.readdirSync(dest).filter((x) => /^fnbox-backup-/.test(x)).sort();
  while (snapshots.length > 5) {
    const old = snapshots.shift();
    fs.rmSync(path.join(dest, old), { recursive: true, force: true });
  }
  return { dir, manifest: { ...manifest, files: files.length }, fileCount: files.length, totalBytes: manifest.totalBytes };
}

export function verifyBackup(dir, selected = []) {
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw Object.assign(new Error('备份缺少 manifest.json'), { status: 400, code: 'EBACKUPINVALID' });
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { throw Object.assign(new Error('manifest.json 无法解析'), { status: 400, code: 'EBACKUPINVALID' }); }
  if (!Array.isArray(manifest.files)) throw Object.assign(new Error('manifest 缺少文件哈希'), { status: 400, code: 'EBACKUPINVALID' });
  const wanted = new Set((selected.length ? selected : manifest.files.map((f) => f.part)).map(String));
  const files = manifest.files.filter((f) => wanted.has(f.part));
  const mismatch = [];
  const missing = [];
  for (const f of files) {
    const p = path.join(dir, 'payload', f.rel);
    if (!fs.existsSync(p)) { missing.push(f.rel); continue; }
    if (hashFile(p) !== f.sha256) mismatch.push(f.rel);
  }
  return { ok: !mismatch.length && !missing.length, code: mismatch.length || missing.length ? 'EBACKUPINVALID' : '', manifest: { parts: manifest.parts, files: files.length, createdAt: manifest.createdAt }, missing, mismatch };
}

/* ------------------------------ 计划任务补跑 ------------------------------ */

export function dueCatchUp(tasks, now = Date.now()) {
  return tasks.filter((t) => t.enabled && t.nextAt && t.nextAt <= now - 60000);
}

/* ------------------------------ 通知 ------------------------------ */

const TEMPLATE_VARS = ['title', 'level', 'summary', 'target', 'time', 'url'];
export function renderNotify(template, vars = {}) {
  const bad = [...String(template || '').matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)].map((m) => m[1]).filter((k) => !TEMPLATE_VARS.includes(k));
  if (bad.length) throw Object.assign(new Error('模板包含白名单外变量：' + bad.join(', ')), { status: 400, code: 'EPERM' });
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, k) => String(vars[k] ?? ''));
}

const recent = new Map();
export function mergeNotify(event, windowMs = 300000) {
  const key = String(event.key || event.title || 'default');
  const prev = recent.get(key);
  if (prev && Date.now() - prev.at < windowMs) {
    prev.count += 1; prev.event = event;
    return { merged: true, count: prev.count };
  }
  recent.set(key, { at: Date.now(), count: 1, event });
  return { merged: false, count: 1 };
}

export function httpSend(url, payload, { timeout = 6000 } = {}) {
  return new Promise((resolve) => {
    let u; try { u = new URL(url); } catch { resolve({ ok: false, status: 0, error: 'URL 无效' }); return; }
    const lib = u.protocol === 'https:' ? https : http;
    const body = JSON.stringify(payload);
    const req = lib.request(u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, timeout }, (res) => {
      let out = ''; res.on('data', (d) => (out += d.toString())); res.on('end', () => resolve({ ok: res.statusCode < 400, status: res.statusCode, body: out.slice(0, 1000) }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, error: '超时' }); });
    req.on('error', (e) => resolve({ ok: false, status: 0, error: e.message }));
    req.write(body); req.end();
  });
}

export function healthTrend(samples = [], current = {}) {
  const out = [...samples, { at: Date.now(), ...current }].slice(-288);
  let prev = null;
  let trend = 'flat';
  if (prevSample(out, 5)) {
    const old = prevSample(out, 5);
    const delta = Number(current.rss || 0) - Number(old.rss || 0);
    trend = delta > 0.05 * Number(old.rss || 1) ? 'up' : delta < 0 ? 'down' : 'flat';
  }
  return { samples: out, trend, unhandledRejection: Number(current.unhandledRejection || 0) };
}
function prevSample(list, back) { return list.length > back ? list[list.length - 1 - back] : null; }
