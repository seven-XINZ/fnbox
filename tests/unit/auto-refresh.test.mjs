import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const webSrc = path.join(root, 'web/src');

function listVueFiles(dir = webSrc) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.vue'))
    .map((entry) => path.join(entry.parentPath ?? dir, entry.name));
}

const vueSources = listVueFiles().map((file) => ({
  file: path.relative(root, file),
  source: fs.readFileSync(file, 'utf8')
}));

test('新版界面不再暴露手动局部刷新入口和说明', () => {
  const forbidden = [
    '局部刷新',
    '刷新目录',
    '刷新列表',
    '刷新回收站',
    '刷新日志',
    '手动刷新',
    '数据不整页刷新',
    '不刷新页面',
    '局部加载'
  ];
  for (const { file, source } of vueSources) {
    for (const phrase of forbidden) {
      assert.doesNotMatch(source, new RegExp(phrase), `${file} 仍包含手动刷新文案：${phrase}`);
    }
    assert.doesNotMatch(source, /v-model="autoRefresh"/, `${file} 不应再保留手动自动刷新开关`);
  }
});

test('主要数据页接入静默自动刷新组合式函数', () => {
  const expected = [
    'web/src/pages/DynamicPage.vue',
    'web/src/pages/DashboardPage.vue',
    'web/src/pages/AlertsPage.vue',
    'web/src/pages/TasksPage.vue',
    'web/src/pages/GuidePage.vue',
    'web/src/pages/GuardPage.vue',
    'web/src/pages/FirewallPage.vue',
    'web/src/pages/FilesPage.vue',
    'web/src/pages/DatabasesPage.vue',
    'web/src/pages/SitesPage.vue',
    'web/src/pages/CertsPage.vue',
    'web/src/pages/DockerPage.vue',
    'web/src/pages/TerminalPage.vue',
    'web/src/pages/AppStorePage.vue',
    'web/src/pages/sites/SiteExtrasTab.vue'
  ];
  for (const relativeFile of expected) {
    const source = fs.readFileSync(path.join(root, relativeFile), 'utf8');
    assert.match(source, /useAutoRefresh/, `${relativeFile} 未接入 useAutoRefresh`);
    assert.match(source, /useAutoRefresh\([\s\S]*?\)/, `${relativeFile} 未调用 useAutoRefresh`);
  }
});

test('自动刷新组合式函数兼容历史三参数调用', () => {
  const source = fs.readFileSync(path.join(webSrc, 'composables/useAutoRefresh.ts'), 'utf8');
  assert.match(source, /second\?: number \| AutoRefreshOptions/);
  assert.match(source, /typeof second === 'number'/);
  assert.match(source, /\.\.\.\(third \?\? \{\}\), intervalMs: second/);
  assert.match(source, /: \(second \?\? \{\}\)/);
});

test('监控和日志保留内置定时轮询且不再提供手动开关', () => {
  for (const relativeFile of ['web/src/pages/MonitorPage.vue', 'web/src/pages/LogsPage.vue']) {
    const source = fs.readFileSync(path.join(root, relativeFile), 'utf8');
    assert.match(source, /setInterval/);
    assert.doesNotMatch(source, /autoRefresh/);
  }
});
