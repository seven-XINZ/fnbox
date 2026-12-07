import { scheduleDiagnostics } from '../lib/alerts-diagnostics.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/alerts',
      handler: async (req, res) => {
        const alerts = ctx.store.get('alerts');
        ctx.json(res, {
          ok: true,
          rules: alerts.rules,
          events: alerts.events || [],
          unread: (alerts.events || []).filter((e) => !e.read).length,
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
        for (const k of ['cpu', 'mem', 'disk', 'temp', 'load']) {
          if (body[k] !== undefined) {
            const v = Number(body[k]);
            if (!Number.isFinite(v) || v < 0 || v > 200) throw Object.assign(new Error('阈值无效'), { status: 400 });
            rules[k] = v;
          }
        }
        alerts.rules = rules;
        ctx.store.set('alerts', alerts);
        ctx.audit('更新告警阈值', JSON.stringify(rules));
        ctx.json(res, { ok: true, rules });
      },
    },
    {
      method: 'POST',
      path: '/api/alerts/read',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const alerts = ctx.store.get('alerts');
        const events = alerts.events || [];
        if (body.id) {
          const e = events.find((x) => x.id === body.id);
          if (e) e.read = true;
        } else {
          for (const e of events) e.read = true;
        }
        ctx.store.set('alerts', alerts);
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'POST',
      path: '/api/alerts/clear',
      handler: async (req, res) => {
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
          level: 'info',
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
  ];
}
