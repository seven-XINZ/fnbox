/** M9：离线 IP 访问地图。访问日志只读，原始 IP 仅在内存 12 分钟内可见。 */
import { mapService } from '../lib/map/instance.js';
import { buildDiagnosis } from '../lib/map/diagnose.js';
import { parseCsv } from '../lib/map/geo.js';

function service(ctx) { return mapService(ctx); }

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
        const data = await buildDiagnosis(ctx, s, code, limit);
        ctx.json(res, { ok: true, data });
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
