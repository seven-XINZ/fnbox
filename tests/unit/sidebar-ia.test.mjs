import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const pagesSource = read('src/domain/pages.ts');
const navigationSource = read('web/src/config/navigation.ts');
const appShellSource = read('web/src/components/layout/AppShell.vue');
const paletteSource = read('web/src/components/layout/CommandPalette.vue');

function extractQuotedIds(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `缺少 ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `缺少 ${endMarker}`);
  return [...source.slice(start, end).matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
}

const navIds = extractQuotedIds(pagesSource, 'export const PAGE_GROUPS', '];');
const migratedIds = extractQuotedIds(navigationSource, 'export const MIGRATED_PAGE_IDS', ']);');
const hiddenIds = extractQuotedIds(navigationSource, 'export const SIDEBAR_HIDDEN_IDS', ']);');

test('侧边栏收纳重复、占位和高级入口，但不删除路由与导航契约', () => {
  assert.equal(navIds.length, 35);
  assert.equal(hiddenIds.length, 12);
  assert.equal(new Set(hiddenIds).size, hiddenIds.length);
  for (const id of hiddenIds) {
    assert.ok(navIds.includes(id), `${id} 必须仍是后端导航页面`);
    assert.ok(migratedIds.includes(id), `${id} 必须保留 Vue 外壳/路由迁移集合`);
  }
  assert.equal(navIds.filter((id) => !hiddenIds.includes(id)).length, 23);
});

test('AppShell 只渲染可见分组，命令面板继续搜索全部页面', () => {
  assert.match(appShellSource, /import \{ SIDEBAR_HIDDEN_IDS \} from '\.\.\/\.\.\/config\/navigation'/);
  assert.match(appShellSource, /const visibleGroups = computed/);
  assert.match(appShellSource, /SIDEBAR_HIDDEN_IDS\.has\(page\.id\)/);
  assert.match(appShellSource, /v-for="item in visibleGroups"/);
  assert.doesNotMatch(paletteSource, /SIDEBAR_HIDDEN_IDS/);
  assert.match(paletteSource, /session\.pages\.map/);
});

test('明确收纳的菜单均有可访问的兼容路由', () => {
  const routerSource = read('web/src/router/index.ts');
  const dynamicIds = extractQuotedIds(navigationSource, 'export const DYNAMIC_PAGES', '];');
  const dynamicHidden = hiddenIds.filter((id) => dynamicIds.includes(id));
  const staticHidden = hiddenIds.filter((id) => !dynamicIds.includes(id));

  assert.deepEqual(dynamicHidden.sort(), ['governance', 'insight', 'media', 'medialib', 'native', 'openapi', 'reports'].sort());
  assert.match(routerSource, /const dynamicRoutes/);
  for (const id of staticHidden) {
    assert.match(routerSource, new RegExp(`path:\\s*'/${id}'`), `${id} 缺少静态路由`);
  }
});
