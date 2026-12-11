import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import { AppError } from '../core/errors.js';
import { safeHttpRequest, assertSafeHttpUrl } from '../core/net-safe.js';
import { run as nativeRun } from '../adapters/native.js';
import { getSession } from '../adapters/t5.js';
import { getSettings } from '../core/settings.js';
import { verifyPassword } from '../core/password.js';
import { SYS_ARCH, APP_DEST, DATA_DIR } from '../config.js';

export interface FnpackSource {
  id: string;
  name: string;
  url: string;
  type: 'fnpack';
  priority: number;
  enabled: boolean;
  allowInternal: boolean;
  createdAt: string;
  updatedAt: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'success' | 'cached' | 'failed';
  lastSyncError?: string | null;
  etag?: string | null;
  lastModified?: string | null;
  cacheSha256?: string | null;
  appCount?: number;
}

export interface FnpackApp {
  key: string;
  appName: string;
  upstreamAppName: string;
  name: string;
  version: string;
  description: string;
  tags: string[];
  category: string;
  source: 'fnpack';
  sourceId: string;
  sourceName: string;
  sourceUrl: string;
  icon: string;
  homepage: string;
  readmeUrl: string;
  downloadUrl: string;
  sha256: string;
  size: number;
  arch: string;
  compatible: boolean;
  servicePort: string;
  publishedAt: string;
  releaseNotes: string;
  maintainer: string;
  distributor: string;
  installed: boolean;
  canUpgrade: boolean;
  manualInstall: boolean;
}

interface FnpackCacheFile {
  schema: 'fnbox-fnpack-cache/v1';
  sourceId: string;
  url: string;
  fetchedAt: string;
  sha256: string;
  etag?: string;
  lastModified?: string;
  apps: FnpackApp[];
  skipped: Array<{ key: string; reason: string }>;
}

interface FnpackSourcesFile { sources: FnpackSource[] }
interface InstalledLike { appName?: string; version?: string; lastUpgradeInfo?: { version?: string } }
interface NativeList { list?: InstalledLike[] }

const SOURCES_FILE = () => dataPath('fnpack-sources.json');
const SOURCE_CACHE_DIR = () => dataPath('sources');
const SOURCE_DOWNLOAD_DIR = () => dataPath('sources', 'downloads');
const SOURCE_TMP_DIR = () => dataPath('sources', 'tmp');
const SYNC_TIMEOUT_MS = 10_000;
const MAX_FPK_BYTES = 512 * 1024 * 1024;

function nowIso(): string { return new Date().toISOString(); }
function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }
function cleanText(value: unknown, max = 1200): string {
  return String(value ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim().slice(0, max);
}
function sourceCachePath(id: string): string { return path.join(SOURCE_CACHE_DIR(), `${id}.json`); }
function safeSourceId(id: string): string { return /^[a-f0-9]{6,32}$/i.test(id) ? id : ''; }

export function listFnpackSources(): FnpackSource[] {
  const file = readJson<FnpackSourcesFile>(SOURCES_FILE(), { sources: [] });
  return [...(file.sources ?? [])].sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt));
}

function saveFnpackSources(sources: FnpackSource[]): void {
  writeJson(SOURCES_FILE(), { sources });
}

function findSource(id: string): FnpackSource {
  const source = listFnpackSources().find((item) => item.id === id);
  if (!source) throw new AppError('FNBOX_NOT_FOUND', 'fnpack 源不存在', '刷新源列表后重试');
  return source;
}

