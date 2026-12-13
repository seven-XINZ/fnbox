// IMP-004a / AC-005：前端 tasks/backups 两步计划流函数体/标识符级静态断言。
// 零依赖（node:test + node:fs），不依赖 dist/端口/浏览器；本项目无浏览器 E2E，
// 前端“预览→确认→apply”运行时闭环由集成 API 测试与本静态单测共同承载。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const apiFile = path.join(root, 'web/src/api/tasks-backups.ts');
const pageFile = path.join(root, 'web/src/pages/TasksPage.vue');
const apiSrc = fs.readFileSync(apiFile, 'utf8');
const pageSrc = fs.readFileSync(pageFile, 'utf8');

// 提取具名函数声明体（花括号配对，感知字符串/模板/注释）。
function extractFunctionBody(source, name) {
  const re = new RegExp(`export\\s+function\\s+${name}\\s*\\(|function\\s+${name}\\s*\\(`, 'g');
  const m = re.exec(source);
  if (!m) return null;
  const open = source.indexOf('{', m.index);
  let depth = 0;
  let state = 'code';
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; i += 1; continue; }
      if (ch === '/' && next === '*') { state = 'block'; i += 1; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { state = ch; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') { depth -= 1; if (depth === 0) return source.slice(m.index, i + 1); }
    } else if (state === 'line') {
      if (ch === '\n') state = 'code';
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; i += 1; }
    } else {
      if (ch === '\\') { i += 1; continue; }
      if (ch === state) state = 'code';
    }
  }
  return null;
}

// 提取某个 callee 的全部调用片段（支持 api<T>(...) 泛型形式），按括号配对。
function extractCallFragments(source, callee) {
  const out = [];
  const re = new RegExp(`\\b${callee}(?:<[^>]*>)?\\s*\\(`, 'g');
  let m;
  while ((m = re.exec(source))) {
    const open = source.indexOf('(', m.index);
    let depth = 0;
    let state = 'code';
    let end = -1;
    for (let i = open; i < source.length; i += 1) {
      const ch = source[i];
      const next = source[i + 1];
      if (state === 'code') {
        if (ch === '/' && next === '/') { state = 'line'; i += 1; continue; }
        if (ch === '/' && next === '*') { state = 'block'; i += 1; continue; }
        if (ch === "'" || ch === '"' || ch === '`') { state = ch; continue; }
        if (ch === '(') depth += 1;
        else if (ch === ')') { depth -= 1; if (depth === 0) { end = i; break; } }
      } else if (state === 'line') {
        if (ch === '\n') state = 'code';
      } else if (state === 'block') {
        if (ch === '*' && next === '/') { state = 'code'; i += 1; }
      } else {
        if (ch === '\\') { i += 1; continue; }
        if (ch === state) state = 'code';
      }
    }
    if (end > 0) out.push(source.slice(m.index, end + 1));
  }
  return out;
}

const ACTIONS = [
  { id: 'task.create', create: 'createTaskPlan', apply: 'applyTaskCreatePlan' },
  { id: 'task.update', create: 'createTaskUpdatePlan', apply: 'applyTaskUpdatePlan' },
  { id: 'task.delete', create: 'createTaskDeletePlan', apply: 'applyTaskDeletePlan' },
  { id: 'backup.create', create: 'createBackupPlan', apply: 'applyBackupCreatePlan' },
  { id: 'backup.verify', create: 'createBackupVerifyPlan', apply: 'applyBackupVerifyPlan' },
];

