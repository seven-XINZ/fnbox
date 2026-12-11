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

test('Modal 具备 Esc 关闭与焦点管理', () => {
  const modal = fs.readFileSync('web/src/components/Modal.vue', 'utf8');
  assert.match(modal, /Escape/);
  assert.match(modal, /aria-modal="true"/);
  assert.match(modal, /closeButton/);
  assert.match(modal, /previousFocus/);
  assert.match(modal, /ui\.confirm\.open/);
});

test('Toast 与全局确认框具备键盘和关闭契约', () => {
  const shell = fs.readFileSync('web/src/components/layout/AppShell.vue', 'utf8');
  assert.match(shell, /toast-close/);
  assert.match(shell, /dismissToast/);
  assert.match(shell, /role="status"/);
  assert.match(shell, /onShellKeydown/);
  assert.match(shell, /resolveConfirm\(false\)/);
});

test('移动卡片、弹窗操作栏与表单表格基础样式具备全局定义', () => {
  const css = fs.readFileSync('web/src/styles/ui-foundation.css', 'utf8');
  const mainCss = fs.readFileSync('web/src/styles/main.css', 'utf8');
  assert.match(css, /\.mobile-cards\s*\{[^}]*display:\s*none/);
  assert.match(css, /\.modal-actions\s*\{[^}]*justify-content:\s*flex-end/);
  assert.match(css, /\.status-pill\.ok/);
  assert.match(css, /\.btn\.mini\s*\{[^}]*padding:\s*4px\s*8px/);
  assert.match(css, /\.data-table\s*\{[^}]*width:\s*100%/);
  assert.match(css, /\.form-field\s*\{[^}]*display:\s*grid/);
  assert.match(css, /\.row-actions\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.small\s*\{[^}]*font-size:\s*12px/);
  assert.match(css, /\.mobile-item\s*\{[^}]*display:\s*grid/);
  assert.match(css, /\.mobile-head\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.mobile-meta\s*\{[^}]*color:\s*var\(--muted\)/);
  assert.match(mainCss, /\.muted\s*\{[^}]*color:\s*var\(--muted\)/);
});

test('前端使用自研组件外壳，不保留未使用 Naive UI 依赖', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const app = fs.readFileSync('web/src/App.vue', 'utf8');
  assert.equal(pkg.dependencies?.['naive-ui'], undefined);
  assert.doesNotMatch(app, /naive-ui/);
});
