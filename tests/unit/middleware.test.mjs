import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-middleware-'));
process.env.TRIM_PKGVAR = tmp;
const { applySecurityHeaders, ensureRequestId, enforceRoutePolicy, installAccessLog, readJsonBody, sendErrorResponse } = await import('../../app/server/dist/core/middleware.js');
const { AppError } = await import('../../app/server/dist/core/errors.js');

function mockResponse(statusCode = 200) {
  const res = new EventEmitter();
  res.statusCode = statusCode;
  res.headers = {};
  res.headersSent = false;
  res.setHeader = (name, value) => { res.headers[name] = value; };
  res.writeHead = (status, headers = {}) => {
    res.statusCode = status;
    Object.assign(res.headers, headers);
  };
  res.end = (body) => { res.body = body; res.headersSent = true; };
  return res;
}

test('applySecurityHeaders 设置基础安全响应头', () => {
  const res = mockResponse();
  applySecurityHeaders(res);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
  assert.equal(res.headers['referrer-policy'], 'no-referrer');
  assert.match(res.headers['content-security-policy'], /default-src 'self'/);
  assert.match(res.headers['content-security-policy'], /frame-ancestors 'self' https:\/\/\*\.fnnas\.com/);
});

test('ensureRequestId 复用合法入站 ID，非法值替换为 UUID', () => {
  const validReq = { headers: { 'x-request-id': 'req-1234567890' } };
  const validRes = mockResponse();
  assert.equal(ensureRequestId(validReq, validRes), 'req-1234567890');
  assert.equal(validRes.headers['x-request-id'], 'req-1234567890');

  const invalidReq = { headers: { 'x-request-id': 'bad id with spaces' } };
  const invalidRes = mockResponse();
  const id = ensureRequestId(invalidReq, invalidRes);
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(invalidRes.headers['x-request-id'], id);
});

test('enforceRoutePolicy 按元数据执行 CSRF 与管理员门禁并记录拒绝事件', () => {
  const user = { uid: '1001', username: 'user', isAdmin: false, source: 'gateway' };
  assert.throws(
    () => enforceRoutePolicy({ admin: true, path: '/api/v1/admin-only' }, { method: 'GET', url: '/api/v1/admin-only', headers: {} }, mockResponse(), user),
    (error) => error.code === 'FNBOX_FORBIDDEN',
  );
  assert.throws(
    () => enforceRoutePolicy({ csrf: true, path: '/api/v1/write' }, { method: 'POST', url: '/api/v1/write', headers: {} }, mockResponse(), user),
    (error) => error.code === 'FNBOX_UNAUTHORIZED',
  );
  assert.doesNotThrow(() => enforceRoutePolicy({ admin: false, csrf: false, path: '/api/v1/open' }, { method: 'GET', headers: {} }, mockResponse(), user));
  const securityDir = path.join(tmp, 'security');
  const files = fs.readdirSync(securityDir).filter((name) => name.endsWith('.jsonl'));
  const events = files.flatMap((file) => fs.readFileSync(path.join(securityDir, file), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
  assert.ok(events.some((event) => event.action === 'authz.denied' && event.detail.reason === 'admin'));
  assert.ok(events.some((event) => event.action === 'authz.denied' && event.detail.reason === 'csrf'));
});

test('readJsonBody 统一解析 JSON 对象并拒绝非法请求体', async () => {
  assert.deepEqual(await readJsonBody(Readable.from([JSON.stringify({ name: 'fnbox' })])), { name: 'fnbox' });
  assert.deepEqual(await readJsonBody(Readable.from([])), {});
  await assert.rejects(readJsonBody(Readable.from(['[1,2,3]'])), (error) => error.code === 'FNBOX_BAD_REQUEST');
  await assert.rejects(readJsonBody(Readable.from(['{broken'])), (error) => error.code === 'FNBOX_BAD_REQUEST');
  await assert.rejects(readJsonBody(Readable.from([Buffer.alloc(2048)]), 128), (error) => error.code === 'FNBOX_BAD_REQUEST');
});

test('sendErrorResponse 对未知错误脱敏并落错误日志', () => {
  const res = mockResponse();
  sendErrorResponse(res, new Error('secret internal stack detail'), 'req-error-1234567890', { method: 'GET', path: '/api/v1/x' });
  assert.equal(res.statusCode, 500);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'FNBOX_INTERNAL');
  assert.equal(body.error.requestId, 'req-error-1234567890');
  assert.match(body.error.message, /服务器内部错误/);
  assert.doesNotMatch(res.body, /secret internal stack detail/);
  const errorDir = path.join(tmp, 'errors');
  const files = fs.readdirSync(errorDir).filter((name) => name.endsWith('.jsonl'));
  const row = JSON.parse(fs.readFileSync(path.join(errorDir, files[0]), 'utf8').trim());
  assert.equal(row.requestId, 'req-error-1234567890');
  assert.equal(row.path, '/api/v1/x');
  assert.match(row.stack, /secret internal stack detail/);
});

test('sendErrorResponse 保留 AppError 客户端信封', () => {
  const res = mockResponse();
  sendErrorResponse(res, new AppError('FNBOX_NOT_FOUND', '资源不存在', '检查路径'), 'req-app-1234567890');
  assert.equal(res.statusCode, 404);
  const body = JSON.parse(res.body);
  assert.equal(body.error.code, 'FNBOX_NOT_FOUND');
  assert.equal(body.error.message, '资源不存在');
  assert.equal(body.error.hint, '检查路径');
  assert.equal(body.error.requestId, 'req-app-1234567890');
});

test('installAccessLog 在响应完成后写入脱敏访问日志', async () => {
  const req = {
    method: 'POST',
    url: '/app/fnbox/api/v1/session',
    headers: { 'x-forwarded-for': '203.0.113.10, 127.0.0.1' },
    socket: { remoteAddress: '127.0.0.1' },
  };
  const res = mockResponse(403);
  const principal = { uid: '1000', username: 'seven', isAdmin: true, source: 'gateway' };
  installAccessLog(req, res, principal, 'req-1234567890', Date.now() - 12, '/api/v1/session');
  res.emit('finish');
  await new Promise((resolve) => setImmediate(resolve));

  const accessDir = path.join(tmp, 'access');
  const files = fs.readdirSync(accessDir).filter((name) => name.endsWith('.jsonl'));
  assert.equal(files.length, 1);
  const row = JSON.parse(fs.readFileSync(path.join(accessDir, files[0]), 'utf8').trim());
  assert.equal(row.requestId, 'req-1234567890');
  assert.equal(row.method, 'POST');
  assert.equal(row.path, '/api/v1/session');
  assert.equal(row.status, 403);
  assert.equal(row.user, 'seven');
  assert.equal(row.uid, '1000');
  assert.equal(row.source, 'gateway');
  assert.equal(row.ip, '203.0.113.10');
  assert.ok(row.durationMs >= 0);
  assert.ok(!('query' in row));
});
