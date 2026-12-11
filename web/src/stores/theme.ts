import { defineStore } from 'pinia';
import { computed } from 'vue';
import type { GlobalThemeOverrides } from 'naive-ui';
import { api } from '../api/client';

export type PresetId = 'aurora-white' | 'nebula-dark' | 'aurora-mint' | 'pro-console';
export type ThemeMode = 'light' | 'dark';
export type Density = 'compact' | 'comfortable';
export type MotionLevel = 'off' | 'subtle' | 'standard' | 'cool';

export interface ThemePreset {
  id: PresetId;
  name: string;
  description: string;
  mode: ThemeMode;
  accent: string;
  accent2: string;
  radius: number;
  density: Density;
  motion: MotionLevel;
  background: 'solid' | 'grid' | 'aurora' | 'none';
  glass: boolean;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'aurora-white', name: '曜白极简', description: '白色卡片、柔和蓝、轻盈高级', mode: 'light', accent: '#2f6fed', accent2: '#8b5cf6', radius: 14, density: 'comfortable', motion: 'subtle', background: 'solid', glass: false },
  { id: 'nebula-dark', name: '深空酷黑', description: '深蓝黑、青蓝辉光、玻璃质感', mode: 'dark', accent: '#7aa2ff', accent2: '#22d3ee', radius: 14, density: 'comfortable', motion: 'standard', background: 'solid', glass: true },
  { id: 'aurora-mint', name: '极光青蓝', description: '青蓝紫极光、轻炫技背景', mode: 'dark', accent: '#2dd4bf', accent2: '#8b5cf6', radius: 16, density: 'comfortable', motion: 'cool', background: 'aurora', glass: true },
  { id: 'pro-console', name: '专业控制台', description: '1Panel 式高密度、中性灰、强信息层级', mode: 'light', accent: '#2563eb', accent2: '#0f766e', radius: 8, density: 'compact', motion: 'subtle', background: 'solid', glass: false }
];

interface ThemeState {
  preset: PresetId;
  mode: ThemeMode;
  density: Density;
  motion: MotionLevel;
  radius: number;
  accent: string;
  accent2: string;
  sidebar: 'expanded' | 'icon' | 'auto';
  background: 'solid' | 'grid' | 'aurora' | 'none';
  glass: boolean;
}

const STORAGE_KEY = 'fnbox38.theme.v1';

function defaults(): ThemeState {
  return {
    preset: 'aurora-white',
    mode: 'light',
    density: 'comfortable',
    motion: 'subtle',
    radius: 14,
    accent: '#2f6fed',
    accent2: '#8b5cf6',
    sidebar: 'expanded',
    background: 'solid',
    glass: false
  };
}

function load(): ThemeState {
  const base = defaults();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<ThemeState>;
    return { ...base, ...parsed };
  } catch {
    return base;
  }
}

export const useThemeStore = defineStore('theme', {
  state: (): ThemeState => load(),
  getters: {
    presetMeta(state): ThemePreset {
      return THEME_PRESETS.find((item) => item.id === state.preset) ?? THEME_PRESETS[0]!;
    },
    overrides(state): GlobalThemeOverrides {
      return {
        common: {
          primaryColor: state.accent,
          primaryColorHover: state.accent,
          primaryColorPressed: state.accent,
          primaryColorSuppl: state.accent,
          borderRadius: `${state.radius}px`,
          borderRadiusSmall: `${Math.max(6, state.radius - 4)}px`
        },
        Card: { borderRadius: `${state.radius}px` },
        Modal: { borderRadius: `${state.radius + 2}px` },
        Button: { borderRadiusMedium: `${Math.max(8, state.radius - 4)}px` }
      };
    }
  },
  actions: {
    apply(): void {
      const root = document.documentElement;
      root.dataset.theme = this.mode;
      root.dataset.preset = this.preset;
      root.dataset.density = this.density;
      root.dataset.motion = this.motion;
      root.dataset.sidebar = this.sidebar;
      root.dataset.background = this.background;
      root.dataset.glass = this.glass ? 'on' : 'off';
      root.style.setProperty('--accent', this.accent);
      root.style.setProperty('--accent-2', this.accent2);
      root.style.setProperty('--radius', `${this.radius}px`);
      root.style.setProperty('--row-h', this.density === 'compact' ? '40px' : '48px');
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.$state));
    },
    persistServer(): void {
      void api('/api/v1/settings/theme', { method: 'POST', body: JSON.stringify(this.$state) }).catch(() => {
        // 本地主题仍可用；服务端同步失败不打断当前操作。
      });
    },
    hydrate(raw: unknown): void {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      const parsed = raw as Record<string, unknown>;
      const allowed: Array<keyof ThemeState> = ['preset', 'mode', 'density', 'motion', 'radius', 'accent', 'accent2', 'sidebar', 'background', 'glass'];
      for (const key of allowed) {
        if (parsed[key] !== undefined) (this.$state as Record<string, unknown>)[key] = parsed[key];
      }
      this.apply();
    },
    setPreset(id: PresetId): void {
      const preset = THEME_PRESETS.find((item) => item.id === id);
      if (!preset) return;
      this.preset = id;
      this.mode = preset.mode;
      this.accent = preset.accent;
      this.accent2 = preset.accent2;
      this.radius = preset.radius;
      this.density = preset.density;
      this.motion = preset.motion;
      this.background = preset.background;
      this.glass = preset.glass;
      this.apply();
      this.persistServer();
    },
    update(patch: Partial<ThemeState>): void {
      Object.assign(this, patch);
      this.apply();
      this.persistServer();
    },
    exportJson(): string {
      return JSON.stringify({ version: 1, ...this.$state }, null, 2);
    },
    importJson(raw: string): void {
      const parsed = JSON.parse(raw) as Partial<ThemeState> & { version?: number };
      if (parsed.version !== 1) throw new Error('主题文件版本不支持');
      const allowed: Array<keyof ThemeState> = ['preset', 'mode', 'density', 'motion', 'radius', 'accent', 'accent2', 'sidebar', 'background', 'glass'];
      for (const key of allowed) {
        if (parsed[key] !== undefined) (this.$state as Record<string, unknown>)[key] = parsed[key];
      }
      this.apply();
      this.persistServer();
    },
    reset(): void {
      Object.assign(this, defaults());
      this.apply();
      this.persistServer();
    }
  }
});
