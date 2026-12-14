import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';

const root = process.cwd();
const tmp = `/tmp/fnbox-it-${process.pid}`;
let proc; let base; let cookie = '';

function cookieFrom(res) {
  const raw = res.headers.get('set-cookie') ?? '';
  const pairs = raw.split(/,(?=\s*fnbox_)/).map((x) => x.split(';')[0].trim()).filter(Boolean);
  return pairs.join('; ');
}

async function req(p, opt = {}, csrf = '') {
  const headers = { 'x-trim-userid': '1000', 'x-trim-username': 'seven', 'x-trim-isadmin': '1', ...(cookie ? { cookie } : {}), ...(opt.headers ?? {}) };
  if (csrf) headers['x-fnbox-csrf'] = csrf;
  if (opt.body && !opt.headers?.['content-type']) headers['content-type'] = 'application/json';
  const r = await fetch(`${base}${p}`, { ...opt, headers });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = cookieFrom(r);
  return { r, j: await r.json() };
}

test.before(async () => {
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const d of ['var', 'etc', 'app']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  const port = 18700 + (process.pid % 100);
  base = `http://127.0.0.1:${port}`;
  // N-04 最小 env 增强（AC-SEC-006）：显式固定授权根为 tmp/var，并清空可能从宿主继承的
  // TRIM_PKGHOME / TRIM_DATA_SHARE_PATHS，使 src/config.ts:43 的 ALLOWED_ROOTS 固定为
  // [tmp/var, tmp/app]（APP_DEST=TRIM_APPDEST），不含 /etc；不改动任何既有断言/用例。
  proc = spawn(process.execPath, ['app/server/dist/index.js'], { env: { ...process.env, FNBOX_DEV_IDENTITY: '0', FNBOX_ACCESS_MODE: 'port', TRIM_SERVICE_PORT: String(port), TRIM_APPDEST: path.join(tmp, 'app'), TRIM_PKGVAR: path.join(tmp, 'var'), TRIM_PKGETC: path.join(tmp, 'etc'), TRIM_DATA_ACCESSIBLE_PATHS: path.join(tmp, 'var'), TRIM_PKGHOME: '', TRIM_DATA_SHARE_PATHS: '', FNBOX_PUBLIC_DIR: path.join(root, 'app/server/public'), FNBOX_MEDIA_ALLOWED_ROOTS: tmp }, stdio: 'ignore' });
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`${base}/api/health`); if (r.ok) return; } catch { /* wait */ } await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server not ready');
});
test.after(() => { proc?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('健康接口与安全头', async () => {
  const { r, j } = await req('/api/health');
  assert.equal(j.ok, true); assert.equal(j.version, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
  assert.match(r.headers.get('content-security-policy') ?? '', /default-src/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});
test('未认证请求被拒绝', async () => {
  const r = await fetch(`${base}/api/v1/nav`);
  assert.equal(r.status, 401);
});
test('AI 设置面板保存：掩码返回、留空不覆盖、CSRF 与管理员门禁', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const payload = {
    enabled: true,
    provider: 'local',
    name: 'QA Ollama',
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen2.5:7b',
    apiKey: 'qa-secret-key',
    fallback: { enabled: false, name: '', baseUrl: '', model: '', apiKey: '' },
  };
  const saved = await req('/api/v1/settings/ai', { method: 'POST', body: JSON.stringify(payload) }, csrf);
  assert.equal(saved.r.status, 200, JSON.stringify(saved.j));
  assert.equal(saved.j.data.ai.model, 'qwen2.5:7b');
  assert.equal(saved.j.data.ai.apiKey, '••••••');

  const persisted = JSON.parse(fs.readFileSync(path.join(tmp, 'etc', 'settings.json'), 'utf8'));
  assert.equal(persisted.ai.apiKey, 'qa-secret-key');

  const updated = await req('/api/v1/settings/ai', {
    method: 'POST',
    body: JSON.stringify({ ...payload, model: 'qwen2.5:14b', apiKey: '' }),
  }, csrf);
  assert.equal(updated.r.status, 200);
  assert.equal(updated.j.data.ai.model, 'qwen2.5:14b');
  assert.equal(updated.j.data.ai.apiKey, '••••••');
  const afterBlank = await req('/api/v1/settings');
  assert.equal(afterBlank.j.data.ai.model, 'qwen2.5:14b');
  assert.equal(afterBlank.j.data.ai.apiKey, '••••••');

  const noCsrf = await req('/api/v1/settings/ai', { method: 'POST', body: JSON.stringify(payload) });
  assert.equal(noCsrf.r.status, 403);
  const nonAdmin = await req('/api/v1/settings/ai', {
    method: 'POST',
    headers: { 'x-trim-isadmin': '0' },
    body: JSON.stringify(payload),
  }, csrf);
  assert.equal(nonAdmin.r.status, 403);
});
test('36 页导航与每页可渲染', async () => {
  const { j } = await req('/api/v1/nav');
  assert.equal(j.data.pages.length, 36);
  for (const p of j.data.pages) {
    const { r, j: pg } = await req(`/api/v1/pages/${p.id}`);
    assert.equal(r.status, 200, p.id); assert.equal(pg.data.id, p.id); assert.ok(pg.data.sections.length >= 1, p.id);
  }
});
test('体检 46 项与评分口径', async () => {
  const { j } = await req('/api/v1/checks');
  assert.equal(j.data.summary.total, 46); assert.equal(j.data.domains.length, 10);
  assert.equal(j.data.boundary, j.data.summary.info); assert.equal(j.data.verifiable, j.data.summary.total - j.data.summary.info);
  assert.equal(j.data.score, Math.max(0, 100 - j.data.summary.bad * 10 - j.data.summary.warn * 3));
  const verified = j.data.summary.ok + j.data.summary.warn + j.data.summary.bad;
  assert.equal(j.data.coverage, Math.round(verified / j.data.verifiable * 100));
});
test('plan 创建、乐观锁与执行', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const again = await req('/api/v1/session');
  assert.equal(again.j.data.csrf, csrf, '重复读取会话必须复用同一 CSRF');
  const plan = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'dark' } }) }, csrf);
  assert.equal(plan.j.ok, true, JSON.stringify(plan.j));
  const p = plan.j.data;
  const bad = await req(`/api/v1/plans/${p.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: 'stale' }) }, csrf);
  assert.equal(bad.r.status, 412);
  const good = await req(`/api/v1/plans/${p.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: p.resourceVersion }) }, csrf);
  assert.equal(good.j.data.state, 'applied'); assert.equal(good.j.data.result.theme, 'dark');
  assert.ok(!/adminPasswordHash":"[0-9a-f]{64}/.test(JSON.stringify(good.j)), '计划结果不能返回口令散列');
});
test('T4 实验能力显式开关与页面降级', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const before = await req('/api/v1/settings');
  assert.equal(before.j.data.experimental.t4, false);
  const plan = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { experimentalT4: true } }) }, csrf);
  const p = plan.j.data;
  const good = await req(`/api/v1/plans/${p.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: p.resourceVersion }) }, csrf);
  assert.equal(good.j.data.state, 'applied');
  assert.equal(good.j.data.result.experimental.t4, true);
  for (const id of ['appstore', 'users']) {
    const { r, j } = await req(`/api/v1/pages/${id}`);
    assert.equal(r.status, 200, id); assert.ok(j.data.sections.length >= 1, id);
  }
  const off = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { experimentalT4: false } }) }, csrf);
  await req(`/api/v1/plans/${off.j.data.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: off.j.data.resourceVersion }) }, csrf);
});
test('AI 主模型失败自动切换备用模型', async () => {
  const port = 19900 + (process.pid % 50);
  const mock = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '备用模型已接管' } }] }));
  });
  await new Promise((resolve) => mock.listen(port, '127.0.0.1', resolve));
  try {
    const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
    const params = {
      aiEnabled: true, aiProvider: 'openai-compatible', aiName: '主模型', aiBaseUrl: 'http://127.0.0.1:1/v1', aiModel: 'down', aiApiKey: 'x',
      fallbackEnabled: true, fallbackName: '备用模型', fallbackBaseUrl: `http://127.0.0.1:${port}/v1`, fallbackModel: 'backup', fallbackApiKey: 'y',
    };
    const plan = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params }) }, csrf);
    await req(`/api/v1/plans/${plan.j.data.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: plan.j.data.resourceVersion }) }, csrf);
    const { j } = await req('/api/v1/ai/ask', { method: 'POST', body: JSON.stringify({ question: '是否正常' }) }, csrf);
    assert.equal(j.ok, true, JSON.stringify(j));
    assert.equal(j.data.provider, '备用模型');
    assert.equal(j.data.answer, '备用模型已接管');
  } finally {
    await new Promise((resolve) => mock.close(resolve));
  }
});
test('AI 助手模型工具调用：只读工具执行、证据回灌与会话留痕', async () => {
  const port = 19920 + (process.pid % 50);
  const requests = [];
  const mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(raw || '{}');
      requests.push(payload);
      const hasToolMessage = (payload.messages ?? []).some((message) => message.role === 'tool');
      res.writeHead(200, { 'content-type': 'application/json' });
      if (!hasToolMessage) {
        res.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'metrics.read', arguments: '{"limit":3}' } }] } }],
        }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '工具结果已汇总：CPU 正常。' } }] }));
      }
    });
  });
  await new Promise((resolve) => mock.listen(port, '127.0.0.1', resolve));
  try {
    const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
    const params = {
      aiEnabled: true, aiProvider: 'openai-compatible', aiName: '工具模型', aiBaseUrl: `http://127.0.0.1:${port}/v1`, aiModel: 'tool-model', aiApiKey: 'x',
      fallbackEnabled: false,
    };
    const plan = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params }) }, csrf);
    await req(`/api/v1/plans/${plan.j.data.id}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: plan.j.data.resourceVersion }) }, csrf);
    const { j } = await req('/api/v1/ai/ask', { method: 'POST', body: JSON.stringify({ question: '检查指标' }) }, csrf);
    assert.equal(j.ok, true, JSON.stringify(j));
    assert.equal(j.data.answer, '工具结果已汇总：CPU 正常。');
    assert.equal(j.data.toolCalls.length, 1);
    assert.equal(j.data.toolCalls[0].name, 'metrics.read');
    assert.equal(j.data.toolCalls[0].status, 'ok');
    assert.match(j.data.toolCalls[0].summary, /CPU/);
    assert.equal(requests.length, 2);
    assert.ok(requests[1].messages.some((message) => message.role === 'tool' && message.tool_call_id === 'call_1'));
    const sessions = await req('/api/v1/ai/sessions');
    assert.equal(sessions.j.data[0].toolCalls.length, 1);
    const tools = await req('/api/v1/ai/tools');
    assert.equal(tools.j.data.length, 8);
    assert.ok(tools.j.data.every((tool) => tool.name.endsWith('.read')));
  } finally {
    await new Promise((resolve) => mock.close(resolve));
  }
});
test('AI 计划草案只生成预演，不创建或执行计划', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const before = await req('/api/v1/plans');
  const response = await req('/api/v1/ai/plan-draft', {
    method: 'POST',
    body: JSON.stringify({ question: '现在创建一个配置备份' }),
  }, csrf);
  assert.equal(response.j.ok, true, JSON.stringify(response.j));
  assert.equal(response.j.data.drafts.length, 1);
  assert.equal(response.j.data.drafts[0].kind, 'backup.create');
  assert.equal(response.j.data.drafts[0].target, 'new');
  const after = await req('/api/v1/plans');
  assert.equal(after.j.data.length, before.j.data.length);

  const forbidden = await req('/api/v1/ai/plan-draft', {
    method: 'POST',
    body: JSON.stringify({ question: '创建备份' }),
  });
  assert.equal(forbidden.r.status, 403);
});
test('AI 计划执行后只读核验备份结果', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const draftResponse = await req('/api/v1/ai/plan-draft', {
    method: 'POST',
    body: JSON.stringify({ question: '现在创建一个配置备份' }),
  }, csrf);
  const draft = draftResponse.j.data.drafts[0];
  assert.equal(draft.kind, 'backup.create');

  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: draft.kind, target: draft.target, params: draft.params }),
  }, csrf);
  assert.equal(created.j.ok, true, JSON.stringify(created.j));
  const plan = created.j.data;
  const applied = await req(`/api/v1/plans/${plan.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: plan.resourceVersion, confirm: 'YES' }),
  }, csrf);
  assert.equal(applied.j.data.state, 'applied', JSON.stringify(applied.j));

  const verified = await req(`/api/v1/plans/${plan.id}/verify`);
  assert.equal(verified.r.status, 200, JSON.stringify(verified.j));
  assert.equal(verified.j.data.ok, true, JSON.stringify(verified.j.data));
  assert.ok(verified.j.data.checks.some((check) => check.name.includes('备份记录') && check.ok));

  const pending = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } }),
  }, csrf);
  const pendingVerify = await req(`/api/v1/plans/${pending.j.data.id}/verify`);
  assert.equal(pendingVerify.r.status, 412);

  const pendingRollback = await req(`/api/v1/plans/${pending.j.data.id}/rollback-draft`, { method: 'POST' }, csrf);
  assert.equal(pendingRollback.r.status, 412);

  const guardPlan = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'guard.add', target: '198.51.100.77', params: { type: 'IP', reason: 'AI 回滚集成测试' } }),
  }, csrf);
  assert.equal(guardPlan.j.ok, true, JSON.stringify(guardPlan.j));
  const guardApplied = await req(`/api/v1/plans/${guardPlan.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: guardPlan.j.data.resourceVersion, confirm: 'YES' }),
  }, csrf);
  assert.equal(guardApplied.j.data.state, 'applied', JSON.stringify(guardApplied.j));

  const rollback = await req(`/api/v1/plans/${guardPlan.j.data.id}/rollback-draft`, { method: 'POST' }, csrf);
  assert.equal(rollback.r.status, 200, JSON.stringify(rollback.j));
  assert.equal(rollback.j.data.draft.kind, 'guard.remove');
  assert.equal(rollback.j.data.draft.target, '198.51.100.77');
  assert.equal(rollback.j.data.draft.params.type, 'IP');
});
test('通知中心 REST 与 WebSocket 实时推送', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const before = await req('/api/v1/notifications?limit=200');
  const beforeUnread = before.j.data.unread;
  const title = `集成测试通知-${Date.now()}`;
  const wsPort = new URL(base).port;
  const wsKey = crypto.randomBytes(16).toString('base64');
  let wsSocket;
  let wsBuffer = '';
  const wsReady = new Promise((resolve, reject) => {
    const wsReq = http.request({
      host: '127.0.0.1',
      port: wsPort,
      path: '/app/fnbox/ws',
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': wsKey,
        'Sec-WebSocket-Version': '13',
        'x-trim-userid': '1000',
        'x-trim-username': 'seven',
        'x-trim-isadmin': '1',
      },
    });
    wsReq.on('upgrade', (response, socket) => {
      assert.equal(response.statusCode, 101);
      wsSocket = socket;
      socket.on('data', (chunk) => { wsBuffer += chunk.toString('utf8'); });
      socket.on('error', reject);
      resolve();
    });
    wsReq.on('error', reject);
    wsReq.end();
  });
  await wsReady;
  try {
    const created = await req('/api/v1/notifications', {
      method: 'POST',
      body: JSON.stringify({ title, body: 'WebSocket 实时推送验证', level: 'info', source: 'integration-test' }),
    }, csrf);
    assert.equal(created.j.ok, true, JSON.stringify(created.j));
    const id = created.j.data.id;
    await new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (wsBuffer.includes(`"id":"${id}"`) && wsBuffer.includes(title)) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() - started > 5000) {
          clearInterval(timer);
          reject(new Error('WebSocket 未收到通知推送'));
        }
      }, 50);
    });

    const after = await req('/api/v1/notifications?limit=200');
    assert.equal(after.j.data.unread, beforeUnread + 1);

    const read = await req('/api/v1/notifications/read', { method: 'POST', body: JSON.stringify({ id }) }, csrf);
    assert.equal(read.j.data.read, true);
    const readList = await req('/api/v1/notifications?limit=200');
    assert.equal(readList.j.data.items.find((item) => item.id === id).read, true);

    await req('/api/v1/notifications/read', { method: 'POST', body: JSON.stringify({}) }, csrf);
    const removed = await req(`/api/v1/notifications/${id}`, { method: 'DELETE' }, csrf);
    assert.equal(removed.j.ok, true);
  } finally {
    wsSocket?.end();
  }
});
test('Idempotency-Key 复用同一计划', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const body = JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } });
  const a = await req('/api/v1/plans', { method: 'POST', headers: { 'idempotency-key': 'itest-1' }, body }, csrf);
  const b = await req('/api/v1/plans', { method: 'POST', headers: { 'idempotency-key': 'itest-1' }, body }, csrf);
  assert.equal(a.j.data.id, b.j.data.id);
});
test('CSRF 缺失时写操作被拒绝', async () => {
  const r = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } }) });
  assert.equal(r.r.status, 403);
});

test('fnpack 源 CRUD、同步、缓存与安装预览路由', async () => {
  const mock = http.createServer((req, res) => {
    if (req.url === '/fnpack.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        schema_version: '2.0',
        apps: { demo: { display_name: 'Demo', releases: { '1.0.0': { packages: { x86: { download_url: 'http://127.0.0.1:1/demo.fpk', size: 10 } } } } } },
      }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const mockPort = mock.address().port;
  try {
    const s = await req('/api/v1/session');
    const csrf = s.j.data.csrf;
    const created = await req('/api/v1/appstore/fnpack-sources', {
      method: 'POST',
      body: JSON.stringify({ name: '集成源', url: `http://127.0.0.1:${mockPort}/fnpack.json`, priority: 10, enabled: true, allowInternal: true }),
    }, csrf);
    assert.equal(created.r.status, 200, JSON.stringify(created.j));
    assert.equal(created.j.data.sources.length, 1);
    assert.equal(created.j.data.sources[0].type, 'fnpack');
    const id = created.j.data.sources[0].id;

    const list = await req('/api/v1/appstore/fnpack-sources');
    assert.equal(list.j.data.sources[0].id, id);

    const sync = await req(`/api/v1/appstore/fnpack-sources/${id}/sync`, { method: 'POST', body: '{}' }, csrf);
    assert.equal(sync.r.status, 200, JSON.stringify(sync.j));
    assert.equal(sync.j.data.apps.length, 1);

    const cache = await req(`/api/v1/appstore/fnpack-sources/${id}/cache`);
    assert.equal(cache.r.status, 200);
    assert.equal(cache.j.data.cache.apps.length, 1);

    const patched = await req(`/api/v1/appstore/fnpack-sources/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, csrf);
    assert.equal(patched.j.data.sources[0].enabled, false);

    const preview = await req('/api/v1/appstore/fnpack-install/preview', {
      method: 'POST',
      body: JSON.stringify({ sourceId: id, appKey: 'demo', version: '1.0.0' }),
    }, csrf);
    assert.ok([401, 403].includes(preview.r.status), `T5 未授权时应拒绝预览，实际 ${preview.r.status}`);

    const removed = await req(`/api/v1/appstore/fnpack-sources/${id}`, { method: 'DELETE' }, csrf);
    assert.equal(removed.r.status, 200);
    assert.equal(removed.j.data.sources.length, 0);
  } finally {
    await new Promise((resolve) => mock.close(resolve));
  }
});

test('任务 C：ipdb 状态、聚合、设置校验与损坏导入', async () => {
  const status = await req('/api/v1/access-map/ipdb/status');
  assert.equal(status.r.status, 200);
  assert.ok(['ip2region', 'country-fallback', 'unavailable'].includes(status.j.data.mode));
  assert.ok(Array.isArray(status.j.data.files));

  const aggregates = await req('/api/v1/access-map/aggregates?range=24h&decision=all&page=1&pageSize=20');
  assert.equal(aggregates.r.status, 200, JSON.stringify(aggregates.j));
  assert.equal(aggregates.j.data.range, '24h');
  assert.ok(Array.isArray(aggregates.j.data.cities));
  assert.equal(typeof aggregates.j.data.totalRecords, 'number');

  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const badSettings = await req('/api/v1/access-map/ipdb/settings', {
    method: 'PATCH',
    body: JSON.stringify({ v4Url: 'ftp://example.com/xdb', v4Sha256: 'abc' }),
  }, csrf);
  assert.equal(badSettings.r.status, 400);

  const validSettings = await req('/api/v1/access-map/ipdb/settings', {
    method: 'PATCH',
    body: JSON.stringify({
      v4Url: 'http://127.0.0.1:1/ip2region_v4.xdb',
      v4Sha256: 'a'.repeat(64),
      v6Url: '',
      v6Sha256: '',
    }),
  }, csrf);
  assert.equal(validSettings.r.status, 200, JSON.stringify(validSettings.j));
  assert.equal(validSettings.j.data.settings.v4Sha256, 'a'.repeat(64));

  const badImport = await req('/api/v1/access-map/ipdb/import?version=4', {
    method: 'POST',
    body: Buffer.from('not-an-xdb'),
    headers: { 'content-type': 'application/octet-stream' },
  }, csrf);
  assert.equal(badImport.r.status, 400);

  const missingCsrf = await req('/api/v1/access-map/ipdb/settings', {
    method: 'PATCH',
    body: JSON.stringify({ v4Url: '', v4Sha256: '' }),
  });
  assert.equal(missingCsrf.r.status, 403);
});

test('任务 B：restic 状态、仓库密文、路径预演、高危确认与 backrest 只读', async () => {
  const status = await req('/api/v1/restic/status');
  assert.equal(status.r.status, 200, JSON.stringify(status.j));
  assert.ok(['docker', 'unavailable'].includes(status.j.data.runtime.mode));
  assert.ok(Array.isArray(status.j.data.repos));
  assert.ok(Array.isArray(status.j.data.jobs));

  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const sourceDir = path.join(tmp, 'restic-source');
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.writeFileSync(path.join(sourceDir, 'a.txt'), 'integration');
  const repoDir = path.join(tmp, 'restic-repo');

  const rootRejected = await req('/api/v1/restic/repos', {
    method: 'POST',
    body: JSON.stringify({ name: 'root 拒绝', type: 'local', location: '/root/restic', password: 'password123' }),
  }, csrf);
  assert.equal(rootRejected.r.status, 400);

  const created = await req('/api/v1/restic/repos', {
    method: 'POST',
    body: JSON.stringify({ name: '集成仓库', type: 'local', location: repoDir, password: 'password123' }),
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  const repoId = created.j.data.repo.id;
  assert.equal(created.j.data.repo.hasPassword, true);
  assert.equal('passwordSealed' in created.j.data.repo, false);

  const list = await req('/api/v1/restic/repos');
  assert.equal(list.j.data.repos[0].id, repoId);
  assert.ok(!JSON.stringify(list.j).includes('password123'));

  const badJob = await req('/api/v1/restic/jobs', {
    method: 'POST',
    body: JSON.stringify({ repoId, name: 'root 路径任务', paths: ['/etc'], keepDaily: 1 }),
  }, csrf);
  assert.equal(badJob.r.status, 400);

  const job = await req('/api/v1/restic/jobs', {
    method: 'POST',
    body: JSON.stringify({ repoId, name: '集成任务', paths: [sourceDir], excludes: ['*.tmp'], keepDaily: 1, keepWeekly: 0, keepMonthly: 0, compression: 'auto' }),
  }, csrf);
  assert.equal(job.r.status, 200, JSON.stringify(job.j));
  assert.equal(job.j.data.job.paths[0], sourceDir);

  const missingCsrf = await req('/api/v1/restic/repos', {
    method: 'POST',
    body: JSON.stringify({ name: '无 CSRF', type: 'local', location: path.join(tmp, 'no-csrf'), password: 'password123' }),
  });
  assert.equal(missingCsrf.r.status, 403);

  const badDelete = await req(`/api/v1/restic/repos/${repoId}/snapshots/abc123def456789`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: 'YES' }),
  }, csrf);
  assert.equal(badDelete.r.status, 412);

  const badRestore = await req('/api/v1/restic/restore', {
    method: 'POST',
    body: JSON.stringify({ repoId, snapshotId: 'abc123def456789', mode: 'original', targetPath: sourceDir }),
  }, csrf);
  assert.equal(badRestore.r.status, 412);

  const backrest = await req('/api/v1/restic/backrest');
  assert.equal(backrest.r.status, 200);
  assert.equal(backrest.j.data.readOnly, true);
  assert.ok(backrest.j.data.note.includes('不会写入'));
});

test('联动媒体库 HTTP 路由：配置密文、扫描、预览、计划确认与复制执行', async () => {
  const status = await req('/api/v1/media-library/status');
  assert.equal(status.r.status, 200, JSON.stringify(status.j));
  assert.ok(status.j.data.config);
  assert.ok(Array.isArray(status.j.data.containers));

  const guides = await req('/api/v1/media-library/stack-guides');
  assert.equal(guides.r.status, 200, JSON.stringify(guides.j));
  assert.deepEqual(guides.j.data.guides.map((guide) => guide.id), [
    'moviepilot', 'emby', 'qbittorrent', 'jackett', 'flaresolverr', 'subfinder-pro',
  ]);
  assert.ok(guides.j.data.guides.every((guide) => guide.steps.length > 0 && guide.mpMappings.length > 0));

  const inspection = await req('/api/v1/media-library/stack-inspection');
  assert.equal(inspection.r.status, 200, JSON.stringify(inspection.j));
  assert.equal(inspection.j.data.readOnly, true);
  assert.equal(inspection.j.data.containers.length, 6);
  assert.equal(inspection.j.data.links.length, 5);
  assert.ok(Array.isArray(inspection.j.data.findings));
  assert.ok(inspection.j.data.boundary.length >= 3);
  assert.ok(inspection.j.data.summary);

  const configGet = await req('/api/v1/media-library/config');
  assert.equal(configGet.r.status, 200);
  assert.equal('apiKeySealed' in configGet.j.data.config.services.jellyfin, false);
  assert.ok(Array.isArray(configGet.j.data.config.catalog));
  const jellyfinCatalog = configGet.j.data.config.catalog.find((item) => item.kind === 'jellyfin');
  assert.ok(jellyfinCatalog.imageOptions.some((option) => option.source === 'linuxserver'));

  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const sourceRoot = path.join(tmp, 'media-source');
  const libraryRoot = path.join(tmp, 'media-library');
  const composeDir = path.join(tmp, 'media-compose');
  fs.mkdirSync(sourceRoot, { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, 'movie.mkv'), 'fake media payload');

  const saved = await req('/api/v1/media-library/config', {
    method: 'PUT',
    body: JSON.stringify({
      config: {
        downloadRoots: [sourceRoot],
        libraryRoots: [libraryRoot],
        tempRoots: [path.join(tmp, 'media-temp')],
        composeProject: 'fnbox-media-it',
        composeDir,
        timezone: 'Asia/Shanghai',
        puid: 1000,
        pgid: 1000,
        restartPolicy: 'unless-stopped',
        workflow: { hardlink: true, copyFallback: true, organize: false, requireConfirm: true },
        services: {
          jellyfin: {
            enabled: true,
            image: 'jellyfin/jellyfin:10.10.7',
            hostPort: 8096,
            containerPort: 8096,
            baseUrl: 'http://127.0.0.1:8096',
            volumePath: '/config',
            apiKey: 'integration-secret-key',
          },
        },
      },
    }),
  }, csrf);
  assert.equal(saved.r.status, 200, JSON.stringify(saved.j));
  assert.equal(saved.j.data.config.services.jellyfin.hasApiKey, true);
  assert.ok(!JSON.stringify(saved.j).includes('integration-secret-key'));

  const revealMissingCsrf = await req('/api/v1/media-library/config/reveal', {
    method: 'POST',
    body: JSON.stringify({ kind: 'jellyfin' }),
  });
  assert.equal(revealMissingCsrf.r.status, 403);
  const revealed = await req('/api/v1/media-library/config/reveal', {
    method: 'POST',
    body: JSON.stringify({ kind: 'jellyfin' }),
  }, csrf);
  assert.equal(revealed.r.status, 200, JSON.stringify(revealed.j));
  assert.equal(revealed.j.data.kind, 'jellyfin');
  assert.equal(revealed.j.data.apiKey, 'integration-secret-key');

  const scan = await req('/api/v1/media-library/scan', {
    method: 'POST',
    body: JSON.stringify({ roots: [sourceRoot], maxFiles: 100, maxDepth: 4 }),
  }, csrf);
  assert.equal(scan.r.status, 200, JSON.stringify(scan.j));
  assert.equal(scan.j.data.mediaCount, 1);

  const preview = await req('/api/v1/media-library/compose/preview', {
    method: 'POST',
    body: JSON.stringify({ services: ['jellyfin'], composeDir, project: 'fnbox-media-it' }),
  }, csrf);
  assert.equal(preview.r.status, 200, JSON.stringify(preview.j));
  assert.match(preview.j.data.composeYaml, /jellyfin\/jellyfin:10\.10\.7/);
  assert.equal(fs.existsSync(path.join(composeDir, 'docker-compose.yml')), false);

  const directoryTarget = path.join(tmp, 'media-dirs', 'downloads');
  const directoryPlan = await req('/api/v1/media-library/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'media.directories.ensure', params: { paths: [directoryTarget] } }),
  }, csrf);
  assert.equal(directoryPlan.r.status, 200, JSON.stringify(directoryPlan.j));
  const directoryId = directoryPlan.j.data.plan.id;
  const directoryVersion = directoryPlan.j.data.plan.resourceVersion;
  const badDirectoryApply = await req(`/api/v1/media-library/plans/${directoryId}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: directoryVersion, confirm: 'NO' }),
  }, csrf);
  assert.equal(badDirectoryApply.r.status, 412);
  assert.equal(fs.existsSync(directoryTarget), false);
  const directoryApply = await req(`/api/v1/media-library/plans/${directoryId}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: directoryVersion, confirm: 'YES' }),
  }, csrf);
  assert.equal(directoryApply.r.status, 200, JSON.stringify(directoryApply.j));
  assert.equal(fs.statSync(directoryTarget).isDirectory(), true);

  const copyTarget = path.join(tmp, 'media-copy-library');
  const hardlinkPlan = await req('/api/v1/media-library/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'media.hardlink.apply',
      params: { sourceRoot, targetRoot: copyTarget, mode: 'copy', maxFiles: 10 },
    }),
  }, csrf);
  assert.equal(hardlinkPlan.r.status, 200, JSON.stringify(hardlinkPlan.j));
  const hardlinkId = hardlinkPlan.j.data.plan.id;
  const hardlinkVersion = hardlinkPlan.j.data.plan.resourceVersion;
  const badHardlinkApply = await req(`/api/v1/media-library/plans/${hardlinkId}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: hardlinkVersion, confirm: 'YES' }),
  }, csrf);
  assert.equal(badHardlinkApply.r.status, 412);
  const hardlinkApply = await req(`/api/v1/media-library/plans/${hardlinkId}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: hardlinkVersion, confirm: 'APPLY' }),
  }, csrf);
  assert.equal(hardlinkApply.r.status, 200, JSON.stringify(hardlinkApply.j));
  const copiedFile = path.join(copyTarget, 'movie.mkv');
  assert.equal(fs.existsSync(copiedFile), true);
  assert.equal(fs.readFileSync(copiedFile, 'utf8'), 'fake media payload');
  assert.equal(hardlinkApply.j.data.plan.result.created, 1);

  const missingCsrf = await req('/api/v1/media-library/config', {
    method: 'PUT',
    body: JSON.stringify({ config: { composeProject: 'no-csrf' } }),
  });
  assert.equal(missingCsrf.r.status, 403);
});

// ===== IMP-001 安全红线集成用例（AC-SEC-001~007、AC-SEC-009）=====
// 复用上方 req() 助手、全局 cookie/csrf 与 before/after 夹具（tmp、端口 18700+pid%100），
// 不新起服务、不改端口逻辑；审计文件位于 <tmp>/var/audit/YYYY-MM-DD.jsonl。

function auditDir() { return path.join(tmp, 'var', 'audit'); }
function readAuditRows() {
  const dir = auditDir();
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return []; }
  const rows = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t) continue;
      try { rows.push(JSON.parse(t)); } catch { /* 跳过非 JSON 行 */ }
    }
  }
  return rows;
}
function auditSnapshot() {
  const dir = auditDir();
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return { count: 0, hash: '' }; }
  let count = 0;
  const h = crypto.createHash('sha256');
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    count += text.split('\n').filter((l) => l.trim()).length;
    h.update(f); h.update('\0'); h.update(text);
  }
  return { count, hash: h.digest('hex') };
}

test('安全红线：未认证请求 401（AC-SEC-001）', async () => {
  // 裸 fetch：不带 x-trim-* 头、不带 Cookie（不能用 req()，它会自动补身份头）。
  const nav = await fetch(`${base}/api/v1/nav`);
  const navJ = await nav.json();
  assert.equal(nav.status, 401);
  assert.equal(navJ.error?.code, 'FNBOX_UNAUTHORIZED');
  const exp = await fetch(`${base}/api/v1/audit/export`);
  const expJ = await exp.json();
  assert.equal(exp.status, 401);
  assert.equal(expJ.error?.code, 'FNBOX_UNAUTHORIZED');
  assert.ok(expJ.ok === false || !Array.isArray(expJ.data), '审计导出响应不得包含审计行数组');
  console.log('[AC-SEC-001] nav 与 audit/export 均 401 FNBOX_UNAUTHORIZED；audit/export 无审计行数组');
});

test('安全红线：缺失 CSRF 写请求 403 且 uiTheme 不变（AC-SEC-002）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const before = await req('/api/v1/settings');
  const beforeTheme = JSON.parse(JSON.stringify(before.j.data.uiTheme));
  // 带会话 Cookie 但不带 X-Fnbox-Csrf。
  const theme = await req('/api/v1/settings/theme', { method: 'POST', body: JSON.stringify({ mode: 'dark' }) });
  assert.equal(theme.r.status, 403);
  assert.equal(theme.j.error?.code, 'FNBOX_FORBIDDEN');
  const repos = await req('/api/v1/restic/repos', { method: 'POST', body: JSON.stringify({}) });
  assert.equal(repos.r.status, 403);
  assert.equal(repos.j.error?.code, 'FNBOX_FORBIDDEN');
  const after = await req('/api/v1/settings');
  assert.deepEqual(after.j.data.uiTheme, beforeTheme, 'CSRF 校验先于 body 解析与落库，uiTheme 不得变化');
  console.log('[AC-SEC-002] settings/theme 与 restic/repos 缺失 CSRF 均 403 FNBOX_FORBIDDEN；uiTheme 深比较不变');
});

test('安全红线：错误 CSRF 403 且当日审计无新增（AC-SEC-003）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const before = await req('/api/v1/settings');
  const beforeTheme = JSON.parse(JSON.stringify(before.j.data.uiTheme));
  const snapBefore = auditSnapshot();
  const wrong = await req('/api/v1/settings/theme', { method: 'POST', body: JSON.stringify({ mode: 'dark' }) }, 'wrong-token');
  assert.equal(wrong.r.status, 403);
  assert.equal(wrong.j.error?.code, 'FNBOX_FORBIDDEN');
  const after = await req('/api/v1/settings');
  assert.deepEqual(after.j.data.uiTheme, beforeTheme);
  const snapAfter = auditSnapshot();
  assert.equal(snapAfter.count, snapBefore.count, '错误 CSRF 失败先于任何写/审计，审计行数不得增加');
  assert.equal(snapAfter.hash, snapBefore.hash, '错误 CSRF 后审计 JSONL 内容哈希不得变化');
  console.log(`[AC-SEC-003] 错误 CSRF 403 FNBOX_FORBIDDEN；uiTheme 不变；审计行数 ${snapBefore.count}→${snapAfter.count}、内容哈希一致`);
});

test('安全红线：非管理员覆盖头 403 且计划不新增（AC-SEC-004）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const beforeList = await req('/api/v1/plans');
  const beforeCount = beforeList.j.data.length;
  // req() 默认头之后覆盖 x-trim-isadmin=0（身份以网关头为准，见 src/core/identity.ts:46）。
  const fw = await req('/api/v1/firewall', { headers: { 'x-trim-isadmin': '0' } }, csrf);
  assert.equal(fw.r.status, 403);
  assert.equal(fw.j.error?.code, 'FNBOX_FORBIDDEN');
  const create = await req('/api/v1/plans', {
    method: 'POST',
    headers: { 'x-trim-isadmin': '0' },
    body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'dark' } }),
  }, csrf);
  assert.equal(create.r.status, 403);
  assert.equal(create.j.error?.code, 'FNBOX_FORBIDDEN');
  const afterList = await req('/api/v1/plans');
  assert.equal(afterList.j.data.length, beforeCount, '非管理员创建计划被拒，计划列表不得新增');
  console.log(`[AC-SEC-004] firewall 与 plans POST 非管理员均 403 FNBOX_FORBIDDEN；计划数 ${beforeCount}→${afterList.j.data.length}`);
});

test('安全红线：不存在计划 apply 404 且无 plan.apply 审计（AC-SEC-005）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const missingId = 'PL-NO-SUCH-ID-0000';
  const res = await req(`/api/v1/plans/${missingId}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: 'x' }) }, csrf);
  assert.equal(res.r.status, 404);
  assert.equal(res.j.error?.code, 'FNBOX_NOT_FOUND');
  const rows = readAuditRows();
  const bad = rows.filter((r) => r.action === 'plan.apply' && r.detail && r.detail.planId === missingId);
  assert.equal(bad.length, 0, '不存在计划不得产生 plan.apply 审计记录');
  console.log('[AC-SEC-005] 未知计划 apply 返回 404 FNBOX_NOT_FOUND；审计无 target 匹配的 plan.apply');
});

