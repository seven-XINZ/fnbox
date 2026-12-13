import test from 'node:test';
import assert from 'node:assert/strict';

const draftModule = await import('../../app/server/dist/ai/plan-draft.js');
const generate = draftModule.generateAiPlanDrafts;

const context = {
  containers: [
    { Names: ['/web'], State: 'running', Status: 'Up 2h' },
    { Names: ['/db'], State: 'exited', Status: 'Exited (1)' },
  ],
  alerts: [{ id: 'A-1', title: '磁盘使用率超过 90%', level: 'warn', status: 'open' }],
  tasks: [{ id: 'T-1', name: '每日体检', status: 'enabled' }],
  backups: [{ id: 'B-1', name: 'daily', at: '2026-12-14T00:00:00.000Z' }],
};

test('AI 计划草案可从容器名生成重启预演且不直接执行', () => {
  const result = generate({ question: '帮我重启 db 容器', ...context });
  assert.equal(result.generator, 'rule-engine');
  assert.equal(result.drafts.length, 1);
  const draft = result.drafts[0];
  assert.equal(draft.kind, 'docker.container.restart');
  assert.equal(draft.target, 'db');
  assert.equal(draft.risk, 'red');
  assert.equal(draft.requiresConfirm, true);
  assert.match(draft.title, /重启容器 db/);
  assert.ok(draft.impacts.length > 0);
  assert.ok(draft.rollback.length > 0);
  assert.match(draft.evidence.join(' '), /exited/);
});

test('AI 计划草案识别备份、防护名单和告警动作', () => {
  const backup = generate({ question: '现在创建一个配置备份', ...context });
  assert.equal(backup.drafts[0].kind, 'backup.create');
  assert.equal(backup.drafts[0].target, 'new');

  const guard = generate({ question: '把 192.168.1.66 加入黑名单防护', ...context });
  assert.equal(guard.drafts[0].kind, 'guard.add');
  assert.equal(guard.drafts[0].target, '192.168.1.66');
  assert.equal(guard.drafts[0].params.type, 'IP');

  const alert = generate({ question: '认领 A-1 告警', ...context });
  assert.equal(alert.drafts[0].kind, 'alerts.ack');
  assert.equal(alert.drafts[0].target, 'A-1');
});

test('AI 计划草案不会把只读问题误判为写操作', () => {
  const result = generate({ question: '哪些容器反复重启或已停止？', ...context });
  assert.equal(result.drafts.length, 0);
  assert.match(result.summary, /未识别/);
});

test('AI 计划草案对未匹配容器保持保守，不猜测目标', () => {
  const result = generate({ question: '重启 redis 容器', ...context });
  assert.equal(result.drafts.length, 0);
});

test('黑级 Docker prune 草案保留实验开关阻断标记', () => {
  const result = generate({ question: '清理悬空镜像和构建缓存', ...context });
  assert.equal(result.drafts[0].kind, 'docker.prune');
  assert.equal(result.drafts[0].risk, 'black');
  assert.equal(result.drafts[0].blockedByExperimental, true);
  assert.equal(result.drafts[0].requiresConfirm, true);
});
