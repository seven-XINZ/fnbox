import fs from 'node:fs';
import path from 'node:path';
import { docker, execContainer, putArchive, createContainer, pullImage } from '../adapters/t3.js';
import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import { filterSiteLogsSince, summarizeSiteLogs, type SiteLogSummary } from './site-log-analysis.js';

export type SiteInfo = {
  file: string;
  domain: string;
  listen: string;
  tls: boolean;
  upstream: string;
  root: string;
  certificate: string;
  block: number;
  enabled: boolean;
  global: boolean;
  type: '反向代理' | '静态' | '其他';
  group: string;
  note: string;
};

export type CertificateInfo = {
  path: string;
  domain: string;
  subject: string;
  issuer: string;
  expiresAt: string;
  daysLeft: number;
  state: 'ok' | 'warn' | 'bad' | 'missing';
};

type SiteMeta = { group?: string; note?: string };

export type OpenRestyContainer = {
  id: string;
  shortId: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  confDir: string;
  managedBy: string;
};

export type OpenRestySnapshot = {
  provider: 'openresty' | 'nginx' | 'none';
  container: OpenRestyContainer | null;
  sites: SiteInfo[];
  globals: SiteInfo[];
  certificates: CertificateInfo[];
  version: string;
  checkedAt: string;
  error?: string;
};

let cache: { at: number; data: OpenRestySnapshot } | null = null;
const TTL = 8_000;
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,90}\.conf(?:\.disabled)?$/;

function str(v: unknown): string { return typeof v === 'string' ? v : v == null ? '' : String(v); }
function names(c: Record<string, unknown>): string { const list = Array.isArray(c.Names) ? c.Names : []; return str(list[0]).replace(/^\//, ''); }
function containerPorts(c: Record<string, unknown>): string {
  const list = Array.isArray(c.Ports) ? c.Ports : [];
  return list.map((x) => {
    const p = (x ?? {}) as Record<string, unknown>;
    return p.PublicPort ? `${str(p.PublicPort)}→${str(p.PrivatePort)}/${str(p.Type) || 'tcp'}` : `${str(p.PrivatePort)}/${str(p.Type) || 'tcp'}`;
  }).filter(Boolean).join('，');
}

function mountsOf(inspect: Record<string, unknown>): Array<{ Source?: string; Destination?: string; Type?: string }> {
  return Array.isArray(inspect.Mounts) ? inspect.Mounts as Array<{ Source?: string; Destination?: string; Type?: string }> : [];
}

async function locate(cs: Array<Record<string, unknown>>): Promise<{ item: Record<string, unknown>; inspect: Record<string, unknown>; confDir: string } | null> {
  const candidates = cs
    .filter((c) => /openresty|nginx/i.test(`${names(c)} ${str(c.Image)}`))
    .sort((a, b) => Number(/openresty/i.test(`${names(b)} ${str(b.Image)}`)) - Number(/openresty/i.test(`${names(a)} ${str(a.Image)}`)));
  for (const item of candidates) {
    const id = str(item.Id);
    if (!id) continue;
    try {
      const inspect = await docker.inspect(id);
      const mounts = mountsOf(inspect);
      const conf = mounts.find((m) => /conf\.d$/.test(str(m.Destination))) ?? mounts.find((m) => /nginx.*conf/i.test(str(m.Destination)));
      if (conf) return { item, inspect, confDir: str(conf.Destination) };
    } catch {
      // 没有权限读取详情时，至少保留第一个匹配容器的状态，站点列表留空。
    }
  }
  const fallback = candidates[0];
  if (!fallback) return null;
  try { return { item: fallback, inspect: await docker.inspect(str(fallback.Id)), confDir: '' }; }
  catch { return { item: fallback, inspect: {}, confDir: '' }; }
}

function serverBlocks(text: string): string[] {
  const out: string[] = [];
  const re = /\bserver\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let i = re.lastIndex; let depth = 1;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
    }
    out.push(text.slice(re.lastIndex, i - 1));
    re.lastIndex = i;
  }
  return out;
}

function first(block: string, re: RegExp): string {
  const m = block.match(re);
  return m && m[1] ? m[1].trim() : '';
}