test('安全红线：路径遍历 400/越权绝对路径 403 且无 root: 泄露（AC-SEC-006）', async () => {
  const trav = await req('/api/v1/files/download?path=' + encodeURIComponent('../../../../etc/passwd'));
  assert.equal(trav.r.status, 400);
  assert.equal(trav.j.error?.code, 'FNBOX_BAD_REQUEST');
  const abs = await req('/api/v1/files/download?path=' + encodeURIComponent('/etc/passwd'));
  assert.equal(abs.r.status, 403);
  assert.equal(abs.j.error?.code, 'FNBOX_FORBIDDEN');
  const contentTrav = await req('/api/v1/files/content?path=' + encodeURIComponent('../../etc/passwd'));
  assert.ok([400, 403].includes(contentTrav.r.status), `files/content 遍历应 400/403，实际 ${contentTrav.r.status}`);
  assert.ok(['FNBOX_BAD_REQUEST', 'FNBOX_FORBIDDEN'].includes(contentTrav.j.error?.code));
  for (const r of [trav, abs, contentTrav]) {
    assert.ok(!JSON.stringify(r.j).includes('root:'), '错误响应不得泄露 /etc/passwd 文件内容');
  }
  console.log(`[AC-SEC-006] download 遍历=${trav.r.status}/${trav.j.error?.code}，绝对越权=${abs.r.status}/${abs.j.error?.code}，content 遍历=${contentTrav.r.status}/${contentTrav.j.error?.code}；响应无 root: 泄露`);
});

