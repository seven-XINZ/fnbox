import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('面板通知：创建、未读、单条已读、全部已读与删除', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-notifications-test-'));
  const etc = path.join(dir, 'etc');
  fs.mkdirSync(etc, { recursive: true });
  process.env.TRIM_PKGVAR = dir;
  process.env.TRIM_PKGETC = etc;
  const notifications = await import('../../app/server/dist/domain/notifications.js');

  const first = notifications.createNotification({ title: '计划执行成功', body: '备份完成', level: 'success', source: 'plan', ref: 'PLAN-1' }, 'tester');
  const second = notifications.createNotification({ title: '容器异常', body: 'db exited', level: 'bad', source: 'docker' }, 'tester');
  assert.equal(first.read, false);
  assert.equal(notifications.unreadNotificationCount(), 2);
  assert.equal(notifications.listNotifications().length, 2);

  const read = notifications.markNotificationRead(first.id, 'tester');
  assert.equal(read.read, true);
  assert.equal(notifications.unreadNotificationCount(), 1);

  const updated = notifications.markAllNotificationsRead('tester');
  assert.equal(updated, 1);
  assert.equal(notifications.unreadNotificationCount(), 0);

  notifications.deleteNotification(second.id, 'tester');
  assert.deepEqual(notifications.listNotifications().map((item) => item.id), [first.id]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('面板通知：相同 dedupKey 在窗口内合并，已读后再次产生新通知', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-notifications-dedup-'));
  const etc = path.join(dir, 'etc');
  fs.mkdirSync(etc, { recursive: true });
  process.env.TRIM_PKGVAR = dir;
  process.env.TRIM_PKGETC = etc;
  const notifications = await import('../../app/server/dist/domain/notifications.js');

  const first = notifications.createNotification({
    title: '计划执行失败',
    body: '第一次失败',
    level: 'bad',
    source: 'plan',
    ref: 'PLAN-1',
    dedupKey: 'plan-apply:PLAN-1:failed',
    dedupWindowMs: 60_000
  }, 'tester');
  const second = notifications.createNotification({
    title: '计划执行失败',
    body: '第二次失败',
    level: 'bad',
    source: 'plan',
    ref: 'PLAN-1',
    dedupKey: 'plan-apply:PLAN-1:failed',
    dedupWindowMs: 60_000
  }, 'tester');

  assert.equal(second.id, first.id);
  assert.equal(second.deduped, true);
  assert.equal(second.dedupCount, 2);
  assert.equal(second.body, '第二次失败');
  assert.equal(notifications.listNotifications().length, 1);
  assert.equal(notifications.unreadNotificationCount(), 1);

  notifications.markNotificationRead(first.id, 'tester');
  const afterRead = notifications.createNotification({
    title: '计划执行失败',
    body: '已读后再次失败',
    level: 'bad',
    source: 'plan',
    ref: 'PLAN-1',
    dedupKey: 'plan-apply:PLAN-1:failed',
    dedupWindowMs: 60_000
  }, 'tester');
  assert.notEqual(afterRead.id, first.id);
  assert.equal(afterRead.deduped, undefined);
  assert.equal(notifications.listNotifications().length, 2);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('通知中心拒绝空标题和未知通知操作', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-notifications-invalid-'));
  const etc = path.join(dir, 'etc');
  fs.mkdirSync(etc, { recursive: true });
  process.env.TRIM_PKGVAR = dir;
  process.env.TRIM_PKGETC = etc;
  const notifications = await import('../../app/server/dist/domain/notifications.js');
  assert.throws(() => notifications.createNotification({ title: '   ' }, 'tester'), /标题不能为空/);
  assert.throws(() => notifications.markNotificationRead('missing', 'tester'), /通知不存在/);
  assert.throws(() => notifications.deleteNotification('missing', 'tester'), /通知不存在/);
  fs.rmSync(dir, { recursive: true, force: true });
});
