import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';
import { AppError } from './errors.js';

const METADATA_ADDRESSES = new Set(['169.254.169.254', '100.100.100.200', 'fd00:ec2::254']);

export function isCloudMetadataAddress(address: string): boolean {
  return METADATA_ADDRESSES.has(address.toLowerCase());
}

export function isPrivateAddress(address: string): boolean {
  const value = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (value === '::1' || value === '0.0.0.0' || value.startsWith('fe80:') || value.startsWith('fc') || value.startsWith('fd')) return true;
  const match = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (a === 0 || a === 127 || a === 10) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export async function assertSafeHttpUrl(raw: string, allowInternal = false): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError('FNBOX_BAD_REQUEST', '源地址不是合法 URL', '填写 http(s):// 开头的 fnpack.json 地址');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('FNBOX_BAD_REQUEST', '源地址协议不允许', '只允许 http 或 https');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isCloudMetadataAddress(host)) {
    throw new AppError('FNBOX_FORBIDDEN', '禁止访问云元数据地址', '该地址可能泄露实例凭据，fnbox 不会访问');
  }
  if (net.isIP(host)) {
    if (isPrivateAddress(host) && !allowInternal) {
      throw new AppError('FNBOX_FORBIDDEN', '默认禁止访问内网地址', '如确为 NAS 内网源，请在源设置中显式开启“允许内网地址”');
    }
    return url;
  }
  const list = await dns.lookup(host, { all: true }).catch(() => []);
  if (!list.length) throw new AppError('FNBOX_CAPABILITY', '源域名无法解析', '检查 DNS 或源地址');
  for (const item of list) {
    if (isCloudMetadataAddress(item.address)) throw new AppError('FNBOX_FORBIDDEN', '禁止访问云元数据地址', '该地址可能泄露实例凭据');
    if (isPrivateAddress(item.address) && !allowInternal) {
      throw new AppError('FNBOX_FORBIDDEN', '默认禁止访问内网地址', '如确为 NAS 内网源，请显式开启“允许内网地址”');
    }
  }
  return url;
}

export function createSafeLookup(allowInternal: boolean): net.LookupFunction {
  return (hostname, options, callback): void => {
    const done = callback as unknown as (
      err: Error | null,
      address: string | Array<{ address: string; family: number }>,
      family?: number,
    ) => void;
    dns.lookup(hostname, { all: true }).then((list) => {
      const allowed = list.filter((item) => !isCloudMetadataAddress(item.address) && (!isPrivateAddress(item.address) || allowInternal));
      if (!allowed.length) {
        done(new AppError('FNBOX_FORBIDDEN', '源地址解析结果被安全策略拒绝', '检查内网开关与云元数据限制'), '', 0);
        return;
      }
      if (options?.all) {
        done(null, allowed.map((item) => ({ address: item.address, family: item.family })));
        return;
      }
      const pick = allowed[0]!;
      done(null, pick.address, pick.family);
    }).catch((error: unknown) => done(error instanceof Error ? error : new Error(String(error)), '', 0));
  };
}

export interface SafeHttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  url: string;
}

export interface SafeHttpRequestOptions {
  method?: 'GET' | 'HEAD';
  headers?: Record<string, string>;
  timeoutMs?: number;
  allowInternal?: boolean;
  maxRedirects?: number;
}

export async function safeHttpRequest(raw: string, options: SafeHttpRequestOptions = {}): Promise<SafeHttpResult> {
  const maxRedirects = options.maxRedirects ?? 5;
  let current = raw;
  let redirects = 0;
  for (;;) {
    const url = await assertSafeHttpUrl(current, options.allowInternal ?? false);
    const mod = url.protocol === 'https:' ? https : http;
    const result = await new Promise<SafeHttpResult>((resolve, reject) => {
      const req = mod.request({
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: options.method ?? 'GET',
        headers: options.headers,
        lookup: createSafeLookup(options.allowInternal ?? false),
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), url: current }));
      });
      req.setTimeout(options.timeoutMs ?? 10_000, () => req.destroy(new Error('请求超时')));
      req.on('error', reject);
      req.end();
    });
    if ([301, 302, 303, 307, 308].includes(result.status) && result.headers.location && redirects < maxRedirects) {
      current = new URL(String(result.headers.location), current).toString();
      redirects += 1;
      continue;
    }
    return result;
  }
}