test('安全红线：plan.apply 审计哈希链完整且 412 无成功 apply（AC-SEC-007）', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'dark' } }),
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  const planId = created.j.data.id;
  const version = created.j.data.resourceVersion;
  const applied = await req(`/api/v1/plans/${planId}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: version }) }, csrf);
  assert.equal(applied.r.status, 200, JSON.stringify(applied.j));
  assert.equal(applied.j.data.state, 'applied');

  const rows = readAuditRows();
  assert.ok(rows.length >= 1, '审计 JSONL 应至少有一条记录');
  const hex64 = /^[0-9a-f]{64}$/;
  for (let i = 0; i < rows.length; i += 1) {
    assert.ok(hex64.test(rows[i].hash), `第 ${i} 条审计 hash 应为 64 位十六进制`);
    assert.ok(typeof rows[i].prevHash === 'string' && rows[i].prevHash.length > 0, `第 ${i} 条审计应有 prevHash`);
    if (i === 0) assert.equal(rows[i].prevHash, 'GENESIS', '首条审计 prevHash 应为 GENESIS');
    else assert.equal(rows[i].prevHash, rows[i - 1].hash, '审计哈希链应逐条衔接');
  }
  const applyRecs = rows.filter((r) => r.action === 'plan.apply' && r.detail && r.detail.planId === planId);
  assert.ok(applyRecs.length >= 1, '应存在本次 plan.apply 成功审计');
  const rec = applyRecs[applyRecs.length - 1];
  assert.equal(rec.actor, 'seven', 'plan.apply 审计 actor 应为管理员用户名');
  assert.equal(rec.detail.planId, planId);

  // 412 乐观锁失败：另建一个计划，用错误 expectedVersion apply。
  const p2 = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } }),
  }, csrf);
  assert.equal(p2.r.status, 200, JSON.stringify(p2.j));
  const id2 = p2.j.data.id;
  const bad = await req(`/api/v1/plans/${id2}/apply`, { method: 'POST', body: JSON.stringify({ expectedVersion: 'stale-version' }) }, csrf);
  assert.equal(bad.r.status, 412);
  const rows2 = readAuditRows();
  const failedApply = rows2.filter((r) => r.action === 'plan.apply' && r.detail && r.detail.planId === id2);
  assert.equal(failedApply.length, 0, '412 失败的 apply 不得写成功 plan.apply 审计');
  const createRec = rows2.filter((r) => r.action === 'plan.create' && r.detail && r.detail.planId === id2);
  assert.ok(createRec.length >= 1, 'plan.create 审计应仍存在');
  console.log(`[AC-SEC-007] plan.apply ${planId} 成功，审计哈希链 ${rows.length} 条衔接、actor=seven；412 计划 ${id2} 无成功 apply（plan.create 仍在）`);
});

test('安全红线：能力缺失降级明确且不伪造数据（AC-SEC-009）', async () => {
  const caps = await req('/api/v1/capabilities');
  assert.equal(caps.r.status, 200);
  const t3 = caps.j.data?.t3;
  const restic = await req('/api/v1/restic/status');
  assert.equal(restic.r.status, 200, JSON.stringify(restic.j));
  const rt = restic.j.data.runtime;
  assert.ok(['docker', 'unavailable'].includes(rt.mode), `runtime.mode 非法：${rt.mode}`);
  assert.ok(Array.isArray(restic.j.data.repos), 'repos 应为数组');
  assert.ok(Array.isArray(restic.j.data.jobs), 'jobs 应为数组');
  if (rt.mode === 'unavailable') {
    assert.equal(rt.available, false, 'mode=unavailable 时 runtime.available 必须为 false');
    assert.ok(typeof rt.reason === 'string' && rt.reason.length > 0, 'unavailable 时 reason 应为非空字符串');
  } else {
    assert.equal(rt.available, true, 'mode=docker 时 runtime.available 应为 true');
  }
  const docker = await req('/api/v1/docker/containers');
  if (t3 && t3.ok === false) {
    assert.equal(docker.r.status, 503);
    assert.equal(docker.j.error?.code, 'FNBOX_CAPABILITY');
    assert.ok(docker.j.ok === false && !Array.isArray(docker.j.data), 't3 不可用时 503 响应不得返回伪造容器数组');
  } else {
    assert.equal(docker.r.status, 200);
    assert.ok(Array.isArray(docker.j.data), 't3 可用时应返回真实容器数组');
  }
  assert.ok(!/mock|fake-container|demo-container/i.test(JSON.stringify(docker.j)), '响应不得含 mock/demo 容器标识');
  console.log(`[AC-SEC-009] restic mode=${rt.mode} available=${rt.available} reason=${rt.reason ? '非空' : '空'}；t3.ok=${t3?.ok}；docker/containers=${docker.r.status}/${docker.j.error?.code ?? 'ok'}`);
});

// ===== IMP-002 第 5 步：审计导出 / 日志搜索 / pages-audit 管理员授权 + logs/search GET 守卫（AC-SEC-001~009）=====
// 复用文件顶部 req()/tmp/已启动服务，不新起服务、不改 before/after 夹具语义；用例名含 IMP-002 与 AC ID。

function imp002JsonlSnapshot(sub) {
  const dir = path.join(tmp, 'var', sub);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return { count: 0, hash: '' }; }
  let count = 0;
  const h = crypto.createHash('sha256');
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    count += text.split('\n').filter((l) => l.trim()).length;
    h.update(f); h.update('\0'); h.update(text);
  }
  return { count, hash: h.digest('hex') };
}

function imp002SeedMarkers(pid) {
  const day = new Date().toISOString().slice(0, 10); // 与 store.today() 的 UTC 日期口径一致
  const seed = (sub, row) => {
    const dir = path.join(tmp, 'var', sub);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${day}.jsonl`), JSON.stringify(row) + '\n', { mode: 0o600 });
  };
  const evtMarker = `evt-marker-${pid}`;
  const auditMarker = `audit-marker-${pid}`;
  const changeMarker = `change-marker-${pid}`;
  seed('events', { ts: new Date().toISOString(), kind: 'test', message: evtMarker, data: { marker: evtMarker } });
  seed('audit', { ts: new Date().toISOString(), actor: 'seed-admin', action: 'seed.marker', target: auditMarker, detail: { marker: auditMarker }, deviceUser: 'seed-admin', prevHash: 'GENESIS', hash: crypto.createHash('sha256').update(auditMarker).digest('hex') });
  seed('changes', { ts: new Date().toISOString(), actor: 'seed-admin', target: changeMarker, before: { marker: `${changeMarker}-before` }, after: { marker: `${changeMarker}-after` }, planId: `PL-SEED-${pid}` });
  return { evtMarker, auditMarker, changeMarker };
}

