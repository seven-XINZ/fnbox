import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { start as startCommand, killTree } from './exec.js';

/** FnBox 自建栈的 compose 文件是唯一真源；只允许操作 data/stacks 下的文件。 */
export function stackFile(ctx, id) {
  const safe = String(id || '').replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!safe) throw Object.assign(new Error('栈 id 无效'), { status: 400, code: 'EPERM' });
  const dir = path.join(ctx.dataDir, 'stacks', safe);
  const file = path.join(dir, 'docker-compose.yml');
  if (!fs.existsSync(file)) throw Object.assign(new Error('不是 FnBox 管理的栈，或 compose 不存在'), { status: 404, code: 'ENOTFOUND' });
  return { dir, file };
}

export function managedStacks(ctx) {
  const list = ctx.store.get('deploy') || [];
  return list.map((d) => {
    const file = path.join(ctx.dataDir, 'stacks', String(d.appId || ''), 'docker-compose.yml');
    const exists = fs.existsSync(file);
    let sha = '';
    if (exists) sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
    return { id: d.id, appId: d.appId, name: d.name, dir: d.dir, file, exists, sha, status: d.status, imageSource: d.imageSource || 'official' };
  });
}

function norm(text) {
  return String(text || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export function diffCompose(current, desired) {
  const a = norm(current); const b = norm(desired);
  const added = b.filter((l) => !a.includes(l));
  const removed = a.filter((l) => !b.includes(l));
  return { same: !added.length && !removed.length, added: added.slice(0, 200), removed: removed.slice(0, 200) };
}

export function readCompose(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

export function snapshot1panel(ctx, payload) {
  const dir = path.join(ctx.dataDir, 'migrate');
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const safe = {
    at: now,
    sites: Array.isArray(payload.sites) ? payload.sites.slice(0, 500).map((s) => ({ domain: String(s.domain || ''), port: Number(s.port || 0), tls: !!s.tls, upstream: String(s.upstream || '') })) : [],
    certificates: Array.isArray(payload.certificates) ? payload.certificates.slice(0, 500).map((c) => ({ domain: String(c.domain || ''), sha256: /^[a-f0-9]{64}$/i.test(String(c.sha256 || '')) ? String(c.sha256).toLowerCase() : '', notAfter: String(c.notAfter || '') })) : [],
    acmeAccounts: Array.isArray(payload.acmeAccounts) ? payload.acmeAccounts.map((a) => ({ email: String(a.email || ''), note: '账户与 DNS Token 无法导出，申请表重填' })) : [],
    note: '仅快照站点/证书指纹/端口；不含私钥、密码、DNS Token',
  };
  const file = path.join(dir, `1panel-${now}.json`);
  fs.writeFileSync(file, JSON.stringify(safe, null, 2));
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return { file, sha256, snapshot: safe };
}

export async function verifyOnePanel(ctx, { domain, sha256 }) {
  const dir = path.join(ctx.dataDir, 'migrate');
  if (!fs.existsSync(dir)) throw Object.assign(new Error('尚未导出 1Panel 快照'), { status: 404, code: 'ENOTFOUND' });
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('1panel-') && f.endsWith('.json')).sort().reverse();
  for (const f of files) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const hit = (data.certificates || []).find((c) => c.domain === domain);
    if (hit) {
      if (!sha256 || !/^[a-f0-9]{64}$/i.test(String(sha256))) throw Object.assign(new Error('证书指纹必须是 sha256 hex'), { status: 400, code: 'EIMAGEINVALID' });
      return { ok: hit.sha256 === String(sha256).toLowerCase(), old: hit.sha256, current: String(sha256).toLowerCase(), file: f };
    }
  }
  throw Object.assign(new Error('快照中没有该域名'), { status: 404, code: 'ENOTFOUND' });
}

/** 执行 compose 子命令，返回输出；调用方负责超时与取消。 */
export function compose(ctx, file, args, cwd, signal) {
  return new Promise((resolve, reject) => {
    const child = startCommand('docker', ['compose', '-f', file, ...args], { cwd, env: process.env });
    let out = '';
    const timer = setTimeout(() => { try { killTree(child); } catch {}; reject(Object.assign(new Error('compose 超时'), { code: 'ETIMEDOUT' })); }, 120000);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const onAbort = () => { try { killTree(child); } catch {}; clearTimeout(timer); reject(Object.assign(new Error('已取消'), { code: 'EJOBCANCELED' })); };
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(Object.assign(new Error(out.slice(-1200) || ('compose exit ' + code)), { code: 'EPERM' })); });
  });
}