function validateSourceInput(input: Record<string, unknown>, existing?: FnpackSource): { name: string; url: string; type: 'fnpack'; priority: number; enabled: boolean; allowInternal: boolean } {
  const name = String(input.name ?? existing?.name ?? '').trim().slice(0, 80);
  if (!name) throw new AppError('FNBOX_BAD_REQUEST', '源名称不能为空', '填写便于识别的名称');
  const url = String(input.url ?? existing?.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) throw new AppError('FNBOX_BAD_REQUEST', '源 URL 不合法', '填写 http(s):// 开头的 fnpack.json 地址');
  if (input.type !== undefined && String(input.type) !== 'fnpack') {
    throw new AppError('FNBOX_BAD_REQUEST', '暂不支持该源类型', '当前仅支持 fnpack.json 外部应用源');
  }
  const priorityRaw = Number(input.priority ?? existing?.priority ?? 100);
  const priority = Number.isFinite(priorityRaw) ? Math.max(0, Math.min(999, Math.trunc(priorityRaw))) : 100;
  const enabled = input.enabled === undefined ? (existing?.enabled ?? true) : input.enabled === true;
  const allowInternal = input.allowInternal === undefined ? (existing?.allowInternal ?? false) : input.allowInternal === true;
  return { name, url, type: 'fnpack', priority, enabled, allowInternal };
}

export async function createFnpackSource(input: Record<string, unknown>, actor: string): Promise<FnpackSource[]> {
  const value = validateSourceInput(input);
  await assertSafeHttpUrl(value.url, value.allowInternal);
  const sources = listFnpackSources();
  if (sources.some((item) => item.url.toLowerCase() === value.url.toLowerCase())) {
    throw new AppError('FNBOX_CONFLICT', '相同 URL 的源已存在', '直接编辑已有源或更换 URL');
  }
  const source: FnpackSource = {
    id: crypto.randomBytes(8).toString('hex'), createdAt: nowIso(), updatedAt: nowIso(), ...value,
  };
  sources.push(source);
  saveFnpackSources(sources);
  audit(actor, 'appstore.fnpack.source.add', source.id, { name: source.name, url: source.url, priority: source.priority, allowInternal: source.allowInternal });
  return listFnpackSources();
}

export async function updateFnpackSource(id: string, input: Record<string, unknown>, actor: string): Promise<FnpackSource[]> {
  const sources = listFnpackSources();
  const index = sources.findIndex((item) => item.id === id);
  if (index < 0) throw new AppError('FNBOX_NOT_FOUND', 'fnpack 源不存在', '刷新源列表后重试');
  const current = sources[index]!;
  const value = validateSourceInput(input, current);
  await assertSafeHttpUrl(value.url, value.allowInternal);
  if (sources.some((item) => item.id !== id && item.url.toLowerCase() === value.url.toLowerCase())) {
    throw new AppError('FNBOX_CONFLICT', '相同 URL 的源已存在', '直接编辑已有源或更换 URL');
  }
  sources[index] = { ...current, ...value, updatedAt: nowIso() };
  saveFnpackSources(sources);
  audit(actor, 'appstore.fnpack.source.update', id, { name: value.name, url: value.url, priority: value.priority, enabled: value.enabled, allowInternal: value.allowInternal });
  return listFnpackSources();
}

export function deleteFnpackSource(id: string, actor: string): FnpackSource[] {
  const source = findSource(id);
  saveFnpackSources(listFnpackSources().filter((item) => item.id !== id));
  try { fs.rmSync(sourceCachePath(id), { force: true }); } catch { /* 缓存文件缺失不阻塞删除 */ }
  audit(actor, 'appstore.fnpack.source.delete', id, { name: source.name, url: source.url });
  return listFnpackSources();
}

export function readFnpackCache(id: string): FnpackCacheFile | null {
  if (!safeSourceId(id)) return null;
  return readJson<FnpackCacheFile | null>(sourceCachePath(id), null);
}

