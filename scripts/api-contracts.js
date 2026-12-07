/**
 * 四组核心响应的字段冻结契约。
 *
 * 字段来源：server/routes 中 ctx.json 的顶层键；api-check 会把它与
 * routes-manifest.json 的 responseKeys 做严格比对，重命名/删除字段即失败。
 */
const num = { type: 'integer' };
const str = { type: 'string' };
const bool = { type: 'boolean' };
const arr = { type: 'array', items: { type: 'object' } };

function schema(properties, required = []) {
  return { type: 'object', properties, required: ['ok', ...required] };
}

const dockerList = schema(
  { ok: bool, list: arr, available: bool, reason: str },
  ['list']
);
const jobData = {
  type: 'object',
  properties: { list: arr, running: num, queued: num },
  required: ['list', 'running', 'queued'],
};

export const CONTRACTS = {
  'GET /api/docker': {
    fields: ['ok', 'containers', 'running', 'stopped', 'images', 'version', 'list', 'refresh', 'available', 'reason'],
    schema: schema(
      { ok: bool, containers: num, running: num, stopped: num, images: num, version: str, list: arr, refresh: str, available: bool, reason: str },
      ['containers', 'running', 'stopped', 'images', 'version', 'list', 'refresh']
    ),
  },
  'GET /api/docker/images': { fields: ['ok', 'list', 'available', 'reason'], schema: dockerList },
  'GET /api/docker/networks': { fields: ['ok', 'list', 'available', 'reason'], schema: dockerList },
  'GET /api/docker/volumes': { fields: ['ok', 'list', 'available', 'reason'], schema: dockerList },
  'GET /api/docker/:id/logs': {
    fields: ['ok', 'logs'],
    schema: schema({ ok: bool, logs: str }, ['logs']),
  },
  'GET /api/docker/:id/stats': {
    fields: ['ok', 'stats'],
    schema: schema({ ok: bool, stats: { type: 'object' } }, ['stats']),
  },
  'GET /api/docker/:id/remove-preview': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object' } }, ['data']),
  },
  'POST /api/docker/:id/rebuild': {
    fields: ['ok', 'data'],
    schema: schema({
      ok: bool,
      data: {
        type: 'object',
        properties: { preview: bool, name: str, image: str, commandPreview: arr, warnings: arr },
      },
    }, ['data']),
  },
  'POST /api/docker/containers': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object' } }, ['data']),
  },
  'GET /api/docker/images/:id/detail': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object' } }, ['data']),
  },
  'GET /api/docker/networks/:name/detail': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object' } }, ['data']),
  },
  'GET /api/docker/volumes/:name/detail': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object' } }, ['data']),
  },
  'GET /api/files': {
    fields: ['ok', 'scope', 'roots', 'path', 'parent', 'items', 'count', 'total', 'page', 'pages', 'pageSize', 'writable', 'guarded', 'overrideRequired', 'reason'],
    schema: schema({
      ok: bool, scope: str, roots: arr, path: str, parent: str, items: arr, count: num, total: num,
      page: num, pages: num, pageSize: num, writable: bool, guarded: bool, overrideRequired: bool, reason: str,
    }, ['scope', 'roots', 'path', 'parent', 'items', 'count', 'page', 'pages']),
  },
  'GET /api/files/scopes': {
    fields: ['ok', 'uid', 'fnos', 'root', 'all', 'layers'],
    schema: schema({ ok: bool, uid: { type: ['integer', 'null'] }, fnos: arr, root: arr, all: arr, layers: arr }, ['uid', 'fnos', 'root', 'all', 'layers']),
  },
  'GET /api/files/stat': {
    fields: ['ok', 'scope', 'path', 'dir', 'size', 'sizeText', 'mtime', 'mode', 'sha256'],
    schema: schema({
      ok: bool, scope: str, path: str, dir: bool, size: num, sizeText: str, mtime: num, mode: num,
      sha256: { type: ['string', 'null'] },
    }, ['scope', 'path', 'dir', 'size', 'mtime', 'mode']),
  },
  'GET /api/storage': {
    fields: ['ok', 'volumes', 'devices', 'totalSize', 'totalUsed', 'smartAvailable'],
    schema: schema({ ok: bool, volumes: arr, devices: arr, totalSize: num, totalUsed: num, smartAvailable: bool }, ['volumes', 'devices', 'totalSize', 'totalUsed', 'smartAvailable']),
  },
  'GET /api/storage/pools': {
    fields: ['ok', 'available', 'reason', 'volumes', 'data'],
    schema: schema({ ok: bool, available: bool, reason: str, volumes: arr, data: { type: 'object' } }, ['available']),
  },
  'POST /api/storage/trim': {
    fields: ['ok', 'output'],
    schema: schema({ ok: bool, output: str }, ['output']),
  },
  'GET /api/jobs': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: jobData }, ['data']),
  },
  'POST /api/jobs': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object', properties: { job: { type: 'object' } }, required: ['job'] } }, ['data']),
  },
  'GET /api/jobs/:id': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object', properties: { job: { type: 'object' }, logTail: arr }, required: ['job', 'logTail'] } }, ['data']),
  },
  'POST /api/jobs/:id/cancel': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object', properties: { job: { type: 'object' } }, required: ['job'] } }, ['data']),
  },
  'POST /api/jobs/:id/retry': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object', properties: { job: { type: 'object' } }, required: ['job'] } }, ['data']),
  },
  'GET /api/jobs/:id/log': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object', properties: { log: str }, required: ['log'] } }, ['data']),
  },
  'DELETE /api/jobs/history': {
    fields: ['ok', 'data'],
    schema: schema({ ok: bool, data: { type: 'object', properties: { removed: num }, required: ['removed'] } }, ['data']),
  },
};
