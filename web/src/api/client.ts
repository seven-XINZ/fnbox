export const API_BASE = '/app/fnbox';
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

let csrfToken = '';

export function setCsrfToken(token: string): void {
  csrfToken = token;
}

export function getCsrfToken(): string {
  return csrfToken;
}

export class ApiError extends Error {
  code?: string;
  status?: number;
  hint?: string;
  retriable?: boolean;
  requestId?: string;

  constructor(
    message: string,
    options: {
      code?: string;
      status?: number;
      hint?: string;
      retriable?: boolean;
      requestId?: string;
      cause?: unknown;
    } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'ApiError';
    this.code = options.code;
    this.status = options.status;
    this.hint = options.hint;
    this.retriable = options.retriable;
    this.requestId = options.requestId;
  }
}

export interface UnauthorizedContext {
  path: string;
  status: number;
  requestId?: string;
}

type UnauthorizedHandler = (context: UnauthorizedContext) => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export interface ApiRequestOptions extends RequestInit {
  skipCsrf?: boolean;
  timeoutMs?: number;
}

function buildUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE}${path.startsWith('/') ? '' : '/'}${path}`;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'AbortError'
    : typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError';
}

export async function api<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const {
    skipCsrf,
    headers,
    body,
    signal,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    ...rest
  } = options;
  const finalHeaders = new Headers(headers);
  if (typeof body === 'string' && body.length > 0 && !finalHeaders.has('content-type')) {
    finalHeaders.set('content-type', 'application/json');
  }
  if (!skipCsrf && options.method && options.method !== 'GET') {
    finalHeaders.set('x-fnbox-csrf', csrfToken);
  }

  const controller = new AbortController();
  let timeoutFired = false;
  const timeoutTimer = setTimeout(() => {
    timeoutFired = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = (): void => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path), {
      ...rest,
      body,
      headers: finalHeaders,
      credentials: 'same-origin',
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timeoutTimer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (timeoutFired) {
      throw new ApiError('请求超时，请检查网络或 NAS 服务状态', {
        code: 'FNBOX_REQUEST_TIMEOUT',
        retriable: true,
        cause: error,
      });
    }
    if (signal?.aborted || controller.signal.aborted || isAbortError(error)) {
      throw new ApiError('请求已取消', {
        code: 'FNBOX_REQUEST_ABORTED',
        retriable: false,
        cause: error,
      });
    }
    throw new ApiError('网络请求失败，请检查连接后重试', {
      code: 'FNBOX_NETWORK_ERROR',
      retriable: true,
      cause: error,
    });
  }

  clearTimeout(timeoutTimer);
  signal?.removeEventListener('abort', onExternalAbort);

  const requestId = response.headers.get('x-request-id') ?? undefined;
  const text = await response.text();
  let payload: {
    ok?: boolean;
    data?: T;
    error?: { message?: string; code?: string; hint?: string; retriable?: boolean };
  };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    throw new ApiError(text.slice(0, 180) || `HTTP ${response.status}`, {
      status: response.status,
      code: `FNBOX_HTTP_${response.status}`,
      retriable: response.status >= 500 || response.status === 429,
      requestId,
    });
  }

  if (!response.ok || !payload.ok) {
    const code = payload.error?.code ?? `FNBOX_HTTP_${response.status}`;
    const message = payload.error?.message ?? `请求失败（${response.status}）`;
    const error = new ApiError(message, {
      status: response.status,
      code,
      hint: payload.error?.hint,
      retriable: payload.error?.retriable ?? (response.status >= 500 || response.status === 429),
      requestId,
    });
    if (response.status === 401 && path !== '/api/v1/session') {
      unauthorizedHandler?.({ path, status: response.status, requestId });
    }
    throw error;
  }

  return payload.data as T;
}
