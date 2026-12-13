export interface SiteConfigFeature {
  label: string;
  enabled: boolean;
  detail: string;
}

export interface SiteConfigSummary {
  domains: string[];
  listens: string[];
  upstream: string;
  root: string;
  certificate: string;
  tls: boolean;
  features: SiteConfigFeature[];
  keyValues: Array<{ label: string; value: string }>;
}

function allMatches(text: string, pattern: RegExp): string[] {
  // matchAll requires a global regex; callers may pass a non-global pattern for firstMatch.
  const globalPattern = pattern.flags.includes('g')
    ? pattern
    : new RegExp(pattern.source, `${pattern.flags}g`);
  return [...text.matchAll(globalPattern)].map((match) => (match[1] ?? '').trim()).filter(Boolean);
}

function firstMatch(text: string, pattern: RegExp): string {
  return allMatches(text, pattern)[0] ?? '';
}

function has(text: string, pattern: RegExp): boolean {
  return pattern.test(text);
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export function parseSiteConfigSummary(content: string): SiteConfigSummary {
  const text = content || '';
  const domains = unique(allMatches(text, /server_name\s+([^;]+);/gi).flatMap((value) => value.split(/\s+/)).filter((value) => value && value !== '_'));
  const listens = unique(allMatches(text, /listen\s+([^;]+);/gi));
  const upstream = firstMatch(text, /proxy_pass\s+([^;]+);/i);
  const root = firstMatch(text, /^\s*root\s+([^;]+);/im);
  const certificate = firstMatch(text, /ssl_certificate\s+([^;]+);/i);
  const tls = listens.some((value) => /\bssl\b/i.test(value)) || Boolean(certificate);

  const feature = (label: string, enabled: boolean, detail: string): SiteConfigFeature => ({ label, enabled, detail });
  const features: SiteConfigFeature[] = [
    feature('HTTPS / SSL', tls, certificate || (tls ? '监听端口启用 SSL' : '未配置证书')),
    feature('反向代理', has(text, /proxy_pass\s+/i), upstream || '已配置代理指令'),
    feature('WebSocket', has(text, /Upgrade\s+[\$]http_upgrade/i), '包含 Upgrade 转发头'),
    feature('伪静态 / 重写', has(text, /\b(rewrite|try_files)\b/i), firstMatch(text, /(?:rewrite|try_files)\s+([^;]+);/i) || '包含 rewrite 或 try_files'),
    feature('重定向', has(text, /\breturn\s+30[128]\b|rewrite\s+.*\b(redirect|permanent)\b/i), firstMatch(text, /return\s+(30[128])\s+([^;]+);/i) || '包含跳转规则'),
    feature('Basic Auth', has(text, /auth_basic\s+/i), firstMatch(text, /auth_basic\s+([^;]+);/i) || '已启用访问密码'),
    feature('CORS', has(text, /Access-Control-Allow-Origin/i), firstMatch(text, /Access-Control-Allow-Origin\s+([^;]+);/i) || '已配置跨域响应头'),
    feature('真实 IP', has(text, /set_real_ip_from|real_ip_header/i), firstMatch(text, /real_ip_header\s+([^;]+);/i) || '已配置代理来源还原'),
    feature('流量限制', has(text, /limit_req|limit_conn|limit_rate/i), firstMatch(text, /(?:limit_req|limit_conn|limit_rate)\s+([^;]+);/i) || '已配置限速或并发限制'),
    feature('负载均衡', has(text, /\bupstream\s+[A-Za-z0-9_.-]+\s*\{/i), firstMatch(text, /upstream\s+([A-Za-z0-9_.-]+)\s*\{/i) || '已定义 upstream'),
    feature('防盗链', has(text, /valid_referers/i), firstMatch(text, /valid_referers\s+([^;]+);/i) || '已配置 Referer 白名单'),
    feature('静态目录', Boolean(root), root || '未配置 root'),
    feature('默认文档', has(text, /^\s*index\s+/im), firstMatch(text, /^\s*index\s+([^;]+);/im) || '未显式配置 index'),
    feature('代理缓存', has(text, /proxy_cache\s+/i), firstMatch(text, /proxy_cache\s+([^;]+);/i) || '已配置缓存'),
    feature('Gzip 压缩', has(text, /^\s*gzip\s+on\s*;/im), '已启用 gzip'),
    feature('访问日志', has(text, /access_log\s+/i), firstMatch(text, /access_log\s+([^;]+);/i) || '使用默认访问日志'),
    feature('错误日志', has(text, /error_log\s+/i), firstMatch(text, /error_log\s+([^;]+);/i) || '使用默认错误日志')
  ];

  const keyValues: Array<{ label: string; value: string }> = [
    { label: '域名', value: domains.join('，') || '—' },
    { label: '监听', value: listens.join('；') || '—' },
    { label: '上游', value: upstream || '—' },
    { label: '网站目录', value: root || '—' },
    { label: '证书', value: certificate || '—' },
    { label: '默认文档', value: firstMatch(text, /^\s*index\s+([^;]+);/im) || '—' },
    { label: '访问日志', value: firstMatch(text, /access_log\s+([^;]+);/i) || '—' },
    { label: '错误日志', value: firstMatch(text, /error_log\s+([^;]+);/i) || '—' }
  ];

  return { domains, listens, upstream, root, certificate, tls, features, keyValues };
}
