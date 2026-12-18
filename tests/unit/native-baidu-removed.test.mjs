import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS, DOMAINS, execute } from '../../app/server/dist/adapters/native.js';

test('百度网盘域与动作目录已移除，直调执行器仍纵深拒绝', async () => {
  assert.equal(DOMAINS.some((domain) => domain.id === 'baidu'), false, '原生域目录不得保留 baidu');
  assert.equal(
    ACTIONS.some((action) => action.domain === 'baidu' || action.id.startsWith('baidu.')),
    false,
    '原生动作目录不得保留 baidu.* 动作'
  );

  for (const action of ['baidu.status', 'baidu.ls', 'baidu.mkdir', 'baidu.rm']) {
    await assert.rejects(
      () => execute('unit-test', action, { path: '/vol1/baidu/fixture' }),
      (error) => error.code === 'FNBOX_FORBIDDEN' && /百度网盘能力已移除/.test(`${error.message} ${error.hint ?? ''}`),
      `${action} 必须返回 FNBOX_FORBIDDEN`
    );
  }
});
