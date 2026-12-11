import { defineStore } from 'pinia';
import { api } from '../api/client';

interface DashboardPrefsState {
  showGreeting: boolean;
  showWeather: boolean;
}

const STORAGE_KEY = 'fnbox38.dashboard-prefs.v1';

function defaults(): DashboardPrefsState {
  return { showGreeting: true, showWeather: true };
}

function load(): DashboardPrefsState {
  const base = defaults();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<DashboardPrefsState>;
    return {
      showGreeting: typeof parsed.showGreeting === 'boolean' ? parsed.showGreeting : base.showGreeting,
      showWeather: typeof parsed.showWeather === 'boolean' ? parsed.showWeather : base.showWeather
    };
  } catch {
    return base;
  }
}

export const useDashboardPrefsStore = defineStore('dashboard-prefs', {
  state: (): DashboardPrefsState => load(),
  actions: {
    persistLocal(): void {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.$state));
    },
    hydrate(raw: unknown): void {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      const parsed = raw as Record<string, unknown>;
      if (typeof parsed.showGreeting === 'boolean') this.showGreeting = parsed.showGreeting;
      if (typeof parsed.showWeather === 'boolean') this.showWeather = parsed.showWeather;
      this.persistLocal();
    },
    update(patch: Partial<DashboardPrefsState>): void {
      Object.assign(this, patch);
      this.persistLocal();
      void api('/api/v1/settings/dashboard', {
        method: 'POST',
        body: JSON.stringify({ showGreeting: this.showGreeting, showWeather: this.showWeather })
      }).catch(() => {
        // 服务端同步失败时保留本机偏好，下次进入仍可使用。
      });
    },
    reset(): void {
      this.update(defaults());
    }
  }
});
