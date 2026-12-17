import test from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../../app/server/dist/adapters/native.js';

test('相册写动作在原生执行器入口被纵深拒绝', async () => {
  for (const action of ['photos.upload', 'photos.delete', 'photos.move', 'photos.share']) {
    await assert.rejects(
      () => execute('unit-test', action, { id: 'fixture', path: '/vol1/photos/fixture' }),
      (error) => error.code === 'FNBOX_FORBIDDEN' && /相册写操作|只读探测/.test(`${error.message} ${error.hint ?? ''}`),
      `${action} 必须返回 FNBOX_FORBIDDEN`
    );
  }
});
