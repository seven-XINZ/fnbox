import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ALLOWED_ROOTS } from '../config.js';
import { AppError } from './errors.js';

function within(p: string, root: string): boolean {
  const rel = path.relative(root, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function safePath(input: string, mustExist = true): string {
  if (!input || input.includes('\0') || input.includes('..') || !path.isAbsolute(input)) {
    throw new AppError('FNBOX_BAD_REQUEST', '路径不合法', '只允许应用目录或已授权目录内的绝对路径');
  }
  const abs = path.resolve(input);
  let real: string;
  try { real = fs.realpathSync(abs); } catch {
    if (mustExist) throw new AppError('FNBOX_NOT_FOUND', '路径不存在', '刷新目录后重试');
    const parent = fs.realpathSync(path.dirname(abs));
    real = path.join(parent, path.basename(abs));
  }
  const roots = ALLOWED_ROOTS.map((r) => { try { return fs.realpathSync(r); } catch { return path.resolve(r); } });
  if (!roots.some((r) => within(real, r))) throw new AppError('FNBOX_FORBIDDEN', '路径越界', '只能访问应用目录或飞牛已授权的目录');
  return real;
}

export function listDir(input: string): Array<Record<string, unknown>> {
  const dir = safePath(input);
  const st = fs.statSync(dir);
  if (!st.isDirectory()) throw new AppError('FNBOX_BAD_REQUEST', '不是目录', '选择目录后重试');
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500).map((e) => {
    const full = path.join(dir, e.name);
    let size = 0; let mtime = '';
    try { const s = fs.lstatSync(full); size = s.size; mtime = s.mtime.toISOString(); } catch { /* link */ }
    return { name: e.name, path: full, type: e.isDirectory() ? 'dir' : e.isSymbolicLink() ? 'link' : 'file', size, mtime };
  });
}

function fsyncTree(target: string): void {
  const st = fs.statSync(target);
  if (st.isDirectory()) {
    for (const ent of fs.readdirSync(target, { withFileTypes: true })) fsyncTree(path.join(target, ent.name));
  }
  const fd = fs.openSync(target, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function copyTree(src: string, dst: string): void {
  fs.cpSync(src, dst, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, dereference: false });
  fsyncTree(dst);
}

/** Same-volume rename when possible; otherwise copy to a temp path on the destination volume, fsync, then rename. */
export function movePath(src: string, dst: string): void {
  const s = fs.lstatSync(src);
  const parent = path.dirname(dst);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const p = fs.statSync(parent);
  if (s.dev === p.dev) {
    fs.renameSync(src, dst);
    return;
  }
  const tmp = path.join(parent, `.fnbox-move-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    copyTree(src, tmp);
    fs.renameSync(tmp, dst);
    fs.rmSync(src, { recursive: true, force: true });
  } catch (e) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
    throw new AppError('FNBOX_INTERNAL', '跨卷移动失败', e instanceof Error ? e.message : '复制或回滚失败');
  }
}

export function copyPath(src: string, dst: string): void {
  if (path.dirname(src) === path.dirname(dst) && path.basename(src) === path.basename(dst)) {
    throw new AppError('FNBOX_BAD_REQUEST', '源路径与目标路径相同', '选择不同目标');
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
  copyTree(src, dst);
}
