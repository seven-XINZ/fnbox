// IMP-001 / AC-001 + AC-SEC-008
// 零依赖安全静态扫描：语句级识别 fnbox 本地子进程用法。
// 判定语义（与 ACCEPTANCE.md 第 14/22 行一致）：
//  1. 先屏蔽字符串字面量、模板字符串与注释，再做语句级匹配；
//  2. 仅识别本地 import ... from 'node:child_process' 与 require('node:child_process')
//     的本地赋值/调用（含 const cp = require(...) 后的 cp.exec / cp.execSync 命名空间调用）；
//  3. 明确排除：字符串字面量内的远程脚本载荷、client.exec(（SSH 受控桥）、
//     正则 .exec(、允许清单 execFile/execFileSync/spawn/spawnSync；
//  4. 禁止 node:child_process 的 exec/execSync（含 cp.exec/cp.execSync）与 shell: true。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const srcDir = path.join(root, 'src');

// AC-SEC-008 白名单（2026-12-13 第 3 轮经用户批准、按语句级事实修订为 L6/S2/M4，总数 12）：
//  - 组 L 本地 child_process 导入 6 个：均为 execFile/spawnSync 参数数组形态；
//  - 组 S SSH 受控桥 2 个：client.exec；
//  - 组 M 远程 SSH 脚本载荷 4 个（含 fnos-firewall.ts）：无本地 import/require，
//    require/cp.execFileSync 位于 `const jsSource = \`...\`` 模板字符串内，经
//    `echo <b64> | base64 -d | node -` 由 execSshCommand/execOnPrivilegedSshHost 投递。
// 扫描器按 M-01“基于真实文件内容、避免朴素正则误报”的语义实现：先屏蔽字符串/模板/注释，
// 再做语句级匹配，不把模板字符串内载荷误判为本地导入；组 M 特征以函数名 + base64/node 子串
// 稳定判定，不依赖易漂移行号。
const GROUP_L_LOCAL = [
  'adapters/t2.ts',
  'adapters/native.ts',
  'domain/restic-backup.ts',
  'domain/docker-compose.ts',
  'domain/access-map.ts',
  'domain/site-extras.ts',
];
const GROUP_S = ['domain/ssh-exec.ts', 'domain/firewall.ts'];
const GROUP_M = ['domain/users-monitor.ts', 'domain/storage-monitor.ts', 'domain/shares-monitor.ts'];
const GROUP_M_REMOTE = [...GROUP_M, 'domain/fnos-firewall.ts'];
const WHITELIST = [...GROUP_L_LOCAL, ...GROUP_S, ...GROUP_M_REMOTE];

// 屏蔽字符串/模板/注释：返回 masked（非代码字符替换为空格，保留换行）与 codeMask（true=代码字符）。
function maskSource(input) {
  const masked = new Array(input.length);
  const codeMask = new Array(input.length);
  let i = 0;
  let state = 'code'; // code | line | block | sq | dq | tpl
  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; masked[i] = ' '; codeMask[i] = false; masked[i + 1] = ' '; codeMask[i + 1] = false; i += 2; continue; }
      if (ch === '/' && next === '*') { state = 'block'; masked[i] = ' '; codeMask[i] = false; masked[i + 1] = ' '; codeMask[i + 1] = false; i += 2; continue; }
      if (ch === "'") { state = 'sq'; masked[i] = ' '; codeMask[i] = false; i += 1; continue; }
      if (ch === '"') { state = 'dq'; masked[i] = ' '; codeMask[i] = false; i += 1; continue; }
      if (ch === '`') { state = 'tpl'; masked[i] = ' '; codeMask[i] = false; i += 1; continue; }
      masked[i] = ch; codeMask[i] = true; i += 1; continue;
    }
    if (state === 'line') {
      if (ch === '\n') { state = 'code'; masked[i] = '\n'; codeMask[i] = true; } else { masked[i] = ' '; codeMask[i] = false; }
      i += 1; continue;
    }
    if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; masked[i] = ' '; codeMask[i] = false; masked[i + 1] = ' '; codeMask[i + 1] = false; i += 2; continue; }
      masked[i] = ch === '\n' ? '\n' : ' '; codeMask[i] = ch === '\n'; i += 1; continue;
    }
    if (state === 'sq') {
      if (ch === '\\') { masked[i] = ' '; codeMask[i] = false; if (next !== undefined) { masked[i + 1] = ' '; codeMask[i + 1] = false; i += 2; } else { i += 1; } continue; }
      if (ch === "'") { state = 'code'; masked[i] = ' '; codeMask[i] = false; i += 1; continue; }
      masked[i] = ch === '\n' ? '\n' : ' '; codeMask[i] = false; i += 1; continue;
    }
    if (state === 'dq') {
      if (ch === '\\') { masked[i] = ' '; codeMask[i] = false; if (next !== undefined) { masked[i + 1] = ' '; codeMask[i + 1] = false; i += 2; } else { i += 1; } continue; }
      if (ch === '"') { state = 'code'; masked[i] = ' '; codeMask[i] = false; i += 1; continue; }
      masked[i] = ch === '\n' ? '\n' : ' '; codeMask[i] = false; i += 1; continue;
    }
    // tpl：整体视为字符串载荷（本仓库模板内无嵌套反引号），直到未转义反引号。
    if (ch === '\\') { masked[i] = ' '; codeMask[i] = false; if (next !== undefined) { masked[i + 1] = ' '; codeMask[i + 1] = false; i += 2; } else { i += 1; } continue; }
    if (ch === '`') { state = 'code'; masked[i] = ' '; codeMask[i] = false; i += 1; continue; }
    masked[i] = ch === '\n' ? '\n' : ' '; codeMask[i] = false; i += 1;
  }
  return { masked: masked.join(''), codeMask };
}

