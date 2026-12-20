import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { PLAN_SECRET_REDACTED } from '../app/server/dist/core/plan-secrets.js';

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
test.after(async () => {
  if (proc) {
    await new Promise((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        resolve();
        return;
      }
      proc.once('exit', resolve);
      proc.kill();
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('健康接口与安全头', async () => {
  const { r, j } = await req('/api/health');
  assert.equal(j.ok, true); assert.equal(j.version, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
  assert.match(r.headers.get('content-security-policy') ?? '', /default-src/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});
test('P2-02 请求 ID 与 API 访问日志贯通', async () => {
  const incoming = await req('/api/v1/session', { headers: { 'x-request-id': 'it-req-1234567890' } });
  assert.equal(incoming.r.headers.get('x-request-id'), 'it-req-1234567890');
  const generated = await req('/api/v1/session');
  assert.match(generated.r.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const accessDir = path.join(tmp, 'var', 'access');
  const files = fs.existsSync(accessDir) ? fs.readdirSync(accessDir).filter((name) => name.endsWith('.jsonl')) : [];
  assert.ok(files.length >= 1);
  const rows = files.flatMap((file) => fs.readFileSync(path.join(accessDir, file), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
  const row = rows.find((item) => item.requestId === 'it-req-1234567890');
  assert.ok(row, '访问日志应包含入站请求 ID');
  assert.equal(row.method, 'GET');
  assert.equal(row.path, '/api/v1/session');
  assert.equal(row.status, 200);
  assert.equal(row.user, 'seven');
  assert.equal(row.uid, '1000');
  assert.ok(!('query' in row));
});
test('P2-01 session GET 经注册器返回会话与 Cookie', async () => {
  const session = await req('/api/v1/session');
  assert.equal(session.r.status, 200);
  assert.equal(session.j.ok, true);
  assert.equal(typeof session.j.data.csrf, 'string');
  assert.equal(session.j.data.principal.username, 'seven');
  assert.equal(typeof session.j.data.settings, 'object');
  assert.equal(typeof session.j.data.version, 'string');
  const setCookie = session.r.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /fnbox_session=/);
  assert.match(setCookie, /fnbox_csrf=/);
});
test('P2-01 session revoke POST 经注册器撤销会话并清除 Cookie', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const revoked = await req('/api/v1/session/revoke', { method: 'POST' }, csrf);
  assert.equal(revoked.r.status, 200);
  assert.equal(revoked.j.ok, true);
  assert.ok(revoked.j.data.revoked >= 1);
  assert.match(revoked.r.headers.get('set-cookie') ?? '', /fnbox_session=;/);
  assert.match(revoked.r.headers.get('set-cookie') ?? '', /Max-Age=0/);
  const restored = await req('/api/v1/session');
  assert.equal(restored.r.status, 200);
  assert.equal(typeof restored.j.data.csrf, 'string');
});
test('P2-01 T5 revoke POST 经注册器保留 CSRF 与撤销语义', async () => {
  const missingCsrf = await req('/api/v1/t5/revoke', { method: 'POST' });
  assert.equal(missingCsrf.r.status, 403);
  const session = await req('/api/v1/session');
  const revoked = await req('/api/v1/t5/revoke', { method: 'POST' }, session.j.data.csrf);
  assert.equal(revoked.r.status, 200);
  assert.equal(revoked.j.ok, true);
  assert.equal(typeof revoked.j.data.removed, 'boolean');
  const status = await req('/api/v1/t5/status');
  assert.equal(status.r.status, 200);
  assert.equal(status.j.data.authorized, false);
});
test('P2-01 native action POST 经注册器保留 CSRF、管理员与未知动作门禁', async () => {
  const payload = JSON.stringify({ action: '__unknown_native_action__' });
  const missingCsrf = await req('/api/v1/native/action', { method: 'POST', body: payload });
  assert.equal(missingCsrf.r.status, 403);
  const session = await req('/api/v1/session');
  const nonAdmin = await req('/api/v1/native/action', {
    method: 'POST',
    body: payload,
    headers: { 'x-trim-isadmin': '0' },
  }, session.j.data.csrf);
  assert.equal(nonAdmin.r.status, 403);
  const unknown = await req('/api/v1/native/action', { method: 'POST', body: payload }, session.j.data.csrf);
  assert.equal(unknown.r.status, 400);
  assert.equal(unknown.j.error.code, 'FNBOX_BAD_REQUEST');
});
test('D3.2-01 Docker 容器原生动作确认词在调用执行器前校验', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const postAction = (body) => req('/api/v1/native/action', { method: 'POST', body: JSON.stringify(body) }, csrf);

  const missingYellow = await postAction({ action: 'docker.container.start', params: { id: 'fixture-container' } });
  assert.equal(missingYellow.r.status, 412);
  assert.equal(missingYellow.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(missingYellow.j.error.message, /YES/);

  const wrongRed = await postAction({ action: 'docker.container.stop', params: { id: 'fixture-container' }, confirm: 'YES' });
  assert.equal(wrongRed.r.status, 412);
  assert.equal(wrongRed.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(wrongRed.j.error.message, /APPLY/);

  const missingRed = await postAction({ action: 'docker.container.restart', params: { id: 'fixture-container' } });
  assert.equal(missingRed.r.status, 412);
  assert.equal(missingRed.j.error.code, 'FNBOX_PRECONDITION');
});
test('D3.2-02 Docker 数据卷创建/删除在 Docker 调用前校验确认词', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const create = (body) => req('/api/v1/docker/volumes', { method: 'POST', body: JSON.stringify(body) }, csrf);
  const remove = (name, body) => req(`/api/v1/docker/volumes/${encodeURIComponent(name)}/delete`, { method: 'POST', body: JSON.stringify(body) }, csrf);

  const missingCreateConfirm = await create({ name: 'fixture-volume', driver: 'local' });
  assert.equal(missingCreateConfirm.r.status, 412);
  assert.equal(missingCreateConfirm.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(missingCreateConfirm.j.error.message, /YES/);

  const wrongCreateConfirm = await create({ name: 'fixture-volume', driver: 'local', confirm: 'APPLY' });
  assert.equal(wrongCreateConfirm.r.status, 412);
  assert.equal(wrongCreateConfirm.j.error.code, 'FNBOX_PRECONDITION');

  const missingDeleteConfirm = await remove('fixture-volume', { force: true });
  assert.equal(missingDeleteConfirm.r.status, 412);
  assert.equal(missingDeleteConfirm.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(missingDeleteConfirm.j.error.message, /APPLY/);

  const wrongDeleteConfirm = await remove('fixture-volume', { force: true, confirm: 'YES' });
  assert.equal(wrongDeleteConfirm.r.status, 412);
  assert.equal(wrongDeleteConfirm.j.error.code, 'FNBOX_PRECONDITION');
});
test('D3.2-02b Docker 镜像/网络原生动作在执行器前校验确认词', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const postAction = (body) => req('/api/v1/native/action', { method: 'POST', body: JSON.stringify(body) }, csrf);

  const missingImageDelete = await postAction({ action: 'docker.image.rm', params: { ref: 'fixture-image' } });
  assert.equal(missingImageDelete.r.status, 412);
  assert.equal(missingImageDelete.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(missingImageDelete.j.error.message, /APPLY/);

  const wrongNetworkDelete = await postAction({ action: 'docker.network.rm', params: { fields: { NetworkID: 'fixture-network' } }, confirm: 'YES' });
  assert.equal(wrongNetworkDelete.r.status, 412);
  assert.equal(wrongNetworkDelete.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(wrongNetworkDelete.j.error.message, /APPLY/);

  const missingNetworkCreate = await postAction({ action: 'docker.network.create', params: { fields: { Name: 'fixture-net', Driver: 'bridge' } } });
  assert.equal(missingNetworkCreate.r.status, 412);
  assert.equal(missingNetworkCreate.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(missingNetworkCreate.j.error.message, /YES/);
});
test('D3.2-03a Docker Compose 原生动作在执行器前校验确认词', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const postAction = (body) => req('/api/v1/native/action', { method: 'POST', body: JSON.stringify(body) }, csrf);

  const missingComposeDelete = await postAction({ action: 'docker.compose.delete', params: { project: 'fixture-compose' } });
  assert.equal(missingComposeDelete.r.status, 412);
  assert.equal(missingComposeDelete.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(missingComposeDelete.j.error.message, /APPLY/);

  const wrongComposeStop = await postAction({ action: 'docker.compose.stop', params: { project: 'fixture-compose' }, confirm: 'YES' });
  assert.equal(wrongComposeStop.r.status, 412);
  assert.equal(wrongComposeStop.j.error.code, 'FNBOX_PRECONDITION');
  assert.match(wrongComposeStop.j.error.message, /APPLY/);
});
test('P2-01 appstore sources POST/DELETE 经注册器保留管理员、CSRF 与本地 CRUD', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const repo = 'seven-xinz/fnbox-rebuild-source-test';
  const missingCsrf = await req('/api/v1/appstore/sources', {
    method: 'POST',
    body: JSON.stringify({ repo }),
  });
  assert.equal(missingCsrf.r.status, 403);
  const nonAdmin = await req('/api/v1/appstore/sources', {
    method: 'POST',
    body: JSON.stringify({ repo }),
    headers: { 'x-trim-isadmin': '0' },
  }, csrf);
  assert.equal(nonAdmin.r.status, 403);
  const invalid = await req('/api/v1/appstore/sources', {
    method: 'POST',
    body: JSON.stringify({ repo: 'not-a-valid-repo' }),
  }, csrf);
  assert.equal(invalid.r.status, 400);
  const added = await req('/api/v1/appstore/sources', {
    method: 'POST',
    body: JSON.stringify({ repo }),
  }, csrf);
  assert.equal(added.r.status, 200);
  const source = added.j.data.sources.find((item) => item.repo === repo);
  assert.ok(source?.id);
  const missingId = await req('/api/v1/appstore/sources', { method: 'DELETE' }, csrf);
  assert.equal(missingId.r.status, 400);
  const removed = await req(`/api/v1/appstore/sources?id=${encodeURIComponent(source.id)}`, { method: 'DELETE' }, csrf);
  assert.equal(removed.r.status, 200);
  assert.ok(!removed.j.data.sources.some((item) => item.id === source.id));
});
test('P2-01 appstore detail/action/github POST 经注册器保留 CSRF 与管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const emptyBody = JSON.stringify({});
  const detailMissingCsrf = await req('/api/v1/appstore/detail', { method: 'POST', body: emptyBody });
  assert.equal(detailMissingCsrf.r.status, 403);
  const detailEmpty = await req('/api/v1/appstore/detail', { method: 'POST', body: emptyBody }, csrf);
  assert.ok([400, 401, 403].includes(detailEmpty.r.status));
  for (const path of ['/api/v1/appstore/action', '/api/v1/appstore/github-install']) {
    const missingCsrf = await req(path, { method: 'POST', body: emptyBody });
    assert.equal(missingCsrf.r.status, 403, path);
    const nonAdmin = await req(path, {
      method: 'POST',
      body: emptyBody,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, path);
    const adminEmpty = await req(path, { method: 'POST', body: emptyBody }, csrf);
    assert.ok([400, 401, 403].includes(adminEmpty.r.status), path);
  }
  const uploadMissingCsrf = await req('/api/v1/appstore/upload', { method: 'POST', body: '' });
  assert.equal(uploadMissingCsrf.r.status, 403);
  const uploadNonAdmin = await req('/api/v1/appstore/upload', {
    method: 'POST',
    body: '',
    headers: { 'x-trim-isadmin': '0', 'x-filename': 'test.fpk' },
  }, csrf);
  assert.equal(uploadNonAdmin.r.status, 403);
  const uploadInvalidName = await req('/api/v1/appstore/upload', {
    method: 'POST',
    body: '',
    headers: { 'x-filename': 'evil.txt' },
  }, csrf);
  assert.equal(uploadInvalidName.r.status, 400);
});
test('D3.1-04 应用中心图标代理只允许 HTTPS 白名单主机', async () => {
  const icon = (src) => fetch(`${base}/api/v1/appstore/icon?src=${encodeURIComponent(src)}`, {
    headers: { 'x-trim-userid': '1000', 'x-trim-username': 'seven', 'x-trim-isadmin': '1' },
  });
  const rejected = [
    'http://github.com/owner/repo.png',
    'https://evil.example.com/owner/repo.png',
    'https://github.com.evil.example.com/owner/repo.png',
    'not-a-url',
  ];
  for (const src of rejected) {
    const r = await icon(src);
    assert.equal(r.status, 404, src);
    await r.body?.cancel();
  }
  const iconCacheDir = path.join(tmp, 'var', 'appstore', 'icons');
  assert.equal(fs.existsSync(iconCacheDir), false, '被拒绝的图标请求不得写缓存');
});
test('P2-01 guard 写路由经注册器保留 CSRF、管理员与参数校验', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  for (const path of ['/api/v1/guard', '/api/v1/guard/remove']) {
    const missingCsrf = await req(path, { method: 'POST', body: '{}' });
    assert.equal(missingCsrf.r.status, 403, path);
    const nonAdmin = await req(path, {
      method: 'POST',
      body: '{}',
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, path);
    const invalid = await req(path, { method: 'POST', body: '{}' }, csrf);
    assert.equal(invalid.r.status, 400, path);
    assert.equal(invalid.j.error.code, 'FNBOX_BAD_REQUEST', path);
  }
});
test('P2-01 notifications 写路由经注册器保留 CSRF 与管理员边界', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const createMissingCsrf = await req('/api/v1/notifications', { method: 'POST', body: '{}' });
  assert.equal(createMissingCsrf.r.status, 403);
  const createNonAdmin = await req('/api/v1/notifications', {
    method: 'POST',
    body: '{}',
    headers: { 'x-trim-isadmin': '0' },
  }, csrf);
  assert.equal(createNonAdmin.r.status, 403);
  const readMissingCsrf = await req('/api/v1/notifications/read', { method: 'POST', body: '{}' });
  assert.equal(readMissingCsrf.r.status, 403);
});
test('P2-01 settings/probe 经注册器保留 CSRF 与管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const missingCsrf = await req('/api/v1/settings/probe', { method: 'POST', body: '{}' });
  assert.equal(missingCsrf.r.status, 403);
  const nonAdmin = await req('/api/v1/settings/probe', {
    method: 'POST',
    body: '{}',
    headers: { 'x-trim-isadmin': '0' },
  }, csrf);
  assert.equal(nonAdmin.r.status, 403);
});
test('P2-01 files/acl 经注册器保留 CSRF 与 T1 能力门禁', async () => {
  const missingCsrf = await req('/api/v1/files/acl', { method: 'POST', body: '{}' });
  assert.equal(missingCsrf.r.status, 403);
});
test('P2-01 reports/run 经注册器保留 CSRF 与管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const missingCsrf = await req('/api/v1/reports/run', { method: 'POST', body: '{}' });
  assert.equal(missingCsrf.r.status, 403);
  const nonAdmin = await req('/api/v1/reports/run', {
    method: 'POST',
    body: '{}',
    headers: { 'x-trim-isadmin': '0' },
  }, csrf);
  assert.equal(nonAdmin.r.status, 403);
});
test('P2-01 settings/dashboard 与 ssh/hosts POST 经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  for (const path of ['/api/v1/settings/dashboard', '/api/v1/ssh/hosts']) {
    const missingCsrf = await req(path, { method: 'POST', body: '{}' });
    assert.equal(missingCsrf.r.status, 403, path);
    const nonAdmin = await req(path, {
      method: 'POST',
      body: '{}',
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, path);
  }
});
test('P2-01 credentials 写路由经注册器保留 CSRF 与管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/config/credentials', '{}'],
    ['POST', '/api/v1/config/credentials/migrate-ai', '{}'],
    ['POST', '/api/v1/config/credentials/missing/reveal', '{}'],
    ['DELETE', '/api/v1/config/credentials/missing', undefined],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 ssh/hosts 动态写路由经注册器保留 CSRF 与管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/ssh/hosts/missing/test', '{}'],
    ['PUT', '/api/v1/ssh/hosts/missing', '{}'],
    ['DELETE', '/api/v1/ssh/hosts/missing', undefined],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 notifications DELETE 与 alerts 渠道测试经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['DELETE', '/api/v1/notifications/missing', undefined],
    ['POST', '/api/v1/alerts/channels/test', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 alerts 规则与告警动作写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/alerts/rules', '{}'],
    ['PATCH', '/api/v1/alerts/rules/missing', '{}'],
    ['DELETE', '/api/v1/alerts/rules/missing', '{}'],
    ['POST', '/api/v1/alerts/missing/ack', '{}'],
    ['POST', '/api/v1/alerts/missing/close', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('D3.15-02 告警规则创建更新需要 YES，删除需要 APPLY', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const payload = { metric: 'cpu', threshold: 91, level: 'warn', enabled: true };

  const missingCreate = await req('/api/v1/alerts/rules', {
    method: 'POST',
    body: JSON.stringify(payload)
  }, csrf);
  assert.equal(missingCreate.r.status, 412);
  assert.equal(missingCreate.j.error?.code, 'FNBOX_PRECONDITION');

  const created = await req('/api/v1/alerts/rules', {
    method: 'POST',
    body: JSON.stringify({ ...payload, confirm: 'YES' })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  const ruleId = created.j.data.result?.id;
  assert.ok(ruleId);

  const missingUpdate = await req(`/api/v1/alerts/rules/${encodeURIComponent(ruleId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ threshold: 92 })
  }, csrf);
  assert.equal(missingUpdate.r.status, 412);
  assert.equal(missingUpdate.j.error?.code, 'FNBOX_PRECONDITION');

  const updated = await req(`/api/v1/alerts/rules/${encodeURIComponent(ruleId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ threshold: 92, confirm: 'YES' })
  }, csrf);
  assert.equal(updated.r.status, 200, JSON.stringify(updated.j));
  const rulesAfterUpdate = await req('/api/v1/alerts/rules');
  const updatedRule = rulesAfterUpdate.j.data.find((rule) => rule.id === ruleId);
  assert.equal(updatedRule?.threshold, 92);
  assert.equal('confirm' in (updatedRule ?? {}), false);

  const missingDelete = await req(`/api/v1/alerts/rules/${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
    body: JSON.stringify({})
  }, csrf);
  assert.equal(missingDelete.r.status, 412);
  assert.equal(missingDelete.j.error?.code, 'FNBOX_PRECONDITION');

  const deleted = await req(`/api/v1/alerts/rules/${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: 'APPLY' })
  }, csrf);
  assert.equal(deleted.r.status, 200, JSON.stringify(deleted.j));
  const rulesAfterDelete = await req('/api/v1/alerts/rules');
  assert.equal(rulesAfterDelete.j.data.some((rule) => rule.id === ruleId), false);
});
test('P2-01 firewall 写路由经注册器保留 CSRF 与管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const paths = [
    '/api/v1/firewall/rules',
    '/api/v1/firewall/rules/delete',
    '/api/v1/firewall/fnos/ssh-probe',
    '/api/v1/firewall/fnos/enable',
    '/api/v1/firewall/fnos/rules',
    '/api/v1/firewall/ipblocker/deny/delete',
    '/api/v1/firewall/ipblocker/allow/delete',
    '/api/v1/firewall/ipblocker/deny/add',
    '/api/v1/firewall/ipblocker/allow/add',
    '/api/v1/firewall/ipblocker/auto-rule',
  ];
  for (const path of paths) {
    const missingCsrf = await req(path, { method: 'POST', body: '{}' });
    assert.equal(missingCsrf.r.status, 403, path);
    const nonAdmin = await req(path, {
      method: 'POST',
      body: '{}',
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, path);
  }
});
test('D3.13-01 SSH 防火墙写缺少 APPLY 时返回 412 且不触达 SSH', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const add = await req('/api/v1/firewall/rules', {
    method: 'POST',
    body: JSON.stringify({ hostId: 'missing-host', backend: 'ufw', action: 'allow', port: 80, protocol: 'tcp' }),
  }, csrf);
  assert.equal(add.r.status, 412);
  assert.equal(add.j.ok, false);
  assert.equal(add.j.error.code, 'FNBOX_PRECONDITION');

  const remove = await req('/api/v1/firewall/rules/delete', {
    method: 'POST',
    body: JSON.stringify({ hostId: 'missing-host', backend: 'ufw', ruleId: '1' }),
  }, csrf);
  assert.equal(remove.r.status, 412);
  assert.equal(remove.j.ok, false);
  assert.equal(remove.j.error.code, 'FNBOX_PRECONDITION');
});
test('D3.13-03 飞牛防火墙与 IP 封禁写缺少 APPLY 时返回 412 且不触达写通道', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['/api/v1/firewall/fnos/enable', { enable: true }],
    ['/api/v1/firewall/fnos/rules', { direction: 1, protocol: 1, action: true, sourceType: 0 }],
    ['/api/v1/firewall/ipblocker/deny/delete', { ips: ['203.0.113.10'] }],
    ['/api/v1/firewall/ipblocker/allow/delete', { ips: ['203.0.113.10'] }],
    ['/api/v1/firewall/ipblocker/deny/add', { ips: ['203.0.113.10'], banPeriod: 1 }],
    ['/api/v1/firewall/ipblocker/allow/add', { ips: ['203.0.113.10'] }],
    ['/api/v1/firewall/ipblocker/auto-rule', { enable: true }],
  ];
  for (const [path, body] of cases) {
    const response = await req(path, { method: 'POST', body: JSON.stringify(body) }, csrf);
    assert.equal(response.r.status, 412, path);
    assert.equal(response.j.ok, false, path);
    assert.equal(response.j.error.code, 'FNBOX_PRECONDITION', path);
  }
});
test('P2-01 access-map IPDB 写路由经注册器保留 CSRF 与管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/access-map/ipdb/import', '{}'],
    ['PATCH', '/api/v1/access-map/ipdb/settings', '{}'],
    ['POST', '/api/v1/access-map/ipdb/update', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 数据库查询与 Docker 卷写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/databases/missing/query', '{}'],
    ['POST', '/api/v1/docker/volumes', '{}'],
    ['POST', '/api/v1/docker/volumes/missing/delete', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 Docker 容器与 Compose 写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/docker/containers/missing/exec', '{}'],
    ['POST', '/api/v1/docker/containers/missing/rename', '{}'],
    ['POST', '/api/v1/docker/containers/missing/commit', '{}'],
    ['POST', '/api/v1/docker/compose/projects/missing/file', '{}'],
    ['POST', '/api/v1/docker/compose/projects/missing/upgrade', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 sites 基础写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const paths = [
    '/api/v1/sites/backups',
    '/api/v1/sites/install',
    '/api/v1/sites/templates',
    '/api/v1/sites/runtime',
    '/api/v1/sites/inventory/import',
  ];
  for (const path of paths) {
    const missingCsrf = await req(path, { method: 'POST', body: '{}' });
    assert.equal(missingCsrf.r.status, 403, path);
    const nonAdmin = await req(path, {
      method: 'POST',
      body: '{}',
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, path);
  }
});
test('P2-01 sites 动作与证书写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const paths = [
    '/api/v1/sites/action',
    '/api/v1/sites/batch',
    '/api/v1/sites/batch-cert',
    '/api/v1/sites/acme-account',
    '/api/v1/sites/dns',
    '/api/v1/sites/cert',
  ];
  for (const path of paths) {
    const missingCsrf = await req(path, { method: 'POST', body: '{}' });
    assert.equal(missingCsrf.r.status, 403, path);
    const nonAdmin = await req(path, {
      method: 'POST',
      body: '{}',
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, path);
  }
});
test('D3.14-03a sites.save 与 batch-cert 缺 APPLY 时在写通道前拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const saveBody = JSON.stringify({ action: 'save', file: 'example.conf', content: 'server { listen 80; }', enabled: true });
  const saveMissing = await req('/api/v1/sites/action', { method: 'POST', body: saveBody }, csrf);
  assert.equal(saveMissing.r.status, 412);
  assert.equal(saveMissing.j.ok, false);
  assert.match(saveMissing.j.error.code, /FNBOX_PRECONDITION/);

  const saveWrong = await req('/api/v1/sites/action', {
    method: 'POST',
    body: JSON.stringify({ action: 'save', file: 'example.conf', content: 'server { listen 80; }', enabled: true, confirm: 'YES' })
  }, csrf);
  assert.equal(saveWrong.r.status, 412);
  assert.match(saveWrong.j.error.code, /FNBOX_PRECONDITION/);

  const certBody = JSON.stringify({ files: ['example.conf'], domain: 'example.com' });
  const certMissing = await req('/api/v1/sites/batch-cert', { method: 'POST', body: certBody }, csrf);
  assert.equal(certMissing.r.status, 412);
  assert.equal(certMissing.j.ok, false);
  assert.match(certMissing.j.error.code, /FNBOX_PRECONDITION/);

  const certWrong = await req('/api/v1/sites/batch-cert', {
    method: 'POST',
    body: JSON.stringify({ files: ['example.conf'], domain: 'example.com', confirm: 'YES' })
  }, csrf);
  assert.equal(certWrong.r.status, 412);
  assert.match(certWrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03b-1 sites 备份恢复缺 APPLY 时在恢复写通道前拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const restoreBody = JSON.stringify({
    action: 'restore',
    id: 'example-2026-12-20T00-00-00.000Z.conf'
  });

  const missing = await req('/api/v1/sites/backups', { method: 'POST', body: restoreBody }, csrf);
  assert.equal(missing.r.status, 412);
  assert.equal(missing.j.ok, false);
  assert.match(missing.j.error.code, /FNBOX_PRECONDITION/);

  const wrong = await req('/api/v1/sites/backups', {
    method: 'POST',
    body: JSON.stringify({
      action: 'restore',
      id: 'example-2026-12-20T00-00-00.000Z.conf',
      confirm: 'YES'
    })
  }, csrf);
  assert.equal(wrong.r.status, 412);
  assert.match(wrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03b-2 sites Basic Auth 保存与关闭缺 APPLY 时在写通道前拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const saveBody = JSON.stringify({
    action: 'access',
    file: 'example.conf',
    username: 'admin',
    password: 'secret'
  });
  const saveMissing = await req('/api/v1/sites/action', { method: 'POST', body: saveBody }, csrf);
  assert.equal(saveMissing.r.status, 412);
  assert.match(saveMissing.j.error.code, /FNBOX_PRECONDITION/);

  const saveWrong = await req('/api/v1/sites/action', {
    method: 'POST',
    body: JSON.stringify({
      action: 'access',
      file: 'example.conf',
      username: 'admin',
      password: 'secret',
      confirm: 'YES'
    })
  }, csrf);
  assert.equal(saveWrong.r.status, 412);
  assert.match(saveWrong.j.error.code, /FNBOX_PRECONDITION/);

  const clearMissing = await req('/api/v1/sites/action', {
    method: 'POST',
    body: JSON.stringify({ action: 'access-clear', file: 'example.conf' })
  }, csrf);
  assert.equal(clearMissing.r.status, 412);
  assert.match(clearMissing.j.error.code, /FNBOX_PRECONDITION/);

  const clearWrong = await req('/api/v1/sites/action', {
    method: 'POST',
    body: JSON.stringify({ action: 'access-clear', file: 'example.conf', confirm: 'YES' })
  }, csrf);
  assert.equal(clearWrong.r.status, 412);
  assert.match(clearWrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03b-3 sites logs-clear 缺 APPLY 时在截断前拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const body = JSON.stringify({ action: 'logs-clear', file: 'example.conf', logPath: '/var/log/nginx/access.log' });
  const missing = await req('/api/v1/sites/action', { method: 'POST', body }, csrf);
  assert.equal(missing.r.status, 412);
  assert.match(missing.j.error.code, /FNBOX_PRECONDITION/);

  const wrong = await req('/api/v1/sites/action', {
    method: 'POST',
    body: JSON.stringify({ action: 'logs-clear', file: 'example.conf', logPath: '/var/log/nginx/access.log', confirm: 'YES' })
  }, csrf);
  assert.equal(wrong.r.status, 412);
  assert.match(wrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03b-4 sites 运行环境创建与生命周期写动作缺 APPLY 时拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const createBody = JSON.stringify({ action: 'create', kind: 'PHP', name: 'test' });
  const createMissing = await req('/api/v1/sites/runtime', { method: 'POST', body: createBody }, csrf);
  assert.equal(createMissing.r.status, 412);
  assert.match(createMissing.j.error.code, /FNBOX_PRECONDITION/);

  const createWrong = await req('/api/v1/sites/runtime', {
    method: 'POST',
    body: JSON.stringify({ action: 'create', kind: 'PHP', name: 'test', confirm: 'YES' })
  }, csrf);
  assert.equal(createWrong.r.status, 412);
  assert.match(createWrong.j.error.code, /FNBOX_PRECONDITION/);

  const stopMissing = await req('/api/v1/sites/runtime', {
    method: 'POST',
    body: JSON.stringify({ action: 'stop', id: 'missing-runtime' })
  }, csrf);
  assert.equal(stopMissing.r.status, 412);
  assert.match(stopMissing.j.error.code, /FNBOX_PRECONDITION/);

  const stopWrong = await req('/api/v1/sites/runtime', {
    method: 'POST',
    body: JSON.stringify({ action: 'stop', id: 'missing-runtime', confirm: 'YES' })
  }, csrf);
  assert.equal(stopWrong.r.status, 412);
  assert.match(stopWrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03b-4b sites 模板保存与删除缺 APPLY 时拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const templateBody = JSON.stringify({
    action: 'save',
    name: '负向测试模板',
    type: '静态',
    config: 'server { listen 8080; }'
  });
  const saveMissing = await req('/api/v1/sites/templates', { method: 'POST', body: templateBody }, csrf);
  assert.equal(saveMissing.r.status, 412);
  assert.match(saveMissing.j.error.code, /FNBOX_PRECONDITION/);

  const saveWrong = await req('/api/v1/sites/templates', {
    method: 'POST',
    body: JSON.stringify({
      action: 'save',
      name: '负向测试模板',
      type: '静态',
      config: 'server { listen 8080; }',
      confirm: 'YES'
    })
  }, csrf);
  assert.equal(saveWrong.r.status, 412);
  assert.match(saveWrong.j.error.code, /FNBOX_PRECONDITION/);

  const deleteMissing = await req('/api/v1/sites/templates', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete', id: 'custom-missing' })
  }, csrf);
  assert.equal(deleteMissing.r.status, 412);
  assert.match(deleteMissing.j.error.code, /FNBOX_PRECONDITION/);

  const deleteWrong = await req('/api/v1/sites/templates', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete', id: 'custom-missing', confirm: 'YES' })
  }, csrf);
  assert.equal(deleteWrong.r.status, 412);
  assert.match(deleteWrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03b-4c sites 启停与批量写动作缺 APPLY 时拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  for (const action of ['enable', 'disable']) {
    const missing = await req('/api/v1/sites/action', {
      method: 'POST',
      body: JSON.stringify({ action, file: 'example.conf' })
    }, csrf);
    assert.equal(missing.r.status, 412, action);
    assert.match(missing.j.error.code, /FNBOX_PRECONDITION/);

    const wrong = await req('/api/v1/sites/action', {
      method: 'POST',
      body: JSON.stringify({ action, file: 'example.conf', confirm: 'YES' })
    }, csrf);
    assert.equal(wrong.r.status, 412, action);
    assert.match(wrong.j.error.code, /FNBOX_PRECONDITION/);
  }

  const batchMissing = await req('/api/v1/sites/batch', {
    method: 'POST',
    body: JSON.stringify({ action: 'disable', files: ['example.conf'] })
  }, csrf);
  assert.equal(batchMissing.r.status, 412);
  assert.match(batchMissing.j.error.code, /FNBOX_PRECONDITION/);

  const batchWrong = await req('/api/v1/sites/batch', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete', files: ['example.conf'], confirm: 'YES' })
  }, csrf);
  assert.equal(batchWrong.r.status, 412);
  assert.match(batchWrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03b-4d-1 sites DNS 账户写动作缺 APPLY 时拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const dnsBody = JSON.stringify({
    action: 'create',
    name: '负向 DNS',
    zone: 'example.com',
    accessKeyId: 'AKIAEXAMPLE',
    accessKeySecret: 'secret'
  });
  const saveMissing = await req('/api/v1/sites/dns', { method: 'POST', body: dnsBody }, csrf);
  assert.equal(saveMissing.r.status, 412);
  assert.match(saveMissing.j.error.code, /FNBOX_PRECONDITION/);

  const saveWrong = await req('/api/v1/sites/dns', {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      name: '负向 DNS',
      zone: 'example.com',
      accessKeyId: 'AKIAEXAMPLE',
      accessKeySecret: 'secret',
      confirm: 'YES'
    })
  }, csrf);
  assert.equal(saveWrong.r.status, 412);
  assert.match(saveWrong.j.error.code, /FNBOX_PRECONDITION/);

  const deleteMissing = await req('/api/v1/sites/dns', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete', id: 'dns-missing' })
  }, csrf);
  assert.equal(deleteMissing.r.status, 412);
  assert.match(deleteMissing.j.error.code, /FNBOX_PRECONDITION/);

  const deleteWrong = await req('/api/v1/sites/dns', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete', id: 'dns-missing', confirm: 'YES' })
  }, csrf);
  assert.equal(deleteWrong.r.status, 412);
  assert.match(deleteWrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03b-4d-2 sites ACME 账户写动作缺 APPLY 时拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const acmeBody = JSON.stringify({ action: 'create', email: 'acme@example.com', ca: 'letsencrypt' });
  const createMissing = await req('/api/v1/sites/acme-account', { method: 'POST', body: acmeBody }, csrf);
  assert.equal(createMissing.r.status, 412);
  assert.match(createMissing.j.error.code, /FNBOX_PRECONDITION/);

  const createWrong = await req('/api/v1/sites/acme-account', {
    method: 'POST',
    body: JSON.stringify({ action: 'create', email: 'acme@example.com', ca: 'letsencrypt', confirm: 'YES' })
  }, csrf);
  assert.equal(createWrong.r.status, 412);
  assert.match(createWrong.j.error.code, /FNBOX_PRECONDITION/);

  const updateMissing = await req('/api/v1/sites/acme-account', {
    method: 'POST',
    body: JSON.stringify({ action: 'update', email: 'acme@example.com' })
  }, csrf);
  assert.equal(updateMissing.r.status, 412);
  assert.match(updateMissing.j.error.code, /FNBOX_PRECONDITION/);

  const updateWrong = await req('/api/v1/sites/acme-account', {
    method: 'POST',
    body: JSON.stringify({ action: 'update', email: 'acme@example.com', confirm: 'YES' })
  }, csrf);
  assert.equal(updateWrong.r.status, 412);
  assert.match(updateWrong.j.error.code, /FNBOX_PRECONDITION/);

  const deleteMissing = await req('/api/v1/sites/acme-account', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete' })
  }, csrf);
  assert.equal(deleteMissing.r.status, 412);
  assert.match(deleteMissing.j.error.code, /FNBOX_PRECONDITION/);

  const deleteWrong = await req('/api/v1/sites/acme-account', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete', confirm: 'YES' })
  }, csrf);
  assert.equal(deleteWrong.r.status, 412);
  assert.match(deleteWrong.j.error.code, /FNBOX_PRECONDITION/);
});
test('D3.14-03c-1 sites DNS 删除计划经统一执行器确认并失败留痕', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.dns.delete',
      target: 'dns-missing',
      params: { id: 'dns-missing' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.state, 'planned');
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('密封凭据')));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applyMissingAccount = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applyMissingAccount.r.status, 404);
  assert.match(applyMissingAccount.j.error.code, /FNBOX_NOT_FOUND/);

  const readBack = await req(`/api/v1/plans/${created.j.data.id}`);
  assert.equal(readBack.r.status, 200);
  assert.equal(readBack.j.data.state, 'failed');
  assert.match(readBack.j.data.error.code, /FNBOX_NOT_FOUND/);
});
test('D3.14-03c-2 sites 证书删除计划经统一执行器确认并失败留痕', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.cert.delete',
      target: 'cert-missing.example',
      params: { domain: 'cert-missing.example' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.state, 'planned');
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('回收站')));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applyMissingCert = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applyMissingCert.r.status, 404);
  assert.match(applyMissingCert.j.error.code, /FNBOX_NOT_FOUND/);

  const readBack = await req(`/api/v1/plans/${created.j.data.id}`);
  assert.equal(readBack.r.status, 200);
  assert.equal(readBack.j.data.state, 'failed');
  assert.match(readBack.j.data.error.code, /FNBOX_NOT_FOUND/);
});
test('D3.14-03c-3 sites 自签证书计划经统一执行器确认并失败留痕', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.cert.selfsign',
      target: 'selfsign-missing.example',
      params: { domain: 'selfsign-missing.example', days: 365 }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.state, 'planned');
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('自签证书')));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applyWithoutContainer = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.ok(applyWithoutContainer.r.status >= 400);
  assert.match(applyWithoutContainer.j.error.code, /FNBOX_(PRECONDITION|CAPABILITY|INTERNAL)/);

  const readBack = await req(`/api/v1/plans/${created.j.data.id}`);
  assert.equal(readBack.r.status, 200);
  assert.equal(readBack.j.data.state, 'failed');
});
test('D3.14-03c-4 计划参数密钥落盘密封且 API 脱敏', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const certPem = '-----BEGIN CERTIFICATE-----\nSECRET-CERT-BODY-FOR-PLAN\n-----END CERTIFICATE-----';
  const keyPem = '-----BEGIN PRIVATE KEY-----\nSECRET-KEY-BODY-FOR-PLAN\n-----END PRIVATE KEY-----';
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.cert.selfsign',
      target: 'secret-plan.example',
      params: { domain: 'secret-plan.example', days: 365, cert: certPem, key: keyPem }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.params.cert.__fnboxPlanSecretRedacted, true);
  assert.equal(created.j.data.params.key.__fnboxPlanSecretRedacted, true);
  assert.doesNotMatch(JSON.stringify(created.j), /SECRET-CERT-BODY-FOR-PLAN|SECRET-KEY-BODY-FOR-PLAN/);

  const fetched = await req(`/api/v1/plans/${created.j.data.id}`);
  assert.equal(fetched.r.status, 200);
  assert.equal(fetched.j.data.params.cert.__fnboxPlanSecretRedacted, true);
  assert.doesNotMatch(JSON.stringify(fetched.j), /SECRET-CERT-BODY-FOR-PLAN|SECRET-KEY-BODY-FOR-PLAN/);

  const diskPath = path.join(tmp, 'var', 'plans.json');
  const diskPlans = JSON.parse(fs.readFileSync(diskPath, 'utf8'));
  const row = diskPlans.find((item) => item.id === created.j.data.id);
  assert.ok(row, 'plans.json 必须包含新建计划');
  assert.equal(row.params.cert.__fnboxPlanSecret, true);
  assert.equal(row.params.key.__fnboxPlanSecret, true);
  assert.match(row.params.cert.value, /^v1:/);
  assert.match(row.params.key.value, /^v1:/);
  assert.equal(row.diff.params.cert.__fnboxPlanSecret, true);
  assert.doesNotMatch(JSON.stringify(row), /SECRET-CERT-BODY-FOR-PLAN|SECRET-KEY-BODY-FOR-PLAN/);
});
test('D3.14-03c-5 sites 证书上传计划经统一执行器确认并失败留痕', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.cert.upload',
      target: 'upload-missing.example',
      params: {
        domain: 'upload-missing.example',
        cert: 'not-a-valid-certificate',
        key: 'not-a-valid-private-key'
      }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.state, 'planned');
  assert.equal(created.j.data.risk, 'red');
  assert.equal(created.j.data.params.cert.__fnboxPlanSecretRedacted, true);
  assert.ok(created.j.data.impacts.some((item) => item.includes('证书链与私钥 PEM')));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applyInvalidPem = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applyInvalidPem.r.status, 400);
  assert.match(applyInvalidPem.j.error.code, /FNBOX_BAD_REQUEST/);

  const readBack = await req(`/api/v1/plans/${created.j.data.id}`);
  assert.equal(readBack.r.status, 200);
  assert.equal(readBack.j.data.state, 'failed');
  assert.match(readBack.j.data.error.code, /FNBOX_BAD_REQUEST/);
});
test('D3.14-03c-6 sites ACME 账户删除计划经统一执行器确认并读回', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.acme-account.delete',
      target: 'local-acme',
      params: { id: 'local-acme' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.state, 'planned');
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('ACME 账户配置、KID 与账户私钥')));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applied = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applied.r.status, 200, JSON.stringify(applied.j));
  assert.equal(applied.j.data.state, 'applied');
  assert.equal(applied.j.data.result.deleted, false);

  const verified = await req(`/api/v1/plans/${created.j.data.id}/verify`);
  assert.equal(verified.r.status, 200, JSON.stringify(verified.j));
  assert.equal(verified.j.data.ok, true);
  assert.ok(verified.j.data.checks.some((check) => check.name === 'ACME 账户删除读回' && check.ok === true));
});
test('D3.14-03c-7 sites DNS 账户保存计划经统一执行器确认并读回', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.dns.save',
      target: 'dns-plan-example',
      params: {
        action: 'create',
        name: '计划测试 DNS',
        zone: 'dns-plan.example',
        accessKeyId: 'AKIAEXAMPLE',
        accessKeySecret: 'secret-example-value',
        enabled: true
      }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.equal(created.j.data.params.accessKeySecret.__fnboxPlanSecretRedacted, true);
  assert.ok(created.j.data.impacts.some((item) => item.includes('AccessKey Secret 使用密封存储')));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applied = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applied.r.status, 200, JSON.stringify(applied.j));
  assert.equal(applied.j.data.state, 'applied');
  assert.equal(applied.j.data.result.zone, 'dns-plan.example');

  const verified = await req(`/api/v1/plans/${created.j.data.id}/verify`);
  assert.equal(verified.r.status, 200, JSON.stringify(verified.j));
  assert.equal(verified.j.data.ok, true);
  assert.ok(verified.j.data.checks.some((check) => check.name === 'DNS 账户保存读回' && check.ok === true));

  const invalid = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.dns.save',
      target: 'invalid-zone',
      params: { action: 'create', name: '无效区域', zone: 'not-a-domain', accessKeyId: 'AK', accessKeySecret: 'SK' }
    })
  }, csrf);
  const invalidApplied = await req(`/api/v1/plans/${invalid.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: invalid.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(invalidApplied.r.status, 400);
  assert.match(invalidApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  const invalidReadBack = await req(`/api/v1/plans/${invalid.j.data.id}`);
  assert.equal(invalidReadBack.j.data.state, 'failed');
});
test('D3.14-03c-8 sites 模板删除计划经统一执行器确认并拒绝内置模板', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.template.delete',
      target: 'builtin-static',
      params: { id: 'builtin-static' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('内置模板受保护')));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applyBuiltin = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applyBuiltin.r.status, 403);
  assert.match(applyBuiltin.j.error.code, /FNBOX_FORBIDDEN/);

  const readBack = await req(`/api/v1/plans/${created.j.data.id}`);
  assert.equal(readBack.r.status, 200);
  assert.equal(readBack.j.data.state, 'failed');
  assert.match(readBack.j.data.error.code, /FNBOX_FORBIDDEN/);
});
test('D3.14-03c-9 sites 模板保存计划经统一执行器确认并读回', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const templateId = `tpl-plan-c9-${Date.now()}`;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.template.save',
      target: templateId,
      params: {
        id: templateId,
        name: '计划化模板',
        type: '自定义',
        summary: '统一计划保存测试',
        config: 'server { listen 8080; server_name plan-c9.example; location / { return 200; } }'
      }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('覆盖同 ID 模板')));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applied = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applied.r.status, 200, JSON.stringify(applied.j));
  assert.equal(applied.j.data.state, 'applied');
  assert.equal(applied.j.data.result.id, templateId);
  assert.equal(applied.j.data.result.name, '计划化模板');

  const verified = await req(`/api/v1/plans/${created.j.data.id}/verify`);
  assert.equal(verified.r.status, 200, JSON.stringify(verified.j));
  assert.equal(verified.j.data.ok, true);
  assert.ok(verified.j.data.checks.some((check) => check.name === '站点模板保存读回' && check.ok === true));

  const invalid = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.template.save',
      target: 'invalid-template',
      params: { id: 'invalid-template', name: '', config: 'server {}' }
    })
  }, csrf);
  const invalidApplied = await req(`/api/v1/plans/${invalid.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: invalid.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(invalidApplied.r.status, 400);
  assert.match(invalidApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  const invalidReadBack = await req(`/api/v1/plans/${invalid.j.data.id}`);
  assert.equal(invalidReadBack.j.data.state, 'failed');
});
test('D3.14-03c-10 sites 运行环境创建计划经统一执行器确认并拒绝非法类型', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.runtime.create',
      target: 'invalid-runtime-kind',
      params: { kind: 'Unsupported', name: '非法运行环境', image: 'example/invalid:latest', env: 'DB_PASSWORD=secret' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('环境变量文本可能包含数据库口令')));
  assert.equal(created.j.data.params.env[PLAN_SECRET_REDACTED], true);

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applyInvalid = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applyInvalid.r.status, 400);
  assert.match(applyInvalid.j.error.code, /FNBOX_BAD_REQUEST/);

  const readBack = await req(`/api/v1/plans/${created.j.data.id}`);
  assert.equal(readBack.r.status, 200);
  assert.equal(readBack.j.data.state, 'failed');
  assert.match(readBack.j.data.error.code, /FNBOX_BAD_REQUEST/);
});
test('D3.14-03c-11 sites 运行环境动作计划经统一执行器确认并拒绝非法动作', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const metadata = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.runtime.action',
      target: 'runtime-stop-demo',
      params: { action: 'stop', id: 'runtime-stop-demo' }
    })
  }, csrf);
  assert.equal(metadata.r.status, 200, JSON.stringify(metadata.j));
  assert.equal(metadata.j.data.risk, 'red');
  assert.ok(metadata.j.data.impacts.some((item) => item.includes('会停止指定运行环境容器')));
  assert.ok(metadata.j.data.rollback.includes('相反生命周期动作'));

  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.runtime.action',
      target: 'runtime-invalid-action',
      params: { action: 'bogus', id: 'runtime-invalid-action' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const applyInvalid = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(applyInvalid.r.status, 400);
  assert.match(applyInvalid.j.error.code, /FNBOX_BAD_REQUEST/);

  const readBack = await req(`/api/v1/plans/${created.j.data.id}`);
  assert.equal(readBack.r.status, 200);
  assert.equal(readBack.j.data.state, 'failed');
  assert.match(readBack.j.data.error.code, /FNBOX_BAD_REQUEST/);
});
test('D3.14-03c-12 sites Basic Auth 保存与关闭计划经统一执行器确认', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;

  const savePlan = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.auth.save',
      target: 'demo.example.conf',
      params: { file: 'demo.example.conf', username: 'admin', password: 'plan-secret' }
    })
  }, csrf);
  assert.equal(savePlan.r.status, 200, JSON.stringify(savePlan.j));
  assert.equal(savePlan.j.data.risk, 'red');
  assert.ok(savePlan.j.data.impacts.some((item) => item.includes('写入 Basic Auth 配置')));
  assert.equal(savePlan.j.data.params.password[PLAN_SECRET_REDACTED], true);

  const saveMissing = await req(`/api/v1/plans/${savePlan.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: savePlan.j.data.resourceVersion })
  }, csrf);
  assert.equal(saveMissing.r.status, 412);
  assert.match(saveMissing.j.error.code, /FNBOX_PRECONDITION/);

  const saveWrong = await req(`/api/v1/plans/${savePlan.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: savePlan.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(saveWrong.r.status, 412);
  assert.match(saveWrong.j.error.code, /FNBOX_PRECONDITION/);

  const invalidSave = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.auth.save',
      target: 'missing-file.conf',
      params: { file: '', username: 'admin', password: 'plan-secret' }
    })
  }, csrf);
  const invalidSaveApplied = await req(`/api/v1/plans/${invalidSave.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: invalidSave.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(invalidSaveApplied.r.status, 400);
  assert.match(invalidSaveApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${invalidSave.j.data.id}`)).j.data.state, 'failed');

  const clearPlan = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.auth.clear',
      target: 'demo.example.conf',
      params: { file: 'demo.example.conf' }
    })
  }, csrf);
  assert.equal(clearPlan.r.status, 200, JSON.stringify(clearPlan.j));
  assert.ok(clearPlan.j.data.impacts.some((item) => item.includes('移除指定站点的 Basic Auth')));

  const clearWrong = await req(`/api/v1/plans/${clearPlan.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: clearPlan.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(clearWrong.r.status, 412);
  assert.match(clearWrong.j.error.code, /FNBOX_PRECONDITION/);

  const invalidClear = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.auth.clear', target: 'missing-file.conf', params: { file: '' } })
  }, csrf);
  const invalidClearApplied = await req(`/api/v1/plans/${invalidClear.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: invalidClear.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(invalidClearApplied.r.status, 400);
  assert.match(invalidClearApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${invalidClear.j.data.id}`)).j.data.state, 'failed');
});
test('D3.14-03c-13 默认站点设置计划经统一执行器确认并拒绝非法文件名', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.default-set',
      target: 'demo.example.conf',
      params: { file: 'demo.example.conf' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('清除所有站点配置中的 default_server')));
  assert.ok(created.j.data.rollback.includes('语法/reload 失败时领域执行器自动恢复'));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const invalid = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.default-set',
      target: 'bad name.conf',
      params: { file: 'bad name.conf' }
    })
  }, csrf);
  const invalidApplied = await req(`/api/v1/plans/${invalid.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: invalid.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(invalidApplied.r.status, 400);
  assert.match(invalidApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${invalid.j.data.id}`)).j.data.state, 'failed');

  const clearPlan = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.default-set', target: 'clear-default', params: { file: '' } })
  }, csrf);
  assert.equal(clearPlan.r.status, 200, JSON.stringify(clearPlan.j));
  assert.ok(clearPlan.j.data.impacts.some((item) => item.includes('清空目标时仅移除默认标记')));
});
test('D3.14-03c-14 站点启停计划经统一执行器确认并拒绝非法动作', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.site.toggle',
      target: 'demo.example.conf',
      params: { action: 'enable', file: 'demo.example.conf' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('`.conf.disabled` 改名为 `.conf`')));
  assert.ok(created.j.data.rollback.includes('相反的启用/停用计划'));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const invalidAction = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.site.toggle',
      target: 'demo.example.conf',
      params: { action: 'restart', file: 'demo.example.conf' }
    })
  }, csrf);
  const invalidApplied = await req(`/api/v1/plans/${invalidAction.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: invalidAction.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(invalidApplied.r.status, 400);
  assert.match(invalidApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${invalidAction.j.data.id}`)).j.data.state, 'failed');

  const missingFile = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.site.toggle', target: 'demo.example.conf', params: { action: 'disable', file: '' } })
  }, csrf);
  const missingApplied = await req(`/api/v1/plans/${missingFile.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: missingFile.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(missingApplied.r.status, 400);
  assert.match(missingApplied.j.error.code, /FNBOX_BAD_REQUEST/);

  const disablePlan = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.site.toggle',
      target: 'demo.example.conf',
      params: { action: 'disable', file: 'demo.example.conf' }
    })
  }, csrf);
  assert.equal(disablePlan.r.status, 200, JSON.stringify(disablePlan.j));
  assert.ok(disablePlan.j.data.impacts.some((item) => item.includes('`.conf` 改名为 `.conf.disabled`')));
});
test('D3.14-03c-15 站点批量动作计划经统一执行器确认并拒绝空选择', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.batch.action',
      target: '批量启用 2 个站点',
      params: { action: 'enable', files: ['a.example.conf', 'b.example.conf'] }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.summary.includes('批量启用站点（2 个）'));
  assert.ok(created.j.data.impacts.some((item) => item.includes('2 个站点配置从 `.conf.disabled` 改名为 `.conf`')));
  assert.ok(created.j.data.rollback.includes('相反的批量启用/停用计划'));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const invalidAction = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.batch.action', target: 'bad', params: { action: 'restart', files: ['a.conf'] } })
  }, csrf);
  const invalidApplied = await req(`/api/v1/plans/${invalidAction.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: invalidAction.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(invalidApplied.r.status, 400);
  assert.match(invalidApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${invalidAction.j.data.id}`)).j.data.state, 'failed');

  const emptyFiles = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.batch.action', target: 'empty', params: { action: 'enable', files: [] } })
  }, csrf);
  const emptyApplied = await req(`/api/v1/plans/${emptyFiles.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: emptyFiles.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(emptyApplied.r.status, 400);
  assert.match(emptyApplied.j.error.code, /FNBOX_BAD_REQUEST/);

  const deletePlan = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.batch.action', target: '批量删除 2 个站点', params: { action: 'delete', files: ['a.example.conf', 'b.example.conf'] } })
  }, csrf);
  assert.equal(deletePlan.r.status, 200, JSON.stringify(deletePlan.j));
  assert.ok(deletePlan.j.data.impacts.some((item) => item.includes('移动到 OpenResty 容器 `.trash` 目录')));
  assert.ok(deletePlan.j.data.rollback.includes('容器 `.trash` 按时间戳文件恢复'));
});
test('D3.14-03c-16 ACME 账户创建与邮箱更新计划经统一执行器确认并拒绝非法参数', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.acme-account.create',
      target: 'letsencrypt',
      params: { email: 'admin@example.com', ca: 'letsencrypt', force: false }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('EC P-256 账户密钥')));
  assert.ok(created.j.data.rollback.includes('acme-account.backup-*.json'));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const badCa = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.acme-account.create', target: 'bad-ca', params: { email: 'admin@example.com', ca: 'bad-ca' } })
  }, csrf);
  const badCaApplied = await req(`/api/v1/plans/${badCa.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badCa.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badCaApplied.r.status, 400);
  assert.match(badCaApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${badCa.j.data.id}`)).j.data.state, 'failed');

  const badEmail = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.acme-account.create', target: 'bad-email', params: { email: 'not-an-email', ca: 'letsencrypt' } })
  }, csrf);
  const badEmailApplied = await req(`/api/v1/plans/${badEmail.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badEmail.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badEmailApplied.r.status, 400);
  assert.match(badEmailApplied.j.error.code, /FNBOX_BAD_REQUEST/);

  const updated = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.acme-account.email-update', target: 'admin@example.com', params: { email: 'admin@example.com' } })
  }, csrf);
  assert.equal(updated.r.status, 200, JSON.stringify(updated.j));
  assert.ok(updated.j.data.impacts.some((item) => item.includes('向 ACME CA 提交新的账户联系邮箱')));
  assert.ok(updated.j.data.rollback.includes('再次执行邮箱更新计划'));

  const updateMissing = await req(`/api/v1/plans/${updated.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: updated.j.data.resourceVersion })
  }, csrf);
  assert.equal(updateMissing.r.status, 412);
  assert.match(updateMissing.j.error.code, /FNBOX_PRECONDITION/);

  const updateBadEmail = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.acme-account.email-update', target: 'bad', params: { email: 'bad' } })
  }, csrf);
  const updateBadApplied = await req(`/api/v1/plans/${updateBadEmail.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: updateBadEmail.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(updateBadApplied.r.status, 400);
  assert.match(updateBadApplied.j.error.code, /FNBOX_BAD_REQUEST/);
});
test('D3.14-03c-17 站点备份与恢复计划经统一执行器确认并拒绝非法文件名', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const backupPlan = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.backup.create', target: 'demo.example.conf', params: { file: 'demo.example.conf' } })
  }, csrf);
  assert.equal(backupPlan.r.status, 200, JSON.stringify(backupPlan.j));
  assert.equal(backupPlan.j.data.risk, 'yellow');
  assert.ok(backupPlan.j.data.impacts.some((item) => item.includes('0600 权限写入 FnBox 本地站点备份目录')));
  assert.ok(backupPlan.j.data.rollback.includes('备份文件只新增不覆盖'));

  const badBackup = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.backup.create', target: 'bad name.conf', params: { file: 'bad name.conf' } })
  }, csrf);
  const badBackupApplied = await req(`/api/v1/plans/${badBackup.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badBackup.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badBackupApplied.r.status, 400);
  assert.match(badBackupApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${badBackup.j.data.id}`)).j.data.state, 'failed');

  const restorePlan = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.backup.restore', target: 'demo-2026-12-20T00-00-00-000Z.conf', params: { id: 'demo-2026-12-20T00-00-00-000Z.conf' } })
  }, csrf);
  assert.equal(restorePlan.r.status, 200, JSON.stringify(restorePlan.j));
  assert.equal(restorePlan.j.data.risk, 'red');
  assert.ok(restorePlan.j.data.impacts.some((item) => item.includes('覆盖当前 `.conf` 配置')));
  assert.ok(restorePlan.j.data.rollback.includes('先创建当前配置备份再执行恢复'));

  const applyMissing = await req(`/api/v1/plans/${restorePlan.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: restorePlan.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${restorePlan.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: restorePlan.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const badRestore = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.backup.restore', target: '../evil.conf', params: { id: '../evil.conf' } })
  }, csrf);
  const badRestoreApplied = await req(`/api/v1/plans/${badRestore.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badRestore.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badRestoreApplied.r.status, 400);
  assert.match(badRestoreApplied.j.error.code, /FNBOX_BAD_REQUEST/);
});
test('D3.14-03c-18 站点日志清空计划经统一执行器确认并拒绝缺失路径', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.logs.clear',
      target: 'demo.example.conf',
      params: { file: 'demo.example.conf', logPath: '/usr/local/openresty/nginx/logs/access.log' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('截断为 0 字节')));
  assert.ok(created.j.data.rollback.includes('日志截断不提供内容回滚'));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const badFile = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.logs.clear', target: 'bad name.conf', params: { file: 'bad name.conf', logPath: '/var/log/access.log' } })
  }, csrf);
  const badFileApplied = await req(`/api/v1/plans/${badFile.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badFile.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badFileApplied.r.status, 400);
  assert.match(badFileApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${badFile.j.data.id}`)).j.data.state, 'failed');

  const missingPath = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.logs.clear', target: 'demo.example.conf', params: { file: 'demo.example.conf', logPath: '' } })
  }, csrf);
  const missingPathApplied = await req(`/api/v1/plans/${missingPath.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: missingPath.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(missingPathApplied.r.status, 400);
  assert.match(missingPathApplied.j.error.code, /FNBOX_BAD_REQUEST/);
});
test('D3.14-03c-19 站点配置保存计划经统一执行器确认并拒绝空配置', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.save',
      target: 'demo.example.conf',
      params: { file: 'demo.example.conf', content: 'server { listen 80; server_name demo.example; }', enabled: true }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('覆盖指定站点的 Nginx/OpenResty 配置文本')));
  assert.ok(created.j.data.rollback.includes('先使用站点备份计划保存当前配置'));
  assert.equal(created.j.data.params.content[PLAN_SECRET_REDACTED], true);

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const badFile = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.save', target: 'bad name.conf', params: { file: 'bad name.conf', content: 'server {}' } })
  }, csrf);
  const badFileApplied = await req(`/api/v1/plans/${badFile.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badFile.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badFileApplied.r.status, 400);
  assert.match(badFileApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${badFile.j.data.id}`)).j.data.state, 'failed');

  const emptyContent = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.save', target: 'demo.example.conf', params: { file: 'demo.example.conf', content: '   ' } })
  }, csrf);
  const emptyApplied = await req(`/api/v1/plans/${emptyContent.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: emptyContent.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(emptyApplied.r.status, 400);
  assert.match(emptyApplied.j.error.code, /FNBOX_BAD_REQUEST/);
});
test('D3.14-03c-20 批量证书应用计划经统一执行器确认并拒绝空站点', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'certs.batch-apply',
      target: 'app.example.com',
      params: { domain: 'app.example.com', files: ['demo.example.conf', 'api.example.conf'] }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('批量写入已启用 HTTPS 的站点配置')));
  assert.ok(created.j.data.rollback.includes('使用应用前的站点备份或逐站重新应用旧证书'));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const badDomain = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'certs.batch-apply', target: 'bad', params: { domain: 'bad', files: ['demo.example.conf'] } })
  }, csrf);
  const badDomainApplied = await req(`/api/v1/plans/${badDomain.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badDomain.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badDomainApplied.r.status, 400);
  assert.match(badDomainApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${badDomain.j.data.id}`)).j.data.state, 'failed');

  const emptyFiles = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'certs.batch-apply', target: 'app.example.com', params: { domain: 'app.example.com', files: [] } })
  }, csrf);
  const emptyApplied = await req(`/api/v1/plans/${emptyFiles.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: emptyFiles.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(emptyApplied.r.status, 400);
  assert.match(emptyApplied.j.error.code, /FNBOX_BAD_REQUEST/);
});
test('D3.14-03c-21 ACME 签发计划经统一执行器确认并拒绝缺失账户', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({
      kind: 'sites.cert.acme-issue',
      target: 'app.example.com',
      params: { domain: 'app.example.com', altNames: 'api.example.com', accountId: 'dns-1', site: 'demo.example.conf' }
    })
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  assert.equal(created.j.data.risk, 'red');
  assert.ok(created.j.data.impacts.some((item) => item.includes('DNS-01 TXT 挑战')));
  assert.ok(created.j.data.rollback.includes('ACME 订单和 CA 侧证书不会因本地删除自动注销'));

  const applyMissing = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion })
  }, csrf);
  assert.equal(applyMissing.r.status, 412);
  assert.match(applyMissing.j.error.code, /FNBOX_PRECONDITION/);

  const applyWrong = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' })
  }, csrf);
  assert.equal(applyWrong.r.status, 412);
  assert.match(applyWrong.j.error.code, /FNBOX_PRECONDITION/);

  const badDomain = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.cert.acme-issue', target: 'bad', params: { domain: 'bad', accountId: 'dns-1' } })
  }, csrf);
  const badDomainApplied = await req(`/api/v1/plans/${badDomain.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badDomain.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badDomainApplied.r.status, 400);
  assert.match(badDomainApplied.j.error.code, /FNBOX_BAD_REQUEST/);
  assert.equal((await req(`/api/v1/plans/${badDomain.j.data.id}`)).j.data.state, 'failed');

  const missingAccount = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.cert.acme-issue', target: 'app.example.com', params: { domain: 'app.example.com', accountId: '' } })
  }, csrf);
  const missingAccountApplied = await req(`/api/v1/plans/${missingAccount.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: missingAccount.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(missingAccountApplied.r.status, 400);
  assert.match(missingAccountApplied.j.error.code, /FNBOX_BAD_REQUEST/);

  const badSite = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'sites.cert.acme-issue', target: 'app.example.com', params: { domain: 'app.example.com', accountId: 'dns-1', site: '../evil.conf' } })
  }, csrf);
  const badSiteApplied = await req(`/api/v1/plans/${badSite.j.data.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: badSite.j.data.resourceVersion, confirm: 'APPLY' })
  }, csrf);
  assert.equal(badSiteApplied.r.status, 400);
  assert.match(badSiteApplied.j.error.code, /FNBOX_BAD_REQUEST/);
});
test('P2-01 plans 执行与回滚草案写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/plans/missing/apply', '{}'],
    ['POST', '/api/v1/plans/missing/rollback-draft', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 文件上传/保存/计划写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const paths = [
    '/api/v1/files/upload?path=/tmp',
    '/api/v1/files/content',
    '/api/v1/files/plan-copy',
    '/api/v1/files/plan-move',
    '/api/v1/files/plan-delete',
  ];
  for (const path of paths) {
    const missingCsrf = await req(path, { method: 'POST', body: '{}' });
    assert.equal(missingCsrf.r.status, 403, path);
    const nonAdmin = await req(path, {
      method: 'POST',
      body: '{}',
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, path);
  }
});
test('P2-01 任务与备份计划写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/tasks', '{}'],
    ['PATCH', '/api/v1/tasks/missing', '{}'],
    ['DELETE', '/api/v1/tasks/missing', '{}'],
    ['POST', '/api/v1/tasks/missing/run', '{}'],
    ['POST', '/api/v1/backups', '{}'],
    ['POST', '/api/v1/backups/missing/verify', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 restic 备份写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/restic/repos', '{}'],
    ['PATCH', '/api/v1/restic/repos/missing', '{}'],
    ['DELETE', '/api/v1/restic/repos/missing', '{}'],
    ['POST', '/api/v1/restic/repos/missing/init', '{}'],
    ['POST', '/api/v1/restic/repos/missing/test', '{}'],
    ['POST', '/api/v1/restic/repos/missing/unlock', '{}'],
    ['POST', '/api/v1/restic/jobs', '{}'],
    ['PATCH', '/api/v1/restic/jobs/missing', '{}'],
    ['DELETE', '/api/v1/restic/jobs/missing', '{}'],
    ['POST', '/api/v1/restic/jobs/missing/dry-run', '{}'],
    ['POST', '/api/v1/restic/jobs/missing/run', '{}'],
    ['DELETE', '/api/v1/restic/repos/missing/snapshots/missing', '{}'],
    ['POST', '/api/v1/restic/restore', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 联动媒体库写路由经注册器保留管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const cases = [
    ['POST', '/api/v1/media-library/config/reveal', '{}'],
    ['PUT', '/api/v1/media-library/config', '{}'],
    ['POST', '/api/v1/media-library/scan', '{}'],
    ['POST', '/api/v1/media-library/compose/preview', '{}'],
    ['POST', '/api/v1/media-library/plans', '{}'],
    ['POST', '/api/v1/media-library/plans/missing/apply', '{}'],
  ];
  for (const [method, path, body] of cases) {
    const missingCsrf = await req(path, { method, body });
    assert.equal(missingCsrf.r.status, 403, `${method} ${path}`);
    const nonAdmin = await req(path, {
      method,
      body,
      headers: { 'x-trim-isadmin': '0' },
    }, csrf);
    assert.equal(nonAdmin.r.status, 403, `${method} ${path}`);
  }
});
test('P2-01 AI 问答与计划草案写路由经注册器保留 CSRF/管理员门禁', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const askMissing = await req('/api/v1/ai/ask', { method: 'POST', body: '{"question":"x"}' });
  assert.equal(askMissing.r.status, 403);
  const draftMissing = await req('/api/v1/ai/plan-draft', { method: 'POST', body: '{"question":"x"}' });
  assert.equal(draftMissing.r.status, 403);
  const draftNonAdmin = await req('/api/v1/ai/plan-draft', {
    method: 'POST',
    body: '{"question":"x"}',
    headers: { 'x-trim-isadmin': '0' },
  }, csrf);
  assert.equal(draftNonAdmin.r.status, 403);
});
test('P2-01 未注册 API 经统一兜底返回 404 信封', async () => {
  const res = await req('/api/v1/__not_registered__');
  assert.equal(res.r.status, 404);
  assert.equal(res.j.ok, false);
  assert.equal(res.j.error.code, 'FNBOX_NOT_FOUND');
  assert.match(res.j.error.requestId ?? '', /^[0-9a-f-]{36}$/);
  assert.equal(res.r.headers.get('x-request-id'), res.j.error.requestId);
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
  assert.equal(persisted.ai.apiKey, '');
  assert.equal(persisted.ai.fallback.apiKey, '');
  const credentialRows = JSON.parse(fs.readFileSync(path.join(tmp, 'var', 'credentials.json'), 'utf8'));
  const primaryCredential = credentialRows.find((row) => row.id === 'ai-primary');
  assert.ok(primaryCredential, 'AI 主 Key 必须进入凭据密文库');
  assert.match(primaryCredential.secretSealed, /^v1:/);
  assert.doesNotMatch(JSON.stringify(credentialRows), /qa-secret-key/);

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
  const credentialAfterBlank = JSON.parse(fs.readFileSync(path.join(tmp, 'var', 'credentials.json'), 'utf8'));
  assert.ok(credentialAfterBlank.some((row) => row.id === 'ai-primary' && /^v1:/.test(row.secretSealed)), '留空 Key 不得删除既有密文凭据');

  const noCsrf = await req('/api/v1/settings/ai', { method: 'POST', body: JSON.stringify(payload) });
  assert.equal(noCsrf.r.status, 403);
  const nonAdmin = await req('/api/v1/settings/ai', {
    method: 'POST',
    headers: { 'x-trim-isadmin': '0' },
    body: JSON.stringify(payload),
  }, csrf);
  assert.equal(nonAdmin.r.status, 403);
});
test('P2-08 设置内核：主题/仪表盘审计、Webhook 掩码与掩码不覆盖', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;

  const theme = await req('/api/v1/settings/theme', {
    method: 'POST',
    body: JSON.stringify({ mode: 'dark', density: 'compact', radius: 12 }),
  }, csrf);
  assert.equal(theme.r.status, 200, JSON.stringify(theme.j));
  assert.equal(theme.j.data.uiTheme.mode, 'dark');
  assert.equal(theme.j.data.uiTheme.density, 'compact');

  const dashboard = await req('/api/v1/settings/dashboard', {
    method: 'POST',
    body: JSON.stringify({ showGreeting: false, showWeather: false }),
  }, csrf);
  assert.equal(dashboard.r.status, 200, JSON.stringify(dashboard.j));
  assert.equal(dashboard.j.data.dashboard.showGreeting, false);
  assert.equal(dashboard.j.data.dashboard.showWeather, false);

  const auditRows = readAuditRows();
  assert.ok(auditRows.some((row) => row.action === 'settings.theme.update' && row.actor === 'seven'));
  assert.ok(auditRows.some((row) => row.action === 'settings.dashboard.update' && row.actor === 'seven'));

  const applySettingsPlan = async (params) => {
    const created = await req('/api/v1/plans', {
      method: 'POST',
      body: JSON.stringify({ kind: 'settings.update', target: 'settings', params }),
    }, csrf);
    assert.equal(created.r.status, 200, JSON.stringify(created.j));
    const applied = await req(`/api/v1/plans/${created.j.data.id}/apply`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion: created.j.data.resourceVersion, confirm: 'YES' }),
    }, csrf);
    assert.equal(applied.r.status, 200, JSON.stringify(applied.j));
    return applied;
  };

  const mockReceived = [];
  const mockServer = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk.toString('utf8'); });
    request.on('end', () => {
      mockReceived.push({ url: request.url, body });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockServer.address().port;
  const webhookUrl = `http://127.0.0.1:${mockPort}/hook?token=secret-token`;
  try {
    const missingConfirmPlan = await req('/api/v1/plans', {
      method: 'POST',
      body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { notifyEnabled: true, webhookUrl } }),
    }, csrf);
    assert.equal(missingConfirmPlan.r.status, 200, JSON.stringify(missingConfirmPlan.j));
    const missingConfirmApply = await req(`/api/v1/plans/${missingConfirmPlan.j.data.id}/apply`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion: missingConfirmPlan.j.data.resourceVersion }),
    }, csrf);
    assert.equal(missingConfirmApply.r.status, 412);
    assert.equal(missingConfirmApply.j.error?.code, 'FNBOX_PRECONDITION');

    await applySettingsPlan({ notifyEnabled: true, webhookUrl });
    const settings = await req('/api/v1/settings');
    assert.equal(settings.j.data.notify.webhookUrl, '••••••');
    assert.doesNotMatch(JSON.stringify(settings.j.data), /secret-token/);

    const alertsPage = await req('/api/v1/pages/alerts');
    assert.equal(alertsPage.r.status, 200);
    assert.match(JSON.stringify(alertsPage.j.data), /••••••/);
    assert.doesNotMatch(JSON.stringify(alertsPage.j.data), /secret-token/);

    const testWebhook = await req('/api/v1/alerts/channels/test', { method: 'POST', body: '{}' }, csrf);
    assert.equal(testWebhook.r.status, 200, JSON.stringify(testWebhook.j));
    assert.equal(testWebhook.j.data.status, 200);
    assert.equal(mockReceived.length, 1);
    assert.match(mockReceived[0].body, /fnbox 测试通知/);

    const persisted = JSON.parse(fs.readFileSync(path.join(tmp, 'etc', 'settings.json'), 'utf8'));
    assert.equal(persisted.notify.webhookUrl, '');
    assert.doesNotMatch(JSON.stringify(persisted), /secret-token/);
    const storedCredentials = JSON.parse(fs.readFileSync(path.join(tmp, 'var', 'credentials.json'), 'utf8'));
    const webhookCredential = storedCredentials.find((item) => item.id === 'notify-webhook');
    assert.ok(webhookCredential);
    assert.equal(webhookCredential.kind, 'webhook');
    assert.match(webhookCredential.secretSealed, /^v1:/);

    await applySettingsPlan({ notifyEnabled: true, webhookUrl: '••••••' });
    const maskedPersisted = JSON.parse(fs.readFileSync(path.join(tmp, 'etc', 'settings.json'), 'utf8'));
    assert.equal(maskedPersisted.notify.webhookUrl, '');
    assert.ok(JSON.parse(fs.readFileSync(path.join(tmp, 'var', 'credentials.json'), 'utf8')).some((item) => item.id === 'notify-webhook'));

    const invalidPlan = await req('/api/v1/plans', {
      method: 'POST',
      body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { notifyEnabled: true, webhookUrl: 'ftp://hooks.example.invalid/x' } }),
    }, csrf);
    assert.equal(invalidPlan.r.status, 200, JSON.stringify(invalidPlan.j));
    const invalidApply = await req(`/api/v1/plans/${invalidPlan.j.data.id}/apply`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion: invalidPlan.j.data.resourceVersion, confirm: 'YES' }),
    }, csrf);
    assert.equal(invalidApply.r.status, 400);
    assert.equal(invalidApply.j.error?.code, 'FNBOX_BAD_REQUEST');
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }
});
test('39 页导航与每页可渲染', async () => {
  const { j } = await req('/api/v1/nav');
  assert.equal(j.data.pages.length, 39);
  for (const p of j.data.pages) {
    const { r, j: pg } = await req(`/api/v1/pages/${p.id}`);
    assert.equal(r.status, 200, p.id); assert.equal(pg.data.id, p.id); assert.ok(pg.data.sections.length >= 1, p.id);
  }
  const missing = await req('/api/v1/pages/does-not-exist');
  assert.equal(missing.r.status, 404);
  assert.equal(missing.j.error?.code, 'FNBOX_NOT_FOUND');
  assert.ok(!missing.j.data?.sections, '未知页面不得返回 sections');
});
test('P2-01 首批注册路由保持 GET 响应信封', async () => {
  for (const path of ['/api/v1/alerts/rules', '/api/v1/alerts']) {
    const { r, j } = await req(path);
    assert.equal(r.status, 200, path);
    assert.equal(j.ok, true, path);
    assert.deepEqual(j.data, [], path);
  }
});
test('P2-01 基础只读 GET 经注册器保持信封与降级语义', async () => {
  const openapi = await req('/api/v1/openapi');
  assert.equal(openapi.r.status, 200);
  assert.match(String(openapi.j.openapi), /^3\./);

  const capabilities = await req('/api/v1/capabilities');
  assert.equal(capabilities.r.status, 200);
  assert.equal(typeof capabilities.j.data, 'object');

  const t5Status = await req('/api/v1/t5/status');
  assert.equal(t5Status.r.status, 200);
  assert.equal(typeof t5Status.j.data.authorized, 'boolean');

  const t5System = await req('/api/v1/t5/system');
  assert.ok([200, 401, 503].includes(t5System.r.status));
  if (t5System.r.status === 200) assert.equal(t5System.j.data.source, 'T5');

  const overview = await req('/api/v1/overview');
  assert.equal(overview.r.status, 200);
  assert.equal(typeof overview.j.data.capabilities, 'object');
  assert.equal(typeof overview.j.data.sample, 'object');
  assert.equal(typeof overview.j.data.version, 'string');

  const metrics = await req('/api/v1/metrics?range=1h');
  assert.equal(metrics.r.status, 200);
  assert.equal(metrics.j.data.range, '1h');
  assert.ok(Array.isArray(metrics.j.data.samples));

  const planKinds = await req('/api/v1/plans/kinds');
  assert.equal(planKinds.r.status, 200);
  assert.ok(Array.isArray(planKinds.j.data) || typeof planKinds.j.data === 'object');
});
test('P2-01 站点模板与运行环境 GET 经注册器保持响应语义', async () => {
  const templates = await req('/api/v1/sites/templates');
  assert.equal(templates.r.status, 200);
  assert.equal(templates.j.ok, true);
  assert.ok(Array.isArray(templates.j.data));

  const runtimes = await req('/api/v1/sites/runtimes');
  assert.ok([200, 503].includes(runtimes.r.status));
  if (runtimes.r.status === 200) {
    assert.equal(runtimes.j.ok, true);
    assert.ok(Array.isArray(runtimes.j.data));
  } else {
    assert.equal(runtimes.j.ok, false);
    assert.equal(runtimes.j.error.code, 'FNBOX_CAPABILITY');
    assert.ok(typeof runtimes.j.error.message === 'string' && runtimes.j.error.message.length > 0);
  }
});
test('P2-01 管理员 GET 路由经注册器保留管理员门禁', async () => {
  const admin = await req('/api/v1/checks');
  assert.equal(admin.r.status, 200);
  assert.equal(admin.j.ok, true);
  assert.equal(admin.j.data.summary.total, 46);

  const ipdb = await req('/api/v1/access-map/ipdb/status');
  assert.equal(ipdb.r.status, 200);
  assert.equal(ipdb.j.ok, true);
  assert.ok(['ip2region', 'country-fallback', 'unavailable'].includes(ipdb.j.data.mode));

  const nonAdmin = await req('/api/v1/checks', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(nonAdmin.r.status, 403);
  assert.equal(nonAdmin.j.ok, false);

  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const runMissingCsrf = await req('/api/v1/checks/run', { method: 'POST', body: '{}' });
  assert.equal(runMissingCsrf.r.status, 403);
  const runNonAdmin = await req('/api/v1/checks/run', {
    method: 'POST',
    body: '{}',
    headers: { 'x-trim-isadmin': '0' },
  }, csrf);
  assert.equal(runNonAdmin.r.status, 403);

  const ipdbNonAdmin = await req('/api/v1/access-map/ipdb/status', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(ipdbNonAdmin.r.status, 403);
  assert.equal(ipdbNonAdmin.j.ok, false);

  const portForwards = await req('/api/v1/firewall/port-forwards');
  assert.equal(portForwards.r.status, 200);
  assert.equal(portForwards.j.ok, true);
  assert.equal(typeof portForwards.j.data.available, 'boolean');
  assert.ok(Array.isArray(portForwards.j.data.rules));
  assert.ok(Array.isArray(portForwards.j.data.errors));
  assert.ok(['ssh-privileged-readonly', 'unavailable'].includes(portForwards.j.data.channel));

  const portForwardsNonAdmin = await req('/api/v1/firewall/port-forwards', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(portForwardsNonAdmin.r.status, 403);
  assert.equal(portForwardsNonAdmin.j.ok, false);

  const plans = await req('/api/v1/plans');
  assert.equal(plans.r.status, 200);
  assert.equal(plans.j.ok, true);
  assert.ok(Array.isArray(plans.j.data));

  const missingPlan = await req('/api/v1/plans/PL-NO-SUCH-P2-01');
  assert.equal(missingPlan.r.status, 404);
  assert.equal(missingPlan.j.ok, false);
  assert.equal(missingPlan.j.error.code, 'FNBOX_NOT_FOUND');

  const planVerifyNonAdmin = await req('/api/v1/plans/PL-NO-SUCH-P2-01/verify', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(planVerifyNonAdmin.r.status, 403);
  assert.equal(planVerifyNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const dnsAccounts = await req('/api/v1/sites/dns');
  assert.equal(dnsAccounts.r.status, 200);
  assert.equal(dnsAccounts.j.ok, true);
  assert.ok(Array.isArray(dnsAccounts.j.data));
  assert.ok(!JSON.stringify(dnsAccounts.j.data).includes('accessKeySecret'), 'DNS 列表不得返回密钥明文');
  const dnsAccountsNonAdmin = await req('/api/v1/sites/dns', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(dnsAccountsNonAdmin.r.status, 200, '当前 DNS 列表保持登录可读；密钥明文必须始终脱敏');
  assert.ok(!JSON.stringify(dnsAccountsNonAdmin.j.data).includes('accessKeySecret'), '普通用户 DNS 列表也不得返回密钥明文');

  const acmeAccount = await req('/api/v1/sites/acme-account');
  assert.equal(acmeAccount.r.status, 200);
  assert.equal(acmeAccount.j.ok, true);
  assert.equal(typeof acmeAccount.j.data.exists, 'boolean');
  assert.equal('privateKey' in acmeAccount.j.data, false);
  assert.equal('jwk' in acmeAccount.j.data, false);

  const certAdopt = await req('/api/v1/sites/cert/adopt');
  assert.equal(certAdopt.r.status, 200);
  assert.equal(certAdopt.j.ok, true);
  assert.ok(['idle', 'running', 'done', 'failed'].includes(certAdopt.j.data.state));

  const settings = await req('/api/v1/settings');
  assert.equal(settings.r.status, 200);
  assert.equal(settings.j.ok, true);
  assert.equal(typeof settings.j.data.ai, 'object');
  assert.ok(['', '••••••'].includes(settings.j.data.ai.apiKey));
  assert.ok(['', '••••••'].includes(settings.j.data.ai.fallback.apiKey));

  const sshHosts = await req('/api/v1/ssh/hosts');
  assert.equal(sshHosts.r.status, 200);
  assert.equal(sshHosts.j.ok, true);
  assert.ok(Array.isArray(sshHosts.j.data));
  const sshHostsJson = JSON.stringify(sshHosts.j.data);
  assert.ok(!sshHostsJson.includes('Sealed'), 'SSH 主机列表不得返回密封凭据字段');
  assert.ok(!sshHostsJson.includes('privateKey'), 'SSH 主机列表不得返回私钥明文');

  const notifications = await req('/api/v1/notifications?limit=1');
  assert.equal(notifications.r.status, 200);
  assert.equal(notifications.j.ok, true);
  assert.ok(Array.isArray(notifications.j.data.items));
  assert.equal(typeof notifications.j.data.unread, 'number');
  assert.ok(notifications.j.data.items.length <= 1);

  const aiSessions = await req('/api/v1/ai/sessions');
  assert.equal(aiSessions.r.status, 200);
  assert.equal(aiSessions.j.ok, true);
  assert.ok(Array.isArray(aiSessions.j.data));

  const tasks = await req('/api/v1/tasks');
  assert.equal(tasks.r.status, 200);
  assert.equal(tasks.j.ok, true);
  assert.ok(Array.isArray(tasks.j.data.tasks));
  assert.ok(Array.isArray(tasks.j.data.runs));

  const backups = await req('/api/v1/backups');
  assert.equal(backups.r.status, 200);
  assert.equal(backups.j.ok, true);
  assert.ok(Array.isArray(backups.j.data.backups));
  assert.ok(Array.isArray(backups.j.data.verifications));

  const guard = await req('/api/v1/guard');
  assert.equal(guard.r.status, 200);
  assert.equal(guard.j.ok, true);
  assert.ok(Array.isArray(guard.j.data.entries));
  assert.ok(Array.isArray(guard.j.data.records));

  const appSources = await req('/api/v1/appstore/sources');
  assert.equal(appSources.r.status, 200);
  assert.equal(appSources.j.ok, true);
  assert.ok(Array.isArray(appSources.j.data.sources));

  const fnpackSources = await req('/api/v1/appstore/fnpack-sources');
  assert.equal(fnpackSources.r.status, 200);
  assert.equal(fnpackSources.j.ok, true);
  assert.ok(Array.isArray(fnpackSources.j.data.sources));

  const siteBackups = await req('/api/v1/sites/backups');
  assert.equal(siteBackups.r.status, 200);
  assert.equal(siteBackups.j.ok, true);
  assert.ok(Array.isArray(siteBackups.j.data));
  const siteBackupsNonAdmin = await req('/api/v1/sites/backups', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(siteBackupsNonAdmin.r.status, 200, '当前备份列表保持登录可读；备份/恢复 POST 仍由管理员门禁保护');
  assert.ok(Array.isArray(siteBackupsNonAdmin.j.data));

  const siteChanges = await req('/api/v1/sites/changes?file=example.conf&limit=20');
  assert.equal(siteChanges.r.status, 200);
  assert.equal(siteChanges.j.ok, true);
  assert.ok(Array.isArray(siteChanges.j.data.events));
  assert.equal(typeof siteChanges.j.data.generatedAt, 'string');

  const siteChangesNonAdmin = await req('/api/v1/sites/changes', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(siteChangesNonAdmin.r.status, 403);
  assert.equal(siteChangesNonAdmin.j.ok, false);

  const resticRepos = await req('/api/v1/restic/repos');
  assert.equal(resticRepos.r.status, 200);
  assert.equal(resticRepos.j.ok, true);
  assert.ok(Array.isArray(resticRepos.j.data.repos));

  const resticReposNonAdmin = await req('/api/v1/restic/repos', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(resticReposNonAdmin.r.status, 403);
  assert.equal(resticReposNonAdmin.j.ok, false);

  const resticStatus = await req('/api/v1/restic/status');
  assert.equal(resticStatus.r.status, 200);
  assert.equal(resticStatus.j.ok, true);
  assert.ok(['docker', 'unavailable'].includes(resticStatus.j.data.runtime.mode));
  assert.ok(Array.isArray(resticStatus.j.data.repos));
  assert.ok(Array.isArray(resticStatus.j.data.jobs));
  assert.ok(Array.isArray(resticStatus.j.data.runs));
  assert.ok(Array.isArray(resticStatus.j.data.restores));

  const resticStatusNonAdmin = await req('/api/v1/restic/status', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(resticStatusNonAdmin.r.status, 403);
  assert.equal(resticStatusNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const resticJobs = await req('/api/v1/restic/jobs');
  assert.equal(resticJobs.r.status, 200);
  assert.equal(resticJobs.j.ok, true);
  assert.ok(Array.isArray(resticJobs.j.data.jobs));

  const resticJobsNonAdmin = await req('/api/v1/restic/jobs', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(resticJobsNonAdmin.r.status, 403);
  assert.equal(resticJobsNonAdmin.j.ok, false);

  const resticRuns = await req('/api/v1/restic/runs');
  assert.equal(resticRuns.r.status, 200);
  assert.equal(resticRuns.j.ok, true);
  assert.ok(Array.isArray(resticRuns.j.data.runs));

  const resticRunsNonAdmin = await req('/api/v1/restic/runs', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(resticRunsNonAdmin.r.status, 403);
  assert.equal(resticRunsNonAdmin.j.ok, false);

  const resticRestores = await req('/api/v1/restic/restores');
  assert.equal(resticRestores.r.status, 200);
  assert.equal(resticRestores.j.ok, true);
  assert.ok(Array.isArray(resticRestores.j.data.restores));

  const resticRestoresNonAdmin = await req('/api/v1/restic/restores', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(resticRestoresNonAdmin.r.status, 403);
  assert.equal(resticRestoresNonAdmin.j.ok, false);

  const resticTreeNonAdmin = await req('/api/v1/restic/repos/missing-repo/snapshots/abc123def456789/tree', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(resticTreeNonAdmin.r.status, 403);
  assert.equal(resticTreeNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const resticBackrest = await req('/api/v1/restic/backrest');
  assert.equal(resticBackrest.r.status, 200);
  assert.equal(resticBackrest.j.ok, true);
  assert.equal(resticBackrest.j.data.readOnly, true);

  const resticBackrestNonAdmin = await req('/api/v1/restic/backrest', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(resticBackrestNonAdmin.r.status, 403);
  assert.equal(resticBackrestNonAdmin.j.ok, false);

  const mediaGuides = await req('/api/v1/media-library/stack-guides');
  assert.equal(mediaGuides.r.status, 200);
  assert.equal(mediaGuides.j.ok, true);
  assert.ok(Array.isArray(mediaGuides.j.data.guides));

  const mediaGuidesNonAdmin = await req('/api/v1/media-library/stack-guides', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(mediaGuidesNonAdmin.r.status, 403);
  assert.equal(mediaGuidesNonAdmin.j.ok, false);

  const mediaPlans = await req('/api/v1/media-library/plans');
  assert.equal(mediaPlans.r.status, 200);
  assert.equal(mediaPlans.j.ok, true);
  assert.ok(Array.isArray(mediaPlans.j.data.plans));

  const mediaPlansNonAdmin = await req('/api/v1/media-library/plans', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(mediaPlansNonAdmin.r.status, 403);
  assert.equal(mediaPlansNonAdmin.j.ok, false);

  const mediaConfig = await req('/api/v1/media-library/config');
  assert.equal(mediaConfig.r.status, 200);
  assert.equal(mediaConfig.j.ok, true);
  assert.equal(typeof mediaConfig.j.data.config, 'object');
  assert.equal(typeof mediaConfig.j.data.config.services, 'object');
  assert.ok(!JSON.stringify(mediaConfig.j.data).includes('apiKeySealed'));

  const mediaConfigNonAdmin = await req('/api/v1/media-library/config', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(mediaConfigNonAdmin.r.status, 403);
  assert.equal(mediaConfigNonAdmin.j.ok, false);

  const mediaStatus = await req('/api/v1/media-library/status');
  assert.equal(mediaStatus.r.status, 200);
  assert.equal(mediaStatus.j.ok, true);
  assert.equal(typeof mediaStatus.j.data.config, 'object');
  assert.ok(Array.isArray(mediaStatus.j.data.containers));
  assert.ok(!JSON.stringify(mediaStatus.j.data).includes('apiKeySealed'));

  const mediaStatusNonAdmin = await req('/api/v1/media-library/status', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(mediaStatusNonAdmin.r.status, 403);
  assert.equal(mediaStatusNonAdmin.j.ok, false);

  const mediaInspection = await req('/api/v1/media-library/stack-inspection');
  assert.equal(mediaInspection.r.status, 200);
  assert.equal(mediaInspection.j.ok, true);
  assert.equal(mediaInspection.j.data.readOnly, true);
  assert.equal(typeof mediaInspection.j.data.summary, 'object');

  const mediaInspectionNonAdmin = await req('/api/v1/media-library/stack-inspection', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(mediaInspectionNonAdmin.r.status, 403);
  assert.equal(mediaInspectionNonAdmin.j.ok, false);

  const dashboardLive = await req('/api/v1/dashboard/live');
  assert.equal(dashboardLive.r.status, 200);
  assert.equal(dashboardLive.j.ok, true);
  assert.equal(typeof dashboardLive.j.data.at, 'string');
  assert.equal(typeof dashboardLive.j.data.energy, 'object');

  const dashboardLiveNonAdmin = await req('/api/v1/dashboard/live', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(dashboardLiveNonAdmin.r.status, 200);
  assert.equal(dashboardLiveNonAdmin.j.ok, true);

  const monitorSystem = await req('/api/v1/monitor/system');
  assert.equal(monitorSystem.r.status, 200);
  assert.equal(monitorSystem.j.ok, true);
  assert.equal(typeof monitorSystem.j.data.at, 'string');
  assert.equal(typeof monitorSystem.j.data.cpu, 'object');
  assert.equal(typeof monitorSystem.j.data.memory, 'object');
  for (const key of ['disks', 'blockDevices', 'nets', 'processes', 'ports', 'routes', 'dns', 'degraded']) {
    assert.ok(Array.isArray(monitorSystem.j.data[key]), `monitor/system.${key} 应为数组`);
  }
  assert.equal(typeof monitorSystem.j.data.cpu, 'object');
  assert.equal(typeof monitorSystem.j.data.memory, 'object');

  const monitorSystemNonAdmin = await req('/api/v1/monitor/system', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(monitorSystemNonAdmin.r.status, 200);
  assert.equal(monitorSystemNonAdmin.j.ok, true);

  const networkOverview = await req('/api/v1/network/overview');
  assert.equal(networkOverview.r.status, 200);
  assert.equal(networkOverview.j.ok, true);
  assert.equal(typeof networkOverview.j.data.at, 'string');
  for (const key of ['interfaces', 'traffic', 'ports', 'routes', 'dns', 'degraded']) {
    assert.ok(Array.isArray(networkOverview.j.data[key]), `network/overview.${key} 应为数组`);
  }

  const networkOverviewNonAdmin = await req('/api/v1/network/overview', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(networkOverviewNonAdmin.r.status, 200);
  assert.equal(networkOverviewNonAdmin.j.ok, true);

  const databases = await req('/api/v1/databases');
  assert.ok([200, 503].includes(databases.r.status));
  if (databases.r.status === 200) {
    assert.equal(databases.j.ok, true);
    assert.ok(Array.isArray(databases.j.data));
  } else {
    assert.equal(databases.j.ok, false);
    assert.equal(databases.j.error.code, 'FNBOX_CAPABILITY');
    assert.ok(!Array.isArray(databases.j.data));
  }

  const databasesNonAdmin = await req('/api/v1/databases', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(databasesNonAdmin.r.status));
  if (databasesNonAdmin.r.status === 200) {
    assert.equal(databasesNonAdmin.j.ok, true);
    assert.ok(Array.isArray(databasesNonAdmin.j.data));
  } else {
    assert.equal(databasesNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const firewallMissingHost = await req('/api/v1/firewall');
  assert.equal(firewallMissingHost.r.status, 400);
  assert.equal(firewallMissingHost.j.ok, false);
  assert.equal(firewallMissingHost.j.error.code, 'FNBOX_BAD_REQUEST');

  const firewallNonAdmin = await req('/api/v1/firewall', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(firewallNonAdmin.r.status, 403);
  assert.equal(firewallNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const fnosFirewall = await req('/api/v1/firewall/fnos');
  assert.ok([200, 503].includes(fnosFirewall.r.status));
  if (fnosFirewall.r.status === 200) {
    assert.equal(fnosFirewall.j.ok, true);
    assert.equal(typeof fnosFirewall.j.data, 'object');
    assert.ok(fnosFirewall.j.data !== null);
  } else {
    assert.equal(fnosFirewall.j.error.code, 'FNBOX_CAPABILITY');
  }

  const fnosFirewallNonAdmin = await req('/api/v1/firewall/fnos', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(fnosFirewallNonAdmin.r.status, 403);
  assert.equal(fnosFirewallNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const ipBlocker = await req('/api/v1/firewall/ipblocker');
  assert.ok([200, 503].includes(ipBlocker.r.status));
  if (ipBlocker.r.status === 200) {
    assert.equal(ipBlocker.j.ok, true);
    assert.equal(ipBlocker.j.data.available, true);
    assert.ok(Array.isArray(ipBlocker.j.data.deny));
    assert.ok(Array.isArray(ipBlocker.j.data.allow));
  } else {
    assert.equal(ipBlocker.j.error.code, 'FNBOX_CAPABILITY');
  }

  const ipBlockerNonAdmin = await req('/api/v1/firewall/ipblocker', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(ipBlockerNonAdmin.r.status, 403);
  assert.equal(ipBlockerNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const dockerOverview = await req('/api/v1/docker/overview');
  assert.ok([200, 503].includes(dockerOverview.r.status));
  if (dockerOverview.r.status === 200) {
    assert.equal(dockerOverview.j.ok, true);
    assert.equal(typeof dockerOverview.j.data.generatedAt, 'string');
    assert.equal(typeof dockerOverview.j.data.daemon, 'object');
    assert.equal(typeof dockerOverview.j.data.counts, 'object');
    assert.equal(typeof dockerOverview.j.data.disk, 'object');
  } else {
    assert.equal(dockerOverview.j.ok, false);
    assert.equal(dockerOverview.j.error.code, 'FNBOX_CAPABILITY');
  }

  const dockerOverviewNonAdmin = await req('/api/v1/docker/overview', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(dockerOverviewNonAdmin.r.status));
  if (dockerOverviewNonAdmin.r.status === 200) {
    assert.equal(dockerOverviewNonAdmin.j.ok, true);
    assert.equal(typeof dockerOverviewNonAdmin.j.data.generatedAt, 'string');
  } else {
    assert.equal(dockerOverviewNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const sitesData = await req('/api/v1/sites/data');
  assert.ok([200, 503].includes(sitesData.r.status));
  if (sitesData.r.status === 200) {
    assert.equal(sitesData.j.ok, true);
    assert.equal(typeof sitesData.j.data, 'object');
    assert.ok(sitesData.j.data !== null);
  } else {
    assert.equal(sitesData.j.ok, false);
    assert.equal(sitesData.j.error.code, 'FNBOX_CAPABILITY');
  }

  const sitesDataNonAdmin = await req('/api/v1/sites/data', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(sitesDataNonAdmin.r.status));
  if (sitesDataNonAdmin.r.status === 200) {
    assert.equal(sitesDataNonAdmin.j.ok, true);
    assert.equal(typeof sitesDataNonAdmin.j.data, 'object');
  } else {
    assert.equal(sitesDataNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const sitesInventory = await req('/api/v1/sites/inventory');
  assert.ok([200, 503].includes(sitesInventory.r.status));
  if (sitesInventory.r.status === 200) {
    assert.equal(sitesInventory.j.ok, true);
    assert.equal(typeof sitesInventory.j.data.checkedAt, 'string');
    assert.equal(typeof sitesInventory.j.data.total, 'number');
    assert.ok(Array.isArray(sitesInventory.j.data.items));
    assert.ok(Array.isArray(sitesInventory.j.data.conflictGroups));
  } else {
    assert.equal(sitesInventory.j.ok, false);
    assert.equal(sitesInventory.j.error.code, 'FNBOX_CAPABILITY');
  }

  const sitesInventoryNonAdmin = await req('/api/v1/sites/inventory', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(sitesInventoryNonAdmin.r.status));
  if (sitesInventoryNonAdmin.r.status === 200) {
    assert.equal(sitesInventoryNonAdmin.j.ok, true);
    assert.ok(Array.isArray(sitesInventoryNonAdmin.j.data.items));
  } else {
    assert.equal(sitesInventoryNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const accessMap = await req('/api/v1/access-map');
  assert.equal(accessMap.r.status, 200);
  assert.equal(accessMap.j.ok, true);
  assert.equal(typeof accessMap.j.data.at, 'string');
  assert.ok(Array.isArray(accessMap.j.data.records));
  assert.ok(Array.isArray(accessMap.j.data.sources));
  assert.equal(typeof accessMap.j.data.meta, 'object');

  const accessMapNonAdmin = await req('/api/v1/access-map', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(accessMapNonAdmin.r.status, 403);
  assert.equal(accessMapNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const dockerRegistryMissingQ = await req('/api/v1/docker/registry');
  assert.equal(dockerRegistryMissingQ.r.status, 400);
  assert.equal(dockerRegistryMissingQ.j.ok, false);
  assert.equal(dockerRegistryMissingQ.j.error.code, 'FNBOX_BAD_REQUEST');

  const dockerRegistryMissingQNonAdmin = await req('/api/v1/docker/registry', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(dockerRegistryMissingQNonAdmin.r.status, 400);
  assert.equal(dockerRegistryMissingQNonAdmin.j.error.code, 'FNBOX_BAD_REQUEST');

  const sitesCerts = await req('/api/v1/sites/certs');
  assert.ok([200, 503].includes(sitesCerts.r.status));
  if (sitesCerts.r.status === 200) {
    assert.equal(sitesCerts.j.ok, true);
    assert.ok(Array.isArray(sitesCerts.j.data.certificates));
    assert.ok(Array.isArray(sitesCerts.j.data.dnsAccounts));
    const raw = JSON.stringify(sitesCerts.j.data);
    assert.ok(!raw.includes('BEGIN PRIVATE KEY'), '证书列表不得返回私钥 PEM');
    assert.ok(!raw.includes('accessKeySecret'), 'DNS 账户列表不得返回密钥明文');
    assert.ok(!raw.includes('apiKeySealed'), '证书列表不得返回密封凭据');
  } else {
    assert.equal(sitesCerts.j.ok, false);
    assert.equal(sitesCerts.j.error.code, 'FNBOX_CAPABILITY');
  }

  const sitesCertsNonAdmin = await req('/api/v1/sites/certs', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(sitesCertsNonAdmin.r.status));
  if (sitesCertsNonAdmin.r.status === 200) {
    assert.equal(sitesCertsNonAdmin.j.ok, true);
    assert.ok(Array.isArray(sitesCertsNonAdmin.j.data.certificates));
    assert.ok(Array.isArray(sitesCertsNonAdmin.j.data.dnsAccounts));
  } else {
    assert.equal(sitesCertsNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const certDownloadNonAdmin = await req('/api/v1/sites/cert/download?domain=example.com', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(certDownloadNonAdmin.r.status, 403);
  assert.equal(certDownloadNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const certDownloadMissingDomain = await req('/api/v1/sites/cert/download');
  assert.equal(certDownloadMissingDomain.r.status, 400);
  assert.equal(certDownloadMissingDomain.j.error.code, 'FNBOX_BAD_REQUEST');

  const certDownloadMissingCert = await req('/api/v1/sites/cert/download?domain=missing.example');
  assert.equal(certDownloadMissingCert.r.status, 404);
  assert.equal(certDownloadMissingCert.j.error.code, 'FNBOX_NOT_FOUND');

  const credentials = await req('/api/v1/config/credentials');
  assert.equal(credentials.r.status, 200);
  assert.equal(credentials.j.ok, true);
  assert.ok(Array.isArray(credentials.j.data));
  const credentialsRaw = JSON.stringify(credentials.j.data);
  assert.ok(!credentialsRaw.includes('secretSealed'), '凭据列表不得返回密封字段');
  assert.ok(!credentialsRaw.includes('"v1:'), '凭据列表不得返回密文前缀');

  const credentialsNonAdmin = await req('/api/v1/config/credentials', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(credentialsNonAdmin.r.status, 403);
  assert.equal(credentialsNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const errorDir = path.join(tmp, 'var', 'errors');
  fs.mkdirSync(errorDir, { recursive: true });
  fs.writeFileSync(path.join(errorDir, `${new Date().toISOString().slice(0, 10)}.jsonl`), `${JSON.stringify({
    ts: new Date().toISOString(), requestId: 'diag-err-1234567890', method: 'GET', path: '/api/v1/secret',
    status: 500, code: 'FNBOX_INTERNAL', message: 'secret message', hint: 'secret hint', retriable: true, stack: 'secret stack',
  })}\n`);

  const diagnostics = await req('/api/v1/diagnostics');
  assert.equal(diagnostics.r.status, 200);
  assert.equal(diagnostics.j.ok, true);
  assert.equal(typeof diagnostics.j.data.version, 'string');
  assert.equal(typeof diagnostics.j.data.appDest, 'string');
  assert.equal(typeof diagnostics.j.data.dataDir, 'string');
  assert.equal(typeof diagnostics.j.data.language, 'string');
  assert.equal(typeof diagnostics.j.data.capabilities, 'object');
  assert.equal(typeof diagnostics.j.data.checks.score, 'number');
  assert.equal(typeof diagnostics.j.data.checks.summary, 'object');
  assert.equal(typeof diagnostics.j.data.settings, 'object');
  assert.ok(['', '••••••'].includes(diagnostics.j.data.settings.ai.apiKey), '诊断快照中的 AI Key 必须脱敏');
  assert.ok(!JSON.stringify(diagnostics.j.data).includes('BEGIN PRIVATE KEY'));
  const adminError = diagnostics.j.data.recentErrors.find((item) => item.requestId === 'diag-err-1234567890');
  assert.ok(adminError, '管理员诊断快照应包含最近错误');
  assert.equal(adminError.stack, 'secret stack');

  const diagnosticsNonAdmin = await req('/api/v1/diagnostics', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(diagnosticsNonAdmin.r.status, 200);
  assert.equal(diagnosticsNonAdmin.j.ok, true);
  assert.equal(typeof diagnosticsNonAdmin.j.data.checks.score, 'number');
  const nonAdminError = diagnosticsNonAdmin.j.data.recentErrors.find((item) => item.requestId === 'diag-err-1234567890');
  assert.ok(nonAdminError);
  assert.equal(nonAdminError.stack, undefined);
  assert.equal(nonAdminError.message, undefined);
  assert.equal(nonAdminError.hint, undefined);

  const diagnosticsExport = await req('/api/v1/diagnostics/export');
  assert.equal(diagnosticsExport.r.status, 200);
  assert.equal(diagnosticsExport.j.ok, true);
  assert.equal(typeof diagnosticsExport.j.data.version, 'string');
  assert.equal(typeof diagnosticsExport.j.data.checks.coverage, 'number');
  assert.equal(typeof diagnosticsExport.j.data.generatedAt, 'string');
  assert.ok(['', '••••••'].includes(diagnosticsExport.j.data.settings.ai.apiKey));
  assert.ok(diagnosticsExport.r.headers.get('content-disposition')?.includes('fnbox-diagnostics.json'));
  const exportError = diagnosticsExport.j.data.recentErrors.find((item) => item.requestId === 'diag-err-1234567890');
  assert.ok(exportError);
  assert.equal(exportError.stack, 'secret stack');

  const diagnosticsExportNonAdmin = await req('/api/v1/diagnostics/export', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(diagnosticsExportNonAdmin.r.status, 200);
  assert.equal(diagnosticsExportNonAdmin.j.ok, true);
  assert.equal(typeof diagnosticsExportNonAdmin.j.data.checks.coverage, 'number');
  const exportNonAdminError = diagnosticsExportNonAdmin.j.data.recentErrors.find((item) => item.requestId === 'diag-err-1234567890');
  assert.ok(exportNonAdminError);
  assert.equal(exportNonAdminError.stack, undefined);
  assert.equal(exportNonAdminError.message, undefined);

  const auditExport = await req('/api/v1/audit/export');
  assert.equal(auditExport.r.status, 200);
  assert.equal(auditExport.j.ok, true);
  assert.ok(Array.isArray(auditExport.j.data));
  const auditExportRows = fs.readdirSync(path.join(tmp, 'var', 'audit')).filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => fs.readFileSync(path.join(tmp, 'var', 'audit', name), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
  assert.ok(auditExportRows.some((row) => row.action === 'audit.export' && row.actor === 'seven' && row.detail.count === auditExport.j.data.length));

  const auditExportNonAdmin = await req('/api/v1/audit/export', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(auditExportNonAdmin.r.status, 403);
  assert.equal(auditExportNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const auditVerify = await req('/api/v1/audit/verify');
  assert.equal(auditVerify.r.status, 200);
  assert.equal(auditVerify.j.ok, true);
  assert.equal(auditVerify.j.data.ok, true);
  assert.ok(auditVerify.j.data.entries > 0);
  const auditVerifyNonAdmin = await req('/api/v1/audit/verify', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(auditVerifyNonAdmin.r.status, 403);
  assert.equal(auditVerifyNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const appstoreData = await req('/api/v1/appstore/data');
  if (appstoreData.r.status === 200) {
    assert.equal(appstoreData.j.ok, true);
    assert.equal(appstoreData.j.data.type, 'store');
    assert.ok(Array.isArray(appstoreData.j.data.apps));
    assert.ok(Array.isArray(appstoreData.j.data.sources));
    assert.ok(Array.isArray(appstoreData.j.data.fnpackSources));
    assert.ok(Array.isArray(appstoreData.j.data.categories));
    assert.equal(typeof appstoreData.j.data.stats, 'object');
    assert.equal(typeof appstoreData.j.data.generatedAt, 'string');
  } else {
    assert.equal(appstoreData.r.status, 401);
    assert.equal(appstoreData.j.ok, false);
    assert.equal(appstoreData.j.error.code, 'FNBOX_UNAUTHORIZED');
  }

  const appstoreDataNonAdmin = await req('/api/v1/appstore/data', { headers: { 'x-trim-isadmin': '0' } });
  if (appstoreDataNonAdmin.r.status === 200) {
    assert.equal(appstoreDataNonAdmin.j.ok, true);
    assert.ok(Array.isArray(appstoreDataNonAdmin.j.data.apps));
  } else {
    assert.equal(appstoreDataNonAdmin.r.status, 401);
    assert.equal(appstoreDataNonAdmin.j.error.code, 'FNBOX_UNAUTHORIZED');
  }

  const appstoreDetailMissing = await req('/api/v1/appstore/detail');
  assert.equal(appstoreDetailMissing.r.status, 400);
  assert.equal(appstoreDetailMissing.j.error.code, 'FNBOX_BAD_REQUEST');

  const appstoreDetail = await req('/api/v1/appstore/detail?appName=demo');
  if (appstoreDetail.r.status === 200) {
    assert.equal(appstoreDetail.j.ok, true);
    assert.equal(typeof appstoreDetail.j.data, 'object');
  } else {
    assert.equal(appstoreDetail.r.status, 401);
    assert.equal(appstoreDetail.j.error.code, 'FNBOX_UNAUTHORIZED');
  }

  const appstoreDetailNonAdmin = await req('/api/v1/appstore/detail?appName=demo', { headers: { 'x-trim-isadmin': '0' } });
  if (appstoreDetailNonAdmin.r.status === 200) {
    assert.equal(appstoreDetailNonAdmin.j.ok, true);
  } else {
    assert.equal(appstoreDetailNonAdmin.r.status, 401);
    assert.equal(appstoreDetailNonAdmin.j.error.code, 'FNBOX_UNAUTHORIZED');
  }

  const iconHeaders = { 'x-trim-userid': '1000', 'x-trim-username': 'seven', 'x-trim-isadmin': '1', ...(cookie ? { cookie } : {}) };
  const appstoreIconInvalidUrl = await fetch(`${base}/api/v1/appstore/icon?src=${encodeURIComponent('not-a-url')}`, { headers: iconHeaders });
  assert.equal(appstoreIconInvalidUrl.status, 404);
  const appstoreIconBadHost = await fetch(`${base}/api/v1/appstore/icon?src=${encodeURIComponent('https://evil.example/icon.png')}`, { headers: iconHeaders });
  assert.equal(appstoreIconBadHost.status, 404);

  const dockerContainersNonAdmin = await req('/api/v1/docker/containers', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(dockerContainersNonAdmin.r.status));
  if (dockerContainersNonAdmin.r.status === 200) {
    assert.equal(dockerContainersNonAdmin.j.ok, true);
    assert.ok(Array.isArray(dockerContainersNonAdmin.j.data));
  } else {
    assert.equal(dockerContainersNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  for (const resource of ['images', 'volumes', 'networks', 'stacks']) {
    const dockerResource = await req(`/api/v1/docker/${resource}`);
    assert.ok([200, 503].includes(dockerResource.r.status), `${resource} 应保持 200/503 兼容语义`);
    if (dockerResource.r.status === 200) {
      assert.equal(dockerResource.j.ok, true);
      assert.ok(Array.isArray(dockerResource.j.data), `${resource} 成功时必须返回数组`);
    } else {
      assert.equal(dockerResource.j.error.code, 'FNBOX_CAPABILITY');
    }
  }

  const dockerUnknownResource = await req('/api/v1/docker/unknown-resource');
  assert.ok([404, 503].includes(dockerUnknownResource.r.status));
  if (dockerUnknownResource.r.status === 404) {
    assert.equal(dockerUnknownResource.j.error.code, 'FNBOX_NOT_FOUND');
  } else {
    assert.equal(dockerUnknownResource.j.error.code, 'FNBOX_CAPABILITY');
  }

  const dockerContainerLogs = await req('/api/v1/docker/containers/missing-container/logs?tail=100');
  assert.ok([200, 503].includes(dockerContainerLogs.r.status));
  if (dockerContainerLogs.r.status === 200) {
    assert.equal(dockerContainerLogs.j.ok, true);
    assert.equal(dockerContainerLogs.j.data.id, 'missing-container');
    assert.equal(dockerContainerLogs.j.data.tail, 100);
    assert.equal(typeof dockerContainerLogs.j.data.logs, 'string');
    assert.equal(typeof dockerContainerLogs.j.data.lines, 'number');
    assert.equal(typeof dockerContainerLogs.j.data.bytes, 'number');
    assert.equal(typeof dockerContainerLogs.j.data.truncated, 'boolean');
  } else {
    assert.equal(dockerContainerLogs.j.error.code, 'FNBOX_CAPABILITY');
  }

  const dockerContainerLogsNonAdmin = await req('/api/v1/docker/containers/missing-container/logs?tail=100', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(dockerContainerLogsNonAdmin.r.status));
  if (dockerContainerLogsNonAdmin.r.status === 200) {
    assert.equal(dockerContainerLogsNonAdmin.j.ok, true);
    assert.equal(dockerContainerLogsNonAdmin.j.data.id, 'missing-container');
  } else {
    assert.equal(dockerContainerLogsNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const dockerContainerInspect = await req('/api/v1/docker/containers/missing-container/inspect');
  assert.ok([200, 503].includes(dockerContainerInspect.r.status));
  if (dockerContainerInspect.r.status === 200) {
    assert.equal(dockerContainerInspect.j.ok, true);
    assert.equal(typeof dockerContainerInspect.j.data, 'object');
    assert.ok(dockerContainerInspect.j.data !== null);
  } else {
    assert.equal(dockerContainerInspect.j.error.code, 'FNBOX_CAPABILITY');
  }

  const dockerContainerInspectNonAdmin = await req('/api/v1/docker/containers/missing-container/inspect', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(dockerContainerInspectNonAdmin.r.status));
  if (dockerContainerInspectNonAdmin.r.status === 200) {
    assert.equal(dockerContainerInspectNonAdmin.j.ok, true);
    assert.equal(typeof dockerContainerInspectNonAdmin.j.data, 'object');
  } else {
    assert.equal(dockerContainerInspectNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const dockerContainerStats = await req('/api/v1/docker/containers/missing-container/stats');
  assert.ok([200, 503].includes(dockerContainerStats.r.status));
  if (dockerContainerStats.r.status === 200) {
    assert.equal(dockerContainerStats.j.ok, true);
    assert.equal(typeof dockerContainerStats.j.data, 'object');
    assert.ok(dockerContainerStats.j.data !== null);
  } else {
    assert.equal(dockerContainerStats.j.error.code, 'FNBOX_CAPABILITY');
  }

  const dockerContainerStatsNonAdmin = await req('/api/v1/docker/containers/missing-container/stats', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 503].includes(dockerContainerStatsNonAdmin.r.status));
  if (dockerContainerStatsNonAdmin.r.status === 200) {
    assert.equal(dockerContainerStatsNonAdmin.j.ok, true);
    assert.equal(typeof dockerContainerStatsNonAdmin.j.data, 'object');
  } else {
    assert.equal(dockerContainerStatsNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const composeFile = await req('/api/v1/docker/compose/projects/missing-project/file');
  assert.ok([200, 400, 404, 503].includes(composeFile.r.status));
  if (composeFile.r.status === 200) {
    assert.equal(composeFile.j.ok, true);
    assert.equal(composeFile.j.data.project, 'missing-project');
    assert.equal(typeof composeFile.j.data.file, 'string');
    assert.equal(typeof composeFile.j.data.content, 'string');
    assert.equal(typeof composeFile.j.data.bytes, 'number');
    assert.ok(['local', 'native'].includes(composeFile.j.data.source));
  } else if (composeFile.r.status === 503) {
    assert.equal(composeFile.j.error.code, 'FNBOX_CAPABILITY');
  } else {
    assert.ok(['FNBOX_BAD_REQUEST', 'FNBOX_NOT_FOUND'].includes(composeFile.j.error.code));
  }

  const composeFileNonAdmin = await req('/api/v1/docker/compose/projects/missing-project/file', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 400, 403, 404, 503].includes(composeFileNonAdmin.r.status));
  if (composeFileNonAdmin.r.status === 200) {
    assert.equal(composeFileNonAdmin.j.ok, true);
    assert.equal(composeFileNonAdmin.j.data.project, 'missing-project');
  } else if (composeFileNonAdmin.r.status === 403) {
    assert.equal(composeFileNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');
  } else if (composeFileNonAdmin.r.status === 503) {
    assert.equal(composeFileNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  } else {
    assert.ok(['FNBOX_BAD_REQUEST', 'FNBOX_NOT_FOUND'].includes(composeFileNonAdmin.j.error.code));
  }

  const composeFilePostWithoutCsrf = await req('/api/v1/docker/compose/projects/missing-project/file', {
    method: 'POST',
    body: JSON.stringify({ content: 'services: {}', confirm: 'APPLY' }),
  });
  assert.ok([403, 503].includes(composeFilePostWithoutCsrf.r.status));
  if (composeFilePostWithoutCsrf.r.status === 403) {
    assert.equal(composeFilePostWithoutCsrf.j.error.code, 'FNBOX_FORBIDDEN');
  } else {
    assert.equal(composeFilePostWithoutCsrf.j.error.code, 'FNBOX_CAPABILITY');
  }

  const nativeDomains = await req('/api/v1/native/domains');
  assert.equal(nativeDomains.r.status, 200);
  assert.equal(nativeDomains.j.ok, true);
  assert.equal(nativeDomains.j.data.domains.length, 10);
  assert.ok(Array.isArray(nativeDomains.j.data.actions));
  assert.ok(nativeDomains.j.data.actions.length > 0);

  const nativeDomainsNonAdmin = await req('/api/v1/native/domains', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(nativeDomainsNonAdmin.r.status, 200);
  assert.equal(nativeDomainsNonAdmin.j.ok, true);
  assert.equal(nativeDomainsNonAdmin.j.data.domains.length, 10);

  const nativeStatus = await req('/api/v1/native/status');
  assert.ok([200, 401].includes(nativeStatus.r.status));
  if (nativeStatus.r.status === 200) {
    assert.equal(nativeStatus.j.ok, true);
    assert.equal(typeof nativeStatus.j.data.at, 'string');
    assert.equal(typeof nativeStatus.j.data.source, 'string');
    assert.ok(Array.isArray(nativeStatus.j.data.domains));
    assert.equal(nativeStatus.j.data.domains.length, 10);
  } else {
    assert.equal(nativeStatus.j.error.code, 'FNBOX_UNAUTHORIZED');
  }

  const nativeStatusNonAdmin = await req('/api/v1/native/status', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 401].includes(nativeStatusNonAdmin.r.status));
  if (nativeStatusNonAdmin.r.status === 200) {
    assert.equal(nativeStatusNonAdmin.j.ok, true);
    assert.equal(nativeStatusNonAdmin.j.data.domains.length, 10);
  } else {
    assert.equal(nativeStatusNonAdmin.j.error.code, 'FNBOX_UNAUTHORIZED');
  }

  const nativeReadUnknown = await req('/api/v1/native/read/not-a-domain');
  assert.equal(nativeReadUnknown.r.status, 400);
  assert.equal(nativeReadUnknown.j.error.code, 'FNBOX_BAD_REQUEST');

  const nativeReadUnknownNonAdmin = await req('/api/v1/native/read/not-a-domain', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(nativeReadUnknownNonAdmin.r.status, 400);
  assert.equal(nativeReadUnknownNonAdmin.j.error.code, 'FNBOX_BAD_REQUEST');

  const nativeReadApp = await req('/api/v1/native/read/app');
  assert.ok([200, 401, 503].includes(nativeReadApp.r.status));
  if (nativeReadApp.r.status === 200) {
    assert.equal(nativeReadApp.j.ok, true);
    assert.equal(nativeReadApp.j.data.domain, 'app');
    assert.ok(nativeReadApp.j.data.data !== undefined);
  } else if (nativeReadApp.r.status === 401) {
    assert.equal(nativeReadApp.j.error.code, 'FNBOX_UNAUTHORIZED');
  } else {
    assert.equal(nativeReadApp.j.error.code, 'FNBOX_CAPABILITY');
  }

  const nativeReadAppNonAdmin = await req('/api/v1/native/read/app', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 401, 503].includes(nativeReadAppNonAdmin.r.status));
  if (nativeReadAppNonAdmin.r.status === 200) {
    assert.equal(nativeReadAppNonAdmin.j.ok, true);
    assert.equal(nativeReadAppNonAdmin.j.data.domain, 'app');
  } else if (nativeReadAppNonAdmin.r.status === 401) {
    assert.equal(nativeReadAppNonAdmin.j.error.code, 'FNBOX_UNAUTHORIZED');
  } else {
    assert.equal(nativeReadAppNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  }

  const sitesConfig = await req('/api/v1/sites/config?file=example.conf');
  assert.ok([200, 412, 503].includes(sitesConfig.r.status));
  if (sitesConfig.r.status === 200) {
    assert.equal(sitesConfig.j.ok, true);
    assert.equal(typeof sitesConfig.j.data.file, 'string');
    assert.equal(typeof sitesConfig.j.data.content, 'string');
    assert.equal(typeof sitesConfig.j.data.enabled, 'boolean');
  } else if (sitesConfig.r.status === 503) {
    assert.equal(sitesConfig.j.error.code, 'FNBOX_CAPABILITY');
  } else {
    assert.equal(sitesConfig.j.error.code, 'FNBOX_PRECONDITION');
  }

  const sitesConfigNonAdmin = await req('/api/v1/sites/config?file=example.conf', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 412, 503].includes(sitesConfigNonAdmin.r.status));
  if (sitesConfigNonAdmin.r.status === 200) {
    assert.equal(sitesConfigNonAdmin.j.ok, true);
  } else if (sitesConfigNonAdmin.r.status === 503) {
    assert.equal(sitesConfigNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  } else {
    assert.equal(sitesConfigNonAdmin.j.error.code, 'FNBOX_PRECONDITION');
  }

  const sitesLogs = await req('/api/v1/sites/logs?file=example.conf&tail=100');
  assert.ok([200, 412, 503].includes(sitesLogs.r.status));
  if (sitesLogs.r.status === 200) {
    assert.equal(sitesLogs.j.ok, true);
    assert.equal(typeof sitesLogs.j.data.file, 'string');
    assert.ok(Array.isArray(sitesLogs.j.data.logs));
    assert.equal(typeof sitesLogs.j.data.generatedAt, 'string');
    assert.equal(typeof sitesLogs.j.data.summary, 'object');
  } else if (sitesLogs.r.status === 503) {
    assert.equal(sitesLogs.j.error.code, 'FNBOX_CAPABILITY');
  } else {
    assert.equal(sitesLogs.j.error.code, 'FNBOX_PRECONDITION');
  }

  const sitesLogsNonAdmin = await req('/api/v1/sites/logs?file=example.conf&tail=100', { headers: { 'x-trim-isadmin': '0' } });
  assert.ok([200, 412, 503].includes(sitesLogsNonAdmin.r.status));
  if (sitesLogsNonAdmin.r.status === 200) {
    assert.equal(sitesLogsNonAdmin.j.ok, true);
    assert.ok(Array.isArray(sitesLogsNonAdmin.j.data.logs));
  } else if (sitesLogsNonAdmin.r.status === 503) {
    assert.equal(sitesLogsNonAdmin.j.error.code, 'FNBOX_CAPABILITY');
  } else {
    assert.equal(sitesLogsNonAdmin.j.error.code, 'FNBOX_PRECONDITION');
  }

  const fnosNotifications = await req('/api/v1/alerts/fnos-notifications?page=1&pageSize=20');
  assert.equal(fnosNotifications.r.status, 200);
  assert.equal(fnosNotifications.j.ok, true);
  assert.equal(typeof fnosNotifications.j.data.available, 'boolean');
  assert.equal(typeof fnosNotifications.j.data.authorized, 'boolean');
  assert.ok(Array.isArray(fnosNotifications.j.data.modules));
  assert.ok(Array.isArray(fnosNotifications.j.data.items));
  assert.equal(fnosNotifications.j.data.page, 1);
  assert.equal(fnosNotifications.j.data.pageSize, 20);

  const fnosNotificationsNonAdmin = await req('/api/v1/alerts/fnos-notifications', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(fnosNotificationsNonAdmin.r.status, 403);
  assert.equal(fnosNotificationsNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const filesTrash = await req('/api/v1/files/trash');
  assert.equal(filesTrash.r.status, 200);
  assert.equal(filesTrash.j.ok, true);
  assert.ok(Array.isArray(filesTrash.j.data.entries));

  const filesTrashNonAdmin = await req('/api/v1/files/trash', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(filesTrashNonAdmin.r.status, 200);
  assert.equal(filesTrashNonAdmin.j.ok, true);
  assert.ok(Array.isArray(filesTrashNonAdmin.j.data.entries));

  const filesAppRoot = await req('/api/v1/files?scope=app');
  assert.equal(filesAppRoot.r.status, 200);
  assert.equal(filesAppRoot.j.ok, true);
  assert.equal(filesAppRoot.j.data.scope, 'app');
  assert.equal(typeof filesAppRoot.j.data.path, 'string');
  assert.ok(Array.isArray(filesAppRoot.j.data.entries));

  const filesAppDir = await req(`/api/v1/files?scope=app&path=${encodeURIComponent(filesAppRoot.j.data.path)}`);
  assert.equal(filesAppDir.r.status, 200);
  assert.equal(filesAppDir.j.data.scope, 'app');
  assert.equal(filesAppDir.j.data.path, filesAppRoot.j.data.path);
  assert.ok(Array.isArray(filesAppDir.j.data.entries));

  const filesAppRootNonAdmin = await req('/api/v1/files?scope=app', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(filesAppRootNonAdmin.r.status, 200);
  assert.equal(filesAppRootNonAdmin.j.ok, true);

  const filesGrantedRoot = await req('/api/v1/files?scope=granted');
  assert.ok([200, 503].includes(filesGrantedRoot.r.status));
  if (filesGrantedRoot.r.status === 200) {
    assert.equal(filesGrantedRoot.j.data.scope, 'granted');
    assert.ok(Array.isArray(filesGrantedRoot.j.data.folders));
  } else {
    assert.equal(filesGrantedRoot.j.error.code, 'FNBOX_CAPABILITY');
  }

  const contentFile = path.join(tmp, 'var', 'content-read.txt');
  fs.writeFileSync(contentFile, 'p2-01-content');
  const filesContent = await req(`/api/v1/files/content?path=${encodeURIComponent(contentFile)}`);
  assert.equal(filesContent.r.status, 200);
  assert.equal(filesContent.j.ok, true);
  assert.equal(filesContent.j.data.path, contentFile);
  assert.equal(filesContent.j.data.content, 'p2-01-content');
  assert.equal(filesContent.j.data.size, Buffer.byteLength('p2-01-content'));
  assert.equal(typeof filesContent.j.data.mtime, 'string');

  const filesContentNonAdmin = await req(`/api/v1/files/content?path=${encodeURIComponent(contentFile)}`, { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(filesContentNonAdmin.r.status, 200);
  assert.equal(filesContentNonAdmin.j.data.content, 'p2-01-content');

  const downloadFile = path.join(tmp, 'var', 'download-read.txt');
  fs.writeFileSync(downloadFile, 'p2-01-download');
  const downloadRes = await fetch(`${base}/api/v1/files/download?path=${encodeURIComponent(downloadFile)}`, {
    headers: { 'x-trim-userid': '1000', 'x-trim-username': 'seven', 'x-trim-isadmin': '1', ...(cookie ? { cookie } : {}) }
  });
  assert.equal(downloadRes.status, 200);
  assert.match(downloadRes.headers.get('content-disposition') ?? '', /attachment/);
  assert.equal(downloadRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await downloadRes.text(), 'p2-01-download');

  const downloadNonAdminRes = await fetch(`${base}/api/v1/files/download?path=${encodeURIComponent(downloadFile)}`, {
    headers: { 'x-trim-userid': '1000', 'x-trim-username': 'seven', 'x-trim-isadmin': '0', ...(cookie ? { cookie } : {}) }
  });
  assert.equal(downloadNonAdminRes.status, 200);
  assert.equal(await downloadNonAdminRes.text(), 'p2-01-download');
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
    const sessionId = String(sessions.j.data[0].id);
    const sessionDetail = await req(`/api/v1/ai/sessions/${encodeURIComponent(sessionId)}`);
    assert.equal(sessionDetail.r.status, 200);
    assert.equal(sessionDetail.j.data.id, sessionId);
    assert.equal(sessionDetail.j.data.toolCalls.length, 1);
    const missingSession = await req('/api/v1/ai/sessions/AI-does-not-exist');
    assert.equal(missingSession.r.status, 404);
    assert.equal(missingSession.j.error?.code, 'FNBOX_NOT_FOUND');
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
      path: `/app/fnbox/ws?csrf=${encodeURIComponent(csrf)}`,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': wsKey,
        'Sec-WebSocket-Version': '13',
        Cookie: cookie,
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
test('D3.15-04 通知 API 在去重窗口内合并相同 dedupKey', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const dedupKey = `itest-notification-dedup-${Date.now()}`;
  const payload = {
    title: '集成测试重复通知',
    body: '第一次',
    level: 'info',
    source: 'integration-test',
    dedupKey,
    dedupWindowMs: 60_000
  };

  const first = await req('/api/v1/notifications', { method: 'POST', body: JSON.stringify(payload) }, csrf);
  assert.equal(first.r.status, 200, JSON.stringify(first.j));
  assert.equal(first.j.data.deduped, undefined);
  const notificationId = first.j.data.id;

  const second = await req('/api/v1/notifications', {
    method: 'POST',
    body: JSON.stringify({ ...payload, body: '第二次' })
  }, csrf);
  assert.equal(second.r.status, 200, JSON.stringify(second.j));
  assert.equal(second.j.data.id, notificationId);
  assert.equal(second.j.data.deduped, true);
  assert.equal(second.j.data.dedupCount, 2);
  assert.equal(second.j.data.body, '第二次');

  const list = await req('/api/v1/notifications?limit=200');
  const merged = list.j.data.items.find((item) => item.id === notificationId);
  assert.equal(merged?.dedupCount, 2);
  assert.equal(merged?.body, '第二次');

  const removed = await req(`/api/v1/notifications/${encodeURIComponent(notificationId)}`, { method: 'DELETE' }, csrf);
  assert.equal(removed.r.status, 200, JSON.stringify(removed.j));
});
test('P2-11 剪贴板复制审计：CSRF、敏感管理员、普通用户与参数校验', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const missingCsrf = await req('/api/v1/audit/copy', {
    method: 'POST',
    body: JSON.stringify({ scope: 'log', source: 'missing-csrf', length: 3, success: true }),
  });
  assert.equal(missingCsrf.r.status, 403);

  const adminCopy = await req('/api/v1/audit/copy', {
    method: 'POST',
    body: JSON.stringify({ scope: 'secret', source: 'credential:test', sensitive: true, length: 24, success: true }),
  }, csrf);
  assert.equal(adminCopy.r.status, 200, JSON.stringify(adminCopy.j));
  assert.equal(adminCopy.j.data.scope, 'secret');

  const auditRows = fs.readdirSync(path.join(tmp, 'var', 'audit'))
    .filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => fs.readFileSync(path.join(tmp, 'var', 'audit', name), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
  const copyRow = auditRows.find((row) => row.action === 'clipboard.copy' && row.detail?.source === 'credential:test');
  assert.ok(copyRow, '敏感复制必须写 clipboard.copy 审计');
  assert.equal(copyRow.detail.sensitive, true);
  assert.equal(copyRow.detail.length, 24);
  assert.equal(copyRow.detail.success, true);
  assert.doesNotMatch(JSON.stringify(copyRow), /clipboard-secret-value/);

  const nonAdminCopy = await req('/api/v1/audit/copy', {
    method: 'POST',
    headers: { 'x-trim-isadmin': '0' },
    body: JSON.stringify({ scope: 'log', source: 'site-log:test', sensitive: false, length: 12, success: true }),
  }, csrf);
  assert.equal(nonAdminCopy.r.status, 200, JSON.stringify(nonAdminCopy.j));

  const sensitiveNonAdmin = await req('/api/v1/audit/copy', {
    method: 'POST',
    headers: { 'x-trim-isadmin': '0' },
    body: JSON.stringify({ scope: 'secret', source: 'credential:test', sensitive: true, length: 24, success: true }),
  }, csrf);
  assert.equal(sensitiveNonAdmin.r.status, 403);
  assert.equal(sensitiveNonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const invalidScope = await req('/api/v1/audit/copy', {
    method: 'POST',
    body: JSON.stringify({ scope: 'password', source: 'bad-scope', length: 1, success: true }),
  }, csrf);
  assert.equal(invalidScope.r.status, 400);
  assert.equal(invalidScope.j.error.code, 'FNBOX_BAD_REQUEST');

  const invalidLength = await req('/api/v1/audit/copy', {
    method: 'POST',
    body: JSON.stringify({ scope: 'log', source: 'bad-length', length: -1, success: true }),
  }, csrf);
  assert.equal(invalidLength.r.status, 400);

  const failedCopy = await req('/api/v1/audit/copy', {
    method: 'POST',
    body: JSON.stringify({ scope: 'config', source: 'failed-copy', sensitive: false, length: 0, success: false }),
  }, csrf);
  assert.equal(failedCopy.r.status, 200);
  assert.equal(failedCopy.j.data.success, false);
  const refreshedRows = fs.readdirSync(path.join(tmp, 'var', 'audit'))
    .filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => fs.readFileSync(path.join(tmp, 'var', 'audit', name), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
  const failedAudit = refreshedRows.find((row) => row.action === 'clipboard.copy' && row.detail?.source === 'failed-copy');
  assert.ok(failedAudit, '失败复制也应写审计');
  assert.equal(failedAudit.detail.success, false);
});
test('Idempotency-Key 复用同一计划', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const body = JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } });
  const a = await req('/api/v1/plans', { method: 'POST', headers: { 'idempotency-key': 'itest-1' }, body }, csrf);
  const b = await req('/api/v1/plans', { method: 'POST', headers: { 'idempotency-key': 'itest-1' }, body }, csrf);
  assert.equal(a.j.data.id, b.j.data.id);
});
test('P2-05 计划取消：管理员/CSRF、乐观锁、幂等、审计与取消后禁止执行', async () => {
  const s = await req('/api/v1/session'); const csrf = s.j.data.csrf;
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } }),
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  const plan = created.j.data;

  const nonAdmin = await req(`/api/v1/plans/${plan.id}/cancel`, {
    method: 'POST',
    headers: { 'x-trim-isadmin': '0' },
    body: JSON.stringify({ reason: '越权取消' }),
  }, csrf);
  assert.equal(nonAdmin.r.status, 403);
  assert.equal(nonAdmin.j.error.code, 'FNBOX_FORBIDDEN');

  const wrongVersion = await req(`/api/v1/plans/${plan.id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: 'stale', reason: '版本过期' }),
  }, csrf);
  assert.equal(wrongVersion.r.status, 412);
  assert.equal(wrongVersion.j.error.code, 'FNBOX_PRECONDITION');

  const canceled = await req(`/api/v1/plans/${plan.id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: plan.resourceVersion, reason: '用户取消预演' }),
  }, csrf);
  assert.equal(canceled.r.status, 200, JSON.stringify(canceled.j));
  assert.equal(canceled.j.data.state, 'canceled');
  assert.equal(canceled.j.data.canceledBy, 'seven');
  assert.equal(canceled.j.data.cancelReason, '用户取消预演');

  const again = await req(`/api/v1/plans/${plan.id}/cancel`, { method: 'POST', body: '{}' }, csrf);
  assert.equal(again.r.status, 200);
  assert.equal(again.j.data.state, 'canceled');
  assert.equal(again.j.data.canceledAt, canceled.j.data.canceledAt);

  const applyCanceled = await req(`/api/v1/plans/${plan.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: plan.resourceVersion }),
  }, csrf);
  assert.equal(applyCanceled.r.status, 409);
  assert.equal(applyCanceled.j.error.code, 'FNBOX_CONFLICT');

  const cancelRows = readAuditRows().filter((row) => row.action === 'plan.cancel' && row.detail?.planId === plan.id);
  assert.equal(cancelRows.length, 1);
  assert.equal(cancelRows[0].actor, 'seven');
  assert.equal(cancelRows[0].detail.reason, '用户取消预演');
});
test('CSRF 缺失时写操作被拒绝并记录安全事件', async () => {
  const r = await req('/api/v1/plans', { method: 'POST', body: JSON.stringify({ kind: 'settings.update', target: 'settings', params: { theme: 'light' } }) });
  assert.equal(r.r.status, 403);
  const securityDir = path.join(tmp, 'var', 'security');
  const files = fs.existsSync(securityDir) ? fs.readdirSync(securityDir).filter((name) => name.endsWith('.jsonl')) : [];
  const events = files.flatMap((name) => fs.readFileSync(path.join(securityDir, name), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
  assert.ok(events.some((event) => event.action === 'authz.denied' && event.detail.reason === 'csrf' && event.target === '/api/v1/plans'));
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

    const missingCache = await req('/api/v1/appstore/fnpack-sources/does-not-exist/cache');
    assert.equal(missingCache.r.status, 404);
    assert.equal(missingCache.j.error?.code, 'FNBOX_NOT_FOUND');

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

  const missingSnapshots = await req('/api/v1/restic/repos/missing-repo/snapshots');
  assert.equal(missingSnapshots.r.status, 404);
  assert.equal(missingSnapshots.j.error?.code, 'FNBOX_NOT_FOUND');

  const missingSnapshotTree = await req('/api/v1/restic/repos/missing-repo/snapshots/abc123def456789/tree');
  assert.equal(missingSnapshotTree.r.status, 404);
  assert.equal(missingSnapshotTree.j.error?.code, 'FNBOX_NOT_FOUND');

  const invalidSnapshotTree = await req(`/api/v1/restic/repos/${repoId}/snapshots/not-hex/tree`);
  assert.equal(invalidSnapshotTree.r.status, 400);
  assert.equal(invalidSnapshotTree.j.error?.code, 'FNBOX_BAD_REQUEST');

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

test('D3.3-01 文件删除计划缺少 APPLY 时在执行前拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const target = path.join(tmp, 'var', 'd3-3-01-delete-target');
  const created = await req('/api/v1/plans', {
    method: 'POST',
    body: JSON.stringify({ kind: 'files.delete', target, params: {} }),
  }, csrf);
  assert.equal(created.r.status, 200, JSON.stringify(created.j));
  const plan = created.j.data;
  const missing = await req(`/api/v1/plans/${plan.id}/apply`, {
    method: 'POST',
    body: JSON.stringify({ expectedVersion: plan.resourceVersion }),
  }, csrf);
  assert.equal(missing.r.status, 412);
  assert.equal(missing.j.error?.code, 'FNBOX_PRECONDITION');
  assert.ok(!fs.existsSync(target), '缺少确认词时不得执行文件删除');
  const rows = readAuditRows();
  assert.equal(rows.some((r) => r.action === 'plan.apply' && r.detail?.planId === plan.id), false);
});

test('D3.3-02 文件上传与在线保存缺少确认词时在写盘前拒绝', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const uploadPath = path.join(tmp, 'var', 'd3-3-02-upload.txt');
  const upload = await req(`/api/v1/files/upload?path=${encodeURIComponent(path.join(tmp, 'var'))}`, {
    method: 'POST',
    body: 'hello',
    headers: { 'content-type': 'application/octet-stream', 'x-filename': 'd3-3-02-upload.txt' },
  }, csrf);
  assert.equal(upload.r.status, 412);
  assert.equal(upload.j.error?.code, 'FNBOX_PRECONDITION');
  assert.ok(!fs.existsSync(uploadPath));

  const savePath = path.join(tmp, 'var', 'd3-3-02-save.txt');
  const save = await req('/api/v1/files/content', {
    method: 'POST',
    body: JSON.stringify({ path: savePath, content: 'hello' }),
  }, csrf);
  assert.equal(save.r.status, 412);
  assert.equal(save.j.error?.code, 'FNBOX_PRECONDITION');
  assert.ok(!fs.existsSync(savePath));
});

test('D3.3-03 文件路径安全：空字节、符号链接越界、上传越界和超大保存被拒', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;

  const nullPath = `${path.join(tmp, 'var')}/bad\0.txt`;
  const nullRes = await req(`/api/v1/files?path=${encodeURIComponent(nullPath)}`);
  assert.equal(nullRes.r.status, 400);
  assert.equal(nullRes.j.error?.code, 'FNBOX_BAD_REQUEST');

  const linkPath = path.join(tmp, 'var', 'd3-3-03-link');
  fs.symlinkSync('/etc', linkPath);
  const linkRes = await req(`/api/v1/files?path=${encodeURIComponent(linkPath)}`);
  assert.equal(linkRes.r.status, 403);
  assert.equal(linkRes.j.error?.code, 'FNBOX_FORBIDDEN');

  const uploadEscape = await req(`/api/v1/files/upload?path=${encodeURIComponent('/etc')}&confirm=YES`, {
    method: 'POST',
    body: 'x',
    headers: { 'content-type': 'application/octet-stream', 'x-filename': 'escape.txt' },
  }, csrf);
  assert.equal(uploadEscape.r.status, 403);
  assert.equal(uploadEscape.j.error?.code, 'FNBOX_FORBIDDEN');

  const largePath = path.join(tmp, 'var', 'd3-3-03-large.txt');
  fs.writeFileSync(largePath, 'x');
  const largeRes = await req('/api/v1/files/content', {
    method: 'POST',
    body: JSON.stringify({ path: largePath, content: 'a'.repeat(2 * 1024 * 1024 + 1), confirm: 'YES' }),
  }, csrf);
  assert.equal(largeRes.r.status, 400);
  assert.equal(largeRes.j.error?.code, 'FNBOX_BAD_REQUEST');
  assert.equal(fs.statSync(largePath).size, 1);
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

test('D3.4-01 存储与电源永久只读：计划、原生动作和页面均无写入口', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;
  const postPlan = (body) => req('/api/v1/plans', { method: 'POST', body: JSON.stringify(body) }, csrf);

  const kinds = await req('/api/v1/plans/kinds');
  assert.equal(kinds.r.status, 200);
  assert.ok(Array.isArray(kinds.j.data));
  assert.ok(!kinds.j.data.some((item) => String(item.kind).startsWith('storage.')));
  assert.ok(!kinds.j.data.some((item) => String(item.kind).startsWith('power.')));

  const auditBefore = readAuditRows().length;
  for (const kind of ['storage.disk.format', 'storage.disk.mount', 'storage.pool.umount', 'power.reboot', 'power.poweroff']) {
    const denied = await postPlan({ kind, target: '/dev/fixture', params: {} });
    assert.equal(denied.r.status, 403, `${kind} 应被永久只读策略拒绝`);
    assert.equal(denied.j.error.code, 'FNBOX_FORBIDDEN');
    assert.match(denied.j.error.message, /只读/);
  }
  assert.equal(readAuditRows().length, auditBefore, '只读拒绝不得创建 plan.create 审计');

  const native = await req('/api/v1/native/action', {
    method: 'POST',
    body: JSON.stringify({ action: 'storage.mount', params: { uuid: 'fixture-uuid' }, confirm: 'APPLY' })
  }, csrf);
  assert.equal(native.r.status, 400);
  assert.equal(native.j.error.code, 'FNBOX_BAD_REQUEST');

  const page = await req('/api/v1/pages/storage');
  assert.equal(page.r.status, 200);
  assert.equal(page.j.data.id, 'storage');
  const pageJson = JSON.stringify(page.j.data);
  assert.match(pageJson, /只读边界/);
  assert.match(pageJson, /不提供格式化/);
  assert.ok(!page.j.data.sections.some((section) => section.type === 'actions'), '存储页不得渲染动作区');
});

test('D3.5-01 用户域只读：管理员可见脱敏快照，普通用户 403，写动作不暴露', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;

  const nonAdminPage = await req('/api/v1/pages/users', { headers: { 'x-trim-isadmin': '0' } });
  assert.equal(nonAdminPage.r.status, 403);
  assert.equal(nonAdminPage.j.error.code, 'FNBOX_FORBIDDEN');

  const page = await req('/api/v1/pages/users');
  assert.equal(page.r.status, 200);
  assert.equal(page.j.data.id, 'users');
  const pageJson = JSON.stringify(page.j.data);
  assert.match(pageJson, /只读边界/);
  assert.match(pageJson, /不创建、删除、改名或重置用户/);
  const userWriteActions = page.j.data.sections
    .flatMap((section) => Array.isArray(section.items) ? section.items : [])
    .filter((item) => String(item.nativeAction ?? '').startsWith('users.'));
  assert.equal(userWriteActions.length, 0, '用户页不得绑定用户写动作');
  assert.ok(!pageJson.includes('$6$'), '用户页不得回传密码哈希');

  const domains = await req('/api/v1/native/domains');
  assert.equal(domains.r.status, 200);
  const actions = domains.j.data.actions ?? [];
  for (const actionId of ['users.add', 'users.mod', 'users.set-admin']) {
    assert.ok(!actions.some((action) => action.id === actionId), `原生动作目录不得暴露 ${actionId}`);
  }
  assert.ok(actions.some((action) => action.id === 'users.list'));
  assert.ok(actions.some((action) => action.id === 'users.info'));

  for (const action of ['users.add', 'users.mod', 'users.set-admin']) {
    const denied = await req('/api/v1/native/action', {
      method: 'POST',
      body: JSON.stringify({ action, params: { user: 'fixture', password: 'fixture' }, confirm: 'APPLY' })
    }, csrf);
    assert.equal(denied.r.status, 400);
    assert.equal(denied.j.error.code, 'FNBOX_BAD_REQUEST');
  }
});

test('D3.6-01 日志查询范围、上限和日期参数校验', async () => {
  const tooLongQ = await req(`/api/v1/logs/search?source=events&q=${'a'.repeat(201)}`);
  assert.equal(tooLongQ.r.status, 400);
  assert.equal(tooLongQ.j.error.code, 'FNBOX_BAD_REQUEST');

  for (const limit of ['0', '201', 'abc']) {
    const invalidLimit = await req(`/api/v1/logs/search?source=events&limit=${limit}`);
    assert.equal(invalidLimit.r.status, 400, `limit=${limit} 应被拒绝`);
    assert.equal(invalidLimit.j.error.code, 'FNBOX_BAD_REQUEST');
  }

  const invalidFrom = await req('/api/v1/logs/search?source=events&from=2026-13-01');
  assert.equal(invalidFrom.r.status, 400);
  assert.equal(invalidFrom.j.error.code, 'FNBOX_BAD_REQUEST');

  const reversedRange = await req('/api/v1/logs/search?source=events&from=2026-12-18&to=2026-12-01');
  assert.equal(reversedRange.r.status, 400);
  assert.equal(reversedRange.j.error.code, 'FNBOX_BAD_REQUEST');

  const limited = await req('/api/v1/logs/search?source=events&limit=1');
  assert.equal(limited.r.status, 200);
  assert.ok(Array.isArray(limited.j.data));
  assert.ok(limited.j.data.length <= 1, 'limit=1 时最多返回 1 条');

  const ranged = await req('/api/v1/logs/search?source=events&from=2026-12-01&to=2026-12-31&limit=200');
  assert.equal(ranged.r.status, 200);
  assert.ok(Array.isArray(ranged.j.data));
});

test('D3.7-01 下载域只读：页面可访问、写动作不暴露且直调被拒', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;

  const page = await req('/api/v1/pages/downloads');
  assert.equal(page.r.status, 200);
  assert.equal(page.j.data.id, 'downloads');
  const pageJson = JSON.stringify(page.j.data);
  assert.match(pageJson, /只读边界/);
  assert.match(pageJson, /不提供新增、暂停、继续、删除或移动任务/);
  assert.match(pageJson, /UNVERIFIED/);
  const downloadWriteActions = page.j.data.sections
    .flatMap((section) => Array.isArray(section.items) ? section.items : [])
    .filter((item) => String(item.nativeAction ?? '').startsWith('download.'));
  assert.equal(downloadWriteActions.length, 0, '下载页不得绑定下载写动作');

  const domains = await req('/api/v1/native/domains');
  assert.equal(domains.r.status, 200);
  const actions = domains.j.data.actions ?? [];
  assert.ok(actions.some((action) => action.id === 'download.list'));
  for (const actionId of ['download.add', 'download.pause', 'download.resume', 'download.rm']) {
    assert.ok(!actions.some((action) => action.id === actionId), `原生动作目录不得暴露 ${actionId}`);
  }

  for (const action of ['download.add', 'download.pause', 'download.resume', 'download.rm']) {
    const denied = await req('/api/v1/native/action', {
      method: 'POST',
      body: JSON.stringify({ action, params: { id: 'fixture', uri: 'https://example.invalid/file', saveDir: '/tmp' }, confirm: 'APPLY' })
    }, csrf);
    assert.equal(denied.r.status, 400);
    assert.equal(denied.j.error.code, 'FNBOX_BAD_REQUEST');
  }
});

test('D3.8-01 相册域只读：页面可访问、读取写审计、写动作不暴露且直调被拒', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;

  const page = await req('/api/v1/pages/photos');
  assert.equal(page.r.status, 200);
  assert.equal(page.j.data.id, 'photos');
  const pageJson = JSON.stringify(page.j.data);
  assert.match(pageJson, /只读边界/);
  assert.match(pageJson, /不提供上传、删除、移动、分享或修改照片/);
  assert.match(pageJson, /UNVERIFIED/);
  const photoWriteActions = page.j.data.sections
    .flatMap((section) => Array.isArray(section.items) ? section.items : [])
    .filter((item) => String(item.nativeAction ?? '').startsWith('photos.'));
  assert.equal(photoWriteActions.length, 0, '相册页不得绑定相册写动作');

  const auditExport = await req('/api/v1/audit/export');
  assert.equal(auditExport.r.status, 200);
  assert.ok(Array.isArray(auditExport.j.data));
  assert.ok(auditExport.j.data.some((row) => row.action === 'photos.read' && row.target === 'photos'), '相册只读探测必须写审计');

  const domains = await req('/api/v1/native/domains');
  assert.equal(domains.r.status, 200);
  const actions = domains.j.data.actions ?? [];
  for (const actionId of ['photos.folders', 'photos.search', 'photos.info']) {
    assert.ok(actions.some((action) => action.id === actionId), `必须保留只读相册动作 ${actionId}`);
  }
  for (const actionId of ['photos.upload', 'photos.delete', 'photos.move', 'photos.share']) {
    assert.ok(!actions.some((action) => action.id === actionId), `原生动作目录不得暴露 ${actionId}`);
  }

  for (const action of ['photos.upload', 'photos.delete', 'photos.move', 'photos.share']) {
    const denied = await req('/api/v1/native/action', {
      method: 'POST',
      body: JSON.stringify({ action, params: { id: 'fixture', path: '/vol1/photos/fixture' }, confirm: 'APPLY' })
    }, csrf);
    assert.equal(denied.r.status, 400);
    assert.equal(denied.j.error.code, 'FNBOX_BAD_REQUEST');
  }
});

test('D3.9-01 百度网盘移除：目录无百度域/动作，HTTP 动作入口不暴露', async () => {
  const session = await req('/api/v1/session');
  const csrf = session.j.data.csrf;

  const domains = await req('/api/v1/native/domains');
  assert.equal(domains.r.status, 200);
  assert.equal(domains.j.data.domains.length, 10);
  assert.ok(!domains.j.data.domains.some((domain) => domain.id === 'baidu'), '原生域目录不得返回 baidu');
  const actions = domains.j.data.actions ?? [];
  assert.ok(!actions.some((action) => String(action.id).startsWith('baidu.')), '原生动作目录不得返回 baidu.*');

  for (const action of ['baidu.status', 'baidu.ls', 'baidu.mkdir', 'baidu.rm']) {
    const denied = await req('/api/v1/native/action', {
      method: 'POST',
      body: JSON.stringify({ action, params: { path: '/vol1/baidu/fixture' }, confirm: 'APPLY' })
    }, csrf);
    assert.equal(denied.r.status, 400);
    assert.equal(denied.j.error.code, 'FNBOX_BAD_REQUEST');
  }
});
