import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP_DEST, DATA_DIR, RUN_USER } from '../config.js';
import { AppError } from '../core/errors.js';
import { audit } from '../core/store.js';
import { getSession, saveTokens, request as t5Request, type T5Session } from './t5.js';
import { getSettings } from '../core/settings.js';

/**
 * 官方 fnos-cli 0.5.1 的受控桥。
 *
 * 权限模型仍完全复用 T5：本适配器只把当前用户的 T5 会话写入一个 0600 的
 * 临时 profile，再以 execFile（不经 shell）执行白名单化命令。CLI 每 1 小时
 * 自动 refresh 的令牌会同步回 T5，因此不存在第二套长期凭据。
 */

export const NATIVE_VERSION = '0.5.1';

export type NativeDomain = 'app' | 'docker' | 'files' | 'storage' | 'users' | 'logs' | 'download' | 'photos' | 'baidu' | 'system' | 'network';
export interface DomainDef {
  id: NativeDomain; label: string; scope: string; read: string[];
}

export const DOMAINS: DomainDef[] = [
  { id: 'app', label: '应用中心', scope: 'trim.appcenter.all', read: ['app', 'list'] },
  { id: 'docker', label: 'Docker', scope: 'trim.docker.all', read: ['docker', 'container', 'ls'] },
  { id: 'files', label: '文件', scope: 'trim.file.read', read: ['file', 'ls', '/vol1'] },
  { id: 'storage', label: '存储空间', scope: 'trim.storage.all', read: ['storage', 'overview'] },
  { id: 'users', label: '用户管理', scope: 'trim.user.all', read: ['user', 'list'] },
  { id: 'logs', label: '日志', scope: 'trim.log.all', read: ['logger', 'modules'] },
  { id: 'download', label: '下载', scope: 'trim.download.all', read: ['download', 'ls'] },
  { id: 'photos', label: '相册', scope: 'trim.photo.all', read: ['photos', 'folders'] },
  { id: 'baidu', label: '百度网盘', scope: 'trim.baidu_netdisk.all', read: ['baidu-netdisk', 'status'] },
  { id: 'system', label: '系统管理', scope: 'trim.system.all', read: ['system', 'info'] },
  { id: 'network', label: '网络', scope: 'trim.system.all', read: ['monitor', 'net'] },
];

const CFG = path.join(DATA_DIR, 'native-cli');
const PROFILE = 'fnbox';
const MAX_OUTPUT = 4 * 1024 * 1024;

function binaryPath(): string {
  const explicit = process.env.FNBOX_NATIVE_CLI;
  if (explicit) return explicit;
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const packaged = path.join(APP_DEST, 'server', 'bin', `linux-${arch}`, 'fnos-cli');
  if (fs.existsSync(packaged)) return packaged;
  return path.join(APP_DEST, 'app', 'server', 'bin', `linux-${arch}`, 'fnos-cli');
}

function tcpParts(endpoint: string): { host: string; port: number; insecure: boolean } {
  const u = new URL(endpoint);
  return { host: u.hostname, port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)), insecure: u.protocol === 'https:' };
}

function sessionFile(): string { return path.join(CFG, 'profiles', `${PROFILE}.json`); }

function writeSession(s: T5Session): void {
  const t = tcpParts(s.endpoint);
  const user = (s.user ?? {}) as Record<string, unknown>;
  const uid = Number(user.uid ?? 1000) || 1000;
  fs.mkdirSync(path.dirname(sessionFile()), { recursive: true, mode: 0o700 });
  const body = {
    host: t.host, port: t.port, username: String(user.user ?? RUN_USER),
    accessToken: s.accessToken, scheme: 'https', tls_insecure: true,
    uid, admin: true, refreshToken: s.refreshToken,
    accessTokenExpiresAt: s.expiresAt * 1000,
    oauthClientId: 'YJNMPJUGA9', oauthDeviceId: s.deviceId,
    oauthScope: s.scopes.join(' '), mediaToken: '', accessCode: '',
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${sessionFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
  fs.renameSync(tmp, sessionFile());
  fs.chmodSync(sessionFile(), 0o600);
}

function isInside(dir: string, file: string): boolean {
  const a = path.resolve(dir); const b = path.resolve(file);
  return b === a || b.startsWith(a + path.sep);
}

function cliEnv(): NodeJS.ProcessEnv {
  const home = path.join(CFG, 'home');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  return {
    ...process.env,
    HOME: home,
    FNOS_CLI_CONFIG_DIR: CFG,
    FNOS_CLI_SESSION_STORAGE: 'file',
    XDG_CACHE_HOME: path.join(home, '.cache'),
  };
}

function usable(s: T5Session | null): s is T5Session {
  return Boolean(s && !s.invalidAt && s.refreshToken && s.accessToken && s.endpoint);
}

export interface NativeRun { ok: boolean; data: unknown; stderr: string; ms: number; code: number; }

export async function run(uid: string, args: string[], opts: { timeoutMs?: number } = {}): Promise<NativeRun> {
  const s = getSession(uid);
  if (!usable(s)) throw new AppError('FNBOX_UNAUTHORIZED', '尚未完成 T5 授权', '在设置页完成飞牛授权后再使用原生能力');
  const bin = binaryPath();
  if (!isInside(APP_DEST, bin) && !process.env.FNBOX_NATIVE_CLI) throw new AppError('FNBOX_CAPABILITY', '原生执行引擎未随包安装', '重新安装 fnbox');
  if (!fs.existsSync(bin)) throw new AppError('FNBOX_CAPABILITY', '原生执行引擎文件缺失', '重新安装 fnbox 或检查架构');
  writeSession(s);
  const started = Date.now();
  const result = await new Promise<NativeRun>((resolve) => {
    execFile(bin, ['--profile', PROFILE, ...args], {
      cwd: CFG, env: cliEnv(), timeout: opts.timeoutMs ?? 30_000, maxBuffer: MAX_OUTPUT,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as NodeJS.ErrnoException & { code?: number }).code === 'number' ? Number((error as { code?: number }).code) : 1) : 0;
      const text = String(stdout ?? '').trim();
      const err = String(stderr ?? '').trim();
      let data: unknown = null;
      if (text) { try { data = JSON.parse(text); } catch { data = { text: text.slice(0, 20_000) }; } }
      if (error && !data) data = { error: err || error.message };
      resolve({ ok: !error, data, stderr: err.slice(0, 400), ms: Date.now() - started, code });
    });
  });
  // CLI 可能自行 refresh，成功后把较新的令牌同步回 T5。
  try {
    const latest = JSON.parse(fs.readFileSync(sessionFile(), 'utf8')) as Record<string, unknown>;
    const access = String(latest.accessToken ?? '');
    if (access && access !== s.accessToken) {
      const exp = Number(latest.accessTokenExpiresAt ?? 0);
      saveTokens(uid, { accessToken: access, refreshToken: String(latest.refreshToken ?? ''), expiresAt: exp > 1e12 ? Math.floor(exp / 1000) : exp });
    }
  } catch { /* keep current */ }
  return result;
}

