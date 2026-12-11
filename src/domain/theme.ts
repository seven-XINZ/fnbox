import { AppError } from '../core/errors.js';
import { saveSettings, type Settings } from '../core/settings.js';

const PRESETS = new Set(['aurora-white', 'nebula-dark', 'aurora-mint', 'pro-console']);
const MODES = new Set(['light', 'dark']);
const DENSITIES = new Set(['compact', 'comfortable']);
const MOTIONS = new Set(['off', 'subtle', 'standard', 'cool']);
const SIDEBARS = new Set(['expanded', 'icon', 'auto']);
const BACKGROUNDS = new Set(['solid', 'grid', 'aurora', 'none']);
const HEX = /^#[0-9a-fA-F]{6}$/;

function pickEnum(value: unknown, allowed: Set<string>, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw new AppError('FNBOX_BAD_REQUEST', `主题字段 ${field} 不合法`, '只允许内置枚举值');
  }
  return value;
}

function pickHex(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw new AppError('FNBOX_BAD_REQUEST', `主题字段 ${field} 必须是 #rrggbb 颜色`, '例如 #2f6fed');
  }
  return value;
}

function pickBool(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new AppError('FNBOX_BAD_REQUEST', `主题字段 ${field} 必须是布尔值`);
  return value;
}

export function normalizeUiTheme(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('FNBOX_BAD_REQUEST', '主题数据必须是 JSON 对象');
  }
  const raw = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  const preset = pickEnum(raw.preset, PRESETS, 'preset');
  if (preset) out.preset = preset;
  const mode = pickEnum(raw.mode, MODES, 'mode');
  if (mode) out.mode = mode;
  const density = pickEnum(raw.density, DENSITIES, 'density');
  if (density) out.density = density;
  const motion = pickEnum(raw.motion, MOTIONS, 'motion');
  if (motion) out.motion = motion;
  const sidebar = pickEnum(raw.sidebar, SIDEBARS, 'sidebar');
  if (sidebar) out.sidebar = sidebar;
  const background = pickEnum(raw.background, BACKGROUNDS, 'background');
  if (background) out.background = background;

  const accent = pickHex(raw.accent, 'accent');
  if (accent) out.accent = accent;
  const accent2 = pickHex(raw.accent2, 'accent2');
  if (accent2) out.accent2 = accent2;

  const glass = pickBool(raw.glass, 'glass');
  if (glass !== undefined) out.glass = glass;

  if (raw.radius !== undefined) {
    const radius = Number(raw.radius);
    if (!Number.isInteger(radius) || radius < 8 || radius > 22) {
      throw new AppError('FNBOX_BAD_REQUEST', 'radius 必须是 8–22 的整数');
    }
    out.radius = radius;
  }

  return out;
}

export function saveUiTheme(input: unknown): Settings {
  const uiTheme = normalizeUiTheme(input);
  return saveSettings({ uiTheme });
}
