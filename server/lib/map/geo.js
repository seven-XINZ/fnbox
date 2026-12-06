/**
 * 离线归属地：regions.csv，uint32 二分 + LRU 4096。
 * CSV 表头：start,end,country,province,lat,lon
 */
import fs from 'node:fs';

function parseIp(v) {
  const s = String(v || '').trim();
  if (/^\d+$/.test(s)) return Number(s) >>> 0;
  const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const n = ((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) >>> 0;
  return n;
}

export function ipv4ToInt(ip) { return parseIp(ip); }

export function parseCsv(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (!lines.length) throw Object.assign(new Error('CSV 为空'), { status: 400, code: 'ENOTFOUND' });
  const header = lines[0].split(',').map((s) => s.trim().toLowerCase());
  const need = ['start', 'end', 'country', 'province', 'lat', 'lon'];
  for (const key of need) if (!header.includes(key)) throw Object.assign(new Error('CSV 表头缺少 ' + key), { status: 400, code: 'EINVAL' });
  const idx = Object.fromEntries(need.map((k) => [k, header.indexOf(k)]));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    if (c.length < header.length) continue;
    const start = parseIp(c[idx.start]);
    const end = parseIp(c[idx.end]);
    const lat = Number(c[idx.lat]);
    const lon = Number(c[idx.lon]);
    if (start === null || end === null || start > end) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    rows.push({ start, end, country: c[idx.country].trim(), province: c[idx.province].trim(), lat, lon });
  }
  rows.sort((a, b) => a.start - b.start || a.end - b.end);
  if (!rows.length) throw Object.assign(new Error('CSV 没有有效 IP 段'), { status: 400, code: 'EINVAL' });
  return rows;
}

export function createGeo(file) {
  let rows = [];
  let mtime = 0;
  let loadedAt = 0;
  const cache = new Map();
  const LIMIT = 4096;

  function load() {
    try {
      const st = fs.statSync(file);
      if (st.mtimeMs === mtime && rows.length) return;
      rows = parseCsv(fs.readFileSync(file, 'utf8'));
      mtime = st.mtimeMs;
      loadedAt = Date.now();
      cache.clear();
    } catch {
      rows = [];
      mtime = 0;
      loadedAt = 0;
      cache.clear();
    }
  }

  function lookup(ip) {
    if (!rows.length) load();
    const k = ipv4ToInt(ip);
    if (k === null) return null;
    if (cache.has(k)) return cache.get(k);
    let lo = 0, hi = rows.length - 1, hit = null;
    while (lo <= hi) {
      const m = (lo + hi) >> 1, r = rows[m];
      if (k < r.start) hi = m - 1;
      else if (k > r.end) lo = m + 1;
      else { hit = r; break; }
    }
    if (cache.size >= LIMIT) cache.delete(cache.keys().next().value);
    cache.set(k, hit);
    return hit;
  }

  return {
    reload: load,
    ready() { if (!rows.length) load(); return rows.length > 0; },
    lookup,
    stats() {
      load();
      const st = rows.length ? fs.statSync(file) : null;
      return { rows: rows.length, file, loadedAt, mtime: st ? st.mtimeMs : 0, ready: rows.length > 0, format: 'csv' };
    },
  };
}
