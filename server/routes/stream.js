import os from 'node:os';

/** 唯一实时通道：SSE 推送 dashboard/metrics/change/job，前端不做整页刷新。 */
export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/stream',
      handler: async (req, res, _p, { qs }) => {
        res.setHeader('X-Accel-Buffering', 'no');
        const sse = ctx.sse(res);
        const topics = String(qs.get('topics') || '').split(',').filter(Boolean);
        const sub = ctx.events.subscribe(sse, { topics });
        sse.send('hello', { version: ctx.version, pid: process.pid, host: os.hostname(), at: Date.now() });
        try { sse.send('dashboard', await ctx.dashboard(null)); } catch (e) { sse.send('error', { message: e.message }); }
        const close = () => { clearInterval(timer); sub.off(); };
        const timer = setInterval(() => { try { ctx.events.heartbeat(); } catch {} }, 15000);
        timer.unref?.();
        req.on('close', close);
        req.on('aborted', close);
      },
    },
  ];
}
