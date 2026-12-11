import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import { AppError } from '../core/errors.js';
import { run as nativeRun } from '../adapters/native.js';
import { getSession } from '../adapters/t5.js';
import { DATA_DIR, SYS_ARCH } from '../config.js';
import { loadFnpackApps, fnpackSourceHealth } from './fnpack-sources.js';

interface StoreItem {
  appName: string; name?: string; version?: string; versionID?: number; sourceID?: string;
  icon?: string; icon256?: string; status?: string; source?: string; tags?: string[];
  download?: number; manualInstall?: boolean; docker?: boolean; control?: Record<string, unknown>;
  lastUpgradeInfo?: { version?: string; publishAt?: number; changeLog?: string };
  appServiceInfo?: { desc?: string; urls?: Record<string, string>; path?: string; port?: string };
  [k: string]: unknown;
}
interface InstalledItem extends StoreItem { }
interface StoreList { list?: StoreItem[]; total?: number; page?: number; limit?: number }
interface SourceDef { id: string; repo: string; label?: string; createdAt: string }
interface SourcesFile { sources: SourceDef[] }
interface GitHubAsset { name: string; browser_download_url: string; size: number }
interface GitHubRelease { tag_name: string; name?: string; body?: string; draft?: boolean; prerelease?: boolean; published_at?: string; assets?: GitHubAsset[] }
interface GitHubReleaseItem { version: string; tag: string; name?: string; body?: string; publishedAt?: string; prerelease?: boolean; asset: { name: string; url: string; size: number } }

const SOURCES_FILE = () => dataPath('appstore-sources.json');
const CACHE_DIR = () => dataPath('appstore');
const GH_TTL = 10 * 60_000;
const ghCache = new Map<string, { at: number; apps: Array<Record<string, unknown>>; releaseCount?: number; error?: string }>();

const TAG_CN: Record<string, string> = {
  'Audio & Video Entertainment': '影音娱乐', 'Photography & Video': '摄影录像', 'AI': 'AI',
  'Download': '下载', 'Backup & Sync': '备份同步', 'Backup Sync': '备份同步',
  'Developer Tools': '开发工具', 'Development Tools': '开发工具',
  'Practical Efficiency': '实用效率', 'Lifestyle': '生活', 'Games': '游戏', 'Drivers': '驱动',
  'Security': '安全', 'Network': '网络', 'System': '系统工具', 'Tool': '系统工具',
};
const CATEGORIES = ['影音娱乐','摄影录像','AI','下载','备份同步','开发工具','实用效率','生活','游戏','驱动'];
const RED = new Set(['install','install-fpk','update','uninstall']);
const YELLOW = new Set(['start','stop','restart']);

