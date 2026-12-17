import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteRegistry } from '../../app/server/dist/core/router.js';

const noop = () => {};

test('RouteRegistry 匹配精确路由并保留元数据', () => {
  const registry = new RouteRegistry().add({
    method: 'GET',
    path: '/api/v1/health',
    handler: noop,
    admin: false,
    csrf: false,
  });
  const match = registry.match('GET', '/api/v1/health');
  assert.equal(match?.route.path, '/api/v1/health');
  assert.deepEqual(match?.params, {});
  assert.equal(match?.route.admin, false);
  assert.equal(registry.size, 1);
});

test('RouteRegistry 方法不匹配时返回 null', () => {
  const registry = new RouteRegistry().add({ method: 'POST', path: '/api/v1/session', handler: noop });
  assert.equal(registry.match('GET', '/api/v1/session'), null);
});

test('RouteRegistry 支持 :param 动态路径', () => {
  const registry = new RouteRegistry().add({
    method: 'DELETE',
    path: '/api/v1/credentials/:id',
    handler: noop,
    admin: true,
    csrf: true,
  });
  const match = registry.match('DELETE', '/api/v1/credentials/cred-123');
  assert.equal(match?.route.path, '/api/v1/credentials/:id');
  assert.deepEqual(match?.params, { id: 'cred-123' });
  assert.equal(match?.route.admin, true);
  assert.equal(match?.route.csrf, true);
});

test('RouteRegistry 支持正则路由', () => {
  const registry = new RouteRegistry().add({
    method: 'GET',
    path: /^\/api\/v1\/docker\/containers\/([^/]+)\/logs$/,
    handler: noop,
    capability: 'T3',
  });
  const match = registry.match('GET', '/api/v1/docker/containers/abc123/logs');
  assert.equal(match?.route.capability, 'T3');
  assert.deepEqual(match?.params, {});
});

test('RouteRegistry 宽正则不得遮蔽更具体的动态路由', () => {
  const registry = new RouteRegistry()
    .add({
      method: 'GET',
      path: /^\/api\/v1\/docker\/([^/]+)(?:\/.*)?$/,
      handler: noop,
    })
    .add({
      method: 'GET',
      path: '/api/v1/docker/containers/:id/logs',
      handler: noop,
    });
  const match = registry.match('GET', '/api/v1/docker/containers/abc123/logs');
  assert.equal(match?.route.path, '/api/v1/docker/containers/:id/logs');
  assert.deepEqual(match?.params, { id: 'abc123' });
});

test('RouteRegistry 拒绝重复精确路由', () => {
  const registry = new RouteRegistry().add({ method: 'GET', path: '/api/v1/x', handler: noop });
  assert.throws(() => registry.add({ method: 'GET', path: '/api/v1/x', handler: noop }), /重复路由/);
});
