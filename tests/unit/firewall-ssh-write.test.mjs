import test from 'node:test';
import assert from 'node:assert/strict';
import { addFirewallRule, deleteFirewallRule } from '../../app/server/dist/domain/firewall.js';

test('D3.13-01 SSH 防火墙新增缺少 APPLY 时在 SSH 执行前拒绝', async () => {
  await assert.rejects(
    () => addFirewallRule({
      hostId: 'missing-host',
      backend: 'ufw',
      action: 'allow',
      port: 80,
      protocol: 'tcp',
    }, 'tester'),
    (error) => error.code === 'FNBOX_PRECONDITION',
  );
});

test('D3.13-01 SSH 防火墙删除缺少 APPLY 时在 SSH 执行前拒绝', async () => {
  await assert.rejects(
    () => deleteFirewallRule({
      hostId: 'missing-host',
      backend: 'ufw',
      ruleId: '1',
    }, 'tester'),
    (error) => error.code === 'FNBOX_PRECONDITION',
  );
});
