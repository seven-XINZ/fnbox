#!/usr/bin/env node
/**
 * 阶段 1 P1-03：汇总 1.6.4 历史 Playwright 运行时元素清单与当前 Vue 源码静态入口。
 *
 * 注意：历史运行时证据来自 qa/full-inspection/output-1.6.4，不能替代重构分支重新巡检。
 * 本脚本只做只读汇总，输出 JSON + Markdown，供权限/审计矩阵和后续 Playwright 脚本使用。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const qaDir = path.join(root, 'qa/full-inspection/output-1.6.4');
const resultsFile = path.join(qaDir, 'results.json');
const webRoot = path.join(root, 'web/src');
const outJson = path.join(root, 'docs/rebuild/ui-element-inventory.generated.json');
const outMd = path.join(root, 'docs/rebuild/ui-element-inventory.md');

const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
const routeByIndex = new Map((results.routes ?? []).map((r) => [r.index, r]));

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.vue')) out.push(full);
  }
  return out;
}

function countMatches(text, regex) {
  return [...text.matchAll(regex)].length;
}

const staticFiles = walk(webRoot).map((file) => {
  const text = fs.readFileSync(file, 'utf8');
  return {
    file: path.relative(root, file),
    buttons: countMatches(text, /<button\b/g),
    links: countMatches(text, /<a\b|<router-link\b/g),
    roleButtons: countMatches(text, /role=["']button["']/g),
    clickHandlers: countMatches(text, /@click\b/g),
    inputs: countMatches(text, /<input\b/g),
    selects: countMatches(text, /<select\b/g),
    textareas: countMatches(text, /<textarea\b/g),
    secretInputs: countMatches(text, /<SecretInput\b/g),
    copyReferences: countMatches(text, /navigator\.clipboard|copyText|复制/g),
    modals: countMatches(text, /<Modal\b/g),
    drawers: countMatches(text, /drawer|Drawer/g),
  };
}).sort((a, b) => (b.buttons + b.clickHandlers) - (a.buttons + a.clickHandlers));

const elementFiles = fs.existsSync(qaDir)
  ? fs.readdirSync(qaDir).filter((f) => /^elements-\d+--.*\.json$/.test(f)).sort()
  : [];

const routeInventory = elementFiles.map((file) => {
  const match = file.match(/^elements-(\d+)--/);
  const index = Number(match?.[1] ?? -1);
  const route = routeByIndex.get(index) ?? {};
  const elements = JSON.parse(fs.readFileSync(path.join(qaDir, file), 'utf8'));
  const tags = {};
  let passwordEyes = 0;
  let disabled = 0;
  for (const e of elements) {
    tags[e.tag] = (tags[e.tag] ?? 0) + 1;
    if (e.passwordEye) passwordEyes += 1;
    if (e.disabled) disabled += 1;
  }
  return {
    index,
    file,
    path: route.path ?? '',
    title: route.title ?? '',
    group: route.group ?? '',
    status: route.status ?? '',
    source: route.source ?? '',
    url: route.url ?? '',
    elements: elements.length,
    visibleElements: route.visibleElements ?? elements.filter((e) => e.visible).length,
    tags,
    buttons: tags.button ?? 0,
    links: tags.a ?? 0,
    inputs: tags.input ?? 0,
    selects: tags.select ?? 0,
    textareas: tags.textarea ?? 0,
    passwordEyes,
    disabled,
    modal: route.modal ?? null,
    whiteScreen: Boolean(route.whiteScreen),
    overflowX: Boolean(route.overflowX),
    consoleErrors: route.consoleErrors ?? [],
    pageErrors: route.pageErrors ?? [],
    apiErrors: route.apiErrors ?? [],
    screenshot: route.screenshot ?? '',
  };
}).sort((a, b) => a.index - b.index);

function sample(arr, n = 20) {
  return Array.isArray(arr) ? arr.slice(0, n) : [];
}

const specialGroups = {
  copies: sample(results.copies, 30),
  secrets: sample(results.secrets, 30),
  permissions: sample(results.permissions, 30),
  mobile: sample(results.mobile, 30),
  blockedMutations: sample(results.blockedMutations, 30),
  passwordInputs: sample(results.passwordInputs, 30),
  consoleErrors: sample(results.consoleErrors, 30),
  pageErrors: sample(results.pageErrors, 30),
};

const summary = {
  generatedAt: new Date().toISOString(),
  evidenceStatus: 'HISTORICAL_1_6_4_LOCAL_PLAYWRIGHT',
  currentBranchRerun: false,
  source: {
    results: 'qa/full-inspection/output-1.6.4/results.json',
    elementsDir: 'qa/full-inspection/output-1.6.4/elements-*.json',
    staticVue: 'web/src/**/*.vue',
  },
  counts: {
    runtimeRoutes: results.routes?.length ?? 0,
    runtimeElementFiles: elementFiles.length,
    runtimeElements: routeInventory.reduce((sum, r) => sum + r.elements, 0),
    interactions: results.interactions?.length ?? 0,
    copies: results.copies?.length ?? 0,
    secrets: results.secrets?.length ?? 0,
    permissions: results.permissions?.length ?? 0,
    mobileChecks: results.mobile?.length ?? 0,
    blockedMutations: results.blockedMutations?.length ?? 0,
    passwordInputs: results.passwordInputs?.length ?? 0,
    consoleErrors: results.consoleErrors?.length ?? 0,
    pageErrors: results.pageErrors?.length ?? 0,
    apiRequests: results.apiRequests?.length ?? 0,
    vueFiles: staticFiles.length,
    staticButtons: staticFiles.reduce((s, f) => s + f.buttons, 0),
    staticClickHandlers: staticFiles.reduce((s, f) => s + f.clickHandlers, 0),
    staticSecretInputs: staticFiles.reduce((s, f) => s + f.secretInputs, 0),
    staticCopyReferences: staticFiles.reduce((s, f) => s + f.copyReferences, 0),
  },
  routeInventory,
  staticSourceInventory: staticFiles,
  specialGroups,
  caveats: [
    '运行时元素来自 1.6.4 本地 Playwright 历史产物；重构分支尚未重新执行浏览器巡检。',
    '静态扫描只统计源码入口，不能证明元素可见、可点击、接口成功或权限正确。',
    '预期行为、高危分级、定位器和验收步骤在 P1-04/P1-05 与 Playwright 重建阶段补齐。',
    'NAS 真机浏览器、移动端、小眼睛、复制和控制台错误仍需用户批准后只读巡查。',
  ],
};

fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

function esc(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 220);
}
function table(rows, columns) {
  if (!rows.length) return '| 结果 |\n| --- |\n| 无 |\n';
  const head = `| ${columns.map((c) => c.label).join(' | ')} |\n| ${columns.map(() => '---').join(' | ')} |\n`;
  const body = rows.map((row) => `| ${columns.map((c) => esc(row[c.key])).join(' | ')} |`).join('\n');
  return `${head}${body}\n`;
}

const md = `# FnBox 前端可交互元素清单（P1-03 初始汇总）

> 生成时间：${summary.generatedAt}
> 证据状态：**历史 1.6.4 本地 Playwright 运行时证据 + 当前分支 Vue 源码静态扫描**；重构分支尚未重跑浏览器。
> 本文件不是最终巡检报告；它为 P1-04 权限矩阵、P1-05 审计矩阵和后续 Playwright 脚本提供输入。

## 1. 汇总

| 指标 | 数量 |
| --- | ---: |
| 历史运行时路由 | ${summary.counts.runtimeRoutes} |
| 运行时元素文件 | ${summary.counts.runtimeElementFiles} |
| 运行时元素总数 | ${summary.counts.runtimeElements} |
| 历史交互记录 | ${summary.counts.interactions} |
| 复制专项记录 | ${summary.counts.copies} |
| 密钥专项记录 | ${summary.counts.secrets} |
| 权限专项记录 | ${summary.counts.permissions} |
| 移动视口检查 | ${summary.counts.mobileChecks} |
| 高危写阻断记录 | ${summary.counts.blockedMutations} |
| 密码输入记录 | ${summary.counts.passwordInputs} |
| 控制台错误记录 | ${summary.counts.consoleErrors} |
| 页面未捕获异常 | ${summary.counts.pageErrors} |
| API 请求记录 | ${summary.counts.apiRequests} |
| 当前 Vue 文件数 | ${summary.counts.vueFiles} |
| 静态 \`<button>\` 数 | ${summary.counts.staticButtons} |
| 静态 \`@click\` 数 | ${summary.counts.staticClickHandlers} |
| 静态 SecretInput 使用数 | ${summary.counts.staticSecretInputs} |
| 静态复制相关引用数 | ${summary.counts.staticCopyReferences} |

## 2. 路由级运行时元素清单

| 索引 | 路由 | 标题 | 分组 | 状态 | 元素 | 按钮 | 输入 | 下拉 | 文本域 | 小眼睛 | 弹窗 | 白屏 | 横向溢出 | 控制台错误 | API 错误 | 截图 |
| ---: | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | ---: | ---: | --- |
${routeInventory.map((r) => `| ${r.index} | ${esc(r.path)} | ${esc(r.title)} | ${esc(r.group)} | ${esc(r.status)} | ${r.elements} | ${r.buttons} | ${r.inputs} | ${r.selects} | ${r.textareas} | ${r.passwordEyes} | ${esc(r.modal)} | ${r.whiteScreen ? '是' : '否'} | ${r.overflowX ? '是' : '否'} | ${r.consoleErrors.length} | ${r.apiErrors.length} | ${esc(r.screenshot)} |`).join('\n')}

## 3. 复制专项历史记录（前 30 条）

${table(specialGroups.copies, [
  { key: 'route', label: '路由' },
  { key: 'element', label: '元素' },
  { key: 'match', label: '剪贴板一致' },
  { key: 'toast', label: '提示' },
  { key: 'skipped', label: '跳过原因' },
])}
## 4. 密钥/密码输入专项历史记录

${table(specialGroups.passwordInputs, [
  { key: 'route', label: '路由' },
  { key: 'element', label: '元素' },
  { key: 'passwordEye', label: '小眼睛' },
  { key: 'placeholder', label: '占位提示' },
])}
历史 \`secrets\` 专项数组长度为 ${summary.counts.secrets}；当前 1.6.4 产物中未形成独立明文泄露样本，不代表重构分支已通过密钥专项。

## 5. 权限与高危阻断历史记录

### 5.1 权限专项（前 30 条）

${table(specialGroups.permissions, [
  { key: 'route', label: '路由' },
  { key: 'element', label: '元素' },
  { key: 'expected', label: '预期' },
  { key: 'actual', label: '实际' },
  { key: 'status', label: '状态' },
])}
### 5.2 高危写阻断（前 30 条）

${table(specialGroups.blockedMutations, [
  { key: 'route', label: '路由' },
  { key: 'element', label: '元素' },
  { key: 'risk', label: '风险' },
  { key: 'blocked', label: '是否阻断' },
  { key: 'confirm', label: '确认词' },
])}
## 6. 当前 Vue 源码静态入口（按点击处理数排序）

${table(staticFiles.slice(0, 40), [
  { key: 'file', label: '文件' },
  { key: 'buttons', label: 'button' },
  { key: 'links', label: '链接' },
  { key: 'clickHandlers', label: '@click' },
  { key: 'inputs', label: 'input' },
  { key: 'selects', label: 'select' },
  { key: 'secretInputs', label: 'SecretInput' },
  { key: 'copyReferences', label: '复制引用' },
  { key: 'modals', label: 'Modal' },
])}
## 7. 后续补全要求

1. P1-04：把每个路由的按钮/API 映射到普通用户、管理员、CSRF、能力层和审计要求。
2. P1-05：把复制、小眼睛、高危确认、原生动作和终端 exec 映射到审计点。
3. 重构分支重跑 Playwright：覆盖 50 路由、199 交互基线，并补充弹窗/抽屉、移动端、复制失败、密钥超时和权限拒绝。
4. NAS 真机只读巡查需用户批准；高危操作只验证到确认弹窗并取消。
5. 历史截图和 JSON 只作为回归基线；当前分支结果必须重新生成，不能把历史 PASS 标成当前 PASS。
`;

fs.writeFileSync(outMd, md, 'utf8');
console.log(JSON.stringify(summary.counts, null, 2));
console.log(`written: ${path.relative(root, outJson)}`);
console.log(`written: ${path.relative(root, outMd)}`);