function all(block: string, re: RegExp): string[] {
  return [...block.matchAll(re)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
}

function baseName(file: string): string { return file.replace(/\.conf(?:\.disabled)?$/i, ''); }
export function isGlobalConfig(file: string): boolean { return /^00-/.test(file); }
export function isEnabledConfig(file: string): boolean { return !/\.disabled$/i.test(file); }

function serverRoot(block: string): string {
  let depth = 1;
  for (const raw of block.split('\n')) {
    const line = raw.split('#')[0] ?? '';
    if (depth === 1) {
      const m = line.match(/^\s*root\s+([^;]+);/i);
      if (m) return (m[1] ?? '').trim();
    }
    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
  }
  return '';
}

export function parseSiteConfig(file: string, text: string): SiteInfo[] {
  const rows: SiteInfo[] = [];
  const blocks = serverBlocks(text);
  const enabled = isEnabledConfig(file);
  const global = isGlobalConfig(file);
  blocks.forEach((block, blockIndex) => {
    // 跳过仅做 upstream/stream 的 server 块。
    if (!/listen\s|server_name\s|proxy_pass\s|root\s/.test(block)) return;
    const serverNames = all(block, /\bserver_name\s+([^;]+);/gi).flatMap((x) => x.split(/\s+/)).filter((x) => x && x !== '_');
    const listens = all(block, /listen\s+([^;]+);/gi);
    const tls = listens.some((x) => /\bssl\b/i.test(x)) || /ssl_certificate\s+/.test(block);
    const up = first(block, /proxy_pass\s+([^;]+);/i);
    const root = serverRoot(block) || first(block, /root\s+([^;]+);/i);
    const cert = first(block, /ssl_certificate\s+([^;]+);/i);
    const proxy = Boolean(up) || /include\s+[^;]*proxy/i.test(block);
    const domain = serverNames.length ? serverNames.join('，') : baseName(file);
    rows.push({
      file,
      domain,
      listen: listens.length ? listens.join('；') : (tls ? '443 ssl' : '80'),
      tls,
      upstream: up || (proxy ? '' : '—'),
      root: proxy ? '' : root,
      certificate: cert,
      block: blockIndex + 1,
      enabled,
      global,
      type: proxy ? '反向代理' : root ? '静态' : '其他',
      group: '',
      note: '',
    });
  });
  return rows;
}

function safeConfFile(input: string): { name: string; enabled: boolean; base: string } {
  let file = String(input ?? '').trim();
  const disabled = /\.disabled$/i.test(file);
  file = file.replace(/\.disabled$/i, '');
  if (!/\.conf$/i.test(file)) file = `${file}.conf`;
  if (!FILE_NAME_RE.test(`${file}${disabled ? '.disabled' : ''}`)) {
    throw new AppError('FNBOX_BAD_REQUEST', '站点配置文件名不合法', '只允许字母、数字、点、下划线、短横线，并以 .conf 结尾');
  }
  return { name: `${file}${disabled ? '.disabled' : ''}`, enabled: !disabled, base: file };
}

function targetName(base: string, enabled: boolean): string { return `${base}${enabled ? '' : '.disabled'}`; }

async function proxyTargets(id: string, files: Array<{ name: string; text: string }>): Promise<Map<string, string>> {
  const patternByFile = new Map<string, string[]>();
  for (const f of files) {
    const ps = [...f.text.matchAll(/^\s*include\s+([^;]*proxy[^;]*);/gim)].map((m) => (m[1] ?? '').trim()).filter((p) => /^\/[A-Za-z0-9._*/-]+$/.test(p));
    if (ps.length) patternByFile.set(f.name, [...new Set(ps)]);
  }
  const patterns = [...new Set([...patternByFile.values()].flat())];
  const out = new Map<string, string>();
  if (!patterns.length) return out;
  const script = patterns.map((p) => `for f in ${p}; do [ -f "$f" ] && { echo "@@@$f"; cat "$f"; }; done`).join('\n');
  try {
    const text = (await execContainer(id, ['sh', '-lc', script], 12_000)).output;
    const pathTargets = new Map<string, string[]>();
    for (const block of text.split('@@@').slice(1)) {
      const nl = block.indexOf('\n');
      if (nl < 0) continue;
      const p = block.slice(0, nl).trim();
      const targets = [...block.slice(nl + 1).matchAll(/proxy_pass\s+([^;]+);/gi)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
      pathTargets.set(p, [...new Set(targets)]);
    }
    const glob = (pat: string): RegExp => new RegExp(`^${pat.split('*').map((x) => x.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')).join('.*')}$`);
    for (const [file, ps] of patternByFile) {
      const pins = ps.map(glob);
      const targets = [...new Set([...pathTargets.entries()].filter(([p]) => pins.some((re) => re.test(p))).flatMap(([, v]) => v))];
      if (targets.length) out.set(file, targets.join('，'));
    }
  } catch { /* 读取失败时保留空值，不编造上游 */ }
  return out;
}

async function readConfigs(id: string, confDir: string): Promise<{ files: Array<{ name: string; text: string }>; version: string }> {
  const safe = confDir.replace(/'/g, `'\\''`);
  const list = await execContainer(id, ['sh', '-lc', `cd '${safe}' 2>/dev/null || exit 9; for f in *.conf *.conf.disabled; do [ -f "$f" ] || continue; printf '\\n@@@FNBOX %s\\n' "$f"; cat "$f"; done`], 20_000);
  if (list.exitCode !== 0) throw new AppError('FNBOX_CAPABILITY', `读取 OpenResty 配置失败（exit ${list.exitCode}）`, '检查容器是否运行以及 conf.d 是否可读');
  if (list.output.length > 2_000_000) throw new AppError('FNBOX_CAPABILITY', 'OpenResty 配置超过 2MB', '缩小 conf.d 范围后再同步');
  const files: Array<{ name: string; text: string }> = [];
  const re = /@@@FNBOX ([^\n]+)\n([\s\S]*?)(?=\n@@@FNBOX |$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(list.output))) files.push({ name: m[1]!.trim(), text: m[2] ?? '' });
  const version = await execContainer(id, ['sh', '-lc', 'if command -v openresty >/dev/null 2>&1; then openresty -v; elif [ -x /usr/local/openresty/bin/openresty ]; then /usr/local/openresty/bin/openresty -v; else nginx -v; fi'], 8_000)
    .then((r) => r.output.trim().split('\n')[0] ?? '')
    .catch(() => '');
  return { files, version };
}

const META_FILE = () => dataPath('sites-meta.json');

function applyMeta(rows: SiteInfo[]): SiteInfo[] {
  const meta = readJson<Record<string, SiteMeta>>(META_FILE(), {});
  return rows.map((r) => {
    const m = meta[r.file] ?? {};
    return { ...r, group: String(m.group ?? '').slice(0, 40), note: String(m.note ?? '').slice(0, 200) };
  });
}

async function readCertificates(id: string, rows: SiteInfo[]): Promise<CertificateInfo[]> {
  const paths = [...new Set(rows.map((r) => r.certificate).filter((p) => p && /^\/[A-Za-z0-9._\/-]+$/.test(p) && p.length < 220))];
  if (!paths.length) return [];
  const quoted = paths.map((p) => `'${p.replace(/'/g, `'\\''`)}'`).join(' ');
  const script = `for p in ${quoted}; do printf '\\n@@@FNBOX_CERT %s\\n' "$p"; if [ -f "$p" ]; then openssl x509 -in "$p" -noout -subject -issuer -enddate 2>&1; else echo FNBOX_MISSING; fi; done`;
  const r = await execContainer(id, ['sh', '-lc', script], 15_000).catch(() => ({ output: '', exitCode: -1 }));
  const out: CertificateInfo[] = [];
  const re = /@@@FNBOX_CERT ([^\n]+)\n([\s\S]*?)(?=\n@@@FNBOX_CERT |$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(r.output))) {
    const path = m[1]!.trim();
    const body = (m[2] ?? '').trim();
    const domain = rows.find((x) => x.certificate === path)?.domain ?? '';
    if (/FNBOX_MISSING/.test(body)) { out.push({ path, domain, subject: '', issuer: '', expiresAt: '', daysLeft: -1, state: 'missing' }); continue; }
    const subject = (body.match(/subject=\s*(.+)/)?.[1] ?? '').trim();
    const issuer = (body.match(/issuer=\s*(.+)/)?.[1] ?? '').trim();
    const end = (body.match(/notAfter=\s*(.+)/)?.[1] ?? '').trim();
    const at = end ? new Date(end) : new Date(NaN);
    const daysLeft = Number.isNaN(at.getTime()) ? -1 : Math.ceil((at.getTime() - Date.now()) / 86_400_000);
    const issuerCN = issuer.match(/CN\s*=\s*([^,]+)/)?.[1]?.trim() ?? issuer;
    out.push({
      path, domain, subject: subject.match(/CN\s*=\s*([^,]+)/)?.[1]?.trim() ?? subject, issuer: issuerCN,
      expiresAt: Number.isNaN(at.getTime()) ? '' : at.toISOString(), daysLeft,
      state: daysLeft < 0 ? 'bad' : daysLeft <= 30 ? 'warn' : 'ok',
    });
  }
  return out.sort((a, b) => a.domain.localeCompare(b.domain));
}

