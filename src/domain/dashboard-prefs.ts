import { AppError } from '../core/errors.js';
import { saveSettings, type Settings } from '../core/settings.js';

export interface DashboardPrefs {
  showGreeting: boolean;
  showWeather: boolean;
}

function pickBool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new AppError('FNBOX_BAD_REQUEST', `仪表盘设置 ${field} 必须是布尔值`);
  }
  return value;
}

export function normalizeDashboardPrefs(input: unknown): DashboardPrefs {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('FNBOX_BAD_REQUEST', '仪表盘设置必须是 JSON 对象');
  }
  const raw = input as Record<string, unknown>;
  return {
    showGreeting: pickBool(raw.showGreeting, 'showGreeting'),
    showWeather: pickBool(raw.showWeather, 'showWeather')
  };
}

export function saveDashboardPrefs(input: unknown): Settings {
  const dashboard = normalizeDashboardPrefs(input);
  return saveSettings({ dashboard });
}
