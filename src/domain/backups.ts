import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from '../config.js';
import { dataPath, readJson, writeJson, audit } from '../core/store.js';

export interface BackupRecord { id: string; name: string; at: string; path: string; bytes: number; files: number; status: 'success'|'failed'; error?: string }
const FILE = dataPath('backups.json');

export function listBackups(): BackupRecord[] { return readJson<BackupRecord[]>(FILE, []); }

export function createBackup(name = '', actor = 'system'): BackupRecord {
  const at = new Date().toISOString();
  const id = `BK-${at.replace(/[-:TZ.]/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex')}`;
  const dest = path.join(DATA_DIR, 'backups', id);
  let files = 0; let bytes = 0;
  try {
    fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
    const walk = (dir: string, base: string): void => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.name.startsWith('.') || ent.name === 'backups') continue;
        const src = path.join(dir, ent.name); const rel = path.join(base, ent.name);
        if (ent.isDirectory()) { walk(src, rel); continue; }
        if (!/\.(json|jsonl)$/.test(ent.name)) continue;
        fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true, mode: 0o700 });
        fs.copyFileSync(src, path.join(dest, rel)); files += 1; bytes += fs.statSync(src).size;
      }
    };
    walk(DATA_DIR, '');
    const record: BackupRecord = { id, name: name || '配置备份', at, path: dest, bytes, files, status: 'success' };
    const list = listBackups(); list.push(record); writeJson(FILE, list.slice(-100));
    audit(actor, 'backup.create', id, { files, bytes });
    return record;
  } catch (e) {
    const record: BackupRecord = { id, name: name || '配置备份', at, path: dest, bytes, files, status: 'failed', error: e instanceof Error ? e.message : '备份失败' };
    const list = listBackups(); list.push(record); writeJson(FILE, list.slice(-100));
    return record;
  }
}

export function verifyBackup(id: string, actor = 'system'): { id: string; result: 'pass'|'fail'; detail: string; at: string } {
  const rec = listBackups().find((x) => x.id === id);
  if (!rec) throw new Error('备份不存在');
  let detail = ''; let pass = false;
  try {
    const files = fs.readdirSync(rec.path).filter((x) => x.endsWith('.json') || x.endsWith('.jsonl'));
    const sample = files.find((x) => x === 'settings.json') ?? files[0];
    if (sample) {
      const text = fs.readFileSync(path.join(rec.path, sample), 'utf8');
      if (sample.endsWith('.json')) JSON.parse(text); else text.split('\n').filter(Boolean).forEach((line) => JSON.parse(line));
      pass = true; detail = `可读 ${files.length} 个文件，抽样 ${sample} 校验通过`;
    } else detail = '备份目录中没有可校验文件';
  } catch (e) { detail = e instanceof Error ? e.message : '校验失败'; }
  const row = { id: `VR-${Date.now().toString(36)}`, backupId: id, target: rec.name, result: pass ? 'pass' as const : 'fail' as const, detail, at: new Date().toISOString() };
  const list = readJson<Array<Record<string, unknown>>>(dataPath('verifications.json'), []); list.push(row); writeJson(dataPath('verifications.json'), list.slice(-100));
  audit(actor, 'backup.verify', id, { result: row.result });
  return row;
}
