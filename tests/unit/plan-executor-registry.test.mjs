import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerPlanExecutor,
  matchPlanExecutor,
  listPlanExecutors,
} from '../../app/server/dist/core/plan-executor-registry.js';

test('计划执行器支持精确动作、最长前缀匹配和注册表清单', async () => {
  registerPlanExecutor({
    id: 'test-exact',
    kinds: ['test.exact'],
    async execute({ plan }) {
      return { result: { kind: plan.kind } };
    },
  });
  registerPlanExecutor({
    id: 'test-prefix',
    prefixes: ['test.prefix.'],
    async execute({ plan }) {
      return { result: { prefix: plan.kind } };
    },
  });
  registerPlanExecutor({
    id: 'test-prefix-long',
    prefixes: ['test.prefix.long.'],
    async execute({ plan }) {
      return { result: { long: plan.kind } };
    },
  });

  assert.equal(matchPlanExecutor('test.exact')?.id, 'test-exact');
  assert.equal(matchPlanExecutor('test.prefix.short')?.id, 'test-prefix');
  assert.equal(matchPlanExecutor('test.prefix.long.x')?.id, 'test-prefix-long');
  assert.equal(matchPlanExecutor('unknown.action'), undefined);
  assert.deepEqual(listPlanExecutors().map((item) => item.id), ['test-exact', 'test-prefix', 'test-prefix-long']);

  const matched = matchPlanExecutor('test.exact');
  const output = await matched.execute({ plan: { id: 'PL-1', kind: 'test.exact', target: 't', params: {}, actor: 'seven' }, actor: 'seven' });
  assert.deepEqual(output.result, { kind: 'test.exact' });
});

test('计划执行器拒绝重复 ID 与重复动作注册', () => {
  registerPlanExecutor({
    id: 'dup-id',
    kinds: ['dup.kind'],
    async execute() { return { result: null }; },
  });
  assert.throws(() => registerPlanExecutor({
    id: 'dup-id',
    kinds: ['other.kind'],
    async execute() { return { result: null }; },
  }), /重复注册/);
  assert.throws(() => registerPlanExecutor({
    id: 'dup-kind',
    kinds: ['test.exact'],
    async execute() { return { result: null }; },
  }), /重复注册/);
});
