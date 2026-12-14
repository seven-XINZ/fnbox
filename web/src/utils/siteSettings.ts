// 站点设置中心的纯函数工具：所有修改都先作用于配置文本，
// 最终仍由后端 sites/action=save 执行 nginx -t、失败回滚和 reload。

export interface RateLimitForm {
  enabled: boolean;
  zone: string;
  rate: string;
  burst: string;
  conn: string;
}

export interface RedirectForm {
  enabled: boolean;
  path: string;
  target: string;
  code: '301' | '302';
}

export interface RefererForm {
  enabled: boolean;
  domains: string;
  allowEmpty: boolean;
}

export interface CorsForm {
  enabled: boolean;
  origin: string;
  methods: string;
}

export interface RealIpForm {
  enabled: boolean;
  cidr: string;
  header: string;
}

export interface ProxyLocationForm {
  enabled: boolean;
  path: string;
  target: string;
  websocket: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeList(value: string): string[] {
  return [...new Set(value.split(/[\s,，;；]+/).map((item) => item.trim()).filter(Boolean))];
}

function matchServerBlocks(content: string): Array<{ open: number; close: number; brace: number }> {
  const blocks: Array<{ open: number; close: number; brace: number }> = [];
  const openRe = /\bserver\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(content)) !== null) {
    const open = match.index + match[0].length - 1;
    let depth = 0;
    let quote: '' | '"' | "'" = '';
    let lineComment = false;
    for (let i = open; i < content.length; i += 1) {
      const ch = content[i]!;
      const next = content[i + 1] ?? '';
      if (lineComment) {
        if (ch === '\n') lineComment = false;
        continue;
      }
      if (quote) {
        if (ch === '\\') { i += 1; continue; }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '#') { lineComment = true; continue; }
      if (ch === '"' || ch === "'") { quote = ch as '"' | "'"; continue; }
      if (ch === '{') depth += 1;
      if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          blocks.push({ open, close: i, brace: open });
          break;
        }
      }
    }
  }
  return blocks;
}

function insertBeforeServerCloses(content: string, block: string): string {
  const blocks = matchServerBlocks(content);
  if (!blocks.length) return `${content.trimEnd()}\n\n${block}\n`;
  let next = content;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const item = blocks[i]!;
    const before = next.slice(0, item.close);
    const after = next.slice(item.close);
    const indent = '    ';
    next = `${before}${indent}${block.split('\n').join(`\n${indent}`)}\n${after}`;
  }
  return next;
}

export function removeManagedBlock(content: string, id: string): string {
  const pattern = new RegExp(`\\n?# fnbox:begin:${escapeRegExp(id)}[\\s\\S]*?# fnbox:end:${escapeRegExp(id)}\\n?`, 'g');
  return content.replace(pattern, '\n');
}

export function upsertManagedBlock(content: string, id: string, body: string, placement: 'server' | 'http' = 'server'): string {
  const cleaned = removeManagedBlock(content, id);
  const block = `# fnbox:begin:${id}\n${body.trim()}\n# fnbox:end:${id}`;
  if (placement === 'http') return `${cleaned.trimEnd()}\n\n${block}\n`;
  return insertBeforeServerCloses(cleaned, block);
}

export function removeManagedSetting(content: string, id: string): string {
  return removeManagedBlock(content, id);
}

export function upsertServerDirective(content: string, name: string, value: string): string {
  const blocks = matchServerBlocks(content);
  if (!blocks.length) return `${content.trimEnd()}\n${name} ${value};\n`;
  let next = content;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const item = blocks[i]!;
    const segment = next.slice(item.open, item.close + 1);
    const directiveRe = new RegExp(`^([ \\t]*)${escapeRegExp(name)}\\s+[^;]*;`, 'im');
    const match = segment.match(directiveRe);
    let updated: string;
    if (match && match.index !== undefined) {
      const indent = match[1] || '    ';
      updated = segment.slice(0, match.index) + `${indent}${name} ${value};` + segment.slice(match.index + match[0].length);
    } else {
      const indent = '    ';
      updated = `${segment.slice(0, -1)}\n${indent}${name} ${value};\n}`;
    }
    next = next.slice(0, item.open) + updated + next.slice(item.close + 1);
  }
  return next;
}

export function removeServerDirective(content: string, name: string): string {
  const blocks = matchServerBlocks(content);
  let next = content;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const item = blocks[i]!;
    const segment = next.slice(item.open, item.close + 1);
    const pattern = new RegExp(`^[ \\t]*${escapeRegExp(name)}\\s+[^;]*;\\n?`, 'im');
    const updated = segment.replace(pattern, '');
    next = next.slice(0, item.open) + updated + next.slice(item.close + 1);
  }
  return next;
}

export function parseDirective(content: string, name: string): string {
  const match = content.match(new RegExp(`^\\s*${escapeRegExp(name)}\\s+([^;]+);`, 'im'));
  return (match?.[1] ?? '').trim();
}

export function parseServerNames(content: string): string[] {
  return normalizeList(parseDirective(content, 'server_name'));
}

export function parseListenDirectives(content: string): string[] {
  return [...content.matchAll(/^\s*listen\s+([^;]+);/gim)].map((m) => m[1]!.trim()).filter(Boolean);
}

export function setServerNames(content: string, domains: string[]): string {
  const names = normalizeList(domains).filter((item) => item && item !== '_');
  if (!names.length) throw new Error('至少保留一个主域名');
  return upsertServerDirective(content, 'server_name', names.join(' '));
}

export function setRoot(content: string, root: string): string {
  const value = root.trim();
  if (!/^\/[A-Za-z0-9._\/-]+$/.test(value)) throw new Error('网站目录必须是绝对路径，例如 /www/sites/app');
  return upsertServerDirective(content, 'root', value);
}