export async function openRestySnapshot(refresh = false): Promise<OpenRestySnapshot> {
  if (!refresh && cache && Date.now() - cache.at < TTL) return cache.data;
  let cs: Array<Record<string, unknown>>;
  try { cs = await docker.containers(); }
  catch (e) {
    const data: OpenRestySnapshot = { provider: 'none', container: null, sites: [], globals: [], certificates: [], version: '', checkedAt: new Date().toISOString(), error: e instanceof Error ? e.message : String(e) };
    cache = { at: Date.now(), data };
    return data;
  }
  const hit = await locate(cs);
  if (!hit) {
    const data: OpenRestySnapshot = { provider: 'none', container: null, sites: [], globals: [], certificates: [], version: '', checkedAt: new Date().toISOString() };
    cache = { at: Date.now(), data };
    return data;
  }
  const { item, inspect, confDir } = hit;
  const fullId = str(item.Id);
  const image = str((inspect.Config as Record<string, unknown> | undefined)?.Image) || str(item.Image);
  const state = str((inspect.State as Record<string, unknown> | undefined)?.Status) || str(item.State);
  const status = str((inspect.State as Record<string, unknown> | undefined)?.Running) === 'true' ? 'running' : state;
  const labels = (inspect.Config as Record<string, unknown> | undefined)?.Labels as Record<string, string> | undefined;
  const provider: OpenRestySnapshot['provider'] = /openresty/i.test(`${names(item)} ${image}`) ? 'openresty' : 'nginx';
  const container: OpenRestyContainer = {
    id: fullId, shortId: fullId.slice(0, 12), name: names(item), image, state: status,
    status: str(item.Status), ports: containerPorts(item), confDir,
    managedBy: labels?.['com.docker.compose.project'] ? '容器编排' : 'Docker',
  };
  let sites: SiteInfo[] = []; let globals: SiteInfo[] = []; let certificates: CertificateInfo[] = []; let version = ''; let error: string | undefined;
  if (!confDir) error = '未找到 conf.d 挂载目录，无法同步站点配置';
  else if (!/^\/[A-Za-z0-9._\/-]+$/.test(confDir)) error = 'conf.d 路径不安全，已跳过读取';
  else if (status !== 'running') error = `容器未运行（${status}），先启动后再同步站点`;
  else {
    try {
      const read = await readConfigs(fullId, confDir);
      version = read.version;
      const parsed = applyMeta(read.files.flatMap((f) => parseSiteConfig(f.name, f.text)));
      const targets = await proxyTargets(fullId, read.files);
      for (const row of parsed) if (row.type === '反向代理' && !row.upstream) row.upstream = targets.get(row.file) || '由 include 代理配置';
      sites = parsed.filter((s) => !s.global).sort((a, b) => a.domain.localeCompare(b.domain));
      globals = parsed.filter((s) => s.global).sort((a, b) => a.file.localeCompare(b.file));
      certificates = await readCertificates(fullId, parsed.filter((s) => s.certificate));
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  const data: OpenRestySnapshot = { provider, container, sites, globals, certificates, version, checkedAt: new Date().toISOString(), ...(error ? { error } : {}) };
  cache = { at: Date.now(), data };
  return data;
}

async function ensureContainer(): Promise<OpenRestySnapshot & { container: OpenRestyContainer }> {
  const snap = await openRestySnapshot(true);
  if (!snap.container) throw new AppError('FNBOX_PRECONDITION', '未发现 OpenResty / Nginx 容器', '先在应用商店创建 OpenResty，再回到站点维护');
  if (!snap.container.confDir) throw new AppError('FNBOX_PRECONDITION', 'OpenResty 未挂载 conf.d', '无法定位站点配置目录');
  return snap as OpenRestySnapshot & { container: OpenRestyContainer };
}

export async function readSiteConfig(fileInput: string): Promise<{ file: string; content: string; enabled: boolean }> {
  const snap = await ensureContainer();
  const file = safeConfFile(fileInput);
  const safeDir = snap.container.confDir.replace(/'/g, `'\\''`);
  const safeFile = file.name.replace(/'/g, `'\\''`);
  const r = await execContainer(snap.container.id, ['sh', '-lc', `cd '${safeDir}' || exit 9; [ -f '${safeFile}' ] || exit 7; wc -c < '${safeFile}'; cat '${safeFile}'`], 12_000);
  if (r.exitCode !== 0) throw new AppError('FNBOX_NOT_FOUND', `读取 ${file.name} 失败`, '文件可能已被删除或容器不可读');
  const nl = r.output.indexOf('\n');
  const size = Number(r.output.slice(0, nl));
  const content = r.output.slice(nl + 1);
  if (Number.isFinite(size) && size > 120_000) throw new AppError('FNBOX_BAD_REQUEST', '配置文件超过 120KB', '请精简配置后再编辑');
  return { file: file.name, content, enabled: file.enabled };
}

export type SiteLogFile = {
  path: string;
  kind: 'access' | 'error' | 'other';
  content: string;
  bytes: number;
};

function safeSiteLogPath(input: string): string | null {
  const value = String(input ?? '').trim();
  if (!value || value === 'off' || value.startsWith('syslog:') || value.startsWith('memory:')) return null;
  if (!/^\/[A-Za-z0-9._/-]+$/.test(value) || value.length > 220) return null;
  return value;
}

function resolveSiteLogPath(raw: string): string {
  if (raw.startsWith('/')) return raw;
  return `/usr/local/openresty/nginx/${raw.replace(/^\.\//, '')}`;
}

function collectSiteLogPaths(configContent: string): Map<string, 'access' | 'error' | 'other'> {
  const paths = new Map<string, 'access' | 'error' | 'other'>();
  const addLogPath = (raw: string, kind: 'access' | 'error' | 'other'): void => {
    const safe = safeSiteLogPath(raw);
    if (!safe) return;
    const resolved = resolveSiteLogPath(safe);
    if (!paths.has(resolved)) paths.set(resolved, kind);
  };
  for (const match of configContent.matchAll(/^\s*access_log\s+([^;]+);/gim)) {
    addLogPath((match[1] ?? '').split(/\s+/)[0] ?? '', 'access');
  }
  for (const match of configContent.matchAll(/^\s*error_log\s+([^;]+);/gim)) {
    addLogPath((match[1] ?? '').split(/\s+/)[0] ?? '', 'error');
  }
  addLogPath('/usr/local/openresty/nginx/logs/access.log', 'access');
  addLogPath('/usr/local/openresty/nginx/logs/error.log', 'error');
  return paths;
}

export async function readSiteLogs(fileInput: string, tailInput = 300, sinceInput?: string): Promise<{ file: string; logs: SiteLogFile[]; generatedAt: string; summary: SiteLogSummary }> {
  const snap = await ensureContainer();
  const file = safeConfFile(fileInput);
  const config = await readSiteConfig(file.name);
  const tail = Math.min(2000, Math.max(50, Number(tailInput) || 300));
  let sinceMs: number | null = null;
  if (sinceInput) {
    sinceMs = Date.parse(sinceInput);
    if (!Number.isFinite(sinceMs)) throw new AppError('FNBOX_BAD_REQUEST', '日志时间范围参数无效', '使用 ISO 时间或可解析的相对时间');
  }
  const paths = collectSiteLogPaths(config.content);

  const quoted = [...paths.keys()].map((p) => `'${p.replace(/'/g, `'\\''`)}'`).join(' ');
  const script = `for p in ${quoted}; do if [ -f "$p" ]; then printf '@@FNBOX_LOG_BEGIN@@%s\\n' "$p"; tail -n ${tail} "$p"; printf '\\n@@FNBOX_LOG_END@@\\n'; fi; done`;
  const result = await execContainer(snap.container.id, ['sh', '-lc', script], 15_000);
  const logs: SiteLogFile[] = [];
  const re = /@@FNBOX_LOG_BEGIN@@([^\n]+)\n([\s\S]*?)(?=\n@@FNBOX_LOG_END@@|@@FNBOX_LOG_BEGIN@@|$)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(result.output))) {
    const path = match[1]!.trim();
    const content = (match[2] ?? '').replace(/\n@@FNBOX_LOG_END@@\s*$/, '').trimEnd();
    logs.push({ path, kind: paths.get(path) ?? 'other', content, bytes: Buffer.byteLength(content, 'utf8') });
  }
  const filteredLogs = sinceMs === null ? logs : filterSiteLogsSince(logs, new Date(sinceMs).toISOString());
  const summary = summarizeSiteLogs(filteredLogs);
  return { file: file.name, logs: filteredLogs, generatedAt: new Date().toISOString(), summary };
}

export async function clearSiteLog(fileInput: string, logPathInput: string, actor: string): Promise<{ action: string; file: string; path: string; cleared: boolean }> {
  const snap = await ensureContainer();
  const file = safeConfFile(fileInput);
  const config = await readSiteConfig(file.name);
  const paths = collectSiteLogPaths(config.content);
  const logPath = String(logPathInput ?? '').trim();
  if (!logPath || !paths.has(logPath)) {
    throw new AppError('FNBOX_BAD_REQUEST', '日志路径不在当前站点配置中', '从站点日志列表选择可清空的文件');
  }
  const quoted = `'${logPath.replace(/'/g, `'\''`)}'`;
  const script = `if [ -f ${quoted} ]; then : > ${quoted} || exit 10; else exit 7; fi`;
  const result = await execContainer(snap.container.id, ['sh', '-lc', script], 15_000);
  if (result.exitCode !== 0) {
    throw new AppError('FNBOX_PRECONDITION', `日志清空失败（exit ${result.exitCode}）：${result.output.trim().slice(0, 300)}`, '确认容器内日志文件可写');
  }
  audit(actor, 'sites.logs-clear', `${snap.container.name}/${file.name}`, { path: logPath });
  return { action: 'logs-clear', file: file.name, path: logPath, cleared: true };
}

export async function siteLogFileStatus(fileInput: string, logPathInput: string): Promise<{ file: string; path: string; exists: boolean; size: number }> {
  const snap = await ensureContainer();
  const file = safeConfFile(fileInput);
  const config = await readSiteConfig(file.name);
  const paths = collectSiteLogPaths(config.content);
  const logPath = String(logPathInput ?? '').trim();
  if (!logPath || !paths.has(logPath)) {
    throw new AppError('FNBOX_BAD_REQUEST', '日志路径不在当前站点配置中', '从站点日志列表选择可读取的文件');
  }
  const quoted = `'${logPath.replace(/'/g, `'\''`)}'`;
  const script = `if [ -f ${quoted} ]; then stat -c %s ${quoted}; else printf MISSING; fi`;
  const result = await execContainer(snap.container.id, ['sh', '-lc', script], 15_000);
  if (result.exitCode !== 0) {
    throw new AppError('FNBOX_PRECONDITION', `日志状态读取失败（exit ${result.exitCode}）：${result.output.trim().slice(0, 300)}`, '确认容器内日志文件可读');
  }
  const output = result.output.trim();
  if (output === 'MISSING') return { file: file.name, path: logPath, exists: false, size: 0 };
  const size = Number(output);
  if (!Number.isFinite(size) || size < 0) {
    throw new AppError('FNBOX_PRECONDITION', '日志文件大小读取异常', '稍后重试或检查容器日志文件');
  }
  return { file: file.name, path: logPath, exists: true, size };
}

function runScript(id: string, script: string, timeout = 25_000): Promise<{ output: string; exitCode: number }> {
  return execContainer(id, ['sh', '-lc', script], timeout);
}

const ORX = "orx(){ if command -v openresty >/dev/null 2>&1; then openresty \"$@\"; elif [ -x /usr/local/openresty/bin/openresty ]; then /usr/local/openresty/bin/openresty \"$@\"; else nginx \"$@\"; fi; };";

export type SiteBackup = { id: string; file: string; backup: string; bytes: number; createdAt: string };
const BACKUP_DIR = () => dataPath('site-backups');
export async function backupSite(fileInput: string, actor: string): Promise<SiteBackup> {
  const conf = await readSiteConfig(fileInput);
  const dir = BACKUP_DIR(); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const base = conf.file.replace(/\.conf(?:\.disabled)?$/i, '');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = `${base}-${stamp}.conf`;
  const target = path.join(dir, backup);
  fs.writeFileSync(target, conf.content, { mode: 0o600 });
  const st = fs.statSync(target);
  audit(actor, 'sites.backup', conf.file, { backup, bytes: st.size });
  return { id: backup, file: conf.file, backup, bytes: st.size, createdAt: new Date(st.mtimeMs).toISOString() };
}
export function listSiteBackups(fileInput?: string): SiteBackup[] {
  const dir = BACKUP_DIR();
  if (!fs.existsSync(dir)) return [];
  const base = fileInput ? path.basename(String(fileInput)).replace(/\.conf(?:\.disabled)?$/i, '') : '';
  return fs.readdirSync(dir).filter((x) => /\.conf$/.test(x)).map((x) => {
    const p = path.join(dir, x); const st = fs.statSync(p);
    const m = x.match(/^(.*)-(\d{4}-\d{2}-\d{2}T.*)\.conf$/);
    return { id: x, file: m ? `${m[1]}.conf` : x, backup: x, bytes: st.size, createdAt: new Date(st.mtimeMs).toISOString() };
  }).filter((x) => !base || x.file.replace(/\.conf$/, '') === base).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100);
}
export async function restoreSiteBackup(id: string, actor: string, confirm?: string): Promise<Record<string, unknown>> {
  if (confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '恢复站点备份需要输入 APPLY 确认词', '在恢复确认框中输入 APPLY 后重试');
  }
  const name = path.basename(String(id ?? ''));
  if (!/\.conf$/.test(name) || !/^[A-Za-z0-9._-]+$/.test(name)) throw new AppError('FNBOX_BAD_REQUEST', '备份文件名不合法', '从备份列表选择');
  const p = path.join(BACKUP_DIR(), name);
  if (!fs.existsSync(p)) throw new AppError('FNBOX_NOT_FOUND', '备份不存在', '刷新备份列表');
  const content = fs.readFileSync(p, 'utf8');
  const m = name.match(/^(.*)-\d{4}-\d{2}-\d{2}T.*\.conf$/);
  const file = m ? `${m[1]}.conf` : name;
  const r = await siteAction('save', { file, content, enabled: true, confirm: 'APPLY' }, actor);
  audit(actor, 'sites.restore', name, { file });
  return { ...r, restoredFrom: name };
}

