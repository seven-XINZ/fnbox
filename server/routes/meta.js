import { navFor, navMeta } from '../core/perms.js';
import { summary } from '../lib/caps.js';
import { listProcedures, destructiveRoutes } from '../lib/procedure/registry.js';

function authMatrix(ctx) {
  const fnos = ctx.fnos?.status?.() || {};
  const local = !!ctx.authEnabled?.();
  return [
    { loginMethod: 'desktopSso', enabled: !!fnos.authAvailable, roles: ['admin', 'operator', 'viewer'], apiPrefixes: ['/api/v1/*', '/api/*'], requiresConfirm: true },
    { loginMethod: 'nasBrowser', enabled: !!fnos.authAvailable, roles: ['admin', 'operator', 'viewer'], apiPrefixes: ['/api/v1/*', '/api/*'], requiresConfirm: true },
    { loginMethod: 'nasPassword', enabled: !!fnos.authAvailable, roles: ['admin', 'operator', 'viewer'], apiPrefixes: ['/api/v1/*', '/api/*'], requiresConfirm: true },
    { loginMethod: 'localAccount', enabled: local, roles: ['admin', 'operator', 'viewer'], apiPrefixes: ['/api/v1/*', '/api/*'], requiresConfirm: true },
  ];
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/capabilities',
      perm: 'dashboard.read',
      handler: async (req, res, _p, { session }) => {
        const caps = await ctx.caps();
        const items = summary(caps);
        ctx.json(res, {
          ok: true,
          at: Date.now(),
          items,
          caps,
          root: !!caps.root,
          authMatrix: authMatrix(ctx),
          session: session ? { fingerprint: session.fingerprint || '', role: session.role || '', source: session.source || '' } : null,
        });
      },
    },
    {
      method: 'GET',
      path: '/api/procedures',
      perm: 'dashboard.read',
      handler: async (req, res) => {
        const procedures = listProcedures();
        ctx.json(res, {
          ok: true,
          count: procedures.length,
          planKinds: procedures.filter((p) => (p.mode || 'plan') === 'plan').length,
          confirmKinds: procedures.filter((p) => p.mode === 'confirm').length,
          legacyKinds: procedures.filter((p) => p.mode === 'legacy').length,
          previewRequired: procedures.filter((p) => p.previewRequired).length,
          procedures,
          routes: destructiveRoutes(),
        });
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
