import { scheduleDiagnostics } from '../lib/alerts-diagnostics.js';
import { DEFAULT_RULES, RULE_KEYS, NOTIFY_LEVELS, NOTIFY_SOURCES, evaluate, configuredOf, rulesOf } from '../lib/alerts.js';

export default function routes(ctx) {
  const acknowledge = async (ctx, req, res) => {
    let body = {};
    try { body = await ctx.readJson(req); } catch { body = {}; }
    const alerts = ctx.store.get('alerts');
    const events = alerts.events || [];
    const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(Boolean) : body.id ? [String(body.id)] : [];
    if (!ids.length && body.all !== true) throw Object.assign(new Error('需提供 id、ids 或 all:true'), { status: 400, code: 'EBADACK' });
    let changed = 0;
    for (const e of events) {
      if (!e.read && (ids.length ? ids.includes(e.id) : true)) { e.read = true; changed++; }
    }
    ctx.store.set('alerts', alerts);
    if (changed) ctx.audit('告警已读', ids.length ? ids.slice(0, 20).join(',') : `全部 ${changed} 条`, { count: changed, root: false });
    ctx.json(res, { ok: true, read: true, changed, unread: events.filter((e) => !e.read && e.state !== 'resolved').length, unreadAll: events.filter((e) => !e.read).length });
  };
  return [
    {
      method: 'GET',
      path: '/api/alerts',
      handler: async (req, res, _p, { qs }) => {
        const alerts = ctx.store.get('alerts');
        const all = alerts.events || [];
        const state = String(qs.get('state') || '').trim();
        const events = state === 'open' ? all.filter((e) => e.state !== 'resolved') : state === 'resolved' ? all.filter((e) => e.state === 'resolved') : all;
        ctx.json(res, {
          ok: true,
          rules: rulesOf(ctx),
          defaults: DEFAULT_RULES,
          configured: configuredOf(ctx),
          ruleKeys: RULE_KEYS,
          events,
          total: all.length,
          open: all.filter((e) => e.state !== 'resolved').length,
          resolved: all.filter((e) => e.state === 'resolved').length,
          unread: all.filter((e) => !e.read && e.state !== 'resolved').length,
          unreadAll: all.filter((e) => !e.read).length,
          lastEvaluatedAt: alerts.lastEvaluatedAt || null,
          lastHits: alerts.lastHits ?? null,
          lastResolvedAt: alerts.lastResolvedAt || null,
        });
      },
    },
    {
      method: 'POST',
      path: '/api/alerts/rules',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const alerts = ctx.store.get('alerts');
        const rules = { ...alerts.rules };
        const allowed = RULE_KEYS;
        for (const k of allowed) {
          if (body[k] === undefined) continue;
          const v = Number(body[k]);
          const max = k === 'taskStaleHours' ? 8760 : k === 'images' ? 10000 : k === 'dropsDelta' || k === 'guardDelta' ? 100000 : 200;
          if (!Number.isFinite(v) || v < 0 || v > max) throw Object.assign(new Error(`阈值无效：${k}`), { status: 400 });
          rules[k] = v;
        }
        alerts.rules = rules;
        alerts.configured = true;
        ctx.store.set('alerts', alerts);
        ctx.audit('更新告警阈值', JSON.stringify(rules));
        ctx.json(res, { ok: true, rules: rulesOf(ctx), configured: true });
      },
    },
    {
      method: 'POST',
      path: '/api/alerts/preview',
      handler: async (req, res) => {
        let body = {};
        try { body = await ctx.readJson(req); } catch { body = {}; }
        const overrides = {};
        for (const k of RULE_KEYS) {
          if (body.rules && body.rules[k] !== undefined) overrides[k] = Number(body.rules[k]);
        }
        const alerts = ctx.store.get('alerts');
        const prev = alerts.rules;
        if (Object.keys(overrides).length) alerts.rules = { ...prev, ...overrides };
        try {
          const result = await evaluate(ctx, { dryRun: true, sample: body.sample, force: true });
          ctx.json(res, { ok: true, dryRun: true, wouldFire: result.hits, rules: result.rules, sampleUsed: !!body.sample });
        } finally {
          alerts.rules = prev;
          ctx.store.set('alerts', alerts);
        }
      },
    },
    {
      method: 'POST',
      path: '/api/alerts/evaluate',
      handler: async (req, res) => {
        let body = {};
        try { body = await ctx.readJson(req); } catch { body = {}; }
        const result = await evaluate(ctx, { force: !!body.force, sample: body.sample });
        ctx.json(res, { ok: true, fire: result.hits, resolved: result.resolved, rules: result.rules, at: result.at });
      },
    },
    {
      method: 'POST',
      path: '/api/alerts/read',
      handler: (req, res) => acknowledge(ctx, req, res),
    },
    {
      method: 'POST',
      path: '/api/alerts/ack',
      handler: (req, res) => acknowledge(ctx, req, res),
    },
    {
      method: 'POST',
      path: '/api/alerts/clear',
      handler: async (req, res) => {
        let body = {};
        try { body = await ctx.readJson(req); } catch {}
        if (String(body.confirm || '') !== 'CLEAR_ALERTS') throw Object.assign(new Error('清空告警需要确认词 CLEAR_ALERTS'), { status: 400, code: 'EPERM' });
        const alerts = ctx.store.get('alerts');
        alerts.events = [];
        ctx.store.set('alerts', alerts);
        ctx.audit('清空告警', '');
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'POST',
      path: '/api/alerts/test',
      handler: async (req, res) => {
        let body = {};
        try { body = await ctx.readJson(req); } catch { body = {}; }
        const alerts = ctx.store.get('alerts');
        alerts.events = alerts.events || [];
        const ev = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          key: 'test',
          family: 'test',
          level: 'info',
          state: 'open',
          openedAt: Date.now(),
          windowSec: 600,
          message: '这是一条测试告警，用于验证通知链路',
          at: Date.now(),
          read: false,
          diagnostics: 'pending',
          diagCode: String(body.code || 'accept').slice(0, 120),
        };
        alerts.events.unshift(ev);
        ctx.store.set('alerts', alerts);
        scheduleDiagnostics(ctx, ev.id, ev.diagCode);
        ctx.json(res, { ok: true, event: { ...ev } });
      },
    },
    {
      method: 'GET', path: '/api/alerts/notify',
      handler: async (req, res) => {
        const n = (ctx.store.get('settings') || {}).notify || {};
        ctx.json(res, { ok: true, notify: { webhook: n.webhook || '', onAlert: n.onAlert !== false, quietFrom: n.quietFrom || '', quietTo: n.quietTo || '', levels: Array.isArray(n.levels) && n.levels.length ? n.levels : [...NOTIFY_LEVELS], sources: Array.isArray(n.sources) ? n.sources : [] }, levels: [...NOTIFY_LEVELS], sources: [...NOTIFY_SOURCES] });
      },
    },
    {
      method: 'POST', path: '/api/alerts/notify', perm: 'alerts.rule.write',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const webhook = String(body.webhook || '').trim();
        if (webhook && !/^https?:\/\/[^\s]+$/i.test(webhook)) throw Object.assign(new Error('Webhook 必须是 http/https 地址'), { status: 400, code: 'EHOOK' });
        const hhmm = (v) => {
          const x = String(v || '').trim();
          if (!x) return '';
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(x)) throw Object.assign(new Error('静默时段必须是 HH:MM'), { status: 400, code: 'EQUIET' });
          return x;
        };
        const quietFrom = hhmm(body.quietFrom);
        const quietTo = hhmm(body.quietTo);
        if (!!quietFrom !== !!quietTo) throw Object.assign(new Error('静默开始与结束需同时填写'), { status: 400, code: 'EQUIET' });
        const levels = (Array.isArray(body.levels) ? body.levels : []).map(String).filter((x) => NOTIFY_LEVELS.includes(x));
        if (!levels.length) throw Object.assign(new Error('至少选择一个通知级别'), { status: 400, code: 'ELEVEL' });
        const sources = (Array.isArray(body.sources) ? body.sources : []).map(String).filter(Boolean);
        if (!sources.length) throw Object.assign(new Error('至少选择一个通知来源'), { status: 400, code: 'ESOURCE' });
        const badSource = sources.find((x) => !NOTIFY_SOURCES.includes(x));
        if (badSource) throw Object.assign(new Error(`未知通知来源：${badSource}`), { status: 400, code: 'ESOURCE' });
        const settings = ctx.store.get('settings') || {};
        const before = { ...(settings.notify || {}) };
        settings.notify = { ...(settings.notify || {}), webhook, onAlert: body.onAlert !== false, quietFrom, quietTo, levels, sources };
        ctx.store.set('settings', settings);
        ctx.audit('更新通知路由', `${webhook ? new URL(webhook).host : '未配置'} · ${settings.notify.onAlert ? '开启' : '关闭'} · 级别 ${levels.join('/')} · 来源 ${sources.join('/')}${quietFrom ? ` · 静默 ${quietFrom}-${quietTo}` : ''}`, { who: session?.user, before, after: settings.notify });
        ctx.json(res, { ok: true, notify: settings.notify });
      },
    },
  ];
}