const IMP002_SENSITIVE_KEYS = ['prevHash', 'hash', 'actor', 'action', 'before', 'after', 'planId', 'deviceUser'];

test('IMP-002 AC-SEC-001：未认证访问 audit/export、logs/search、pages/audit 均 401 FNBOX_UNAUTHORIZED', async () => {
  const paths = [
    '/api/v1/audit/export',
    '/api/v1/logs/search?source=audit',
    '/api/v1/logs/search?source=changes',
    '/api/v1/logs/search?source=events',
    '/api/v1/pages/audit',
  ];
  for (const p of paths) {
    const r = await fetch(`${base}${p}`); // 裸 fetch：无 Cookie、无 x-trim-* 头
    const j = await r.json();
    assert.equal(r.status, 401, `${p} 应 401，实际 ${r.status}`);
    assert.equal(j.error?.code, 'FNBOX_UNAUTHORIZED', `${p} error.code`);
    assert.ok(j.ok === false || !Array.isArray(j.data), `${p} 不得返回数据数组`);
    assert.ok(!j.data?.sections, `${p} 不得返回 pages sections`);
  }
  console.log('[IMP-002 AC-SEC-001] 5 个端点未认证均 401 FNBOX_UNAUTHORIZED，无数据/sections');
});

test('IMP-002 AC-SEC-002：非管理员 audit/export 与 logs 敏感源 403 且无审计行', async () => {
  await req('/api/v1/session'); // 建立会话 Cookie（GET 不触发 CSRF）
  const nonAdmin = { headers: { 'x-trim-isadmin': '0' } };
  const exp = await req('/api/v1/audit/export', nonAdmin);
  assert.equal(exp.r.status, 403);
  assert.equal(exp.j.error?.code, 'FNBOX_FORBIDDEN');
  assert.ok(exp.j.ok === false || !Array.isArray(exp.j.data), 'audit/export 403 不得返回审计行数组');
  assert.ok(!JSON.stringify(exp.j).includes('prevHash'), 'audit/export 403 响应不得含 prevHash');
  for (const src of ['audit', 'changes']) {
    const r = await req(`/api/v1/logs/search?source=${src}`, nonAdmin);
    assert.equal(r.r.status, 403, `source=${src} 应 403`);
    assert.equal(r.j.error?.code, 'FNBOX_FORBIDDEN');
    assert.ok(!Array.isArray(r.j.data), `source=${src} 403 不得返回行数组`);
    assert.ok(!JSON.stringify(r.j).includes('prevHash'), `source=${src} 403 不得含 prevHash`);
  }
  console.log('[IMP-002 AC-SEC-002] 非管理员 audit/export 与 logs audit/changes 均 403 FNBOX_FORBIDDEN，无行数据');
});

test('IMP-002 AC-SEC-003：管理员 export 与 logs 三源 200、未知 source 400', async () => {
  const exp = await req('/api/v1/audit/export');
  assert.equal(exp.r.status, 200);
  assert.equal(exp.j.ok, true);
  assert.ok(Array.isArray(exp.j.data), 'audit/export 管理员应返回数组');
  for (const src of ['events', 'audit', 'changes']) {
    const r = await req(`/api/v1/logs/search?source=${src}`);
    assert.equal(r.r.status, 200, `source=${src} 管理员应 200，实际 ${r.r.status}`);
    assert.equal(r.j.ok, true);
    assert.ok(Array.isArray(r.j.data), `source=${src} 应返回数组`);
  }
  const bad = await req('/api/v1/logs/search?source=bogus');
  assert.equal(bad.r.status, 400);
  assert.equal(bad.j.error?.code, 'FNBOX_BAD_REQUEST');
  console.log('[IMP-002 AC-SEC-003] 管理员 export 与 logs 三源 200 数组；未知 source=400 FNBOX_BAD_REQUEST');
});

test('IMP-002 AC-SEC-005：管理员响应结构不变（信封/审计字段/hash 格式/200 上限）', async () => {
  const exp = await req('/api/v1/audit/export');
  assert.equal(exp.r.status, 200);
  assert.equal(exp.j.ok, true);
  assert.ok(Array.isArray(exp.j.data));
  for (const row of exp.j.data) {
    assert.ok(typeof row.ts === 'string' && typeof row.actor === 'string' && typeof row.action === 'string', '审计行应含 ts/actor/action');
    assert.ok(/^[0-9a-f]{64}$/.test(row.hash), '审计行 hash 应为 64hex（格式不变）');
    assert.ok(typeof row.prevHash === 'string', '审计行应含 prevHash');
  }
  for (const src of ['events', 'audit', 'changes']) {
    const r = await req(`/api/v1/logs/search?source=${src}`);
    assert.equal(r.r.status, 200);
    assert.equal(r.j.ok, true);
    assert.ok(Array.isArray(r.j.data));
    assert.ok(r.j.data.length <= 200, `logs/search ${src} 返回不得超过 200 条`);
  }
  console.log(`[IMP-002 AC-SEC-005] export ${exp.j.data.length} 行字段/hash 格式不变；logs 三源均 ≤200 数组`);
});

test('IMP-002 AC-SEC-004：events 分级开放与源隔离负向断言（marker 播种）', async () => {
  const pid = process.pid;
  const m = imp002SeedMarkers(pid);
  const nonAdmin = { headers: { 'x-trim-isadmin': '0' } };
  const naEvt = await req('/api/v1/logs/search?source=events', nonAdmin);
  assert.equal(naEvt.r.status, 200);
  assert.equal(naEvt.j.ok, true);
  assert.ok(Array.isArray(naEvt.j.data));
  const naText = JSON.stringify(naEvt.j);
  assert.ok(naText.includes(m.evtMarker), '非管理员 events 应读到播种 events marker');
  assert.ok(!naText.includes(m.auditMarker), 'events 响应不得含 audit marker（源隔离）');
  assert.ok(!naText.includes(m.changeMarker), 'events 响应不得含 changes marker（源隔离）');
  for (const row of naEvt.j.data) {
    for (const k of IMP002_SENSITIVE_KEYS) assert.equal(Object.prototype.hasOwnProperty.call(row, k), false, `events 记录不得含敏感键 ${k}`);
  }
  const adEvt = await req('/api/v1/logs/search?source=events');
  assert.equal(adEvt.r.status, 200);
  const adText = JSON.stringify(adEvt.j);
  assert.ok(adText.includes(m.evtMarker));
  assert.ok(!adText.includes(m.auditMarker) && !adText.includes(m.changeMarker));
  for (const row of adEvt.j.data) {
    for (const k of IMP002_SENSITIVE_KEYS) assert.equal(Object.prototype.hasOwnProperty.call(row, k), false);
  }
  const naAudit = await req('/api/v1/logs/search?source=audit', nonAdmin);
  assert.equal(naAudit.r.status, 403);
  assert.equal(naAudit.j.error?.code, 'FNBOX_FORBIDDEN');
  assert.ok(!JSON.stringify(naAudit.j).includes(m.auditMarker), '非管理员 audit 403 不得含 audit marker');
  const naChg = await req('/api/v1/logs/search?source=changes', nonAdmin);
  assert.equal(naChg.r.status, 403);
  assert.ok(!JSON.stringify(naChg.j).includes(m.changeMarker), '非管理员 changes 403 不得含 change marker');
  const adAudit = await req('/api/v1/logs/search?source=audit');
  assert.equal(adAudit.r.status, 200);
  assert.ok(JSON.stringify(adAudit.j).includes(m.auditMarker), '管理员 audit 应含播种 marker');
  const adChg = await req('/api/v1/logs/search?source=changes');
  assert.equal(adChg.r.status, 200);
  assert.ok(JSON.stringify(adChg.j).includes(m.changeMarker), '管理员 changes 应含播种 marker');
  const bad = await req('/api/v1/logs/search?source=bogus');
  assert.equal(bad.r.status, 400);
  assert.equal(bad.j.error?.code, 'FNBOX_BAD_REQUEST');
  console.log('[IMP-002 AC-SEC-004] events 对非管理员/管理员均 200 且无敏感键/异源 marker；audit/changes 非管理员 403 无 marker、管理员 200 含 marker；未知 source 400');
});

