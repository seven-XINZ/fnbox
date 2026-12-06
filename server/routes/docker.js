import os from 'node:os';
import * as dockercli from '../lib/dockercli.js';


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
      path: '/api/docker/config',
      handler: async (req, res) => ctx.json(res, await dockercli.daemonConfig()),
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
          const text = await dockercli.logs(p.id, tail);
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
      method: 'POST',
      path: '/api/docker/:id/:action',
      handler: async (req, res, p) => {
        const { id, action } = p;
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
        const kind = String(body.kind || '');
        const r = await dockercli.pruneExecute(kind, body.ids);
        const detail = `kind=${kind} 请求 ${r.requested} 成功 ${r.succeeded} 失败 ${r.failed} ` +
          `估算 ${r.reclaimedEstimateBytes}B df差值 ${r.dfDeltaBytes}B 耗时 ${Date.now() - started}ms ` +
          `items=${(r.results || []).filter((x) => x.ok).map((x) => `${x.name || x.id}(${x.size || x.sizeBytes || 0}B)`).join(',')}`;
        ctx.audit('Docker 精确清理', detail, { uid: process.getuid?.() ?? null, root: (process.getuid?.() ?? -1) === 0, kind, ids: (body.ids || []).slice(0, 100) });
        ctx.json(res, { ok: true, ...r, elapsedMs: Date.now() - started });
      },
    },
  ];
}
