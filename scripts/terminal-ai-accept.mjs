#!/usr/bin/env node
/** 终端 + AI 管家验收：PTY、SSE/轮询、审计、Key 加密、权限、自动改进开关。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { can, permFor } from '../server/core/perms.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-termaI-'));
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function freePort() { return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }
async function wait(url, tries = 80) { for (let i = 0; i < tries; i++) { try { if ((await fetch(url)).ok) return true; } catch {} await sleep(120); } return false; }
let port, child;
async function call(method, p, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let data = null; const text = await res.text(); try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data, headers: res.headers };
}
async function poll(id, after, needle, H, ms = 5000) {
  let seq = after, text = '';
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const r = await call('GET', `/api/terminal/poll?session=${encodeURIComponent(id)}&after=${seq}`, null, H);
    const d = r.data?.data || r.data || {};
    for (const c of d.chunks || []) { text += c.text; seq = Math.max(seq, c.seq); }
    if (text.includes(needle)) return { text, seq };
    await sleep(180);
  }
  return { text, seq };
}
async function waitImprove(H, ms = 12000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const r = await call('GET', '/api/ai/improve/status', null, H);
    const d = r.data?.data || r.data;
    if (d && d.running === false && d.finishedAt) return d;
    await sleep(250);
  }
  return null;
}

async function main() {
  // 纯权限单元
  (can('admin', 'terminal.read', 'GET', '/api/terminal') && can('admin', 'ai.write', 'POST', '/api/ai/providers') ? ok : bad)('admin 可读写终端/AI');
  (!can('operator', 'terminal.read', 'GET', '/api/terminal') && !can('viewer', 'ai.read', 'GET', '/api/ai/status') ? ok : bad)('operator/viewer 被拒绝');
  (permFor('GET', '/api/terminal/stream') === 'terminal.read' && permFor('GET', '/api/ai/status') === 'ai.read' && permFor('POST', '/api/ai/providers') === 'ai.write' ? ok : bad)('细粒度 perm 解析');

  const mockPort = await freePort();
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const improve = body.includes('严格输出 JSON');
      const wantsRead = improve && body.includes('全范围只读快照') && !body.includes('只读 API 结果');
      const content = wantsRead
        ? JSON.stringify({ reads: ['/api/health'] })
        : improve
          ? (body.includes('"model":"mock-model-2"')
            ? '{"summary":"验收用改进建议（带尾逗号）","items":[{"title":"补充一项验收","priority":"P1","problem":"缺少成功路径","change":"增加 mock 模型成功用例","risk":"低","accept":"accept:terminal-ai 通过",}]}'
            : JSON.stringify({ summary: '验收用改进建议', items: [{ title: '补充一项验收', priority: 'P1', problem: '缺少成功路径', change: '增加 mock 模型成功用例', risk: '低', accept: 'accept:terminal-ai 通过' }] }))
          : '这是验收模型的回复';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 8 } }));
    });
  });
  await new Promise((r) => mock.listen(mockPort, '127.0.0.1', r));

  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], { env: { ...process.env, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: path.join(tmp, 'var'), SS_ETC_DIR: path.join(tmp, 'etc'), SS_AUTH_FILE: path.join(tmp, 'etc/auth.env'), SS_PATHS_FILE: path.join(tmp, 'etc/paths.env'), SS_ROOTS: path.join(tmp, 'files'), SS_SOCKETS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!await wait(`http://127.0.0.1:${port}${BASE}/api/health`)) throw new Error('服务未启动');
  console.log(`[terminal-ai-accept] 端口 ${port}`);
  await call('POST', '/api/auth/accounts', { username: 'ta-a', password: 'pass1234', role: 'admin' });
  const login = await call('POST', '/api/login', { kind: 'account', username: 'ta-a', password: 'pass1234' });
  const H = { Cookie: (login.headers.get('set-cookie') || '').split(';')[0], 'X-CSRF-Token': login.data.csrf };

  const nav = await call('GET', '/api/nav', null, H);
  const navIds = (nav.data?.data?.nav || nav.data?.nav || []).map((x) => x.id);
  (navIds.includes('terminal') && navIds.includes('ai') ? ok : bad)('导航含终端与 AI 管家', navIds.join(','));

  const created = await call('POST', '/api/terminal', {}, H);
  const sid = created.data?.data?.id || created.data?.id;
  (created.status === 200 && sid ? ok : bad)('创建终端会话', 'status=' + created.status);
  if (sid) {
    const sseAbort = new AbortController();
    const sres = await fetch(`http://127.0.0.1:${port}${BASE}/api/terminal/stream?session=${encodeURIComponent(sid)}`, { headers: H, signal: sseAbort.signal });
    const reader = sres.body.getReader();
    await call('POST', '/api/terminal/input', { session: sid, data: "printf 'FNBOX_TERM_OK\\n'\n" }, H);
    let sseText = '';
    const dec = new TextDecoder();
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      const r = await reader.read().catch(() => null);
      if (!r || r.done) break;
      sseText += dec.decode(r.value);
      if (sseText.includes('FNBOX_TERM_OK')) break;
    }
    sseAbort.abort();
    try { await reader.cancel(); } catch {}
    (sseText.includes('event: output') && sseText.includes('FNBOX_TERM_OK') ? ok : bad)('SSE 输出实时到达', sseText.slice(-100).replace(/\n/g, ' '));
    const p = await poll(sid, 0, 'FNBOX_TERM_OK', H);
    (p.text.includes('FNBOX_TERM_OK') ? ok : bad)('轮询补发输出', 'len=' + p.text.length);
    const input = await call('POST', '/api/terminal/input', { session: sid, data: "echo 'SECOND_LINE'\n" }, H);
    (input.status === 200 ? ok : bad)('终端写入', 'status=' + input.status);
    const p2 = await poll(sid, p.seq, 'SECOND_LINE', H);
    (p2.text.includes('SECOND_LINE') ? ok : bad)('终端第二段输出');
    const audit = await call('GET', '/api/audit?limit=100', null, H);
    const list = audit.data?.data?.list || audit.data?.list || [];
    (list.some((x) => x.action === '打开终端会话') && list.some((x) => x.action === '终端输入') ? ok : bad)('终端审计已落盘');
    const closed = await call('POST', '/api/terminal/close', { session: sid }, H);
    (closed.status === 200 ? ok : bad)('关闭终端会话');
  }

  const tokenOp = await call('POST', '/api/access/tokens', { name: 'ta-op', role: 'operator' }, H);
  const tokenView = await call('POST', '/api/access/tokens', { name: 'ta-view', role: 'viewer' }, H);
  const opRaw = tokenOp.data?.data?.token;
  const viewRaw = tokenView.data?.data?.token;
  if (opRaw && viewRaw) {
    const opGet = await call('GET', '/api/terminal', null, { Authorization: 'Bearer ' + opRaw });
    const viewGet = await call('GET', '/api/ai/status', null, { Authorization: 'Bearer ' + viewRaw });
    (opGet.status === 403 && viewGet.status === 403 ? ok : bad)('Token 角色被服务端拒绝', `op=${opGet.status} view=${viewGet.status}`);
  } else bad('创建验收 Token');

  const add = await call('POST', '/api/ai/providers', { name: '验收模型', baseUrl: 'http://127.0.0.1:9/v1', model: 'mock-model', apiKey: 'sk-test-secret-123456' }, H);
  const provider = add.data?.data;
  (add.status === 200 && provider?.id && provider.keySet && provider.apiKeyMasked && !String(provider.apiKeyMasked).includes('123456') ? ok : bad)('模型新增且 Key 仅掩码');
  if (provider?.id) {
    const rawFile = fs.readFileSync(path.join(tmp, 'var/ai/providers.json'), 'utf8');
    const keyMode = fs.statSync(path.join(tmp, 'var/ai/key.bin')).mode & 0o777;
    (!rawFile.includes('sk-test-secret-123456') && keyMode === 0o600 ? ok : bad)('Key 密文落盘 + 0600', 'mode=' + keyMode.toString(8));
    const rev = await call('POST', `/api/ai/providers/${provider.id}/reveal`, {}, H);
    (rev.status === 200 && rev.data?.data?.apiKey === 'sk-test-secret-123456' ? ok : bad)('管理员查看明文 Key', 'status=' + rev.status);
    const revAudit = await call('GET', '/api/audit?limit=100', null, H);
    const revList = revAudit.data?.data?.list || revAudit.data?.list || [];
    (revList.some((x) => x.action === '查看 AI 模型 Key') ? ok : bad)('查看 Key 写审计');
    const st = await call('GET', '/api/ai/status', null, H);
    const d = st.data?.data || st.data;
    (d.settings && d.settings.autoImprove === false ? ok : bad)('自动完善默认关闭');
    const set = await call('POST', '/api/ai/settings', { takeover: true, autoImprove: true, defaultProviderId: provider.id, systemPrompt: '验收规则' }, H);
    const sd = set.data?.data || set.data;
    (sd.settings?.takeover === true && sd.settings?.autoImprove === true ? ok : bad)('接管 + 自动完善开关持久化');
    (Array.isArray(sd.settings?.takeoverModels) && Array.isArray(sd.settings?.improveModels) ? ok : bad)('按用途返回模型选择数组', JSON.stringify({ t: sd.settings?.takeoverModels, i: sd.settings?.improveModels }));
    const imp = await call('GET', '/api/ai/improvements', null, H);
    (imp.status === 200 && (imp.data?.data?.autoImprove === true) ? ok : bad)('改进清单可读且带开关状态');
    const chat = await call('POST', '/api/ai/chat', { messages: [{ role: 'user', content: 'hi' }] }, H);
    (chat.status === 502 || chat.status === 400 ? ok : bad)('不可达模型失败不吞错', 'status=' + chat.status);
    const bgFail = await call('POST', '/api/ai/improve', { background: true }, H);
    const bgFailState = bgFail.data?.data || bgFail.data;
    (bgFail.status === 200 && bgFailState?.running === true ? ok : bad)('后台体检立即返回不阻塞请求', 'status=' + bgFail.status + ' running=' + bgFailState?.running);
    const bgDone = await waitImprove(H);
    (bgDone && bgDone.ok === false && bgDone.error?.message && bgDone.error?.code ? ok : bad)('后台体检失败返回具体错误', JSON.stringify(bgDone?.error || {}));
    const improve = await call('POST', '/api/ai/improve', {}, H);
    (improve.status === 502 || improve.status === 400 ? ok : bad)('手动体检失败可观测', 'status=' + improve.status);
    const fix = await call('PUT', `/api/ai/providers/${provider.id}`, { baseUrl: `http://127.0.0.1:${mockPort}/v1` }, H);
    (fix.status === 200 ? ok : bad)('模型可切换到可用端点', 'status=' + fix.status);
    const add2 = await call('POST', '/api/ai/providers', { name: '验收模型2', baseUrl: `http://127.0.0.1:${mockPort}/v1`, model: 'mock-model-2', apiKey: 'sk-test-secret-2' }, H);
    const provider2 = add2.data?.data;
    (add2.status === 200 && provider2?.id ? ok : bad)('第二个模型可添加');
    if (provider2?.id) {
      const multiSet = await call('POST', '/api/ai/settings', { takeover: true, autoImprove: true, defaultProviderId: provider.id, takeoverModels: [provider.id, provider2.id], improveModels: [provider.id, provider2.id] }, H);
      const ms = multiSet.data?.data || multiSet.data;
      (ms.settings?.takeoverModels?.length === 2 && ms.settings?.improveModels?.length === 2 ? ok : bad)('接管/优化可同时选择多个模型', JSON.stringify(ms.settings?.takeoverModels));
      const chatOk = await call('POST', '/api/ai/chat', { messages: [{ role: 'user', content: 'hi' }], providerIds: [provider.id, provider2.id] }, H);
      const chatBody = chatOk.data?.data || chatOk.data;
      (chatOk.status === 200 && chatBody?.mode === 'multi' && chatBody?.answers?.length === 2 && String(chatBody?.content || '').includes('验收模型') ? ok : bad)('多模型对话并行返回', 'status=' + chatOk.status + ' answers=' + (chatBody?.answers?.length || 0));
      const onlyOne = await call('POST', '/api/ai/chat', { messages: [{ role: 'user', content: 'hi' }], providerIds: [provider2.id] }, H);
      (onlyOne.status === 200 && (onlyOne.data?.data || onlyOne.data)?.mode === 'single' ? ok : bad)('只选一个模型也可用');
      const improveOk = await call('POST', '/api/ai/improve', {}, H);
      const impBody = improveOk.data?.data || improveOk.data;
      (improveOk.status === 200 && impBody?.runs?.length === 2 && impBody.runs.every((r) => r.items?.length >= 1) ? ok : bad)('多模型体检各自生成清单', 'status=' + improveOk.status + ' runs=' + (impBody?.runs?.length || 0));
      const readAudit = await call('GET', '/api/audit?limit=100', null, H);
      const readList = readAudit.data?.data?.list || readAudit.data?.list || [];
      (readList.some((x) => x.action === 'AI 只读 API') ? ok : bad)('模型可请求只读 API 并写审计');
      const impList = await call('GET', '/api/ai/improvements', null, H);
      const listBody = impList.data?.data || impList.data;
      (impList.status === 200 && listBody?.items?.length === 2 && listBody?.batches?.length === 1 ? ok : bad)('多模型改进清单已落盘', 'items=' + (listBody?.items?.length || 0) + ' batches=' + (listBody?.batches?.length || 0));
      const improveAgain = await call('POST', '/api/ai/improve', {}, H);
      const listAgain = await call('GET', '/api/ai/improvements', null, H);
      const againBody = listAgain.data?.data || listAgain.data;
      const rawImprove = JSON.parse(fs.readFileSync(path.join(tmp, 'var/ai/improvements.json'), 'utf8'));
      (improveAgain.status === 200 && againBody?.batches?.length === 2 && againBody?.items?.length === 4 && rawImprove.items?.length === 4 ? ok : bad)('只保留最新和前一次体检的全部模型', 'items=' + (againBody?.items?.length || 0) + ' batches=' + (againBody?.batches?.length || 0) + ' disk=' + (rawImprove.items?.length || 0));
      (againBody?.latestBatchId === againBody?.batches?.[0]?.batchId && againBody?.batches?.[0]?.items?.length === 2 ? ok : bad)('最新体检包含全部模型', 'latest=' + (againBody?.latestBatchId || ''));
      const latestBatch = againBody.batches[0];
      const delImp = await call('DELETE', `/api/ai/improvements/batch/${latestBatch.batchId}`, {}, H);
      const afterDel = await call('GET', '/api/ai/improvements', null, H);
      const afterBody = afterDel.data?.data || afterDel.data;
      (delImp.status === 200 && afterBody?.batches?.length === 1 && afterBody?.items?.length === 2 ? ok : bad)('可手动清理任意一次体检', 'status=' + delImp.status + ' batches=' + (afterBody?.batches?.length || 0));
      const delImpMissing = await call('DELETE', '/api/ai/improvements/batch/batch_not_exists', {}, H);
      (delImpMissing.status === 404 ? ok : bad)('清理不存在的体检返回 404', 'status=' + delImpMissing.status);
      const emptySel = await call('POST', '/api/ai/settings', { takeoverModels: [], improveModels: [] }, H);
      (emptySel.status === 200 ? ok : bad)('允许显式清空模型选择');
      const noModel = await call('POST', '/api/ai/chat', { messages: [{ role: 'user', content: 'hi' }] }, H);
      (noModel.status === 400 ? ok : bad)('清空后对话明确提示', 'status=' + noModel.status);
      const del2 = await call('DELETE', `/api/ai/providers/${provider2.id}`, { confirm: 'DELETE_MODEL' }, H);
      (del2.status === 200 ? ok : bad)('删除第二个模型');
    }
    const delBad = await call('DELETE', `/api/ai/providers/${provider.id}`, {}, H);
    (delBad.status === 400 ? ok : bad)('删除模型需确认词');
    const del = await call('DELETE', `/api/ai/providers/${provider.id}`, { confirm: 'DELETE_MODEL' }, H);
    (del.status === 200 ? ok : bad)('删除模型成功');
    const st2 = await call('GET', '/api/ai/status', null, H);
    (st2.data?.data?.providers?.length === 0 ? ok : bad)('模型列表清空');
  }
  const chatEmpty = await call('POST', '/api/ai/chat', { messages: [{ role: 'user', content: 'hi' }] }, H);
  (chatEmpty.status === 400 ? ok : bad)('无模型时明确 ENOPROVIDER', 'status=' + chatEmpty.status);

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM');
  mock.close();
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); } catch {} process.exit(1); });
