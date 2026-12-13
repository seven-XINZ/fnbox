// IMP-003 方案②一致性测试（AC-003 + AC-SEC-001/002/004）
// 零依赖 node:test + node:fs/path；纯静态扫描，不依赖 dist/端口/外网/时间随机。
//
// 设计要点（B5 第 4 步 M5-01 批准）：
//  - AC-SEC-004 禁止仅用文件级 grep（形参/导入/透传会误报）；本文件实现
//    “函数体提取器”（按 function 签名定位 + 括号配平切出函数体）与
//    “路由片段提取器”（按路由 marker 定位 + if 块花括号配平），在片段内判定
//    “调用表达式 name(”，从而区分“调用校验回调”与“引用传参 name,”。
//  - 6 条直接不消费链路（plans/native/media/databases/compose×2/sites-install）
//    断言片段内既无口令校验调用、也不读取 adminPassword 字段；
//  - 3 组透传但不消费链路（sites/certs/appstore）走显式白名单：允许字段/回调
//    透传，但域函数体不得调用校验回调；
//  - fnpack 活门为唯一真实消费点，反向断言其 verifyPwd/verifyPassword 调用存在。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const webDir = path.join(root, 'web', 'src');

function walkWeb(dir = webDir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkWeb(full, out);
    else if (ent.isFile() && /\.(ts|vue)$/.test(ent.name)) out.push(full);
  }
  return out;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 跳过字符串/模板/注释，返回下一个应继续扫描的下标（非代码字符原样跳过）。
function skipNonCode(code, i) {
  const ch = code[i];
  if (ch === '/' && code[i + 1] === '/') {
    const nl = code.indexOf('\n', i + 2);
    return nl === -1 ? code.length : nl;
  }
  if (ch === '/' && code[i + 1] === '*') {
    const end = code.indexOf('*/', i + 2);
    return end === -1 ? code.length : end + 2;
  }
  if (ch === "'" || ch === '"' || ch === '`') {
    let j = i + 1;
    while (j < code.length) {
      if (code[j] === '\\') { j += 2; continue; }
      if (code[j] === ch) return j + 1;
      j += 1;
    }
    return code.length;
  }
  return i;
}

// 按 `[export] [async] function NAME(` 定位，括号配平跳过参数类型，切出函数体内部文本。
function extractFunctionBody(code, name) {
  const re = new RegExp(`\\b(?:export\\s+)?(?:async\\s+)?function\\s+${escapeRe(name)}\\s*\\(`);
  const m = re.exec(code);
  if (!m) return null;
  let i = m.index;
  const stack = [];
  let bodyOpen = -1;
  while (i < code.length) {
    const skipped = skipNonCode(code, i);
    if (skipped !== i) { i = skipped; continue; }
    const ch = code[i];
    if (ch === '(' || ch === '[') stack.push(ch);
    else if (ch === '{') {
      if (stack.length === 0) { bodyOpen = i; break; }
      stack.push(ch);
    } else if (ch === ')' || ch === ']' || ch === '}') {
      stack.pop();
    }
    i += 1;
  }
  if (bodyOpen < 0) return null;
  let depth = 0;
  for (let j = bodyOpen; j < code.length; j += 1) {
    const skipped = skipNonCode(code, j);
    if (skipped !== j) { j = skipped - 1; continue; }
    const ch = code[j];
    if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (depth === 0) return code.slice(bodyOpen + 1, j); }
  }
  return null;
}

// 按路由 marker（如 `pathname === '/x' && method === 'POST'`）定位其 if 块并切出块体。
function extractRouteBlock(code, marker) {
  const idx = code.indexOf(marker);
  if (idx < 0) return null;
  let i = idx;
  while (i < code.length && code[i] !== '{') i += 1;
  if (i >= code.length) return null;
  const open = i;
  let depth = 0;
  for (let j = open; j < code.length; j += 1) {
    const skipped = skipNonCode(code, j);
    if (skipped !== j) { j = skipped - 1; continue; }
    const ch = code[j];
    if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (depth === 0) return code.slice(open + 1, j); }
  }
  return null;
}

