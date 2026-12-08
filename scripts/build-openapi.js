#!/usr/bin/env node
/**
 * 以 routes-manifest.json 为唯一清单生成 openapi.json。
 * Docker / Files / Storage / Jobs 四组全部 /api/v1 别名，100% 覆盖。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CONTRACTS } from './api-contracts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(ROOT, 'routes-manifest.json');
const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(manifestRaw);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const manifestSha = crypto.createHash('sha256').update(manifestRaw).digest('hex');

const CORE = ['Docker', 'Files', 'Storage', 'Jobs'];
const errors = [...new Set([...manifest.errorCodes, 'UNAUTHORIZED', 'NOT_FOUND', 'CSRF'])].sort();
const queryParams = {
  '/api/v1/files/download': [{ name: 'path', in: 'query', required: true, schema: { type: 'string' } }],
  '/api/v1/docker': [{ name: 'all', in: 'query', schema: { type: 'string', enum: ['0', '1'] } }],
  '/api/v1/files': ['path', 'page', 'pageSize'].map((name) => ({ name, in: 'query', schema: { type: 'string' } })),
  '/api/v1/files/stat': [{ name: 'path', in: 'query', required: true, schema: { type: 'string' } }],
  '/api/v1/storage/smart': [{ name: 'device', in: 'query', required: true, schema: { type: 'string' } }],
};

function errRef(description) {
  return { description, content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } };
}

const paths = {};
for (const route of manifest.routes.filter((r) => CORE.includes(r.group))) {
  const pathItem = paths[route.v1Path] || (paths[route.v1Path] = {});
  const contract = CONTRACTS[`${route.method} ${route.path}`];
  const summary = `${route.group} · ${route.method} ${route.path}`;
  const params = route.params.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } }));
  if (queryParams[route.v1Path]) params.push(...queryParams[route.v1Path]);
  if (route.write) params.push({ $ref: '#/components/parameters/Csrf' });
  const binary = route.path === '/api/files/download';
  const success = binary
    ? {
        description: '二进制文件流（非 JSON）；Content-Disposition 带 UTF-8 文件名，支持 Range 由反向代理处理',
        content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
        headers: {
          'Content-Disposition': { schema: { type: 'string' }, description: "attachment; filename*=UTF-8''<name>" },
          'Content-Length': { schema: { type: 'integer' }, description: '文件字节数' },
        },
      }
    : {
        description: contract ? '字段冻结的成功响应' : '成功响应（data 为自由对象）',
        content: { 'application/json': { schema: contract ? contract.schema : { $ref: '#/components/schemas/Envelope' } } },
      };
  const operation = {
    tags: [route.group],
    summary,
    description: `生成自 routes-manifest.json；权限 ${route.perm}；源码 server/routes/${route.module}.js`,
    operationId: `${route.group.toLowerCase()}_${route.method.toLowerCase()}_${route.path.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '')}`,
    security: route.public ? [] : [{ cookieAuth: [] }, { bearerAuth: [] }],
    parameters: params,
    responses: {
      200: success,
      400: errRef('参数/确认词错误'),
      401: errRef('未登录或 Token 无效'),
      403: errRef('角色权限或 CSRF 拒绝'),
      404: errRef('目标不存在'),
      409: errRef('状态冲突/计划过期'),
      500: errRef('内部错误'),
    },
  };
  if (route.write) {
    operation.requestBody = {
      required: false,
      content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } },
    };
  }
  pathItem[route.method.toLowerCase()] = operation;
}

const spec = {
  openapi: '3.0.3',
  info: {
    title: 'FnBox Core API v1（全量四组）',
    version: pkg.version,
    'x-contract-version': '1.16.0',
    'x-frozen-fields': true,
    'x-generated-from': 'routes-manifest.json',
    'x-manifest-sha256': manifestSha,
    'x-generated-by': 'scripts/build-openapi.js',
    description:
      'Docker / 文件 / 存储 / Job 四组全量 /api/v1 别名。字段冻结由 scripts/api-check.js 对照 routes-manifest.json 的 responseKeys 校验；错误码枚举由源码扫描收敛。高危写操作先 preview 再确认执行。',
  },
  servers: [{ url: '/', description: '当前部署；路径自带 /api/v1' }],
  tags: CORE.map((name) => ({ name })),
  security: [{ cookieAuth: [] }, { bearerAuth: [] }],
  paths,
  components: {
    securitySchemes: {
      cookieAuth: { type: 'apiKey', in: 'cookie', name: 'fnbox_sid' },
      bearerAuth: { type: 'http', scheme: 'bearer' },
    },
    parameters: {
      Csrf: { name: 'x-csrf-token', in: 'header', required: false, schema: { type: 'string' } },
    },
    schemas: {
      ErrorCode: { type: 'string', enum: errors },
      Envelope: {
        type: 'object',
        properties: { ok: { type: 'boolean', enum: [true] }, data: {}, code: { type: 'string' } },
        required: ['ok'],
      },
      ErrorEnvelope: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', enum: [false] },
          data: { nullable: true },
          code: { $ref: '#/components/schemas/ErrorCode' },
          error: { type: 'string' },
          message: { type: 'string' },
          fixHint: { type: 'string' },
        },
        required: ['ok', 'code'],
      },
    },
  },
  'x-core-route-count': manifest.v1RouteCount,
};

const out = path.join(ROOT, 'openapi.json');
fs.writeFileSync(out, JSON.stringify(spec, null, 2) + '\n');
console.log(`[openapi] ${manifest.v1RouteCount} core routes, ${Object.keys(paths).length} paths, ${errors.length} error codes -> ${path.relative(ROOT, out)}`);