test('IMP-002 AC-SEC-006：pages/audit 三态与 id 级精确回归（logs/map/dashboard/access 仍 200）', async () => {
  const nonAdmin = { headers: { 'x-trim-isadmin': '0' } };
  const denied = await req('/api/v1/pages/audit', nonAdmin);
  assert.equal(denied.r.status, 403);
  assert.equal(denied.j.error?.code, 'FNBOX_FORBIDDEN');
  const deniedText = JSON.stringify(denied.j);
  assert.ok(!deniedText.includes('操作审计'), '非管理员 pages/audit 不得含“操作审计”区块');
  assert.ok(!deniedText.includes('变更回放'), '非管理员 pages/audit 不得含“变更回放”区块');
  for (const k of ['prevHash', 'hash', 'actor', 'action', 'before', 'after', 'planId', 'deviceUser']) {
    assert.ok(!deniedText.includes(k), `非管理员 pages/audit 响应不得含敏感字段 ${k}`);
  }
  assert.ok(!denied.j.data?.sections, '403 响应不得带 sections');
  const ok = await req('/api/v1/pages/audit');
  assert.equal(ok.r.status, 200, JSON.stringify(ok.j));
  assert.equal(ok.j.ok, true);
  assert.ok(Array.isArray(ok.j.data.sections), '管理员 pages/audit 应返回 sections 数组');
  const titles = ok.j.data.sections.map((s) => s.title).filter(Boolean);
  assert.ok(titles.some((t) => String(t).includes('操作审计')), '管理员 pages/audit 应含“操作审计”区块');
  assert.ok(titles.some((t) => String(t).includes('变更回放')), '管理员 pages/audit 应含“变更回放”区块');
  const tableTitles = ok.j.data.sections.filter((s) => s.type === 'table').map((s) => s.title);
  assert.ok(tableTitles.some((t) => String(t).includes('操作审计')) && tableTitles.some((t) => String(t).includes('变更回放')), '两区块应为 table 类型');
  for (const id of ['logs', 'map', 'dashboard', 'access']) {
    const r = await req(`/api/v1/pages/${id}`, nonAdmin);
    assert.equal(r.r.status, 200, `非管理员 /api/v1/pages/${id} 应仍 200，实际 ${r.r.status}`);
    assert.equal(r.j.data?.id, id);
  }
  console.log('[IMP-002 AC-SEC-006] pages/audit 非管理员 403 无区块/敏感字段、管理员 200 含两 table 区块；logs/map/dashboard/access 非管理员均 200');
});

test('IMP-002 AC-SEC-007：403 授权失败零写入，audit/changes 目录行数与 sha256 恒等', async () => {
  const beforeAudit = imp002JsonlSnapshot('audit');
  const beforeChanges = imp002JsonlSnapshot('changes');
  const nonAdmin = { headers: { 'x-trim-isadmin': '0' } };
  const calls = [
    ['/api/v1/audit/export', nonAdmin],
    ['/api/v1/logs/search?source=audit', nonAdmin],
    ['/api/v1/logs/search?source=changes', nonAdmin],
    ['/api/v1/pages/audit', nonAdmin],
  ];
  const results = [];
  for (const [p, opt] of calls) results.push(await req(p, opt));
  for (const r of results) assert.equal(r.r.status, 403);
  const afterAudit = imp002JsonlSnapshot('audit');
  const afterChanges = imp002JsonlSnapshot('changes');
  assert.equal(afterAudit.count, beforeAudit.count, '403 批次后 audit 行数不得变化');
  assert.equal(afterAudit.hash, beforeAudit.hash, '403 批次后 audit 内容 sha256 不得变化');
  assert.equal(afterChanges.count, beforeChanges.count, '403 批次后 changes 行数不得变化');
  assert.equal(afterChanges.hash, beforeChanges.hash, '403 批次后 changes 内容 sha256 不得变化');
  console.log(`[IMP-002 AC-SEC-007] 4 个 403 请求后 audit ${beforeAudit.count}→${afterAudit.count}、changes ${beforeChanges.count}→${afterChanges.count}，行数与哈希恒等（零写入）`);
});

test('IMP-002 AC-SEC-008：安全默认回归（未认证 401/CSRF 403/非管理员 403/路径遍历 400）', async () => {
  const unauth = await fetch(`${base}/api/v1/nav`);
  assert.equal(unauth.status, 401);
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const noCsrf = await req('/api/v1/settings/theme', { method: 'POST', body: JSON.stringify({ mode: 'dark' }) });
  assert.equal(noCsrf.r.status, 403);
  assert.equal(noCsrf.j.error?.code, 'FNBOX_FORBIDDEN');
  const nonAdminFw = await req('/api/v1/firewall', { headers: { 'x-trim-isadmin': '0' } }, csrf);
  assert.equal(nonAdminFw.r.status, 403);
  assert.equal(nonAdminFw.j.error?.code, 'FNBOX_FORBIDDEN');
  const trav = await req('/api/v1/files/download?path=' + encodeURIComponent('../../../../etc/passwd'));
  assert.equal(trav.r.status, 400);
  assert.equal(trav.j.error?.code, 'FNBOX_BAD_REQUEST');
  console.log('[IMP-002 AC-SEC-008] 未认证 401、缺失 CSRF 403、非管理员 firewall 403、路径遍历 400 均保持；IMP-001 全量用例由 test:integration 整体回归（RG-003）');
});

test('IMP-002 AC-SEC-009：logs/search 非 GET 落 404 且不返回数据，GET 仍 200', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const post = await req('/api/v1/logs/search', { method: 'POST', body: JSON.stringify({ source: 'events' }) }, csrf);
  assert.notEqual(post.r.status, 200, 'POST logs/search 不得被处理器接收为 200');
  assert.equal(post.r.status, 404);
  assert.equal(post.j.error?.code, 'FNBOX_NOT_FOUND');
  assert.ok(!Array.isArray(post.j.data), 'POST 404 响应不得含日志数组');
  const get = await req('/api/v1/logs/search?source=events');
  assert.equal(get.r.status, 200);
  assert.ok(Array.isArray(get.j.data));
  console.log('[IMP-002 AC-SEC-009] POST logs/search=404 FNBOX_NOT_FOUND 无数据；GET events 仍 200 数组');
});

test('fnpack 安装不再要求额外管理员口令，旧字段被忽略且无下载副作用', async () => {
  const s = await req('/api/v1/session');
  const csrf = s.j.data.csrf;
  const apply = (extra = {}) => req('/api/v1/appstore/fnpack-install/apply', {
    method: 'POST',
    body: JSON.stringify({ sourceId: 'imp-003-nonexistent-source', appKey: 'demo', version: '1.0.0', confirm: 'APPLY', ...extra }),
  }, csrf);
  const listFpk = (dir) => {
    const out = [];
    const walk = (d) => {
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.name.endsWith('.fpk')) out.push(f);
      }
    };
    walk(dir);
    return out;
  };
  const beforeFpk = listFpk(path.join(tmp, 'var'));

  const noPassword = await apply();
  assert.notEqual(noPassword.r.status, 403, `无额外口令不应被口令门拒绝，实际 ${noPassword.r.status}/${noPassword.j.error?.code}`);
  assert.notEqual(noPassword.j.error?.code, 'FNBOX_FORBIDDEN');

  const ignoredLegacyField = await apply({ adminPassword: 'whatever' });
  assert.notEqual(ignoredLegacyField.r.status, 403, `旧 adminPassword 字段应被忽略，实际 ${ignoredLegacyField.r.status}/${ignoredLegacyField.j.error?.code}`);
  assert.notEqual(ignoredLegacyField.j.error?.code, 'FNBOX_FORBIDDEN');

  const afterFpk = listFpk(path.join(tmp, 'var'));
  assert.deepEqual(afterFpk, beforeFpk, '预览失败时不得产生 FPK 下载/安装副作用');
  console.log(`[fnpack-no-admin-password] 无口令=${noPassword.r.status}/${noPassword.j.error?.code ?? 'ok'}；旧字段=${ignoredLegacyField.r.status}/${ignoredLegacyField.j.error?.code ?? 'ok'}；fpk 前后=${beforeFpk.length}/${afterFpk.length}`);
});

// ===== IMP-004a 集成用例（第5步实施自检）=====
// 每个 test 独立可被 `node --test --test-name-pattern="IMP-004a <ID>"` 过滤；
// 过滤运行是独立进程，test.before 按 process.pid 建隔离 tmp/端口，故每个用例自包含自播种。
function impReadJson(rel) {
  try { return JSON.parse(fs.readFileSync(path.join(tmp, 'var', rel), 'utf8')); } catch { return null; }
}
function impWriteJson(rel, obj) {
  const f = path.join(tmp, 'var', rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(obj, null, 2));
}
function impReadChanges() {
  const dir = path.join(tmp, 'var', 'changes');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return []; }
  const rows = [];
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      const t = line.trim();
      if (t) { try { rows.push(JSON.parse(t)); } catch { /* skip */ } }
    }
  }
  return rows;
}
async function impCsrf() {
  const s = await req('/api/v1/session');
  assert.equal(s.r.status, 200, JSON.stringify(s.j));
  return s.j.data.csrf;
}
async function impCreatePlan(csrf, url, body, headers = {}) {
  return req(url, { method: 'POST', headers, body: JSON.stringify(body) }, csrf);
}
async function impApply(csrf, planId, expectedVersion, extra = {}) {
  return req(`/api/v1/plans/${encodeURIComponent(planId)}/apply`, {
    method: 'POST', body: JSON.stringify({ expectedVersion, ...extra })
  }, csrf);
}
// 自播种：createPlan + apply 成功一个 task.create，返回 applied 计划（data.result=Task）。
async function impSeedTask(csrf, body = {}) {
  const payload = { name: `IMP-004a 任务 ${Date.now()}`, action: 'checks', intervalMinutes: 60, enabled: true, ...body };
  const c = await impCreatePlan(csrf, '/api/v1/tasks', payload);
  assert.equal(c.r.status, 200, `seed task createPlan: ${JSON.stringify(c.j)}`);
  const p = c.j.data;
  const a = await impApply(csrf, p.id, p.resourceVersion);
  assert.equal(a.r.status, 200, `seed task apply: ${JSON.stringify(a.j)}`);
  return a.j.data;
}
// 自播种：createPlan + apply 成功一个 backup.create，返回 applied 计划（data.result=BackupRecord）。
async function impSeedBackup(csrf, name = `IMP-004a 备份 ${Date.now()}`) {
  const c = await impCreatePlan(csrf, '/api/v1/backups', { name });
  assert.equal(c.r.status, 200, `seed backup createPlan: ${JSON.stringify(c.j)}`);
  const p = c.j.data;
  const a = await impApply(csrf, p.id, p.resourceVersion);
  assert.equal(a.r.status, 200, `seed backup apply: ${JSON.stringify(a.j)}`);
  return a.j.data;
}
async function impRaw(method, url, body) {
  const r = await fetch(`${base}${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  let j = null;
  try { j = await r.json(); } catch { /* non-json */ }
  return { r, j };
}

test('IMP-004a AC-002-TC task.create 计划强制全链路', async () => {
  const csrf = await impCsrf();
  const beforeCount = (impReadJson('tasks.json') ?? []).length;
  const c = await impCreatePlan(csrf, '/api/v1/tasks', { name: 'IMP-004a-TC', action: 'checks', intervalMinutes: 60, enabled: true });
  assert.equal(c.r.status, 200, JSON.stringify(c.j));
  const p = c.j.data;
  assert.equal(p.state, 'planned');
  assert.equal(p.kind, 'task.create');
  assert.equal(p.risk, 'yellow');
  assert.ok(p.resourceVersion, 'resourceVersion 非空');
  assert.equal((impReadJson('tasks.json') ?? []).length, beforeCount, '计划生成阶段不得落 tasks.json');
  const g = await req(`/api/v1/plans/${p.id}`);
  assert.equal(g.r.status, 200);
  assert.ok(g.j.data.summary && g.j.data.impacts && g.j.data.rollback, '预览含 summary/impacts/rollback');
  const bad = await impApply(csrf, p.id, 'stale-version');
  assert.equal(bad.r.status, 412);
  assert.equal((impReadJson('tasks.json') ?? []).length, beforeCount, '错误版本 apply 无副作用');
  const ok = await impApply(csrf, p.id, p.resourceVersion);
  assert.equal(ok.r.status, 200, JSON.stringify(ok.j));
  assert.equal(ok.j.data.state, 'applied');
  assert.ok(ok.j.data.result.id);
  assert.equal(ok.j.data.result.name, 'IMP-004a-TC');
  const list = await req('/api/v1/tasks');
  assert.ok(list.j.data.tasks.some((t) => t.id === ok.j.data.result.id), 'GET /api/v1/tasks 可见');
  const persisted = (impReadJson('tasks.json') ?? []).find((t) => t.id === ok.j.data.result.id);
  assert.ok(persisted && persisted.name === 'IMP-004a-TC', 'tasks.json 持久化');
  console.log('[AC-002-TC] planned/yellow → 预览 → 412 无副作用 → apply applied 落盘且 GET 可见');
});

test('IMP-004a AC-002-TU task.update 计划强制全链路', async () => {
  const csrf = await impCsrf();
  const seeded = await impSeedTask(csrf, { name: 'IMP-004a-TU' });
  const taskId = seeded.result.id;
  const before = (await req('/api/v1/tasks')).j.data.tasks.find((t) => t.id === taskId);
  const c = await req(`/api/v1/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify({ enabled: !before.enabled }) }, csrf);
  assert.equal(c.r.status, 200, JSON.stringify(c.j));
  const p = c.j.data;
  assert.equal(p.kind, 'task.update');
  assert.equal(p.risk, 'yellow');
  assert.equal(p.state, 'planned');
  assert.equal(p.resourceVersion, before.updatedAt, 'resourceVersion 等于任务 updatedAt');
  const mid = (await req('/api/v1/tasks')).j.data.tasks.find((t) => t.id === taskId);
  assert.equal(mid.enabled, before.enabled, 'apply 前字段不变');
  const g = await req(`/api/v1/plans/${p.id}`);
  assert.equal(g.r.status, 200);
  const bad = await impApply(csrf, p.id, 'stale-version');
  assert.equal(bad.r.status, 412);
  const ok = await impApply(csrf, p.id, p.resourceVersion);
  assert.equal(ok.r.status, 200, JSON.stringify(ok.j));
  assert.equal(ok.j.data.state, 'applied');
  assert.equal(ok.j.data.result.enabled, !before.enabled);
  const after = (await req('/api/v1/tasks')).j.data.tasks.find((t) => t.id === taskId);
  assert.equal(after.enabled, !before.enabled);
  const persisted = (impReadJson('tasks.json') ?? []).find((t) => t.id === taskId);
  assert.equal(persisted.enabled, !before.enabled);
  console.log('[AC-002-TU] PATCH 计划 rv=updatedAt → 预览/412 → apply 更新 enabled 并持久化');
});

