import { navFor, navMeta } from '../core/perms.js';
import { summary } from '../lib/caps.js';
import { listProcedures } from '../lib/procedure/registry.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/capabilities',
      perm: 'dashboard.read',
      handler: async (req, res) => {
        const caps = await ctx.caps();
        const items = summary(caps);
        ctx.json(res, { ok: true, at: Date.now(), items, caps });
      },
    },
    {
      method: 'GET',
      path: '/api/procedures',
      perm: 'dashboard.read',
      handler: async (req, res) => {
        const procedures = listProcedures();
        ctx.json(res, { ok: true, count: procedures.length, procedures });
      },
    },
    {
      method: 'GET',
      path: '/api/nav',
      perm: 'dashboard.read',
      handler: async (req, res, _p, { session }) => {
        const role = session ? session.role : 'admin';
        ctx.json(res, { ok: true, role, pages: navMeta(), nav: navFor(role) });
      },
    },
  ];
}
