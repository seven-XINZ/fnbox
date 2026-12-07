/** 受控终端 HTTP/SSE：仅 admin；所有输入与开关写审计。 */
import * as terminal from '../lib/terminal.js';

function fail(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/terminal',
      perm: 'terminal.read',
      handler: async (req, res, _p, { session }) => {
        ctx.json(res, { ok: true, data: { sessions: terminal.list(session), shell: 'bash/sh', note: '仅 admin；固定 shell，不接受任意命令参数。' } });
      },
    },
    {
      method: 'POST',
      path: '/api/terminal',
      perm: 'terminal.write',
      handler: async (req, res, _p, { session }) => {
        ctx.json(res, { ok: true, data: terminal.create(ctx, session) });
      },
    },
    {
      method: 'GET',
      path: '/api/terminal/poll',
      perm: 'terminal.read',
      handler: async (req, res, _p, { qs }) => {
        const id = String(qs.get('session') || '');
        if (!id) throw fail('缺少 session', 400, 'EINVAL');
        ctx.json(res, { ok: true, data: terminal.poll(id, qs.get('after') || 0, qs.get('limit') || 200) });
      },
    },
    {
      method: 'GET',
      path: '/api/terminal/stream',
      perm: 'terminal.read',
      handler: async (req, res, _p, { qs }) => {
        const id = String(qs.get('session') || '');
        if (!id) throw fail('缺少 session', 400, 'EINVAL');
        terminal.get(id);
        const sse = ctx.sse(res);
        const detach = terminal.attach(id, sse, qs.get('after') || 0);
        const timer = setInterval(() => { try { sse.send('ping', { at: Date.now() }); } catch {} }, 15000);
        timer.unref?.();
        const close = () => { clearInterval(timer); detach(); };
        req.on('close', close);
        req.on('aborted', close);
      },
    },
    {
      method: 'POST',
      path: '/api/terminal/input',
      perm: 'terminal.write',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        ctx.json(res, { ok: true, data: terminal.input(ctx, session, body.session, body.data) });
      },
    },
    {
      method: 'POST',
      path: '/api/terminal/close',
      perm: 'terminal.write',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        ctx.json(res, { ok: true, data: terminal.close(ctx, session, body.session, String(body.reason || 'user')) });
      },
    },
  ];
}
