import { navFor, navMeta } from '../core/perms.js';
import { summary } from '../lib/caps.js';
import { listProcedures, destructiveRoutes } from '../lib/procedure/registry.js';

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
        ctx.json(res, { ok: true, count: procedures.length, planKinds: procedures.filter((p) => p.mode !== 'confirm').length, confirmKinds: procedures.filter((p) => p.mode === 'confirm').length, procedures, routes: destructiveRoutes() });
      },
    },
    {
      method: 'GET',
      path: '/api/nav',
      perm: 'dashboard.read',
      handler: async (req, res, _p, { session }) => {
        const role = session ? session.role : 'admin';
        ctx.json(res, { ok: true, role, pages: navMeta(), nav: navFor(role), mobile: { breakpoint: 640, minTouchTarget: 44, tableMode: 'cards', viewport: '390x844' } });
      },
    },
  ];
}
