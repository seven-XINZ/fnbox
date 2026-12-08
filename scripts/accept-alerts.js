#!/usr/bin/env node
/** 告警最小规则集：样例注入、dry-run、事件 resourceKey、审计与诊断 Job。 */
import { evaluate, DEFAULT_RULES } from '../server/lib/alerts.js';

const store = new Map();
const audits = [];
const jobs = [];
const ctx = {
  store: {
    get: (k) => store.get(k) || (k === 'alerts' ? { rules: {}, events: [] } : {}),
    set: (k, v) => store.set(k, v),
  },
  audit: (action, message, extra) => { audits.push({ action, message, extra }); return { id: 'a' + audits.length, at: Date.now(), action, target: extra?.target || '' }; },
  events: { publish: () => {} },
  jobs: { run: (spec) => { jobs.push(spec); return { id: 'job_alert_' + jobs.length }; } },
};
store.set('alerts', { rules: null, events: [] });

let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };

const sample = {
  metrics: {
    cpu: { pct: 10 }, mem: { pct: 20, used: 1, swapPct: 91.5, swapUsed: 1, swapTotal: 2 },
    load: { one: 0.1 }, net: [{ name: 'eth0', drops: 5000 }],
  },
  netDrops: { eth0: 5000 },
  guardDeny: 123,
  images: 300,
  tasks: [{ id: 't1', name: '备份任务', enabled: true, lastStatus: 'success', lastRun: Date.now() - 200 * 3600000 }],
};

const dry = await evaluate(ctx, {
  dryRun: true, force: true, sample,
  // dryRun 使用 alerts.rules，先写入低阈值
});
// 默认阈值下 swap 91.5/80、图片 300/200、任务 200h/168h、guard 123/50、drops 5000/500 命中。
(dry.hits.some((x) => x.key === 'swap') ? ok : bad)('swap 规则命中', String(dry.hits.length));
(dry.hits.some((x) => x.key === 'guard:deny' && x.resourceKey === 'guard:deny') ? ok : bad)('guard deny 突增 + resourceKey');
(dry.hits.some((x) => x.key === 'docker:images') ? ok : bad)('镜像容量规则命中');
(dry.hits.some((x) => x.key === 'net:eth0:drops' && x.resourceKey === 'net:eth0:drops') ? ok : bad)('网卡 drops 增量 + resourceKey');
(dry.hits.some((x) => x.key === 'task:t1' && x.resourceKey === 'task:t1') ? ok : bad)('任务长期未执行 + resourceKey');
(dry.hits.length >= 5 ? ok : bad)('最小规则集一次命中 ≥5 项', String(dry.hits.length));
(jobs.length === 0 && audits.length === 0 ? ok : bad)('dry-run 不落事件/审计/Job');

const real = await evaluate(ctx, { force: true, sample });
const alerts = store.get('alerts');
const events = alerts.events || [];
(events.length === dry.hits.length ? ok : bad)('执行后事件数等于命中数', `${events.length}/${dry.hits.length}`);
(events.every((e) => e.resourceKey && e.diagJobId) ? ok : bad)('事件均带 resourceKey 与 diagJobId');
(events.every((e) => e.state === 'open' && e.threshold !== undefined && e.peak !== undefined) ? ok : bad)('事件带 open 状态、阈值与峰值');
(audits.some((a) => a.action === '告警触发') ? ok : bad)('告警写入审计');
(jobs.every((j) => j.type === 'alert.diagnose' && j.resourceKey.startsWith('alert:')) ? ok : bad)('告警生成诊断 Job');
(alerts.configured !== true ? ok : bad)('默认规则不冒充已配置', `configured=${alerts.configured}`);

const low = {
  metrics: { cpu: { pct: 1 }, mem: { pct: 2, used: 1, swapPct: 1, swapUsed: 0, swapTotal: 2 }, load: { one: 0.1 }, net: [{ name: 'eth0', drops: 0 }] },
  netDrops: { eth0: 0 }, guardDeny: 0, images: 0,
  tasks: [{ id: 't1', name: '备份任务', enabled: true, lastStatus: 'success', lastRun: Date.now() - 3600000 }],
};
const resolvedRun = await evaluate(ctx, { force: true, sample: low });
const after = store.get('alerts');
(after.events.every((e) => e.state === 'resolved' && e.resolvedAt) ? ok : bad)('低于回差阈值自动恢复', `resolved=${resolvedRun.resolved.length}`);
(resolvedRun.resolved.length === events.length ? ok : bad)('恢复数量与未恢复事件一致', `${resolvedRun.resolved.length}/${events.length}`);

// 从未执行过的任务不能被当成“资源消失”在同一轮恢复。
const never = { ...low, tasks: [{ id: 't2', name: '从未执行', enabled: true, lastStatus: 'success' }] };
await evaluate(ctx, { force: true, sample: never });
const neverOpen = (store.get('alerts').events || []).find((e) => e.key === 'task:t2');
await evaluate(ctx, { force: true, sample: never });
const neverAgain = (store.get('alerts').events || []).find((e) => e.key === 'task:t2');
(neverOpen?.state === 'open' && neverAgain?.state === 'open' ? ok : bad)('从未执行任务保持 open 而非误恢复', `state=${neverAgain?.state}`);

console.log(`\n[accept-alerts] ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