// 片段内是否存在对某回调/函数的“调用表达式” name(（引用传参 name, 不算）。
function callsAny(slice, names) {
  const hits = [];
  for (const n of names) {
    const re = new RegExp(`\\b${escapeRe(n)}\\s*\\(`);
    if (re.test(slice)) hits.push(n);
  }
  return hits;
}

function hasIdentifier(slice, name) {
  return new RegExp(`\\b${escapeRe(name)}\\b`).test(slice);
}

test('IMP-003 文档口令模型一致（AC-SEC-001）', () => {
  const sec = read('docs/security.md');
  const readme = read('README.md');

  // 真实模型必备要点（通用红动作 = 会话管理员 + CSRF + 确认词；额外口令仅 fnpack 活门）。
  const requiredSec = [
    'X-Trim-Isadmin', 'X-Fnbox-Csrf', 'confirm=APPLY',
    'fnpack-install/apply', 'adminPasswordOk', 'verifyPassword',
    'scrypt', '默认关闭', 'FNBOX_FORBIDDEN',
  ];
  for (const token of requiredSec) assert.ok(sec.includes(token), `docs/security.md 缺少真实模型要点：${token}`);
  const requiredReadme = ['管理员会话', 'CSRF', 'confirm=APPLY', 'fnpack', 'adminPasswordOk', '默认关闭'];
  for (const token of requiredReadme) assert.ok(readme.includes(token), `README.md 缺少真实模型要点：${token}`);

  // 旧的错误 blanket 声明（“所有红动作都要管理员口令/SHA-256”）必须零命中。
  const forbiddenExact = [
    '红色动作需 `confirm=APPLY` 与管理员口令（SHA-256 比对）',
    '红色动作需要 `confirm=APPLY` 确认词和管理员口令',
  ];
  for (const bad of forbiddenExact) {
    assert.ok(!sec.includes(bad), `docs/security.md 残留旧错误声明：${bad}`);
    assert.ok(!readme.includes(bad), `README.md 残留旧错误声明：${bad}`);
  }
  assert.ok(
    !/红色动作(?:需|需要)[^。\n]*管理员口令/.test(`${sec}\n${readme}`),
    '不得出现“红色动作需/需要管理员口令”的 blanket 表述',
  );

  // docs/security.md:11 Cookie 漂移归 IMP-007，本轮固定基线零改动（fnbox_sid 行原样保留）。
  const line11 = sec.split('\n')[10] ?? '';
  assert.match(line11, /fnbox_sid/, 'docs/security.md:11 应为未改动的 fnbox_sid 基线行（IMP-007 负责改名）');
  assert.match(line11, /HttpOnly/);
});