test('IMP-004a AC-002-TD task.delete 计划强制全链路且无级联删历史', async () => {
  const csrf = await impCsrf();
  const seeded = await impSeedTask(csrf, { name: 'IMP-004a-TD' });
  const taskId = seeded.result.id;
  // 经 /run 产生一条真实运行历史（自播种，不依赖其他用例）。
  const run = await req(`/api/v1/tasks/${taskId}/run`, { method: 'POST', body: '{}' }, csrf);
  assert.equal(run.r.status, 200, JSON.stringify(run.j));
  const runsBefore = impReadJson('task-runs.json') ?? [];
  assert.ok(runsBefore.some((r) => r.taskId === taskId), '应已产生 task-runs 历史');
  const before = (await req('/api/v1/tasks')).j.data.tasks.find((t) => t.id === taskId);
  const c = await req(`/api/v1/tasks/${taskId}`, { method: 'DELETE' }, csrf);
  assert.equal(c.r.status, 200, JSON.stringify(c.j));
  const p = c.j.data;
  assert.equal(p.kind, 'task.delete');
  assert.equal(p.risk, 'red');
  assert.equal(p.state, 'planned');
  assert.ok(p.resourceVersion);
  const mid = (await req('/api/v1/tasks')).j.data.tasks.find((t) => t.id === taskId);
  assert.ok(mid, 'apply 前任务仍在');
  const g = await req(`/api/v1/plans/${p.id}`);
  assert.equal(g.r.status, 200);
  const ok = await impApply(csrf, p.id, p.resourceVersion, { confirm: 'APPLY' });
  assert.equal(ok.r.status, 200, JSON.stringify(ok.j));
  assert.equal(ok.j.data.state, 'applied');
  assert.deepEqual(ok.j.data.result, { deleted: taskId });
  const afterList = (await req('/api/v1/tasks')).j.data.tasks;
  assert.ok(!afterList.some((t) => t.id === taskId), 'GET 不再可见');
  assert.ok(!(impReadJson('tasks.json') ?? []).some((t) => t.id === taskId), 'tasks.json 已移除');
  const runsAfter = impReadJson('task-runs.json') ?? [];
  assert.ok(runsAfter.some((r) => r.taskId === taskId), 'deleteTask 无级联，task-runs 历史保留');
  console.log('[AC-002-TD] red 计划 → APPLY apply → 删除并保留 task-runs 历史');
});

test('IMP-004a AC-003-BC backup.create 计划强制全链路', async () => {
  const csrf = await impCsrf();
  const beforeCount = (impReadJson('backups.json') ?? []).length;
  const c = await impCreatePlan(csrf, '/api/v1/backups', { name: 'IMP-004a-BC' });
  assert.equal(c.r.status, 200, JSON.stringify(c.j));
  const p = c.j.data;
  assert.equal(p.state, 'planned');
  assert.equal(p.kind, 'backup.create');
  assert.equal(p.risk, 'yellow');
  assert.equal((impReadJson('backups.json') ?? []).length, beforeCount, '计划生成阶段不写 backups.json');
  const g = await req(`/api/v1/plans/${p.id}`);
  assert.equal(g.r.status, 200);
  const bad = await impApply(csrf, p.id, 'stale-version');
  assert.equal(bad.r.status, 412);
  const ok = await impApply(csrf, p.id, p.resourceVersion);
  assert.equal(ok.r.status, 200, JSON.stringify(ok.j));
  assert.equal(ok.j.data.state, 'applied');
  const rec = ok.j.data.result;
  assert.equal(rec.status, 'success');
  assert.ok(rec.id && rec.files >= 0 && typeof rec.bytes === 'number' && rec.path);
  assert.ok(fs.existsSync(path.join(tmp, 'var', 'backups', rec.id)), '备份目录存在');
  const list = await req('/api/v1/backups');
  assert.ok(list.j.data.backups.some((b) => b.id === rec.id), 'GET /api/v1/backups 可见');
  console.log('[AC-003-BC] backup.create planned/yellow → 预览/412 → apply success 落盘且目录存在');
});

test('IMP-004a AC-003-BV backup.verify 计划强制全链路', async () => {
  const csrf = await impCsrf();
  const seeded = await impSeedBackup(csrf, 'IMP-004a-BV');
  const backupId = seeded.result.id;
  const beforeV = (impReadJson('verifications.json') ?? []).length;
  const c = await req(`/api/v1/backups/${backupId}/verify`, { method: 'POST' }, csrf);
  assert.equal(c.r.status, 200, JSON.stringify(c.j));
  const p = c.j.data;
  assert.equal(p.kind, 'backup.verify');
  assert.equal(p.risk, 'green');
  assert.equal(p.state, 'planned');
  assert.equal(p.resourceVersion, seeded.result.at, 'resourceVersion 等于备份 at');
  assert.equal((impReadJson('verifications.json') ?? []).length, beforeV, 'apply 前不写校验行');
  const g = await req(`/api/v1/plans/${p.id}`);
  assert.equal(g.r.status, 200);
  const bad = await impApply(csrf, p.id, 'stale-version');
  assert.equal(bad.r.status, 412);
  const ok = await impApply(csrf, p.id, p.resourceVersion);
  assert.equal(ok.r.status, 200, JSON.stringify(ok.j));
  assert.equal(ok.j.data.state, 'applied');
  assert.equal(ok.j.data.result.result, 'pass');
  const verifs = impReadJson('verifications.json') ?? [];
  assert.ok(verifs.some((v) => v.backupId === backupId), 'verifications.json 追加校验行');
  const list = await req('/api/v1/backups');
  assert.ok(list.j.data.verifications.some((v) => v.backupId === backupId), 'GET 校验可见');
  console.log('[AC-003-BV] backup.verify green 计划 → apply pass 并追加 verifications');
});

test('IMP-004a AC-004-TC task.create 成功响应契约与持久化', async () => {
  const csrf = await impCsrf();
  const applied = await impSeedTask(csrf, { name: 'IMP-004a-004TC' });
  for (const k of ['id', 'kind', 'target', 'risk', 'state', 'resourceVersion', 'result', 'actor', 'createdAt']) {
    assert.ok(applied[k] !== undefined, `Plan 缺字段 ${k}`);
  }
  assert.equal(applied.state, 'applied');
  const t = applied.result;
  for (const k of ['id', 'name', 'action', 'intervalMinutes', 'enabled', 'createdAt', 'updatedAt']) {
    assert.ok(t[k] !== undefined, `Task 缺字段 ${k}`);
  }
  const fileTask = (impReadJson('tasks.json') ?? []).find((x) => x.id === t.id);
  assert.ok(fileTask && fileTask.name === t.name, 'tasks.json 与响应一致');
  const getTask = (await req('/api/v1/tasks')).j.data.tasks.find((x) => x.id === t.id);
  assert.ok(getTask && getTask.name === t.name, 'GET 与响应一致');
  assert.ok(!/adminPasswordHash/.test(JSON.stringify(applied)), '响应不得含口令散列');
  console.log('[AC-004-TC] apply 信封/Task 字段齐全，文件与 GET 一致，无敏感泄露');
});

