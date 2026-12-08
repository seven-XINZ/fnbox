/**
 * AI 管家：多 OpenAI 兼容模型 + 加密 Key + 只读接管上下文。
 * Key 使用 AES-256-GCM 加密落盘；GET 只返回掩码，不返回明文。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MAX_PROVIDERS = 8;
const MAX_IMPROVE_BATCHES = 2;
const improveState = {
  running: false,
  ok: null,
  trigger: '',
  batchId: '',
  startedAt: 0,
  finishedAt: 0,
  total: 0,
  done: 0,
  failures: [],
  error: null,
};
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

function uniqueIds(list = [], providers = []) {
  const valid = new Set(providers.map((p) => p.id));
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const id = String(raw || '');
    if (id && valid.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/** 旧配置只有 defaultProviderId；升级后按用途返回，显式空数组表示“不启用”。 */
function selectedModels(d, key) {
  const s = d.settings || {};
  const providers = d.providers || [];
  if (Array.isArray(s[key])) return uniqueIds(s[key], providers);
  const legacy = String(s.defaultProviderId || '');
  return legacy ? uniqueIds([legacy], providers) : [];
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

function improveKey(rec) {
  return String(rec?.batchId || `legacy:${rec?.id || rec?.at || ''}`);
}

/** 只保留最近 N 次体检的所有模型结果；一次体检=一个 batchId。 */
function pruneImprove(all) {
  const keys = [];
  for (const rec of all) {
    const key = improveKey(rec);
    if (!keys.includes(key)) {
      if (keys.length >= MAX_IMPROVE_BATCHES) break;
      keys.push(key);
    }
  }
  return all.filter((rec) => keys.includes(improveKey(rec)));
}

function groupImprove(all) {
  const groups = [];
  const map = new Map();
  for (const rec of all) {
    const key = improveKey(rec);
    if (!map.has(key)) {
      const g = { batchId: rec?.batchId || key, at: Number(rec?.at || 0), items: [] };
      map.set(key, g);
      groups.push(g);
    }
    const g = map.get(key);
    g.items.push(rec);
    g.at = Math.max(g.at, Number(rec?.at || 0));
  }
  return groups;
}

function loadImprove(ctx) {
  ensureDir(ctx);
  try {
    const d = JSON.parse(fs.readFileSync(improveFile(ctx), 'utf8'));
    const all = Array.isArray(d.items) ? d.items : [];
    const kept = pruneImprove(all);
    const out = { version: 1, items: kept, lastAt: Number(d.lastAt || 0) };
    // 历史数据超过保留上限时顺手落盘裁剪，避免“界面只显示两次、磁盘仍无限增长”。
    if (kept.length !== all.length) {
      try {
        fs.writeFileSync(improveFile(ctx), JSON.stringify(out, null, 2), { mode: 0o600 });
        fs.chmodSync(improveFile(ctx), 0o600);
      } catch {}
    }
    return out;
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
function routeCatalog(ctx) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ctx.root || process.cwd(), 'routes-manifest.json'), 'utf8'));
    const list = Array.isArray(raw) ? raw : (raw.routes || []);
    const gets = list.filter((r) => String(r.method || '').toUpperCase() === 'GET');
    return gets.map((r) => `GET ${r.path} [${r.perm || (r.public ? 'public' : '?')}]`).join('\n');
  } catch { return ''; }
}

