import fs from 'node:fs';
import path from 'node:path';
import { stackFile, managedStacks, diffCompose, readCompose, snapshot1panel, verifyOnePanel, compose } from '../lib/orch.js';

const locks = new Set();
function fail(message, status = 400, code = '') {
  return Object.assign(new Error(message), { status, code: code || undefined });
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/orch/stacks',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, data: { stacks: managedStacks(ctx), locked: [...locks] } });
      },
    },
    {
      method: 'POST',
      path: '/api/orch/sync/preview',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const id = String(body.stack || body.id || '');
        const { file } = stackFile(ctx, id);
        if (typeof body.compose === 'string' && /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body.compose)) throw fail('compose 含控制字符', 400, 'EIMAGEINVALID');
        const current = readCompose(file);
        const desired = typeof body.compose === 'string' && body.compose.trim() ? body.compose : current;
        const diff = diffCompose(current, desired);
        ctx.json(res, { ok: true, data: { stack: id, file, diff, mode: desired === current ? 'unchanged' : 'pending' } });
      },
    },
    {
      method: 'POST',
      path: '/api/orch/sync/apply',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const id = String(body.stack || body.id || '');
        const { file } = stackFile(ctx, id);
        const desired = String(body.compose || '');
        if (!desired.trim()) throw fail('compose 不能为空', 400, 'EPERM');
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(desired)) throw fail('compose 含控制字符', 400, 'EIMAGEINVALID');
        if (String(body.confirm || '') !== `APPLY ${id}`) throw fail('确认词必须是 APPLY ' + id, 400, 'EPERM');
        const current = readCompose(file);
        const diff = diffCompose(current, desired);
        if (diff.same) { ctx.json(res, { ok: true, data: { applied: false, diff } }); return; }
        const backup = `${file}.${Date.now()}.bak`;
        fs.copyFileSync(file, backup);
        fs.writeFileSync(file, desired);
        ctx.audit('ResourceSync 应用', `${id} · +${diff.added.length}/-${diff.removed.length}`, { before: current.slice(0, 2000), after: desired.slice(0, 2000) });
        ctx.json(res, { ok: true, data: { applied: true, backup, diff } });
      },
    },
    {
      method: 'POST',
      path: '/api/orch/procedure/preview',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const id = String(body.stack || '');
        if (id) stackFile(ctx, id);
        const stages = [
          { name: 'deploy', parallel: ['compose up -d'], serialNext: true },
          { name: 'health', parallel: ['compose ps', '端口探活'], serialNext: true },
          { name: 'refresh', parallel: ['media.refresh.request'], serialNext: true },
          { name: 'notify', parallel: ['notify.request'], serialNext: false },
        ];
        ctx.json(res, { ok: true, data: { id: 'deploy-stack', stack: id, stages, locked: id ? locks.has(id) : false } });
      },
    },
    {
      method: 'POST',
      path: '/api/orch/procedure/run',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const id = String(body.stack || '');
        const { dir, file } = stackFile(ctx, id);
        if (locks.has(id)) throw fail('同一 Stack 正在执行，稍后再试', 409, 'ELOCKED');
        locks.add(id);
        let job;
        try {
          job = ctx.jobs.run({
            type: 'orch.procedure', title: '编排 ' + id, resourceKey: 'stack:' + id, timeoutMs: 240000,
            runner: async ({ signal, log }) => {
              const release = () => locks.delete(id);
              signal.addEventListener('abort', release, { once: true });
              log('阶段 1/4 部署');
              const up = await compose(ctx, file, ['up', '-d', '--remove-orphans'], dir, signal);
              log(up.trim().slice(-300) || 'compose up ok');
              log('阶段 2/4 健康检查');
              const ps = await compose(ctx, file, ['ps', '--format', 'json'], dir, signal);
              const lines = ps.split('\n').filter(Boolean);
              let unhealthy = 0;
              for (const line of lines) { try { const s = JSON.parse(line); if (!/running/i.test(String(s.State || ''))) unhealthy++; } catch {} }
              if (unhealthy) throw fail(`${unhealthy} 个服务未运行`, 500, 'EPERM');
              log('阶段 3/4 刷新媒体库');
              ctx.events.emit('media.refresh.request', { legs: { event: true }, source: 'procedure', stack: id });
              log('阶段 4/4 通知');
              ctx.events.emit('notify.request', { key: 'orch.' + id, title: '编排完成', summary: '部署 → 健康 → 刷新 → 通知', target: id });
              return { stack: id, stages: 4 };
            },
          });
        } catch (e) { locks.delete(id); throw e; }
        ctx.audit('启动编排', id, { jobId: job.id });
        ctx.json(res, { ok: true, data: { job, locked: id } });
      },
    },
    {
      method: 'GET',
      path: '/api/migrate/1panel/preview',
      handler: async (req, res) => {
        ctx.json(res, {
          ok: true,
          data: {
            stages: [
              { n: 1, name: '导出快照', detail: '站点/证书指纹/ACME 账户/端口映射；不含私钥' },
              { n: 2, name: '并行 OpenResty', detail: '8088/8443 起新实例，不抢 80/443' },
              { n: 3, name: '逐域名校验', detail: 'curl --resolve 对比 TLS 指纹与状态码' },
              { n: 4, name: '切换 80/443', detail: '任一指纹不一致则停止' },
              { n: 5, name: '24h 后卸载', detail: '仍手动四步确认，1pctl uninstall' },
            ],
            warnings: ['FnBox 自身入口若挂在 1Panel 反代上，禁止先卸载 1Panel。', 'ACME 账户与 DNS Token 无法导出，需在申请表重填。'],
          },
        });
      },
    },
    {
      method: 'POST',
      path: '/api/migrate/1panel/snapshot',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const out = snapshot1panel(ctx, body);
        ctx.audit('导出 1Panel 快照', `${out.snapshot.sites.length} 站点 · sha ${out.sha256.slice(0, 12)}`);
        ctx.json(res, { ok: true, data: out });
      },
    },
    {
      method: 'POST',
      path: '/api/migrate/1panel/verify',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const out = await verifyOnePanel(ctx, body);
        ctx.json(res, { ok: true, data: out });
      },
    },
  ];
}
