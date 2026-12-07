import { stackFile, managedStacks, createStack, writeStackCompose, removeStack, diffCompose, readCompose, compose, composeServices } from '../lib/orch.js';
import * as dockercli from '../lib/dockercli.js';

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
      method: 'GET',
      path: '/api/orch/stacks/:id/compose',
      handler: async (req, res, p) => {
        const { dir, file } = stackFile(ctx, p.id);
        ctx.json(res, { ok: true, data: { id: p.id, dir, file, compose: readCompose(file), sha: (await managedStacks(ctx)).find((x) => x.id === p.id)?.sha || '' } });
      },
    },
    {
      method: 'GET',
      path: '/api/orch/stacks/:id/logs',
      handler: async (req, res, p, { qs }) => {
        const { dir, file } = stackFile(ctx, p.id);
        const services = composeServices(readCompose(file));
        const service = String(qs.get('service') || '').trim();
        if (service && !/^[A-Za-z0-9_.-]{1,63}$/.test(service)) throw fail('服务名不合法', 400, 'EINVALID');
        if (service && !services.includes(service)) throw fail('该编排中没有服务：' + service, 404, 'ENOTFOUND');
        const tail = Math.min(2000, Math.max(1, Number(qs.get('tail')) || 200));
        const timestamps = qs.get('timestamps') === '1';
        const args = ['logs', '--no-color', '--tail', String(tail)];
        if (timestamps) args.push('--timestamps');
        if (service) args.push(service);
        const logs = await compose(ctx, file, args, dir);
        ctx.json(res, { ok: true, data: { stack: p.id, services, service, tail, timestamps, logs: String(logs || '').slice(-120000), bytes: Buffer.byteLength(String(logs || '')) } });
      },
    },
    {
      method: 'POST',
      path: '/api/orch/stacks',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const r = await createStack(ctx, body);
        ctx.audit('新建编排项目', `${r.name} · ${r.bytes}B · 校验=${r.verified}`, { root: true, file: r.file });
        ctx.json(res, { ok: true, data: r });
      },
    },
    {
      method: 'DELETE',
      path: '/api/orch/stacks/:id',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const r = await removeStack(ctx, p.id, body.confirm);
        ctx.audit('删除编排项目', `${p.id} · 移入 ${r.trash}`, { root: true, file: r.trash });
        ctx.json(res, { ok: true, data: r });
      },
    },
    {
      method: 'POST',
      path: '/api/orch/stacks/:id/action',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const action = String(body.action || '');
        if (!['up', 'down', 'restart'].includes(action)) throw fail('只支持 up / down / restart', 400, 'EINVALID');
        const { dir, file } = stackFile(ctx, p.id);
        if (action === 'down' && String(body.confirm || '') !== 'COMPOSE_DOWN') throw fail('停止编排需要确认词 COMPOSE_DOWN', 400, 'EPERM');
        const job = ctx.jobs.run({
          type: 'compose.' + action, title: `编排 ${p.id} · ${{ up: '部署', down: '停止', restart: '重启' }[action]}`,
          resourceKey: 'stack:' + p.id, idemKey: `compose:${p.id}:${action}:${Date.now()}`, timeoutMs: 180000,
          runner: async ({ signal, log }) => {
            const args = action === 'up' ? ['up', '-d', '--remove-orphans'] : action === 'down' ? ['down'] : ['restart'];
            log(`docker compose ${args.join(' ')}`);
            const out = await compose(ctx, file, args, dir, signal);
            dockercli.invalidate();
            log(out.trim().slice(-3000) || '完成');
            return { stack: p.id, action };
          },
        });
        ctx.audit('编排操作', `${p.id} · ${action}`, { root: true, jobId: job.id, file });
        const { runner, ...safe } = job;
        ctx.json(res, { ok: true, data: { job: safe, action } });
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
        const saved = await writeStackCompose(ctx, id, desired);
        ctx.audit('ResourceSync 应用', `${id} · +${diff.added.length}/-${diff.removed.length}`, { before: current.slice(0, 2000), after: desired.slice(0, 2000), backup: saved.backup });
        ctx.json(res, { ok: true, data: { applied: true, backup: saved.backup, diff } });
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
  ];
}
