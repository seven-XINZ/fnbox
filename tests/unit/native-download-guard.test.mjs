import test from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../../app/server/dist/adapters/native.js';

test('下载写动作在原生执行器入口被纵深拒绝', async () => {
  for (const action of ['download.add', 'download.pause', 'download.resume', 'download.rm']) {
    await assert.rejects(
      () => execute('unit-test', action, { id: 'fixture', uri: 'https://example.invalid/file', saveDir: '/tmp' }),
      (error) => error.code === 'FNBOX_FORBIDDEN' && /下载任务写操作|只读探测/.test(`${error.message} ${error.hint ?? ''}`),
      `${action} 必须返回 FNBOX_FORBIDDEN`
    );
  }
});
