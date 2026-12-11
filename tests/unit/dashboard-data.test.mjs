import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dashboard = fs.readFileSync(path.join(root, 'web/src/pages/DashboardPage.vue'), 'utf8');
const pages = fs.readFileSync(path.join(root, 'src/domain/pages.ts'), 'utf8');

test('仪表盘只展示运行数据，不承载主题选择', () => {
  assert.doesNotMatch(dashboard, /THEME_PRESETS/);
  assert.doesNotMatch(dashboard, /theme\.setPreset/);
  assert.doesNotMatch(dashboard, /当前主题/);
  assert.doesNotMatch(dashboard, /theme-mini/);
});

test('仪表盘原生渲染后端数据区块', () => {
  assert.match(dashboard, /\/api\/v1\/pages\/dashboard/);
  assert.match(dashboard, /energySection/);
  assert.match(dashboard, /statsSection/);
  assert.match(dashboard, /chartSeries/);
  assert.match(dashboard, /visibleBars/);
  assert.match(dashboard, /actionsSection/);
  assert.match(dashboard, /useAutoRefresh/);
  assert.match(dashboard, /ring-grid/);
  assert.match(dashboard, /stat-grid/);
  assert.match(dashboard, /chart-svg/);
  assert.match(dashboard, /bars-block/);
  assert.match(dashboard, /action-grid/);
});

test('仪表盘容量区块过滤 Docker overlay 与伪文件系统挂载', () => {
  assert.match(dashboard, /\/docker\/overlay2\//);
  assert.match(dashboard, /sandboxdata\|runtimeio/);
  assert.match(pages, /isRealDiskMount/);
  assert.match(pages, /PSEUDO_MOUNT/);
  assert.match(pages, /d\.filter\(isRealDiskMount\)/);
});

test('问候语和天气由独立开关控制', () => {
  assert.match(dashboard, /useDashboardPrefsStore/);
  assert.match(dashboard, /prefs\.showGreeting/);
  assert.match(dashboard, /prefs\.showWeather/);
  assert.match(dashboard, /heroSubtitle/);
  assert.match(dashboard, /WeatherIcon/);
  assert.match(dashboard, /weather-card/);
  assert.match(dashboard, /weather-forecast/);
  assert.match(dashboard, /weatherForecast/);
  assert.match(dashboard, /day\.precipitationProbability/);

  const weatherDomain = fs.readFileSync(path.join(root, 'src/domain/weather.ts'), 'utf8');
  assert.match(weatherDomain, /forecast_days=7/);
  assert.match(weatherDomain, /precipitation_probability_max/);
  assert.match(weatherDomain, /normalizeWeatherPayload/);
  assert.match(weatherDomain, /forecast: WeatherDay\[\]/);

  const weatherIcon = fs.readFileSync(path.join(root, 'web/src/components/WeatherIcon.vue'), 'utf8');
  assert.match(weatherIcon, /wi-sun/);
  assert.match(weatherIcon, /wi-rain/);
  assert.match(weatherIcon, /wi-snow/);
  assert.match(weatherIcon, /wi-bolt/);
  assert.match(weatherIcon, /wi-fog/);
  assert.match(weatherIcon, /@keyframes/);

  const settings = fs.readFileSync(path.join(root, 'web/src/pages/SettingsPage.vue'), 'utf8');
  assert.match(settings, /仪表盘显示/);
  assert.match(settings, /dashboardPrefs\.showGreeting/);
  assert.match(settings, /dashboardPrefs\.showWeather/);
  assert.match(settings, /未来一周/);

  const store = fs.readFileSync(path.join(root, 'web/src/stores/dashboardPrefs.ts'), 'utf8');
  assert.match(store, /showGreeting: boolean/);
  assert.match(store, /showWeather: boolean/);
  assert.match(store, /\/api\/v1\/settings\/dashboard/);

  const server = fs.readFileSync(path.join(root, 'src/server.ts'), 'utf8');
  assert.match(server, /\/api\/v1\/settings\/dashboard/);
  assert.match(server, /saveDashboardPrefs/);
});
