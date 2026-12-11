import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUiTheme } from '../../app/server/dist/domain/theme.js';

test('主题 JSON 只保留白名单字段并规范化', () => {
  const theme = normalizeUiTheme({
    version: 1,
    preset: 'pro-console',
    mode: 'light',
    density: 'compact',
    motion: 'subtle',
    radius: 10,
    accent: '#2563eb',
    accent2: '#0f766e',
    sidebar: 'expanded',
    background: 'solid',
    glass: false,
    evil: '<script>alert(1)</script>'
  });
  assert.deepEqual(theme, {
    preset: 'pro-console',
    mode: 'light',
    density: 'compact',
    motion: 'subtle',
    radius: 10,
    accent: '#2563eb',
    accent2: '#0f766e',
    sidebar: 'expanded',
    background: 'solid',
    glass: false
  });
});

test('主题非法枚举、颜色和圆角被拒绝', () => {
  assert.throws(() => normalizeUiTheme({ preset: 'evil' }), /preset/);
  assert.throws(() => normalizeUiTheme({ accent: 'red' }), /accent/);
  assert.throws(() => normalizeUiTheme({ radius: 99 }), /radius/);
  assert.throws(() => normalizeUiTheme({ glass: 'yes' }), /glass/);
  assert.throws(() => normalizeUiTheme('<script>'), /JSON/);
});
