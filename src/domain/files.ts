import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.js';
import { dataPath, readJson, writeJson, audit } from '../core/store.js';
import { safePath, movePath } from '../core/fs-safe.js';

export interface TrashEntry { id: string; original: string; trash: string; name: string; type: 'file'|'dir'; at: string; actor: string }
const FILE = dataPath('trash.json');
const TRASH_DIR = path.join(DATA_DIR, 'trash');

export function listTrash(): TrashEntry[] { return readJson<TrashEntry[]>(FILE, []).slice().reverse(); }

export function moveToTrash(target: string, actor: string): TrashEntry {
  const src = safePath(target);
  const st = fs.statSync(src);
  const id = `F-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  fs.mkdirSync(TRASH_DIR, { recursive: true, mode: 0o700 });
  const trash = path.join(TRASH_DIR, id);
  movePath(src, trash);
  const row: TrashEntry = { id, original: src, trash, name: path.basename(src), type: st.isDirectory() ? 'dir' : 'file', at: new Date().toISOString(), actor };
  const list = readJson<TrashEntry[]>(FILE, []); list.push(row); writeJson(FILE, list.slice(-500));
  audit(actor, 'file.trash', src, { id });
  return row;
}

export function restoreTrash(id: string, actor: string): TrashEntry {
  const list = readJson<TrashEntry[]>(FILE, []);
  const row = list.find((x) => x.id === id);
  if (!row) throw new Error('回收站条目不存在');
  if (fs.existsSync(row.original)) throw new Error('原路径已存在，先改名或清理');
  fs.mkdirSync(path.dirname(row.original), { recursive: true });
  movePath(row.trash, row.original);
  writeJson(FILE, list.filter((x) => x.id !== id));
  audit(actor, 'file.restore', row.original, { id });
  return row;
}

export function purgeTrash(id: string, actor: string): TrashEntry {
  const list = readJson<TrashEntry[]>(FILE, []);
  const row = list.find((x) => x.id === id);
  if (!row) throw new Error('回收站条目不存在');
  fs.rmSync(row.trash, { recursive: true, force: true });
  writeJson(FILE, list.filter((x) => x.id !== id));
  audit(actor, 'file.purge', row.original, { id });
  return row;
}