export type SiteAction = 'test' | 'reload' | 'restart' | 'start' | 'stop' | 'save' | 'delete' | 'enable' | 'disable' | 'meta' | 'access' | 'access-get' | 'access-clear' | 'default-set' | 'default-get' | 'pages-get' | 'pages-set' | 'logs-clear';
export type SiteActionInput = { indexHtml?: string; notFoundHtml?: string; confirm?: string; file?: string; content?: string; enabled?: boolean; group?: string; note?: string; force?: boolean; deleteBackups?: boolean; username?: string; password?: string; logPath?: string };

export async function installOpenResty(actor: string): Promise<Record<string, unknown>> {
  const existing = await ensureContainer().catch(() => null);
  if (existing?.container) return { installed: false, already: true, container: existing.container.name, state: existing.container.state };
  const image = 'openresty/openresty:alpine';
  const tags = (await docker.images()).flatMap((x) => Array.isArray(x.RepoTags) ? x.RepoTags as string[] : []);
  if (!tags.includes(image)) await pullImage(image, 300_000);
  const root = dataPath('openresty');
  const dirs = { sites: path.join(root, 'sites'), certs: path.join(root, 'certs'), logs: path.join(root, 'logs'), conf: path.join(root, 'conf'), www: path.join(root, 'www') };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true, mode: 0o755 });
  const nginxConf = path.join(dirs.conf, 'nginx.conf');
  if (!fs.existsSync(nginxConf)) {
    fs.writeFileSync(nginxConf, `user root;\nworker_processes auto;\npid /usr/local/openresty/nginx/logs/nginx.pid;\nevents { worker_connections 4096; }\nhttp {\n  include mime.types;\n  default_type application/octet-stream;\n  sendfile on;\n  keepalive_timeout 65;\n  client_max_body_size 64m;\n  include /etc/nginx/conf.d/*.conf;\n}\n`, { mode: 0o644 });
  }
  const created = await createContainer({
    Image: image,
    ExposedPorts: { '80/tcp': {}, '443/tcp': {} },
    Labels: { 'fnbox.engine': 'openresty', 'fnbox.owner': 'fnbox' },
    HostConfig: {
      PortBindings: { '80/tcp': [{ HostPort: '18080' }], '443/tcp': [{ HostPort: '18443' }] },
      Binds: [
        `${dirs.www}:/www`,
        `${dirs.sites}:/etc/nginx/conf.d`,
        `${dirs.certs}:/www/fnbox-certs`,
        `${dirs.logs}:/usr/local/openresty/nginx/logs`,
        `${nginxConf}:/usr/local/openresty/nginx/conf/nginx.conf:ro`,
      ],
      RestartPolicy: { Name: 'unless-stopped' },
    },
  }, 'fnbox-openresty');
  await docker.start(created.Id);
  cache = null;
  audit(actor, 'sites.engine.install', 'fnbox-openresty', { image, ports: ['18080', '18443'], data: root });
  return { installed: true, container: 'fnbox-openresty', id: created.Id, image, ports: { http: 18080, https: 18443 }, data: root };
}

