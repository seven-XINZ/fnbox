import crypto from 'node:crypto';
import { parseCron, nextRun, describe, runTask } from '../lib/scheduler.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/tasks',
      handler: async (req, res) => {
        const tasks = (ctx.store.get('tasks') || []).map((t) => ({
          ...t,
          describe: (() => { try { return describe(t.expr); } catch { return '无效表达式'; } })(),
        }));
        ctx.json(res, { ok: true, tasks, now: Date.now() });
      },
    },
    {
      method: 'POST',
      path: '/api/tasks',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const expr = String(body.expr || '0 3 * * *').trim();
        try {
          parseCron(expr);
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: 400 });
        }
        const command = String(body.command || '').trim();
        if (!command) throw Object.assign(new Error('请填写要执行的命令'), { status: 400 });
        if (command.length > 2000) throw Object.assign(new Error('命令过长'), { status: 400 });
        const task = {
          id: crypto.randomBytes(5).toString('hex'),
          name: String(body.name || '').trim() || command.slice(0, 30),
          expr,
          command,
          enabled: body.enabled !== false,
          createdAt: Date.now(),
          nextAt: nextRun(expr),
          lastStatus: null,
          lastRun: null,
        };
        const tasks = ctx.store.get('tasks') || [];
        tasks.push(task);
        ctx.store.set('tasks', tasks);
        ctx.audit('新建计划任务', task.name);
        ctx.json(res, { ok: true, task });
      },
    },
    {
      method: 'PATCH',
      path: '/api/tasks/:id',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const tasks = ctx.store.get('tasks') || [];
        const t = tasks.find((x) => x.id === p.id);
        if (!t) throw Object.assign(new Error('任务不存在'), { status: 404 });
        if (body.expr !== undefined) {
          parseCron(String(body.expr));
          t.expr = String(body.expr);
        }
        if (body.name !== undefined) t.name = String(body.name).slice(0, 80);
        if (body.command !== undefined) t.command = String(body.command).slice(0, 2000);
        if (body.enabled !== undefined) t.enabled = !!body.enabled;
        t.nextAt = t.enabled ? nextRun(t.expr) : null;
        ctx.store.set('tasks', tasks);
        ctx.json(res, { ok: true, task: t });
      },
    },
    {
      method: 'DELETE',
      path: '/api/tasks/:id',
      handler: async (req, res, p) => {
        const tasks = (ctx.store.get('tasks') || []).filter((x) => x.id !== p.id);
        ctx.store.set('tasks', tasks);
        ctx.audit('删除计划任务', p.id);
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'POST',
      path: '/api/tasks/:id/run',
      handler: async (req, res, p) => {
        const tasks = ctx.store.get('tasks') || [];
        const t = tasks.find((x) => x.id === p.id);
        if (!t) throw Object.assign(new Error('任务不存在'), { status: 404 });
        runTask(ctx, t);
        ctx.json(res, { ok: true, started: true });
      },
    },
  ];
}