test('IMP-003 前端无伪造口令占位且真实 fnpack 入口唯一（AC-SEC-002）', () => {
  const files = walkWeb();
  assert.ok(files.length > 20, `web/src 应扫描到大量文件，实际 ${files.length}`);

  const placeholders = [];
  const adminPasswordProps = [];
  for (const full of files) {
    const rel = path.relative(root, full).split(path.sep).join('/');
    const code = fs.readFileSync(full, 'utf8');
    if (/adminPassword\s*:\s*['"]session['"]/.test(code)) placeholders.push(rel);
    for (const m of code.matchAll(/adminPassword\s*:\s*([^,\n}]+)/g)) {
      adminPasswordProps.push([rel, m[1].trim()]);
    }
  }
  assert.deepEqual(placeholders, [], '不得再发送被后端忽略的 adminPassword:\'session\' 伪占位');

  // 全 web/src 唯一 adminPassword 请求字段必须绑定用户输入 installPassword.value（fnpack 门）。
  assert.ok(adminPasswordProps.length >= 1, '应保留 AppStorePage 真实口令绑定');
  for (const [rel, value] of adminPasswordProps) {
    assert.equal(value, 'installPassword.value', `${rel} 的 adminPassword 必须绑定 installPassword.value，实际：${value}`);
  }

  // 三个被清理文件不得再出现 adminPassword 标识符。
  for (const rel of ['web/src/api/files.ts', 'web/src/api/docker.ts', 'web/src/pages/CertsPage.vue']) {
    assert.ok(!read(rel).includes('adminPassword'), `${rel} 应已清除 adminPassword 占位`);
  }

  // 唯一真实口令入口仍在 AppStorePage，且发往 fnpack-install/apply。
  const app = read('web/src/pages/AppStorePage.vue');
  assert.ok(app.includes('adminPassword: installPassword.value'), 'AppStorePage 真实口令绑定必须保留');
  assert.ok(app.includes('/api/v1/appstore/fnpack-install/apply'), '真实口令必须发往 fnpack-install/apply');
  assert.ok(app.includes('installPassword'), 'AppStorePage 口令输入状态必须保留');
});

test('IMP-003 红动作口令执行图一致（AC-SEC-004）', () => {
  const server = read('src/server.ts');
  const plans = read('src/domain/plans.ts');
  const media = read('src/domain/media-library.ts');
  const databases = read('src/domain/databases.ts');
  const sites = read('src/domain/sites.ts');
  const certs = read('src/domain/certs.ts');
  const appstore = read('src/domain/appstore.ts');
  const fnpack = read('src/domain/fnpack-sources.ts');

  const VERIFIERS = ['adminPasswordOk', 'verifyPassword', 'verifyPwd', '_adminPasswordOk', 'hashPassword'];

  // —— 6 条直接不消费链路（7 个片段；compose 保存/升级为同一链路两段）——
  const directFragments = [
    ['plans.ts applyPlan 红级', extractFunctionBody(plans, 'applyPlan')],
    ['server.ts native/action 路由', extractRouteBlock(server, "pathname === '/api/v1/native/action' && method === 'POST'")],
    ['media-library.ts applyMediaPlan', extractFunctionBody(media, 'applyMediaPlan')],
    ['databases.ts executeDatabaseQuery', extractFunctionBody(databases, 'executeDatabaseQuery')],
    ['server.ts compose 保存路由', extractRouteBlock(server, "endsWith('/file') && method === 'POST'")],
    ['server.ts compose 升级路由', extractRouteBlock(server, "endsWith('/upgrade') && method === 'POST'")],
    ['server.ts sites/install 路由', extractRouteBlock(server, "pathname === '/api/v1/sites/install' && method === 'POST'")],
  ];
  for (const [label, slice] of directFragments) {
    assert.ok(slice !== null, `未定位到片段：${label}`);
    const calls = callsAny(slice, VERIFIERS);
    assert.deepEqual(calls, [], `${label} 不得调用任何口令校验回调，实际命中：${calls.join(',')}`);
    assert.equal(hasIdentifier(slice, 'adminPassword'), false, `${label} 不得读取 adminPassword 字段`);
  }

  // —— 3 组透传但不消费链路（显式白名单：允许字段/回调透传，域函数体不得调用）——
  // (a) sites：路由透传字段与管理员回调；sites.ts siteAction 函数体不调用 _adminPasswordOk。
  const sitesRoute = extractRouteBlock(server, "pathname === '/api/v1/sites/action' && method === 'POST'");
  assert.ok(sitesRoute !== null, '未定位 sites/action 路由片段');
  assert.ok(sitesRoute.includes('b.adminPassword'), 'sites 路由应透传 b.adminPassword（白名单登记）');
  assert.ok(sitesRoute.includes('() => p.isAdmin'), 'sites 路由应下发 () => p.isAdmin 回调（白名单登记）');
  const siteActionBody = extractFunctionBody(sites, 'siteAction');
  assert.ok(siteActionBody !== null, '未定位 sites.ts siteAction 函数体');
  assert.deepEqual(callsAny(siteActionBody, ['_adminPasswordOk']), [], 'sites.ts siteAction 函数体不得调用 _adminPasswordOk');

  // (b) certs：路由组 common 字段并下发回调；certs.ts applyToSite 仅引用透传，不调用 adminPasswordOk。
  const certsRoute = extractRouteBlock(server, "pathname === '/api/v1/sites/cert' && method === 'POST'");
  assert.ok(certsRoute !== null, '未定位 sites/cert 路由片段');
  assert.ok(certsRoute.includes('adminPassword'), 'certs 路由应透传 adminPassword（白名单登记）');
  assert.ok(certsRoute.includes('() => p.isAdmin'), 'certs 路由应下发 () => p.isAdmin 回调（白名单登记）');
  const applyToSiteBody = extractFunctionBody(certs, 'applyToSite');
  assert.ok(applyToSiteBody !== null, '未定位 certs.ts applyToSite 函数体');
  assert.deepEqual(callsAny(applyToSiteBody, ['adminPasswordOk']), [], 'certs.ts applyToSite 函数体不得调用 adminPasswordOk（引用传参允许）');

  // (c) appstore：action/github-install 路由下发 adminPasswordOk；域函数体不调用 verifyPwd。
  const appActionRoute = extractRouteBlock(server, "pathname === '/api/v1/appstore/action' && method === 'POST'");
  const githubRoute = extractRouteBlock(server, "pathname === '/api/v1/appstore/github-install' && method === 'POST'");
  assert.ok(appActionRoute !== null && appActionRoute.includes('adminPasswordOk'), 'appstore/action 路由应下发 adminPasswordOk（白名单登记）');
  assert.ok(githubRoute !== null && githubRoute.includes('adminPasswordOk'), 'github-install 路由应下发 adminPasswordOk（白名单登记）');
  for (const [fn, names] of [
    ['requireRed', ['_adminPassword']],
    ['appAction', ['verifyPwd']],
    ['installGithub', ['verifyPwd']],
    ['installUploaded', ['verifyPwd']],
  ]) {
    const body = extractFunctionBody(appstore, fn);
    assert.ok(body !== null, `未定位 appstore.ts ${fn} 函数体`);
    assert.deepEqual(callsAny(body, names), [], `appstore.ts ${fn} 函数体不得调用 ${names.join('/')}`);
  }

  // —— 唯一真实消费活门反向锚点：fnpack 安装口令门必须仍在（不在豁免内，由 AC-SEC-003 HTTP 锁定）——
  assert.ok(/verifyPwd\s*\?\s*verifyPwd\s*\(\s*input\s*\)/.test(fnpack), 'fnpack-sources.ts 应保留 verifyPwd(input) 活门调用');
  assert.ok(/verifyPassword\s*\(\s*input\s*,\s*stored\s*\)\.ok/.test(fnpack), 'fnpack-sources.ts 应保留 verifyPassword(input, stored).ok 校验');
});

test('IMP-003 AC-SEC-004 提取器可区分调用表达式与引用传参（变异负样本自检）', () => {
  // 引用传参（name,）不得被判为调用；插入真实调用（name(）必须被检出。
  const refOnly = 'export async function demo(a: string, cb: (s: string) => boolean) { doThing(a, cb, x); }';
  const refBody = extractFunctionBody(refOnly, 'demo');
  assert.ok(refBody !== null);
  assert.deepEqual(callsAny(refBody, ['cb']), [], '引用传参 cb, 不应判为调用');

  const injected = 'export async function demo(a: string, cb: (s: string) => boolean) { cb(a); doThing(a); }';
  const injBody = extractFunctionBody(injected, 'demo');
  assert.ok(injBody !== null);
  assert.deepEqual(callsAny(injBody, ['cb']), ['cb'], '注入 cb(a) 调用必须被检出（变异抽查能力）');

  const routeSample = "if (pathname === '/api/v1/x' && method === 'POST') { verifyCsrf(req); requireAdmin(p); ok(res, await x()); }";
  const block = extractRouteBlock(routeSample, "pathname === '/api/v1/x' && method === 'POST'");
  assert.ok(block !== null && block.includes('verifyCsrf(req)'), '路由片段提取器应切出 if 块体');
});
