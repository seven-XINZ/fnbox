<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api/client';
import { useSessionStore } from '../stores/session';
import { useDashboardPrefsStore } from '../stores/dashboardPrefs';
import { useThemeStore } from '../stores/theme';
import { useUiStore } from '../stores/ui';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import { useAsyncState } from '../composables/useAsyncState';
import WeatherIcon from '../components/WeatherIcon.vue';

interface WeatherDay {
  date?: string;
  label?: string;
  weekday?: string;
  text?: string;
  kind?: string;
  high?: number | string;
  low?: number | string;
  precipitationProbability?: number | string;
}

interface WeatherInfo {
  city?: string;
  temp?: number | string;
  feels?: number | string;
  text?: string;
  kind?: string;
  humidity?: number | string;
  wind?: string;
  high?: number | string;
  low?: number | string;
  sunrise?: string;
  sunset?: string;
  forecast?: WeatherDay[];
  updatedAt?: string;
}

interface EnergyRing {
  label: string;
  value: string | number;
  unit?: string;
  detail?: string;
  pct?: number;
  tone?: string;
}

interface StatItem {
  label: string;
  value: string | number;
  state?: string;
  hint?: string;
}

interface ChartSeries {
  name: string;
  unit?: string;
  points: number[];
}

interface BarItem {
  label: string;
  value: number;
  max: number;
  detail?: string;
  state?: string;
}

interface DashboardAction {
  label: string;
  detail?: string;
  api?: string;
  method?: string;
  page?: string;
  tone?: string;
}

interface DashboardSection {
  type: string;
  title: string;
  greeting?: string;
  dateText?: string;
  weather?: WeatherInfo;
  rings?: EnergyRing[];
  items?: StatItem[] | BarItem[] | DashboardAction[];
  series?: ChartSeries[];
  [key: string]: unknown;
}

interface DashboardData {
  title?: string;
  generatedAt?: string;
  sections: DashboardSection[];
}

const router = useRouter();
const session = useSessionStore();
const prefs = useDashboardPrefsStore();
const theme = useThemeStore();
const ui = useUiStore();

const dashboardState = useAsyncState<DashboardData>(null);
const page = computed(() => dashboardState.data.value);
const loading = dashboardState.loading;
const error = dashboardState.error;
const lastUpdated = ref('');
const actionLoading = ref('');

const sections = computed(() => page.value?.sections ?? []);
const energySection = computed(() => sections.value.find((item) => item.type === 'energy'));
const statsSection = computed(() => sections.value.find((item) => item.type === 'stats'));
const chartSection = computed(() => sections.value.find((item) => item.type === 'chart'));
const barsSection = computed(() => sections.value.find((item) => item.type === 'bars'));
const actionsSection = computed(() => sections.value.find((item) => item.type === 'actions'));

const weather = computed<WeatherInfo | null>(() => energySection.value?.weather ?? null);
const weatherForecast = computed<WeatherDay[]>(() => weather.value?.forecast ?? []);
const heroSubtitle = computed(() => {
  const parts: string[] = [];
  if (prefs.showGreeting && energySection.value?.dateText) parts.push(energySection.value.dateText);
  if (!parts.length) parts.push('实时资源、容量水位与快捷操作');
  parts.push('数据每 15 秒静默更新');
  return parts.join(' · ');
});
const rings = computed<EnergyRing[]>(() => energySection.value?.rings ?? []);
const stats = computed<StatItem[]>(() => (statsSection.value?.items as StatItem[] | undefined) ?? []);
const chartSeries = computed<ChartSeries[]>(() => chartSection.value?.series ?? []);
const actions = computed<DashboardAction[]>(() => (actionsSection.value?.items as DashboardAction[] | undefined) ?? []);

const visibleBars = computed<BarItem[]>(() => {
  const items = (barsSection.value?.items as BarItem[] | undefined) ?? [];
  const pseudoMount = /^\/(proc|sys|dev|run|runtime|tmp|etc|sandboxdata|runtimeio)(\/|$)/;
  return items
    .filter((item) => {
      const label = String(item.label);
      return !label.includes('/docker/overlay2/') && !pseudoMount.test(label);
    })
    .slice(0, 6);
});