function versionRank(version: string): number[] {
  return version.replace(/^v/i, '').split(/[^0-9]+/).filter(Boolean).map(Number).slice(0, 4);
}
function compareVersions(a: string, b: string): number {
  const x = versionRank(a);
  const y = versionRank(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
function normalizeVersion(raw: unknown): string {
  const value = String(raw ?? '').trim().replace(/^v/i, '');
  if (!/^\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?$/.test(value)) return '';
  return value;
}
function archMatches(pkgArch: string, current: string): boolean {
  const arch = pkgArch.toLowerCase();
  if (!arch || arch === 'all' || arch === 'universal') return true;
  if (/arm|aarch/i.test(current)) return /arm|aarch/.test(arch);
  return /x86|x64|amd64|i386|i686/.test(arch);
}
function normalizeServicePort(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value || value.startsWith('${')) return '';
  const match = value.match(/\d{2,5}/);
  if (!match) return '';
  const port = Number(match[0]);
  return port >= 1 && port <= 65535 ? String(port) : '';
}
function resolvePackageUrl(value: unknown, base: string): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

export function parseFnpackIndex(raw: unknown, sourceUrl: string, arch = SYS_ARCH, sourceId = ''): { apps: FnpackApp[]; skipped: Array<{ key: string; reason: string }> } {
  const root = (raw ?? {}) as Record<string, unknown>;
  const entries: Array<Record<string, unknown>> = [];
  if (Array.isArray(root.apps)) entries.push(...root.apps.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')));
  else if (root.apps && typeof root.apps === 'object') {
    for (const [key, value] of Object.entries(root.apps as Record<string, unknown>)) {
      if (value && typeof value === 'object') entries.push({ ...(value as Record<string, unknown>), _key: key });
    }
  }
  const apps: FnpackApp[] = [];
  const skipped: Array<{ key: string; reason: string }> = [];
  for (const app of entries) {
    const key = String(app._key ?? app.appName ?? app.id ?? app.key ?? app.display_name ?? app.name ?? '').trim();
    const display = String(app.display_name ?? app.name ?? key).trim();
    if (!key || !display) { skipped.push({ key: key || '<unknown>', reason: '缺少应用标识或显示名称' }); continue; }
    const releasesRaw = app.releases;
    const releaseEntries: Array<[string, Record<string, unknown>]> = [];
    if (Array.isArray(releasesRaw)) {
      for (const item of releasesRaw) {
        if (item && typeof item === 'object') releaseEntries.push([String((item as Record<string, unknown>).version ?? (item as Record<string, unknown>).tag_name ?? ''), item as Record<string, unknown>]);
      }
    } else if (releasesRaw && typeof releasesRaw === 'object') {
      for (const [version, item] of Object.entries(releasesRaw as Record<string, unknown>)) {
        if (item && typeof item === 'object') releaseEntries.push([version, item as Record<string, unknown>]);
      }
    }
    const candidates: Array<{ version: string; arch: string; compatible: boolean; url: string; sha256: string; size: number; notes: string; publishedAt: string }> = [];
    for (const [releaseVersion, release] of releaseEntries) {
      const version = normalizeVersion(releaseVersion || release.version || release.tag_name);
      if (!version) continue;
      const packagesRaw = release.packages;
      const packageEntries: Array<[string, Record<string, unknown>]> = [];
      if (packagesRaw && typeof packagesRaw === 'object' && !Array.isArray(packagesRaw)) {
        for (const [pkgArch, pkg] of Object.entries(packagesRaw as Record<string, unknown>)) {
          if (pkg && typeof pkg === 'object') packageEntries.push([pkgArch, pkg as Record<string, unknown>]);
        }
      } else if (release.download_url || release.url) {
        packageEntries.push([String(release.platform ?? 'all'), release]);
      }
      for (const [pkgArch, pkg] of packageEntries) {
        const url = resolvePackageUrl(pkg.download_url ?? pkg.url, sourceUrl);
        if (!url) continue;
        candidates.push({
          version, arch: pkgArch, compatible: archMatches(pkgArch, arch), url,
          sha256: String(pkg.sha256 ?? pkg.sha256sum ?? '').trim().toLowerCase(),
          size: Number(pkg.size ?? pkg.file_size ?? 0) || 0,
          notes: cleanText(release.changelog ?? release.release_notes ?? app.desc ?? app.description, 3000),
          publishedAt: String(release.updated_at ?? release.published_at ?? app.updated_at ?? ''),
        });
      }
    }
    if (!candidates.length) { skipped.push({ key, reason: '没有合法版本或下载地址' }); continue; }
    candidates.sort((a, b) => compareVersions(b.version, a.version));
    const selected = candidates.find((item) => item.compatible) ?? candidates[0]!;
    if (!selected.compatible) skipped.push({ key, reason: `当前架构 ${arch} 无匹配包，已保留但不可安装` });
    const icon = resolvePackageUrl(app.icon_url ?? app.icon ?? app.logo, sourceUrl);
    const readmeUrl = resolvePackageUrl(app.readme_url ?? app.readme, sourceUrl);
    const homepage = resolvePackageUrl(app.homepage ?? app.project_url ?? app.repository, sourceUrl) || sourceUrl;
    const tags = Array.isArray(app.categories) ? app.categories.map(String) : Array.isArray(app.tags) ? app.tags.map(String) : [];
    apps.push({
      key: `fnpack:${sourceId}:${key}`, appName: `fnpack:${sourceId}:${key}`, upstreamAppName: key,
      name: display, version: selected.version, description: cleanText(app.desc ?? app.description ?? app.summary, 1200),
      tags, category: tags[0] || '第三方源', source: 'fnpack', sourceId, sourceName: '', sourceUrl,
      icon, homepage, readmeUrl, downloadUrl: selected.url, sha256: selected.sha256, size: selected.size,
      arch: selected.arch, compatible: selected.compatible, servicePort: normalizeServicePort(app.service_port ?? app.port),
      publishedAt: selected.publishedAt, releaseNotes: selected.notes,
      maintainer: String(app.maintainer ?? app.author ?? ''), distributor: String(app.distributor ?? ''),
      installed: false, canUpgrade: false, manualInstall: true,
    });
  }
  return { apps, skipped };
}

export async function syncFnpackSource(id: string, actor: string): Promise<{ source: FnpackSource; apps: FnpackApp[]; skipped: Array<{ key: string; reason: string }>; cached: boolean }> {
  const source = findSource(id);
  const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'fnbox-fnpack-source/1.0' };
  if (source.etag) headers['if-none-match'] = source.etag;
  if (source.lastModified) headers['if-modified-since'] = source.lastModified;
  let result: Awaited<ReturnType<typeof safeHttpRequest>> | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      result = await safeHttpRequest(source.url, { method: 'GET', headers, timeoutMs: SYNC_TIMEOUT_MS, allowInternal: source.allowInternal });
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 0) await sleep(500);
    }
  }
  if (!result) {
    const cache = readFnpackCache(id);
    if (cache) {
      const sources = listFnpackSources();
      const index = sources.findIndex((item) => item.id === id);
      if (index >= 0) sources[index] = { ...sources[index]!, lastSyncAt: nowIso(), lastSyncStatus: 'cached', lastSyncError: lastError instanceof Error ? lastError.message : String(lastError) };
      saveFnpackSources(sources);
      audit(actor, 'appstore.fnpack.source.sync', id, { ok: false, cached: true, error: lastError instanceof Error ? lastError.message : String(lastError) });
      return { source: sources[index]!, apps: cache.apps, skipped: cache.skipped, cached: true };
    }
    const sources = listFnpackSources();
    const index = sources.findIndex((item) => item.id === id);
    if (index >= 0) sources[index] = { ...sources[index]!, lastSyncAt: nowIso(), lastSyncStatus: 'failed', lastSyncError: lastError instanceof Error ? lastError.message : String(lastError) };
    saveFnpackSources(sources);
    audit(actor, 'appstore.fnpack.source.sync', id, { ok: false, error: lastError instanceof Error ? lastError.message : String(lastError) });
    throw lastError instanceof AppError ? lastError : new AppError('FNBOX_CAPABILITY', 'fnpack 源同步失败', lastError instanceof Error ? lastError.message : String(lastError));
  }
  if (result.status === 304) {
    const cache = readFnpackCache(id);
    if (!cache) throw new AppError('FNBOX_CAPABILITY', '源返回 304 但本地无缓存', '重新同步源');
    const sources = listFnpackSources();
    const index = sources.findIndex((item) => item.id === id);
    if (index >= 0) sources[index] = { ...sources[index]!, lastSyncAt: nowIso(), lastSyncStatus: 'success', lastSyncError: null, appCount: cache.apps.length };
    saveFnpackSources(sources);
    audit(actor, 'appstore.fnpack.source.sync', id, { ok: true, cached: true, apps: cache.apps.length });
    return { source: sources[index]!, apps: cache.apps, skipped: cache.skipped, cached: true };
  }
  if (result.status < 200 || result.status >= 300) {
    throw new AppError('FNBOX_CAPABILITY', `fnpack 源返回 HTTP ${result.status}`, '检查源地址、访问权限或内网开关');
  }
  let parsedJson: unknown;
  try { parsedJson = JSON.parse(result.body.toString('utf8')); } catch { throw new AppError('FNBOX_BAD_REQUEST', 'fnpack.json 不是合法 JSON', '检查源文件内容'); }
  const sha256 = crypto.createHash('sha256').update(result.body).digest('hex');
  const parsed = parseFnpackIndex(parsedJson, source.url, SYS_ARCH, source.id);
  const fetchedAt = nowIso();
  const cache: FnpackCacheFile = {
    schema: 'fnbox-fnpack-cache/v1', sourceId: source.id, url: source.url, fetchedAt, sha256,
    etag: String(result.headers.etag ?? source.etag ?? ''), lastModified: String(result.headers['last-modified'] ?? source.lastModified ?? ''),
    apps: parsed.apps.map((app) => ({ ...app, sourceName: source.name })), skipped: parsed.skipped,
  };
  writeJson(sourceCachePath(source.id), cache);
  const sources = listFnpackSources();
  const index = sources.findIndex((item) => item.id === id);
  if (index >= 0) {
    sources[index] = {
      ...sources[index]!, lastSyncAt: fetchedAt, lastSyncStatus: 'success', lastSyncError: null,
      etag: cache.etag || null, lastModified: cache.lastModified || null, cacheSha256: sha256, appCount: cache.apps.length,
    };
    saveFnpackSources(sources);
  }
  audit(actor, 'appstore.fnpack.source.sync', id, { ok: true, apps: cache.apps.length, skipped: cache.skipped.length, sha256 });
  return { source: sources[index]!, apps: cache.apps, skipped: cache.skipped, cached: false };
}

