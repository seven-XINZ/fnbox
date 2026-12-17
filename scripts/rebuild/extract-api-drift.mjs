#!/usr/bin/env node
/**
 * 阶段 1 P1-02：对比服务端路由、OpenAPI 与前端实际调用。
 * 只读分析，输出 JSON + Markdown 差异报告。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const matrixFile = path.join(root, 'docs/rebuild/route-matrix.generated.json');
const openapiFile = path.join(root, 'openapi.json');
const webRoot = path.join(root, 'web/src');
const outJson = path.join(root, 'docs/rebuild/api-drift.generated.json');
const outMd = path.join(root, 'docs/rebuild/api-drift.md');

const matrix = JSON.parse(fs.readFileSync(matrixFile, 'utf8'));
const openapi = JSON.parse(fs.readFileSync(openapiFile, 'utf8'));

function normalizePath(value) {
  let s = String(value ?? '').split('?')[0].split('#')[0].trim();
  s = s.replace(/^\/app\/fnbox/, '');
  s = s.replace(/\$\{[^}]+\}/g, '{}');
  s = s.replace(/\{[^}/]+\}/g, '{}');
  s = s.replace(/:([A-Za-z0-9_]+)/g, '{}');
  s = s.replace(/\/+/g, '/');
  if (s !== '/' && s.endsWith('/')) s = s.slice(0, -1);
  if (!s.startsWith('/api/')) s = `/api/v1${s.startsWith('/') ? s : `/${s}`}`;
  return s;
}

function templateToRegExp(template) {
  const normalized = normalizePath(template);
  const escaped = normalized
    .replace(/[.+^$()|[\]\\]/g, '\\$&')
    .replace(/\{\}/g, '__PARAM__');
  return new RegExp(`^${escaped.replace(/__PARAM__/g, '[^/]+')}$`);
}

const serverExact = new Set(matrix.exactRoutes.map((r) => normalizePath(r.route)));
const serverDynamicRegexes = [...serverExact]
  .filter((p) => p.includes('{}'))
  .map((p) => templateToRegExp(p));
const serverPrefixes = matrix.prefixRoutes.map((r) => ({
  route: r.route,
  prefix: r.prefix,
  suffix: r.suffix,
}));
const serverRegexes = matrix.regexRoutes.map((r) => {
  const source = r.route.replace(/^\/(.*)\/[gimsuy]*$/, '$1');
  return { route: r.route, line: r.line, re: new RegExp(source) };
});

function matchCandidates(p) {
  const candidates = [p];
  if (p.endsWith('{}')) candidates.push(p.slice(0, -2));
  return candidates;
}

function matchesServer(p) {
  return matchCandidates(p).some((candidate) => {
    if (serverExact.has(candidate)) return true;
    if (serverDynamicRegexes.some((re) => re.test(candidate))) return true;
    if (serverPrefixes.some((item) => candidate.startsWith(item.prefix))) return true;
    if (serverRegexes.some((item) => item.re.test(candidate))) return true;
    return false;
  });
}

const openapiPaths = Object.keys(openapi.paths ?? {});
const openapiRegexes = openapiPaths.map((p) => ({ path: p, re: templateToRegExp(p) }));
function matchesOpenApi(p) {
  return matchCandidates(p).some((candidate) => {
    if (openapiPaths.includes(candidate)) return true;
    return openapiRegexes.some((item) => item.re.test(candidate));
  });
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|vue)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const frontendCalls = [];
const seen = new Set();
for (const file of walk(webRoot)) {
  const text = fs.readFileSync(file, 'utf8');
  const rel = path.relative(root, file);
  for (const match of text.matchAll(/[`'"](\/(?:app\/fnbox\/)?api\/v1\/[^`'"\s]+)[`'"]/g)) {
    const raw = match[1];
    const normalized = normalizePath(raw);
    const key = `${rel}:${normalized}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const before = text.slice(0, match.index);
    const line = before.split('\n').length;
    frontendCalls.push({ file: rel, line, raw, normalized });
  }
}

const serverOnlyOpenApi = matrix.exactRoutes
  .filter((r) => !r.openapiMethods?.length)
  .map((r) => ({ route: r.route, methods: r.methods, occurrences: r.occurrences.length, line: r.occurrences[0]?.line ?? null }))
  .sort((a, b) => a.route.localeCompare(b.route));

const openapiOnlyServer = openapiPaths
  .filter((p) => !matchesServer(normalizePath(p)))
  .map((p) => ({ path: p, methods: Object.keys(openapi.paths[p] ?? {}).map((m) => m.toUpperCase()) }))
  .sort((a, b) => a.path.localeCompare(b.path));

const frontendUnmatchedServer = frontendCalls
  .filter((c) => !matchesServer(c.normalized))
  .sort((a, b) => a.normalized.localeCompare(b.normalized) || a.file.localeCompare(b.file));

const frontendMissingOpenApi = frontendCalls
  .filter((c) => !matchesOpenApi(c.normalized))
  .sort((a, b) => a.normalized.localeCompare(b.normalized) || a.file.localeCompare(b.file));

const result = {
  generatedAt: new Date().toISOString(),
  counts: {
    serverExactPaths: serverExact.size,
    serverPrefixFamilies: serverPrefixes.length,
    serverRegexRoutes: serverRegexes.length,
    openapiPaths: openapiPaths.length,
    frontendCalls: frontendCalls.length,
    serverOnlyOpenApi: serverOnlyOpenApi.length,
    openapiOnlyServer: openapiOnlyServer.length,
    frontendUnmatchedServer: frontendUnmatchedServer.length,
    frontendMissingOpenApi: frontendMissingOpenApi.length,
  },
  serverOnlyOpenApi,
  openapiOnlyServer,
  frontendUnmatchedServer,
  frontendMissingOpenApi,
  frontendCalls,
  notes: [
    '静态匹配不能替代运行时路由矩阵；前缀、正则和模板参数已做归一化，但方法/权限/审计仍需 P1-04/P1-05。',
    '前端模板字符串中的 query 已剥离，${...} 归一化为 {}。',
    'OpenAPI 文档版本元数据仍为 1.5.0，后续应在契约测试中固定版本和路径覆盖。',
  ],
};

fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

function mdTable(rows, columns) {
  if (!rows.length) return '| 结果 |\n| --- |\n| 无 |\n';
  const head = `| ${columns.map((c) => c.label).join(' | ')} |\n| ${columns.map(() => '---').join(' | ')} |\n`;
  const body = rows.map((row) => `| ${columns.map((c) => String(row[c.key] ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`).join('\n');
  return `${head}${body}\n`;
}

const md = `# FnBox API 漂移报告（P1-02）

> 生成时间：${result.generatedAt}
> 数据来源：\`docs/rebuild/route-matrix.generated.json\`、\`openapi.json\`、\`web/src/**/*.{ts,vue}\`。
> 本报告为静态只读分析；方法、鉴权、CSRF、审计和测试状态在 P1-04/P1-05 继续补齐。

## 1. 汇总

| 指标 | 数量 |
| --- | ---: |
| 服务端精确路径 | ${result.counts.serverExactPaths} |
| 服务端前缀/后缀族 | ${result.counts.serverPrefixFamilies} |
| 服务端正则路由 | ${result.counts.serverRegexRoutes} |
| OpenAPI 路径 | ${result.counts.openapiPaths} |
| 前端 API 调用点（去重） | ${result.counts.frontendCalls} |
| 服务端有、OpenAPI 无 | ${result.counts.serverOnlyOpenApi} |
| OpenAPI 有、服务端未静态匹配 | ${result.counts.openapiOnlyServer} |
| 前端调用但服务端未静态匹配 | ${result.counts.frontendUnmatchedServer} |
| 前端调用但 OpenAPI 未覆盖 | ${result.counts.frontendMissingOpenApi} |

## 2. 服务端有、OpenAPI 无

这些路由当前可由 \`src/server.ts\` 静态提取，但未登记进 \`openapi.json\`。阶段 1 应补 OpenAPI 或明确标记为内部兼容接口。

${mdTable(serverOnlyOpenApi, [
  { key: 'route', label: '路由' },
  { key: 'methods', label: '方法' },
  { key: 'occurrences', label: '出现次数' },
  { key: 'line', label: '首行' },
])}
## 3. OpenAPI 有、服务端未静态匹配

可能由前缀/正则/动态参数匹配规则未覆盖，也可能是文档漂移；P1-04 需结合运行时路由确认。

${mdTable(openapiOnlyServer, [
  { key: 'path', label: 'OpenAPI 路径' },
  { key: 'methods', label: '方法' },
])}
## 4. 前端调用但服务端未静态匹配

优先检查模板字符串、动态拼接、WS 路径、下载 URL 或已删除接口。

${mdTable(frontendUnmatchedServer, [
  { key: 'file', label: '文件' },
  { key: 'line', label: '行' },
  { key: 'normalized', label: '归一化路径' },
  { key: 'raw', label: '原始片段' },
])}
## 5. 前端调用但 OpenAPI 未覆盖

这些调用不一定缺失服务端实现，但说明 OpenAPI 契约未覆盖前端真实使用面。

${mdTable(frontendMissingOpenApi, [
  { key: 'file', label: '文件' },
  { key: 'line', label: '行' },
  { key: 'normalized', label: '归一化路径' },
])}
## 6. 结论

- 当前 OpenAPI 不能作为完整接口契约；服务端路由和前端调用均存在未覆盖项。
- 阶段 1 后续以本报告为输入生成权限矩阵和审计矩阵，不直接删除未登记路由。
- 对前端未匹配项必须先确认是静态提取限制、兼容 URL、WebSocket/下载链接，还是真实死链；确认前不得标记为失效。
`;

fs.writeFileSync(outMd, md, 'utf8');
console.log(JSON.stringify(result.counts, null, 2));
console.log(`written: ${path.relative(root, outJson)}`);
console.log(`written: ${path.relative(root, outMd)}`);
