import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { start as startCommand, killTree } from './exec.js';
import { dockerBin, ps as dockerPs } from './dockercli.js';

/** FnBox 自建栈的 compose 文件是唯一真源；只允许操作 data/stacks 下的文件。 */
export function stackFile(ctx, id) {
  const raw = String(id || '');
  const safe = raw.replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!safe || safe !== raw || safe === '.' || safe === '..') throw Object.assign(new Error('栈 id 无效'), { status: 400, code: 'EPERM' });
  const deploy = (ctx.store.get('deploy') || []).find((d) => d.id === safe);
  const key = String(deploy?.appId || safe).replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!key || key === '.' || key === '..') throw Object.assign(new Error('栈目录无效'), { status: 400, code: 'EPERM' });
  const dir = path.join(ctx.dataDir, 'stacks', key);
  const file = path.join(dir, 'docker-compose.yml');
  if (!fs.existsSync(file)) throw Object.assign(new Error('不是 FnBox 管理的栈，或 compose 不存在'), { status: 404, code: 'ENOTFOUND' });
  return { dir, file };
}

export function stacksRoot(ctx) {
  return path.join(ctx.dataDir, 'stacks');
}

/** FnBox 可读写编排栈：部署记录 + data/stacks 下手工新建的目录。 */
export function managedStacks(ctx) {
  const list = ctx.store.get('deploy') || [];
  const out = [];
  const seen = new Set();
  for (const d of list) {
    const appId = String(d.appId || '');
    const file = path.join(stacksRoot(ctx), appId, 'docker-compose.yml');
    const exists = fs.existsSync(file);
    let sha = '';
    if (exists) sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
    seen.add(appId);
    out.push({ id: d.id, appId, name: d.name, dir: d.dir || path.dirname(file), file, exists, sha, status: d.status, source: 'deploy', imageSource: d.imageSource || 'official' });
  }
  let dirs = [];
  try { dirs = fs.readdirSync(stacksRoot(ctx), { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name); } catch {}
  for (const appId of dirs) {
    if (seen.has(appId)) continue;
    const file = path.join(stacksRoot(ctx), appId, 'docker-compose.yml');
    if (!fs.existsSync(file)) continue;
    const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
    out.push({ id: appId, appId, name: appId, dir: path.dirname(file), file, exists: true, sha, status: 'draft', source: 'manual', imageSource: 'official' });
  }
  return out;
}

function validateStackName(v) {
  const name = String(v || '').trim();
  if (!/^[a-z0-9][a-z0-9_-]{1,30}$/.test(name)) {
    throw Object.assign(new Error('编排名称需为 2–31 位小写字母、数字、下划线或短横线'), { status: 400, code: 'EINVALID' });
  }
  return name;
}

function validateComposeText(compose) {
  const text = String(compose || '');
  if (!text.trim()) throw Object.assign(new Error('Compose 不能为空'), { status: 400, code: 'EINVALID' });
  if (Buffer.byteLength(text, 'utf8') > 200 * 1024) throw Object.assign(new Error('Compose 超过 200KB 上限'), { status: 400, code: 'ETOOLARGE' });
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw Object.assign(new Error('Compose 含控制字符'), { status: 400, code: 'EINVALID' });
  if (!/^services:\s*$/m.test(text)) throw Object.assign(new Error('Compose 必须包含顶层 services:'), { status: 400, code: 'ECOMPOSEINVALID' });
  return text.endsWith('\n') ? text : text + '\n';
}

async function verifyComposeFile(file, dir) {
  const bin = await dockerBin().catch(() => null);
  if (!bin) return { verified: false, reason: 'Docker 不可用，已跳过 docker compose config 校验' };
  await compose(null, file, ['config', '-q'], dir);
  return { verified: true, reason: '' };
}

/** 保存已存在栈：先校验 compose 语法，再备份并原子替换。 */
export async function writeStackCompose(ctx, id, composeText) {
  const { dir, file } = stackFile(ctx, id);
  const text = validateComposeText(composeText);
  const tmp = path.join(dir, `.docker-compose.yml.tmp-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  try {
    await verifyComposeFile(tmp, dir);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw Object.assign(new Error('Compose 校验未通过：' + String(e.message || e).slice(0, 800)), { status: 400, code: 'ECOMPOSEINVALID' });
  }
  const current = readCompose(file);
  const backup = `${file}.${Date.now()}.bak`;
  fs.copyFileSync(file, backup);
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch {}; throw e; }
  return { text, current, backup, bytes: Buffer.byteLength(text, 'utf8') };
}

/** 新建 FnBox 管理栈；先写临时文件并用 docker compose config 校验，通过后原子落盘。 */
export async function createStack(ctx, body = {}) {
  const name = validateStackName(body.name);
  const text = validateComposeText(body.compose);
  const dir = path.join(stacksRoot(ctx), name);
  const file = path.join(dir, 'docker-compose.yml');
  if (fs.existsSync(file)) throw Object.assign(new Error('同名编排已存在'), { status: 409, code: 'EEXIST' });
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  const tmp = path.join(dir, `.docker-compose.yml.tmp-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  let verified = false;
  let verifyError = '';
  try {
    const vr = await verifyComposeFile(tmp, dir);
    verified = vr.verified;
    verifyError = vr.reason;
  } catch (e) {
    verifyError = String(e.message || e).slice(0, 800);
  }
  if (!verified && !verifyError.startsWith('Docker 不可用')) {
    try { fs.unlinkSync(tmp); } catch {}
    throw Object.assign(new Error('Compose 校验未通过：' + verifyError), { status: 400, code: 'ECOMPOSEINVALID' });
  }
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch {}; throw e; }
  return { ok: true, id: name, name, dir, file, verified, verifyError, bytes: Buffer.byteLength(text, 'utf8') };
}

/** 删除 FnBox 编排：有容器时拒绝；无容器时把整个栈目录移入 .trash，保留可恢复性。 */
export async function removeStack(ctx, id, confirm) {
  if (String(confirm || '') !== 'REMOVE_STACK') throw Object.assign(new Error('删除编排需要确认词 REMOVE_STACK'), { status: 400, code: 'EPERM' });
  const { dir, file } = stackFile(ctx, id);
  const key = path.basename(dir);
  let containers = [];
  try {
    containers = (await dockerPs(true)).filter((c) => c.project === key || c.composeFile === file);
  } catch (e) {
    throw Object.assign(new Error('Docker 不可用，无法确认容器状态，已拒绝删除'), { status: 503, code: 'EDOCKER' });
  }
  if (containers.length) throw Object.assign(new Error(`仍有 ${containers.length} 个容器，请先停止编排再删除`), { status: 409, code: 'EBUSY' });
  const trashRoot = path.join(stacksRoot(ctx), '.trash');
  fs.mkdirSync(trashRoot, { recursive: true, mode: 0o755 });
  const trash = path.join(trashRoot, `${key}-${Date.now()}`);
  fs.renameSync(dir, trash);
  const list = (ctx.store.get('deploy') || []).filter((d) => d.id !== id && d.appId !== key);
  ctx.store.set('deploy', list);
  return { ok: true, id, dir, trash, bytes: fs.existsSync(path.join(trash, 'docker-compose.yml')) ? fs.statSync(path.join(trash, 'docker-compose.yml')).size : 0 };
}

/** 只解析顶层 services 下的服务名，用于日志过滤，不引入 YAML 依赖。 */
export function composeServices(text) {
  const out = [];
  let inServices = false;
  for (const line of String(text || '').split('\n')) {
    if (/^services:\s*$/.test(line)) { inServices = true; continue; }
    if (!inServices) continue;
    if (/^\S/.test(line)) break;
    const m = line.match(/^  ([A-Za-z0-9_.-]+):\s*$/);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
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