export function setIndex(content: string, index: string): string {
  const value = index.trim();
  if (!value) return removeServerDirective(content, 'index');
  return upsertServerDirective(content, 'index', value);
}

export function setListenPorts(content: string, httpPort: number, httpsPort: number, ipv6: boolean): string {
  if (!Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65535) throw new Error('HTTP 端口不合法');
  if (!Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535) throw new Error('HTTPS 端口不合法');
  const blocks = matchServerBlocks(content);
  if (!blocks.length) throw new Error('未找到 server 块，无法修改监听端口');
  const lines = [`listen ${httpPort};`];
  if (ipv6) lines.push(`listen [::]:${httpPort};`);
  if (httpsPort !== httpPort) {
    lines.push(`listen ${httpsPort} ssl;`);
    if (ipv6) lines.push(`listen [::]:${httpsPort} ssl;`);
  }
  let next = content;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const item = blocks[i]!;
    let segment = next.slice(item.open, item.close + 1);
    segment = segment.replace(/^[ \t]*listen\s+[^;]+;\n?/gim, '');
    const insertAt = segment.indexOf('{') + 1;
    const indent = '    ';
    segment = `${segment.slice(0, insertAt)}\n${lines.map((line) => `${indent}${line}`).join('\n')}${segment.slice(insertAt)}`;
    next = next.slice(0, item.open) + segment + next.slice(item.close + 1);
  }
  return next;
}

export function buildRateLimitSnippet(form: RateLimitForm): string {
  if (!form.enabled) return '';
  const zone = form.zone.trim() || 'fnbox_rate';
  const rate = form.rate.trim() || '10r/s';
  const burst = form.burst.trim() || '20';
  const conn = form.conn.trim() || '20';
  return [
    `limit_req_zone $binary_remote_addr zone=${zone}:10m rate=${rate};`,
    `limit_req zone=${zone} burst=${burst} nodelay;`,
    `limit_conn ${zone}_conn ${conn};`
  ].join('\n');
}

export function buildRefererSnippet(form: RefererForm): string {
  if (!form.enabled) return '';
  const domains = normalizeList(form.domains).join(' ');
  const empty = form.allowEmpty ? ' none' : '';
  return [
    `valid_referers${empty} blocked server_names ${domains};`,
    'if ($invalid_referer) { return 403; }'
  ].join('\n');
}

export function buildRedirectSnippet(form: RedirectForm): string {
  if (!form.enabled) return '';
  const path = form.path.trim() || '/';
  const target = form.target.trim();
  if (!/^\/[A-Za-z0-9._~!$&'()*+,;=:@\/?-]*$/.test(path)) throw new Error('重定向路径必须以 / 开头');
  if (!/^https?:\/\/[^\s]+$/i.test(target) && !target.startsWith('/')) throw new Error('目标地址需为 http(s):// 或 /path');
  return `location = ${path} { return ${form.code} ${target}; }`;
}

export function buildCorsSnippet(form: CorsForm): string {
  if (!form.enabled) return '';
  const origin = form.origin.trim() || '*';
  const methods = form.methods.trim() || 'GET, POST, PUT, DELETE, OPTIONS';
  return [
    `add_header Access-Control-Allow-Origin "${origin}" always;`,
    `add_header Access-Control-Allow-Methods "${methods}" always;`,
    'add_header Access-Control-Allow-Headers "Content-Type, Authorization, X-Requested-With" always;'
  ].join('\n');
}

export function buildRealIpSnippet(form: RealIpForm): string {
  if (!form.enabled) return '';
  const cidr = form.cidr.trim() || '127.0.0.1';
  const header = form.header.trim() || 'X-Forwarded-For';
  return [`set_real_ip_from ${cidr};`, `real_ip_header ${header};`].join('\n');
}

export function buildProxyLocationSnippet(form: ProxyLocationForm): string {
  if (!form.enabled) return '';
  const path = form.path.trim() || '/fnbox-proxy/';
  const target = form.target.trim();
  if (!/^\/[A-Za-z0-9._~!$&'()*+,;=:@\/?-]*$/.test(path)) throw new Error('代理路径必须以 / 开头');
  if (!/^https?:\/\/[^\s]+$/i.test(target)) throw new Error('代理目标需为 http(s):// 地址');
  const websocket = form.websocket
    ? ['proxy_http_version 1.1;', 'proxy_set_header Upgrade $http_upgrade;', 'proxy_set_header Connection "upgrade";'].join('\n    ')
    : 'proxy_http_version 1.1;';
  return [
    `location ${path} {`,
    `    proxy_pass ${target};`,
    `    ${websocket}`,
    '    proxy_set_header Host $host;',
    '    proxy_set_header X-Real-IP $remote_addr;',
    '    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
    '    proxy_set_header X-Forwarded-Proto $scheme;',
    '}'
  ].join('\n');
}

export const REWRITE_PRESETS: Array<{ id: string; label: string; body: string }> = [
  { id: 'spa', label: 'SPA 前端回退', body: 'try_files $uri $uri/ /index.html;' },
  { id: 'thinkphp', label: 'ThinkPHP / Laravel', body: 'rewrite ^(.*)$ /index.php?s=$1 last;' },
  { id: 'wordpress', label: 'WordPress', body: 'try_files $uri $uri/ /index.php?$args;' },
  { id: 'none', label: '不使用预置规则', body: '' }
];

export function buildRewriteSnippet(presetId: string, custom: string): string {
  if (presetId === 'custom') return custom.trim();
  return REWRITE_PRESETS.find((item) => item.id === presetId)?.body ?? '';
}
