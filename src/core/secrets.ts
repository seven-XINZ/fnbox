import crypto from 'node:crypto';
import fs from 'node:fs';
import { dataPath } from './store.js';

const KEY_FILE = () => dataPath('secrets.key');

function key(): Buffer {
  try {
    const b = Buffer.from(fs.readFileSync(KEY_FILE(), 'utf8').trim(), 'base64');
    if (b.length === 32) return b;
  } catch { /* create below */ }
  const b = crypto.randomBytes(32);
  const tmp = `${KEY_FILE()}.${process.pid}.tmp`;
  fs.mkdirSync(dataPath(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(tmp, b.toString('base64') + '\n', { mode: 0o600 });
  fs.renameSync(tmp, KEY_FILE());
  fs.chmodSync(KEY_FILE(), 0o600);
  return b;
}

/** AES-256-GCM；返回 v1:iv:tag:cipher 四段，密钥与密文都只落应用数据目录。 */
export function seal(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${body.toString('base64url')}`;
}

export function openSealed(value: string): string {
  const [v, iv, tag, body] = String(value ?? '').split(':');
  if (v !== 'v1' || !iv || !tag || !body) throw new Error('加密数据格式不正确');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
}

export function mask(value: string, keep = 4): string {
  const s = String(value ?? '');
  if (!s) return '';
  if (s.length <= keep) return '****';
  return `${s.slice(0, keep)}••••${s.slice(-Math.min(4, keep))}`;
}
