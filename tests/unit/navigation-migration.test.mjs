import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pagesSource = fs.readFileSync(path.join(root, 'src/domain/pages.ts'), 'utf8');
const start = pagesSource.indexOf('export const PAGE_GROUPS');
const end = pagesSource.indexOf('];', start);
assert.ok(start >= 0 && end > start, 'PAGE_GROUPS 必须存在');
const pageBlock = pagesSource.slice(start, end);
const navIds = [...pageBlock.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
assert.equal(navIds.length, 35, '后端导航应保持 35 个一级页面');

const navigationSource = fs.readFileSync(path.join(root, 'web/src/config/navigation.ts'), 'utf8');
const routerSource = fs.readFileSync(path.join(root, 'web/src/router/index.ts'), 'utf8');
const appShellSource = fs.readFileSync(path.join(root, 'web/src/components/layout/AppShell.vue'), 'utf8');
const paletteSource = fs.readFileSync(path.join(root, 'web/src/components/layout/CommandPalette.vue'), 'utf8');
const firewallSource = fs.readFileSync(path.join(root, 'web/src/pages/FirewallPage.vue'), 'utf8');

test('35 个一级导航全部进入 Vue 外壳和路由', () => {
  assert.equal(navIds.length, 35);
  const dynamicIds = [...navigationSource.matchAll(/id:\s*'([a-z0-9-]+)'/g)].map((m) => m[1]);
  assert.match(routerSource, /const dynamicRoutes/);
  for (const id of navIds) {
    assert.match(navigationSource, new RegExp(`'${id}'`), `${id} 未加入迁移集合`);
    if (dynamicIds.includes(id)) {
      assert.match(routerSource, /path:\s*`\/\$\{page\.id\}`/, `${id} 缺少动态 Vue 路由`);
    } else {
      assert.match(routerSource, new RegExp(`path:\\s*'/${id}'`), `${id} 缺少 Vue 路由`);
    }
  }
  assert.match(routerSource, /path:\s*'\/map',\s*name:\s*'map',\s*component:\s*\(\)\s*=>\s*import\('\.\.\/pages\/firewall\/AccessMapTab\.vue'\)/);
  assert.doesNotMatch(firewallSource, /AccessMapTab|离线访问地图/);
});

test('旧版 iframe 与 /legacy 兼容路由已移除', () => {
  assert.ok(!fs.existsSync(path.join(root, 'web/src/pages/LegacyPage.vue')), 'LegacyPage.vue 应删除');
  assert.doesNotMatch(routerSource, /legacy/i);
  assert.doesNotMatch(appShellSource, /legacy/i);
  assert.doesNotMatch(paletteSource, /legacy/i);
  assert.match(routerSource, /path:\s*'\/:pathMatch\(\.\*\)\*',\s*redirect:\s*'\/dashboard'/);
});