const heroMetrics = computed<StatItem[]>(() => {
  const preferred = ['体检分', '活动告警', '容器', '根卷'];
  const picked = preferred
    .map((label) => stats.value.find((item) => item.label === label))
    .filter((item): item is StatItem => Boolean(item));
  if (picked.length === preferred.length) return picked;
  return [
    { label: '功能页面', value: session.pages.length, state: 'ok' },
    { label: '应用版本', value: session.version || '1.0.0', state: 'ok' },
    { label: '数据更新', value: lastUpdated.value || '自动', state: 'ok' }
  ];
});

const chartMax = computed(() => {
  const points = chartSeries.value.flatMap((series) => series.points ?? []).map(Number).filter(Number.isFinite);
  return Math.max(10, ...points);
});

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

function toneClass(state?: string): string {
  const value = String(state ?? '').toLowerCase();
  if (['ok', 'running', 'healthy', 'success', 'pass', 'enabled', 'active'].includes(value)) return 'ok';
  if (['warn', 'limited', 'pending', 'stopped', 'exited', 'unhealthy', 'failed', 'bad', 'danger', 'red'].includes(value)) return 'bad';
  if (['info', 'green', 'yellow'].includes(value)) return 'warn';
  return 'muted';
}

function ringOffset(pct?: number): number {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const value = Math.max(0, Math.min(100, Number(pct ?? 0)));
  return circumference * (1 - value / 100);
}

function ringColor(tone?: string): string {
  const value = String(tone ?? 'accent').toLowerCase();
  if (value === 'ok') return 'var(--ok)';
  if (value === 'warn') return 'var(--warn)';
  if (value === 'bad') return 'var(--bad)';
  return 'var(--accent)';
}

