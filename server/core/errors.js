/**
 * 统一错误封装。
 *
 * 对外只暴露大写 code、中文 message 与可操作 fixHint；HTTP 状态单独给出。
 * 前端只按 code 分支，不解析文案。
 */
export const ERROR_CODES = {
  EPERM: 403,
  ENOTFOUND: 404,
  ECONNREFUSED: 502,
  ECAPMISS: 409,
  ENAMING: 422,
  ECROSSFS: 409,
  EUNAUTH: 401,
  ETIMEDOUT: 504,
  ELOCKED: 423,
  EBUSY: 409,
  EBACKUPINVALID: 422,
  ENOCOMPONENT: 422,
  EIMAGEINVALID: 415,
  EMAFTERWHITELIST: 403,
  ECD2DOCKER: 409,
  EGUARDED: 403,
  EIMAGE_CONSENT: 403,
  EDISK_OFFLINE: 503,
  EDISK_READONLY: 507,
  ETOKENEXPIRED: 401,
  READONLY: 403,
  EPARTIAL: 207,
  EJOBCANCELED: 409,
};

export class ApiError extends Error {
  constructor(code, message, fixHint = '', status = 0) {
    super(message || code);
    this.name = 'ApiError';
    this.code = String(code || 'EPERM').toUpperCase();
    this.fixHint = fixHint;
    this.status = status || ERROR_CODES[this.code] || 400;
  }
}

export function fail(code, message, fixHint = '', status = 0) {
  return new ApiError(code, message, fixHint, status);
}

export function okBody(data = {}, code = '') {
  return { ok: true, data, code: code || undefined };
}

export const DISK_FAILURE_REASONS = Object.freeze([
  'disk_offline',
  'disk_readonly',
  'io_error',
  'hash_mismatch',
]);

const READONLY_FS_CODES = new Set(['EROFS']);
const OFFLINE_FS_CODES = new Set(['EIO', 'ENODEV', 'ESTALE', 'ENXIO', 'ENOTCONN']);
const HASH_CODES = new Set(['EVERIFY', 'EBACKUPINVALID', 'EHASHMISMATCH']);

/**
 * 把底层 fs / Job 错误归类为稳定的磁盘故障语义。
 * 只对带 syscall/path 或显式 force 的错误生效，避免把普通 404/权限错误误判为磁盘故障。
 */
export function classifyDiskFailure(err, opts = {}) {
  const sourceCode = String((err && err.code) || '').toUpperCase();
  const fsLike = !!(err && (err.syscall || err.path)) || opts.force === true;
  if (!sourceCode) return null;
  let code = '';
  let reason = '';
  if (READONLY_FS_CODES.has(sourceCode) || (sourceCode === 'EACCES' && fsLike) || (sourceCode === 'EPERM' && fsLike)) {
    code = 'EDISK_READONLY';
    reason = 'disk_readonly';
  } else if (OFFLINE_FS_CODES.has(sourceCode)) {
    code = 'EDISK_OFFLINE';
    reason = sourceCode === 'EIO' ? 'io_error' : 'disk_offline';
  } else if (sourceCode === 'ENOENT' && (opts.offlineOnMissing === true)) {
    code = 'EDISK_OFFLINE';
    reason = 'disk_offline';
  } else if (HASH_CODES.has(sourceCode) || /hash|校验.*不一致|hash mismatch/i.test(String((err && err.message) || ''))) {
    return { code: 'EVERIFY', reason: 'hash_mismatch', diskRef: String((err && err.path) || opts.diskRef || ''), sourceCode };
  } else {
    return null;
  }
  return { code, reason, diskRef: String((err && err.path) || opts.diskRef || ''), sourceCode };
}

/** 路由/Job 统一入口：保留原错误，附加磁盘故障 code、reason、diskRef。 */
export function normalizeDiskError(err, opts = {}) {
  const info = classifyDiskFailure(err, opts);
  if (!info || String(err && err.code || '').toUpperCase() === info.code) return err;
  const readonly = info.code === 'EDISK_READONLY';
  const message = opts.message || (readonly ? '磁盘只读，无法写入' : '磁盘离线或挂载点不可达');
  const fixHint = opts.fixHint || (readonly ? '检查文件系统只读状态、挂载参数或存储空间写保护' : '检查硬盘连接、挂载点与服务状态后重试');
  const next = new ApiError(info.code, message, fixHint, ERROR_CODES[info.code] || 503);
  next.reason = info.reason;
  next.diskRef = info.diskRef;
  next.sourceCode = info.sourceCode;
  next.cause = err;
  return next;
}

/** Job 失败原因：磁盘故障优先，其次校验/哈希不一致。 */
export function jobFailureFields(err, opts = {}) {
  const info = classifyDiskFailure(err, opts);
  if (info) return { errCode: info.code, reason: info.reason, diskRef: info.diskRef };
  const code = String((err && err.code) || '').toUpperCase();
  if (HASH_CODES.has(code) || /hash|校验.*不一致|hash mismatch/i.test(String((err && err.message) || ''))) {
    return { errCode: code || 'EVERIFY', reason: 'hash_mismatch', diskRef: String((err && err.path) || opts.diskRef || '') };
  }
  return { errCode: code || 'EPERM', reason: '', diskRef: String((err && err.path) || opts.diskRef || '') };
}