export function loadFnpackApps(installedMap?: Map<string, InstalledLike>): FnpackApp[] {
  const apps: FnpackApp[] = [];
  for (const source of listFnpackSources().filter((item) => item.enabled)) {
    const cache = readFnpackCache(source.id);
    if (!cache) continue;
    for (const app of cache.apps) {
      const installed = installedMap?.get(app.upstreamAppName);
      const installedVersion = String(installed?.version ?? installed?.lastUpgradeInfo?.version ?? '');
      apps.push({
        ...app, sourceName: source.name,
        installed: Boolean(installed),
        canUpgrade: Boolean(installedVersion && compareVersions(app.version, installedVersion) > 0),
      });
    }
  }
  return apps;
}

export function fnpackSourceHealth(): Array<FnpackSource & { cacheAvailable: boolean; cacheFetchedAt?: string | null; cacheSha256?: string | null; skippedCount: number }> {
  return listFnpackSources().map((source) => {
    const cache = readFnpackCache(source.id);
    return { ...source, cacheAvailable: Boolean(cache), cacheFetchedAt: cache?.fetchedAt ?? null, cacheSha256: cache?.sha256 ?? null, skippedCount: cache?.skipped.length ?? 0 };
  });
}

function requireAppCenterScope(uid: string): void {
  const session = getSession(uid);
  if (!session) throw new AppError('FNBOX_UNAUTHORIZED', '尚未完成 T5 授权', '在设置页完成 3 级授权后使用应用商店');
  if (!session.scopes.includes('trim.appcenter.all')) throw new AppError('FNBOX_CAPABILITY', '缺少 trim.appcenter.all', '在设置页用 3 级全量授权重新授权');
}

