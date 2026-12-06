import { onePanelInfo, onePanelAction, onePanelImpact } from '../lib/onepanel.js';
import { rootStatus } from '../lib/rootauth.js';

/**
 * 1Panel 只作为独立实例管理：
 * - 启停/重启通过受控 root 授权执行 `1pctl`；
 * - 卸载只调用 `1pctl uninstall`，要求二次确认词，绝不走 Docker 清理或删除其它应用；
 * - 不提供“一键安装 1Panel”的自动脚本，避免未经确认改动系统。
 */
export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/onepanel',
      handler: async (req, res) => {
        const host = String(req.headers.host || '').split(':')[0] || ctx.hostname();
        const info = await onePanelInfo(host, ctx);
        ctx.json(res, { ok: true, ...info, rootAuth: rootStatus(ctx.etcDir) });
      },
    },
    {
      method: 'GET',
      path: '/api/onepanel/impact',
      handler: async (req, res) => {
        const r = await onePanelImpact(ctx);
        ctx.json(res, r);
      },
    },
    {
      method: 'POST',
      path: '/api/onepanel/action',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const host = String(req.headers.host || '').split(':')[0] || ctx.hostname();
        const r = await onePanelAction(ctx, body.action, { confirm: body.confirm, host });
        ctx.json(res, r);
      },
    },
  ];
}
