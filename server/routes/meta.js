import { navFor, navMeta } from '../core/perms.js';
import { summary } from '../lib/caps.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/capabilities',
      perm: 'dashboard.read',
      handler: async (req, res) => {
        const caps = await ctx.caps();
        const items = summary(caps);
        items.push({ key: 'compose', label: 'Docker Compose', ok: !!caps.dockerCompose, detail: caps.dockerCompose ? '可用' : '未检测到' });
        items.push({ key: 'root', label: 'root', ok: !!caps.root, detail: caps.root ? '已以 root 运行' : '非 root 运行' });
        items.push({ key: 'mapGeo', label: '归属地库', ok: null, detail: '按地图页按需探测' });
        items.push({ key: 'openresty', label: 'OpenResty', ok: null, detail: '按站点页按需探测' });
        ctx.json(res, { ok: true, at: Date.now(), items, caps });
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