/** 全范围只读快照：仪表盘/存储/网络/Docker/应用/告警/任务/作业/审计/账户/能力 + 全部 GET 路由目录。 */
async function improveContext(ctx) {
  const parts = ['FnBox 版本：' + ctx.version];
  try {
    const root = ctx.root || process.cwd();
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'routes-manifest.json'), 'utf8'));
    const openapi = JSON.parse(fs.readFileSync(path.join(root, 'openapi.json'), 'utf8'));
    const gate = JSON.parse(fs.readFileSync(path.join(root, 'docs/release-gate-latest.json'), 'utf8'));
    const groups = Object.fromEntries(Object.entries(openapi.info || {}).filter(([k]) => k.startsWith('x-')));
    parts.push('契约元数据：\n' + JSON.stringify({
      version: openapi.info?.version,
      openapiPaths: Object.keys(openapi.paths || {}).length,
      coreRoutes: openapi['x-core-route-count'],
      manifestRoutes: manifest.routeCount,
      manifestV1: manifest.v1RouteCount,
      contract: groups,
      releaseGate: { pass: gate.pass, pending: (gate.pending || []).map((x) => x.id), missingFields: gate.missingFields, at: gate.at },
    }).slice(0, 1200));
  } catch (e) { parts.push('契约元数据不可用：' + e.message); }
  try {
    const d = await ctx.dashboard(null);
    const slim = { metrics: d.metrics, volumes: d.volumes, docker: d.docker, alerts: d.alerts, tasks: d.tasks, fnos: d.fnos, system: d.system, caps: d.capsSummary };
    parts.push('仪表盘快照（截断）：\n' + JSON.stringify(slim).slice(0, 4200));
  } catch (e) { parts.push('仪表盘快照不可用：' + e.message); }
  try {
    const jobs = ctx.jobs?.list ? ctx.jobs.list({ limit: 12 }) : [];
    parts.push('最近作业：' + JSON.stringify(jobs).slice(0, 1200));
  } catch {}
  try {
    const al = await ctx.auditList(20).catch(() => []);
    parts.push('最近审计：' + JSON.stringify(al).slice(0, 1600));
  } catch {}
  try { parts.push('本地账户：' + JSON.stringify(ctx.localAccounts?.() || []).slice(0, 600)); } catch {}
  const progress = readHead(ctx, 'docs/progress/INDEX.md', 1200);
  if (progress) parts.push('进度表：\n' + progress);
  const readiness = readHead(ctx, 'docs/2.0-readiness.md', 1000);
  if (readiness) parts.push('2.0 缺口：\n' + readiness);
  const cat = routeCatalog(ctx);
  if (cat) parts.push('全部只读 API 目录（可按需请求；只允许 GET）：\n' + cat);
  return parts.join('\n\n').slice(0, 16000);
}

function catalogStats(ctx) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ctx.root || process.cwd(), 'routes-manifest.json'), 'utf8'));
    const list = Array.isArray(raw) ? raw : (raw.routes || []);
    const gets = list.filter((r) => String(r.method || '').toUpperCase() === 'GET');
    return { total: list.length, get: gets.length, readOnlyBridge: true };
  } catch { return { total: 0, get: 0, readOnlyBridge: true }; }
}

function parseReads(text) {
  const raw = String(text || '').trim();
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return [];
  try {
    const o = JSON.parse(m[0]);
    if (!o || !Array.isArray(o.reads)) return [];
    return o.reads.map((x) => String(x || '')).filter((x) => x.startsWith('/api/') && !x.startsWith('/api/v1/')).slice(0, 8);
  } catch { return []; }
}

function parsePlan(text) {
  const raw = String(text || '').trim();
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) {
    const candidates = [m[0], m[0].replace(/,\s*([}\]])/g, '$1')];
    for (const json of candidates) {
      try {
        const o = JSON.parse(json);
        if (o && Array.isArray(o.items)) return { summary: String(o.summary || '').slice(0, 600), items: o.items.slice(0, 8).map((x) => ({ title: String(x.title || '').slice(0, 100), priority: String(x.priority || 'P1').slice(0, 8), problem: String(x.problem || '').slice(0, 600), change: String(x.change || '').slice(0, 800), risk: String(x.risk || '').slice(0, 400), accept: String(x.accept || '').slice(0, 400) })) };
      } catch {}
    }
  }
  return { summary: raw.slice(0, 600), items: [] };
}
export function improvements(ctx) {
  const d = loadImprove(ctx);
  const st = load(ctx).settings || {};
  const batches = groupImprove(d.items);
  return {
    lastAt: d.lastAt,
    autoImprove: !!st.autoImprove,
    intervalHours: Number(st.improveHours || 24),
    limitBatches: MAX_IMPROVE_BATCHES,
    latestBatchId: batches[0]?.batchId || '',
    items: d.items,
    batches,
  };
}
export function removeImprovementBatch(ctx, batchId, session = {}) {
  const d = loadImprove(ctx);
  const target = String(batchId || '');
  const removed = d.items.filter((x) => String(x?.batchId || '') === target);
  if (!removed.length) throw Object.assign(new Error('体检清单不存在或已被清理'), { status: 404, code: 'ENOBATCH' });
  d.items = d.items.filter((x) => String(x?.batchId || '') !== target);
  saveImprove(ctx, d);
  ctx.audit?.('清理 AI 体检清单', `${new Date(removed[0]?.at || Date.now()).toLocaleString()} · ${removed.length} 个模型 · ${removed.reduce((n, x) => n + (x.items || []).length, 0)} 项`, {
    who: session?.user || 'ai-steward',
    actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai-steward'),
    after: { batchId: target, models: removed.length, remainingBatches: groupImprove(d.items).length },
  });
  return { ok: true, removedBatchId: target, removedModels: removed.length, items: d.items, batches: groupImprove(d.items), lastAt: d.lastAt };
}