export async function siteAction(action: SiteAction, input: SiteActionInput, actor: string): Promise<Record<string, unknown>> {
  if (action === 'pages-get') return defaultPagesGet();
  if (action === 'pages-set') return defaultPagesSet(input, actor);
  if (action === 'save' && input.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '保存站点配置需要 APPLY 确认词', '请在前端确认影响并输入 APPLY');
  }
  if ((action === 'enable' || action === 'disable') && input.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '启用或停用站点需要 APPLY 确认词', '在站点启停确认框中输入 APPLY 后重试');
  }
  const snap = await ensureContainer();
  const id = snap.container.id;

  if (action === 'logs-clear') {
    if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '清空站点日志需要确认词 APPLY', '传入 confirm=APPLY');
    return clearSiteLog(String(input.file ?? ''), String(input.logPath ?? ''), actor);
  }

  if (action === 'access' && input.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '保存站点访问控制需要输入 APPLY 确认词', '在访问控制确认框中输入 APPLY 后重试');
  }
  if (action === 'access-clear' && input.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '关闭站点访问控制需要输入 APPLY 确认词', '在访问控制确认框中输入 APPLY 后重试');
  }

  if (action === 'test' || action === 'reload') {
    if (action === 'reload' && input.confirm !== 'YES') throw new AppError('FNBOX_PRECONDITION', '重载配置需要确认词 YES', '传入 confirm=YES');
    const test = await runScript(id, `${ORX} orx -t`, 12_000);
    if (test.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `配置检查未通过：${test.output.trim().slice(0, 400)}`, '修正 conf.d 后再重载');
    if (action === 'test') { audit(actor, 'sites.test', snap.container.name, { output: test.output.trim().slice(0, 200) }); return { action, output: test.output.trim(), exitCode: test.exitCode }; }
    const reload = await runScript(id, `${ORX} orx -s reload`, 12_000);
    audit(actor, 'sites.reload', snap.container.name, { test: test.output.trim().slice(0, 200), reload: reload.output.trim().slice(0, 200), exitCode: reload.exitCode });
    if (reload.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `reload 失败：${reload.output.trim().slice(0, 300)}`, '检查 master 进程与配置');
    cache = null;
    return { action, test: test.output.trim(), reload: reload.output.trim(), exitCode: reload.exitCode };
  }

  if (action === 'restart' || action === 'start' || action === 'stop') {
    if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '高危动作需要确认词 APPLY', '传入 confirm=APPLY');
    if (action === 'restart') await docker.restart(id);
    else if (action === 'start') await docker.start(id);
    else await docker.stop(id);
    audit(actor, `sites.${action}`, snap.container.name, { id: snap.container.shortId });
    cache = null;
    return { action, container: snap.container.name, state: action === 'stop' ? 'stopped' : 'running' };
  }

  const dir = snap.container.confDir;
  const dStamp = `${Date.now()}`;
  if (action === 'default-get') {
    const r = await runScript(id, `${ORX}
cd '${dir.replace(/'/g, `'\\''`)}' || exit 0
for f in *.conf; do [ -f "$f" ] || continue; grep -q 'default_server' "$f" && echo "$f"; done`, 10_000);
    const files = r.output.trim().split(/\n/).filter(Boolean);
    return { action, files, defaultFile: files[0] ?? '' };
  }

  if (action === 'default-set') {
    if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '设置默认站点需要确认词 APPLY', '传入 confirm=APPLY');
    const target = String(input.file ?? '').trim();
    if (target && !/^[A-Za-z0-9._-]+\.conf$/.test(target)) throw new AppError('FNBOX_BAD_REQUEST', '默认站点文件名不合法', '选择站点配置');
    const script = `${ORX}
cd '${dir.replace(/'/g, `'\\''`)}' || exit 9
rm -rf /tmp/fnbox-default-backup-${dStamp}; mkdir -p /tmp/fnbox-default-backup-${dStamp} || exit 10
for f in *.conf *.conf.disabled; do [ -f "$f" ] && cp -p "$f" /tmp/fnbox-default-backup-${dStamp}/; done
for f in *.conf *.conf.disabled; do [ -f "$f" ] || continue; sed -i 's/[[:space:]]*default_server//g' "$f"; done
if [ -n '${target}' ]; then
  [ -f '${target}' ] || exit 7
  sed -i -E '/^[[:space:]]*listen[[:space:]]/ { s/[[:space:]]*default_server//g; s/;[[:space:]]*$/ default_server;/; }' '${target}' || exit 11