function walkTs(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkTs(full));
    else if (ent.isFile() && ent.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

// 扫描单文件代码。relPath 仅用于违规定位。
function scanCode(code, relPath = '<synthetic>') {
  const { masked, codeMask } = maskSource(code);
  const violations = [];
  const isCodeAt = (idx) => idx >= 0 && idx < code.length && codeMask[idx] === true;
  const add = (msg) => violations.push(`${relPath}: ${msg}`);
  let hasLocalImport = false;

  // 1) 本地 import ... from 'node:child_process'（关键字位置必须在代码区；白名单归属由 AC-SEC-008 判定）。
  const importRe = /import\s+(?:[\s\S]*?\s+from\s+)?['"]node:child_process['"]/g;
  const importAliases = new Set();
  let m;
  while ((m = importRe.exec(code)) !== null) {
    if (!isCodeAt(m.index)) continue;
    hasLocalImport = true;
    const def = /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]node:child_process['"]/.exec(m[0]);
    if (def) importAliases.add(def[1]);
  }

  // 2) 本地 require('node:child_process') 赋值（const cp = require(...)）。
  const requireRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\(\s*['"]node:child_process['"]\s*\)/g;
  const requireAliases = new Set();
  while ((m = requireRe.exec(code)) !== null) {
    if (!isCodeAt(m.index)) continue;
    hasLocalImport = true;
    requireAliases.add(m[1]);
  }
  // 裸 require('node:child_process') 调用（非赋值）也算本地语句。
  const bareRequireRe = /\brequire\s*\(\s*['"]node:child_process['"]\s*\)/g;
  while ((m = bareRequireRe.exec(code)) !== null) {
    if (!isCodeAt(m.index)) continue;
    hasLocalImport = true;
  }
  const childAliases = new Set([...importAliases, ...requireAliases]);

  // 3) 直接 exec/execSync 调用（排除方法调用 client.exec / re.exec：前导为 . 或单词字符）。
  const directExecRe = /(?<![\w$.])exec(?:Sync)?\s*\(/g;
  while ((m = directExecRe.exec(masked)) !== null) {
    add(`禁止直接调用 exec/execSync（${m[0]}）`);
  }

  // 4) child_process 命名空间别名上的 exec/execSync（cp.exec / cp.execSync）。
  const nsExecRe = /\b([A-Za-z_$][\w$]*)\.exec(?:Sync)?\s*\(/g;
  while ((m = nsExecRe.exec(masked)) !== null) {
    if (childAliases.has(m[1])) add(`禁止 ${m[1]}.exec/execSync 命名空间调用`);
  }

  // 5) shell: true（t4.ts 的 shell: string 类型字段不匹配）。
  const shellTrueRe = /\bshell\s*:\s*true\b/g;
  while ((m = shellTrueRe.exec(masked)) !== null) {
    add('禁止 shell: true');
  }

  // 6) 受控通道特征（供白名单断言）。这些是结构性通道标记，基于原始代码检测以避免
  //    模板/引号状态机失步导致的漏判；真正的禁止调用（violations）仍严格基于 masked
  //    语句级匹配，字符串/模板载荷不会被计为违规。允许符号含 promisify(execFile) 包装引用
  //    与 cp.execFileSync 命名空间调用。
  const hasClientExec = /\bclient\.exec\s*\(/.test(code);
  const hasAllowedCall = /\bexecFile(?:Sync)?\b/.test(code)
    || /\bspawn(?:Sync)?\b/.test(code);
  const hasSshBridge = /\bexecOnPrivilegedSshHost\s*\(/.test(code)
    || /\bexecOnPreferredSshHost\s*\(/.test(code)
    || /\bexecSshCommand\s*\(/.test(code);
  const hasBase64Delivery = code.includes('base64 -d') && code.includes('node -');

  return {
    violations,
    localImport: hasLocalImport,
    childAliases: [...childAliases],
    hasClientExec,
    hasAllowedCall,
    hasSshBridge,
    hasBase64Delivery,
  };
}

function relOf(full) {
  return path.relative(srcDir, full).split(path.sep).join('/');
}

test('AC-001 合成违规样本三类均被命中、允许形态负样本零命中', () => {
  const violationSamples = [
    ["exec('rm '+x);", '字符串拼接 exec'],
    ['const o = { shell: true };', 'shell:true'],
    ['exec(`rm ${x}`);', '模板字符串首参 exec'],
  ];
  for (const [code, label] of violationSamples) {
    const r = scanCode(code, 'synthetic-violation.ts');
    assert.ok(r.violations.length >= 1, `${label} 必须命中违规，实际：${JSON.stringify(r.violations)}`);
  }
  const allowedSamples = [
    ["client.exec('id', cb);", 'SSH 桥 client.exec'],
    ['const m = /x/; m.exec(s);', '正则 .exec'],
    ["execFile('x', [], () => {});", 'execFile 允许清单'],
    ["spawnSync('x', []);", 'spawnSync 允许清单'],
    ['const script = "const { execFileSync } = require(\'node:child_process\');";', '字符串内远程脚本载荷'],
  ];
  for (const [code, label] of allowedSamples) {
    const r = scanCode(code, 'synthetic-allowed.ts');
    assert.equal(r.violations.length, 0, `${label} 不得误报，实际：${JSON.stringify(r.violations)}`);
  }
});

test('AC-001 src/**/*.ts 扫描违规数组为空', () => {
  const files = walkTs(srcDir);
  assert.ok(files.length > 20, `src 下应扫描到大量 .ts 文件，实际 ${files.length}`);
  const all = [];
  for (const f of files) {
    const r = scanCode(fs.readFileSync(f, 'utf8'), relOf(f));
    all.push(...r.violations);
  }
  assert.deepEqual(all, [], `src 扫描存在违规：\n${all.join('\n')}`);
});

test('AC-SEC-008 src/core 零 child_process 本地用法', () => {
  const coreDir = path.join(srcDir, 'core');
  for (const f of walkTs(coreDir)) {
    const rel = relOf(f);
    const r = scanCode(fs.readFileSync(f, 'utf8'), rel);
    assert.equal(r.localImport, false, `${rel} 不得本地导入 child_process`);
    assert.deepEqual(r.violations, [], `${rel} 不得有禁止调用`);
  }
});

test('AC-SEC-008 白名单 12 文件三组特征与本地导入集合（语句级真实分组）', () => {
  for (const rel of WHITELIST) {
    const full = path.join(srcDir, rel);
    assert.ok(fs.existsSync(full), `白名单文件必须存在：${rel}`);
  }
  const files = walkTs(srcDir);
  const localImportFiles = [];
  for (const f of files) {
    const rel = relOf(f);
    const r = scanCode(fs.readFileSync(f, 'utf8'), rel);
    if (r.localImport) localImportFiles.push(rel);
  }
  // 语句级核实：本地 child_process 导入集合恰等于组 L 六个文件（fnos-firewall.ts 属组 M 远程载荷）。
  assert.deepEqual(localImportFiles.sort(), [...GROUP_L_LOCAL].sort(), '本地 child_process 导入仅允许存在于组 L 六个真实本地文件');

  // 组 L（本地 6 个）：本地导入 + 仅允许 execFile/execFileSync/spawn/spawnSync 形态。
  for (const rel of GROUP_L_LOCAL) {
    const r = scanCode(fs.readFileSync(path.join(srcDir, rel), 'utf8'), rel);
    assert.equal(r.localImport, true, `${rel} 应含本地 child_process 导入`);
    assert.equal(r.hasAllowedCall, true, `${rel} 应使用 execFile/execFileSync/spawn/spawnSync 受控形态`);
    assert.deepEqual(r.violations, [], `${rel} 不得有禁止的 exec/execSync/shell:true`);
  }

  // 组 S：SSH 受控桥 client.exec，无本地 child_process 导入。
  for (const rel of GROUP_S) {
    const r = scanCode(fs.readFileSync(path.join(srcDir, rel), 'utf8'), rel);
    assert.equal(r.localImport, false, `${rel} 不得本地导入 child_process`);
    assert.equal(r.hasClientExec, true, `${rel} 应经 client.exec 受控桥`);
    assert.deepEqual(r.violations, [], `${rel} 不得有禁止调用`);
  }

  // 组 M（远程脚本载荷 4 个，含 fnos-firewall）：无本地导入，仅经 SSH 桥 + base64 投递。
  for (const rel of GROUP_M_REMOTE) {
    const code = fs.readFileSync(path.join(srcDir, rel), 'utf8');
    const r = scanCode(code, rel);
    assert.equal(r.localImport, false, `${rel} 字符串/模板内 require 不得计为本地导入`);
    assert.equal(r.hasSshBridge, true, `${rel} 应经 execOnPrivilegedSshHost/execSshCommand 投递`);
    assert.equal(r.hasBase64Delivery, true, `${rel} 应含 base64 -d 与 node - 投递特征`);
    assert.deepEqual(r.violations, [], `${rel} 不得有本地 exec/execSync 调用`);
  }
});

test('AC-SEC-008 native.ts 经 execFile 调用白名单 profile fnbox', () => {
  const code = fs.readFileSync(path.join(srcDir, 'adapters/native.ts'), 'utf8');
  assert.match(code, /execFile/);
  assert.match(code, /--profile/);
  assert.match(code, /PROFILE\s*=\s*['"]fnbox['"]/);
});
