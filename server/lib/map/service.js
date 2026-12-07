/**
 * M9 地图服务：采集 -> 归属地 -> 5 秒聚合 -> SSE map.tick。
 * 离线 CSV，绝不请求外部 IP 定位或在线瓦片。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createReader, realIp } from './reader.js';
import { createGeo } from './geo.js';
import { createAggregator } from './agg.js';

const DEFAULTS = {
  enabled: true,
  hub: { name: '我的服务器', lat: 30.5728, lon: 104.0668 },
  logPaths: [],
  trustedProxies: [],
  blockRules: { status: [403, 444, 429], statuses: [403, 444, 429], header: 'x-fnbox-blocked', waf: true },
  geo: 'csv',
  retentionDays: 7,
};

function mergeMap(raw = {}) {
  return {
    ...DEFAULTS,
    ...raw,
    hub: { ...DEFAULTS.hub, ...(raw.hub || {}) },
    blockRules: { ...DEFAULTS.blockRules, ...(raw.blockRules || {}) },
    logPaths: Array.isArray(raw.logPaths) ? raw.logPaths : DEFAULTS.logPaths,
    trustedProxies: Array.isArray(raw.trustedProxies) ? raw.trustedProxies : DEFAULTS.trustedProxies,
    retentionDays: Math.min(30, Math.max(1, Number(raw.retentionDays) || 7)),
  };
}

function statusOf(line) {
  const n = Number(line);
  return Number.isInteger(n) ? n : 0;
}

function parseLine(line, cfg, trusted) {
  let remote = '', time = '', host = '', method = '', uri = '', status = 0, ref = '', ua = '', xff = '';
  if (line.includes('|')) {
    const f = line.split('|');
    if (f.length < 9) return null;
    [remote, time, host, method, uri, status, , ref, ua, , , xff] = f;
    status = statusOf(status);
  } else {
    const m = line.match(/^(\S+) - \S+ \[(.+?)\] "(\S+) (\S+)(?: \S+)?" (\d{3}) \d+ "([^"]*)" "([^"]*)"/);
    if (!m) return null;
    [, remote, time, method, uri, status, ref, ua] = m;
    status = statusOf(status);
  }
  const ts = Date.parse(time);
  if (!Number.isFinite(ts)) return null;
  const ip = realIp(remote, xff, trusted);
  if (!ip) return null;
  uri = String(uri || '').split('?')[0];
  const blockStatuses = cfg.blockRules.status || cfg.blockRules.statuses || [403, 444, 429];
  const blocked = blockStatuses.includes(status)
    || (cfg.blockRules.waf !== false && (/X-Fnbox-Blocked/i.test(ref + ' ' + ua) || /\/waf(?:[/.]|$)/i.test(uri)));
  return { ts, ip, host: String(host || ''), method: String(method || ''), uri, status, blocked, ref, ua };
}

export function createMapService(ctx) {
  const dataDir = path.join(ctx.dataDir, 'map');
  fs.mkdirSync(dataDir, { recursive: true });
  const geoFile = path.join(dataDir, 'regions.csv');
  const geo = createGeo(geoFile);
  const reader = createReader();
  const agg = createAggregator({ dir: dataDir, retentionDays: mergeMap((ctx.store.get('settings') || {}).map || {}).retentionDays });
  const startAt = Date.now();
  let timer = null;
  let ticker = null;
  let lastReadAt = 0;
  let lastEventAt = 0;
  let lastError = '';
  let parsed = 0;
  let skipped = 0;
  let events = 0;
  let effectivePaths = [];
  let uniqMap = new Map();
  let resolving = false;

  function settings() {
    const s = ctx.store.get('settings') || {};
    return mergeMap(s.map || {});
  }

  function adopted() {
    const s = ctx.store.get('settings') || {};
    return s.ops && s.ops.openrestyAdopted ? s.ops.openrestyAdopted : null;
  }

  function candidates(cfg) {
    if (cfg.logPaths.length) return cfg.logPaths;
    const out = [];
    const a = adopted();
    if (a) {
      const wd = a.compose && a.compose.workingDir;
      if (wd) out.push(path.join(wd, 'log', 'access.log'));
      if (a.confHost) {
        out.push(path.join(path.dirname(a.confHost), 'log', 'access.log'));
        out.push(path.join(a.confHost, 'logs', 'access.log'));
      }
      out.push('/vol1/1000/docker/1panel/apps/openresty/openresty/log/access.log');
    }
    return out;
  }

  function resolveMounts(cfg) {
    if (cfg.logPaths.length || resolving) return;
    const a = adopted();
    if (!a || !a.name) return;
    resolving = true;
    import('../dockercli.js').then((d) => d.inspect(a.name)).then((info) => {
      const mount = (info.mounts || []).find((m) => /\/var\/log\/nginx/i.test(m.destination));
      if (mount && mount.source) {
        const p = path.join(mount.source, 'access.log');
        if (fs.existsSync(p) && !effectivePaths.includes(p)) effectivePaths.push(p);
      }
    }).catch(() => {}).finally(() => { resolving = false; });
  }

  function refreshPaths() {
    const cfg = settings();
    const base = candidates(cfg);
    effectivePaths = reader.files(base);
    resolveMounts(cfg);
    return effectivePaths;
  }

  function ingestLine(line) {
    const cfg = settings();
    const ev = parseLine(line, cfg, cfg.trustedProxies);
    if (!ev) { skipped++; return; }
    const g = geo.lookup(ev.ip);
    if (!g) { skipped++; return; }
    parsed++;
    lastReadAt = Date.now();
    lastEventAt = ev.ts;
    const code = g.province ? `${g.country || '未知'}:${g.province}` : (g.country || '未知');
    const last = uniqMap.get(ev.ip);
    const uniq = !last || (ev.ts - last > 5 * 60000);
    uniqMap.set(ev.ip, ev.ts);
    if (uniqMap.size > 5000) {
      const cutoff = ev.ts - 10 * 60000;
      for (const [ip, t] of uniqMap) if (t < cutoff) uniqMap.delete(ip);
    }
    agg.ingest({
      ts: ev.ts, code, country: g.country || '未知', province: g.province || '',
      lat: g.lat, lon: g.lon, ip: ev.ip, maskedIp: ev.ip.replace(/\.\d{1,3}$/, '.0.0/24'),
      status: ev.status, uri: ev.uri, host: ev.host, blocked: ev.blocked, uniq,
    });
    events++;
  }

  function poll() {
    try {
      // 没有归属地库时不推进 offset，避免历史日志被白读丢弃
      if (!geo.ready()) { lastError = '归属地库未就绪，日志读取暂停'; return; }
      const paths = effectivePaths.length ? effectivePaths : refreshPaths();
      if (!paths.length) return;
      const n = reader.poll(paths, ingestLine, 8 * 1024 * 1024);
      if (n) lastReadAt = Date.now();
      lastError = '';
    } catch (e) {
      lastError = e.message || String(e);
    }
  }

  function start() {
    if (timer) return;
    refreshPaths();
    poll();
    timer = setInterval(poll, 200);
    ticker = setInterval(() => {
      try { ctx.events.emit('map.tick', agg.tick(), { domain: 'map', topic: 'map' }); } catch {}
    }, 5000);
    if (timer.unref) timer.unref();
    if (ticker.unref) ticker.unref();
  }

  function stop() {
    clearInterval(timer); clearInterval(ticker);
    timer = null; ticker = null;
  }

  function meta() {
    const cfg = settings();
    const gs = geo.stats();
    const paths = effectivePaths.length ? effectivePaths : refreshPaths();
    return {
      version: 1,
      enabled: !!cfg.enabled,
      hub: cfg.hub,
      logPaths: paths,
      logReady: paths.length > 0,
      logError: lastError,
      geoReady: gs.ready,
      geo: gs,
      geoFormats: ['csv'],
      geoFormatNote: '仅支持离线 CSV；xdb/mmdb 需先转换为 CSV，不做静默降级。',
      blockRules: cfg.blockRules,
      trustedProxies: cfg.trustedProxies,
      trustedWarning: cfg.trustedProxies.length ? '' : '未配置可信代理，X-Forwarded-For 被忽略，按直连地址归属。',
      retentionDays: cfg.retentionDays,
      startAt,
      counters: { parsed, skipped, events },
      lastReadAt,
      lastEventAt,
      agg: agg.stats(),
      privacy: { storage: '/24', viewer: 'region', hits: '/24', export: 'admin+二次确认+审计' },
    };
  }

  return {
    start, stop, meta, agg, geo, settings, refreshPaths,
    apply() { refreshPaths(); poll(); },
    pollNow() { poll(); },
    writeGeo(text) {
      const had = geo.stats().ready;
      const tmp = geoFile + '.tmp';
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, geoFile);
      geo.reload();
      if (!had) {
        // 归属地库补齐前跳过的日志，重置游标重放一次；只在“首次可用”时发生
        reader.reset();
        parsed = 0; skipped = 0; events = 0;
        poll();
      }
    },
  };
}

export { DEFAULTS as MAP_DEFAULTS };
