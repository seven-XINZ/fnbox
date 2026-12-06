import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

/* ---------------- 通用 ---------------- */

export function sh(cmd, args = [], opts = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        timeout: opts.timeout || 15000,
        maxBuffer: 16 * 1024 * 1024,
        env: process.env,
        cwd: opts.cwd,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || (err && err.message) || ''),
        });
      }
    );
  });
}

export function which(cmd) {
  const paths = (process.env.PATH || '/usr/local/bin:/usr/bin:/bin').split(':');
  for (const dir of paths) {
    const p = path.join(dir, cmd);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

export function bytes(n) {
  if (!Number.isFinite(n) || n < 0) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(v >= 10 ? 1 : 2)} ${u[i]}`;
}

export function pct(used, total) {
  if (!total) return 0;
  return Math.round((used / total) * 1000) / 10;
}

export function duration(sec) {
  sec = Math.floor(sec);
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分`;
}

export function uid(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

export function parseSize(s) {
  const m = String(s || '').trim().match(/^([\d.]+)\s*([KMGT]?)B?$/i);
  if (!m) return NaN;
  const mult = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
  return parseFloat(m[1]) * (mult[m[2].toUpperCase()] || 1);
}

/* ---------------- 路径沙箱 ---------------- */

/** 把 vol1/1001/docs 这类 fnOS 风格路径转成绝对路径 */
export function toAbs(p) {
  let s = String(p || '').trim();
  if (!s) return '/';
  if (/^vol\d+/i.test(s)) s = '/' + s;
  return path.resolve(s);
}

/** 规范化授权目录列表 */
export function normalizeRoots(list) {
  const out = [];
  for (const r of list) {
    const v = String(r || '').trim();
    if (!v) continue;
    try {
      const abs = toAbs(v);
      if (!out.includes(abs)) out.push(abs);
    } catch {}
  }
  return out;
}

/** 解析路径并校验是否在授权范围内 */
export function resolveInside(input, roots) {
  const abs = toAbs(input);
  const rootSet = roots.map((r) => path.resolve(r));
  const hit = rootSet.some(
    (r) => abs === r || abs.startsWith(r.endsWith('/') ? r : r + path.sep)
  );
  if (!hit) {
    const err = new Error('路径不在授权目录范围内');
    err.status = 403;
    err.code = 'EPERM';
    throw err;
  }
  return abs;
}

/** 自动发现可读的 /vol* 目录（未配置授权目录时的兜底） */
export function autoRoots() {
  const roots = [];
  try {
    for (const name of fs.readdirSync('/')) {
      if (!/^vol\d+$/.test(name)) continue;
      const p = '/' + name;
      try {
        fs.accessSync(p, fs.constants.R_OK);
        roots.push(p);
      } catch {}
    }
  } catch {}
  return roots;
}

/* ---------------- 文件 ---------------- */

export function statSafe(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

export async function listDir(dir) {
  const items = await fsp.readdir(dir, { withFileTypes: true });
  const out = [];
  for (const it of items) {
    if (it.name.startsWith('.') && it.name !== '.') continue;
    const full = path.join(dir, it.name);
    let st = null;
    try {
      st = await fsp.lstat(full);
    } catch {
      continue;
    }
    out.push({
      name: it.name,
      dir: it.isDirectory(),
      link: it.isSymbolicLink(),
      size: it.isDirectory() ? 0 : st.size,
      mtime: st.mtimeMs,
      mode: st.mode,
    });
  }
  out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'zh') : a.dir ? -1 : 1));
  return out;
}

export async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

export async function atomicWrite(file, content, mode) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, content, mode ? { mode } : undefined);
  await fsp.rename(tmp, file);
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

export function tailFile(file, lines = 200) {
  try {
    const st = fs.statSync(file);
    const size = st.size;
    const readLen = Math.min(size, 256 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, size - readLen);
    fs.closeSync(fd);
    const text = buf.toString('utf8');
    const arr = text.split('\n');
    if (arr.length > lines) arr.splice(0, arr.length - lines);
    return arr.join('\n');
  } catch (e) {
    return '';
  }
}

export function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function nowIso() {
  return new Date().toISOString();
}

export function hostname() {
  return os.hostname();
}