async function appCenterCli<T>(uid: string, args: string[], timeoutMs = 60_000): Promise<T> {
  requireAppCenterScope(uid);
  const result = await nativeRun(uid, args, { timeoutMs });
  if (!result.ok) throw new AppError('FNBOX_CAPABILITY', '应用中心命令执行失败', result.stderr || `退出码 ${result.code}`);
  return result.data as T;
}

async function findFnpackApp(uid: string, sourceId: string, appKey: string, version = ''): Promise<{ source: FnpackSource; app: FnpackApp; cache: FnpackCacheFile }> {
  requireAppCenterScope(uid);
  const source = findSource(sourceId);
  const cache = readFnpackCache(sourceId);
  if (!cache) throw new AppError('FNBOX_PRECONDITION', '源尚未同步', '先在源管理中同步 fnpack.json');
  const app = cache.apps.find((item) => item.key === `fnpack:${sourceId}:${appKey}` || item.upstreamAppName === appKey);
  if (!app) throw new AppError('FNBOX_NOT_FOUND', '源中未找到该应用', '重新同步源后再试');
  if (version && app.version !== version) {
    const matched = cache.apps.find((item) => item.upstreamAppName === appKey && item.version === version);
    if (!matched) throw new AppError('FNBOX_NOT_FOUND', '指定版本不存在', '从最新缓存版本中选择');
    return { source, app: matched, cache };
  }
  return { source, app, cache };
}

