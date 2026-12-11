export type WeatherKind = 'sun' | 'moon' | 'cloud' | 'rain' | 'snow' | 'storm' | 'fog';

export interface WeatherDay {
  date: string;
  label: string;
  weekday: string;
  text: string;
  kind: WeatherKind;
  high: number;
  low: number;
  precipitationProbability?: number;
}

export interface WeatherNow {
  city: string;
  temp: number;
  feels: number;
  text: string;
  kind: WeatherKind;
  humidity: number;
  wind: string;
  high: number;
  low: number;
  sunrise: string;
  sunset: string;
  forecast: WeatherDay[];
  updatedAt: string;
}

interface WeatherPayload {
  current?: Record<string, number>;
  daily?: Record<string, Array<number | string>>;
}

interface Cache { at: number; data: WeatherNow | null }
let cache: Cache | null = null;
const CACHE_MS = 10 * 60 * 1000;

function wx(code: number, isDay = true): { text: string; kind: WeatherKind } {
  if (code === 0) return { text: '晴', kind: isDay ? 'sun' : 'moon' };
  if (code === 1) return { text: '晴间多云', kind: isDay ? 'cloud' : 'moon' };
  if (code === 2) return { text: '多云', kind: 'cloud' };
  if (code === 3) return { text: '阴', kind: 'cloud' };
  if (code === 45 || code === 48) return { text: '雾', kind: 'fog' };
  if ([51, 53, 55, 56, 57].includes(code)) return { text: '毛毛雨', kind: 'rain' };
  if ([61, 63, 65, 66, 67].includes(code)) return { text: '雨', kind: 'rain' };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { text: '雪', kind: 'snow' };
  if ([80, 81, 82].includes(code)) return { text: '阵雨', kind: 'rain' };
  if ([95, 96, 99].includes(code)) return { text: '雷雨', kind: 'storm' };
  return { text: '多云', kind: 'cloud' };
}

function windDir(deg: number): string {
  const names = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8] ?? '';
}

function hhmm(iso: string): string {
  const m = /T(\d{2}:\d{2})/.exec(iso);
  return m?.[1] ?? iso;
}

function finiteNumber(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function dayLabel(date: string, index: number): { label: string; weekday: string } {
  const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
  const parts = date.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const weekday = Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)
    ? `周${weekdayNames[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]}`
    : '';
  const label = index === 0 ? '今天' : index === 1 ? '明天' : weekday;
  return { label, weekday };
}

export function normalizeWeatherPayload(input: unknown): WeatherNow {
  const j = (input ?? {}) as WeatherPayload;
  const c = j.current ?? {};
  const day = j.daily ?? {};
  const code = Number(c.weather_code ?? 3);
  const w = wx(code, Number(c.is_day ?? 1) === 1);
  const dates = Array.isArray(day.time) ? day.time : [];
  const forecast: WeatherDay[] = dates.slice(0, 7).map((rawDate, index) => {
    const date = String(rawDate);
    const dayCode = Number(day.weather_code?.[index] ?? code);
    const dayWeather = wx(dayCode, true);
    const { label, weekday } = dayLabel(date, index);
    const high = finiteNumber(day.temperature_2m_max?.[index]);
    const low = finiteNumber(day.temperature_2m_min?.[index]);
    const precipitationProbability = finiteNumber(day.precipitation_probability_max?.[index]);
    return {
      date,
      label,
      weekday,
      text: dayWeather.text,
      kind: dayWeather.kind,
      high: Math.round(high ?? Number(c.temperature_2m ?? 0)),
      low: Math.round(low ?? Number(c.temperature_2m ?? 0)),
      ...(precipitationProbability !== undefined ? { precipitationProbability: Math.round(precipitationProbability) } : {})
    };
  });

  return {
    city: '成都',
    temp: Math.round(Number(c.temperature_2m ?? 0)),
    feels: Math.round(Number(c.apparent_temperature ?? c.temperature_2m ?? 0)),
    text: w.text,
    kind: w.kind,
    humidity: Math.round(Number(c.relative_humidity_2m ?? 0)),
    wind: `${windDir(Number(c.wind_direction_10m ?? 0))} ${Math.round(Number(c.wind_speed_10m ?? 0))} km/h`,
    high: Math.round(Number(day.temperature_2m_max?.[0] ?? c.temperature_2m ?? 0)),
    low: Math.round(Number(day.temperature_2m_min?.[0] ?? c.temperature_2m ?? 0)),
    sunrise: hhmm(String(day.sunrise?.[0] ?? '')),
    sunset: hhmm(String(day.sunset?.[0] ?? '')),
    forecast,
    updatedAt: new Date().toISOString(),
  };
}

export async function weatherNow(): Promise<WeatherNow | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  try {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=30.5728&longitude=104.0668'
      + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m,wind_direction_10m'
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max'
      + '&timezone=Asia%2FShanghai&forecast_days=7';
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`weather http ${r.status}`);
    const j = await r.json() as unknown;
    const data = normalizeWeatherPayload(j);
    cache = { at: Date.now(), data };
    return data;
  } catch {
    cache = { at: Date.now(), data: null };
    return null;
  }
}

export function greeting(now = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(now));
  if (hour < 5) return '夜深了，注意休息';
  if (hour < 9) return '早上好，今天也照顾好自己';
  if (hour < 12) return '上午好，状态在线';
  if (hour < 14) return '中午好，记得吃饭';
  if (hour < 18) return '下午好，继续稳稳推进';
  if (hour < 22) return '晚上好，辛苦一天了';
  return '夜深了，早点休息';
}

export function dateText(now = new Date()): string {
  const fmt = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', weekday: 'short' });
  const parts = fmt.formatToParts(now);
  const month = parts.find((x) => x.type === 'month')?.value ?? '';
  const day = parts.find((x) => x.type === 'day')?.value ?? '';
  const weekday = parts.find((x) => x.type === 'weekday')?.value ?? '';
  return `${month}月${day}日 ${weekday}`;
}
