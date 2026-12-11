export type ErrorCode =
  | 'FNBOX_BAD_REQUEST' | 'FNBOX_UNAUTHORIZED' | 'FNBOX_FORBIDDEN'
  | 'FNBOX_NOT_FOUND' | 'FNBOX_CONFLICT' | 'FNBOX_PRECONDITION'
  | 'FNBOX_CAPABILITY' | 'FNBOX_NOT_IMPLEMENTED' | 'FNBOX_INTERNAL' | 'FNBOX_RATE_LIMIT'
  | 'FNBOX_SSH_FAILED' | 'FNBOX_TIMEOUT' | 'FNBOX_EXEC_FAILED';

const HTTP: Record<ErrorCode, number> = {
  FNBOX_BAD_REQUEST: 400, FNBOX_UNAUTHORIZED: 401, FNBOX_FORBIDDEN: 403,
  FNBOX_NOT_FOUND: 404, FNBOX_CONFLICT: 409, FNBOX_PRECONDITION: 412,
  FNBOX_CAPABILITY: 503, FNBOX_NOT_IMPLEMENTED: 501, FNBOX_INTERNAL: 500, FNBOX_RATE_LIMIT: 429,
  FNBOX_SSH_FAILED: 502, FNBOX_TIMEOUT: 504, FNBOX_EXEC_FAILED: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly hint: string;
  readonly retriable: boolean;
  constructor(code: ErrorCode, message: string, hint = '', retriable = false) {
    super(message);
    this.code = code;
    this.status = HTTP[code];
    this.hint = hint;
    this.retriable = retriable;
  }
  toJSON() {
    return { code: this.code, message: this.message, hint: this.hint, retriable: this.retriable };
  }
}

export function asAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const message = err instanceof Error ? err.message : '未知错误';
  return new AppError('FNBOX_INTERNAL', message, '查看应用日志并在“设置 → 诊断包”导出上下文', true);
}

export function capabilityError(missing: string, hint: string): AppError {
  return new AppError('FNBOX_CAPABILITY', `能力不可用：${missing}`, hint, false);
}
