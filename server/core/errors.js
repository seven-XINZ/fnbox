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
