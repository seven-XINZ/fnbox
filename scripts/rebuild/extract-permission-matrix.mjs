#!/usr/bin/env node
/**
 * 阶段 1 P1-04：生成服务端路由权限静态矩阵。
 *
 * 重要：这是源码静态启发式结果，不是运行时授权测试。
 * 它用于组织 P1-05 审计矩阵和后续契约测试；每个路由仍需用普通用户/管理员/CSRF/能力缺失用例验证。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const matrix = JSON.parse(fs.readFileSync(path.join(root, 'docs/rebuild/route-matrix.generated.json'), 'utf8'));
const drift = JSON.parse(fs.readFileSync(path.join(root, 'docs/rebuild/api-drift.generated.json'), 'utf8'));
const serverLines = fs.readFileSync(path.join(root, 'src/server.ts'), 'utf8').split(/\r?\n/);
const outJson = path.join(root, 'docs/rebuild/permission-matrix.generated.json');
const outMd = path.join(root, 'docs/rebuild/permission-matrix.md');

function blockFor(lineNo) {
  const start = Math.max(0, lineNo - 1);

  // 注册器条目是多行对象；按 routeRegistry.add({ ... }); 精确取块，避免相邻条目互相污染。
  let registryStart = -1;
  for (let i = start; i >= 0; i -= 1) {
    if (/routeRegistry\.add\(\{/.test(serverLines[i])) {
      registryStart = i;
      break;
    }
    if (/^\}\);\s*$/.test(serverLines[i])) break;
  }
  if (registryStart >= 0) {
    let registryEnd = registryStart;
    for (let i = registryStart; i < serverLines.length; i += 1) {
      if (/^\}\);\s*$/.test(serverLines[i])) {
        registryEnd = i;
        break;
      }
    }
    return serverLines.slice(registryStart, registryEnd + 1).join('\n');
  }

  let end = Math.min(serverLines.length, start + 120);
  for (let i = start + 1; i < serverLines.length; i += 1) {
    if (/^  if \(/ .test(serverLines[i])) {
      end = i;
      break;
    }
  }
  return serverLines.slice(start, end).join('\n');
}

function has(text, re) {
  return re.test(text);
}

function capabilityHints(block) {
  const hints = [];
  if (has(block, /caps\.t1|t1\.available|TRIM_API_TOKEN/)) hints.push('T1');
  if (has(block, /caps\.t3|docker\.ping|docker\.containers/)) hints.push('T3');
  if (has(block, /caps\.t5|t5Status|t5Request|getSession\(uid\)/)) hints.push('T5');
  if (has(block, /nativeStatus|readDomain|nativeExecute|nativeRun/)) hints.push('native-cli');
  if (has(block, /probe\(/)) hints.push('probe');
  return [...new Set(hints)];
}

function isSensitive(route, block, methods) {
  const text = `${route} ${block}`.toLowerCase();
  const keywords = ['credential', 'reveal', 'secret', 'api key', 'apikey', 'token', 'password', 'private key', 'cert', 'dns', 'ssh', 'firewall', 'native/action', 'apply', 'delete', 'restore', 'install', 'upload', 'acl', 'settings/ai', 'webhook'];
  const hit = keywords.filter((k) => text.includes(k));
  const write = methods.some((m) => m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS');
  return { sensitive: hit.length > 0 || write, reasons: [...new Set(hit)], write };
}

const frontendByRoute = new Map();
for (const call of drift.frontendCalls ?? []) {
  const key = call.normalized;
  frontendByRoute.set(key, (frontendByRoute.get(key) ?? 0) + 1);
}

const routes = matrix.exactRoutes.map((item) => {
  const blocks = item.occurrences.map((occ) => blockFor(occ.line));
  const block = blocks.join('\n');
  const methods = item.methods.length ? item.methods : ['GET?'];
  const write = methods.some((m) => !['GET', 'GET?', 'HEAD', 'OPTIONS'].includes(m));
  const csrf = has(block, /verifyCsrf\s*\(/);
  const admin = has(block, /requireAdmin\s*\(/);
  const caps = capabilityHints(block);
  const sens = isSensitive(item.route, block, methods);
  const frontendCalls = [...frontendByRoute.entries()]
    .filter(([callPath]) => callPath === item.route || callPath.startsWith(`${item.route}/`))
    .reduce((sum, [, n]) => sum + n, 0);

  const review = [];
  if (write && !csrf) review.push('WRITE_WITHOUT_STATIC_CSRF');
  if (sens.sensitive && !admin && write) review.push('SENSITIVE_WRITE_WITHOUT_STATIC_ADMIN');
  if (item.route.includes('/reveal') && !admin) review.push('REVEAL_WITHOUT_STATIC_ADMIN');
  if (!item.openapiMethods?.length) review.push('NOT_IN_OPENAPI');

  return {
    route: item.route,
    methods,
    openapiMethods: item.openapiMethods,
    auth: 'gateway-principal-required',
    csrfStatic: csrf,
    adminStatic: admin,
    capabilityHints: caps,
    sensitive: sens.sensitive,
    sensitiveReasons: sens.reasons,
    write,
    frontendCalls,
    review,
    firstLine: item.occurrences[0]?.line ?? null,
    evidence: item.occurrences.map((o) => ({ line: o.line, methods: o.methods })),
  };
}).sort((a, b) => a.route.localeCompare(b.route));

const reviewQueue = routes.filter((r) => r.review.length);
const writeRoutes = routes.filter((r) => r.write);
const adminRoutes = routes.filter((r) => r.adminStatic);
const sensitiveRoutes = routes.filter((r) => r.sensitive);

const result = {
  generatedAt: new Date().toISOString(),
  evidenceStatus: 'STATIC_HEURISTIC_NEEDS_CONTRACT_TEST',
  globalModel: {
    anonymous: 'handle() 对 /api/ 调用 principalOf(req)；无网关身份且未启用 FNBOX_DEV_IDENTITY 时返回 401。',
    normalUser: '可访问普通 GET 和业务允许的写接口；非 GET 必须通过 CSRF；requireAdmin 路由返回 403。',
    admin: '在普通用户基础上可访问 requireAdmin 路由、审计导出、敏感揭示、原生动作、防火墙和部分系统写操作。',
    csrf: '非 GET/HEAD/OPTIONS 必须匹配 fnbox_session、X-Fnbox-Csrf 与 fnbox_csrf；会话过期返回 401/403。',
    capability: 'T1/T3/T5/native 等能力缺失时返回 FNBOX_CAPABILITY(503)，前端必须显示原因和下一步。',
    secretReveal: '凭据/媒体 Key 等揭示接口必须管理员、CSRF、审计、短期明文和前端掩码；当前静态矩阵需逐项测试。',
  },
  counts: {
    exactRoutes: routes.length,
    writeRoutes: writeRoutes.length,
    adminStaticRoutes: adminRoutes.length,
    sensitiveRoutes: sensitiveRoutes.length,
    reviewQueue: reviewQueue.length,
  },
  routes,
  reviewQueue,
  testPlan: [
    '匿名访问每个 /api/v1 路由：期望 401（/api/health 与静态资源除外）。',
    '普通用户访问管理员路由：期望 403，且前端不显示入口或按钮禁用不能替代后端校验。',
    '写请求缺少/错误 CSRF：期望 403。',
    '管理员写请求缺少 confirm=YES/APPLY：期望 412 或 400，不执行。',
    'T1/T3/T5/native 缺失：期望 503 FNBOX_CAPABILITY，不返回 mock 数据。',
    'reveal 接口：普通用户拒绝；管理员成功但审计记录；响应不含长期明文缓存。',
    'WebSocket：未身份/错误 CSRF/跨用户终端访问必须拒绝。',
  ],
};

fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

function esc(v) {
  return String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
function table(rows, columns) {
  if (!rows.length) return '| 结果 |\n| --- |\n| 无 |\n';
  const head = `| ${columns.map((c) => c.label).join(' | ')} |\n| ${columns.map(() => '---').join(' | ')} |\n`;
  return head + rows.map((row) => `| ${columns.map((c) => esc(row[c.key])).join(' | ')} |`).join('\n') + '\n';
}

const md = `# FnBox 权限矩阵（P1-04 静态基线）

> 生成时间：${result.generatedAt}
> 证据状态：**源码静态启发式，待契约测试和运行时验证**。本文件不把静态命中等同于已通过权限测试。

## 1. 全局身份与授权模型

| 角色/机制 | 静态结论 |
| --- | --- |
| 匿名 | \`handle()\` 对 \`/api/\` 调用 \`principalOf(req)\`；无网关身份且未启用开发身份时返回 401。 |
| 普通用户 | 可访问代码未声明 \`requireAdmin\` 的接口；非 GET 仍需 CSRF；管理员路由返回 403。 |
| 管理员 | 可访问静态命中 \`requireAdmin(p)\` 的路由；敏感写、审计、揭示、原生动作和防火墙等需逐项测试。 |
| CSRF | 非 GET/HEAD/OPTIONS 必须通过 \`verifyCsrf\`；GET 不校验 CSRF。 |
| 能力层 | T1/T3/T5/native 缺失时应返回 \`FNBOX_CAPABILITY\`，前端显示受限原因，不使用 mock。 |
| 敏感揭示 | reveal 类接口必须管理员、CSRF、审计、短期明文、前端掩码和复制审计；P1-05 继续细化。 |

## 2. 汇总

| 指标 | 数量 |
| --- | ---: |
| 精确路由 | ${result.counts.exactRoutes} |
| 静态写路由 | ${result.counts.writeRoutes} |
| 静态管理员路由 | ${result.counts.adminStaticRoutes} |
| 敏感/写路由 | ${result.counts.sensitiveRoutes} |
| 待人工/测试复核 | ${result.counts.reviewQueue} |

## 3. 复核队列

| 路由 | 方法 | CSRF | 管理员 | 能力线索 | 复核原因 | 前端调用 |
| --- | --- | --- | --- | --- | --- | ---: |
${reviewQueue.map((r) => `| ${esc(r.route)} | ${esc(r.methods.join(','))} | ${r.csrfStatic ? '是' : '否'} | ${r.adminStatic ? '是' : '否'} | ${esc(r.capabilityHints.join(','))} | ${esc(r.review.join(','))} | ${r.frontendCalls} |`).join('\n')}

## 4. 路由权限矩阵

| 路由 | 方法 | CSRF 静态 | 管理员静态 | 能力线索 | 敏感/写 | 前端调用 | 复核 |
| --- | --- | --- | --- | --- | --- | ---: | --- |
${routes.map((r) => `| ${esc(r.route)} | ${esc(r.methods.join(','))} | ${r.csrfStatic ? '是' : '否'} | ${r.adminStatic ? '是' : '否'} | ${esc(r.capabilityHints.join(','))} | ${r.sensitive ? esc(r.sensitiveReasons.join(',')) : '否'} | ${r.frontendCalls} | ${esc(r.review.join(','))} |`).join('\n')}

## 5. 必须补齐的契约测试

1. 匿名访问所有 \`/api/v1\` 路由：期望 401；\`/api/health\` 与静态资源除外。
2. 普通用户访问管理员路由：期望 403；前端隐藏不能替代后端校验。
3. 写请求缺少或携带错误 CSRF：期望 403。
4. 管理员写请求缺少 \`YES/APPLY\`：期望 412/400，且不产生执行副作用。
5. T1/T3/T5/native 缺失：期望 503 \`FNBOX_CAPABILITY\`。
6. reveal 接口：普通用户拒绝；管理员成功但写审计；响应不进入长期缓存。
7. WebSocket：未身份、错误 CSRF、跨用户终端或容器访问必须拒绝。
8. 每个写路由必须在 P1-05 审计矩阵中找到成功、拒绝、取消、失败四类审计点。

## 6. 结论

当前代码已具备网关身份、会话 CSRF、管理员门槛和能力探测基础，但 \`server.ts\` 路由集中、部分授权位于嵌套块或业务函数中，静态矩阵只能作为测试组织清单。阶段 2 重构路由注册器时，应把本表转为可执行契约测试，而不是继续依赖人工阅读。
`;

fs.writeFileSync(outMd, md, 'utf8');
console.log(JSON.stringify(result.counts, null, 2));
console.log(`written: ${path.relative(root, outJson)}`);
console.log(`written: ${path.relative(root, outMd)}`);
