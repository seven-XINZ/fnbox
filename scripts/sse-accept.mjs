#!/usr/bin/env node
/** SSE 验收：hello/dashboard、变更事件、Last-Event-ID 补发、旧入口兼容。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-sse-'));
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };
function freePort() { return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }
async function wait(url, tries = 60) { for (let i = 0; i < tries; i++) { try { if ((await fetch(url)).ok) return true; } catch {} await new Promise((r) => setTimeout(r, 150)); } return false; }
let port, child;
async function call(method, p, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let data = null; const text = await res.text(); try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: res.status, data, headers: res.headers };
}
async function readUntil(reader, needle, ms = 4000) {
  let text = '';
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const remain = Math.max(50, until - Date.now());
    const r = await Promise.race([reader.read(), new Promise((_, rej) => setTimeout(() => rej(new Error('read timeout')), remain))]).catch(() => null);
    if (!r || r.done) break;
    text += new TextDecoder().decode(r.value);
    if (text.includes(needle)) return text;
  }
  return text;
}
async function openStream(p, headers) {
  const ac = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, { headers, signal: ac.signal });
  return { res, ac, reader: res.body.getReader() };
}
async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], { env: { ...process.env, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: path.join(tmp, 'var'), SS_ETC_DIR: path.join(tmp, 'etc'), SS_AUTH_FILE: path.join(tmp, 'etc/auth.env'), SS_PATHS_FILE: path.join(tmp, 'etc/paths.env'), SS_ROOTS: path.join(tmp, 'files'), SS_SOCKETS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!await wait(`http://127.0.0.1:${port}${BASE}/api/health`)) throw new Error('服务未启动');
  console.log(`[sse-accept] 端口 ${port}`);
  await call('POST', '/api/auth/accounts', { username: 'sse-a', password: 'pass1234', role: 'admin' });
  const login = await call('POST', '/api/login', { kind: 'account', username: 'sse-a', password: 'pass1234' });
  const H = { Cookie: (login.headers.get('set-cookie') || '').split(';')[0], 'X-CSRF-Token': login.data.csrf };
  const s1 = await openStream('/api/events/stream', H);
  (s1.res.status === 200 && /text\/event-stream/.test(s1.res.headers.get('content-type') || '') ? ok : bad)('SSE 200 + event-stream', 'status=' + s1.res.status);
  const first = await readUntil(s1.reader, 'event: dashboard', 4000);
  (first.includes('event: hello') && first.includes('event: dashboard') ? ok : bad)('hello + dashboard 首帧', first.slice(0, 80).replace(/\n/g, ' '));
  // 触发一次变更，等待 change/batch
  const task = await call('POST', '/api/tasks', { name: 'sse-task', expr: '*/5 * * * *', command: 'true' }, H);
  (task.status === 200 ? ok : bad)('触发变更任务', 'status=' + task.status);
  let lastId = '';
  let changed = await readUntil(s1.reader, 'event: change', 4000).catch(() => '');
  if (!changed.includes('event: change') && !changed.includes('event: batch')) {
    const job = await call('POST', '/api/jobs', { title: 'sse-job', durationMs: 100 }, H);
    changed += await readUntil(s1.reader, 'event: job', 4000).catch(() => '');
    if (job.status !== 200) bad('触发 job 事件', 'status=' + job.status);
  }
  (changed.includes('event: change') || changed.includes('event: batch') || changed.includes('event: job') ? ok : bad)('收到变更事件', changed.slice(-100).replace(/\n/g, ' '));
  lastId = [...changed.matchAll(/id: ([^\n]+)/g)].map((m) => m[1]).filter((x) => x !== 'undefined').pop() || '';
  s1.ac.abort();
  try { await s1.reader.cancel(); } catch {}
  if (!lastId) { bad('首帧未取得事件 id'); }
  else {
    const s2 = await openStream('/api/events/stream?topics=change', { ...H, 'Last-Event-ID': lastId });
    const replay = await readUntil(s2.reader, 'event: dashboard', 3000);
    (replay.includes(lastId) ? ok : bad)('Last-Event-ID 在 hello 回显并补发', 'lastId=' + lastId);
    s2.ac.abort();
    try { await s2.reader.cancel(); } catch {}
  }
  const s3 = await openStream('/api/stream', H);
  const legacy = await readUntil(s3.reader, 'event: hello', 3000);
  (legacy.includes('event: hello') ? ok : bad)('旧 /api/stream 入口兼容');
  s3.ac.abort();
  try { await s3.reader.cancel(); } catch {}

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM');
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); } catch {} process.exit(1); });
