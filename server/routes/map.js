/** M9：离线 IP 访问地图。访问日志只读，原始 IP 仅在内存 12 分钟内可见。 */
import { createMapService } from '../lib/map/service.js';
import { parseCsv } from '../lib/map/geo.js';
import * as dockercli from '../lib/dockercli.js';

let svc = null;

function service(ctx) {
  if (!svc) {
    svc = createMapService(ctx);
    svc.start();
  }
  return svc;
}

function fail(message, status = 400, code = 'EINVAL') {
  return Object.assign(new Error(message), { status, code });
}

function truthy(v) { return ['1', 'true', 'yes', 'on'].includes(String(v || '').toLowerCase()); }

function csvCell(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/map/meta',
      handler: async (req, res) => {
        const s = service(ctx);
        ctx.json(res, { ok: true, data: s.meta() });
      },
    },
    {
      method: 'GET',
      path: '/api/map/summary',
      handler: async (req, res, _p, { qs }) => {
        const range = ['5m', '1h', '24h'].includes(qs.get('range')) ? qs.get('range') : '5m';
        const mode = qs.get('mode') === 'block' ? 'block' : 'access';
        const scope = qs.get('scope') === 'cn' ? 'cn' : 'world';
        const s = service(ctx);
        ctx.json(res, { ok: true, data: s.agg.summary(range, mode, scope) });
      },
    },
    {
      method: 'GET',
      path: '/api/map/hits',
      handler: async (req, res, _p, { qs, session }) => {
        const role = (session && session.role) || (ctx.authEnabled() ? 'viewer' : 'admin');
        if (role === 'viewer') throw fail('viewer 只能查看地区聚合，无权查看命中列表', 403, 'EPERM');
        const code = String(qs.get('code') || '').slice(0, 120);
        const mode = qs.get('mode') === 'block' ? 'block' : 'access';
        const limit = Math.min(200, Math.max(1, Number(qs.get('limit')) || 50));
        const s = service(ctx);
        const list = s.agg.recentHits(code, mode, limit).map((h) => ({
          ts: h.ts, code: h.code, country: h.country, province: h.province,
          ip: h.maskedIp, status: h.status, uri: h.uri, blocked: !!h.blocked,
        }));
        ctx.json(res, { ok: true, data: { list, limit, code, mode, privacy: 'IP 已掩码 /24' } });
      },
    },
    {
      method: 'GET',
      path: '/api/map/diagnose',
      handler: async (req, res, _p, { qs, session }) => {
        const role = (session && session.role) || (ctx.authEnabled() ? 'viewer' : 'admin');
        if (role === 'viewer') throw fail('viewer 只能查看地区聚合，无权查看诊断钻取', 403, 'EPERM');
        const code = String(qs.get('code') || '').slice(0, 120);
        const limit = Math.min(200, Math.max(1, Number(qs.get('limit')) || 100));
        const s = service(ctx);
        const hits = s.agg.recentHits(code, 'access', limit).map((h) => ({
          ts: h.ts, code: h.code, country: h.country, province: h.province,
          ip: h.maskedIp, host: h.host || '', status: h.status, uri: h.uri, blocked: !!h.blocked,
        }));
        const hosts = [...new Set(hits.map((h) => h.host).filter(Boolean))];
        const sites = (ctx.store.get('ops.sites') || []).map((site) => {
          const domains = String(site.domain || site.domains || '').split(',').map((x) => x.trim()).filter(Boolean);
          return { id: site.id, name: site.name, code: site.code || '', domains, mode: site.mode || '', upstream: site.upstream || '', matched: domains.some((d) => hosts.includes(d)) };
        }).filter((site) => site.matched);
        const containers = await dockercli.ps(true).catch(() => []);
        const upstreamPorts = sites.map((site) => {
          const m = String(site.upstream || '').match(/:([0-9]{2,5})(?:\/|$)/);
          return m ? Number(m[1]) : 0;
        }).filter(Boolean);
        const matchedContainers = containers.filter((c) => upstreamPorts.some((port) => new RegExp(':' + port + '(?:->|$|,)').test(String(c.ports || '')))).map((c) => ({ name: c.name, image: c.image, state: c.state, running: c.running, ports: c.ports }));
        const uriCount = new Map();
        const statusCount = new Map();
        const timeline = new Map();
        for (const h of hits) {
          uriCount.set(h.uri, (uriCount.get(h.uri) || 0) + 1);
          statusCount.set(String(h.status), (statusCount.get(String(h.status)) || 0) + 1);
          const k = new Date(h.ts).toISOString().slice(0, 16) + 'Z';
          timeline.set(k, (timeline.get(k) || 0) + 1);
        }
        const topUris = [...uriCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([uri, count]) => ({ uri, count }));
        const statuses = [...statusCount.entries()].map(([status, count]) => ({ status, count }));
        const needles = [...hosts, ...topUris.slice(0, 5).map((x) => x.uri)].filter(Boolean);
        const audits = (ctx.auditList(200) || []).filter((a) => {
          const text = JSON.stringify(a || {});
          return needles.some((n) => n && text.includes(n));
        }).slice(0, 20);
        ctx.json(res, { ok: true, data: {
          code, range: '12m', hits: hits.length, blocked: hits.filter((h) => h.blocked).length,
          hosts, sites, containers: matchedContainers, topUris, statuses,
          timeline: [...timeline.entries()].sort().map(([at, count]) => ({ at, count })),
          audits, links: { site: '/#/ops', container: '/#/docker', audit: '/#/audit', map: '/#/map' },
          privacy: 'IP 已掩码 /24；诊断只读，不改变站点、容器或日志',
        } });
      },
    },
    {
      method: 'GET',
      path: '/api/map/hits/export',
      handler: async (req, res, _p, { qs, session }) => {
        const role = (session && session.role) || (ctx.authEnabled() ? 'viewer' : 'admin');
        if (role !== 'admin') throw fail('只有 admin 能导出原始命中', 403, 'EPERM');
        if (String(qs.get('confirm') || '') !== 'EXPORT') throw fail('导出需二次确认：confirm=EXPORT', 400, 'ECONFIRM');
        const s = service(ctx);
        const rows = s.agg.recentHits('', qs.get('mode') === 'block' ? 'block' : 'access', 200);
        const head = 'time,ip,code,country,province,status,uri,blocked\n';
        const body = rows.map((h) => [new Date(h.ts).toISOString(), h.ip, h.code, h.country, h.province, h.status, h.uri, h.blocked ? 1 : 0].map(csvCell).join(',')).join('\n');
        ctx.audit('导出地图原始命中', `${rows.length} 条 · 12 分钟窗口`, { danger: true, meta: { rows: rows.length } });
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="fnbox-map-hits.csv"',
          'Cache-Control': 'no-store',
        });
        res.end(head + body + '\n');
      },
    },
    {
      method: 'POST',
      path: '/api/map/hub',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const lat = Number(body.lat);
        const lon = Number(body.lon);
        const name = String(body.name || '').trim().slice(0, 40);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw fail('纬度必须在 -90 ~ 90');
        if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw fail('经度必须在 -180 ~ 180');
        if (!name) throw fail('请填写地图中心名称');
        const s = service(ctx);
        const settings = ctx.store.get('settings') || {};
        const before = s.settings().hub;
        settings.map = { ...(settings.map || {}), hub: { name, lat, lon } };
        ctx.store.set('settings', settings);
        s.apply();
        ctx.audit('更新地图中心', `${name} ${lat},${lon}`, { before, after: { name, lat, lon } });
        ctx.json(res, { ok: true, data: { hub: { name, lat, lon }, note: '只更新地图中心；日志采集与站点配置未改动。' } });
      },
    },
    {
      method: 'POST',
      path: '/api/map/geo/upload',
      handler: async (req, res) => {
        const body = await ctx.readJson(req, 12 * 1024 * 1024);
        const filename = String(body.filename || 'regions.csv');
        if (/\.(xdb|mmdb)$/i.test(filename)) throw fail('当前仅支持离线 CSV；xdb/mmdb 请先转换为 CSV，不做静默降级。', 415, 'EFORMAT');
        const csv = String(body.csv || body.content || '');
        if (!csv.trim()) throw fail('CSV 内容为空');
        if (Buffer.byteLength(csv, 'utf8') > 10 * 1024 * 1024) throw fail('CSV 超过 10MB', 413, 'ETOOBIG');
        let rows;
        try { rows = parseCsv(csv); } catch (e) { throw fail(e.message, 400, e.code || 'EINVAL'); }
        if (rows.length < 10000) throw fail('CSV 有效 IP 段不足 1 万行，拒绝导入', 400, 'ETOOSMALL');
        const s = service(ctx);
        s.writeGeo(csv);
        s.apply();
        ctx.audit('上传 IP 归属地库', `${rows.length} 个 IP 段 · ${filename}`, { before: s.meta().geo, after: { rows: rows.length } });
        ctx.json(res, { ok: true, data: { rows: rows.length, format: 'csv', ready: true, note: '已写入本机 data/map/regions.csv，未打包、未外传。' } });
      },
    },
  ];
}
