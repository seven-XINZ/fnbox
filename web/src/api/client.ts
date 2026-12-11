let csrfToken = '';

export function setCsrfToken(token: string): void {
  csrfToken = token;
}

export class ApiError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

interface RequestOptions extends RequestInit {
  skipCsrf?: boolean;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { skipCsrf, headers, body, ...rest } = options;
  const finalHeaders = new Headers(headers);
  if (body && !finalHeaders.has('content-type')) finalHeaders.set('content-type', 'application/json');
  if (!skipCsrf && options.method && options.method !== 'GET') {
    finalHeaders.set('x-fnbox-csrf', csrfToken);
  }

  const response = await fetch(`/app/fnbox${path}`, {
    ...rest,
    body,
    headers: finalHeaders,
    credentials: 'same-origin'
  });

  const text = await response.text();
  let payload: { ok?: boolean; data?: T; error?: { message?: string; code?: string } };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    throw new ApiError(text.slice(0, 180) || `HTTP ${response.status}`);
  }

  if (!response.ok || !payload.ok) {
    throw new ApiError(payload.error?.message ?? `请求失败（${response.status}）`, payload.error?.code);
  }
  return payload.data as T;
}