export async function status(uid: string): Promise<{ at: string; source: string; domains: Array<Record<string, unknown>> }> {
  const s = getSession(uid);
  if (!usable(s)) throw new AppError('FNBOX_UNAUTHORIZED', '尚未完成 T5 授权', '在设置页完成飞牛授权');
  const scopes = new Set(s.scopes);
  const out = await Promise.all(DOMAINS.map(async (d) => {
    const hasScope = scopes.has(d.scope);
    const r = hasScope ? await run(uid, d.read, { timeoutMs: 20_000 }).catch((e) => ({ ok: false, data: null, stderr: e instanceof Error ? e.message : String(e), ms: 0, code: 1 })) : null;
    return {
      id: d.id, label: d.label, scope: d.scope, scoped: hasScope,
      ok: Boolean(r?.ok), error: r?.ok ? null : (r?.stderr || (hasScope ? '执行失败' : `缺少 ${d.scope}`)),
      ms: r?.ms ?? 0, summary: r?.ok ? summarize(d.id, r.data) : null,
    };
  }));
  return { at: new Date().toISOString(), source: `official fnos-cli ${NATIVE_VERSION}`, domains: out };
}

function count(v: unknown): number | null {
  if (Array.isArray(v)) return v.length;
  if (v && typeof v === 'object') {
    for (const k of ['list', 'users', 'tasks', 'array', 'folders', 'items']) {
      const x = (v as Record<string, unknown>)[k];
      if (Array.isArray(x)) return x.length;
    }
  }
  return null;
}

function summarize(id: NativeDomain, data: unknown): string {
  const n = count(data);
  if (n !== null) return `${n} 项`;
  if (id === 'system' && data && typeof data === 'object') return `已读取 ${Object.keys(data).length} 项系统信息`;
  if (id === 'baidu' && data && typeof data === 'object') return '已连接';
  return '已读取';
}

export async function readDomain(uid: string, id: NativeDomain): Promise<unknown> {
  const d = DOMAINS.find((x) => x.id === id);
  if (!d) throw new AppError('FNBOX_BAD_REQUEST', `未知原生域：${id}`, '使用 /api/v1/native/status 查看可用域');
  const s = getSession(uid);
  if (!usable(s)) throw new AppError('FNBOX_UNAUTHORIZED', '尚未完成 T5 授权', '在设置页完成飞牛授权');
  if (!s.scopes.includes(d.scope)) throw new AppError('FNBOX_CAPABILITY', `缺少 ${d.scope}`, '在设置页用 3 级全量授权重新授权');
  const r = await run(uid, d.read);
  if (!r.ok) throw new AppError('FNBOX_CAPABILITY', `${d.label} 读取失败`, r.stderr || `退出码 ${r.code}`);
  return r.data;
}