export function removeImprovement(ctx, id, session = {}) {
  const d = loadImprove(ctx);
  const target = String(id || '');
  const idx = d.items.findIndex((x) => String(x?.id || '') === target);
  if (idx < 0) throw Object.assign(new Error('改进清单不存在或已被清理'), { status: 404, code: 'ENOIMPROVE' });
  const [removed] = d.items.splice(idx, 1);
  saveImprove(ctx, d);
  ctx.audit?.('清理 AI 改进清单', `${removed.providerName || '模型'} · ${removed.at ? new Date(removed.at).toLocaleString() : '未知时间'} · ${(removed.items || []).length} 项`, {
    who: session?.user || 'ai-steward',
    actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai-steward'),
    target: removed.providerId,
    after: { id: removed.id, batchId: removed.batchId, remaining: d.items.length },
  });
  return { ok: true, removedId: removed.id, items: d.items, lastAt: d.lastAt };
}

async function improveOne(ctx, p, key, trigger, context, batchId) {
  const sys = [
    '你是 FnBox（飞牛 fnOS 管理助手）的架构评审 Agent。目标：全范围只读分析现状，提出可落地的改进项，不自动改代码。',
    '你可以第一轮只输出 {"reads":["/api/..."]}（最多 8 个，必须来自给出的只读 API 目录），系统会真实读取后再次调用你；拿到结果后再给最终 JSON。',
    '严格输出 JSON：{"summary":"一句话结论","items":[{"title":"","priority":"P0/P1/P2","problem":"","change":"","risk":"","accept":""}]}，3-6 项，按优先级排序。',
    '重点看：安全边界、零依赖单进程可持续性、v1 API 契约、Procedure 复用、测试分层、移动端可用性、文档与发布治理。',
    '不要编造不存在的代码或已完成的指标；不确定时写“需验证”。',
  ].join('\n');
  let messages = [{ role: 'system', content: sys }, { role: 'user', content: '当前工程全范围只读快照：\n' + context }];
  let out = null;
  for (let round = 0; round < 2; round++) {
    out = await callProvider(ctx, p, key, messages, 6000);
    const reads = parseReads(out.content);
    if (!reads.length || !ctx.aiRead) break;
    const results = [];
    for (const path of reads) {
      try {
        const data = await ctx.aiRead(path);
        results.push({ path, data });
      } catch (e) {
        results.push({ path, error: String(e.message || e).slice(0, 200) });
      }
    }
    messages = messages.concat([
      { role: 'assistant', content: out.content.slice(0, 1200) },
      { role: 'user', content: '只读 API 结果（已截断）：\n' + JSON.stringify(results).slice(0, 8000) + '\n请基于这些真实结果输出最终改进 JSON。' },
    ]);
  }
  const plan = parsePlan(out.content);
  return { id: 'imp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6), batchId, at: Date.now(), trigger, providerId: p.id, providerName: p.name, model: out.model, content: out.content, summary: plan.summary, items: plan.items };
}

export async function runImprove(ctx, session = {}, trigger = 'manual', hooks = {}) {
  const d = load(ctx);
  const ids = selectedModels(d, 'improveModels');
  if (!ids.length) throw Object.assign(new Error('尚未选择 FnBox 优化模型，请先在 AI 管家勾选'), { status: 400, code: 'ENOPROVIDER' });
  const actor = session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai-steward');
  rate(ctx, actor, ids.length);
  const batchId = 'batch_' + Date.now().toString(36);
  const emit = (fn, value) => { try { fn?.(value); } catch {} };
  emit(hooks.onStart, { batchId, total: ids.length, trigger });
  emit(hooks.onPhase, { phase: 'context', batchId, total: ids.length });
  const context = await improveContext(ctx);
  emit(hooks.onPhase, { phase: 'models', batchId, total: ids.length });
  let done = 0;
  const tasks = ids.map(async (id) => {
    const { p, key } = providerById(ctx, id);
    if (!p.enabled) throw Object.assign(new Error(`模型「${p.name}」已停用`), { status: 400, code: 'EAIDISABLED' });
    if (!key) throw Object.assign(new Error(`模型「${p.name}」Key 不可用`), { status: 400, code: 'ENOKEY' });
    try {
      const rec = await improveOne(ctx, p, key, trigger, context, batchId);
      done += 1;
      emit(hooks.onProgress, { batchId, total: ids.length, done, providerId: id, providerName: p.name, ok: true });
      return rec;
    } catch (e) {
      done += 1;
      emit(hooks.onProgress, { batchId, total: ids.length, done, providerId: id, providerName: p.name, ok: false, error: String(e?.message || e).slice(0, 200), code: e?.code || 'EAICALL' });
      throw e;
    }
  });
  const results = await Promise.allSettled(tasks);
  const runs = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  const failures = results.map((x, i) => x.status === 'rejected' ? { providerId: ids[i], providerName: (d.providers.find((p) => p.id === ids[i]) || {}).name || ids[i], error: String(x.reason?.message || x.reason).slice(0, 300), code: x.reason?.code || 'EAICALL' } : null).filter(Boolean);
  if (runs.length) {
    const store = loadImprove(ctx);
    store.items = pruneImprove(runs.concat(store.items));
    store.lastAt = Math.max(...runs.map((r) => r.at));
    saveImprove(ctx, store);
    for (const rec of runs) {
      ctx.audit('AI 自动体检', `${rec.providerName} · ${trigger} · ${rec.items.length} 项建议`, { who: session?.user || 'ai-steward', actor, target: rec.providerId, after: { batchId, trigger, model: rec.model, items: rec.items.length } });
    }
  }
  for (const f of failures) {
    ctx.audit('AI 自动体检失败', `${f.providerId} · ${f.error}`, { who: session?.user || 'ai-steward', actor, target: f.providerId, danger: true, after: { batchId, trigger } });
  }
  if (!runs.length) throw Object.assign(new Error(failures[0] ? `模型「${failures[0].providerName}」体检失败：${failures[0].error}` : '所有优化模型调用失败'), { status: 502, code: 'EAICALL' });
  const first = runs[0];
  const at = Math.max(...runs.map((r) => r.at));
  return { ...first, batchId, at, trigger, runs, failures };
}

export function improveStatus(ctx) {
  const d = loadImprove(ctx);
  const batches = groupImprove(d.items);
  const total = Number(improveState.total || 0);
  return {
    ...improveState,
    percent: total ? Math.round((Number(improveState.done || 0) / total) * 100) : (improveState.running ? 0 : 100),
    latestBatchId: batches[0]?.batchId || '',
    batchCount: batches.length,
    itemCount: d.items.length,
    lastAt: d.lastAt,
  };
}

export function startImprove(ctx, session = {}, trigger = 'manual') {
  if (improveState.running) {
    throw Object.assign(new Error('已有体检正在进行，请等待完成或查看进度'), { status: 409, code: 'EBUSY', state: improveStatus(ctx) });
  }
  Object.assign(improveState, {
    running: true,
    ok: null,
    trigger,
    batchId: '',
    startedAt: Date.now(),
    finishedAt: 0,
    total: 0,
    done: 0,
    failures: [],
    error: null,
  });
  runImprove(ctx, session, trigger, {
    onStart: ({ batchId, total }) => Object.assign(improveState, { batchId, total }),
    onPhase: () => {},
    onProgress: ({ done, total, providerId, providerName, ok, error, code }) => {
      improveState.done = done;
      improveState.total = total;
      if (!ok) improveState.failures.push({ providerId, providerName, error, code });
    },
  }).then((result) => {
    Object.assign(improveState, {
      running: false,
      ok: true,
      finishedAt: Date.now(),
      batchId: result.batchId,
      total: (result.runs?.length || 0) + (result.failures?.length || 0) || improveState.total,
      done: (result.runs?.length || 0) + (result.failures?.length || 0) || improveState.done,
      failures: result.failures || [],
      error: null,
    });
  }).catch((e) => {
    Object.assign(improveState, {
      running: false,
      ok: false,
      finishedAt: Date.now(),
      failures: improveState.failures || [],
      error: { message: String(e?.message || e).slice(0, 300), code: e?.code || 'EAICALL', status: e?.status || 500 },
    });
  });
  return improveStatus(ctx);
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
      takeoverModels: selectedModels(d, 'takeoverModels'),
      improveModels: selectedModels(d, 'improveModels'),
      systemPrompt: String(s.systemPrompt || ''),
    },
    limits: { providers: MAX_PROVIDERS, reqPerMinute: REQ_LIMIT },
    coverage: catalogStats(ctx),
    note: '接管模型可并行对话；优化模型可全范围只读分析并按需请求全部 GET API；写操作仍需在界面 preview + 确认。',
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
  if (body.takeoverModels !== undefined) s.takeoverModels = uniqueIds(body.takeoverModels, d.providers);
  if (body.improveModels !== undefined) s.improveModels = uniqueIds(body.improveModels, d.providers);
  if (body.systemPrompt !== undefined) s.systemPrompt = String(body.systemPrompt || '').slice(0, 1500);
  d.settings = s;
  save(ctx, d);
  return status(ctx);
}

