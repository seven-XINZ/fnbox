import os from 'node:os';

/**
 * 唯一实时通道：SSE。
 * 新入口 /api/events/stream?topics=，兼容旧 /api/stream；断线按 Last-Event-ID 补发。
 */
function handler(ctx) {
  return async (req, res, _p, { qs }) => {
    if (!ctx.events.canSubscribe()) throw Object.assign(new Error('SSE 订阅已达上限，请关闭旧页面后重试'), { status: 429, code: 'ESTREAMCAP' });
    res.setHeader('X-Accel-Buffering', 'no');
    const sse = ctx.sse(res);
    const topics = String(qs.get('topics') || '').split(',').filter(Boolean);
    const lastId = String(req.headers['last-event-id'] || qs.get('lastEventId') || '');
    const sub = ctx.events.subscribe(sse, { topics });
    sse.send('hello', { version: ctx.version, pid: process.pid, host: os.hostname(), at: Date.now(), topics, lastId: lastId || null });
    if (lastId) {
      for (const ev of ctx.events.since(lastId, topics)) sse.send(ev.type, ev.payload, ev.id);
    }
    try { sse.send('dashboard', await ctx.dashboard(null)); } catch (e) { sse.send('error', { message: e.message }); }
    const timer = setInterval(() => {
      try { sse.send('ping', { at: Date.now() }); } catch {}
    }, 15000);
    timer.unref?.();
    const close = () => { clearInterval(timer); sub.off(); };
    req.on('close', close);
    req.on('aborted', close);
  };
}

export default function routes(ctx) {
  return [
    { method: 'GET', path: '/api/events/stream', handler: handler(ctx) },
    { method: 'GET', path: '/api/stream', handler: handler(ctx) },
  ];
}
