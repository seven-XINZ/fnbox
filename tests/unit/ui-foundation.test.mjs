import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

test('fnbox UI 基础体检脚本通过', () => {
  const output = execFileSync(process.execPath, ['scripts/ui-audit.mjs'], {
    cwd: process.cwd(),
    encoding: 'utf8'
  });
  assert.match(output, /UI 基础体检通过/);
});

test('UI 规范明确 NAS 管理面板边界', () => {
  const doc = fs.readFileSync('docs/ui-design-system.md', 'utf8');
  assert.match(doc, /fnbox/);
  assert.match(doc, /不照搬/);
  assert.match(doc, /只读/);
  assert.match(doc, /二次确认/);
  assert.match(doc, /app-craft-pro/);
});

test('前端入口加载 UI 基础样式', () => {
  const main = fs.readFileSync('web/src/main.ts', 'utf8');
  assert.match(main, /ui-foundation\.css/);
});
