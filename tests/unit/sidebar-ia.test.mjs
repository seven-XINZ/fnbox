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
const mainCssSource = read('web/src/styles/main.css');
const sitesPage = read('web/src/pages/SitesPage.vue');
const dockerPage = read('web/src/pages/DockerPage.vue');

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
  assert.equal(navIds.length, 36);
  assert.equal(hiddenIds.length, 7);
  assert.equal(new Set(hiddenIds).size, hiddenIds.length);
  for (const id of hiddenIds) {
    assert.ok(navIds.includes(id), `${id} 必须仍是后端导航页面`);
    assert.ok(migratedIds.includes(id), `${id} 必须保留 Vue 外壳/路由迁移集合`);
  }
  assert.equal(navIds.filter((id) => !hiddenIds.includes(id)).length, 29);
});

test('服务管理组承载网站、Docker、数据库和终端嵌套导航', () => {
  assert.match(pagesSource, /name: '服务管理', pages: \['docker', 'databases', 'sites', 'terminal', 'tasks', 'backups'\]/);
  assert.match(pagesSource, /name: '系统与设置', pages: \['hardware', 'credentials', 'settings'\]/);
  assert.match(navigationSource, /export const SERVICE_NAV_TREE/);
  assert.match(navigationSource, /path: '\/sites\?tab=certs'/);
  assert.match(navigationSource, /path: '\/sites\?tab=dns'/);
  assert.match(navigationSource, /path: '\/sites\?tab=logs'/);
  assert.match(navigationSource, /path: '\/docker\?tab=containers'/);
  assert.match(navigationSource, /path: '\/docker\?tab=compose'/);
  assert.match(navigationSource, /path: '\/docker\?tab=volumes'/);
  assert.match(appShellSource, /v-for="parent in SERVICE_NAV_TREE"/);
  assert.match(appShellSource, /class="service-nav-child"/);
  assert.match(appShellSource, /serviceRemainingPages\(item\.pages\)/);
  assert.match(sitesPage, /useRoute\(\)/);
  assert.match(sitesPage, /route\.query\.tab/);
  assert.match(dockerPage, /useRoute\(\)/);
  assert.match(dockerPage, /route\.query\.tab/);
  assert.match(mainCssSource, /\.service-nav-children/);
});

test('AI 工作台导航重新设计为突出主入口与二级能力', () => {
  const aiBlock = navigationSource.slice(navigationSource.indexOf('export const AI_NAV_ITEMS'), navigationSource.indexOf('// 后端 /api/v1/pages'));
  for (const id of ['assistant', 'insight', 'reports', 'automate', 'governance']) {
    assert.match(aiBlock, new RegExp(`id:\\s*'${id}'`), `AI 导航缺少 ${id}`);
    assert.ok(!hiddenIds.includes(id), `${id} 不应继续隐藏`);
  }
  assert.match(appShellSource, /AI_NAV_ITEMS/);
  assert.match(appShellSource, /aiNavItems/);
  assert.match(appShellSource, /ai-nav-group/);
  assert.match(appShellSource, /AI 工作台/);
  assert.match(appShellSource, /activePath === '\/assistant'/);
  assert.match(appShellSource, /activePath === '\/files'/);
  assert.match(mainCssSource, /\.mobilebar[\s\S]*?repeat\(6,\s*1fr\)/);
});

test('普通导航分组统一图标、描述和卡片样式', () => {
  const iconStart = navigationSource.indexOf('export const NAV_ICON_PATHS');
  const iconEnd = navigationSource.indexOf('// 后端 /api/v1/pages', iconStart);
  assert.ok(iconStart >= 0 && iconEnd > iconStart, '缺少 NAV_ICON_PATHS');
  const iconBlock = navigationSource.slice(iconStart, iconEnd);
  const aiIds = new Set(['assistant', 'insight', 'reports', 'automate', 'governance']);
  const visibleNormalIds = navIds.filter((id) => !hiddenIds.includes(id) && !aiIds.has(id));
  assert.equal(visibleNormalIds.length, 24);
  for (const id of visibleNormalIds) {
    assert.match(iconBlock, new RegExp(`^\\s*${id}:\\s*'`, 'm'), `普通导航缺少图标：${id}`);
  }
  assert.match(appShellSource, /NAV_GROUP_META/);
  assert.match(appShellSource, /nav-group-icon/);
  assert.match(appShellSource, /nav-group-text/);
  assert.match(appShellSource, /nav-group-count/);
  assert.match(appShellSource, /nav-icon/);
  assert.match(appShellSource, /nav-label/);
  assert.match(mainCssSource, /\.nav-group\s*\{[\s\S]*?border-radius:\s*16px/);
  assert.match(mainCssSource, /\[data-sidebar="icon"\][\s\S]*?\.nav-label/);
});

test('侧边栏分组子菜单可折叠并保留无障碍状态', () => {
  assert.match(appShellSource, /GROUP_COLLAPSE_STORAGE_KEY/);
  assert.match(appShellSource, /const groupOverrides/);
  assert.match(appShellSource, /function isGroupCollapsed/);
  assert.match(appShellSource, /function toggleGroup/);
  assert.match(appShellSource, /return name !== activeGroupName\.value/);
  assert.match(appShellSource, /:aria-expanded="!isGroupCollapsed\(item\.name\)"/);
  assert.match(appShellSource, /:aria-controls="`nav-group-\$\{index\}`"/);
  assert.match(appShellSource, /class="nav-group-body/);
  assert.match(appShellSource, /nav-chevron/);
  assert.match(appShellSource, /localStorage\.setItem\(GROUP_COLLAPSE_STORAGE_KEY/);
  assert.match(mainCssSource, /\.nav-group-body\.collapsed/);
  assert.match(mainCssSource, /\.nav-group-head\.collapsed \.nav-chevron/);
});

test('AppShell 只渲染可见分组，命令面板继续搜索全部页面', () => {
  assert.match(appShellSource, /import \{[^}]*SIDEBAR_HIDDEN_IDS[^}]*\} from '\.\.\/\.\.\/config\/navigation'/);
  assert.match(appShellSource, /const visibleGroups = computed/);
  assert.match(appShellSource, /SIDEBAR_HIDDEN_IDS\.has\(page\.id\)/);
  assert.match(appShellSource, /v-for="\(item, index\) in visibleGroups"/);
  assert.doesNotMatch(paletteSource, /SIDEBAR_HIDDEN_IDS/);
  assert.match(paletteSource, /session\.pages\.map/);
});

test('明确收纳的菜单均有可访问的兼容路由', () => {
  const routerSource = read('web/src/router/index.ts');
  const dynamicIds = extractQuotedIds(navigationSource, 'export const DYNAMIC_PAGES', '];');
  const dynamicHidden = hiddenIds.filter((id) => dynamicIds.includes(id));
  const staticHidden = hiddenIds.filter((id) => !dynamicIds.includes(id));

  assert.deepEqual(dynamicHidden.sort(), ['media', 'native', 'openapi'].sort());
  assert.match(routerSource, /const dynamicRoutes/);
  for (const id of staticHidden) {
    assert.match(routerSource, new RegExp(`path:\\s*'/${id}'`), `${id} 缺少静态路由`);
  }
});
