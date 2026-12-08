import fs from 'node:fs';
import path from 'node:path';

const SUCCESS_TTL = 10 * 60 * 1000;
const STALE_TTL = 30 * 60 * 1000;
const TIMEOUT = 8000;
const GEO_HOST = 'geocoding-api.open-meteo.com';
const API_HOST = 'api.open-meteo.com';
let lastRefreshAt = 0;

export const WMO = Object.freeze({
  0: ['晴', 'sunny'], 1: ['大部晴朗', 'sunny'], 2: ['多云', 'cloud'], 3: ['阴', 'cloud'],
  45: ['雾', 'fog'], 48: ['雾凇', 'fog'], 51: ['小毛毛雨', 'rain'], 53: ['毛毛雨', 'rain'], 55: ['强毛毛雨', 'rain'],
  56: ['冻毛毛雨', 'rain'], 57: ['强冻毛毛雨', 'rain'], 61: ['小雨', 'rain'], 63: ['中雨', 'rain'], 65: ['大雨', 'rain'],
  66: ['冻雨', 'rain'], 67: ['强冻雨', 'rain'], 71: ['小雪', 'snow'], 73: ['中雪', 'snow'], 75: ['大雪', 'snow'],
  77: ['雪粒', 'snow'], 80: ['阵雨', 'rain'], 81: ['强阵雨', 'rain'], 82: ['暴雨', 'rain'],
  85: ['阵雪', 'snow'], 86: ['强阵雪', 'snow'], 95: ['雷阵雨', 'thunder'], 96: ['雷阵雨伴冰雹', 'thunder'], 99: ['强雷阵雨伴冰雹', 'thunder'],
});

function fail(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

function cacheFile(ctx) { return path.join(ctx.dataDir, 'cache', 'weather.json'); }

function readCache(ctx) {
  try { return JSON.parse(fs.readFileSync(cacheFile(ctx), 'utf8')); } catch { return null; }
}

function writeCache(ctx, value) {
  try {
    fs.mkdirSync(path.dirname(cacheFile(ctx)), { recursive: true });
    fs.writeFileSync(cacheFile(ctx), JSON.stringify(value, null, 2));
  } catch {}
}

function weatherConfig(ctx) {
  const s = ctx.store.get('settings') || {};
  const w = s.weather && typeof s.weather === 'object' ? s.weather : {};
  return {
    enabled: w.enabled === true,
    city: String(w.city || '').trim().slice(0, 40),
    lat: Number.isFinite(Number(w.lat)) && w.lat !== null && w.lat !== '' ? Number(w.lat) : null,
    lon: Number.isFinite(Number(w.lon)) && w.lon !== null && w.lon !== '' ? Number(w.lon) : null,
    unit: w.unit === 'F' ? 'F' : 'C',
  };
}

function configured(c) { return !!(c.city && Number.isFinite(c.lat) && Number.isFinite(c.lon)); }

function keyOf(c) { return `${c.lat.toFixed(3)},${c.lon.toFixed(3)},${c.unit}`; }

async function getJson(url, host) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.hostname !== host) throw fail('天气服务地址不被允许', 502, 'EWHOST');
  const res = await fetch(u, { signal: AbortSignal.timeout(TIMEOUT), redirect: 'error', headers: { accept: 'application/json' } });
  if (!res.ok) throw fail(`天气服务返回 ${res.status}`, 502, 'EUPSTREAM');
  return await res.json();
}

function shape(raw, c) {
  const cur = raw.current || {};
  const daily = raw.daily || {};
  const label = WMO[Number(cur.weather_code)] || ['未知', 'cloud'];
  const round = (n) => Number.isFinite(Number(n)) ? Math.round(Number(n) * 10) / 10 : null;
  return {
    city: c.city,
    unit: c.unit,
    temp: round(cur.temperature_2m),
    feels: round(cur.apparent_temperature),
    humidity: round(cur.relative_humidity_2m),
    wind: round(cur.wind_speed_10m),
    code: Number(cur.weather_code),
    label: label[0],
    icon: label[1],
    at: Date.now(),
    daily: (daily.time || []).slice(0, 3).map((date, i) => ({
      date,
      max: round((daily.temperature_2m_max || [])[i]),
      min: round((daily.temperature_2m_min || [])[i]),
      code: Number((daily.weather_code || [])[i] || 0),
      label: (WMO[Number((daily.weather_code || [])[i])] || ['未知', 'cloud'])[0],
      icon: (WMO[Number((daily.weather_code || [])[i])] || ['未知', 'cloud'])[1],
    })),
  };
}