function chartPath(series: ChartSeries): string {
  const points = asArray<number>(series.points).map(Number);
  const count = points.length;
  const max = chartMax.value;
  return points.map((value, index) => {
    const x = 44 + (count <= 1 ? 0 : index * 660 / (count - 1));
    const y = 170 - 140 * Math.max(0, Math.min(1, value / max));
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
}

function barWidth(item: BarItem): number {
  const value = Number(item.value ?? 0);
  const max = Number(item.max ?? 0);
  return max > 0 ? Math.max(0, Math.min(100, value / max * 100)) : 0;
}

async function load(_silent = false): Promise<void> {
  const result = await dashboardState.run(
    (signal) => api<DashboardData>('/api/v1/pages/dashboard', { signal }),
    { throwOnError: false },
  );
  if (result) {
    lastUpdated.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  }
}

async function runAction(action: DashboardAction): Promise<void> {
  if (action.page) {
    await router.push(`/${String(action.page).replace(/^\//, '')}`);
    return;
  }
  if (!action.api) return;
  actionLoading.value = action.label;
  try {
    await api(action.api, { method: action.method ?? 'POST' });
    ui.toast(`${action.label}已完成`, 'ok');
    await load(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : `${action.label}失败`, 'bad');
  } finally {
    actionLoading.value = '';
  }
}

useAutoRefresh(() => load(true), 15_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="dashboard-page">
    <section class="card dashboard-hero">
      <div class="hero-copy">
        <p class="eyebrow">总览 / 仪表盘</p>
        <h1>{{ prefs.showGreeting ? (energySection?.greeting || `欢迎回来，${session.principal?.username ?? 'seven'}`) : '仪表盘' }}</h1>
        <p>{{ heroSubtitle }}</p>
        <div class="hero-tags">
          <span class="tag ok">自动刷新</span>
          <span v-if="page?.generatedAt" class="tag">数据时间 {{ formatTime(page.generatedAt) }}</span>
        </div>
      </div>
      <div class="hero-metrics">
        <div v-for="item in heroMetrics" :key="item.label">
          <b :class="`tone-${toneClass(item.state)}`">{{ item.value }}</b>
          <span>{{ item.label }}</span>
        </div>
      </div>
    </section>

    <div v-if="loading && !page" class="card loading-card">
      <div class="skeleton-line short"></div>
      <div class="skeleton-line title"></div>
      <div class="skeleton-line"></div>
      <div class="skeleton-line"></div>
    </div>

    <div v-else-if="error" class="card error-card">
      <b>仪表盘数据加载失败</b>
      <p>{{ error }}</p>
      <button class="btn primary" @click="load">重新加载</button>
    </div>

    <template v-else-if="page">
      <section
        v-if="prefs.showWeather"
        class="card weather-card"
        :class="`weather-theme-${weather?.kind || 'cloud'}`"
        aria-label="天气预报"
      >
        <div class="weather-card-glow" aria-hidden="true"></div>
        <div class="weather-icon-box">
          <WeatherIcon :kind="weather?.kind || 'cloud'" :size="88" :animated="theme.motion !== 'off'" />
        </div>
        <div class="weather-info">
          <div class="weather-location">
            <span class="weather-city">{{ weather?.city || '成都' }}</span>
            <span class="weather-condition">{{ weather?.text || (weather ? '天气更新中' : '天气暂不可用') }}</span>
          </div>
          <div class="weather-temp-row">
            <b class="weather-temp">{{ weather?.temp ?? '—' }}<small>°C</small></b>
            <span class="weather-feels">体感 {{ weather?.feels ?? '—' }}°</span>
          </div>
          <div v-if="weather" class="weather-meta">
            <span>最高 {{ weather.high ?? '—' }}°</span>
            <span>最低 {{ weather.low ?? '—' }}°</span>
            <span>湿度 {{ weather.humidity ?? '—' }}%</span>
            <span>{{ weather.wind || '风力 —' }}</span>
            <span v-if="weather.sunrise">日出 {{ weather.sunrise }}</span>
            <span v-if="weather.sunset">日落 {{ weather.sunset }}</span>
          </div>
          <div v-else class="weather-meta"><span>网络恢复后会自动刷新天气</span></div>
        </div>
        <div class="weather-side">
          <span class="weather-live-dot" aria-hidden="true"></span>
          <span>自动更新</span>
        </div>
        <div
          v-if="weatherForecast.length"
          class="weather-forecast"
          role="list"
          aria-label="未来一周天气预报"
        >
          <div
            v-for="day in weatherForecast"
            :key="day.date || day.label"
            class="weather-day"
            role="listitem"
          >
            <span class="wd-label">{{ day.label || day.weekday || '—' }}</span>
            <WeatherIcon :kind="day.kind || 'cloud'" :size="34" :animated="false" />
            <span class="wd-text">{{ day.text || '—' }}</span>
            <span class="wd-temp"><b>{{ day.high ?? '—' }}°</b><i>/ {{ day.low ?? '—' }}°</i></span>
            <span v-if="day.precipitationProbability !== undefined" class="wd-rain">降水 {{ day.precipitationProbability }}%</span>
          </div>
        </div>
      </section>

      <section v-if="rings.length" class="card energy-card">
        <div class="card-head">
          <h2>{{ energySection?.title || '状态' }}</h2>
        </div>
        <div class="ring-grid">
          <article v-for="ring in rings" :key="ring.label" class="ring-item">
            <div class="ring-wrap">
              <svg viewBox="0 0 120 120" class="ring-svg" aria-hidden="true">
                <circle cx="60" cy="60" r="52" class="ring-track" />
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  class="ring-value"
                  :stroke="ringColor(ring.tone)"
                  :stroke-dasharray="2 * Math.PI * 52"
                  :stroke-dashoffset="ringOffset(ring.pct)"
                />
              </svg>
              <div class="ring-center">
                <b>{{ ring.value }}<small v-if="ring.unit">{{ ring.unit }}</small></b>
              </div>
            </div>
            <b>{{ ring.label }}</b>
            <small v-if="ring.detail">{{ ring.detail }}</small>
          </article>
        </div>
      </section>

      <section v-if="stats.length" class="card">
        <div class="card-head">
          <h2>{{ statsSection?.title || '今日状态' }}</h2>
          <span class="muted">最近一次采样</span>
        </div>
        <div class="stat-grid">
          <div v-for="item in stats" :key="item.label" class="stat-card">
            <span>{{ item.label }}</span>
            <b :class="`tone-${toneClass(item.state)}`">{{ item.value }}</b>
            <small v-if="item.hint">{{ item.hint }}</small>
          </div>
        </div>
      </section>

      <div class="dashboard-columns">
        <section v-if="chartSeries.length" class="card chart-card">
          <div class="card-head">
            <h2>{{ chartSection?.title || '实时趋势' }}</h2>
            <span class="muted">最近 1 小时</span>
          </div>
          <svg viewBox="0 0 720 200" class="chart-svg" role="img" aria-label="资源趋势图">
            <line v-for="y in [30, 65, 100, 135, 170]" :key="y" x1="44" x2="704" :y1="y" :y2="y" class="grid-line" />
            <path
              v-for="(series, index) in chartSeries"
              :key="series.name"
              :d="chartPath(series)"
              class="chart-line"
              :class="`chart-${index % 4}`"
              fill="none"
            />
          </svg>
          <div class="chart-legend">
            <span v-for="(series, index) in chartSeries" :key="series.name">
              <i :class="`legend-${index % 4}`"></i>{{ series.name }}
            </span>
          </div>
        </section>

        <section v-if="visibleBars.length" class="card bars-card">
          <div class="card-head">
            <h2>{{ barsSection?.title || '容量水位' }}</h2>
          </div>
          <div class="bars-block">
            <div v-for="item in visibleBars" :key="item.label" class="bar-row">
              <div class="bar-top">
                <b>{{ item.label }}</b>
                <span>{{ item.detail ?? `${item.value} / ${item.max}` }}</span>
              </div>
              <div class="bar-track">
                <div class="bar-fill" :class="toneClass(item.state)" :style="{ width: `${barWidth(item)}%` }"></div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <section v-if="actions.length" class="card">
        <div class="card-head">
          <h2>{{ actionsSection?.title || '快捷动作' }}</h2>
        </div>
        <div class="action-grid">
          <button
            v-for="action in actions"
            :key="action.label"
            type="button"
            class="action-card"
            :class="action.tone"
            :disabled="Boolean(actionLoading)"
            @click="runAction(action)"
          >
            <b>{{ actionLoading || action.label }}</b>
            <small v-if="action.detail">{{ action.detail }}</small>
          </button>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.dashboard-page { display: grid; gap: 16px; }
.dashboard-hero { display: flex; justify-content: space-between; gap: 22px; align-items: center; flex-wrap: wrap; padding: 24px; background: linear-gradient(120deg, color-mix(in srgb, var(--accent) 10%, var(--panel)), var(--panel) 58%); }
.hero-copy { min-width: 280px; flex: 1; }
.hero-copy h1 { margin: 0 0 8px; font-size: clamp(22px, 2.4vw, 30px); letter-spacing: -.03em; }
.hero-copy p { margin: 0; color: var(--muted); line-height: 1.65; }
.hero-tags { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.hero-metrics { display: flex; gap: 12px; flex-shrink: 0; flex-wrap: wrap; }
.hero-metrics > div { min-width: 96px; padding: 14px 16px; border: 1px solid var(--line); border-radius: var(--radius-sm); background: color-mix(in srgb, var(--panel) 82%, transparent); text-align: center; }
.hero-metrics b { display: block; font-size: 22px; color: var(--accent); font-variant-numeric: tabular-nums; }
.hero-metrics span { color: var(--muted); font-size: 12px; }
.hero-metrics .tone-ok { color: var(--ok); }
.hero-metrics .tone-warn { color: var(--warn); }
.hero-metrics .tone-bad { color: var(--bad); }
.weather-card {
  --weather-accent: var(--accent);
  position: relative;
  overflow: hidden;
  display: grid;
  grid-template-columns: 108px minmax(0, 1fr) auto;
  gap: 18px;
  align-items: center;
  padding: 20px 22px;
  border-color: color-mix(in srgb, var(--weather-accent) 26%, var(--line));
  background: linear-gradient(120deg, color-mix(in srgb, var(--weather-accent) 14%, var(--panel)), var(--panel) 58%);
}
.weather-theme-sun { --weather-accent: #f59e0b; }
.weather-theme-moon { --weather-accent: #818cf8; }
.weather-theme-cloud { --weather-accent: #38bdf8; }
.weather-theme-rain { --weather-accent: #38bdf8; }
.weather-theme-snow { --weather-accent: #bae6fd; }
.weather-theme-storm { --weather-accent: #a78bfa; }
.weather-theme-fog { --weather-accent: #94a3b8; }
.weather-card-glow {
  position: absolute;
  width: 280px;
  height: 280px;
  right: -90px;
  top: -145px;
  border-radius: 50%;
  pointer-events: none;
  background: radial-gradient(circle, color-mix(in srgb, var(--weather-accent) 30%, transparent), transparent 68%);
  animation: weather-glow 7s ease-in-out infinite;
}
.weather-icon-box {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 108px;
  height: 108px;
  border: 1px solid var(--line);
  border-radius: 26px;
  background: color-mix(in srgb, var(--panel-soft) 82%, transparent);
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text) 8%, transparent);
}
.weather-info { position: relative; z-index: 1; min-width: 0; }
.weather-location { display: flex; align-items: baseline; flex-wrap: wrap; gap: 10px; }
.weather-city { font-size: 19px; font-weight: 800; letter-spacing: -.02em; }
.weather-condition { color: var(--muted); font-size: 13px; }
.weather-temp-row { display: flex; align-items: baseline; gap: 12px; margin: 5px 0 10px; }
.weather-temp { font-size: 42px; line-height: 1; letter-spacing: -.04em; font-variant-numeric: tabular-nums; }
.weather-temp small { margin-left: 3px; font-size: 16px; color: var(--muted); }
.weather-feels { color: var(--muted); font-size: 13px; }
.weather-meta { display: flex; flex-wrap: wrap; gap: 8px 16px; color: var(--muted); font-size: 12px; line-height: 1.5; }
.weather-side {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
  background: color-mix(in srgb, var(--panel-soft) 78%, transparent);
}
.weather-live-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); animation: weather-pulse 1.8s ease-out infinite; }
.weather-forecast {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.weather-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 10px 6px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: color-mix(in srgb, var(--panel-soft) 72%, transparent);
  transition: transform .2s ease, border-color .2s ease, background .2s ease;
}
.weather-day:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--weather-accent) 38%, var(--line));
  background: color-mix(in srgb, var(--weather-accent) 8%, var(--panel-soft));
}
.weather-day svg { width: 34px; height: 34px; }
.wd-label { font-size: 12px; font-weight: 800; color: var(--text); }
.wd-text { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--muted); }
.wd-temp { font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.wd-temp b { color: var(--text); font-weight: 800; }
.wd-temp i { margin-left: 3px; color: var(--muted); font-style: normal; }
.wd-rain { font-size: 10px; color: color-mix(in srgb, var(--weather-accent) 72%, var(--muted)); white-space: nowrap; }
@keyframes weather-glow { 0%, 100% { transform: scale(1); opacity: .72; } 50% { transform: scale(1.08); opacity: 1; } }
@keyframes weather-pulse { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ok) 42%, transparent); } 70% { box-shadow: 0 0 0 8px transparent; } 100% { box-shadow: 0 0 0 0 transparent; } }
.loading-card, .error-card { padding: 22px; }
.error-card b { display: block; margin-bottom: 8px; }
.error-card p { color: var(--muted); margin: 0 0 14px; }
.skeleton-line { height: 14px; border-radius: 8px; margin: 12px 0; background: linear-gradient(90deg, var(--panel-soft), var(--line), var(--panel-soft)); background-size: 200% 100%; animation: shimmer 1.4s infinite; }
.skeleton-line.short { width: 180px; }
.skeleton-line.title { width: 42%; height: 24px; }
@keyframes shimmer { to { background-position: -200% 0; } }
.energy-card .card-head { margin-bottom: 16px; }
.ring-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(155px, 1fr)); gap: 13px; }
.ring-item { display: grid; justify-items: center; gap: 7px; padding: 15px 12px; border: 1px solid var(--line); border-radius: 16px; background: var(--panel-soft); text-align: center; }
.ring-wrap { position: relative; width: 112px; height: 112px; }
.ring-svg { width: 112px; height: 112px; transform: rotate(-90deg); }
.ring-track { fill: none; stroke: var(--line); stroke-width: 10; }
.ring-value { fill: none; stroke-width: 10; stroke-linecap: round; transition: stroke-dashoffset .45s var(--ease-out); }
.ring-center { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; }
.ring-center b { font-size: 21px; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.ring-center small { font-size: 11px; color: var(--muted); margin-left: 2px; }
.ring-item > b { font-size: 13px; }
.ring-item > small { color: var(--muted); font-size: 11px; line-height: 1.45; }
.stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(155px, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 7px; padding: 15px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.stat-card small { color: var(--muted); font-size: 11px; line-height: 1.45; }
.tone-ok { color: var(--ok); }
.tone-bad { color: var(--bad); }
.tone-warn { color: var(--warn); }
.tone-muted { color: var(--text); }
.dashboard-columns { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(280px, .65fr); gap: 16px; align-items: start; }
.chart-svg { width: 100%; height: auto; }
.grid-line { stroke: var(--line); stroke-width: 1; }
.chart-line { stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.chart-0 { stroke: var(--accent); }
.chart-1 { stroke: var(--ok); }
.chart-2 { stroke: var(--warn); }
.chart-3 { stroke: var(--bad); }
.chart-legend { display: flex; gap: 14px; flex-wrap: wrap; color: var(--muted); font-size: 12px; margin-top: 8px; }
.chart-legend i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; }
.legend-0 { background: var(--accent); }
.legend-1 { background: var(--ok); }
.legend-2 { background: var(--warn); }
.legend-3 { background: var(--bad); }
.bars-block { display: grid; gap: 14px; }
.bar-row { display: grid; gap: 7px; }
.bar-top { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; }
.bar-top b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bar-top span { color: var(--muted); white-space: nowrap; }
.bar-track { height: 9px; border-radius: 999px; background: var(--panel-soft); overflow: hidden; }
.bar-fill { height: 100%; border-radius: inherit; background: var(--accent); transition: width .35s var(--ease-out); }
.bar-fill.ok { background: var(--ok); }
.bar-fill.warn { background: var(--warn); }
.bar-fill.bad { background: var(--bad); }
.action-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.action-card { text-align: left; border: 1px solid var(--line); border-radius: 15px; padding: 15px; background: linear-gradient(135deg, var(--panel-soft), var(--panel)); color: var(--text); cursor: pointer; transition: transform .18s var(--ease-out), border-color .18s, box-shadow .18s; }
.action-card:hover:not(:disabled) { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 42%, var(--line)); box-shadow: var(--shadow); }
.action-card:disabled { opacity: .65; cursor: wait; }
.action-card b { display: block; margin-bottom: 6px; }
.action-card small { color: var(--muted); line-height: 1.5; }
.action-card.primary { border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); background: linear-gradient(135deg, var(--accent-soft), var(--panel)); }
@media (max-width: 1100px) {
  .dashboard-columns { grid-template-columns: 1fr; }
  .dashboard-hero { align-items: flex-start; flex-direction: column; }
  .hero-metrics { width: 100%; }
  .hero-metrics > div { flex: 1; }
}
@media (max-width: 760px) {
  .dashboard-page { gap: 12px; }
  .dashboard-hero { padding: 18px; }
  .hero-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; }
  .ring-grid, .stat-grid, .action-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ring-item { padding: 12px 8px; }
  .ring-wrap, .ring-svg { width: 96px; height: 96px; }
  .ring-center b { font-size: 18px; }
  .bar-top { flex-direction: column; gap: 3px; }
  .weather-card { grid-template-columns: 82px minmax(0, 1fr); gap: 14px; padding: 16px; }
  .weather-icon-box { width: 82px; height: 82px; border-radius: 20px; }
  .weather-icon-box svg { width: 72px; height: 72px; }
  .weather-side { display: none; }
  .weather-temp { font-size: 34px; }
  .weather-meta { gap: 6px 12px; }
  .weather-forecast { grid-template-columns: repeat(7, minmax(88px, 1fr)); overflow-x: auto; padding-bottom: 4px; scrollbar-width: thin; }
  .weather-day { min-width: 88px; }
}
@media (max-width: 430px) {
  .ring-grid, .stat-grid, .action-grid { grid-template-columns: 1fr; }
  .weather-card { grid-template-columns: 70px minmax(0, 1fr); }
  .weather-icon-box { width: 70px; height: 70px; }
  .weather-icon-box svg { width: 62px; height: 62px; }
  .weather-temp { font-size: 30px; }
  .weather-city { font-size: 17px; }
  .weather-meta { font-size: 11px; }
  .weather-forecast { grid-template-columns: repeat(7, minmax(78px, 1fr)); gap: 8px; }
  .weather-day { min-width: 78px; padding: 9px 5px; }
}
</style>
