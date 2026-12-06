/** 审计查询与 JSONL 导出；append-only，不提供删除。 */
import * as audit from '../core/audit.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/audit',
      handler: async (req, res, _p, { qs }) => {
        const list = audit.query({
          action: qs.get('action') || '',
          who: qs.get('who') || '',
          danger: qs.get('danger') || '',
          from: qs.get('from') || '',
          to: qs.get('to') || '',
          q: qs.get('q') || '',
          limit: qs.get('limit') || 200,
        });
        ctx.json(res, { ok: true, data: { list, days: audit.days() } });
      },
    },
    {
      method: 'GET',
      path: '/api/audit/export',
      handler: async (req, res, _p, { qs }) => {
        const day = qs.get('date') || new Date().toISOString().slice(0, 10);
        const text = audit.days().includes(day) ? audit.exportTelemetry(day) : '';
        res.writeHead(200, {
          'Content-Type': 'application/x-jsonlines; charset=utf-8',
          'Content-Disposition': `attachment; filename="fnbox-audit-${day}.jsonl"`,
          'Cache-Control': 'no-store',
        });
        res.end(text);
      },
    },
  ];
}
