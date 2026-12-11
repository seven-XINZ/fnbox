#!/usr/bin/env node
/**
 * fnbox UI foundation audit.
 * 零依赖静态检查：只校验 NAS 管理面板必须保留的基础体验，不替代浏览器/真机验收。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = path.join(root, 'web');

function walk(dir, predicate) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...walk(full, predicate));
    } else if (predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

const files = [
  path.join(webRoot, 'index.html'),
  ...walk(path.join(webRoot, 'src'), (file) => /\.(?:vue|ts|css|html)$/.test(file))
];

const sources = new Map(files.map((file) => [file, fs.readFileSync(file, 'utf8')]));
const all = [...sources.values()].join('\n');
const cssFiles = files.filter((file) => file.endsWith('.css'));
const css = cssFiles.map((file) => sources.get(file)).join('\n');
const html = sources.get(path.join(webRoot, 'index.html')) ?? '';
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const findings = [];
let score = 100;

function add(level, id, title, detail, penalty = 0) {
  if (level === 'FAIL') score = Math.max(0, score - penalty);
  findings.push({ level, id, title, detail });
}

function has(pattern, source = all) {
  return pattern.test(source);
}

function hasCss(pattern) {
  return pattern.test(css);
}

if (has(/viewport-fit\s*=\s*cover/i, html)) {
  add('PASS', 'U01', '移动端 viewport-fit=cover 已配置');
} else {
  add('FAIL', 'U01', '缺少 viewport-fit=cover', 'web/index.html 必须允许安全区布局', 10);
}

if (hasCss(/\b100dvh\b/)) {
  add('PASS', 'U02', '使用 100dvh 动态视口高度');
} else {
  add('FAIL', 'U02', '缺少 100dvh', '移动端地址栏伸缩时避免 100vh 裁切', 10);
}

if (!hasCss(/\b100vh\b/)) {
  add('PASS', 'U03', 'CSS 未使用脆弱的 100vh');
} else {
  add('FAIL', 'U03', 'CSS 中仍存在 100vh', '改为 100dvh 或在桌面端显式限定', 8);
}

if (hasCss(/env\(\s*safe-area-inset-(?:top|bottom)/i)) {
  add('PASS', 'U04', '已接入安全区变量');
} else {
  add('FAIL', 'U04', '缺少 safe-area-inset', '移动端顶栏、底栏和弹层需要避让刘海/Home 指示条', 8);
}

if (hasCss(/-webkit-tap-highlight-color\s*:\s*transparent/i)) {
  add('PASS', 'U05', '已移除移动端点击高亮块');
} else {
  add('FAIL', 'U05', '缺少 -webkit-tap-highlight-color', '交互元素需要透明点击高亮', 5);
}

if (hasCss(/user-select\s*:\s*none/i) && hasCss(/touch-action\s*:\s*manipulation/i)) {
  add('PASS', 'U06', '交互元素触控底座完整');
} else {
  add('FAIL', 'U06', '缺少 user-select/touch-action 底座', '按钮、导航和标签需要禁止误选并消除双击延迟', 8);
}

if (hasCss(/overscroll-behavior(?:-y|-x)?\s*:\s*(?:contain|none)/i)) {
  add('PASS', 'U07', '已锁定滚动穿透');
} else {
  add('FAIL', 'U07', '缺少 overscroll-behavior', '抽屉、表格和弹层滚动应限制在容器内', 6);
}

if (hasCss(/font-size\s*:\s*16px\s*!important/i) || hasCss(/@media[\s\S]{0,240}input[\s\S]{0,240}font-size\s*:\s*16px/i)) {
  add('PASS', 'U08', '移动端输入框字号至少 16px');
} else {
  add('FAIL', 'U08', '移动端输入框可能触发 iOS 自动放大', '在 max-width:900px 媒体查询中把 input/textarea/select 设为 16px', 8);
}

if (hasCss(/prefers-reduced-motion\s*:\s*reduce/i)) {
  add('PASS', 'U09', '具备减少动态效果降级');
} else {
  add('FAIL', 'U09', '缺少 prefers-reduced-motion', '动效必须提供无障碍降级', 8);
}

if (hasCss(/tabular-nums/i)) {
  add('PASS', 'U10', '监控数字使用等宽数字');
} else {
  add('FAIL', 'U10', '缺少 tabular-nums', 'CPU、内存、网络和时间数字应锁定等宽，避免刷新时左右跳动', 6);
}

if (hasCss(/min-height\s*:\s*var\(--tap-target\)|min-height\s*:\s*44px/i)) {
  add('PASS', 'U11', '移动端触控热区基线为 44px');
} else {
  add('WARN', 'U11', '未显式声明 44px 触控热区', '移动端按钮、导航和标签建议至少 44×44px', 4);
}

if (hasCss(/:active[^{]*\{[\s\S]{0,160}transform\s*:\s*scale/i)) {
  add('PASS', 'U12', '交互元素具备按压缩放反馈');
} else {
  add('WARN', 'U12', '缺少 :active 缩放反馈', '按钮和导航应有即时按压反馈', 3);
}

if (!has(/@import\s+url\([^)]*fonts\.googleapis\.com/i)) {
  add('PASS', 'U13', '未阻塞首屏加载 Google Fonts');
} else {
  add('FAIL', 'U13', '存在 Google Fonts @import', 'NAS 内网/离线环境不应依赖外部字体阻塞首屏', 8);
}

if (!has(/text-decoration(?:-line)?\s*:\s*[^;]*line-through/i)) {
  add('PASS', 'U14', '未使用删除线表达完成状态');
} else {
  add('FAIL', 'U14', '存在 text-decoration: line-through', 'fnbox 任务/告警状态应使用状态胶囊、时间戳和审计信息，不使用删除线', 6);
}

const emojiLines = [];
for (const [file, source] of sources) {
  source.split(/\r?\n/).forEach((line, index) => {
    if (/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(line)) emojiLines.push(`${path.relative(root, file)}:${index + 1}`);
  });
}
if (emojiLines.length === 0) {
  add('PASS', 'U15', 'UI 未使用 Emoji 作为图标');
} else {
  add('WARN', 'U15', `发现 ${emojiLines.length} 行 Emoji`, '图标统一使用线性 SVG；Emoji 仅可用于用户内容且需确认', 3);
}

const modalSource = sources.get(path.join(webRoot, 'src/components/Modal.vue')) ?? '';
const shellSource = sources.get(path.join(webRoot, 'src/components/layout/AppShell.vue')) ?? '';

if (/Escape/.test(modalSource) && /aria-modal="true"/.test(modalSource) && /closeButton/.test(modalSource) && /ui\.confirm\.open/.test(modalSource)) {
  add('PASS', 'U16', 'Modal 支持 Esc、aria-modal、焦点管理与确认框优先级');
} else {
  add('FAIL', 'U16', 'Modal 缺少键盘或焦点契约', '通用弹窗应支持 Esc 关闭、aria-modal、关闭按钮焦点，并避免抢占全局确认框 Esc', 8);
}

if (/toast-close/.test(shellSource) && /dismissToast/.test(shellSource) && /role="status"/.test(shellSource)) {
  add('PASS', 'U17', 'Toast 支持手动关闭和状态语义');
} else {
  add('FAIL', 'U17', 'Toast 缺少关闭按钮或 status 语义', '提示条应可手动关闭并被辅助技术识别为状态消息', 6);
}

if (/\.toast-close/.test(css) && /\.empty-state/.test(css) && /\.error-card/.test(css) && /\.state-pill/.test(css)) {
  add('PASS', 'U18', '反馈组件具备全局基础样式');
} else {
  add('FAIL', 'U18', '缺少 Toast/空态/错误态/状态胶囊基础样式', 'ui-foundation.css 应提供全局兜底样式', 6);
}

if (/onShellKeydown[\s\S]{0,280}resolveConfirm\(false\)/.test(shellSource)) {
  add('PASS', 'U19', '全局确认框支持 Esc 取消');
} else {
  add('FAIL', 'U19', '全局确认框缺少 Esc 取消', '高危确认弹窗应允许键盘取消', 6);
}

if (/\.num/.test(css) && /\.stat-card b/.test(css) && /\.metric-tile b/.test(css)) {
  add('PASS', 'U20', '指标数字统一等宽对齐');
} else {
  add('FAIL', 'U20', '缺少指标数字 tabular-nums 契约', '监控指标和统计卡应使用等宽数字', 5);
}

const pageSources = files
  .filter((file) => file.startsWith(path.join(webRoot, 'src', 'pages')))
  .map((file) => sources.get(file) ?? '')
  .join('\n');
if (!/^\.empty-row\s*\{/m.test(pageSources)) {
  add('PASS', 'U21', '页面空态样式已收敛到全局基础类');
} else {
  add('WARN', 'U21', '仍有页面 scoped .empty-row 重复定义', '新页面应优先使用 ui-foundation.css 的全局空态样式', 3);
}

const dockerFirewallSources = files
  .filter((file) =>
    file.startsWith(path.join(webRoot, 'src', 'pages', 'docker')) ||
    file.startsWith(path.join(webRoot, 'src', 'pages', 'firewall')) ||
    file.endsWith(path.join('pages', 'DockerPage.vue'))
  )
  .map((file) => sources.get(file) ?? '')
  .join('\n');
if (!/\.state-pill\.(ok|warn|bad|danger|muted|info)\s*\{/.test(dockerFirewallSources)) {
  add('PASS', 'U22', 'Docker 与防火墙状态胶囊语义已收敛');
} else {
  add('FAIL', 'U22', 'Docker/防火墙仍有重复状态胶囊色调定义', '语义色应优先使用 ui-foundation.css 全局 .state-pill 变体', 5);
}

const systemStatePillNames = [
  'AlertsPage.vue',
  'CertsPage.vue',
  'DatabasesPage.vue',
  'FirewallPage.vue',
  'GuardPage.vue',
  'GuidePage.vue',
  'MonitorPage.vue',
  'SitesPage.vue',
  'TasksPage.vue'
];
const systemStatePillSources = files
  .filter((file) => systemStatePillNames.some((name) => file.endsWith(path.join('pages', name))))
  .map((file) => sources.get(file) ?? '')
  .join('\n');
if (!/\.state-pill\.(ok|warn|bad|danger|muted|info|applied|planned|failed)\s*\{/.test(systemStatePillSources)) {
  add('PASS', 'U23', '系统与告警页面状态胶囊语义已收敛');
} else {
  add('FAIL', 'U23', '系统/告警页面仍有重复状态胶囊色调定义', '语义色应优先使用 ui-foundation.css 全局 .state-pill 变体', 5);
}

const scopedStatusPillSources = files
  .filter((file) => !file.endsWith(path.join('styles', 'ui-foundation.css')))
  .map((file) => sources.get(file) ?? '')
  .join('\n');
if (!/\.status-pill\.(ok|warn|bad|danger|muted|info)\s*\{/.test(scopedStatusPillSources)) {
  add('PASS', 'U24', 'status-pill 别名语义已收敛到全局状态胶囊');
} else {
  add('FAIL', 'U24', '仍有 scoped status-pill 色调定义', 'status-pill 应复用 ui-foundation.css 的全局语义变体', 5);
}

const globalLayoutReady = /\.mobile-cards\s*\{[^}]*display:\s*none/.test(css) &&
  /\.modal-actions\s*\{[^}]*justify-content:\s*flex-end/.test(css);
const duplicateMobileCards = /^\.mobile-cards\s*\{\s*display:\s*none\s*;\s*\}/m.test(pageSources);
const duplicateModalActions = /^\.modal-actions\s*\{[^}]*justify-content\s*:\s*flex-end/m.test(pageSources);
if (globalLayoutReady && !duplicateMobileCards && !duplicateModalActions) {
  add('PASS', 'U25', '移动卡片与弹窗操作栏基础布局已收敛');
} else {
  add('FAIL', 'U25', '移动卡片或弹窗操作栏仍有重复页面定义', '桌面隐藏和操作栏布局应优先使用 ui-foundation.css 全局类', 4);
}

const naiveSource = files
  .filter((file) => file.endsWith('.ts') || file.endsWith('.vue'))
  .map((file) => sources.get(file) ?? '')
  .join('\n');
if (!packageJson.dependencies?.['naive-ui'] && !/from ['"]naive-ui['"]/.test(naiveSource)) {
  add('PASS', 'U26', '未保留未使用的 Naive UI 运行时');
} else {
  add('FAIL', 'U26', '仍保留未使用的 Naive UI 依赖或导入', '当前前端使用自研组件与 CSS 变量；如重新引入组件库，应先落地实际组件', 8);
}

const globalLayoutBaseReady = /\.btn\.mini\s*\{[^}]*padding:\s*4px\s*8px/.test(css) &&
  /\.data-table\s*\{[^}]*width:\s*100%/.test(css) &&
  /\.form-field\s*\{[^}]*display:\s*grid/.test(css);
const duplicateDataTableBase = /^\.data-table\s*\{[^}]*width:\s*100%/m.test(pageSources);
const duplicateMiniButton = /^\.btn\.mini\s*\{/m.test(pageSources);
const duplicateFormFieldBase = /^\.form-field\s*\{[^}]*display:\s*grid/m.test(pageSources);
if (globalLayoutBaseReady && !duplicateDataTableBase && !duplicateMiniButton && !duplicateFormFieldBase) {
  add('PASS', 'U27', '表格、小按钮与表单字段基础样式已收敛');
} else {
  add('FAIL', 'U27', '表格、小按钮或表单字段仍有重复基础定义', '基础布局应优先使用 ui-foundation.css 全局类，页面只保留密度和特殊覆盖', 5);
}

const globalUtilityReady = /\.row-actions\s*\{[^}]*display:\s*flex/.test(css) &&
  /\.small\s*\{[^}]*font-size:\s*12px/.test(css) &&
  /\.muted\s*\{[^}]*color:\s*var\(--muted\)/.test(css);
const duplicateRowActions = /^\.row-actions\s*\{[^}]*display:\s*flex/m.test(pageSources);
const duplicateSmallBase = /^\.small\s*\{[^}]*font-size:\s*12px/m.test(pageSources);
const duplicateMutedBase = /^\.muted\s*\{[^}]*color:\s*var\(--muted\)/m.test(pageSources);
if (globalUtilityReady && !duplicateRowActions && !duplicateSmallBase && !duplicateMutedBase) {
  add('PASS', 'U28', '行操作、小字与弱化文本工具类已收敛');
} else {
  add('FAIL', 'U28', '行操作、小字或弱化文本仍有重复基础定义', '通用工具类应集中在全局样式，页面仅保留 nowrap、字号等场景覆盖', 4);
}

const globalMobileBaseReady = /\.mobile-item\s*\{[^}]*display:\s*grid/.test(css) &&
  /\.mobile-head\s*\{[^}]*display:\s*flex/.test(css) &&
  /\.mobile-meta\s*\{[^}]*color:\s*var\(--muted\)/.test(css);
const duplicateMobileItemBase = /^\.mobile-item\s*\{[^}]*display:\s*grid/m.test(pageSources);
const duplicateMobileHeadBase = /^\.mobile-head\s*\{[^}]*display:\s*flex/m.test(pageSources);
const duplicateMobileMetaBase = /^\.mobile-meta\s*\{[^}]*color:\s*var\(--muted\)/m.test(pageSources);
if (globalMobileBaseReady && !duplicateMobileItemBase && !duplicateMobileHeadBase && !duplicateMobileMetaBase) {
  add('PASS', 'U29', '移动端卡片结构基础样式已收敛');
} else {
  add('FAIL', 'U29', '移动端卡片结构仍有重复基础定义', '卡片布局由全局类承载，页面只保留边框、间距、对齐和列表型覆盖', 5);
}

const failCount = findings.filter((item) => item.level === 'FAIL').length;
const warnCount = findings.filter((item) => item.level === 'WARN').length;

console.log('\n=== fnbox UI 基础体检（NAS 管理面板裁剪版） ===');
console.log(`综合得分：${score} / 100 | FAIL: ${failCount} | WARN: ${warnCount}\n`);
for (const item of findings) {
  const icon = item.level === 'PASS' ? '[PASS]' : item.level === 'WARN' ? '[WARN]' : '[FAIL]';
  console.log(`${icon} ${item.id} ${item.title}`);
  if (item.level !== 'PASS') console.log(`       -> ${item.detail}`);
}
console.log('');

if (failCount === 0 && score >= 90) {
  console.log('✅ UI 基础体检通过；仍需真实浏览器、手机视口和性能验收。');
  process.exit(0);
}
console.log('⚠️ UI 基础体检未通过，请先修复 FAIL 项。');
process.exit(failCount > 0 ? 2 : 0);