fi
if ! orx -t > /tmp/fnbox-default-test-${dStamp}.log 2>&1; then
  cp -p /tmp/fnbox-default-backup-${dStamp}/* . 2>/dev/null || true
  cat /tmp/fnbox-default-test-${dStamp}.log; exit 3
fi
if ! orx -s reload > /tmp/fnbox-default-reload-${dStamp}.log 2>&1; then
  cp -p /tmp/fnbox-default-backup-${dStamp}/* . 2>/dev/null || true
  orx -s reload >/dev/null 2>&1 || true
  cat /tmp/fnbox-default-reload-${dStamp}.log; exit 4
fi
rm -rf /tmp/fnbox-default-backup-${dStamp}
echo '${target}' > /tmp/fnbox-default-result
exit 0`;
    const r = await runScript(id, script, 35_000);
    if (r.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `默认站点设置失败，已回滚（exit ${r.exitCode}）：${r.output.trim().slice(0, 400)}`, '检查监听端口冲突后重试');
    audit(actor, 'sites.default', `${snap.container.name}/${target || '(clear)'}`, {});
    cache = null;
    return { action, file: target, cleared: !target, output: r.output.trim() };
  }

  const file = safeConfFile(String(input.file ?? ''));
  const stamp = `${Date.now()}`;
  const target = targetName(file.base, action === 'save' ? input.enabled !== false : file.enabled);
  const other = targetName(file.base, !(action === 'save' ? input.enabled !== false : file.enabled));

  if (action === 'meta') {
    const name = file.name;
    const meta = readJson<Record<string, SiteMeta>>(META_FILE(), {});
    const cur = meta[name] ?? {};
    const next: SiteMeta = {};
    const group = input.group !== undefined ? String(input.group).slice(0, 40) : (cur.group ?? '');
    const note = input.note !== undefined ? String(input.note).slice(0, 200) : (cur.note ?? '');
    if (group) next.group = group;
    if (note) next.note = note;
    if (group || note) meta[name] = next; else delete meta[name];
    writeJson(META_FILE(), meta);
    audit(actor, 'sites.meta', `${snap.container.name}/${name}`, { group, note });
    cache = null;
    return { action, file: name, group, note };
  }

  if (action === 'access' || action === 'access-get' || action === 'access-clear') {
    if (!file.name.endsWith('.conf')) throw new AppError('FNBOX_PRECONDITION', '站点已停用', '先启用站点再设置访问控制');
    const authDir = '.auth';
    const authKey = file.name.replace(/\.disabled$/i, '').replace(/\.conf$/i, '');
    const authConf = `${authDir}/${authKey}.conf`;
    const authUsers = `${authDir}/${authKey}.users`;
    const incl = `include ${dir}/${authConf};`;
    if (action === 'access-get') {
      const g = await runScript(id, `${ORX}
cd '${dir.replace(/'/g, `'\\''`)}' || exit 0
if [ -f '${authUsers}' ]; then cut -d: -f1 '${authUsers}' | head -5; fi`, 10_000);
      const users = g.output.trim().split(/\n/).filter(Boolean);
      return { action, file: file.name, enabled: users.length > 0, users };
    }
    if (action === 'access-clear') {
      const script = `${ORX}
cd '${dir.replace(/'/g, `'\\''`)}' || exit 9
cp -p '${file.name}' /tmp/fnbox-auth-backup-${stamp}.conf || exit 10
grep -vF '${incl}' '${file.name}' > /tmp/fnbox-auth-new-${stamp}.conf || true
cat /tmp/fnbox-auth-new-${stamp}.conf > '${file.name}'
rm -f '${authConf}' '${authUsers}'
if ! orx -t > /tmp/fnbox-auth-test-${stamp}.log 2>&1; then cp -p /tmp/fnbox-auth-backup-${stamp}.conf '${file.name}'; cat /tmp/fnbox-auth-test-${stamp}.log; exit 3; fi
if ! orx -s reload > /tmp/fnbox-auth-reload-${stamp}.log 2>&1; then cp -p /tmp/fnbox-auth-backup-${stamp}.conf '${file.name}'; orx -s reload >/dev/null 2>&1 || true; cat /tmp/fnbox-auth-reload-${stamp}.log; exit 4; fi
rm -f /tmp/fnbox-auth-backup-${stamp}.conf /tmp/fnbox-auth-new-${stamp}.conf
echo cleared
exit 0`;
      const r = await runScript(id, script, 30_000);
      if (r.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `关闭失败，已回滚（exit ${r.exitCode}）：${r.output.trim().slice(0, 400)}`, '检查配置后重试');
      audit(actor, 'sites.access-clear', `${snap.container.name}/${file.name}`, {});
      cache = null;
      return { action, file: file.name, enabled: false, output: r.output.trim() };
    }
    const username = String(input.username ?? '').trim();
    const password = String(input.password ?? '');
    if (!/^[A-Za-z0-9_.-]{1,32}$/.test(username)) throw new AppError('FNBOX_BAD_REQUEST', '用户名只能包含字母、数字、点、下划线、短横线（1-32 位）', '修改用户名');
    if (!password || password.length > 128 || /\n/.test(password)) throw new AppError('FNBOX_BAD_REQUEST', '密码长度需为 1-128 位且不能换行', '修改密码');
    const b64 = (v: string): string => Buffer.from(v, 'utf8').toString('base64');
    const script = `${ORX}
cd '${dir.replace(/'/g, `'\\''`)}' || exit 9
mkdir -p '${authDir}' || exit 10
user=$(printf '%s' '${b64(username)}' | base64 -d) || exit 15
pass=$(printf '%s' '${b64(password)}' | base64 -d) || exit 16
hash=$(openssl passwd -apr1 "$pass") || exit 11
printf '%s:%s\n' "$user" "$hash" > '${authUsers}' || exit 12
printf 'auth_basic "fnbox access";\nauth_basic_user_file ${dir}/%s;\n' '${authUsers}' > '${authConf}' || exit 13
chmod 755 '${authDir}'; chmod 644 '${authConf}' '${authUsers}' || exit 17
cp -p '${file.name}' /tmp/fnbox-auth-backup-${stamp}.conf || exit 10
grep -vF '${incl}' '${file.name}' > /tmp/fnbox-auth-base-${stamp}.conf || true
awk '{print} /server[[:space:]]*\\{/ {print "    ${incl}"}' /tmp/fnbox-auth-base-${stamp}.conf > /tmp/fnbox-auth-new-${stamp}.conf || exit 14
cat /tmp/fnbox-auth-new-${stamp}.conf > '${file.name}'
if ! orx -t > /tmp/fnbox-auth-test-${stamp}.log 2>&1; then cp -p /tmp/fnbox-auth-backup-${stamp}.conf '${file.name}'; cat /tmp/fnbox-auth-test-${stamp}.log; exit 3; fi
if ! orx -s reload > /tmp/fnbox-auth-reload-${stamp}.log 2>&1; then cp -p /tmp/fnbox-auth-backup-${stamp}.conf '${file.name}'; orx -s reload >/dev/null 2>&1 || true; cat /tmp/fnbox-auth-reload-${stamp}.log; exit 4; fi
rm -f /tmp/fnbox-auth-backup-${stamp}.conf /tmp/fnbox-auth-base-${stamp}.conf /tmp/fnbox-auth-new-${stamp}.conf
echo applied
exit 0`;
    const r = await runScript(id, script, 30_000);
    if (r.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `访问控制保存失败，已回滚（exit ${r.exitCode}）：${r.output.trim().slice(0, 400)}`, '检查 openssl 与配置后重试');
    audit(actor, 'sites.access', `${snap.container.name}/${file.name}`, { username });
    cache = null;
    return { action, file: file.name, enabled: true, username, output: r.output.trim() };
  }

  if (action === 'save') {
    const text = String(input.content ?? '');
    if (!text.trim()) throw new AppError('FNBOX_BAD_REQUEST', '配置内容为空', '填写 nginx server 配置');
    if (text.length > 120_000) throw new AppError('FNBOX_BAD_REQUEST', '配置超过 120KB', '拆分或精简配置');
    if (text.includes('\0')) throw new AppError('FNBOX_BAD_REQUEST', '配置包含非法空字符', '移除空字符');
    await putArchive(id, '/tmp', [{ name: 'fnbox-site-upload.conf', content: Buffer.from(text, 'utf8') }]);
    const script = `${ORX}
cd '${dir.replace(/'/g, `'\\''`)}' || exit 9
backup="/tmp/fnbox-site-backup-${stamp}.conf"
otherbackup="/tmp/fnbox-site-other-${stamp}.conf"
rm -f "$backup" "$otherbackup"
if [ -f '${target}' ]; then cp -p '${target}' "$backup" || exit 10; fi
if [ -f '${other}' ]; then cp -p '${other}' "$otherbackup" || exit 10; fi
rm -f '${other}'
cp /tmp/fnbox-site-upload.conf '${target}' || exit 10
if ! orx -t > /tmp/fnbox-site-test-${stamp}.log 2>&1; then
  if [ -f "$backup" ]; then cp -p "$backup" '${target}'; else rm -f '${target}'; fi
  if [ -f "$otherbackup" ]; then cp -p "$otherbackup" '${other}'; fi
  cat /tmp/fnbox-site-test-${stamp}.log
  rm -f /tmp/fnbox-site-upload.conf
  exit 3
fi
if ! orx -s reload > /tmp/fnbox-site-reload-${stamp}.log 2>&1; then
  if [ -f "$backup" ]; then cp -p "$backup" '${target}'; else rm -f '${target}'; fi
  if [ -f "$otherbackup" ]; then cp -p "$otherbackup" '${other}'; fi
  orx -s reload >/dev/null 2>&1 || true
  cat /tmp/fnbox-site-reload-${stamp}.log
  rm -f /tmp/fnbox-site-upload.conf
  exit 4
fi
rm -f /tmp/fnbox-site-upload.conf "$backup" "$otherbackup"
cat /tmp/fnbox-site-test-${stamp}.log
exit 0`;
    const r = await runScript(id, script, 40_000);
    if (r.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `保存失败，已回滚（exit ${r.exitCode}）：${r.output.trim().slice(0, 500)}`, '根据 nginx -t 输出修正配置');
    audit(actor, 'sites.save', `${snap.container.name}/${target}`, { bytes: text.length, enabled: target.endsWith('.conf') });
    cache = null;
    return { action, file: target, output: r.output.trim(), exitCode: 0 };
  }

  const source = file.name;
  const trash = `.trash/${source}.${stamp}`;
  if (action === 'delete') {
    if (input.confirm !== 'DELETE') throw new AppError('FNBOX_PRECONDITION', '删除站点需要确认词 DELETE', '传入 confirm=DELETE');
    const script = `${ORX}
cd '${dir.replace(/'/g, `'\\''`)}' || exit 9
[ -f '${source}' ] || exit 7
mkdir -p .trash || exit 10
mv '${source}' '${trash}' || exit 10
if ! orx -t > /tmp/fnbox-site-test-${stamp}.log 2>&1; then
  mv '${trash}' '${source}'
  cat /tmp/fnbox-site-test-${stamp}.log
  exit 3
fi
if ! orx -s reload > /tmp/fnbox-site-reload-${stamp}.log 2>&1; then
  mv '${trash}' '${source}'
  orx -s reload >/dev/null 2>&1 || true
  cat /tmp/fnbox-site-reload-${stamp}.log
  exit 4
fi
cat /tmp/fnbox-site-test-${stamp}.log
exit 0`;
    let r: { output: string; exitCode: number };
    if (input.force) {
      const forceScript = `${ORX}
cd '${dir.replace(/'/g, `'\''`)}' || exit 9
[ -f '${source}' ] || exit 7
mkdir -p .trash || exit 10
mv '${source}' '${trash}' || exit 10
orx -s reload > /tmp/fnbox-site-force-${stamp}.log 2>&1 || true
cat /tmp/fnbox-site-force-${stamp}.log
exit 0`;
      r = await runScript(id, forceScript, 40_000);
    } else {
      r = await runScript(id, script, 40_000);
      if (r.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `删除失败，已回滚（exit ${r.exitCode}）：${r.output.trim().slice(0, 500)}`, '检查配置依赖后重试');
    }
    if (input.deleteBackups) {
      const dirB = BACKUP_DIR();
      if (fs.existsSync(dirB)) for (const x of fs.readdirSync(dirB)) if (x.startsWith(`${file.base}-`) && x.endsWith('.conf')) fs.rmSync(path.join(dirB, x), { force: true });
    }
    audit(actor, 'sites.delete', `${snap.container.name}/${source}`, { trash, force: Boolean(input.force), deleteBackups: Boolean(input.deleteBackups) });
    cache = null;
    return { action, file: source, trash, output: r.output.trim(), exitCode: r.exitCode, forced: Boolean(input.force) };
  }

  if (action === 'enable' || action === 'disable') {
    const desired = action === 'enable';
    const from = targetName(file.base, !desired);
    const to = targetName(file.base, desired);
    const script = `${ORX}
cd '${dir.replace(/'/g, `'\\''`)}' || exit 9
[ -f '${from}' ] || exit 7
mv '${from}' '${to}' || exit 10
if ! orx -t > /tmp/fnbox-site-test-${stamp}.log 2>&1; then
  mv '${to}' '${from}'
  cat /tmp/fnbox-site-test-${stamp}.log
  exit 3
fi
if ! orx -s reload > /tmp/fnbox-site-reload-${stamp}.log 2>&1; then
  mv '${to}' '${from}'
  orx -s reload >/dev/null 2>&1 || true
  cat /tmp/fnbox-site-reload-${stamp}.log
  exit 4
fi
cat /tmp/fnbox-site-test-${stamp}.log
exit 0`;
    const r = await runScript(id, script, 40_000);
    if (r.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `${desired ? '启用' : '停用'}失败，已回滚（exit ${r.exitCode}）：${r.output.trim().slice(0, 500)}`, '检查配置依赖后重试');
    audit(actor, `sites.${action}`, `${snap.container.name}/${file.base}`, {});
    cache = null;
    return { action, file: to, output: r.output.trim(), exitCode: 0 };
  }

  throw new AppError('FNBOX_BAD_REQUEST', `未知站点动作：${String(action)}`, '使用 test/reload/restart/start/stop/save/delete/enable/disable');
}

export async function siteBatch(action: 'enable' | 'disable' | 'delete', files: string[], actor: string, confirm?: string): Promise<Record<string, unknown>> {
  if (!['enable', 'disable', 'delete'].includes(action)) throw new AppError('FNBOX_BAD_REQUEST', '不支持的批量动作', '使用 enable/disable/delete');
  if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '批量站点写操作需要 APPLY 确认词', '在批量操作确认框中输入 APPLY 后重试');
  const list = [...new Set(files.map((f) => safeConfFile(f).name))].slice(0, 50);
  if (!list.length) throw new AppError('FNBOX_BAD_REQUEST', '没有选中站点', '先勾选站点');
  const snap = await ensureContainer();
  const id = snap.container.id; const dir = snap.container.confDir; const stamp = `${Date.now()}`;
  const quote = (v: string): string => `'${v.replace(/'/g, `'\\''`)}'`;
  const ops: string[] = [];
  const backups: string[] = [];
  for (const f of list) {
    const file = safeConfFile(f);
    if (action === 'delete') {
      ops.push(`[ -f ${quote(file.name)} ] || continue; mkdir -p .trash; cp -p ${quote(file.name)} /tmp/fnbox-batch-${stamp}/ || exit 10; mv ${quote(file.name)} ${quote('.trash/' + file.name + '.' + stamp)} || exit 10`);
      backups.push(`[ -f ${quote('.trash/' + file.name + '.' + stamp)} ] && mv ${quote('.trash/' + file.name + '.' + stamp)} ${quote(file.name)} || true`);
    } else {
      const from = targetName(file.base, action === 'disable');
      const to = targetName(file.base, action === 'enable');
      ops.push(`[ -f ${quote(from)} ] || continue; cp -p ${quote(from)} /tmp/fnbox-batch-${stamp}/ || exit 10; mv ${quote(from)} ${quote(to)} || exit 10`);
      backups.push(`[ -f ${quote(to)} ] && mv ${quote(to)} ${quote(from)} || true`);
    }
  }
  const script = `${ORX}
cd ${quote(dir)} || exit 9
rm -rf /tmp/fnbox-batch-${stamp}; mkdir -p /tmp/fnbox-batch-${stamp} || exit 10
${ops.join('\n')}
if ! orx -t > /tmp/fnbox-batch-test-${stamp}.log 2>&1; then
  ${backups.join('\n')}
  cat /tmp/fnbox-batch-test-${stamp}.log; exit 3
fi
if ! orx -s reload > /tmp/fnbox-batch-reload-${stamp}.log 2>&1; then
  ${backups.join('\n')}
  orx -s reload >/dev/null 2>&1 || true
  cat /tmp/fnbox-batch-reload-${stamp}.log; exit 4
fi
rm -rf /tmp/fnbox-batch-${stamp}
echo done
exit 0`;
  const r = await runScript(id, script, 50_000);
  if (r.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', `批量${action}失败，已回滚（exit ${r.exitCode}）：${r.output.trim().slice(0, 500)}`, '减少选中站点后重试');
  audit(actor, `sites.batch.${action}`, snap.container.name, { files: list });
  cache = null;
  return { action, count: list.length, files: list, output: r.output.trim(), exitCode: 0 };
}

const DEFAULT_PAGE_INCLUDE = '/www/fnbox-default-pages/default-pages.conf';

function defaultPageFiles(): { indexHtml: string; notFoundHtml: string; applied: boolean; defaultFile: string } {
  const dir = dataPath('default-pages');
  const read = (name: string, fallback: string): string => { try { return fs.readFileSync(path.join(dir, name), 'utf8'); } catch { return fallback; } };
  const indexHtml = read('index.html', '<!doctype html><html><head><meta charset="utf-8"><title>站点已就绪</title></head><body><h1>站点已就绪</h1><p>域名尚未绑定到具体站点。</p></body></html>');
  const notFoundHtml = read('404.html', '<!doctype html><html><head><meta charset="utf-8"><title>页面不存在</title></head><body><h1>404</h1><p>页面不存在。</p></body></html>');
  let applied = false; let defaultFile = '';
  try {
    const confDir = dataPath('default-pages-conf.json');
    const st = fs.existsSync(confDir) ? JSON.parse(fs.readFileSync(confDir, 'utf8')) as { defaultFile?: string; applied?: boolean } : {};
    defaultFile = String(st.defaultFile ?? ''); applied = Boolean(st.applied);
  } catch { /* ignore */ }
  return { indexHtml, notFoundHtml, applied, defaultFile };
}