test('IMP-004a AC-004-TU task.update 成功响应契约与持久化', async () => {
  const csrf = await impCsrf();
  const seeded = await impSeedTask(csrf, { name: 'IMP-004a-004TU' });
  const taskId = seeded.result.id;
  const c = await req(`/api/v1/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify({ intervalMinutes: 30 }) }, csrf);
  const p = c.j.data;
  const applied = await impApply(csrf, p.id, p.resourceVersion);
  assert.equal(applied.r.status ?? 200, 200);
  const plan = applied.j.data;
  assert.equal(plan.state, 'applied');
  assert.equal(plan.result.intervalMinutes, 30);
  assert.ok(plan.result.updatedAt);
  const fileTask = (impReadJson('tasks.json') ?? []).find((x) => x.id === taskId);
  assert.equal(fileTask.intervalMinutes, 30);
  const getTask = (await req('/api/v1/tasks')).j.data.tasks.find((x) => x.id === taskId);
  assert.equal(getTask.intervalMinutes, 30);
  assert.ok(!/adminPasswordHash/.test(JSON.stringify(plan)));
  console.log('[AC-004-TU] 更新后 Task 字段持久化，文件/GET 一致');
});

test('IMP-004a AC-004-TD task.delete 成功响应契约与持久化', async () => {
  const csrf = await impCsrf();
  const seeded = await impSeedTask(csrf, { name: 'IMP-004a-004TD' });
  const taskId = seeded.result.id;
  await req(`/api/v1/tasks/${taskId}/run`, { method: 'POST', body: '{}' }, csrf);
  const c = await req(`/api/v1/tasks/${taskId}`, { method: 'DELETE' }, csrf);
  const p = c.j.data;
  const applied = await impApply(csrf, p.id, p.resourceVersion, { confirm: 'APPLY' });
  assert.equal(applied.r.status, 200, JSON.stringify(applied.j));
  assert.deepEqual(applied.j.data.result, { deleted: taskId });
  assert.ok(!(impReadJson('tasks.json') ?? []).some((t) => t.id === taskId));
  assert.ok(!(await req('/api/v1/tasks')).j.data.tasks.some((t) => t.id === taskId));
  assert.ok((impReadJson('task-runs.json') ?? []).some((r) => r.taskId === taskId), '历史保留');
  assert.ok(!/adminPasswordHash/.test(JSON.stringify(applied.j)));
  console.log('[AC-004-TD] result={deleted:id}，tasks.json/GET 移除，task-runs 保留');
});

test('IMP-004a AC-004-BC backup.create 成功响应契约与持久化', async () => {
  const csrf = await impCsrf();
  const applied = await impSeedBackup(csrf, 'IMP-004a-004BC');
  const rec = applied.result;
  for (const k of ['id', 'name', 'at', 'path', 'bytes', 'files', 'status']) {
    assert.ok(rec[k] !== undefined, `BackupRecord 缺字段 ${k}`);
  }
  assert.equal(rec.status, 'success');
  const fileRec = (impReadJson('backups.json') ?? []).find((b) => b.id === rec.id);
  assert.ok(fileRec && fileRec.path === rec.path, 'backups.json 与响应一致');
  assert.ok(fs.existsSync(rec.path), '备份目录存在');
  const getRec = (await req('/api/v1/backups')).j.data.backups.find((b) => b.id === rec.id);
  assert.ok(getRec && getRec.name === rec.name, 'GET 与响应一致');
  assert.ok(!/adminPasswordHash/.test(JSON.stringify(applied)));
  console.log('[AC-004-BC] BackupRecord 字段齐全，backups.json/目录/GET 三证一致');
});

test('IMP-004a AC-004-BV backup.verify 成功响应契约与持久化', async () => {
  const csrf = await impCsrf();
  const seeded = await impSeedBackup(csrf, 'IMP-004a-004BV');
  const backupId = seeded.result.id;
  const c = await req(`/api/v1/backups/${backupId}/verify`, { method: 'POST' }, csrf);
  const p = c.j.data;
  const applied = await impApply(csrf, p.id, p.resourceVersion);
  assert.equal(applied.r.status, 200, JSON.stringify(applied.j));
  const row = applied.j.data.result;
  for (const k of ['id', 'backupId', 'target', 'result', 'detail', 'at']) {
    assert.ok(row[k] !== undefined, `校验行缺字段 ${k}`);
  }
  assert.equal(row.result, 'pass');
  assert.ok((impReadJson('verifications.json') ?? []).some((v) => v.id === row.id));
  assert.ok((await req('/api/v1/backups')).j.data.verifications.some((v) => v.id === row.id));
  assert.ok(!/adminPasswordHash/.test(JSON.stringify(applied.j)));
  console.log('[AC-004-BV] 校验行字段齐全，verifications.json 与 GET 一致');
});

function impDataSnapshot() {
  return {
    tasks: JSON.stringify(impReadJson('tasks.json')),
    backups: JSON.stringify(impReadJson('backups.json')),
    verifs: JSON.stringify(impReadJson('verifications.json')),
    changes: impReadChanges().length,
    audits: readAuditRows().length
  };
}
const IMP_FIVE = [
  ['POST', '/api/v1/tasks', { name: 'IMP-004a-SEC', action: 'checks', intervalMinutes: 60, enabled: true }],
  ['PATCH', '/api/v1/tasks/T-imp004a', { enabled: false }],
  ['DELETE', '/api/v1/tasks/T-imp004a', null],
  ['POST', '/api/v1/backups', { name: 'IMP-004a-SEC' }],
  ['POST', '/api/v1/backups/BK-imp004a/verify', null]
];

test('IMP-004a AC-SEC-001 五端点未认证 401 且零写入', async () => {
  const before = impDataSnapshot();
  for (const [method, url, body] of IMP_FIVE) {
    const r = await impRaw(method, url, body);
    assert.equal(r.r.status, 401, `${method} ${url} 应 401，实得 ${r.r.status}`);
    assert.equal(r.j?.error?.code, 'FNBOX_UNAUTHORIZED');
  }
  const after = impDataSnapshot();
  assert.deepEqual(after, before, '未认证不得产生任何数据/审计/账本写入');
  console.log('[AC-SEC-001] 五端点未认证均 401 FNBOX_UNAUTHORIZED，快照零变化');
});

test('IMP-004a AC-SEC-002 五端点非管理员 403 且零写入', async () => {
  const csrf = await impCsrf();
  const before = impDataSnapshot();
  const planCountBefore = (await req('/api/v1/plans')).j.data.length;
  for (const [method, url, body] of IMP_FIVE) {
    const r = await req(url, { method, headers: { 'x-trim-isadmin': '0' }, body: body ? JSON.stringify(body) : undefined }, csrf);
    assert.equal(r.r.status, 403, `${method} ${url} 应 403，实得 ${r.r.status}`);
    assert.equal(r.j?.error?.code, 'FNBOX_FORBIDDEN');
  }
  const after = impDataSnapshot();
  assert.deepEqual(after, before, '非管理员不得产生写入');
  const planCountAfter = (await req('/api/v1/plans')).j.data.length;
  assert.equal(planCountAfter, planCountBefore, '非管理员不得创建计划');
  console.log('[AC-SEC-002] 五端点非管理员均 403 FNBOX_FORBIDDEN，计划数与数据快照不变');
});

test('IMP-004a AC-SEC-003 五端点缺/错 CSRF 403 且零写入', async () => {
  const csrf = await impCsrf();
  const before = impDataSnapshot();
  for (const [method, url, body] of IMP_FIVE) {
    const missing = await req(url, { method, body: body ? JSON.stringify(body) : undefined }, '');
    assert.equal(missing.r.status, 403, `${method} ${url} 缺 CSRF 应 403`);
    assert.equal(missing.j?.error?.code, 'FNBOX_FORBIDDEN');
    const wrong = await req(url, { method, body: body ? JSON.stringify(body) : undefined }, 'wrong-csrf-token');
    assert.equal(wrong.r.status, 403, `${method} ${url} 错 CSRF 应 403`);
    assert.equal(wrong.j?.error?.code, 'FNBOX_FORBIDDEN');
  }
  const after = impDataSnapshot();
  assert.deepEqual(after, before, 'CSRF 失败不得产生写入');
  console.log('[AC-SEC-003] 五端点缺/错 CSRF 均 403，审计与数据快照不变');
});

test('IMP-004a AC-SEC-004 五端点 resourceVersion 乐观锁与过期语义', async () => {
  const csrf = await impCsrf();
  const taskUp = await impSeedTask(csrf, { name: 'IMP-004a-SEC004-U' });
  const taskDel = await impSeedTask(csrf, { name: 'IMP-004a-SEC004-D' });
  const backup = await impSeedBackup(csrf, 'IMP-004a-SEC004-B');
  const planUp = (await req(`/api/v1/tasks/${taskUp.result.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, csrf)).j.data;
  const planDel = (await req(`/api/v1/tasks/${taskDel.result.id}`, { method: 'DELETE' }, csrf)).j.data;
  const planVer = (await req(`/api/v1/backups/${backup.result.id}/verify`, { method: 'POST' }, csrf)).j.data;
  // 错误版本 → 412，且无成功 plan.apply 审计/账本。
  const staleUp = await impApply(csrf, planUp.id, 'stale');
  const staleDel = await impApply(csrf, planDel.id, 'stale', { confirm: 'APPLY' });
  const staleVer = await impApply(csrf, planVer.id, 'stale');
  assert.equal(staleUp.r.status, 412);
  assert.equal(staleDel.r.status, 412);
  assert.equal(staleVer.r.status, 412);
  const audits = readAuditRows();
  for (const pid of [planUp.id, planDel.id, planVer.id]) {
    assert.ok(!audits.some((a) => a.action === 'plan.apply' && a.detail?.planId === pid), `失败版本不得写成功 plan.apply：${pid}`);
    assert.ok(!impReadChanges().some((c) => c.planId === pid), `失败版本不得写 change：${pid}`);
  }
  // 正确版本逐条 apply 成功（delete 带 APPLY）。
  const okUp = await impApply(csrf, planUp.id, planUp.resourceVersion);
  assert.equal(okUp.r.status, 200, JSON.stringify(okUp.j));
  const okDel = await impApply(csrf, planDel.id, planDel.resourceVersion, { confirm: 'APPLY' });
  assert.equal(okDel.r.status, 200, JSON.stringify(okDel.j));
  const okVer = await impApply(csrf, planVer.id, planVer.resourceVersion);
  assert.equal(okVer.r.status, 200, JSON.stringify(okVer.j));
  console.log('[AC-SEC-004] 三动作错误版本 412 无副作用，正确版本逐条 apply 成功');
});

