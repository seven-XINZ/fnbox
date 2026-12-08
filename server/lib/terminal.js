/**
 * fnbox 受控终端：固定 shell、无任意命令参数、仅 admin。
 * 优先用 `script` 分配 PTY；没有 script 时降级为 bash/sh 管道。
 * 输出保留 ANSI 原始字节，前端自行渲染；服务端只做长度裁剪。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { which } from './util.js';
import { rootEnabled, rootDisabledError } from './privilege.js';

const MAX_SESSIONS = 4;
const MAX_PER_OWNER = 2;
const MAX_BYTES = 256 * 1024;
const IDLE_MS = 30 * 60 * 1000;
const sessions = new Map();
let seqGlobal = 0;

function shellSpec(ctx) {
  const bash = ctx.which('bash') || which('bash');
  const sh = ctx.which('sh') || which('sh') || '/bin/sh';
  const script = ctx.which('script') || which('script');
  const shell = bash || sh;
  const shellName = path.basename(shell);
  if (script) {
    const cmd = shellName === 'bash' ? `${shell} --noprofile --norc -i` : `${shell} -i`;
    return { bin: script, args: ['-q', '-f', '-c', cmd, '/dev/null'], shell };
  }
  return { bin: shell, args: shellName === 'bash' ? ['--noprofile', '--norc', '-i'] : ['-i'], shell };
}

function push(session, text) {
  if (!text) return;
  const clean = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!clean) return;
  const item = { seq: ++seqGlobal, at: Date.now(), text: clean };
  session.chunks.push(item);
  session.bytes += Buffer.byteLength(clean, 'utf8');
  while (session.bytes > MAX_BYTES && session.chunks.length > 1) {
    const old = session.chunks.shift();
    session.bytes -= Buffer.byteLength(old.text, 'utf8');
  }
  for (const sse of session.clients) {
    try { sse.send('output', { session: session.id, seq: item.seq, text: clean }); } catch {}
  }
}

function actorMeta(session) {
  return {
    who: session?.token ? `token:${session.tokenName || session.user}` : (session?.user || 'terminal'),
    actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'terminal'),
  };
}

function ownerOf(session) {
  return session?.tokenId ? `token:${session.tokenId}` : (session?.sid || session?.user || 'local');
}

export function create(ctx, session) {
  if (!rootEnabled()) throw rootDisabledError('打开终端');
  const now = Date.now();
  for (const [id, s] of sessions) if (!s.alive && now - s.lastAt > 5 * 60 * 1000) sessions.delete(id);
  const total = [...sessions.values()].filter((s) => s.alive).length;
  if (total >= MAX_SESSIONS) throw Object.assign(new Error('终端会话已达上限（4 个），请先关闭空闲会话'), { status: 409, code: 'ETERMLIMIT' });
  const owner = ownerOf(session);
  const owned = [...sessions.values()].filter((s) => s.alive && s.owner === owner).length;
  if (owned >= MAX_PER_OWNER) throw Object.assign(new Error('当前账号已有 2 个终端会话'), { status: 409, code: 'ETERMLIMIT' });
  const spec = shellSpec(ctx);
  const env = {
    ...process.env,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    FNBOX_TERMINAL: '1',
  };
  const proc = spawn(spec.bin, spec.args, { cwd: process.env.HOME || '/', env, stdio: ['pipe', 'pipe', 'pipe'] });
  const id = 'term_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const rec = { id, owner, pid: proc.pid, shell: path.basename(spec.shell), createdAt: now, lastAt: now, alive: true, chunks: [], bytes: 0, clients: new Set(), proc, exitCode: null };
  proc.stdout?.setEncoding('utf8');
  proc.stderr?.setEncoding('utf8');
  proc.stdout?.on('data', (d) => { rec.lastAt = Date.now(); push(rec, d); });
  proc.stderr?.on('data', (d) => { rec.lastAt = Date.now(); push(rec, d); });
  proc.on('error', (e) => {
    push(rec, `\n[启动终端失败] ${e.message}\n`);
    rec.alive = false;
  });
  proc.on('exit', (code, signal) => {
    if (!rec.alive && rec.exitCode !== null) return;
    rec.alive = false;
    rec.exitCode = code;
    push(rec, `\n[进程已退出${code === null ? '' : ' ' + code}${signal ? ' ' + signal : ''}]\n`);
    for (const sse of rec.clients) { try { sse.send('exit', { session: id, code, signal }); } catch {} }
    rec.clients.clear();
  });
  sessions.set(id, rec);
  ctx.audit('打开终端会话', `${id} · ${rec.shell} · pid ${rec.pid}`, { ...actorMeta(session), danger: true, target: id, after: { shell: rec.shell, pid: rec.pid } });
  return info(rec);
}

function info(rec) {
  return { id: rec.id, shell: rec.shell, pid: rec.pid, alive: rec.alive, createdAt: rec.createdAt, lastAt: rec.lastAt, bytes: rec.bytes, chunks: rec.chunks.length, seq: seqGlobal };
}

export function closeAll(reason = 'root-disabled') {
  let n = 0;
  for (const rec of sessions.values()) {
    if (!rec.alive) continue;
    try { rec.proc.kill('SIGTERM'); } catch {}
    rec.alive = false;
    push(rec, `\n[Root 权限已关闭，终端会话被结束：${reason}]\n`);
    for (const sse of rec.clients) { try { sse.send('exit', { session: rec.id, code: null, signal: 'SIGTERM', reason }); } catch {} }
    rec.clients.clear();
    n++;
  }
  return n;
}

export function list(session) {
  const owner = ownerOf(session);
  return [...sessions.values()].filter((s) => s.owner === owner).map(info);
}

export function get(id) {
  const rec = sessions.get(String(id || ''));
  if (!rec) throw Object.assign(new Error('终端会话不存在或已关闭'), { status: 404, code: 'ETERM' });
  rec.lastAt = Date.now();
  return rec;
}

export function input(ctx, session, id, data) {
  const rec = get(id);
  if (!rec.alive || !rec.proc.stdin?.writable) throw Object.assign(new Error('终端进程已退出，请重新打开'), { status: 409, code: 'ETERMDEAD' });
  const text = String(data ?? '');
  if (!text) throw Object.assign(new Error('输入为空'), { status: 400, code: 'EINVAL' });
  if (Buffer.byteLength(text, 'utf8') > 4096) throw Object.assign(new Error('单次输入不能超过 4KB'), { status: 413, code: 'ETOOLARGE' });
  rec.proc.stdin.write(text);
  rec.lastAt = Date.now();
  const shown = text.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  ctx.audit('终端输入', `${rec.id} · ${shown || '(控制字符)'}`, { ...actorMeta(session), target: rec.id, danger: true });
  return { ok: true, seq: seqGlobal };
}

export function close(ctx, session, id, reason = 'user') {
  const rec = get(id);
  if (rec.alive) {
    try { rec.proc.kill('SIGHUP'); } catch {}
    setTimeout(() => { try { if (rec.alive) rec.proc.kill('SIGKILL'); } catch {} }, 1500).unref?.();
  }
  rec.alive = false;
  rec.clients.clear();
  ctx.audit('关闭终端会话', `${rec.id} · ${reason}`, { ...actorMeta(session), target: rec.id, danger: true });
  sessions.delete(rec.id);
  return { ok: true, id: rec.id };
}

export function attach(id, sse, after = 0) {
  const rec = get(id);
  rec.clients.add(sse);
  for (const c of rec.chunks) if (c.seq > Number(after || 0)) sse.send('output', { session: id, seq: c.seq, text: c.text });
  if (!rec.alive) sse.send('exit', { session: id, code: rec.exitCode });
  return () => { rec.clients.delete(sse); };
}

export function poll(id, after = 0, limit = 200) {
  const rec = get(id);
  const list = rec.chunks.filter((c) => c.seq > Number(after || 0)).slice(0, Math.min(500, Math.max(1, Number(limit) || 200)));
  return { session: id, alive: rec.alive, chunks: list, seq: list.length ? list[list.length - 1].seq : Number(after || 0), exitCode: rec.exitCode };
}

export function cleanup() {
  const now = Date.now();
  for (const [id, rec] of sessions) {
    if (rec.alive && now - rec.lastAt > IDLE_MS) {
      try { rec.proc.kill('SIGHUP'); } catch {}
      rec.alive = false;
      rec.clients.clear();
      sessions.delete(id);
    } else if (!rec.alive && now - rec.lastAt > 5 * 60 * 1000) {
      sessions.delete(id);
    }
  }
}

setInterval(cleanup, 60_000).unref?.();
process.once('exit', () => { for (const rec of sessions.values()) { try { rec.proc.kill('SIGHUP'); } catch {} } });
