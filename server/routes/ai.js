/** AI 管家：多模型配置、加密 Key、接管开关与只读对话。 */
import * as ai from '../lib/ai.js';
import { listPlans, discardPlan, getPlan } from '../lib/procedure.js';
import { listProcedures } from '../lib/procedure/registry.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/ai/status',
      perm: 'ai.read',
      handler: async (req, res) => { ctx.json(res, { ok: true, data: ai.status(ctx) }); },
    },
    {
      method: 'POST',
      path: '/api/ai/providers',
      perm: 'ai.write',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const p = ai.add(ctx, body);
        ctx.audit('新增 AI 模型', `${p.name} · ${p.model} · ${p.baseUrl}`, { who: session?.user || 'ai', actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai'), target: p.id });
        ctx.json(res, { ok: true, data: p });
      },
    },
    {
      method: 'PUT',
      path: '/api/ai/providers/:id',
      perm: 'ai.write',
      handler: async (req, res, p, { session }) => {
        const body = await ctx.readJson(req);
        const out = ai.update(ctx, p.id, body);
        ctx.audit('更新 AI 模型', `${out.name} · ${out.model}`, { who: session?.user || 'ai', actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai'), target: out.id });
        ctx.json(res, { ok: true, data: out });
      },
    },
    {
      method: 'POST',
      path: '/api/ai/providers/:id/reveal',
      perm: 'ai.write',
      handler: async (req, res, p, { session }) => {
        const out = ai.reveal(ctx, p.id);
        ctx.audit('查看 AI 模型 Key', `${out.name} · ${out.model}`, { who: session?.user || 'ai', actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai'), target: out.id, danger: true });
        res.setHeader('Cache-Control', 'no-store');
        ctx.json(res, { ok: true, data: out });
      },
    },
    {
      method: 'DELETE',
      path: '/api/ai/providers/:id',
      perm: 'ai.write',
      handler: async (req, res, p, { session }) => {
        const body = await ctx.readJson(req).catch(() => ({}));
        const out = ai.remove(ctx, p.id, body.confirm);
        ctx.audit('删除 AI 模型', p.id, { who: session?.user || 'ai', actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai'), target: p.id, danger: true });
        ctx.json(res, { ok: true, data: out });
      },
    },
    {
      method: 'POST',
      path: '/api/ai/providers/:id/test',
      perm: 'ai.write',
      handler: async (req, res, p) => {
        ctx.json(res, { ok: true, data: await ai.test(ctx, p.id) });
      },
    },
    {
      method: 'POST',
      path: '/api/ai/settings',
      perm: 'ai.write',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const out = ai.settings(ctx, body);
        ctx.audit('更新 AI 管家设置', `接管=${out.settings.takeover ? '开' : '关'} · 默认=${out.settings.defaultProviderId || '无'}`, { who: session?.user || 'ai', actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'ai'), after: out.settings });
        ctx.json(res, { ok: true, data: out });
      },
    },
    {
      method: 'GET',
      path: '/api/ai/improvements',
      perm: 'ai.read',
      handler: async (req, res) => { ctx.json(res, { ok: true, data: ai.improvements(ctx) }); },
    },
    {
      method: 'DELETE',
      path: '/api/ai/improvements/batch/:batchId',
      perm: 'ai.write',
      handler: async (req, res, p, { session }) => {
        ctx.json(res, { ok: true, data: ai.removeImprovementBatch(ctx, p.batchId, session) });
      },
    },
    {
      method: 'DELETE',
      path: '/api/ai/improvements/:id',
      perm: 'ai.write',
      handler: async (req, res, p, { session }) => {
        ctx.json(res, { ok: true, data: ai.removeImprovement(ctx, p.id, session) });
      },
    },
    {
      method: 'GET',
      path: '/api/ai/improve/status',
      perm: 'ai.read',
      handler: async (req, res) => { ctx.json(res, { ok: true, data: ai.improveStatus(ctx) }); },
    },
    {
      method: 'POST',
      path: '/api/ai/improve',
      perm: 'ai.write',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req).catch(() => ({}));
        if (body.background === true) {
          ctx.json(res, { ok: true, data: ai.startImprove(ctx, session, 'manual') });
          return;
        }
        ctx.json(res, { ok: true, data: await ai.runImprove(ctx, session, 'manual') });
      },
    },
    {
      method: 'POST',
      path: '/api/ai/chat',
      perm: 'ai.read',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        ctx.json(res, { ok: true, data: await ai.chat(ctx, session, body) });
      },
    },
    {
      method: 'GET', path: '/api/ai/plans',
      handler: async (req, res) => {
        const plans = listPlans().filter((p) => !p.used);
        ctx.json(res, { ok: true, plans, registry: listProcedures(), at: Date.now() });
      },
    },
    {
      /* 在 AI 审批队列直接同意：用计划里保存的 apply 路由自调用执行一次。
         仍然只消费一次 planId，confirm 由服务端计划提供；执行路由会再次做 hash/状态校验。 */
      method: 'POST', path: '/api/ai/plans/:id/approve', perm: 'ai.write',
      handler: async (req, res, p, { session }) => {
        const plan = getPlan(p.id);
        if (!plan || plan.stale) throw Object.assign(new Error('计划不存在或已过期，请重新预演'), { status: 409, code: 'EPLAN' });
        if (!plan.apply?.path) throw Object.assign(new Error('该计划没有可执行的审批动作'), { status: 400, code: 'EPLAN' });
        const base = String(process.env.SS_BASE || '/app/fnbox').replace(/\/+$/, '');
        const port = Number(process.env.SS_PORT || 8621);
        const url = `http://127.0.0.1:${port}${base}${plan.apply.path}`;
        const payload = JSON.stringify({ ...(plan.apply.body || {}), planId: plan.id, confirm: plan.confirm || '' });
        const headers = { 'Content-Type': 'application/json' };
        if (req.headers.cookie) headers.Cookie = String(req.headers.cookie);
        if (session?.csrf) headers['x-csrf-token'] = session.csrf;
        let upstream;
        try {
          upstream = await fetch(url, { method: 'POST', headers, body: payload });
        } catch (e) {
          throw Object.assign(new Error('审批执行请求失败：' + e.message), { status: 502, code: 'EUPSTREAM' });
        }
        const data = await upstream.json().catch(() => ({}));
        if (!upstream.ok || data.ok === false) {
          throw Object.assign(new Error(data.error || data.message || '审批执行失败'), {
            status: upstream.status || 502,
            code: data.code || 'EAPPLY',
            planId: plan.id,
          });
        }
        ctx.audit('审批并执行 Procedure 计划', `${plan.kind} · ${plan.label || plan.target}`, { who: session?.user || '', planId: plan.id, danger: true });
        ctx.json(res, { ok: true, planId: plan.id, kind: plan.kind, label: plan.label || '', result: data });
      },
    },
    {
      method: 'DELETE', path: '/api/ai/plans/:id', perm: 'ai.write',
      handler: async (req, res, p, { session }) => {
        const ok = discardPlan(p.id);
        if (!ok) throw Object.assign(new Error('计划不存在或已过期'), { status: 404, code: 'EPLAN' });
        ctx.audit('拒绝 Procedure 计划', p.id, { who: session?.user, danger: false });
        ctx.json(res, { ok: true, discarded: true });
      },
    },
  ];
}
