/**
 * AI 管家：多 OpenAI 兼容模型 + 加密 Key + 只读接管上下文。
 * Key 使用 AES-256-GCM 加密落盘；GET 只返回掩码，不返回明文。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MAX_PROVIDERS = 8;
const REQ_WINDOW = 60_000;
const REQ_LIMIT = 12;
const reqLog = new Map();

function dirOf(ctx) { return path.join(ctx.dataDir, 'ai'); }
function fileOf(ctx) { return path.join(dirOf(ctx), 'providers.json'); }
function keyFile(ctx) { return path.join(dirOf(ctx), 'key.bin'); }
function improveFile(ctx) { return path.join(dirOf(ctx), 'improvements.json'); }

function ensureDir(ctx) {
  fs.mkdirSync(dirOf(ctx), { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dirOf(ctx), 0o700); } catch {}
}

function masterKey(ctx) {
  ensureDir(ctx);
  const f = keyFile(ctx);
  try {
    const b = fs.readFileSync(f);
    if (b.length === 32) return b;
  } catch {}
  const b = crypto.randomBytes(32);
  fs.writeFileSync(f, b, { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch {}
  return b;
}

function encrypt(ctx, plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', masterKey(ctx), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}

function decrypt(ctx, enc) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', masterKey(ctx), Buffer.from(enc.iv, 'base64'));
    d.setAuthTag(Buffer.from(enc.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(enc.data, 'base64')), d.final()]).toString('utf8');
  } catch { return ''; }
}

function mask(key) {
  const s = String(key || '');
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return s.slice(0, 3) + '…' + s.slice(-4);
}

function load(ctx) {
  ensureDir(ctx);
  try {
    const d = JSON.parse(fs.readFileSync(fileOf(ctx), 'utf8'));
    return { version: 1, providers: Array.isArray(d.providers) ? d.providers : [], settings: d.settings || {} };
  } catch {
    return { version: 1, providers: [], settings: { takeover: false, defaultProviderId: '', systemPrompt: '' } };
  }
}

function save(ctx, d) {
  ensureDir(ctx);
  const tmp = fileOf(ctx) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, fileOf(ctx));
}

function validateUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw Object.assign(new Error('API URL 无效'), { status: 400, code: 'EINVAL' }); }
  if (!['http:', 'https:'].includes(u.protocol)) throw Object.assign(new Error('API URL 只支持 http/https'), { status: 400, code: 'EINVAL' });
  if (u.username || u.password) throw Object.assign(new Error('API URL 不能包含账号密码'), { status: 400, code: 'EINVAL' });
  return u.toString().replace(/\/+$/, '');
}

function endpoint(baseUrl) {
  const u = String(baseUrl || '').replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(u)) return u;
  if (/\/v1$/i.test(u)) return u + '/chat/completions';
  return u + '/v1/chat/completions';
}

function publicProvider(p = {}) {
  return {
    id: p.id, name: p.name, baseUrl: p.baseUrl, model: p.model, enabled: p.enabled !== false,
    createdAt: p.createdAt || 0, updatedAt: p.updatedAt || 0,
    keySet: !!p.apiKeyEnc, apiKeyMasked: p.apiKeyEnc ? mask(decryptCache(p)) : '',
  };
}

const plainCache = new WeakMap();
function decryptCache(p) {
  return plainCache.get(p) || '';
}

function hydrate(ctx, p) {
  const key = decrypt(ctx, p.apiKeyEnc || {});
  if (key) plainCache.set(p, key);
  return p;
}

function providerById(ctx, id) {
  const d = load(ctx);
  const p = d.providers.find((x) => x.id === String(id || ''));
  if (!p) throw Object.assign(new Error('模型配置不存在'), { status: 404, code: 'ENOPROVIDER' });
  return { d, p: hydrate(ctx, p), key: decryptCache(p) };
}

function loadImprove(ctx) {
  ensureDir(ctx);
  try {
    const d = JSON.parse(fs.readFileSync(improveFile(ctx), 'utf8'));
    return { version: 1, items: Array.isArray(d.items) ? d.items : [], lastAt: Number(d.lastAt || 0) };
  } catch { return { version: 1, items: [], lastAt: 0 }; }
}
function saveImprove(ctx, d) {
  ensureDir(ctx);
  const tmp = improveFile(ctx) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, improveFile(ctx));
}
function readHead(ctx, rel, n = 1200) {
  try { return fs.readFileSync(path.join(ctx.root || process.cwd(), rel), 'utf8').slice(0, n); } catch { return ''; }
}
async function improveContext(ctx) {
  const parts = ['FnBox 版本：' + ctx.version];
  try {
    const routes = JSON.parse(fs.readFileSync(path.join(ctx.root || process.cwd(), 'routes-manifest.json'), 'utf8'));
    const list = Array.isArray(routes) ? routes : (routes.routes || []);
    parts.push('路由数量：' + list.length + '；核心契约版本：' + (routes.contractVersion || ''));
  } catch {}
  try {
    const d = await ctx.dashboard(null);
    parts.push('主机：' + d.system.hostname + '；CPU ' + d.metrics.cpu.pct + '%；内存 ' + d.metrics.mem.pct + '%；Docker ' + (d.docker?.running || 0) + ' running / ' + (d.docker?.stopped || 0) + ' stopped；告警 ' + (d.alerts?.unread || 0));
  } catch {}
  const progress = readHead(ctx, 'docs/progress/INDEX.md', 1000);
  if (progress) parts.push('进度表：\n' + progress);
  const readiness = readHead(ctx, 'docs/2.0-readiness.md', 900);
  if (readiness) parts.push('2.0 缺口：\n' + readiness);
  return parts.join('\n').slice(0, 6000);
}
function parsePlan(text) {
  const raw = String(text || '').trim();
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const o = JSON.parse(m[0]);
      if (o && Array.isArray(o.items)) return { summary: String(o.summary || '').slice(0, 600), items: o.items.slice(0, 8).map((x) => ({ title: String(x.title || '').slice(0, 100), priority: String(x.priority || 'P1').slice(0, 8), problem: String(x.problem || '').slice(0, 600), change: String(x.change || '').slice(0, 800), risk: String(x.risk || '').slice(0, 400), accept: String(x.accept || '').slice(0, 400) })) };
    } catch {}
  }
  return { summary: raw.slice(0, 600), items: [] };
}
export function improvements(ctx) {
  const d = loadImprove(ctx);
  const st = load(ctx).settings || {};
  return { lastAt: d.lastAt, autoImprove: !!st.autoImprove, intervalHours: Number(st.improveHours || 24), items: d.items.slice(0, 20) };
}
export async function runImprove(ctx, session = {}, trigger = 'manual') {
  const d = load(ctx);
  const st = d.settings || {};
  const id = String(st.defaultProviderId || d.providers.find((p) => p.enabled)?.id || '');
  if (!id) throw Object.assign(new Error('尚未配置可用的 AI 模型'), { status: 400, code: 'ENOPROVIDER' });
  const { p, key } = providerById(ctx, id);
  if (!p.enabled) throw Object.assign(new Error('默认模型已停用'), { status: 400, code: 'EAIDISABLED' });
  if (!key) throw Object.assign(new Error('模型 Key 不可用，请重新填写'), { status: 400, code: 'ENOKEY' });
  const sys = [
    '你是 FnBox（飞牛 fnOS 管理助手）的架构评审 Agent。目标：只读分析现状，提出可落地的改进项，不自动改代码。',
    '严格输出 JSON：{"summary":"一句话结论","items":[{"title":"","priority":"P0/P1/P2","problem":"","change":"","risk":"","accept":""}]}，3-6 项，按优先级排序。',
    '重点看：安全边界、零依赖单进程可持续性、v1 API 契约、Procedure 复用、测试分层、移动端可用性、文档与发布治理。',
    '不要编造不存在的代码或已完成的指标；不确定时写“需验证”。',
  ].join('\n');
  const context = await improveContext(ctx);
  const out = await callProvider(ctx, p, key, [{ role: 'system', content: sys }, { role: 'user', content: '当前工程快照：\n' + context }], 1400);
  const plan = parsePlan(out.content);
  const rec = { id: 'imp_' + Date.now().toString(36), at: Date.now(), trigger, providerId: p.id, providerName: p.name, model: out.model, content: out.content, summary: plan.summary, items: plan.items };
  const store = loadImprove(ctx);
  store.items.unshift(rec);
  store.items = store.items.slice(0, 20);
  store.lastAt = rec.at;
  saveImprove(ctx, store);
  ctx.audit('AI 自动体检', `${p.name} · ${trigger} · ${plan.items.length} 项建议`, { who: session?.user || 'ai-steward', actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai-steward'), target: p.id, after: { trigger, model: out.model, items: plan.items.length } });
  return rec;
}

export function status(ctx) {
  const d = load(ctx);
  const providers = d.providers.map((p) => publicProvider(hydrate(ctx, p)));
  const s = d.settings || {};
  return {
    providers,
    settings: {
      takeover: !!s.takeover,
      autoImprove: !!s.autoImprove,
      improveHours: Number(s.improveHours || 24),
      lastImproveAt: loadImprove(ctx).lastAt,
      defaultProviderId: String(s.defaultProviderId || ''),
      systemPrompt: String(s.systemPrompt || ''),
    },
    limits: { providers: MAX_PROVIDERS, reqPerMinute: REQ_LIMIT },
    note: '接管=允许 AI 读取 FnBox 只读上下文；写操作仍需在界面 preview + 确认。',
  };
}

export function add(ctx, body = {}) {
  const d = load(ctx);
  if (d.providers.length >= MAX_PROVIDERS) throw Object.assign(new Error('最多配置 ' + MAX_PROVIDERS + ' 个模型'), { status: 409, code: 'EAILIMIT' });
  const name = String(body.name || '').trim().slice(0, 60);
  const model = String(body.model || '').trim().slice(0, 120);
  const baseUrl = validateUrl(body.baseUrl);
  const apiKey = String(body.apiKey || '').trim();
  if (!name || !model) throw Object.assign(new Error('名称和模型不能为空'), { status: 400, code: 'EINVAL' });
  if (!apiKey) throw Object.assign(new Error('新建模型必须填写 API Key'), { status: 400, code: 'EINVAL' });
  const now = Date.now();
  const p = { id: 'ai_' + crypto.randomBytes(6).toString('hex'), name, baseUrl, model, apiKeyEnc: encrypt(ctx, apiKey), enabled: body.enabled !== false, createdAt: now, updatedAt: now };
  d.providers.push(p);
  if (!d.settings.defaultProviderId) d.settings.defaultProviderId = p.id;
  save(ctx, d);
  return publicProvider(hydrate(ctx, p));
}

export function update(ctx, id, body = {}) {
  const { d, p } = providerById(ctx, id);
  if (body.name !== undefined) p.name = String(body.name || '').trim().slice(0, 60);
  if (body.model !== undefined) p.model = String(body.model || '').trim().slice(0, 120);
  if (body.baseUrl !== undefined) p.baseUrl = validateUrl(body.baseUrl);
  if (body.enabled !== undefined) p.enabled = body.enabled !== false;
  if (body.apiKey !== undefined && String(body.apiKey).trim()) {
    p.apiKeyEnc = encrypt(ctx, String(body.apiKey).trim());
    plainCache.delete(p);
  }
  if (!p.name || !p.model) throw Object.assign(new Error('名称和模型不能为空'), { status: 400, code: 'EINVAL' });
  p.updatedAt = Date.now();
  save(ctx, d);
  return publicProvider(hydrate(ctx, p));
}

export function reveal(ctx, id) {
  const { p, key } = providerById(ctx, id);
  if (!key) throw Object.assign(new Error('模型 Key 不可用，请重新填写'), { status: 400, code: 'ENOKEY' });
  return { id: p.id, name: p.name, model: p.model, apiKey: key, keySet: true };
}

export function remove(ctx, id, confirm) {
  if (String(confirm || '') !== 'DELETE_MODEL') throw Object.assign(new Error('删除模型需要确认词 DELETE_MODEL'), { status: 400, code: 'EPERM' });
  const { d } = providerById(ctx, id);
  d.providers = d.providers.filter((p) => p.id !== id);
  if (d.settings.defaultProviderId === id) d.settings.defaultProviderId = d.providers[0]?.id || '';
  save(ctx, d);
  return { removed: id };
}

export function settings(ctx, body = {}) {
  const d = load(ctx);
  const s = d.settings || {};
  if (body.takeover !== undefined) s.takeover = body.takeover === true;
  if (body.autoImprove !== undefined) s.autoImprove = body.autoImprove === true;
  if (body.improveHours !== undefined) s.improveHours = Math.max(6, Math.min(168, Number(body.improveHours) || 24));
  if (body.defaultProviderId !== undefined) {
    const id = String(body.defaultProviderId || '');
    if (id && !d.providers.some((p) => p.id === id)) throw Object.assign(new Error('默认模型不存在'), { status: 400, code: 'ENOPROVIDER' });
    s.defaultProviderId = id;
  }
  if (body.systemPrompt !== undefined) s.systemPrompt = String(body.systemPrompt || '').slice(0, 1500);
  d.settings = s;
  save(ctx, d);
  return status(ctx);
}

function rate(ctx, actor) {
  const now = Date.now();
  const a = reqLog.get(actor) || [];
  const list = a.filter((t) => now - t < REQ_WINDOW);
  if (list.length >= REQ_LIMIT) throw Object.assign(new Error('AI 请求过于频繁，请稍后再试'), { status: 429, code: 'ERATE' });
  list.push(now);
  reqLog.set(actor, list);
}

async function callProvider(ctx, p, key, messages, maxTokens = 700) {
  const url = endpoint(p.baseUrl);
  let r;
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model: p.model, messages, temperature: 0.2, max_tokens: maxTokens, stream: false }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    const msg = e?.name === 'TimeoutError' ? '模型请求超时（60s）' : '模型端点不可达：' + String(e?.message || e).slice(0, 160);
    throw Object.assign(new Error(msg), { status: 502, code: 'EAICALL' });
  }
  let data = null;
  const text = await r.text();
  try { data = JSON.parse(text); } catch {}
  if (!r.ok) {
    const msg = data?.error?.message || data?.message || text.slice(0, 300) || `HTTP ${r.status}`;
    throw Object.assign(new Error('模型调用失败：' + msg), { status: r.status === 401 ? 401 : 502, code: 'EAICALL' });
  }
  const content = data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.text ?? '';
  if (!content) throw Object.assign(new Error('模型返回为空'), { status: 502, code: 'EAICALL' });
  return { content: String(content), model: data?.model || p.model, usage: data?.usage || null };
}

function trim(s, n) { s = String(s || ''); return s.length > n ? s.slice(-n) : s; }

export async function contextText(ctx, body = {}) {
  if (!load(ctx).settings?.takeover) return '';
  const parts = [];
  try {
    const d = await ctx.dashboard(null);
    parts.push('主机：' + d.system.hostname + '；CPU ' + d.metrics.cpu.pct + '%；内存 ' + d.metrics.mem.pct + '%；未读告警 ' + (d.alerts?.unread || 0));
    parts.push('Docker：' + ((d.docker?.running || 0) + ' running / ' + (d.docker?.stopped || 0) + ' stopped'));
  } catch {}
  try {
    const al = ctx.store.get('alerts') || {};
    parts.push('最近告警：' + JSON.stringify((al.events || []).slice(0, 3).map((e) => e.message)));
  } catch {}
  if (body.terminalOutput) parts.push('终端最近输出：\n' + trim(body.terminalOutput, 3000));
  return parts.join('\n').slice(0, 5000);
}

export async function chat(ctx, session, body = {}) {
  const actor = session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai');
  rate(ctx, actor);
  const d = load(ctx);
  const id = String(body.providerId || d.settings?.defaultProviderId || '');
  if (!id) throw Object.assign(new Error('尚未配置 AI 模型，请先到 AI 管家添加'), { status: 400, code: 'ENOPROVIDER' });
  const { p, key } = providerById(ctx, id);
  if (!p.enabled) throw Object.assign(new Error('该模型已停用'), { status: 400, code: 'EAIDISABLED' });
  if (!key) throw Object.assign(new Error('模型 Key 不可用，请重新填写'), { status: 400, code: 'ENOKEY' });
  const raw = Array.isArray(body.messages) ? body.messages : [];
  const messages = raw.slice(-20).map((m) => ({ role: ['user', 'assistant', 'system'].includes(m.role) ? m.role : 'user', content: String(m.content || '').slice(0, 4000) })).filter((m) => m.content);
  if (!messages.length) throw Object.assign(new Error('消息不能为空'), { status: 400, code: 'EINVAL' });
  const ctxText = await contextText(ctx, body);
  const sys = [
    '你是 FnBox（飞牛管家）的只读 AI 管家。回答用中文，先给结论再看需要时给步骤。',
    '你只能读取上下文并给建议。不要声称已经执行、重启、删除或修改任何东西；需要写操作时给出 preview → 用户确认 → 执行的步骤。',
    '终端命令放在 ```bash 代码块中；危险命令必须说明风险。',
    d.settings?.systemPrompt ? '用户自定义规则：' + String(d.settings.systemPrompt).slice(0, 1000) : '',
    ctxText ? '当前只读上下文：\n' + ctxText : '',
  ].filter(Boolean).join('\n\n');
  const out = await callProvider(ctx, p, key, [{ role: 'system', content: sys }, ...messages], 700);
  ctx.audit('AI 对话', `${p.name} · ${p.model} · ${messages.length} 条`, {
    actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai'),
    target: p.id,
    after: { providerId: p.id, model: out.model, takeover: !!d.settings?.takeover, usage: out.usage || null },
  });
  return { provider: publicProvider(p), content: out.content, model: out.model, usage: out.usage, takeover: !!d.settings?.takeover };
}

export async function test(ctx, id) {
  const { p, key } = providerById(ctx, id);
  if (!key) throw Object.assign(new Error('模型 Key 不可用，请重新填写'), { status: 400, code: 'ENOKEY' });
  const started = Date.now();
  const out = await callProvider(ctx, p, key, [{ role: 'user', content: '只回复 OK 两个字母，不要解释。' }], 16);
  return { ok: true, provider: publicProvider(p), reply: out.content.slice(0, 80), model: out.model, ms: Date.now() - started };
}


let improving = false;
export function startAutoImprove(ctx) {
  const tick = async () => {
    try {
      const st = load(ctx).settings || {};
      if (!st.autoImprove || improving) return;
      const last = loadImprove(ctx).lastAt;
      const interval = Math.max(6, Number(st.improveHours || 24)) * 3600_000;
      if (Date.now() - last < interval) return;
      improving = true;
      await runImprove(ctx, { user: 'ai-steward' }, 'auto');
    } catch (e) {
      ctx.audit('AI 自动体检失败', String(e.message || e).slice(0, 200), { who: 'ai-steward' });
    } finally { improving = false; }
  };
  setTimeout(tick, 5 * 60_000).unref?.();
  setInterval(tick, 60 * 60_000).unref?.();
}
