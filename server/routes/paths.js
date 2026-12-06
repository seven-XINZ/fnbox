import { candidates, validateInstallPath, sameFs } from '../lib/pathcatalog.js';
import { isGuarded } from './files.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/paths/candidates',
      handler: async (req, res, _p, { qs }) => {
        const tplId = String(qs.get('tpl') || '');
        const r = await candidates(ctx, tplId);
        ctx.json(res, { ok: true, data: r, ...r });
      },
    },
    {
      method: 'POST',
      path: '/api/paths/validate',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const roots = ctx.roots();
        const rootMode = process.getuid?.() === 0;
        const check = validateInstallPath(body.path, roots, {
          rootMode,
          isGuarded,
          allowGuarded: false,
        });
        if (!check.ok) {
          const guarded = check.reason.includes('系统保护');
          ctx.json(res, { ok: false, error: check.reason, code: guarded ? 'EGUARDED' : 'EPATH' }, guarded ? 403 : 400);
          return;
        }
        const download = String(body.downloadPath || '');
        const crossFs = download ? !sameFs(check.path, download) : false;
        ctx.json(res, { ok: true, ...check, crossFs, warning: crossFs ? 'qB/MP 硬链接失效，将走跨盘复制' : '' });
      },
    },
  ];
}