async function fetchWeather(c) {
  const unit = c.unit === 'F' ? 'fahrenheit' : 'celsius';
  const params = new URLSearchParams({
    latitude: String(c.lat), longitude: String(c.lon),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min',
    timezone: 'auto', forecast_days: '3', temperature_unit: unit,
  });
  return await getJson(`https://${API_HOST}/v1/forecast?${params}`, API_HOST);
}

export function weatherStatus(ctx) {
  const c = weatherConfig(ctx);
  return { enabled: c.enabled, configured: configured(c), city: c.city, unit: c.unit, lat: c.lat, lon: c.lon };
}

export async function getWeather(ctx, { force = false, at = Date.now() } = {}) {
  const c = weatherConfig(ctx);
  if (!c.enabled) return { ok: true, enabled: false, configured: configured(c), hidden: true };
  if (!configured(c)) return { ok: true, enabled: true, configured: false, unavailable: true, reason: 'unconfigured' };
  if (force) {
    if (at - lastRefreshAt < 60 * 1000) throw fail('天气刷新过于频繁，请稍后再试', 429, 'EWTHROTTLE');
    lastRefreshAt = at;
  }
  const cache = readCache(ctx);
  const same = cache && cache.key === keyOf(c) && cache.data;
  if (same && at - Number(cache.at || 0) < SUCCESS_TTL) return { ok: true, enabled: true, configured: true, ...cache.data, cached: true, stale: false };
  try {
    const data = shape(await fetchWeather(c), c);
    writeCache(ctx, { key: keyOf(c), at: data.at, data });
    return { ok: true, enabled: true, configured: true, ...data, cached: false, stale: false };
  } catch (e) {
    if (same && at - Number(cache.at || 0) < STALE_TTL) {
      return { ok: true, enabled: true, configured: true, ...cache.data, cached: true, stale: true, error: e.message };
    }
    return { ok: true, enabled: true, configured: true, unavailable: true, reason: 'upstream', error: e.message, code: e.code || 'EUPSTREAM' };
  }
}

export async function geocode(q) {
  const name = String(q || '').trim().slice(0, 60);
  if (!name) throw fail('请输入城市名称', 400, 'ECITY');
  const params = new URLSearchParams({ name, count: '5', language: 'zh', format: 'json' });
  const raw = await getJson(`https://${GEO_HOST}/v1/search?${params}`, GEO_HOST);
  return (raw.results || []).slice(0, 5).map((r) => ({
    name: r.name, admin: r.admin1 || '', country: r.country || '',
    latitude: r.latitude, longitude: r.longitude, timezone: r.timezone || '',
  }));
}

export function saveConfig(ctx, body, session) {
  const settings = ctx.store.get('settings') || {};
  const before = { ...(settings.weather || {}) };
  const enabled = body.enabled === true;
  const city = String(body.city ?? before.city ?? '').trim().slice(0, 40);
  const rawLat = body.lat !== undefined ? body.lat : before.lat;
  const rawLon = body.lon !== undefined ? body.lon : before.lon;
  const lat = rawLat === null || rawLat === '' || rawLat === undefined ? null : Number(rawLat);
  const lon = rawLon === null || rawLon === '' || rawLon === undefined ? null : Number(rawLon);
  if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) throw fail('纬度必须在 -90 到 90 之间', 400, 'ELAT');
  if (lon !== null && (!Number.isFinite(lon) || lon < -180 || lon > 180)) throw fail('经度必须在 -180 到 180 之间', 400, 'ELON');
  const unit = body.unit === 'F' ? 'F' : 'C';
  if (enabled && (!city || lat === null || lon === null)) throw fail('开启天气前请先选择城市和经纬度', 400, 'ECITY');
  settings.weather = { enabled, city, lat, lon, unit };
  ctx.store.set('settings', settings);
  try { fs.rmSync(cacheFile(ctx), { force: true }); } catch {}
  ctx.audit('更新仪表盘天气', `${enabled ? '开启' : '关闭'} · ${city || '未设置'} · ${unit}`, {
    who: session?.user, before, after: settings.weather,
  });
  return settings.weather;
}

export function resetThrottle() { lastRefreshAt = 0; }