function rate(ctx, actor, count = 1) {
  const now = Date.now();
  const a = reqLog.get(actor) || [];
  const list = a.filter((t) => now - t < REQ_WINDOW);
  if (list.length + count > REQ_LIMIT) throw Object.assign(new Error('AI 请求过于频繁，请稍后再试'), { status: 429, code: 'ERATE' });
  for (let i = 0; i < count; i++) list.push(now);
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
  const choice = data?.choices?.[0] || {};
  const content = choice?.message?.content ?? choice?.text ?? '';
  const reasoning = choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? '';
  if (!content) {
    const why = reasoning ? '模型只返回推理内容、未给最终答案' : '模型返回为空';
    throw Object.assign(new Error(why + (choice?.finish_reason ? `（finish=${choice.finish_reason}）` : '')), { status: 502, code: 'EAICALL' });
  }
  return { content: String(content), model: data?.model || p.model, usage: data?.usage || null, finishReason: choice?.finish_reason || '', reasoning: String(reasoning || '') };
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
  const d = load(ctx);
  const ids = body.providerId ? [String(body.providerId)] : (Array.isArray(body.providerIds) ? uniqueIds(body.providerIds, d.providers) : selectedModels(d, 'takeoverModels'));
  if (!ids.length) throw Object.assign(new Error('尚未选择接管模型，请先在 AI 管家勾选'), { status: 400, code: 'ENOPROVIDER' });
  rate(ctx, actor, ids.length);
  const picked = ids.map((id) => providerById(ctx, id));
  for (const { p, key } of picked) {
    if (!p.enabled) throw Object.assign(new Error(`模型「${p.name}」已停用`), { status: 400, code: 'EAIDISABLED' });
    if (!key) throw Object.assign(new Error(`模型「${p.name}」Key 不可用`), { status: 400, code: 'ENOKEY' });
  }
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
  const results = await Promise.allSettled(picked.map(async ({ p, key }) => {
    const out = await callProvider(ctx, p, key, [{ role: 'system', content: sys }, ...messages], 700);
    return { providerId: p.id, providerName: p.name, providerModel: p.model, model: out.model, content: out.content, usage: out.usage || null };
  }));
  const answers = results.map((r, i) => r.status === 'fulfilled' ? { ...r.value, ok: true } : { providerId: picked[i].p.id, providerName: picked[i].p.name, providerModel: picked[i].p.model, ok: false, error: String(r.reason?.message || r.reason).slice(0, 300) });
  const successes = answers.filter((a) => a.ok);
  if (!successes.length) throw Object.assign(new Error('所有模型调用失败：' + answers.map((a) => `${a.providerName}=${a.error}`).join('；').slice(0, 500)), { status: 502, code: 'EAICALL' });
  const multi = successes.length > 1;
  const content = multi ? successes.map((a) => `### ${a.providerName} · ${a.providerModel}\n${a.content}`).join('\n\n') : successes[0].content;
  ctx.audit(multi ? 'AI 多模型对话' : 'AI 对话', `${successes.map((a) => a.providerName).join(' + ')} · ${messages.length} 条`, {
    actor, target: successes.map((a) => a.providerId).join(','),
    after: { providerIds: answers.map((a) => a.providerId), ok: successes.length, takeover: !!d.settings?.takeover },
  });
  return {
    mode: multi ? 'multi' : 'single', provider: publicProvider(picked[0].p), providers: picked.map(({ p }) => publicProvider(p)),
    content, answers, model: successes[0].model, usage: successes[0].usage || null, takeover: !!d.settings?.takeover,
  };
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
