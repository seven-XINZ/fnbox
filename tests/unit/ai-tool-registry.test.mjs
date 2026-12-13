import test from 'node:test';
import assert from 'node:assert/strict';

const registry = await import('../../app/server/dist/ai/tool-registry.js');

const baseContext = {
  actor: 'tester',
  uid: 'u-test',
  metrics: { cpu: 12.34, mem: 56.7, temp: 41, disk: { usedPercent: 70 } },
  checks: { score: 92, coverage: 88, summary: { bad: 1, warn: 2 }, checks: [{ domain: 'docker', title: '容器异常', level: 'bad' }] },
  containers: [
    { Names: ['/web'], State: 'running', Status: 'Up' },
    { Names: ['/db'], State: 'exited', Status: 'Exited (1)' },
  ],
  alerts: [{ id: 'a1', title: '磁盘告警', level: 'warn', status: 'open' }],
  tasks: [{ id: 't1', name: '备份', lastStatus: 'failed' }],
  backups: [{ id: 'b1', name: 'daily', at: '2026-12-14T00:00:00.000Z' }],
  sites: { sites: [{ domain: 'example.test' }] },
  certificates: [{ domain: 'example.test', daysLeft: 7 }],
};

test('AI 工具注册表只暴露 L0 只读工具', () => {
  const tools = registry.listAiToolDefinitions();
  assert.equal(tools.length, 8);
  assert.ok(tools.every((tool) => tool.name.endsWith('.read')));
  assert.ok(tools.every((tool) => tool.parameters && tool.parameters.type === 'object'));
  assert.deepEqual(tools.map((tool) => tool.name), [
    'metrics.read',
    'checks.read',
    'containers.read',
    'alerts.read',
    'tasks.read',
    'backups.read',
    'sites.read',
    'certificates.read',
  ]);
});

test('AI 只读工具返回可回灌证据和结构化摘要', async () => {
  const metrics = await registry.executeAiToolCall({ id: 'c1', name: 'metrics.read', arguments: {} }, baseContext);
  assert.equal(metrics.ok, true);
  assert.match(metrics.summary, /CPU 12\.3%/);
  assert.equal(metrics.evidence[0].type, 'metric');

  const containers = await registry.executeAiToolCall({ id: 'c2', name: 'containers.read', arguments: { limit: 5 } }, baseContext);
  assert.equal(containers.ok, true);
  assert.match(containers.summary, /共 2 个容器/);
  assert.match(containers.summary, /db\(exited\)/);
  assert.equal(containers.data.abnormal.length, 1);

  const alerts = await registry.executeAiToolCall({ id: 'c3', name: 'alerts.read', arguments: {} }, baseContext);
  assert.match(alerts.summary, /磁盘告警/);
  assert.equal(alerts.evidence[0].ref, 'alerts.json');

  const sites = await registry.executeAiToolCall({ id: 'c4', name: 'sites.read', arguments: {} }, baseContext);
  assert.match(sites.summary, /example\.test/);

  const certs = await registry.executeAiToolCall({ id: 'c5', name: 'certificates.read', arguments: {} }, baseContext);
  assert.match(certs.summary, /30 天内到期 1 张/);
});

test('AI 工具拒绝未知名称且不执行写操作', async () => {
  await assert.rejects(
    registry.executeAiToolCall({ id: 'c6', name: 'docker.container.stop', arguments: { id: 'web' } }, baseContext),
    /未知 AI 工具/,
  );
});
