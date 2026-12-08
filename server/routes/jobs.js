/** 任务中心：/api/jobs 列表、详情、日志、取消、重试、清历史。 */
import crypto from 'node:crypto';
export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/jobs',
      handler: async (req, res, _p, { qs }) => {
        const list = ctx.jobs.list({
          state: qs.get('state') || '',
          type: qs.get('type') || '',
          limit: qs.get('limit') || 200,
        });
        const safe = list.map(({ runner, ...j }) => j);
        const data = { list: safe, running: ctx.jobs.activeCount(), queued: ctx.jobs.queuedCount() };
        const etag = 'W/"' + crypto.createHash('sha1').update(JSON.stringify(data)).digest('hex').slice(0, 32) + '"';
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
        const inm = String(req.headers['if-none-match'] || '').split(',').map((x) => x.trim());
        if (inm.includes(etag) || inm.includes('*')) {
          res.statusCode = 304;
          res.end();
          return;
        }
        ctx.json(res, { ok: true, data });
      },
    },
    {
      method: 'POST',
      path: '/api/jobs',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const duration = Math.min(Math.max(Number(body.durationMs) || 5000, 100), 10 * 60 * 1000);
        const job = ctx.jobs.run({
          type: body.type || 'demo',
          title: body.title || '测试长任务',
          resourceKey: body.resourceKey || '',
          idemKey: body.idemKey || '',
          timeoutMs: body.timeoutMs || duration + 60000,
          runner: ({ signal, progress }) => new Promise((resolve, reject) => {
            const started = Date.now();
            const timer = setInterval(() => {
              const pct = Math.min(99, ((Date.now() - started) / duration) * 100);
              progress(Math.round(pct), 100, '%');
              if (Date.now() - started >= duration) {
                clearInterval(timer);
                resolve({ durationMs: duration });
              }
            }, 250);
            const onAbort = () => { clearInterval(timer); reject(Object.assign(new Error('任务已取消'), { code: 'EJOBCANCELED' })); };
            signal.addEventListener('abort', onAbort, { once: true });
            timer.unref?.();
          }),
        });
        ctx.json(res, { ok: true, data: { job } });
      },
    },
    {
      method: 'GET',
      path: '/api/jobs/:id',
      handler: async (req, res, p) => {
        const job = ctx.jobs.get(p.id);
        if (!job) throw ctx.fail('ENOTFOUND', '任务不存在', '刷新任务列表');
        const { runner, ...safe } = job;
        ctx.json(res, { ok: true, data: { job: safe, logTail: ctx.jobs.log(p.id, 200) } });
      },
    },
    {
      method: 'POST',
      path: '/api/jobs/:id/cancel',
      handler: async (req, res, p, { session }) => {
        const job = ctx.jobs.cancel(p.id);
        if (!job) throw ctx.fail('ENOTFOUND', '任务不存在', '刷新任务列表');
        ctx.audit('取消任务', job.title, { target: job.id, who: session?.user, danger: true });
        ctx.json(res, { ok: true, data: { job } });
      },
    },
    {
      method: 'POST',
      path: '/api/jobs/:id/retry',
      handler: async (req, res, p, { session }) => {
        const job = ctx.jobs.retry(p.id);
        if (!job) throw ctx.fail('ENOTFOUND', '任务不可重试', '确认任务仍在内存中');
        ctx.audit('重试任务', job.title, { target: job.id, who: session?.user });
        ctx.json(res, { ok: true, data: { job } });
      },
    },
    {
      method: 'GET',
      path: '/api/jobs/:id/log',
      handler: async (req, res, p, { qs }) => {
        const job = ctx.jobs.get(p.id);
        if (!job) throw ctx.fail('ENOTFOUND', '任务不存在', '刷新任务列表');
        if (qs.get('since') !== null && qs.get('download') !== '1') {
          const inc = ctx.jobs.logSince(p.id, Math.max(0, Number(qs.get('since') || 0)));
          ctx.json(res, { ok: true, data: inc });
          return;
        }
        const text = ctx.jobs.log(p.id, qs.get('tail') || 200);
        if (qs.get('download') === '1') {
          ctx.text(res, text, 200, 'text/plain; charset=utf-8');
          return;
        }
        ctx.json(res, { ok: true, data: { log: text } });
      },
    },
    {
      method: 'DELETE',
      path: '/api/jobs/history',
      handler: async (req, res, _p, { qs, session }) => {
        const n = ctx.jobs.clearHistory(qs.get('before') || '');
        ctx.audit('清理任务历史', `删除 ${n} 条终态任务`, { target: 'jobs.history', who: session?.user, danger: true, before: { count: n } });
        ctx.json(res, { ok: true, data: { removed: n } });
      },
    },
  ];
}
