import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('离线 IP 地图具备缩放、拖拽、定位和位置详情，不引入在线瓦片', () => {
  const source = read('web/src/components/OfflineAccessMap.vue');
  for (const token of [
    'map-zoom-controls',
    'zoomIn',
    'zoomOut',
    'resetView',
    'onWheel',
    'onPointerDown',
    'onPointerMove',
    'endPointer',
    'focusSelected',
    '位置信息',
    'coordinateLabel',
    'geoSourceLabel',
    'touch-action: none'
  ]) {
    assert.match(source, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.doesNotMatch(source, /https?:\/\/[^"']*(?:tile|maptiler|openstreetmap|amap|google)/i);
});

test('告警中心接入飞牛事件日志只读视图和后端路由', () => {
  const page = read('web/src/pages/AlertsPage.vue');
  const api = read('web/src/api/alerts.ts');
  const server = read('src/server.ts');
  const domain = read('src/domain/fnos-notifications.ts');

  for (const source of [page, api, server, domain]) {
    assert.match(source, /fnos-notifications|FnosNotification|eventlogger\.common\.list/);
  }
  assert.match(page, /飞牛通知/);
  assert.match(page, /changeFnosFilter/);
  assert.match(page, /前往接入与令牌授权/);
  assert.match(server, /\/api\/v1\/alerts\/fnos-notifications/);
  assert.match(domain, /appcgi\.eventlogger\.common\.moduleList/);
});