test('AC-005(a) 五动作 create/apply 配对存在且 URL/method 正确', () => {
  const missing = [];
  for (const a of ACTIONS) {
    const cb = extractFunctionBody(apiSrc, a.create);
    const ab = extractFunctionBody(apiSrc, a.apply);
    if (!cb) { missing.push(`${a.create} 缺失`); continue; }
    if (!ab) { missing.push(`${a.apply} 缺失`); continue; }
    if (!/\/api\/v1\/plans['"]/.test(cb) && !/\/api\/v1\/plans\b/.test(cb)) missing.push(`${a.create} 未命中 POST /api/v1/plans`);
    if (!/method:\s*['"]POST['"]/.test(cb)) missing.push(`${a.create} 非 POST`);
    if (!/\/api\/v1\/plans\//.test(ab) || !/\/apply/.test(ab)) missing.push(`${a.apply} 未命中 /api/v1/plans/:id/apply`);
    if (!/method:\s*['"]POST['"]/.test(ab)) missing.push(`${a.apply} 非 POST`);
  }
  assert.equal(missing.length, 0, `缺失/错误符号：${missing.join('；')}`);
});

test('AC-005(b) TasksPage 五动作均调用对应 apply；task.delete 携带 APPLY 确认', () => {
  const missing = [];
  for (const a of ACTIONS) {
    if (!new RegExp(`\\b${a.apply}\\s*\\(`).test(pageSrc)) missing.push(`TasksPage 未调用 ${a.apply}`);
  }
  assert.equal(missing.length, 0, `缺失 apply 调用：${missing.join('；')}`);
  const deleteCalls = extractCallFragments(pageSrc, 'applyTaskDeletePlan');
  assert.ok(deleteCalls.length >= 1, 'task.delete 必须调用 applyTaskDeletePlan');
  const hasApply = deleteCalls.some((frag) => /['"]APPLY['"]/.test(frag) || /confirm\s*:\s*['"]APPLY['"]/.test(frag));
  assert.ok(hasApply, 'task.delete 的 apply 调用片段必须携带 APPLY（对象 confirm 或位置参数等价写法）');
});

test('AC-005(c) apply 前计划确认流程引用 summary 与 impacts', () => {
  // 锚定模板中的 Modal 绑定（避免命中 <script> 里的 ref 声明）。
  const modalIdx = pageSrc.indexOf(':open="planModalOpen"');
  assert.ok(modalIdx >= 0, '缺少计划确认 Modal 模板绑定 :open="planModalOpen"');
  const modalEnd = pageSrc.indexOf('</Modal>', modalIdx);
  assert.ok(modalEnd > modalIdx, '缺少计划确认 Modal 闭合');
  const modalFragment = pageSrc.slice(modalIdx, modalEnd);
  assert.ok(/\.summary\b/.test(modalFragment), '计划确认 UI 必须引用 plan.summary');
  assert.ok(/\.impacts\b/.test(modalFragment), '计划确认 UI 必须引用 plan.impacts');
});

test('AC-005(d) 旧 URL 直写被负向静态锁禁止（GET 与 /run 豁免）', () => {
  const violations = [];
  for (const [file, src] of [['tasks-backups.ts', apiSrc], ['TasksPage.vue', pageSrc]]) {
    for (const frag of extractCallFragments(src, 'api')) {
      const urlMatch = frag.match(/['"`]([^'"`]*\/api\/v1\/(?:tasks|backups)[^'"`]*)['"`]/);
      if (!urlMatch) continue;
      const url = urlMatch[1];
      const methodMatch = frag.match(/method:\s*['"]([A-Z]+)['"]/);
      const method = methodMatch ? methodMatch[1] : 'GET';
      if (['POST', 'PATCH', 'DELETE'].includes(method) && !/\/run(?:\/|$)/.test(url)) {
        violations.push(`${file}: ${method} ${url}（旧 URL 直写，应改走 /api/v1/plans）`);
      }
    }
  }
  assert.equal(violations.length, 0, `发现旧 URL 直写：${violations.join('；')}`);
});

test('AC-005(e) 保留 fetchTasks/fetchBackups/runTask 与 /run 不变', () => {
  for (const sym of ['fetchTasks', 'fetchBackups', 'runTask']) {
    assert.ok(new RegExp(`\\b${sym}\\s*\\(`).test(apiSrc), `tasks-backups.ts 必须保留 ${sym}`);
  }
  assert.ok(/\/api\/v1\/tasks\/\$\{[^}]+\}\/run/.test(apiSrc), 'runTask 必须保留 /api/v1/tasks/:id/run');
});