export async function previewFnpackInstall(uid: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const sourceId = String(input.sourceId ?? '');
  const appKey = String(input.appKey ?? '');
  const version = String(input.version ?? '');
  const { source, app } = await findFnpackApp(uid, sourceId, appKey, version);
  if (!app.compatible) throw new AppError('FNBOX_PRECONDITION', '当前架构不匹配', `该包架构为 ${app.arch}，当前 fnbox 运行架构为 ${SYS_ARCH}`);
  const installed = await appCenterCli<NativeList>(uid, ['app', 'list']).catch(() => ({ list: [] }));
  const current = (installed.list ?? []).find((item) => item.appName === app.upstreamAppName);
  const currentVersion = String(current?.version ?? current?.lastUpgradeInfo?.version ?? '');
  return {
    source: { id: source.id, name: source.name, url: source.url, allowInternal: source.allowInternal },
    app: { ...app, sourceName: source.name },
    installed: Boolean(current), currentVersion,
    willWrite: {
      downloadUrl: app.downloadUrl,
      packagePath: `sources/downloads/${source.id}-${app.upstreamAppName}-${app.version}.fpk`,
      installCommand: 'fnos-cli app install-fpk <downloaded.fpk> --accept-license --yes',
      appDir: path.join(path.dirname(APP_DEST), app.upstreamAppName),
      dataDir: path.join(path.dirname(DATA_DIR), app.upstreamAppName),
      servicePort: app.servicePort || '由飞牛应用中心登记',
    },
    risks: ['安装包来自第三方 fnpack 源，需确认来源可信', '应用中心将写入应用目录、数据目录与声明端口', '安装或覆盖过程中应用可能短暂停止服务'],
    rollback: '在飞牛应用中心卸载该应用；如需回退旧版本，使用源中保留的旧版本 FPK 重新安装。fnbox 不直接删除应用数据。',
    previewedAt: nowIso(),
  };
}