function archToken(): string { return /arm|aarch/i.test(SYS_ARCH) ? 'arm' : 'x86'; }
function cleanText(s: unknown, max = 1200): string {
  return String(s ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim().slice(0, max);
}
function categoryOf(tags: unknown): string {
  if (!Array.isArray(tags)) return '其他';
  for (const t of tags) { const c = TAG_CN[String(t)]; if (c) return c; }
  return '其他';
}

function scopeOk(uid: string): void {
  const s = getSession(uid);
  if (!s) throw new AppError('FNBOX_UNAUTHORIZED', '尚未完成 T5 授权', '在设置页完成 3 级授权后使用应用商店');
  if (!s.scopes.includes('trim.appcenter.all')) throw new AppError('FNBOX_CAPABILITY', '缺少 trim.appcenter.all', '在设置页用 3 级全量授权重新授权');
}

async function cli<T>(uid: string, args: string[], timeoutMs = 60_000): Promise<T> {
  scopeOk(uid);
  const r = await nativeRun(uid, args, { timeoutMs });
  if (!r.ok) throw new AppError('FNBOX_CAPABILITY', '应用中心命令执行失败', r.stderr || `退出码 ${r.code}`);
  return r.data as T;
}

export function readSources(): SourceDef[] {
  return readJson<SourcesFile>(SOURCES_FILE(), { sources: [] }).sources ?? [];
}
function saveSources(sources: SourceDef[]): void { writeJson(SOURCES_FILE(), { sources }); }

export function normalizeRepo(raw: string): string {
  const clean = raw.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^github\.com\//i, '');
  const m = clean.match(/^([A-Za-z0-9_.-]{1,80})\/([A-Za-z0-9_.-]{1,100})(?:\/)?$/);
  if (!m) throw new AppError('FNBOX_BAD_REQUEST', 'GitHub 仓库格式不正确', '填写 owner/repo 或 https://github.com/owner/repo');
  return `${m[1]}/${m[2]}`;
}

export function addSource(raw: string, actor: string): SourceDef[] {
  const repo = normalizeRepo(raw);
  const sources = readSources();
  if (!sources.some((s) => s.repo.toLowerCase() === repo.toLowerCase())) {
    sources.push({ id: crypto.randomBytes(6).toString('hex'), repo, createdAt: new Date().toISOString() });
    saveSources(sources);
    audit(actor, 'appstore.source.add', repo, { count: sources.length });
  }
  return sources;
}
export function removeSource(id: string, actor: string): SourceDef[] {
  const sources = readSources().filter((s) => s.id !== id);
  saveSources(sources); audit(actor, 'appstore.source.remove', id, { count: sources.length });
  return sources;
}

async function ghFetch(url: string, timeout = 15_000): Promise<unknown> {
  const r = await fetch(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'fnbox-appstore' }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new AppError('FNBOX_CAPABILITY', `GitHub 返回 HTTP ${r.status}`, r.status === 403 ? '可能触发 GitHub 速率限制，稍后再试' : '检查仓库是否为公开仓库');
  return r.json();
}

function pickAsset(assets: GitHubAsset[]): GitHubAsset | null {
  const fpks = assets.filter((a) => /\.fpk$/i.test(a.name));
  if (!fpks.length) return null;
  const token = archToken();
  const match = fpks.find((a) => new RegExp(token === 'arm' ? '(arm|aarch)' : '(x86|x64|amd64)', 'i').test(a.name));
  return match ?? fpks[0]!;
}

function fpkAppInfo(assetName: string, fallbackName: string, fallbackVersion: string): { slug: string; display: string; version: string } {
  let base = assetName.replace(/\.fpk$/i, '');
  let prev = '';
  const tokenRe = /[._-](?:x86_64|x86|x64|amd64|arm64|aarch64|arm|all|linux|signed|unsigned)(?=[._-]|$)/gi;
  do { prev = base; base = base.replace(tokenRe, ''); } while (base !== prev);
  base = base.replace(/[._-]+$/g, '').trim();
  const vm = base.match(/(?:^|[._-])v?(\d+(?:[._-]\d+){0,3}(?:[._-](?:alpha|beta|rc)[0-9]*)?)(?=$|[._-])/i);
  const rawApp = vm ? base.slice(0, vm.index).replace(/[._-]+/g, ' ').trim() : base;
  const display = (rawApp || fallbackName).replace(/\s+/g, ' ');
  const slug = display.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
  return { slug, display, version: vm ? vm[1]!.replace(/^v/i, '').replace(/[._-]/g, '.') : fallbackVersion.replace(/^v/i, '') };
}
function versionRank(v: string): number[] {
  return v.split(/[^0-9]+/).filter(Boolean).map(Number).slice(0, 4);
}
function newerVersion(a: string, b: string): number {
  const x = versionRank(a), y = versionRank(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (y[i] ?? 0) - (x[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export async function githubApps(source: SourceDef, force = false): Promise<Array<Record<string, unknown>>> {
  const cached = ghCache.get(source.repo);
  if (!force && cached && Date.now() - cached.at < GH_TTL) return cached.apps.map((a) => ({ ...a, sourceId: source.id }));
  let apps: Array<Record<string, unknown>> = [];
  let releaseCount = 0;
  try {
    const repoInfo = await ghFetch(`https://api.github.com/repos/${source.repo}`) as Record<string, unknown>;
    const releases = await ghFetch(`https://api.github.com/repos/${source.repo}/releases?per_page=20`) as GitHubRelease[];
    const owner = source.repo.split('/')[0]!;
    const fallbackName = String(repoInfo.name ?? source.repo.split('/')[1]);
    const groups = new Map<string, { display: string; items: GitHubReleaseItem[] }>();
    for (const rel of Array.isArray(releases) ? releases : []) {
      if (rel.draft) continue;
      const assets = (Array.isArray(rel.assets) ? rel.assets : []).filter((a) => /\.fpk$/i.test(a.name));
      if (!assets.length) continue;
      const byApp = new Map<string, GitHubAsset[]>();
      for (const asset of assets) {
        const info = fpkAppInfo(asset.name, fallbackName, rel.tag_name);
        const list = byApp.get(info.slug) ?? [];
        list.push(asset); byApp.set(info.slug, list);
      }
      for (const [slug, list] of byApp) {
        const asset = pickAsset(list);
        if (!asset) continue;
        const info = fpkAppInfo(asset.name, fallbackName, rel.tag_name);
        let group = groups.get(slug);
        if (!group) { group = { display: info.display, items: [] }; groups.set(slug, group); }
        group.items.push({
          version: info.version,
          tag: rel.tag_name,
          name: rel.name || rel.tag_name,
          body: cleanText(rel.body, 4000),
          publishedAt: rel.published_at || '',
          prerelease: Boolean(rel.prerelease),
          asset: { name: asset.name, url: asset.browser_download_url, size: Number(asset.size || 0) },
        });
      }
    }
    for (const [slug, group] of groups) {
      const versions = new Set<string>();
      group.items = group.items.filter((r) => {
        if (!r.version || versions.has(r.version)) return false;
        versions.add(r.version); return true;
      }).sort((a, b) => newerVersion(a.version, b.version));
      if (!group.items.length) continue;
      const latest = group.items.find((r) => !r.prerelease) ?? group.items[0]!;
      const name = groups.size > 1 ? group.display : fallbackName;
      apps.push({
        key: `github:${source.repo}:${slug}`,
        appName: `github:${source.repo}:${slug}`,
        name,
        version: latest.version,
        icon: `https://github.com/${owner}.png?size=128`,
        description: latest.body || `${source.repo} 的 GitHub Release`,
        tags: ['GitHub'], category: 'GitHub 源', source: 'github', sourceLabel: source.repo,
        status: 'noinstall', installed: false, canUpgrade: false, manualInstall: true,
        download: latest.asset.size, publishAt: latest.publishedAt,
        changelog: latest.body || '', repo: source.repo, sourceId: source.id,
        asset: latest.asset,
        releases: group.items, releaseCount: group.items.length,
        homepage: `https://github.com/${source.repo}`,
      });
      releaseCount += group.items.length;
    }
    ghCache.set(source.repo, { at: Date.now(), apps, releaseCount });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    ghCache.set(source.repo, { at: Date.now(), apps: [], releaseCount: 0, error });
    return [];
  }
  return apps.map((a) => ({ ...a, sourceId: source.id }));
}

interface StatsApp {
  installed?: unknown;
  canUpgrade?: unknown;
  appName?: unknown;
  upstreamAppName?: unknown;
  name?: unknown;
}

function asStatsApp(app: unknown): StatsApp {
  return (app ?? {}) as StatsApp;
}

function physicalAppKey(app: unknown): string {
  const item = asStatsApp(app);
  return String(item.upstreamAppName ?? item.appName ?? item.name ?? '').trim().toLowerCase();
}

export function buildAppStoreStats(
  all: readonly unknown[],
  github: readonly unknown[],
  fnpackApps: readonly unknown[],
  githubReleases: number,
): Record<string, number> {
  const allApps = all.map(asStatsApp);
  const fnpackAppList = fnpackApps.map(asStatsApp);
  const installedKeys = new Set(allApps.filter((app) => app.installed).map(physicalAppKey));
  const updatableKeys = new Set(allApps.filter((app) => app.canUpgrade).map(physicalAppKey));
  let fnpackInstalled = 0;
  let fnpackUpdatable = 0;
  for (const app of fnpackAppList) {
    const key = physicalAppKey(app);
    if (app.installed && !installedKeys.has(key)) {
      installedKeys.add(key);
      fnpackInstalled += 1;
    }
    if (app.canUpgrade && !updatableKeys.has(key)) {
      updatableKeys.add(key);
      fnpackUpdatable += 1;
    }
  }
  return {
    total: all.length + github.length + fnpackApps.length,
    installed: allApps.filter((app) => app.installed).length + fnpackInstalled,
    updatable: allApps.filter((app) => app.canUpgrade).length + fnpackUpdatable,
    github: github.length,
    githubReleases,
    fnpack: fnpackApps.length,
  };
}

function normalizeApp(raw: StoreItem, installed?: InstalledItem): Record<string, unknown> {
  const svc = installed?.appServiceInfo ?? raw.appServiceInfo;
  const u = svc?.urls ?? {};
  const openPath = String(svc?.path ?? u.path ?? '');
  const openPort = String(svc?.port ?? u.port ?? '');
  const running = ['running','started'].includes(String(installed?.status ?? raw.status ?? ''));
  return {
    key: raw.appName, appName: raw.appName, name: raw.name ?? raw.appName,
    version: raw.version ?? raw.lastUpgradeInfo?.version ?? '', versionID: raw.versionID ?? 0,
    icon: raw.icon || raw.icon256 || '',
    description: cleanText(raw.appServiceInfo?.desc, 500),
    tags: Array.isArray(raw.tags) ? raw.tags : [], category: categoryOf(raw.tags),
    source: raw.source ?? 'official', sourceLabel: raw.source === 'official' ? '飞牛官方' : '第三方',
    status: raw.status ?? 'noinstall', installed: Boolean(installed), canUpgrade: Boolean(installed?.control?.upgrade),
    newVersion: installed?.lastUpgradeInfo?.version || installed?.version || '',
    download: Number(raw.download ?? installed?.download ?? 0), publishAt: raw.lastUpgradeInfo?.publishAt ?? '',
    changelog: cleanText(raw.lastUpgradeInfo?.changeLog, 3000), docker: Boolean(raw.docker || installed?.docker),
    manualInstall: Boolean(raw.manualInstall || installed?.manualInstall), sourceID: raw.sourceID ?? '',
    openPath, openPort, running,
  };
}

export async function appStoreData(uid: string, force = false): Promise<Record<string, unknown>> {
  scopeOk(uid);
  const [inst, store] = await Promise.all([
    cli<StoreList>(uid, ['app', 'list']).catch(() => ({ list: [] }) as StoreList),
    cli<StoreList>(uid, ['app', 'store', 'list']).catch(() => ({ list: [] }) as StoreList),
  ]);
  const installed = Array.isArray(inst.list) ? inst.list : [];
  const storeList = Array.isArray(store.list) ? store.list : [];
  const installedMap = new Map(installed.map((a) => [String(a.appName), a]));
  const storeMap = new Map(storeList.map((a) => [String(a.appName), a]));
  const all: Array<Record<string, unknown>> = [];
  for (const app of storeList) if (app.appName) all.push(normalizeApp(app, installedMap.get(String(app.appName))));
  for (const app of installed) if (app.appName && !storeMap.has(String(app.appName))) all.push(normalizeApp(app, app));
  const sources = readSources();
  const github = (await Promise.all(sources.map((s) => githubApps(s, force)))).flat();
  const fnpackApps = loadFnpackApps(installedMap);
  const fnpackSources = fnpackSourceHealth();
  const sourceHealth = await Promise.all(sources.map(async (s) => {
    const cached = ghCache.get(s.repo);
    return { ...s, label: s.repo.split('/')[1], ok: !cached?.error, error: cached?.error ?? '', count: cached?.releaseCount ?? 0 };
  }));
  const categories = [...new Set([...CATEGORIES, ...all.map((a) => String(a.category ?? '其他')).filter((c) => c !== '其他')])];
  const githubReleases = github.reduce((n, a) => n + Number(a.releaseCount ?? 0), 0);
  return {
    type: 'store', title: '应用商店', apps: [...all, ...github, ...fnpackApps], sources: sourceHealth, fnpackSources, categories,
    stats: buildAppStoreStats(all, github, fnpackApps, githubReleases),
    storeTotal: Number(store.total ?? all.length), generatedAt: new Date().toISOString(),
  };
}

export async function appDetail(uid: string, appName: string, version = '', sourceID = ''): Promise<Record<string, unknown>> {
  if (!appName) throw new AppError('FNBOX_BAD_REQUEST', '缺少 appName', '从商店选择应用');
  const args = ['app', 'store', 'detail', appName];
  if (version) args.push('--version', version);
  if (sourceID) args.push('--source-id', sourceID);
  const data = await cli<Record<string, unknown>>(uid, args);
  const detail = (data.appDetail ?? data) as Record<string, unknown>;
  return { appName, desc: cleanText(detail.desc, 6000), poster: detail.poster ?? '', otherPoster: detail.otherPoster ?? '', maintainer: detail.maintainer ?? '', maintainerUrl: detail.maintainerUrl ?? '', installSize: detail.installSize ?? 0, osMinVersion: detail.osMinVersion ?? '' };
}

function requireRed(confirm: string, _adminPassword: string): void {
  if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 APPLY', '确认影响后传入 confirm=APPLY');
}

export async function appAction(uid: string, body: Record<string, unknown>, actor: string, verifyPwd: (s: string) => boolean, confirm: string): Promise<{ action: string; result: unknown; ms: number }> {
  scopeOk(uid);
  const action = String(body.action ?? '');
  const appName = String(body.appName ?? '');
  if (!appName || appName.length > 220 || /[\u0000-\u001f]/.test(appName)) throw new AppError('FNBOX_BAD_REQUEST', '缺少应用标识', '从商店选择应用');
  if (!RED.has(action) && !YELLOW.has(action)) throw new AppError('FNBOX_BAD_REQUEST', '未知商店动作', '支持 install/install-fpk/start/stop/restart/update/uninstall');
  if (RED.has(action)) requireRed(confirm, String(body.adminPassword ?? ''));
  if (YELLOW.has(action) && confirm !== 'YES') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 YES', '确认影响后传入 confirm=YES');
  let args: string[] = [];
  if (action === 'install-fpk') {
    const file = path.resolve(String(body.path ?? ''));
    if (!path.isAbsolute(file) || !/\.fpk$/i.test(file)) throw new AppError('FNBOX_BAD_REQUEST', 'FPK 路径不合法', '提供 NAS 上的绝对 .fpk 路径');
    args = ['app', 'install-fpk', file, '--accept-license', '--yes'];
  } else if (action === 'install') args = ['app', 'install', appName, '--version', String(body.version ?? ''), '--accept-license', '--yes'];
  else if (action === 'update') args = ['app', 'update', appName, '--version', String(body.version ?? ''), '--accept-license', '--yes'];
  else if (action === 'uninstall') args = ['app', 'uninstall', appName, '--yes'];
  else args = ['app', action, appName, '--yes'];
  if (action === 'install') {
    if (!body.version) throw new AppError('FNBOX_BAD_REQUEST', '缺少版本号', '从商店条目读取版本');
    if (body.sourceID) args.splice(5, 0, '--source-id', String(body.sourceID));
    if (body.start === false) args.push('--no-start');
  }
  const started = Date.now();
  const r = await nativeRun(uid, args, { timeoutMs: 120_000 });
  if (!r.ok) { audit(actor, 'appstore.action', action, { appName, ok: false, stderr: r.stderr }); throw new AppError('FNBOX_CAPABILITY', `${action} 执行失败`, r.stderr || `退出码 ${r.code}`); }
  audit(actor, 'appstore.action', action, { appName, ok: true, ms: r.ms });
  return { action, result: r.data, ms: r.ms };
}

export async function installGithub(uid: string, body: Record<string, unknown>, actor: string, verifyPwd: (s: string) => boolean, confirm: string): Promise<{ action: string; result: unknown; ms: number; path: string }> {
  scopeOk(uid);
  if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 APPLY', '确认影响后传入 confirm=APPLY');
  const repo = normalizeRepo(String(body.repo ?? ''));
  const assetUrl = String(body.assetUrl ?? '');
  const name = path.basename(String(body.assetName ?? 'app.fpk'));
  if (!assetUrl || !/\.fpk$/i.test(name) || !assetUrl.startsWith('https://github.com/') && !assetUrl.startsWith('https://objects.githubusercontent.com/')) throw new AppError('FNBOX_BAD_REQUEST', 'GitHub 安装资源不合法', '只允许 GitHub Release 的 .fpk 资源');
  if (!readSources().some((s) => s.repo.toLowerCase() === repo.toLowerCase())) throw new AppError('FNBOX_BAD_REQUEST', '未登记的 GitHub 源', '先在商店设置中添加该仓库');
  fs.mkdirSync(CACHE_DIR(), { recursive: true, mode: 0o700 });
  const target = path.join(CACHE_DIR(), `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${name}`);
  const res = await fetch(assetUrl, { redirect: 'follow', headers: { 'user-agent': 'fnbox-appstore' }, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new AppError('FNBOX_CAPABILITY', `下载安装包失败（HTTP ${res.status}）`, '检查 GitHub 资源可访问性');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1024 || buf.length > 512 * 1024 * 1024) throw new AppError('FNBOX_BAD_REQUEST', '安装包大小异常', '只允许 1KB–512MB 的 FPK');
  fs.writeFileSync(target, buf, { mode: 0o600 });
  const started = Date.now();
  const r = await nativeRun(uid, ['app', 'install-fpk', target, '--accept-license', '--yes'], { timeoutMs: 180_000 });
  if (!r.ok) throw new AppError('FNBOX_CAPABILITY', 'GitHub 应用安装失败', r.stderr || `退出码 ${r.code}`);
  audit(actor, 'appstore.github.install', repo, { asset: name, bytes: buf.length, ok: true });
  return { action: 'install-fpk', result: r.data, ms: Date.now() - started, path: target };
}

export async function installUploaded(uid: string, filePath: string, actor: string, verifyPwd: (s: string) => boolean, confirm: string, adminPassword: string): Promise<{ action: string; result: unknown; ms: number; path: string }> {
  scopeOk(uid);
  if (confirm !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '该动作需要确认词 APPLY', '确认影响后传入 confirm=APPLY');
  const started = Date.now();
  const r = await nativeRun(uid, ['app', 'install-fpk', filePath, '--accept-license', '--yes'], { timeoutMs: 180_000 });
  if (!r.ok) throw new AppError('FNBOX_CAPABILITY', '手动安装失败', r.stderr || `退出码 ${r.code}`);
  audit(actor, 'appstore.upload.install', path.basename(filePath), { ok: true });
  return { action: 'install-fpk', result: r.data, ms: Date.now() - started, path: filePath };
}

export function uploadedDir(): string { const d = dataPath('appstore', 'uploads'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; }