export type NativeRisk = 'read' | 'yellow' | 'red' | 'black';
export interface NativeAction {
  id: string; domain: NativeDomain; label: string; risk: NativeRisk; implemented: boolean;
  args: (p: Record<string, unknown>) => string[];
}
const S = (p: Record<string, unknown>, key: string): string => {
  const v = p[key];
  if (typeof v !== 'string' || !v.trim()) throw new AppError('FNBOX_BAD_REQUEST', `缺少参数 ${key}`, '填写后重试');
  if (v.length > 4096 || /[\u0000-\u001f]/.test(v)) throw new AppError('FNBOX_BAD_REQUEST', `参数 ${key} 不合法`, '不要包含控制字符');
  return v.trim();
};
const N = (p: Record<string, unknown>, key: string): string => {
  const v = p[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new AppError('FNBOX_BAD_REQUEST', `缺少参数 ${key}`, '填写后重试');
  return String(v);
};
const B = (p: Record<string, unknown>, key: string): boolean => {
  const v = p[key];
  if (typeof v !== 'boolean') throw new AppError('FNBOX_BAD_REQUEST', `缺少参数 ${key}`, '填写 true 或 false 后重试');
  return v;
};
const J = (p: Record<string, unknown>, key: string): string => {
  const v = p[key];
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new AppError('FNBOX_BAD_REQUEST', `缺少参数 ${key}`, '填写 JSON 对象后重试');
  const text = JSON.stringify(v);
  if (text.length > 4096 || /[\u0000-\u001f]/.test(text)) throw new AppError('FNBOX_BAD_REQUEST', `参数 ${key} 不合法`, '不要包含控制字符');
  return text;
};
const A = (p: Record<string, unknown>, key: string): string[] => {
  const v = p[key];
  if (v === undefined || v === null || v === '') return [];
  const list = Array.isArray(v) ? v : String(v).split(/\r?\n|,/);
  const out = list.map((x) => String(x).trim()).filter(Boolean);
  for (const x of out) if (x.length > 2048 || /[\u0000-\u001f]/.test(x)) throw new AppError('FNBOX_BAD_REQUEST', `参数 ${key} 不合法`, '不要包含控制字符');
  return out;
};
const O = (p: Record<string, unknown>, key: string): string | undefined => {
  const v = p[key];
  if (typeof v !== 'string' || !v.trim()) return undefined;
  if (v.length > 4096 || /[\u0000-\u001f]/.test(v)) throw new AppError('FNBOX_BAD_REQUEST', `参数 ${key} 不合法`, '不要包含控制字符');
  return v.trim();
};
const FORCE = (p: Record<string, unknown>): string[] => p.force === true ? ['--force'] : [];
const CF = (p: Record<string, unknown>): string => {
  if (p.fields && typeof p.fields === 'object' && !Array.isArray(p.fields)) return J(p, 'fields');
  const project = O(p, 'project');
  if (!project) throw new AppError('FNBOX_BAD_REQUEST', '缺少 Compose 项目名', '填写 project 或 fields.project_name');
  return JSON.stringify({ project_name: project });
};
const DOCKER_ENDPOINTS = [
  'imageList','imagePull','imageInspect','imageRemove','imageDownloadList','imageLoad','imageSave','imageUpgrade','imageCancel','imagePrune',
  'containerList','containerCreate','containerInspect','containerTop','containerStats','containerStart','containerStop','containerRestart',
  'containerKill','containerRemove','containerModify','containerConfigExport','containerConfigParse','containerExport','containerExec',
  'containerReset','containerResizeTTY',
  'networkCreate','networkList','networkRemove','networkConnect','networkDisconnect',
  'stats','composeList','composeContainers','composeCreate','composeStart','composeStop','composeBuild','composeRestart','composeClear',
  'composeDelete','composeCancel','composeLog','composeExistingFile',
  'registryHubRepoList','registryHubTagList',
  'systemStart','systemStop','systemRestart','systemAutoBoot','systemChangeRootDir','systemDisableProxy',
  'systemMirrorAdd','systemMirrorDel','systemMirrorSetList','systemSetProxy','systemSettingGet',
];
const DOCKER_ENDPOINT = (p: Record<string, unknown>): string => {
  const raw = S(p, 'endpoint').replace(/^dockermgr\./, 'appcgi.dockermgr.');
  if (!raw.startsWith('appcgi.dockermgr.')) throw new AppError('FNBOX_BAD_REQUEST', '只允许 appcgi.dockermgr.* 端点', '从官方 Docker 端点列表选择');
  const name = raw.slice('appcgi.dockermgr.'.length);
  if (!DOCKER_ENDPOINTS.includes(name)) throw new AppError('FNBOX_BAD_REQUEST', `未登记的 Docker 端点：${name}`, '从官方 Docker 端点列表选择');
  return raw;
};

export const ACTIONS: NativeAction[] = [
  // 十一域的只读执行器（全部走官方 CLI，页面可逐项触发）
  { id: 'app.list', domain: 'app', label: '应用列表', risk: 'read', implemented: true, args: () => ['app', 'list'] },
  { id: 'docker.containers', domain: 'docker', label: '容器列表（含已停止）', risk: 'read', implemented: true, args: () => ['docker', 'container', 'ls', '--all'] },
  { id: 'docker.images', domain: 'docker', label: '镜像列表', risk: 'read', implemented: true, args: () => ['docker', 'image', 'ls'] },
  { id: 'docker.stats', domain: 'docker', label: 'Docker 聚合统计', risk: 'read', implemented: true, args: () => ['docker', 'stats'] },
  { id: 'docker.compose.list', domain: 'docker', label: 'Compose 项目列表', risk: 'read', implemented: true, args: () => ['docker', 'compose', 'ls'] },
  { id: 'docker.compose.containers', domain: 'docker', label: 'Compose 项目容器', risk: 'read', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeContainers', '--json', CF(p), '--yes'] },
  { id: 'docker.image.inspect', domain: 'docker', label: '镜像详情', risk: 'read', implemented: true, args: (p) => ['docker', 'image', 'inspect', S(p, 'ref')] },
  { id: 'docker.image.download-list', domain: 'docker', label: '镜像下载任务', risk: 'read', implemented: true, args: () => ['docker', 'request', 'appcgi.dockermgr.imageDownloadList', '--json', '{}', '--yes'] },
  { id: 'docker.registry.repos', domain: 'docker', label: 'Docker Hub 仓库搜索', risk: 'read', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.registryHubRepoList', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.registry.tags', domain: 'docker', label: 'Docker Hub 标签', risk: 'read', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.registryHubTagList', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.container.inspect', domain: 'docker', label: '容器详情', risk: 'read', implemented: true, args: (p) => ['docker', 'container', 'inspect', S(p, 'id')] },
  { id: 'docker.container.top', domain: 'docker', label: '容器进程', risk: 'read', implemented: true, args: (p) => ['docker', 'container', 'top', S(p, 'id')] },
  { id: 'docker.container.stats', domain: 'docker', label: '单容器统计', risk: 'read', implemented: true, args: (p) => ['docker', 'container', 'stats', S(p, 'id')] },
  { id: 'docker.container.config-parse', domain: 'docker', label: '解析容器配置', risk: 'read', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.containerConfigParse', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.network.list', domain: 'docker', label: '网络列表', risk: 'read', implemented: true, args: () => ['docker', 'request', 'appcgi.dockermgr.networkList', '--json', '{}', '--yes'] },
  { id: 'docker.compose.log', domain: 'docker', label: 'Compose 项目日志', risk: 'read', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeLog', '--json', CF(p), '--yes'] },
  { id: 'docker.compose.existing-file', domain: 'docker', label: 'Compose 目录探测', risk: 'read', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeExistingFile', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.system.settings', domain: 'docker', label: 'Docker 服务设置', risk: 'read', implemented: true, args: () => ['docker', 'request', 'appcgi.dockermgr.systemSettingGet', '--json', '{}', '--yes'] },
  { id: 'files.ls', domain: 'files', label: '目录列表', risk: 'read', implemented: true, args: (p) => ['file', 'ls', String(p.path ?? '/vol1')] },
  { id: 'files.download-url', domain: 'files', label: '文件下载地址', risk: 'read', implemented: true, args: (p) => ['file', 'download-url', S(p, 'path')] },
  { id: 'files.upload', domain: 'files', label: '上传文件', risk: 'yellow', implemented: true, args: (p) => ['file', 'upload', S(p, 'remoteDir'), S(p, 'localFile'), '--overwrite', p.overwrite === false ? 'false' : 'true', '--yes'] },
  { id: 'storage.overview', domain: 'storage', label: '存储总览', risk: 'read', implemented: true, args: () => ['storage', 'overview'] },
  { id: 'users.list', domain: 'users', label: '用户列表', risk: 'read', implemented: true, args: () => ['user', 'list'] },
  { id: 'users.info', domain: 'users', label: '用户详情', risk: 'read', implemented: true, args: (p) => p.user ? ['user', 'info', String(p.user)] : ['user', 'list'] },
  { id: 'logs.modules', domain: 'logs', label: '日志模块', risk: 'read', implemented: true, args: () => ['logger', 'modules'] },
  { id: 'logs.list', domain: 'logs', label: '日志查询', risk: 'read', implemented: true, args: () => ['logger', 'list'] },
  { id: 'download.list', domain: 'download', label: '下载任务', risk: 'read', implemented: true, args: () => ['download', 'ls'] },
  { id: 'photos.folders', domain: 'photos', label: '相册目录', risk: 'read', implemented: true, args: () => ['photos', 'folders'] },
  { id: 'photos.search', domain: 'photos', label: '相册搜索', risk: 'read', implemented: true, args: (p) => ['photos', 'search', S(p, 'keyword'), '--limit', String(Math.min(100, Math.max(1, Number(p.limit) || 20)))] },
  { id: 'photos.info', domain: 'photos', label: '相册详情', risk: 'read', implemented: true, args: (p) => ['photos', 'info', S(p, 'id')] },
  { id: 'baidu.status', domain: 'baidu', label: '网盘状态', risk: 'read', implemented: true, args: () => ['baidu-netdisk', 'status'] },
  { id: 'baidu.ls', domain: 'baidu', label: '网盘目录', risk: 'read', implemented: true, args: (p) => ['baidu-netdisk', 'ls', String(p.path ?? '/')] },
  { id: 'system.info', domain: 'system', label: '系统信息', risk: 'read', implemented: true, args: () => ['system', 'info'] },
  { id: 'system.vols', domain: 'system', label: '卷信息', risk: 'read', implemented: true, args: () => ['system', 'vols'] },
  { id: 'network.net', domain: 'network', label: '网络流量', risk: 'read', implemented: true, args: () => ['monitor', 'net'] },
  { id: 'app.start', domain: 'app', label: '启动应用', risk: 'yellow', implemented: true, args: (p) => ['app', 'start', S(p, 'appName'), '--yes'] },
  { id: 'app.stop', domain: 'app', label: '停止应用', risk: 'yellow', implemented: true, args: (p) => ['app', 'stop', S(p, 'appName'), '--yes'] },
  { id: 'app.restart', domain: 'app', label: '重启应用', risk: 'yellow', implemented: true, args: (p) => ['app', 'restart', S(p, 'appName'), '--yes'] },
  { id: 'app.update', domain: 'app', label: '更新应用', risk: 'red', implemented: true, args: (p) => ['app', 'update', S(p, 'appName'), '--yes'] },
  { id: 'app.uninstall', domain: 'app', label: '卸载应用', risk: 'red', implemented: true, args: (p) => ['app', 'uninstall', S(p, 'appName'), '--yes'] },
  { id: 'app.status', domain: 'app', label: '应用状态', risk: 'read', implemented: true, args: (p) => ['app', 'status', S(p, 'appName')] },
  { id: 'app.store.list', domain: 'app', label: '商店列表', risk: 'read', implemented: true, args: () => ['app', 'store', 'list'] },
  { id: 'app.store.search', domain: 'app', label: '商店搜索', risk: 'read', implemented: true, args: (p) => ['app', 'store', 'search', S(p, 'q')] },
  { id: 'app.store.detail', domain: 'app', label: '商店详情', risk: 'read', implemented: true, args: (p) => ['app', 'store', 'detail', S(p, 'appName')] },
  { id: 'app.check-update', domain: 'app', label: '检查更新', risk: 'read', implemented: true, args: () => ['app', 'check-update'] },
  { id: 'app.check-update.post', domain: 'app', label: '触发更新检查', risk: 'yellow', implemented: true, args: () => ['app', 'check-update', '--post', '--yes'] },
  { id: 'app.config-sys', domain: 'app', label: '应用中心系统配置', risk: 'read', implemented: true, args: () => ['app', 'config', 'sys'] },
  { id: 'app.config-detail', domain: 'app', label: '应用配置详情', risk: 'read', implemented: true, args: (p) => ['app', 'config', 'detail', S(p, 'appName')] },
  { id: 'app.config-sys-set', domain: 'app', label: '写入应用中心配置', risk: 'yellow', implemented: true, args: (p) => ['app', 'config', 'set-sys', '--fields', J(p, 'fields'), '--yes'] },
  { id: 'app.config-set', domain: 'app', label: '写入应用配置', risk: 'yellow', implemented: true, args: (p) => ['app', 'config', 'set', S(p, 'appName'), '--fields', J(p, 'fields'), '--yes'] },
  { id: 'app.auto-update', domain: 'app', label: '应用自动更新', risk: 'yellow', implemented: true, args: (p) => ['app', 'config', 'auto-update', S(p, 'appName'), B(p, 'enabled') ? '--enable' : '--disable', '--yes'] },
  { id: 'app.proxy-access', domain: 'app', label: '应用代理访问', risk: 'yellow', implemented: true, args: (p) => ['app', 'config', 'proxy-access', S(p, 'appName'), B(p, 'allowed') ? '--allowed' : '--denied', '--yes'] },
  { id: 'docker.container.create', domain: 'docker', label: '创建容器', risk: 'yellow', implemented: true, args: (p) => {
    const args = ['docker', 'container', 'create', '--image', S(p, 'image')];
    const name = O(p, 'name'); if (name) args.push('--name', name);
    if (p.start === true) args.push('--start');
    if (p.restart === true) args.push('--restart');
    if (p.memory !== undefined) args.push('--memory', N(p, 'memory'));
    if (p.cpu !== undefined) args.push('--cpu', N(p, 'cpu'));
    for (const e of A(p, 'env')) args.push('--env', e);
    for (const c of A(p, 'cmd')) args.push('--cmd', c);
    for (const x of A(p, 'ports')) args.push('--port', x);
    const mounts = A(p, 'mounts');
    const containerPath = O(p, 'containerPath');
    const dataDir = O(p, 'dataDir') || getSettings().dockerDataRoot;
    if (containerPath) {
      if (!name || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name)) throw new AppError('FNBOX_BAD_REQUEST', '持久化容器需要合法容器名', '容器名只能包含字母、数字、点、下划线和短横线');
      if (!containerPath.startsWith('/') || containerPath.includes('..')) throw new AppError('FNBOX_BAD_REQUEST', '容器内路径不合法', '填写以 / 开头的绝对路径');
      if (!path.isAbsolute(dataDir) || dataDir.includes('..')) throw new AppError('FNBOX_BAD_REQUEST', '宿主机目录不合法', '填写绝对路径，且不能包含 ..');
      mounts.push(`${path.join(dataDir, name)}:${containerPath}`);
    }
    for (const m of mounts) args.push('--mount', m);
    args.push('--yes'); return args;
  } },
  { id: 'docker.container.update', domain: 'docker', label: '修改容器资源', risk: 'yellow', implemented: true, args: (p) => {
    const args = ['docker', 'container', 'update', S(p, 'id')];
    if (p.restart === true) args.push('--restart');
    if (p.memory !== undefined) args.push('--memory', N(p, 'memory'));
    if (p.cpu !== undefined) args.push('--cpu', N(p, 'cpu'));
    if (args.length === 3) throw new AppError('FNBOX_BAD_REQUEST', '至少提供 restart/memory/cpu 一项', '选择要修改的资源');
    args.push('--yes'); return args;
  } },
  { id: 'docker.container.start', domain: 'docker', label: '启动容器', risk: 'yellow', implemented: true, args: (p) => ['docker', 'container', 'start', S(p, 'id'), '--yes'] },
  { id: 'docker.container.stop', domain: 'docker', label: '停止容器', risk: 'red', implemented: true, args: (p) => ['docker', 'container', 'stop', S(p, 'id'), '--yes'] },
  { id: 'docker.container.restart', domain: 'docker', label: '重启容器', risk: 'red', implemented: true, args: (p) => ['docker', 'container', 'restart', S(p, 'id'), '--yes'] },
  { id: 'docker.container.kill', domain: 'docker', label: '强制终止容器', risk: 'red', implemented: true, args: (p) => ['docker', 'container', 'kill', S(p, 'id'), '--yes'] },
  { id: 'docker.container.rm', domain: 'docker', label: '删除容器', risk: 'red', implemented: true, args: (p) => ['docker', 'container', 'rm', S(p, 'id'), ...FORCE(p), '--yes'] },
  { id: 'docker.container.config-export', domain: 'docker', label: '导出容器配置', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.containerConfigExport', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.container.export', domain: 'docker', label: '导出容器归档', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.containerExport', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.container.exec', domain: 'docker', label: '容器命令执行', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.containerExec', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.container.reset', domain: 'docker', label: '重置容器', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.containerReset', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.container.resize-tty', domain: 'docker', label: '调整容器终端', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.containerResizeTTY', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.image.pull', domain: 'docker', label: '拉取镜像', risk: 'yellow', implemented: true, args: (p) => ['docker', 'image', 'pull', S(p, 'ref'), '--yes'] },
  { id: 'docker.image.rm', domain: 'docker', label: '删除镜像', risk: 'red', implemented: true, args: (p) => ['docker', 'image', 'rm', S(p, 'ref'), ...FORCE(p), '--yes'] },
  { id: 'docker.image.prune', domain: 'docker', label: '清理未使用镜像', risk: 'red', implemented: true, args: () => ['docker', 'request', 'appcgi.dockermgr.imagePrune', '--json', '{}', '--yes'] },
  { id: 'docker.image.upgrade', domain: 'docker', label: '升级镜像', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.imageUpgrade', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.image.cancel', domain: 'docker', label: '取消镜像下载', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.imageCancel', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.image.load', domain: 'docker', label: '导入镜像', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.imageLoad', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.image.save', domain: 'docker', label: '导出镜像', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.imageSave', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.network.create', domain: 'docker', label: '新建网络', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.networkCreate', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.network.rm', domain: 'docker', label: '删除网络', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.networkRemove', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.network.connect', domain: 'docker', label: '连接容器到网络', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.networkConnect', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.network.disconnect', domain: 'docker', label: '断开容器网络', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.networkDisconnect', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.compose.create', domain: 'docker', label: '创建 Compose 项目', risk: 'yellow', implemented: true, args: (p) => {
    const fields = { ...((p.fields ?? {}) as Record<string, unknown>) };
    const project = String(fields.project_name ?? '').trim();
    const root = getSettings().dockerDataRoot;
    const folder = String(fields.folder ?? '').trim();
    if (project && (!folder || folder === root || folder.endsWith('/'))) fields.folder = path.join(folder || root, project);
    return ['docker', 'request', 'appcgi.dockermgr.composeCreate', '--json', J({ fields }, 'fields'), '--yes'];
  } },
  { id: 'docker.compose.start', domain: 'docker', label: '启动 Compose 项目', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeStart', '--json', CF(p), '--yes'] },
  { id: 'docker.compose.stop', domain: 'docker', label: '停止 Compose 项目', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeStop', '--json', CF(p), '--yes'] },
  { id: 'docker.compose.build', domain: 'docker', label: '构建 Compose 项目', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeBuild', '--json', CF(p), '--yes'] },
  { id: 'docker.compose.restart', domain: 'docker', label: '重启 Compose 项目', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeRestart', '--json', CF(p), '--yes'] },
  { id: 'docker.compose.clear', domain: 'docker', label: '清理 Compose 项目', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeClear', '--json', CF(p), '--yes'] },
  { id: 'docker.compose.delete', domain: 'docker', label: '删除 Compose 项目', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeDelete', '--json', CF(p), '--yes'] },
  { id: 'docker.compose.cancel', domain: 'docker', label: '取消 Compose 任务', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.composeCancel', '--json', CF(p), '--yes'] },
  { id: 'docker.system.start', domain: 'docker', label: '启动 Docker 服务', risk: 'red', implemented: true, args: () => ['docker', 'request', 'appcgi.dockermgr.systemStart', '--json', '{}', '--yes'] },
  { id: 'docker.system.stop', domain: 'docker', label: '停止 Docker 服务', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.systemStop', '--json', JSON.stringify({ stopContainers: p.stopContainers === true }), '--yes'] },
  { id: 'docker.system.restart', domain: 'docker', label: '重启 Docker 服务', risk: 'red', implemented: true, args: () => ['docker', 'request', 'appcgi.dockermgr.systemRestart', '--json', '{}', '--yes'] },
  { id: 'docker.system.autoboot', domain: 'docker', label: 'Docker 开机自启', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.systemAutoBoot', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.system.root-dir', domain: 'docker', label: '切换 Docker 数据目录', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.systemChangeRootDir', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.system.disable-proxy', domain: 'docker', label: '关闭 Docker 代理', risk: 'yellow', implemented: true, args: () => ['docker', 'request', 'appcgi.dockermgr.systemDisableProxy', '--json', '{}', '--yes'] },
  { id: 'docker.system.mirror-add', domain: 'docker', label: '新增镜像加速', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.systemMirrorAdd', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.system.mirror-del', domain: 'docker', label: '删除镜像加速', risk: 'red', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.systemMirrorDel', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.system.mirror-set', domain: 'docker', label: '设置镜像加速列表', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.systemMirrorSetList', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.system.proxy', domain: 'docker', label: '设置 Docker 代理', risk: 'yellow', implemented: true, args: (p) => ['docker', 'request', 'appcgi.dockermgr.systemSetProxy', '--json', J(p, 'fields'), '--yes'] },
  { id: 'docker.request', domain: 'docker', label: 'Docker 通用端点', risk: 'red', implemented: true, args: (p) => ['docker', 'request', DOCKER_ENDPOINT(p), '--json', J(p, 'fields'), '--yes'] },
  { id: 'files.mkdir', domain: 'files', label: '新建目录', risk: 'yellow', implemented: true, args: (p) => ['file', 'mkdir', S(p, 'path'), '--yes'] },
  { id: 'files.rename', domain: 'files', label: '重命名', risk: 'yellow', implemented: true, args: (p) => ['file', 'rename', S(p, 'path'), S(p, 'name'), '--yes'] },
  { id: 'files.cp', domain: 'files', label: '复制', risk: 'yellow', implemented: true, args: (p) => ['file', 'cp', S(p, 'src'), S(p, 'dest'), '--yes'] },
  { id: 'files.mv', domain: 'files', label: '移动', risk: 'yellow', implemented: true, args: (p) => ['file', 'mv', S(p, 'src'), S(p, 'dest'), '--yes'] },
  { id: 'files.rm', domain: 'files', label: '删除', risk: 'red', implemented: true, args: (p) => ['file', 'rm', S(p, 'path'), '--yes'] },
  { id: 'download.add', domain: 'download', label: '添加下载', risk: 'yellow', implemented: true, args: (p) => ['download', 'add-uri', S(p, 'uri'), S(p, 'saveDir'), '--yes'] },
  { id: 'download.pause', domain: 'download', label: '暂停下载', risk: 'yellow', implemented: true, args: (p) => ['download', 'pause', S(p, 'id'), '--yes'] },
  { id: 'download.resume', domain: 'download', label: '继续下载', risk: 'yellow', implemented: true, args: (p) => ['download', 'resume', S(p, 'id'), '--yes'] },
  { id: 'download.rm', domain: 'download', label: '删除任务', risk: 'red', implemented: true, args: (p) => ['download', 'rm', S(p, 'id'), '--yes'] },
  { id: 'storage.mount', domain: 'storage', label: '挂载存储', risk: 'red', implemented: true, args: (p) => ['storage', 'mount', S(p, 'uuid'), '--yes'] },
  { id: 'storage.umount', domain: 'storage', label: '卸载存储', risk: 'red', implemented: true, args: (p) => ['storage', 'umount', S(p, 'uuid'), '--yes'] },
  { id: 'logs.export', domain: 'logs', label: '导出日志', risk: 'yellow', implemented: true, args: (p) => ['logger', 'export', '--level', S(p, 'level'), '--module', S(p, 'module'), '--yes'] },
  { id: 'logs.clear', domain: 'logs', label: '清空日志', risk: 'red', implemented: true, args: (p) => ['logger', 'clear', '--level', S(p, 'level'), '--module', S(p, 'module'), '--yes'] },
  { id: 'users.add', domain: 'users', label: '新增用户', risk: 'red', implemented: true, args: (p) => ['user', 'add', S(p, 'user'), '--password', S(p, 'password')] },
  { id: 'users.mod', domain: 'users', label: '修改用户', risk: 'red', implemented: true, args: (p) => ['user', 'mod', S(p, 'user'), '--new-name', S(p, 'newName')] },
  { id: 'users.set-admin', domain: 'users', label: '设置管理员', risk: 'red', implemented: true, args: (p) => ['user', 'set-admin', S(p, 'user'), p.enabled === true || p.enabled === 'true' ? '--on' : '--off', '--yes'] },
  { id: 'baidu.mkdir', domain: 'baidu', label: '网盘新建目录', risk: 'yellow', implemented: true, args: (p) => ['baidu-netdisk', 'mkdir', S(p, 'path'), '--yes'] },
  { id: 'baidu.rm', domain: 'baidu', label: '网盘删除', risk: 'red', implemented: true, args: (p) => ['baidu-netdisk', 'rm', S(p, 'path'), '--yes'] },
  { id: 'network.ssh', domain: 'network', label: 'SSH 开关', risk: 'red', implemented: true, args: (p) => ['network', 'ssh', 'switch', B(p, 'enabled') ? '--enable' : '--disable', '--yes'] },
];

export function listActions(): Array<Omit<NativeAction, 'args'> & { params: string[] }> {
  const params = (id: string): string[] => {
    if (id === 'app.store.search') return ['q'];
    if (id === 'app.config-sys-set') return ['fields'];
    if (id.startsWith('app.') && id !== 'app.list' && id !== 'app.store.list' && id !== 'app.check-update' && id !== 'app.config-sys') return id === 'app.config-set' ? ['appName', 'fields'] : ['appName'];
    if (id === 'docker.request') return ['endpoint', 'fields'];
    if (id === 'docker.container.create') return ['image', 'name', 'start', 'restart', 'memory', 'cpu', 'env', 'cmd', 'ports', 'mounts', 'dataDir', 'containerPath'];
    if (id === 'docker.container.update') return ['id', 'restart', 'memory', 'cpu'];
    if (id === 'docker.container.config-parse' || id === 'docker.container.config-export' || id === 'docker.container.export' || id === 'docker.container.exec' || id === 'docker.container.reset' || id === 'docker.container.resize-tty') return ['fields'];
    if (id === 'docker.registry.repos' || id === 'docker.registry.tags' || id === 'docker.compose.existing-file') return ['fields'];
    if (id === 'docker.compose.list') return [];
    if (id.startsWith('docker.compose.')) return ['project', 'fields'];
    if (id === 'docker.system.settings' || id === 'docker.system.disable-proxy' || id === 'docker.system.start' || id === 'docker.system.stop' || id === 'docker.system.restart' || id === 'docker.image.prune') return id === 'docker.system.stop' ? ['stopContainers'] : [];
    if (id.startsWith('docker.network.') || id.startsWith('docker.system.')) {
      if (id === 'docker.network.list') return [];
      return ['fields'];
    }
    if (id === 'docker.image.upgrade' || id === 'docker.image.cancel' || id === 'docker.image.load' || id === 'docker.image.save') return ['fields'];
    if (id === 'docker.image.inspect') return ['ref'];
    if (id.startsWith('docker.container.')) return ['id'];
    if (id.startsWith('docker.image.')) return ['ref'];
    if (id === 'files.mkdir' || id === 'files.rm') return ['path'];
    if (id === 'files.download-url') return ['path'];
    if (id === 'files.upload') return ['remoteDir', 'localFile', 'overwrite'];
    if (id === 'files.rename') return ['path', 'name'];
    if (id === 'files.cp' || id === 'files.mv') return ['src', 'dest'];
    if (id === 'download.add') return ['uri', 'saveDir'];
    if (id.startsWith('download.')) return ['id'];
    if (id.startsWith('storage.')) return ['uuid'];
    if (id === 'files.ls') return ['path'];
    if (id === 'users.info') return ['user'];
    if (id === 'photos.search') return ['keyword', 'limit'];
    if (id === 'photos.info') return ['id'];
    if (id === 'baidu.ls') return ['path'];
    if (id === 'logs.export' || id === 'logs.clear') return ['level', 'module'];
    if (id === 'users.add') return ['user', 'password'];
    if (id === 'users.mod') return ['user', 'newName'];
    if (id === 'users.set-admin') return ['user', 'enabled'];
    if (id.startsWith('baidu.')) return ['path'];
    if (id === 'network.ssh') return ['enabled'];
    return [];
  };
  return ACTIONS.map(({ args, ...a }) => ({ ...a, params: params(a.id) }));
}

export async function execute(uid: string, id: string, params: Record<string, unknown>, actor: string): Promise<{ action: string; result: unknown; ms: number }> {
  const a = ACTIONS.find((x) => x.id === id);
  if (!a) throw new AppError('FNBOX_BAD_REQUEST', `未知原生动作：${id}`, '从原生能力页选择动作');
  if (!a.implemented) throw new AppError('FNBOX_NOT_IMPLEMENTED', `${a.label} 尚未接通`, '等待后续版本');
  const s = getSession(uid);
  if (!usable(s)) throw new AppError('FNBOX_UNAUTHORIZED', '尚未完成 T5 授权', '在设置页完成飞牛授权');
  const d = DOMAINS.find((x) => x.id === a.domain)!;
  if (!s.scopes.includes(d.scope)) throw new AppError('FNBOX_CAPABILITY', `缺少 ${d.scope}`, '在设置页用 3 级全量授权重新授权');
  // 容器归档是长耗时流式写盘，CLI 默认超时会在网关代理层中断；改用 T5 直连并放宽到 180 秒。
  if (id === 'docker.container.export') {
    const fields = (params.fields ?? {}) as Record<string, unknown>;
    const started = Date.now();
    try {
      const result = await t5Request(uid, 'appcgi.dockermgr.containerExport', fields, 180_000);
      audit(actor, 'native.action', a.id, { ok: true, params, ms: Date.now() - started });
      return { action: a.id, result, ms: Date.now() - started };
    } catch (e) {
      audit(actor, 'native.action', a.id, { ok: false, params, error: e instanceof Error ? e.message : String(e) });
      throw e instanceof AppError ? e : new AppError('FNBOX_CAPABILITY', `${a.label} 执行失败`, e instanceof Error ? e.message : String(e));
    }
  }
  const args = a.args(params);
  const longRunning = ['docker.compose.build', 'docker.compose.clear', 'docker.compose.delete', 'docker.compose.restart', 'docker.compose.start', 'docker.compose.stop'].includes(id);
  const r = await run(uid, args, { timeoutMs: longRunning ? 300_000 : 60_000 });
  if (!r.ok) {
    audit(actor, 'native.action', a.id, { ok: false, stderr: r.stderr, code: r.code });
    throw new AppError('FNBOX_CAPABILITY', `${a.label} 执行失败`, r.stderr || `退出码 ${r.code}`);
  }
  audit(actor, 'native.action', a.id, { ok: true, params, ms: r.ms });
  return { action: a.id, result: r.data, ms: r.ms };
}
