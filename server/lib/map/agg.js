/**
 * 5 秒桶 + 12 分钟环 + 分钟落盘。只保留聚合值，不写原始访问明细。
 */
import fs from 'node:fs';
import path from 'node:path';

const BUCKET = 5000;
const RING = 144; // 12min
const CN_NAMES = new Set(['中国', 'China', '中国大陆', '中华人民共和国']);

function bump(map, key, ev) {
  let r = map.get(key);
  if (!r) {
    r = { code: ev.code, country: ev.country, province: ev.province, lat: ev.lat, lon: ev.lon, pv: 0, uv: 0, blocked: 0, lastTs: ev.ts };
    map.set(key, r);
  }
  r.pv += 1;
  if (ev.uniq) r.uv += 1;
  if (ev.blocked) r.blocked += 1;
  if (ev.ts >= r.lastTs) { r.lastTs = ev.ts; r.lat = ev.lat; r.lon = ev.lon; }
  return r;
}

export function createAggregator({ dir, now = () => Date.now(), retentionDays = 7 }) {
  let KEEP = Math.min(30, Math.max(1, Number(retentionDays) || 7)) * 86400000;
  const buckets = new Map();
  const hits = [];
  const minute = new Map();
  let minuteStart = Math.floor(now() / 60000) * 60000;
  let rollups = [];

  function dayFile(ts) {
    const d = new Date(ts); const p = (n) => String(n).padStart(2, '0');
    return path.join(dir, `rollup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.jsonl`);
  }

  function load() {
    rollups = [];
    const files = [];
    for (let d = 0; d < 2; d++) {
      const f = dayFile(now() - d * 86400000);
      if (fs.existsSync(f)) files.push(f);
    }
    for (const f of files) {
      let lines = [];
      try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; }
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (!row || !Array.isArray(row.regions)) continue;
          rollups.push(row);
        } catch {}
      }
    }
    rollups.sort((a, b) => a.t - b.t);
  }

  function flushMinute() {
    if (!minute.size) return;
    const row = { t: minuteStart, regions: [...minute.values()] };
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(dayFile(minuteStart), JSON.stringify(row) + '\n');
    } catch {}
    rollups.push(row);
    minute.clear();
    const cutoff = now() - KEEP;
    rollups = rollups.filter((r) => r.t >= cutoff);
    // 清理 7 天前的日文件
    try {
      for (const name of fs.readdirSync(dir)) {
        const m = name.match(/^rollup-(\d{4}-\d{2}-\d{2})\.jsonl$/);
        if (!m) continue;
        if (new Date(m[1] + 'T00:00:00').getTime() < cutoff - 86400000) fs.unlinkSync(path.join(dir, name));
      }
    } catch {}
  }

  function rotate(ts) {
    const m = Math.floor(ts / 60000) * 60000;
    if (m === minuteStart) return;
    flushMinute();
    minuteStart = m;
  }

  function addToMinute(ev) {
    const r = bump(minute, ev.code, ev);
    return r;
  }

  function ingest(ev) {
    const ts = Number(ev.ts) || now();
    if (ts < now() - KEEP) return;
    rotate(ts);
    const start = Math.floor(ts / BUCKET) * BUCKET;
    let b = buckets.get(start);
    if (!b) {
      if (buckets.size >= RING * 2) {
        const oldest = [...buckets.keys()].sort((a, c) => a - c)[0];
        buckets.delete(oldest);
      }
      b = { start, regions: new Map(), total: 0, blocked: 0 };
      buckets.set(start, b);
    }
    bump(b.regions, ev.code, ev);
    b.total += 1;
    if (ev.blocked) b.blocked += 1;
    addToMinute(ev);
    hits.push({ ...ev });
    if (hits.length > 3000) hits.splice(0, hits.length - 3000);
    const cutoff = now() - 12 * 60000;
    while (hits.length && hits[0].ts < cutoff) hits.shift();
  }

  function recentBuckets(nowTs, ms) {
    const from = nowTs - ms;
    return [...buckets.values()].filter((b) => b.start >= from - BUCKET && b.start <= nowTs);
  }

  function mergeRegions(list, evMap = new Map()) {
    for (const r of list) {
      let dst = evMap.get(r.code);
      if (!dst) {
        dst = { code: r.code, country: r.country, province: r.province, lat: r.lat, lon: r.lon, pv: 0, uv: 0, blocked: 0, lastTs: r.lastTs || 0 };
        evMap.set(r.code, dst);
      }
      dst.pv += Number(r.pv) || 0;
      dst.uv += Number(r.uv) || 0;
      dst.blocked += Number(r.blocked) || 0;
      if (r.lastTs && r.lastTs > dst.lastTs) { dst.lastTs = r.lastTs; dst.lat = r.lat; dst.lon = r.lon; }
    }
    return evMap;
  }

  function regionsFor(range, nowTs) {
    const map = new Map();
    if (range === '5m') {
      for (const b of recentBuckets(nowTs, 5 * 60000)) mergeRegions([...b.regions.values()], map);
    } else {
      const ms = range === '1h' ? 3600000 : 86400000;
      const from = nowTs - ms;
      for (const row of rollups) if (row.t >= from) mergeRegions(row.regions, map);
      if (minuteStart >= from) mergeRegions([...minute.values()], map);
      for (const b of recentBuckets(nowTs, 12 * 60000)) {
        if (b.start >= Math.max(from, minuteStart)) continue;
        mergeRegions([...b.regions.values()], map);
      }
    }
    return map;
  }

  function filterScope(map, scope) {
    if (scope !== 'cn') return map;
    const out = new Map();
    for (const [k, r] of map) if (CN_NAMES.has(r.country)) out.set(k, r);
    return out;
  }

  function series(range, nowTs) {
    const out = [];
    if (range === '5m') {
      for (let i = 59; i >= 0; i--) {
        const start = Math.floor((nowTs - i * 60000) / BUCKET) * BUCKET;
        let pv = 0, blocked = 0;
        for (const [k, b] of buckets) if (k >= start && k < start + 60000) { pv += b.total; blocked += b.blocked; }
        out.push({ ts: start, pv, blocked });
      }
    } else {
      const ms = range === '1h' ? 3600000 : 86400000;
      const points = range === '1h' ? 60 : 24;
      const step = ms / points;
      for (let i = points - 1; i >= 0; i--) {
        const from = nowTs - (i + 1) * step, to = nowTs - i * step;
        let pv = 0, blocked = 0;
        for (const row of rollups) {
          if (row.t + 60000 < from || row.t >= to) continue;
          for (const r of row.regions) { pv += r.pv || 0; blocked += r.blocked || 0; }
        }
        out.push({ ts: Math.round(to), pv, blocked });
      }
    }
    return out;
  }

  function summary(range = '5m', mode = 'access', scope = 'world') {
    const nowTs = now();
    const map = filterScope(regionsFor(range, nowTs), scope);
    const all = [...map.values()].map((r) => ({
      ...r,
      value: mode === 'block' ? r.blocked : r.pv,
      blockedValue: r.blocked,
    })).filter((r) => (mode === 'block' ? r.blocked > 0 : r.pv > 0));
    all.sort((a, b) => b.value - a.value);
    const total = all.reduce((s, r) => s + r.value, 0);
    const uv = all.reduce((s, r) => s + r.uv, 0);
    const blocked = all.reduce((s, r) => s + r.blocked, 0);
    const top = all.slice(0, 30).map((r) => ({
      code: r.code, country: r.country, province: r.province, lat: r.lat, lon: r.lon,
      pv: r.value, uv: r.uv, blocked: r.blocked, lastTs: r.lastTs,
    }));
    const other = all.slice(30).reduce((s, r) => s + r.value, 0);
    return {
      range, mode, scope, ts: nowTs, generatedAt: nowTs, total, uv, blocked, other,
      regions: top, top,
      series: series(range, nowTs),
      otherPv: other,
    };
  }

  function tick() {
    const nowTs = now();
    const map = regionsFor('12m', nowTs);
    const all = [...map.values()].filter((r) => r.pv > 0).sort((a, b) => b.pv - a.pv);
    const regions = all.slice(0, 30).map((r) => ({
      code: r.code, country: r.country, province: r.province, lat: r.lat, lon: r.lon,
      pv: r.pv, uv: r.uv, blocked: r.blocked, lastTs: r.lastTs,
    }));
    const recent = hits.filter((h) => h.ts >= nowTs - BUCKET * 2);
    const totalAll = all.reduce((s, r) => s + r.pv, 0);
    const blockAll = all.reduce((s, r) => s + r.blocked, 0);
    const otherPv = all.slice(30).reduce((s, r) => s + r.pv, 0);
    return {
      generatedAt: nowTs,
      total: totalAll,
      blocked: blockAll,
      other: { pv: otherPv, blocked: all.slice(30).reduce((s, r) => s + r.blocked, 0), count: Math.max(0, all.length - 30) },
      regions,
      events: recent.slice(-20).map((h) => ({
        ts: h.ts, code: h.code, country: h.country, province: h.province,
        lat: h.lat, lon: h.lon, blocked: !!h.blocked,
      })),
    };
  }

  function recentHits(code, mode, limit = 50) {
    const nowTs = now();
    return hits.filter((h) => h.ts >= nowTs - 12 * 60000 && (!code || h.code === code) && (mode !== 'block' || h.blocked))
      .slice(-Math.min(Math.max(limit, 1), 200)).reverse();
  }

  load();
  return { ingest, tick, summary, recentHits, flushMinute, load, setRetention(days) { KEEP = Math.min(30, Math.max(1, Number(days) || 7)) * 86400000; }, stats: () => ({ buckets: buckets.size, hits: hits.length, rollups: rollups.length }) };
}
