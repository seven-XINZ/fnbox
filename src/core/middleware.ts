import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { appendJsonl, dataPath, securityEvent, today } from './store.js';
import { requireAdmin, verifyCsrf, type Principal } from './identity.js';
import { AppError } from './errors.js';
import type { RouteDefinition } from './router.js';

export const REQUEST_ID_HEADER = 'x-request-id';
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

export function applySecurityHeaders(res: ServerResponse): void {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'SAMEORIGIN');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'content-security-policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'self' https://*.fnnas.com; base-uri 'none'; object-src 'none'",
  );
}

function headerValue(req: IncomingMessage, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

export function ensureRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = headerValue(req, REQUEST_ID_HEADER).trim();
  const requestId = REQUEST_ID_PATTERN.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader(REQUEST_ID_HEADER, requestId);
  (res as ServerResponse & { requestId?: string }).requestId = requestId;
  return requestId;
}

function clientIp(req: IncomingMessage): string {
  const forwarded = headerValue(req, 'x-forwarded-for').split(',')[0]?.trim() ?? '';
  return forwarded.replace(/^::ffff:/, '') || req.socket.remoteAddress?.replace(/^::ffff:/, '') || '';
}

export function enforceRoutePolicy(
  route: Pick<RouteDefinition, 'admin' | 'csrf' | 'path'>,
  req: IncomingMessage,
  res: ServerResponse,
  principal: Principal,
): void {
  const requestId = (res as ServerResponse & { requestId?: string }).requestId ?? headerValue(req, REQUEST_ID_HEADER);
  const recordDenial = (reason: string): void => {
    try {
      securityEvent(principal.username, 'authz.denied', String(route.path), {
        method: req.method ?? '',
        path: req.url ?? '',
        reason,
        requestId,
      }, { uid: principal.uid, source: principal.source, requestId });
    } catch {
      // 安全事件落盘失败不能改变鉴权拒绝结果。
    }
  };
  // 先校验跨站请求伪造，再校验管理员身份；与已迁移处理器内的历史顺序保持一致。
  if (route.csrf === true) {
    try {
      verifyCsrf(req, principal);
    } catch (error) {
      recordDenial('csrf');
      throw error;
    }
  }
  if (route.admin === true) {
    try {
      requireAdmin(principal);
    } catch (error) {
      recordDenial('admin');
      throw error;
    }
  }
}

export function readJsonBody(req: IncomingMessage, maxBytes = 1_048_576): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBytes) {
        reject(new AppError('FNBOX_BAD_REQUEST', '请求体过大', `上限 ${maxBytes} 字节`));
        req.destroy();
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) { resolve({}); return; }
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new AppError('FNBOX_BAD_REQUEST', '请求体必须是 JSON 对象', '检查请求体格式'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new AppError('FNBOX_BAD_REQUEST', '请求体不是 JSON', '检查 content-type 与 JSON 格式'));
      }
    });
    req.on('error', reject);
  });
}

export interface ErrorResponseContext {
  method?: string;
  path?: string;
}

export function sendErrorResponse(
  res: ServerResponse,
  error: unknown,
  requestId?: string,
  context: ErrorResponseContext = {},
): void {
  if (res.headersSent) return;
  const appError = error instanceof AppError
    ? error
    : new AppError('FNBOX_INTERNAL', '服务器内部错误', '查看应用日志或在“设置 → 诊断包”导出上下文', true);
  const safeRequestId = requestId ?? (res as ServerResponse & { requestId?: string }).requestId ?? '';
  if (!(error instanceof AppError) || appError.status >= 500) {
    const entry = {
      ts: new Date().toISOString(),
      requestId: safeRequestId,
      method: context.method ?? '',
      path: context.path ?? '',
      status: appError.status,
      code: appError.code,
      message: appError.message,
      hint: appError.hint,
      retriable: appError.retriable,
      stack: error instanceof Error ? error.stack : undefined,
    };
    try {
      appendJsonl(dataPath('errors', `${today()}.jsonl`), entry);
    } catch {
      // 错误日志落盘失败不能阻止客户端错误响应。
    }
    if (!(error instanceof AppError)) console.error(`[fnbox] unhandled error requestId=${safeRequestId || '-'}`, error);
  }
  res.writeHead(appError.status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(safeRequestId ? { [REQUEST_ID_HEADER]: safeRequestId } : {}),
  });
  res.end(JSON.stringify({
    ok: false,
    error: { ...appError.toJSON(), requestId: safeRequestId || undefined },
  }));
}

export interface AccessLogEntry {
  ts: string;
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  user: string;
  uid: string;
  source: Principal['source'] | 'anonymous';
  ip: string;
}

export function installAccessLog(
  req: IncomingMessage,
  res: ServerResponse,
  principal: Principal | null,
  requestId: string,
  startedAt: number,
  pathname?: string,
): void {
  res.once('finish', () => {
    const entry: AccessLogEntry = {
      ts: new Date().toISOString(),
      requestId,
      method: req.method ?? 'GET',
      path: pathname ?? new URL(req.url ?? '/', 'http://localhost').pathname,
      status: res.statusCode,
      durationMs: Math.max(0, Date.now() - startedAt),
      user: principal?.username ?? 'anonymous',
      uid: principal?.uid ?? '',
      source: principal?.source ?? 'anonymous',
      ip: clientIp(req),
    };
    try {
      appendJsonl(dataPath('access', `${today()}.jsonl`), entry);
    } catch {
      // 访问日志失败不得影响请求响应；审计与业务日志仍由各自通道负责。
    }
  });
}