export async function defaultPagesGet(): Promise<Record<string, unknown>> { return defaultPageFiles(); }

export async function defaultPagesSet(input: { indexHtml?: string; notFoundHtml?: string; confirm?: string }, actor: string): Promise<Record<string, unknown>> {
  if (input.confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '修改默认页面需要确认词 APPLY', '传入 confirm=APPLY');
  const indexHtml = String(input.indexHtml ?? '').trim(); const notFoundHtml = String(input.notFoundHtml ?? '').trim();
  if (indexHtml.length < 20 || indexHtml.length > 200_000) throw new AppError('FNBOX_BAD_REQUEST', '默认首页 HTML 长度需在 20–200KB', '填写完整 HTML');
  if (notFoundHtml.length < 20 || notFoundHtml.length > 200_000) throw new AppError('FNBOX_BAD_REQUEST', '404 HTML 长度需在 20–200KB', '填写完整 HTML');
  const dir = dataPath('default-pages'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'index.html'), indexHtml, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, '404.html'), notFoundHtml, { mode: 0o600 });
  const snap = await ensureContainer();
  const id = snap.container.id;
  await putArchive(id, '/www/fnbox-default-pages', [{ name: 'index.html', content: Buffer.from(indexHtml, 'utf8') }, { name: '404.html', content: Buffer.from(notFoundHtml, 'utf8') }, { name: 'default-pages.conf', content: Buffer.from(`location = /__fnbox_default_index { alias /www/fnbox-default-pages/index.html; }\nlocation = /__fnbox_default_404 { alias /www/fnbox-default-pages/404.html; }\nerror_page 404 /__fnbox_default_404;\nerror_page 500 502 503 504 /__fnbox_default_404;\n`, 'utf8') }]);
  const confDir = snap.container.confDir;
  await putArchive(id, confDir, [{ name: '00-fnbox-default-pages.conf', content: Buffer.from(`# managed by fnbox\nerror_page 404 /__fnbox_default_404;\n`, 'utf8') }]);
  const defaultFile = snap.sites.find((s) => s.enabled && s.file.endsWith('.conf') && (() => { try { return fs.readFileSync(path.join(dataPath('site-config-cache'), s.file), 'utf8').includes('default_server'); } catch { return false; } })())?.file ?? '';
  void defaultFile;
  // 真正的默认站点由 default-get 扫描决定；这里从配置目录读取最可靠。
  const scan = await runScript(id, `${ORX}
cd '${confDir.replace(/'/g, `'\\''`)}' || exit 0
for f in *.conf; do [ -f "$f" ] || continue; grep -q 'default_server' "$f" && echo "$f"; done`, 10_000);
  const file = scan.output.trim().split(/\n/).filter(Boolean)[0] ?? '';
  let applied = false;
  if (file) {
    const cur = await readSiteConfig(file);
    let next = cur.content;
    if (!next.includes(DEFAULT_PAGE_INCLUDE)) next = next.replace(/\{(\s*)/, `{$1    include ${DEFAULT_PAGE_INCLUDE};\n`);
    if (next !== cur.content) {
      await siteAction('save', { file: cur.file, content: next, enabled: cur.enabled, confirm: 'APPLY' }, actor);
    }
    applied = true;
  }
  fs.writeFileSync(dataPath('default-pages-conf.json'), JSON.stringify({ defaultFile: file, applied }), { mode: 0o600 });
  audit(actor, 'sites.default-pages.set', file || 'no-default-server', { applied, indexBytes: indexHtml.length, notFoundBytes: notFoundHtml.length });
  cache = null;
  return { ...defaultPageFiles(), applied, defaultFile: file };
}
