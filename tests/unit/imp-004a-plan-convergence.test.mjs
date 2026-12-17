// IMP-004a / AC-006：写路径静态收敛锁（零依赖 node:test + node:fs）。
// 1) 五路由处理器片段：负向不得直调五个域写函数，正向必须调用 createPlan；
// 2) plans.ts applyPlan 分支仍调用五个域写函数（域写仅存于计划通道）；
// 3) server.ts 不再 import 五个写符号（listBackups/runTask 保留）；
// 4) tasks/run 相邻遗留零 diff 守卫（仍走 runTask，不得被误改为 createPlan）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const serverSrc = fs.readFileSync(path.join(root, 'src/server.ts'), 'utf8');
const plansSrc = fs.readFileSync(path.join(root, 'src/domain/plans.ts'), 'utf8');

// 按路由 marker 提取其 if 处理器块（从 marker 到配对花括号闭合），片段级提取，禁止仅文件级 grep。
function extractHandler(source, marker) {
  const idx = source.indexOf(marker);
  if (idx < 0) return null;
  let open = source.indexOf('{', idx);
  const addStart = source.lastIndexOf('routeRegistry.add({', idx);
  if (addStart >= 0 && addStart < idx) open = source.indexOf('{', addStart);
  if (open < 0) return null;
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
      else if (ch === '}') { depth -= 1; if (depth === 0) return source.slice(idx, i + 1); }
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

function extractFunctionBody(source, name) {
  const re = new RegExp(`export\\s+async\\s+function\\s+${name}\\s*\\(|export\\s+function\\s+${name}\\s*\\(|function\\s+${name}\\s*\\(`, 'g');
  const m = re.exec(source);
  if (!m) return null;
  // 先配对参数列表括号（参数类型可能含内联 {...}，不能直接取第一个 '{'）。
  const paramOpen = source.indexOf('(', m.index);
  let pDepth = 0;
  let pState = 'code';
  let paramClose = -1;
  for (let i = paramOpen; i < source.length; i += 1) {
    const ch = source[i];
    if (pState === 'code') {
      if (ch === "'" || ch === '"' || ch === '`') { pState = ch; continue; }
      if (ch === '(') pDepth += 1;
      else if (ch === ')') { pDepth -= 1; if (pDepth === 0) { paramClose = i; break; } }
    } else if (ch === '\\') { i += 1; continue; } else if (ch === pState) { pState = 'code'; }
  }
  if (paramClose < 0) return null;
  const open = source.indexOf('{', paramClose + 1);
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

const WRITE_SYMBOLS = ['createTask', 'updateTask', 'deleteTask', 'createBackup', 'verifyBackup'];
const ROUTES = [
  { id: 'tasks.POST', marker: "method: 'POST',\n  path: '/api/v1/tasks'" },
  { id: 'tasks.PATCH', marker: "method: 'PATCH',\n  path: '/api/v1/tasks/:id'" },
  { id: 'tasks.DELETE', marker: "method: 'DELETE',\n  path: '/api/v1/tasks/:id'" },
  { id: 'backups.POST', marker: "method: 'POST',\n  path: '/api/v1/backups'" },
  { id: 'backups.verify', marker: "method: 'POST',\n  path: '/api/v1/backups/:id/verify'" },
];

test('AC-006(1)(2) 五路由处理器：负向无直调域写、正向均调用 createPlan', () => {
  const problems = [];
  for (const route of ROUTES) {
    const frag = extractHandler(serverSrc, route.marker);
    if (!frag) { problems.push(`${route.id} 处理器片段未找到`); continue; }
    for (const sym of WRITE_SYMBOLS) {
      if (new RegExp(`\\b${sym}\\s*\\(`).test(frag)) problems.push(`${route.id} 仍直调 ${sym}(`);
    }
    if (!/\bcreatePlan\s*\(/.test(frag)) problems.push(`${route.id} 未调用 createPlan(`);
  }
  assert.equal(problems.length, 0, `收敛锁失败：${problems.join('；')}`);
});

test('AC-006(3) 域写仅存于 plans.ts applyPlan 分支', () => {
  const body = extractFunctionBody(plansSrc, 'applyPlan');
  assert.ok(body, '未找到 applyPlan 函数体');
  const missing = WRITE_SYMBOLS.filter((sym) => !new RegExp(`\\b${sym}\\s*\\(`).test(body));
  assert.equal(missing.length, 0, `applyPlan 缺少域写调用：${missing.join('、')}`);
});

test('AC-006(4) server.ts 不再 import 五个写符号；listBackups/runTask 保留', () => {
  const importLines = serverSrc.split('\n').filter((l) => l.trimStart().startsWith('import'));
  const importText = importLines.join('\n');
  const leaked = WRITE_SYMBOLS.filter((sym) => new RegExp(`\\b${sym}\\b`).test(importText));
  assert.equal(leaked.length, 0, `server.ts import 仍含写符号：${leaked.join('、')}`);
  assert.ok(/\blistBackups\b/.test(importText), 'listBackups 应保留（GET /api/v1/backups）');
  assert.ok(/\brunTask\b/.test(importText), 'runTask 应保留（tasks/run）');
});

test('AC-SEC-004(5) 计划过期 409 语义在 applyPlan 静态锁定', () => {
  assert.ok(/Date\.now\(\)\s*>\s*Date\.parse\(p\.expiresAt\)/.test(plansSrc), 'applyPlan 必须存在过期判断');
  assert.ok(/FNBOX_CONFLICT/.test(plansSrc), '过期必须映射 FNBOX_CONFLICT(409)');
});

test('AC-SEC-007(4) 五路由处理器片段不得自行调用 change( 账本', () => {
  const leaked = [];
  for (const route of ROUTES) {
    const frag = extractHandler(serverSrc, route.marker);
    if (frag && /\bchange\s*\(/.test(frag)) leaked.push(route.id);
  }
  assert.equal(leaked.length, 0, `路由不得绕过 applyPlan 自行写账本：${leaked.join('、')}`);
});

test('AC-001 守卫：tasks/run 相邻遗留仍走 runTask，未被误改为 createPlan', () => {
  const frag = extractHandler(serverSrc, "path: '/api/v1/tasks/:id/run'");
  assert.ok(frag, '未找到 tasks/run 处理器片段');
  assert.ok(/\brunTask\s*\(/.test(frag), 'tasks/run 必须继续调用 runTask(');
  assert.ok(!/\bcreatePlan\s*\(/.test(frag), 'tasks/run 不在本轮收敛范围，不得调用 createPlan');
});
