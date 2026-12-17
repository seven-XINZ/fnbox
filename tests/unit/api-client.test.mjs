import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(__dirname, '../../web/src/api/client.ts'), 'utf8');
const transformed = await transform(clientSource, { loader: 'ts', format: 'esm', target: 'es2022' });
const clientUrl = `data:text/javascript;base64,${Buffer.from(transformed.code).toString('base64')}`;
const { api, setCsrfToken, setUnauthorizedHandler, ApiError } = await import(clientUrl);

function jsonResponse(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('P2-12 API client 统一前缀、CSRF、错误字段与 401 回调', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  const unauthorized = [];
  setUnauthorizedHandler((context) => unauthorized.push(context));
  setCsrfToken('csrf-test-token');

  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (String(url).includes('/api/v1/session')) {
      return jsonResponse(401, { ok: false, error: { code: 'FNBOX_UNAUTHORIZED', message: 'session expired' } });
    }
    if (String(url).includes('/api/v1/protected')) {
      return jsonResponse(401, { ok: false, error: { code: 'FNBOX_UNAUTHORIZED', message: 'login required' } }, { 'x-request-id': 'req-401' });
    }
    if (String(url).includes('/api/v1/forbidden')) {
      return jsonResponse(403, {
        ok: false,
        error: { code: 'FNBOX_FORBIDDEN', message: 'denied', hint: 'use admin', retriable: false },
      }, { 'x-request-id': 'req-403' });
    }
    return jsonResponse(200, { ok: true, data: { ok: true } });
  };

  try {
    const data = await api('/api/v1/example', { method: 'POST', body: JSON.stringify({ hello: 'world' }) });
    assert.deepEqual(data, { ok: true });
    assert.equal(calls[0].url, '/app/fnbox/api/v1/example');
    assert.equal(calls[0].init.headers.get('x-fnbox-csrf'), 'csrf-test-token');
    assert.equal(calls[0].init.credentials, 'same-origin');
    assert.equal(calls[0].init.headers.get('content-type'), 'application/json');

    await assert.rejects(
      () => api('/api/v1/forbidden'),
      (error) => error instanceof ApiError
        && error.status === 403
        && error.code === 'FNBOX_FORBIDDEN'
        && error.hint === 'use admin'
        && error.retriable === false
        && error.requestId === 'req-403',
    );

    await assert.rejects(
      () => api('/api/v1/protected'),
      (error) => error.status === 401 && error.code === 'FNBOX_UNAUTHORIZED' && error.requestId === 'req-401',
    );
    assert.equal(unauthorized.length, 1);
    assert.equal(unauthorized[0].path, '/api/v1/protected');

    await assert.rejects(
      () => api('/api/v1/session'),
      (error) => error instanceof ApiError && error.status === 401,
    );
    assert.equal(unauthorized.length, 1, '会话引导接口自身的 401 不得触发全局跳转/清理回调');
  } finally {
    globalThis.fetch = originalFetch;
    setUnauthorizedHandler(null);
  }
});

test('P2-12 API client 支持超时与外部 AbortSignal 取消', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    const rejectAbort = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
    if (init.signal.aborted) {
      rejectAbort();
      return;
    }
    init.signal.addEventListener('abort', rejectAbort, { once: true });
  });

  try {
    await assert.rejects(
      () => api('/api/v1/slow', { timeoutMs: 20 }),
      (error) => error instanceof ApiError && error.code === 'FNBOX_REQUEST_TIMEOUT' && error.retriable === true,
    );

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => api('/api/v1/cancelled', { signal: controller.signal }),
      (error) => error instanceof ApiError && error.code === 'FNBOX_REQUEST_ABORTED' && error.retriable === false,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