test('IMP-004a AC-SEC-005 红级确认词与黄/绿级免确认', async () => {
  const csrf = await impCsrf();
  // task.delete 红级：缺/错确认词一律拒绝，任务保留。
  const delTask = await impSeedTask(csrf, { name: 'IMP-004a-SEC005-D' });
  const delPlan = (await req(`/api/v1/tasks/${delTask.result.id}`, { method: 'DELETE' }, csrf)).j.data;
  for (const confirm of [undefined, 'NO', 'YES', 'apply']) {
    const r = await impApply(csrf, delPlan.id, delPlan.resourceVersion, confirm === undefined ? {} : { confirm });
    assert.equal(r.r.status, 412, `confirm=${JSON.stringify(confirm)} 应 412`);
    assert.ok((await req('/api/v1/tasks')).j.data.tasks.some((t) => t.id === delTask.result.id), '拒绝后任务仍在');
  }
  const okDel = await impApply(csrf, delPlan.id, delPlan.resourceVersion, { confirm: 'APPLY' });
  assert.equal(okDel.r.status, 200, JSON.stringify(okDel.j));
  // 黄级 task.create / task.update 与绿级 backup.verify、黄级 backup.create 免确认。
  const tc = await impCreatePlan(csrf, '/api/v1/tasks', { name: 'IMP-004a-SEC005-TC', action: 'checks', intervalMinutes: 60, enabled: true });
  assert.equal((await impApply(csrf, tc.j.data.id, tc.j.data.resourceVersion)).r.status, 200);
  const upTask = await impSeedTask(csrf, { name: 'IMP-004a-SEC005-TU' });
  const upPlan = (await req(`/api/v1/tasks/${upTask.result.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, csrf)).j.data;
  assert.equal((await impApply(csrf, upPlan.id, upPlan.resourceVersion)).r.status, 200);
  const bc = await impCreatePlan(csrf, '/api/v1/backups', { name: 'IMP-004a-SEC005-BC' });
  assert.equal((await impApply(csrf, bc.j.data.id, bc.j.data.resourceVersion)).r.status, 200);
  const bvBackup = await impSeedBackup(csrf, 'IMP-004a-SEC005-BV');
  const bvPlan = (await req(`/api/v1/backups/${bvBackup.result.id}/verify`, { method: 'POST' }, csrf)).j.data;
  assert.equal((await impApply(csrf, bvPlan.id, bvPlan.resourceVersion)).r.status, 200);
  console.log('[AC-SEC-005] delete 缺/错确认 412 且保留，APPLY 成功；黄/绿动作免确认成功');
});

function impAssertAuditChain() {
  const rows = readAuditRows();
  assert.ok(rows.length > 0, '审计行非空');
  // 全量 npm run test:integration 时，IMP-002 既有用例（tests/integration.test.mjs 约 :688）
  // 会向审计 JSONL 注入一条合成 seed.marker 夹具（prevHash=GENESIS、hash 为测试自造），
  // 用于审计导出/搜索测试；它不是产品 audit() 写入。这里对所有真实审计行严格校验哈希格式与
  // 逐条衔接，仅豁免该测试夹具自身的 prevHash 链接；其后真实行的 prevHash 仍指向上一原始行 hash。
  const isSeedFixture = (a) => a.action === 'seed.marker' && a.actor === 'seed-admin';
  let prevRawHash = null;
  for (let i = 0; i < rows.length; i += 1) {
    const a = rows[i];
    assert.match(String(a.hash), /^[0-9a-f]{64}$/, `第 ${i} 条审计 hash 应为 64hex`);
    assert.ok(typeof a.prevHash === 'string' && a.prevHash.length > 0, `第 ${i} 条审计应有 prevHash`);
    if (i === 0) {
      assert.ok(a.prevHash === 'GENESIS' || /^0{64}$/.test(String(a.prevHash)), '首行 prevHash 应为创世标记');
    } else if (!isSeedFixture(a)) {
      assert.equal(a.prevHash, prevRawHash, `审计链断裂于 ${a.action}@${a.ts}`);
    }
    prevRawHash = a.hash;
  }
  return rows;
}

test('IMP-004a AC-SEC-006 五动作成功审计哈希链与失败不写成功审计', async () => {
  const csrf = await impCsrf();
  // 逐条成功 apply 五动作。
  const tc = await impSeedTask(csrf, { name: 'IMP-004a-SEC006-TC' });
  const tuTask = await impSeedTask(csrf, { name: 'IMP-004a-SEC006-TU' });
  const tuPlan = (await req(`/api/v1/tasks/${tuTask.result.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, csrf)).j.data;
  const tu = await impApply(csrf, tuPlan.id, tuPlan.resourceVersion);
  assert.equal(tu.r.status, 200);
  const tdTask = await impSeedTask(csrf, { name: 'IMP-004a-SEC006-TD' });
  const tdPlan = (await req(`/api/v1/tasks/${tdTask.result.id}`, { method: 'DELETE' }, csrf)).j.data;
  const td = await impApply(csrf, tdPlan.id, tdPlan.resourceVersion, { confirm: 'APPLY' });
  assert.equal(td.r.status, 200);
  const bc = await impSeedBackup(csrf, 'IMP-004a-SEC006-BC');
  const bvPlan = (await req(`/api/v1/backups/${bc.result.id}/verify`, { method: 'POST' }, csrf)).j.data;
  const bv = await impApply(csrf, bvPlan.id, bvPlan.resourceVersion);
  assert.equal(bv.r.status, 200);
  const rows = impAssertAuditChain();
  for (const [kind, pid] of [
    ['task.create', tc.id], ['task.update', tuPlan.id], ['task.delete', tdPlan.id],
    ['backup.create', bc.id], ['backup.verify', bvPlan.id]
  ]) {
    const hit = rows.find((a) => a.action === 'plan.apply' && a.detail?.planId === pid && a.detail?.kind === kind);
    assert.ok(hit, `缺少成功 plan.apply 审计：${kind} ${pid}`);
    assert.equal(hit.actor, 'seven');
  }
  // 失败 apply（错误版本 412）不得写成功 plan.apply。
  const failPlan = (await impCreatePlan(csrf, '/api/v1/tasks', { name: 'IMP-004a-SEC006-FAIL', action: 'checks', intervalMinutes: 60, enabled: true })).j.data;
  const failApply = await impApply(csrf, failPlan.id, 'stale');
  assert.equal(failApply.r.status, 412);
  const rows2 = readAuditRows();
  assert.ok(!rows2.some((a) => a.action === 'plan.apply' && a.detail?.planId === failPlan.id), '失败 apply 不得写成功 plan.apply 审计');
  impAssertAuditChain();
  console.log('[AC-SEC-006] 五动作 plan.apply 审计齐全且 actor=seven，哈希链连续；412 失败无成功审计');
});

test('IMP-004a AC-SEC-007 change 账本成功/失败字段与零绕过', async () => {
  const csrf = await impCsrf();
  // 成功路径写账本。
  const tc = await impSeedTask(csrf, { name: 'IMP-004a-SEC007-TC' });
  const tdTask = await impSeedTask(csrf, { name: 'IMP-004a-SEC007-TD' });
  const tdPlan = (await req(`/api/v1/tasks/${tdTask.result.id}`, { method: 'DELETE' }, csrf)).j.data;
  const td = await impApply(csrf, tdPlan.id, tdPlan.resourceVersion, { confirm: 'APPLY' });
  assert.equal(td.r.status, 200);
  const bc = await impSeedBackup(csrf, 'IMP-004a-SEC007-BC');
  const bvPlan = (await req(`/api/v1/backups/${bc.result.id}/verify`, { method: 'POST' }, csrf)).j.data;
  const bv = await impApply(csrf, bvPlan.id, bvPlan.resourceVersion);
  assert.equal(bv.r.status, 200);
  const changes = impReadChanges();
  const byPlan = (pid) => changes.find((c) => c.planId === pid);
  for (const pid of [tc.id, tdPlan.id, bc.id, bvPlan.id]) {
    const row = byPlan(pid);
    assert.ok(row, `成功 apply 缺 change 账本：${pid}`);
    assert.ok(row.ts && row.actor === 'seven' && row.target && row.before !== undefined && row.after !== undefined, '账本字段不全');
  }
  assert.deepEqual(byPlan(tdPlan.id).after, { deleted: tdTask.result.id });
  assert.ok(byPlan(bc.id).after && byPlan(bc.id).after.id === bc.result.id);
  assert.ok(byPlan(bvPlan.id).after && byPlan(bvPlan.id).after.result === 'pass');
  // 失败路径不写账本：412 版本不符。
  const stalePlan = (await impCreatePlan(csrf, '/api/v1/tasks', { name: 'IMP-004a-SEC007-S', action: 'checks', intervalMinutes: 60, enabled: true })).j.data;
  assert.equal((await impApply(csrf, stalePlan.id, 'stale')).r.status, 412);
  assert.ok(!impReadChanges().some((c) => c.planId === stalePlan.id));
  // 失败路径：非管理员 403（路由中间件，根本不进 applyPlan）。
  const before403 = impReadChanges().length;
  const r403 = await req('/api/v1/tasks', { method: 'POST', headers: { 'x-trim-isadmin': '0' }, body: JSON.stringify({ name: 'x', action: 'checks' }) }, csrf);
  assert.equal(r403.r.status, 403);
  assert.equal(impReadChanges().length, before403);
  // 失败路径：delete 缺确认词 412。
  const badDelTask = await impSeedTask(csrf, { name: 'IMP-004a-SEC007-DD' });
  const badDelPlan = (await req(`/api/v1/tasks/${badDelTask.result.id}`, { method: 'DELETE' }, csrf)).j.data;
  assert.equal((await impApply(csrf, badDelPlan.id, badDelPlan.resourceVersion)).r.status, 412);
  assert.ok(!impReadChanges().some((c) => c.planId === badDelPlan.id));
  // 失败路径：backup.create 域失败（故障注入）不写成功账本。
  const backupsDir = path.join(tmp, 'var', 'backups');
  fs.rmSync(backupsDir, { recursive: true, force: true });
  fs.writeFileSync(backupsDir, 'imp-004a-fault');
  let faultPid = null;
  try {
    const fp = (await impCreatePlan(csrf, '/api/v1/backups', { name: 'IMP-004a-SEC007-FAULT' })).j.data;
    faultPid = fp.id;
    const fa = await impApply(csrf, fp.id, fp.resourceVersion);
    assert.equal(fa.r.status, 500);
    assert.ok(!impReadChanges().some((c) => c.planId === faultPid), '域失败不得写成功 change 账本');
  } finally {
    fs.rmSync(backupsDir, { force: true });
  }
  console.log('[AC-SEC-007] 成功 apply 账本字段齐全；412/403/缺确认/域失败均无成功账本');
});

test('IMP-004a AC-SEC-008 Idempotency-Key 五端点幂等与重复 apply', async () => {
  const csrf = await impCsrf();
  // 通用 POST /api/v1/plans 同 key 两次返回同一 plan id。
  const genericKey = `idem-generic-${Date.now()}`;
  const genericBody = { kind: 'task.create', target: 'idem-generic', params: { name: 'IMP-004a-IDEM-G', action: 'checks', intervalMinutes: 60, enabled: true } };
  const g1 = await req('/api/v1/plans', { method: 'POST', headers: { 'Idempotency-Key': genericKey }, body: JSON.stringify(genericBody) }, csrf);
  const g2 = await req('/api/v1/plans', { method: 'POST', headers: { 'Idempotency-Key': genericKey }, body: JSON.stringify(genericBody) }, csrf);
  assert.equal(g1.r.status, 200);
  assert.equal(g2.r.status, 200);
  assert.equal(g1.j.data.id, g2.j.data.id, '通用计划同 key 必须返回同一 plan id');
  // 五路由透传 Idempotency-Key，同 key 两次同一 plan id。
  const cases = [
    ['POST', '/api/v1/tasks', { name: 'IMP-004a-IDEM-TC', action: 'checks', intervalMinutes: 60, enabled: true }],
    ['PATCH', '/api/v1/tasks/T-idem', { enabled: false }],
    ['DELETE', '/api/v1/tasks/T-idem', null],
    ['POST', '/api/v1/backups', { name: 'IMP-004a-IDEM-BC' }],
    ['POST', '/api/v1/backups/BK-idem/verify', null]
  ];
  for (const [method, url, body] of cases) {
    const key = `idem-${method}-${url}-${Date.now()}`;
    const opt = { method, headers: { 'Idempotency-Key': key }, body: body ? JSON.stringify(body) : undefined };
    const r1 = await req(url, opt, csrf);
    const r2 = await req(url, opt, csrf);
    assert.equal(r1.r.status, 200, `${method} ${url} 首次应 200：${JSON.stringify(r1.j)}`);
    assert.equal(r2.r.status, 200, `${method} ${url} 二次应 200`);
    assert.equal(r1.j.data.id, r2.j.data.id, `${method} ${url} 同 key 必须同一 plan id`);
  }
  // 已 applied 计划重复 apply：200 且不重复落记录/审计/账本。
  const seeded = await impSeedTask(csrf, { name: 'IMP-004a-IDEM-REAPPLY' });
  const tasksBefore = (impReadJson('tasks.json') ?? []).length;
  const auditsBefore = readAuditRows().length;
  const changesBefore = impReadChanges().length;
  const re = await impApply(csrf, seeded.id, seeded.resourceVersion);
  assert.equal(re.r.status, 200);
  assert.equal(re.j.data.state, 'applied');
  assert.equal((impReadJson('tasks.json') ?? []).length, tasksBefore);
  assert.equal(readAuditRows().length, auditsBefore, '重复 apply 不得重复写 plan.apply 审计');
  assert.equal(impReadChanges().length, changesBefore, '重复 apply 不得重复写 change 账本');
  console.log('[AC-SEC-008] 通用+五路由同 key 幂等同一 plan id；applied 重复 apply 无重复副作用');
});

test('IMP-004a AC-SEC-009 失败/降级诚实语义与 backup 故障注入', async () => {
  const csrf = await impCsrf();
  // 步骤1：task.create 域校验失败（空名称）→ 400，plan failed，无成功审计/账本。
  const tc = (await impCreatePlan(csrf, '/api/v1/tasks', { name: '', action: 'checks', intervalMinutes: 60, enabled: true })).j.data;
  const tcApply = await impApply(csrf, tc.id, tc.resourceVersion);
  assert.equal(tcApply.r.status, 400);
  assert.equal(tcApply.j.error.code, 'FNBOX_BAD_REQUEST');
  const tcGet = await req(`/api/v1/plans/${tc.id}`);
  assert.equal(tcGet.j.data.state, 'failed');
  assert.ok(!(impReadJson('tasks.json') ?? []).some((t) => t.name === ''));
  assert.ok(!readAuditRows().some((a) => a.action === 'plan.apply' && a.detail?.planId === tc.id));
  assert.ok(!impReadChanges().some((c) => c.planId === tc.id));
  // 步骤2：task.update / task.delete 目标不存在 → 404，plan failed。
  const miss = `T-missing-${Date.now()}`;
  const tu = (await req(`/api/v1/tasks/${miss}`, { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, csrf)).j.data;
  const tuApply = await impApply(csrf, tu.id, tu.resourceVersion);
  assert.equal(tuApply.r.status, 404);
  assert.equal((await req(`/api/v1/plans/${tu.id}`)).j.data.state, 'failed');
  const td = (await req(`/api/v1/tasks/${miss}`, { method: 'DELETE' }, csrf)).j.data;
  // delete 为红级：先带 APPLY 通过确认门，才会到达域内“任务不存在”检查并返回 404。
  const tdApply = await impApply(csrf, td.id, td.resourceVersion, { confirm: 'APPLY' });
  assert.equal(tdApply.r.status, 404);
  assert.equal((await req(`/api/v1/plans/${td.id}`)).j.data.state, 'failed');
  // 步骤3：backup.verify 备份记录缺失 → 404，verifications 不增。
  const bvBefore = (impReadJson('verifications.json') ?? []).length;
  const bv = (await req(`/api/v1/backups/BK-missing-${Date.now()}/verify`, { method: 'POST' }, csrf)).j.data;
  const bvApply = await impApply(csrf, bv.id, bv.resourceVersion);
  assert.equal(bvApply.r.status, 404);
  assert.equal((await req(`/api/v1/plans/${bv.id}`)).j.data.state, 'failed');
  assert.equal((impReadJson('verifications.json') ?? []).length, bvBefore);
  // 步骤4：backup.create 故障注入（backups 目录被普通文件占位 → ENOTDIR）。
  const backupsDir = path.join(tmp, 'var', 'backups');
  fs.rmSync(backupsDir, { recursive: true, force: true });
  fs.writeFileSync(backupsDir, 'imp-004a-fault');
  const faultPid = `BK-fault-${Date.now()}`;
  let faultPlanId = null;
  try {
    const fc = (await impCreatePlan(csrf, '/api/v1/backups', { name: 'IMP-004a-FAULT' })).j.data;
    faultPlanId = fc.id;
    const fa = await impApply(csrf, fc.id, fc.resourceVersion);
    // apply 错误信封：ok=false、HTTP 500、error.code=FNBOX_INTERNAL、无 data 字段（fail() 结构）。
    assert.equal(fa.r.status, 500);
    assert.equal(fa.j.ok, false);
    assert.equal(fa.j.error.code, 'FNBOX_INTERNAL');
    assert.equal(fa.j.data, undefined, '错误信封不得带 data.state');
    // 失败计划状态经 GET 回读断言（apply 响应体无 data）。
    const fg = await req(`/api/v1/plans/${fc.id}`);
    assert.equal(fg.r.status, 200);
    assert.equal(fg.j.data.state, 'failed');
    assert.ok(fg.j.data.error && fg.j.data.error.code === 'FNBOX_INTERNAL');
    // 不写成功 change 账本 / 成功 plan.apply 审计。
    assert.ok(!impReadChanges().some((c) => c.planId === fc.id));
    assert.ok(!readAuditRows().some((a) => a.action === 'plan.apply' && a.detail?.planId === fc.id));
    // 域内 failed 备份记录与 backup.create 失败审计保留。
    const recs = impReadJson('backups.json') ?? [];
    assert.ok(recs.some((r) => r.status === 'failed'), '域内 failed 备份记录保留');
    assert.ok(readAuditRows().some((a) => a.action === 'backup.create' && a.detail?.status === 'failed'), 'backup.create 失败审计保留');
    impAssertAuditChain();
  } finally {
    fs.rmSync(backupsDir, { force: true });
  }
  // 步骤5：backup.verify 业务 result='fail'（目录无可校验文件）但 apply 成功。
  const badId = `BK-bad-${Date.now()}`;
  const badDir = path.join(tmp, 'var', 'backups', badId);
  fs.mkdirSync(badDir, { recursive: true });
  fs.writeFileSync(path.join(badDir, 'readme.txt'), 'no-json');
  const existingBackups = impReadJson('backups.json') ?? [];
  impWriteJson('backups.json', [...existingBackups, { id: badId, name: 'bad', at: new Date().toISOString(), path: badDir, bytes: 0, files: 0, status: 'success' }]);
  try {
    const vc = (await req(`/api/v1/backups/${badId}/verify`, { method: 'POST' }, csrf)).j.data;
    const va = await impApply(csrf, vc.id, vc.resourceVersion);
    assert.equal(va.r.status, 200, JSON.stringify(va.j));
    assert.equal(va.j.data.state, 'applied');
    assert.equal(va.j.data.result.result, 'fail', '业务校验失败不得伪装成域异常');
    assert.ok((impReadJson('verifications.json') ?? []).some((v) => v.backupId === badId && v.result === 'fail'));
    assert.ok(readAuditRows().some((a) => a.action === 'plan.apply' && a.detail?.planId === vc.id));
    assert.ok(impReadChanges().some((c) => c.planId === vc.id));
  } finally {
    fs.rmSync(badDir, { recursive: true, force: true });
    const cur = impReadJson('backups.json') ?? [];
    impWriteJson('backups.json', cur.filter((b) => b.id !== badId));
  }
  // 步骤6：故障注入可复现并已清理（backups 目录可重建）。
  fs.mkdirSync(backupsDir, { recursive: true });
  assert.ok(fs.existsSync(backupsDir) && fs.statSync(backupsDir).isDirectory());
  console.log('[AC-SEC-009] 域失败 400/404/500 诚实信封+GET 回读 failed；backup 故障注入保留域记录/审计且哈希链连续；verify 业务 fail 但 apply 成功');
});
