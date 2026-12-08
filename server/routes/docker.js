import os from 'node:os';
import * as dockercli from '../lib/dockercli.js';
import * as rebuildProcedure from '../lib/procedure/kinds/docker.rebuild.js';


function portLinks(ports, host) {
  const out = [];
  for (const part of String(ports || '').split(',')) {
    const m = part.trim().match(/(?:([0-9.]+):)?([0-9]+)->([0-9]+)\/(tcp|udp)/);
    if (!m || !m[2]) continue;
    const hp = Number(m[2]);
    const proto = [443, 8443, 9443].includes(hp) ? 'https' : 'http';
    out.push({ hostPort: hp, containerPort: Number(m[3]), proto: m[4], url: `${proto}://${host}:${hp}/` });
  }
  return out;
}

function lanHost() {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const x of list || []) {
      if (x.family === 'IPv4' && !x.internal && x.address) return x.address;
    }
  }
  return '';
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/docker',
      handler: async (req, res, _p, { qs }) => {
        try {
          const all = qs.get('all') !== '0';
          const [summary, containers] = await Promise.all([dockercli.summary(), dockercli.ps(all)]);
          const headerHost = String(req.headers.host || '').split(':')[0] || '';
          const loopback = /^(127\.|localhost$|0\.0\.0\.0$)/.test(headerHost);
          const privateHost = /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(headerHost);
          const host = loopback ? (lanHost() || headerHost) : privateHost ? headerHost : (lanHost() || headerHost || ctx.hostname());
          ctx.json(res, {
            ok: true,
            ...summary,
            list: containers.map((c) => ({ ...c, links: portLinks(c.ports, host) })),
            refresh: 'data-only',
          });
        } catch (e) {
          ctx.json(res, { ok: true, available: false, reason: e.message, containers: 0, running: 0, stopped: 0, images: 0, version: '', list: [], refresh: 'data-only' });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/images',
      handler: async (req, res) => {
        try {
          ctx.json(res, { ok: true, list: await dockercli.images() });
        } catch (e) {
          ctx.json(res, { ok: true, available: false, reason: e.message, list: [] });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/networks',
      handler: async (req, res) => {
        try {
          ctx.json(res, { ok: true, list: await dockercli.networks() });
        } catch (e) {
          ctx.json(res, { ok: true, available: false, reason: e.message, list: [] });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/volumes',
      handler: async (req, res) => {
        try {
          ctx.json(res, { ok: true, list: await dockercli.volumes() });
        } catch (e) {
          ctx.json(res, { ok: true, available: false, reason: e.message, list: [] });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/root',
      handler: async (req, res) => {
        const r = await dockercli.rootInfo();
        ctx.json(res, { ok: true, data: r, ...r });
      },
    },
    {
      method: 'GET',
      path: '/api/docker/df',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, df: await dockercli.systemDf(), verbose: await dockercli.systemDfVerbose() });
      },
    },
    {
      method: 'GET',
      path: '/api/docker/events',
      handler: async (req, res, _p, { qs }) => {
        try {
          const r = await dockercli.events({
            minutes: qs.get('minutes'),
            limit: qs.get('limit'),
            type: qs.get('type'),
          });
          ctx.json(res, { ok: true, data: r, ...r });
        } catch (e) {
          ctx.json(res, { ok: true, available: false, reason: e.message, events: [], count: 0 });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/config',
      handler: async (req, res) => ctx.json(res, await dockercli.daemonConfig()),
    },
    {
      method: 'POST',
      path: '/api/docker/config',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        if (body.restart !== undefined && typeof body.restart !== 'boolean') throw Object.assign(new Error('restart 必须是布尔值'), { status: 400, code: 'EINVALID' });
        if (body.confirm !== 'DOCKER_DAEMON') throw Object.assign(new Error('写入 daemon.json 需要确认词 DOCKER_DAEMON'), { status: 400, code: 'EPERM' });
        if (body.restart && body.restartConfirm !== 'DOCKER_RESTART') throw Object.assign(new Error('重启 Docker 需要确认词 DOCKER_RESTART'), { status: 400, code: 'EPERM' });
        let data = body.data;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); } catch (e) { throw Object.assign(new Error('JSON 解析失败：' + e.message), { status: 400, code: 'EJSON' }); }
        }
        const before = await dockercli.daemonConfig();
        const saved = dockercli.writeDaemonConfig(data);
        ctx.audit('写入 Docker 配置', `备份 ${saved.backup || '无原文件'} · ${saved.bytes}B`, { root: true, before: before.data || null, after: data, file: saved.file });
        if (body.restart) {
          try {
            const restart = await dockercli.restartDaemon();
            ctx.audit('重启 Docker', `配置写入后重启成功 · ${restart.elapsedMs}ms`, { root: true, backup: saved.backup });
            return ctx.json(res, { ok: true, ...saved, restarted: true, restart });
          } catch (e) {
            ctx.audit('重启 Docker 失败', e.message, { root: true, backup: saved.backup });
            return ctx.json(res, { ok: false, configSaved: true, ...saved, restarted: false, error: e.message, code: e.code || 'ERESTART' }, 500);
          }
        }
        ctx.json(res, { ok: true, ...saved, restarted: false, restartRequired: true });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/config/rollback',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        if (body.restart !== undefined && typeof body.restart !== 'boolean') throw Object.assign(new Error('restart 必须是布尔值'), { status: 400, code: 'EINVALID' });
        if (body.confirm !== 'DOCKER_ROLLBACK') throw Object.assign(new Error('回滚 daemon.json 需要确认词 DOCKER_ROLLBACK'), { status: 400, code: 'EPERM' });
        if (body.restart && body.restartConfirm !== 'DOCKER_RESTART') throw Object.assign(new Error('重启 Docker 需要确认词 DOCKER_RESTART'), { status: 400, code: 'EPERM' });
        const r = dockercli.rollbackDaemonConfig();
        ctx.audit('回滚 Docker 配置', `从 ${r.restoredFrom} 恢复 · 新备份 ${r.backup || '无'}`, { root: true });
        if (body.restart) {
          const restart = await dockercli.restartDaemon();
          return ctx.json(res, { ok: true, ...r, restarted: true, restart });
        }
        ctx.json(res, { ok: true, ...r, restarted: false, restartRequired: true });
      },
    },
    {
      method: 'GET',
      path: '/api/docker/prune/preview',
      handler: async (req, res, _p, { qs }) => {
        const kind = String(qs.get('kind') || 'images');
        const r = await dockercli.prunePreview(kind, { allUnused: qs.get('allUnused') === '1' });
        ctx.json(res, { ok: true, ...r, generatedAt: Date.now() });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/containers',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const r = await dockercli.createContainer(body);
        if (r.preview) return ctx.json(res, { ok: true, data: r });
        ctx.audit('创建并启动容器', `${r.name} · ${r.image} · ${r.id}`, { root: true, command: r.commandPreview });
        ctx.json(res, { ok: true, data: r });
      },
    },
    {
      method: 'GET',
      path: '/api/docker/:id/detail',
      handler: async (req, res, p) => {
        try {
          const detail = await dockercli.inspect(p.id);
          ctx.json(res, { ok: true, detail });
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: e.status || 500 });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/:id/logs',
      handler: async (req, res, p, { qs }) => {
        const tail = Number(qs.get('tail') || 200);
        try {
          const text = await dockercli.logs(p.id, tail, { timestamps: qs.get('timestamps') === '1' });
          ctx.json(res, { ok: true, logs: text.slice(-120000) });
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: 500 });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/:id/stats',
      handler: async (req, res, p) => {
        try {
          ctx.json(res, { ok: true, stats: await dockercli.stats(p.id) });
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: 500 });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/:id/remove-preview',
      handler: async (req, res, p) => ctx.json(res, { ok: true, data: await dockercli.removePreview(p.id) }),
    },
    {
      method: 'POST',
      path: '/api/docker/:id/remove',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        if (body.confirm !== 'REMOVE_CONTAINER') throw Object.assign(new Error('删除容器需要确认词 REMOVE_CONTAINER'), { status: 400, code: 'EPERM' });
        const r = await dockercli.removeContainer(p.id, { force: body.force === true, volumes: body.volumes === true });
        ctx.audit('删除容器', `${r.name} · force=${r.force} volumes=${r.volumes}`, { root: true, target: r.id, danger: true });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/:id/rename',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const r = await dockercli.renameContainer(p.id, body.name);
        ctx.audit('重命名容器', `${p.id} → ${r.name}`, { root: true });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/:id/update',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const r = await dockercli.updateContainer(p.id, body);
        ctx.audit('更新容器限制', `${p.id} · ${JSON.stringify(body)}`, { root: true, before: null, after: body });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/:id/rebuild/preview',
      perm: 'docker.read',
      previewRead: true,
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const out = await rebuildProcedure.preview(p.id, body);
        ctx.json(res, { ok: true, ...out.result, planId: out.planId, confirm: out.confirm, expiresAt: out.expiresAt });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/:id/rebuild',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        // 兼容旧调用：显式 dryRun 仍只做预检，不直接执行。
        if (body.dryRun === true) {
          const out = await rebuildProcedure.preview(p.id, body);
          return ctx.json(res, { ok: true, ...out.result, planId: out.planId, confirm: out.confirm, expiresAt: out.expiresAt });
        }
        try {
          const r = await rebuildProcedure.execute(p.id, body);
          ctx.audit('重建容器', `${r.name} · ${r.oldId} → ${r.id} · 镜像 ${r.image}`, {
            root: true,
            target: p.id,
            before: { id: r.oldId, image: r.changes?.image?.from || '' },
            after: { id: r.id, image: r.image, planId: r.planId },
            changes: r.changes,
            danger: true,
          });
          ctx.json(res, { ok: true, data: r });
        } catch (e) {
          ctx.audit('重建容器失败', e.message, {
            root: true, target: p.id, result: 'failed', danger: true,
            after: { code: e.code || 'EREBUILD', planId: e.planId || '', rollback: e.rollback || null },
          });
          throw e;
        }
      },
    },
    {
      method: 'GET',
      path: '/api/docker/images/:id/detail',
      handler: async (req, res, p) => ctx.json(res, { ok: true, data: await dockercli.imageDetail(decodeURIComponent(p.id)) }),
    },
    {
      method: 'GET',
      path: '/api/docker/images/:id/remove-preview',
      perm: 'docker.read',
      previewRead: true,
      handler: async (req, res, p) => ctx.json(res, { ok: true, data: await dockercli.imageRemovePreview(decodeURIComponent(p.id)) }),
    },
    {
      method: 'POST',
      path: '/api/docker/images/pull',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const ref = String(body.ref || '').trim();
        if (!ref) throw Object.assign(new Error('镜像引用不能为空'), { status: 400, code: 'EINVALID' });
        const job = ctx.jobs.run({
          type: 'docker-pull', title: `拉取镜像 ${ref}`, resourceKey: 'docker:pull', idemKey: `docker-pull:${ref}`,
          timeoutMs: 60 * 60 * 1000,
          runner: async ({ signal, progress, log }) => {
            let lines = 0;
            progress(1, 4, '阶段', '拉取镜像');
            const r = await dockercli.pullImage(ref, { signal, onLine: (line) => { lines++; log(line); progress(2, 4, '行'); } });
            if (r && r.ok !== false) progress(4, 4, '阶段', '镜像就绪');
            dockercli.invalidate();
            return r;
          },
        });
        ctx.audit('拉取镜像', ref, { target: ref, jobId: job.id });
        const { runner, ...safe } = job;
        ctx.json(res, { ok: true, data: { job: safe } });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/images/:id/tag',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const r = await dockercli.tagImage(decodeURIComponent(p.id), body.target);
        ctx.audit('镜像打标签', `${p.id} → ${r.target}`, { root: true });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/images/:id/remove',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        if (body.confirm !== 'REMOVE_IMAGE') throw Object.assign(new Error('删除镜像需要确认词 REMOVE_IMAGE'), { status: 400, code: 'EPERM' });
        const r = await dockercli.removeImage(decodeURIComponent(p.id), body.force === true);
        ctx.audit('删除镜像', `${r.ref} · force=${body.force === true}`, { root: true, target: r.ref, danger: true });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'GET',
      path: '/api/docker/networks/:name/detail',
      handler: async (req, res, p) => ctx.json(res, { ok: true, data: await dockercli.networkDetail(decodeURIComponent(p.name)) }),
    },
    {
      method: 'POST',
      path: '/api/docker/networks',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const r = await dockercli.createNetwork(body);
        ctx.audit('创建 Docker 网络', `${r.name} · ${r.id || ''}`, { root: true });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'DELETE',
      path: '/api/docker/networks/:name',
      handler: async (req, res, p) => {
        const r = await dockercli.removeNetwork(decodeURIComponent(p.name));
        ctx.audit('删除 Docker 网络', r.name, { root: true, danger: true });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'GET',
      path: '/api/docker/volumes/:name/detail',
      handler: async (req, res, p) => ctx.json(res, { ok: true, data: await dockercli.volumeDetail(decodeURIComponent(p.name)) }),
    },
    {
      method: 'POST',
      path: '/api/docker/volumes',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const r = await dockercli.createVolume(body);
        ctx.audit('创建 Docker 数据卷', r.name, { root: true });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'DELETE',
      path: '/api/docker/volumes/:name',
      handler: async (req, res, p) => {
        const r = await dockercli.removeVolume(decodeURIComponent(p.name));
        ctx.audit('删除 Docker 数据卷', r.name, { root: true, danger: true });
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/:id/:action',
      handler: async (req, res, p, { session }) => {
        const { id, action } = p;
        if (['delete', 'remove', 'prune'].includes(action) && session?.role !== 'admin') throw Object.assign(new Error('删除/清理容器仅管理员可执行'), { status: 403, code: 'EPERM' });
        if (!/^[a-zA-Z0-9_.-]+$/.test(id)) throw Object.assign(new Error('无效的容器 ID'), { status: 400 });
        const r = await dockercli.action(id, action);
        ctx.audit('Docker 操作', `${action} ${id}`);
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'POST',
      path: '/api/docker/prune',
      handler: async (req, res) => {
        const started = Date.now();
        const body = await ctx.readJson(req);
        if (String(body.confirm || '') !== 'PRUNE') throw Object.assign(new Error('清理需要确认词 PRUNE'), { status: 400, code: 'EPERM' });
        const kind = String(body.kind || '');
        const r = await dockercli.pruneExecute(kind, body.ids, { idSetHash: body.idSetHash });
        const detail = `kind=${kind} 请求 ${r.requested} 成功 ${r.succeeded} 失败 ${r.failed} ` +
          `估算 ${r.reclaimedEstimateBytes}B df差值 ${r.dfDeltaBytes}B 耗时 ${Date.now() - started}ms ` +
          `items=${(r.results || []).filter((x) => x.ok).map((x) => `${x.name || x.id}(${x.size || x.sizeBytes || 0}B)`).join(',')}`;
        ctx.audit('Docker 精确清理', detail, { uid: process.getuid?.() ?? null, root: (process.getuid?.() ?? -1) === 0, kind, ids: (body.ids || []).slice(0, 100) });
        ctx.json(res, { ok: true, ...r, elapsedMs: Date.now() - started });
      },
    },
  ];
}