function assertAdminPassword(input: string, verifyPwd?: (value: string) => boolean): void {
  const stored = getSettings().adminPasswordHash;
  if (!stored) return;
  const ok = verifyPwd ? verifyPwd(input) : verifyPassword(input, stored).ok;
  if (!ok) throw new AppError('FNBOX_FORBIDDEN', '管理员确认口令不正确', '输入 fnbox 高危动作口令');
}

export async function applyFnpackInstall(uid: string, body: Record<string, unknown>, actor: string, verifyPwd?: (value: string) => boolean): Promise<Record<string, unknown>> {
  const sourceId = String(body.sourceId ?? '');
  const appKey = String(body.appKey ?? '');
  const version = String(body.version ?? '');
  if (String(body.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 APPLY', '确认影响后传入 confirm=APPLY');
  assertAdminPassword(String(body.adminPassword ?? ''), verifyPwd);
  const preview = await previewFnpackInstall(uid, { sourceId, appKey, version });
  const app = preview.app as FnpackApp;
  const source = preview.source as FnpackSource;
  const download = await safeHttpRequest(app.downloadUrl, { method: 'GET', timeoutMs: 180_000, allowInternal: source.allowInternal });
  if (download.status < 200 || download.status >= 300) throw new AppError('FNBOX_CAPABILITY', `下载 FPK 失败（HTTP ${download.status}）`, '检查源地址、内网开关或下载地址');
  if (download.body.length < 1024 || download.body.length > MAX_FPK_BYTES) throw new AppError('FNBOX_BAD_REQUEST', 'FPK 大小异常', '只允许 1KB–512MB');
  if (app.size && download.body.length !== app.size) throw new AppError('FNBOX_BAD_REQUEST', 'FPK 大小与源声明不一致', '拒绝安装并重新同步源');
  if (app.sha256) {
    const actual = crypto.createHash('sha256').update(download.body).digest('hex');
    if (actual !== app.sha256) throw new AppError('FNBOX_BAD_REQUEST', 'FPK SHA256 校验失败', '下载内容可能损坏或被篡改，已拒绝安装');
  }
  fs.mkdirSync(SOURCE_TMP_DIR(), { recursive: true, mode: 0o700 });
  fs.mkdirSync(SOURCE_DOWNLOAD_DIR(), { recursive: true, mode: 0o700 });
  const safeApp = app.upstreamAppName.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80) || 'app';
  const safeVersion = app.version.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40);
  const fileName = `${source.id}-${safeApp}-${safeVersion}-${crypto.randomBytes(4).toString('hex')}.fpk`;
  const tmpPath = path.join(SOURCE_TMP_DIR(), fileName);
  const finalPath = path.join(SOURCE_DOWNLOAD_DIR(), fileName);
  fs.writeFileSync(tmpPath, download.body, { mode: 0o600 });
  fs.renameSync(tmpPath, finalPath);
  const started = Date.now();
  const result = await nativeRun(uid, ['app', 'install-fpk', finalPath, '--accept-license', '--yes'], { timeoutMs: 180_000 });
  if (!result.ok) {
    audit(actor, 'appstore.fnpack.install', app.upstreamAppName, { sourceId, version: app.version, ok: false, stderr: result.stderr });
    throw new AppError('FNBOX_CAPABILITY', 'fnpack 应用安装失败', result.stderr || `退出码 ${result.code}`);
  }
  const readback = await appCenterCli<NativeList>(uid, ['app', 'list']).catch(() => ({ list: [] }));
  const installed = (readback.list ?? []).find((item) => item.appName === app.upstreamAppName);
  audit(actor, 'appstore.fnpack.install', app.upstreamAppName, { sourceId, sourceName: source.name, version: app.version, mode: preview.installed ? 'update' : 'install', previousVersion: preview.currentVersion || undefined, bytes: download.body.length, sha256: app.sha256 || undefined, ok: true, ms: result.ms });
  return { action: 'install-fpk', result: result.data, ms: Date.now() - started, path: finalPath, readback: installed ?? null };
}
