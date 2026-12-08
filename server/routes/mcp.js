/**
 * MCP 只读工具层：默认关闭；开启后只暴露只读查询与 Procedure 预演结果，不暴露写操作。
 * 传输为 HTTP JSON-RPC 2.0（POST /api/mcp），便于本机 Agent 或受控客户端调用。
 */
import * as dockercli from '../lib/dockercli.js';
import { probe as compatProbe } from '../lib/compat.js';
import { ecosystemList } from '../lib/media-ecosystem.js';
import { navFor } from '../core/perms.js';
import { listPlans } from '../lib/procedure.js';
import { listProcedures } from '../lib/procedure/registry.js';

function fail(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

function enabled(ctx) {
  const s = ctx.store.get('settings') || {};
  return !!(s.mcp && s.mcp.enabled === true);
}

function rpcResult(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcError(id, code, message) { return { jsonrpc: '2.0', id, error: { code, message } }; }

const TOOLS = [
  {
    name: 'fnbox_capabilities', description: '只读：fnbox 能力摘要（Docker/root/compose/等）',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'fnbox_nav', description: '只读：返回当前角色可见导航（默认 admin）',
    inputSchema: { type: 'object', properties: { role: { type: 'string', enum: ['admin', 'operator', 'viewer'] } }, additionalProperties: false },
  },
  {
    name: 'fnbox_docker_list', description: '只读：Docker 容器列表（不执行任何变更）',
    inputSchema: { type: 'object', properties: { all: { type: 'boolean' } }, additionalProperties: false },
  },
  {
    name: 'fnbox_jobs_list', description: '只读：Job 列表与运行/排队计数',
    inputSchema: { type: 'object', properties: { state: { type: 'string' }, type: { type: 'string' }, limit: { type: 'number' } }, additionalProperties: false },
  },
  {
    name: 'fnbox_audit_list', description: '只读：审计记录（最多 100 条）',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } }, additionalProperties: false },
  },
  {
    name: 'fnbox_compat', description: '只读：fnOS 兼容性探测结果（30 秒缓存）',
    inputSchema: { type: 'object', properties: { force: { type: 'boolean' } }, additionalProperties: false },
  },
  {
    name: 'fnbox_media_ecosystem', description: '只读：影视生态索引（不下载、不安装）',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'fnbox_procedure_list', description: '只读：Procedure 注册表与活动计划元数据（不含执行）',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

async function callTool(ctx, name, args = {}) {
  if (name === 'fnbox_capabilities') {
    const caps = await ctx.caps();
    return { caps, root: !!caps.root, compose: !!caps.dockerCompose, version: ctx.version };
  }
  if (name === 'fnbox_nav') return { role: args.role || 'admin', nav: navFor(args.role || 'admin') };
  if (name === 'fnbox_docker_list') {
    const list = await dockercli.ps(args.all !== false);
    return { list: list.map((c) => ({ name: c.name, image: c.image, state: c.state, running: c.running, ports: c.ports })) };
  }
  if (name === 'fnbox_jobs_list') {
    return { list: ctx.jobs.list({ state: String(args.state || ''), type: String(args.type || ''), limit: Math.min(200, Number(args.limit) || 50) }), running: ctx.jobs.activeCount(), queued: ctx.jobs.queuedCount() };
  }
  if (name === 'fnbox_audit_list') return { list: (ctx.auditList(Math.min(100, Number(args.limit) || 30)) || []) };
  if (name === 'fnbox_compat') return await compatProbe(ctx, { force: args.force === true });
  if (name === 'fnbox_media_ecosystem') return { list: ecosystemList() };
  if (name === 'fnbox_procedure_list') return { active: listPlans(), registry: listProcedures() };
  throw fail('未知 MCP 工具', 404, 'ENOTFOUND');
}

export default function routes(ctx) {
  return [
    {
      method: 'GET', path: '/api/mcp/status', perm: 'mcp.read',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, enabled: enabled(ctx), mode: 'read-only', tools: TOOLS.map((t) => t.name), count: TOOLS.length });
      },
    },
    {
      method: 'POST', path: '/api/mcp/config', perm: 'mcp.admin',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const settings = ctx.store.get('settings') || {};
        const before = !!(settings.mcp && settings.mcp.enabled);
        settings.mcp = { ...(settings.mcp || {}), enabled: body.enabled === true };
        ctx.store.set('settings', settings);
        ctx.audit('配置 MCP 工具层', settings.mcp.enabled ? '开启（只读）' : '关闭', { who: session?.user, before: { enabled: before }, after: { enabled: settings.mcp.enabled } });
        ctx.json(res, { ok: true, enabled: settings.mcp.enabled, mode: 'read-only', note: 'MCP 仅暴露只读查询；写操作仍需在 fnbox UI 中预览+确认。' });
      },
    },
    {
      method: 'POST', path: '/api/mcp', perm: 'mcp.invoke',
      handler: async (req, res, _p, { session }) => {
        if (!enabled(ctx)) throw fail('MCP 工具层未开启；请在设置中显式开启只读模式', 403, 'EMCP_DISABLED');
        const body = await ctx.readJson(req);
        const id = body && body.id !== undefined ? body.id : null;
        const method = String(body && body.method || '');
        if (method === 'initialize') {
          const out = rpcResult(id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fnbox', version: ctx.version }, instructions: '只读工具层；所有写操作必须在 fnbox UI 中 preview + 确认。' });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(out));
          return;
        }
        if (method === 'tools/list') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(rpcResult(id, { tools: TOOLS })));
          return;
        }
        if (method === 'tools/call') {
          const name = String(body.params && body.params.name || '');
          try {
            const result = await callTool(ctx, name, (body.params && body.params.arguments) || {});
            ctx.audit('MCP 只读调用', name, {
              who: session?.token ? `token:${session.tokenName || session.user}` : (session?.user || 'mcp'),
              actor: session?.tokenId ? `token:${session.tokenId}` : (session?.user || 'mcp'),
              target: name,
              after: { tool: name, tokenId: session?.tokenId || '' },
            });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(result) }], isError: false })));
          } catch (e) {
            res.writeHead(e.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(rpcError(id, e.code || 'EINVAL', e.message)));
          }
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(rpcError(id, -32601, 'Method not found')));
      },
    },
  ];
}
