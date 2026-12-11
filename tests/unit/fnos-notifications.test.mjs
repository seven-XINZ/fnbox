import test from 'node:test';
import assert from 'node:assert/strict';
import { clampQueryInt, normalizeFnosModules, normalizeFnosNotifications } from '../../app/server/dist/domain/fnos-notifications.js';

test('飞牛事件日志归一化保留中文内容、级别、模块和时间', () => {
  const result = normalizeFnosNotifications({
    total: 2,
    modules: [
      { id: 0, label: '系统' },
      { id: 1, label: '登录连接' }
    ],
    rows: [
      { id: 101, content: 'seven登录成功(via SSH) IP:14.103.216.114', eventtm: 1796982775, level: 1, module: 1, username: 'seven' },
      { id: 102, content: '存储池状态正常', eventtm: 1796982700, level: 0, module: 3, username: 'system' }
    ]
  });

  assert.equal(result.total, 2);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].level, 'warn');
  assert.equal(result.items[0].moduleLabel, '登录连接');
  assert.equal(result.items[0].username, 'seven');
  assert.equal(result.items[0].eventtm, 1796982775);
  assert.equal(result.items[1].level, 'info');
  assert.equal(result.items[1].moduleLabel, '硬盘存储');
});

test('飞牛模块列表缺失时使用内置模块，异常行不伪造内容', () => {
  const modules = normalizeFnosModules({ data: [{ id: 1, label: '登录连接' }] });
  assert.deepEqual(modules, [{ id: 1, label: '登录连接' }]);

  const fallback = normalizeFnosModules({ data: [] });
  assert.equal(fallback.length, 5);
  assert.equal(fallback[0].id, -1);

  const result = normalizeFnosNotifications({ rows: [{}], total: 1 });
  assert.equal(result.items[0].content, '飞牛通知');
  assert.equal(result.items[0].moduleLabel, '飞牛通知');
});

test('缺失查询参数使用默认值，避免 Number(null) 被当成 0', () => {
  assert.equal(clampQueryInt(null, -1, 3, -1), -1);
  assert.equal(clampQueryInt('', -1, 3, -1), -1);
  assert.equal(clampQueryInt('2', -1, 3, -1), 2);
  assert.equal(clampQueryInt('99', -1, 3, -1), 3);
});
