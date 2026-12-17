#!/usr/bin/env node
/**
 * 阶段 1 P1-01：从 src/server.ts 提取服务端路由匹配形式，并与 openapi.json 做初步对比。
 *
 * 该脚本只做静态只读分析，不启动服务、不修改业务代码。
 * 输出：docs/rebuild/route-matrix.generated.json
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const serverFile = path.join(root, 'src/server.ts');
const openapiFile = path.join(root, 'openapi.json');
const outFile = path.join(root, 'docs/rebuild/route-matrix.generated.json');

const source = fs.readFileSync(serverFile, 'utf8');
const lines = source.split(/\r?\n/);
const openapi = JSON.parse(fs.readFileSync(openapiFile, 'utf8'));
const openapiPaths = new Map(Object.entries(openapi.paths ?? {}).map(([p, ops]) => [p, Object.keys(ops ?? {}).map((m) => m.toUpperCase())]));
const normalizeTemplatePath = (value) => String(value ?? '')
  .replace(/:([A-Za-z0-9_]+)/g, '{}')
  .replace(/\{[^}]+\}/g, '{}');
const openapiPathsByTemplate = new Map(
  [...openapiPaths.entries()].map(([p, methods]) => [normalizeTemplatePath(p), methods])
);

const exact = new Map();
const prefixes = new Map();
const regexes = [];

function normalizeMethod(method) {
  return String(method ?? '').toUpperCase();
}

function methodsFromLine(line) {
  return [...line.matchAll(/\bmethod\s*===\s*'([A-Za-z]+)'/g)].map((m) => normalizeMethod(m[1]));
}

function addExact(route, lineNo, line, explicitMethods = []) {
  if (!route.startsWith('/api/')) return;
  const methods = explicitMethods.length > 0 ? explicitMethods : methodsFromLine(line);
  const openapiRoute = normalizeTemplatePath(route);
  const item = exact.get(route) ?? {
    route,
    kind: 'exact',
    methods: new Set(),
    occurrences: [],
    openapiMethods: openapiPathsByTemplate.get(openapiRoute) ?? [],
    missingInOpenapi: !openapiPathsByTemplate.has(openapiRoute),
  };
  for (const method of methods) item.methods.add(method);
  item.occurrences.push({ line: lineNo, methods, snippet: line.trim().slice(0, 240) });
  exact.set(route, item);
}

function addPrefix(route, lineNo, line, suffix) {
  if (!route.startsWith('/api/')) return;
  const key = `${route}${suffix ? `*${suffix}` : '*'}`;
  const item = prefixes.get(key) ?? {
    route: key,
    kind: suffix ? 'prefix-suffix' : 'prefix',
    prefix: route,
    suffix: suffix ?? null,
    methods: new Set(),
    occurrences: [],
    openapiMethods: [],
    missingInOpenapi: true,
  };
  for (const method of methodsFromLine(line)) item.methods.add(method);
  item.occurrences.push({ line: lineNo, methods: methodsFromLine(line), snippet: line.trim().slice(0, 240) });
  prefixes.set(key, item);
}

for (let i = 0; i < lines.length; i += 1) {
  const line = lines[i];
  const lineNo = i + 1;

  for (const match of line.matchAll(/pathname\s*===\s*'([^']+)'/g)) {
    addExact(match[1], lineNo, line);
  }

  // handle() 中健康检查使用 route 变量，而不是 pathname。
  for (const match of line.matchAll(/\broute\s*===\s*'(\/api\/[^']+)'/g)) {
    addExact(match[1], lineNo, line);
  }

  for (const match of line.matchAll(/pathname\.startsWith\('([^']+)'\)/g)) {
    const suffixMatch = line.match(/pathname\.endsWith\('([^']+)'\)/);
    addPrefix(match[1], lineNo, line, suffixMatch?.[1] ?? null);
  }

  const regexLiterals = [
    ...line.matchAll(/pathname\.match\((\/.*\/[gimsuy]*)\)/g),
    ...line.matchAll(/(\/.*\/[gimsuy]*)\.test\(pathname\)/g),
  ];
  for (const match of regexLiterals) {
    const literal = match[1];
    regexes.push({
      route: literal,
      kind: 'regex',
      line: lineNo,
      methods: methodsFromLine(line),
      snippet: line.trim().slice(0, 240),
    });
  }
}

// P2-01：注册器中的多行 routeRegistry.add({...}) 也计入静态路由矩阵。
for (const blockMatch of source.matchAll(/routeRegistry\.add\(\{([\s\S]*?)\}\);/g)) {
  const body = blockMatch[1] ?? '';
  const pathMatch = body.match(/path:\s*'(\/api\/[^']+)'/);
  const regexPathMatch = body.match(/path:\s*(\/[^,\n]+?\/[gimsuy]*)\s*,/);
  const methodMatch = body.match(/method:\s*'([A-Za-z]+)'/);
  const methods = methodMatch ? [normalizeMethod(methodMatch[1])] : [];
  const lineNo = source.slice(0, blockMatch.index).split('\n').length;
  if (pathMatch) {
    addExact(pathMatch[1], lineNo, 'routeRegistry.add', methods);
    continue;
  }
  if (regexPathMatch && regexPathMatch[1].includes('/api')) {
    regexes.push({
      route: regexPathMatch[1],
      kind: 'registry-regex',
      line: lineNo,
      methods,
      snippet: 'routeRegistry.add',
    });
  }
}

function serializeMap(map) {
  return [...map.values()]
    .map((item) => ({
      ...item,
      methods: [...item.methods].sort(),
      occurrences: item.occurrences.slice(0, 20),
    }))
    .sort((a, b) => a.route.localeCompare(b.route));
}

const exactRoutes = serializeMap(exact);
const prefixRoutes = serializeMap(prefixes);
const regexRoutes = regexes.sort((a, b) => a.line - b.line);
const exactMissingOpenapi = exactRoutes.filter((r) => r.missingInOpenapi).map((r) => r.route);

const result = {
  generatedAt: new Date().toISOString(),
  source: 'src/server.ts',
  openapi: {
    file: 'openapi.json',
    pathCount: openapiPaths.size,
    operationCount: [...openapiPaths.values()].reduce((sum, methods) => sum + methods.length, 0),
  },
  counts: {
    exactPaths: exactRoutes.length,
    exactOccurrences: exactRoutes.reduce((sum, r) => sum + r.occurrences.length, 0),
    prefixRoutes: prefixRoutes.length,
    regexRoutes: regexRoutes.length,
    exactMissingInOpenapi: exactMissingOpenapi.length,
  },
  exactRoutes,
  prefixRoutes,
  regexRoutes,
  exactMissingOpenapi,
  notes: [
    '精确路由按路径聚合；同一 URL 的 GET/POST/DELETE 可能出现在不同 if 分支。',
    '前缀和正则路由需要在 P1-02 结合处理函数进一步展开为完整方法矩阵。',
    'OpenAPI 文档标题仍为 fnbox API 1.5.0，且未覆盖全部服务端路由；本文件只做静态差异提示。',
  ],
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(result.counts, null, 2));
console.log(`written: ${path.relative(root, outFile)}`);
