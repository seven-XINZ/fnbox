import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Principal } from './identity.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  pathname: string;
  method: HttpMethod;
  params: Record<string, string>;
  principal: Principal;
}

export type RouteHandler = (ctx: RouteContext) => void | Promise<void>;

export interface RouteDefinition {
  method: HttpMethod;
  path: string | RegExp;
  handler: RouteHandler;
  /** 阶段 2 中间件迁移使用；当前仅声明元数据，尚未接入 server.ts。 */
  admin?: boolean;
  csrf?: boolean;
  capability?: string;
}

export interface RouteMatch {
  route: RouteDefinition;
  params: Record<string, string>;
}

interface CompiledPattern {
  route: RouteDefinition;
  regex: RegExp;
  keys: string[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePath(path: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const source = path
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }
      return escapeRegExp(segment);
    })
    .join('/');
  return { regex: new RegExp(`^${source}/?$`), keys };
}

function patternSpecificity(pattern: CompiledPattern): number {
  const { path } = pattern.route;
  if (typeof path === 'string') {
    const segments = path.split('/').filter(Boolean);
    const staticSegments = segments.filter((segment) => !segment.startsWith(':')).length;
    return 10_000 + staticSegments * 100 + segments.length;
  }
  // 正则路由通常是前缀/兜底族；用源码中的字面量 token 数做保守优先级，
  // 避免宽正则遮蔽已显式注册的字符串动态路由。
  const literalTokens = path.source.match(/\\?[A-Za-z0-9._-]/g) ?? [];
  return literalTokens.length;
}

/**
 * 阶段 2 P2-01：路由注册表骨架。
 * 当前不改变 server.ts 行为；后续按域把 if-pathname 分支迁移到这里。
 */
export class RouteRegistry {
  private readonly exact = new Map<string, RouteDefinition>();
  private readonly patterns: CompiledPattern[] = [];

  add(route: RouteDefinition): this {
    const key = `${route.method} ${String(route.path)}`;
    if (this.exact.has(key)) {
      throw new Error(`重复路由注册：${key}`);
    }
    if (typeof route.path === 'string') {
      if (route.path.includes(':')) {
        const compiled = compilePath(route.path);
        this.patterns.push({ route, regex: compiled.regex, keys: compiled.keys });
      } else {
        this.exact.set(key, route);
      }
    } else {
      this.patterns.push({ route, regex: new RegExp(route.path.source, route.path.flags), keys: [] });
    }
    return this;
  }

  match(method: HttpMethod, pathname: string): RouteMatch | null {
    const exact = this.exact.get(`${method} ${pathname}`);
    if (exact) return { route: exact, params: {} };

    let best: { pattern: CompiledPattern; match: RegExpExecArray; score: number } | null = null;
    for (const pattern of this.patterns) {
      if (pattern.route.method !== method) continue;
      const match = pattern.regex.exec(pathname);
      if (!match) continue;
      const score = patternSpecificity(pattern);
      if (!best || score > best.score) best = { pattern, match, score };
    }
    if (!best) return null;

    const selected = best;
    const params: Record<string, string> = {};
    selected.pattern.keys.forEach((key, index) => {
      params[key] = decodeURIComponent(selected.match[index + 1] ?? '');
    });
    return { route: selected.pattern.route, params };
  }

  get size(): number {
    return this.exact.size + this.patterns.length;
  }
}
