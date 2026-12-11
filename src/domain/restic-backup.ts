import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import { openSealed, seal } from '../core/secrets.js';

const execFileAsync = promisify(execFile);
const RESTIC_IMAGE = 'restic/restic:0.18.1';
const REPO_FILE = 'restic-repos.json';
const JOB_FILE = 'restic-jobs.json';
const RUN_FILE = 'restic-runs.json';
const RESTORE_FILE = 'restic-restores.json';
const MAX_RUNS = 100;
const MAX_RESTORES = 50;

export type ResticRepoType = 'local' | 'sftp' | 'webdav' | 's3';
export type ResticCompression = 'auto' | 'off' | 'max';
export type ResticRestoreMode = 'temp' | 'original';

export interface ResticRepoConfig {
  id: string;
  name: string;
  type: ResticRepoType;
  location: string;
  username?: string | undefined;
  accessKeyId?: string | undefined;
  passwordSealed: string;
  createdAt: string;
  updatedAt: string;
  lastTestAt?: string | null | undefined;
  lastTestStatus?: 'success' | 'failed' | null | undefined;
  lastTestError?: string | undefined;
}

export type SafeResticRepo = Omit<ResticRepoConfig, 'passwordSealed'> & {
  hasPassword: boolean;
  passwordMasked: string;
};

export interface ResticRuntimeStatus {
  available: boolean;
  mode: 'docker' | 'unavailable';
  image: string;
  reason: string;
  dockerVersion?: string;
}

export interface ResticBackupJob {
  id: string;
  repoId: string;
  name: string;
  paths: string[];
  excludes: string[];
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  compression: ResticCompression;
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string | null | undefined;
}

export interface ResticSnapshot {
  id: string;
  shortId: string;
  time: string;
  hostname: string;
  paths: string[];
  tags: string[];
  size?: number | null | undefined;
  files?: number | null | undefined;
}

export interface ResticDryRunResult {
  repoId: string;
  jobId?: string;
  paths: string[];
  excludes: string[];
  fileCount: number;
  totalBytes: number;
  durationMs: number;
  command: string[];
  output: string;
  sourceWalkFallback: boolean;
}

export interface ResticBackupResult {
  repoId: string;
  jobId: string;
  snapshotId: string;
  shortId: string;
  filesNew: number;
  filesChanged: number;
  totalBytesProcessed: number;
  durationMs: number;
  retention?: unknown;
  output: string;
}

export interface ResticRestoreResult {
  repoId: string;
  snapshotId: string;
  mode: ResticRestoreMode;
  restoreDir: string;
  fileCount: number;
  totalBytes: number;
  sampled: number;
  matched: number;
  mismatches: string[];
  durationMs: number;
  verified: boolean;
  reason?: string | undefined;
  output: string;
}

export interface BackrestRepoView {
  id: string;
  name: string;
  uri: string;
  type: string;
  snapshots: ResticSnapshot[];
  error?: string;
}

export interface BackrestStatus {
  running: boolean;
  detectedAt: string;
  processes: string[];
  configPath?: string | undefined;
  config?: unknown;
  repos: BackrestRepoView[];
  readOnly: true;
  note: string;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export type CommandRunner = (
  command: string,
  args: string[],
  options?: { timeoutMs?: number; env?: NodeJS.ProcessEnv; cwd?: string },
) => Promise<CommandResult>;

const defaultRunner: CommandRunner = async (command, args, options = {}) => {
  const started = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      timeout: options.timeoutMs ?? 120_000,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, ...(options.env ?? {}) },
      cwd: options.cwd,
      windowsHide: true,
    });
    return { code: 0, stdout: String(stdout), stderr: String(stderr), durationMs: Date.now() - started };
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: String(e.stdout ?? ''),
      stderr: String(e.stderr ?? e.message ?? '命令执行失败'),
      durationMs: Date.now() - started,
    };
  }
};

let runner: CommandRunner = defaultRunner;
let runtimeCache: { at: number; status: ResticRuntimeStatus } | null = null;

export function __setResticRunnerForTest(next: CommandRunner | null): void {
  runner = next ?? defaultRunner;
  runtimeCache = null;
}

export function __resetResticRuntimeCacheForTest(): void {
  runtimeCache = null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function repoFile(): string {
  return dataPath(REPO_FILE);
}

function jobFile(): string {
  return dataPath(JOB_FILE);
}

function runFile(): string {
  return dataPath(RUN_FILE);
}

function restoreFile(): string {
  return dataPath(RESTORE_FILE);
}

function readRepos(): ResticRepoConfig[] {
  return readJson<ResticRepoConfig[]>(repoFile(), []);
}

function writeRepos(items: ResticRepoConfig[]): void {
  writeJson(repoFile(), items);
}

function readJobs(): ResticBackupJob[] {
  return readJson<ResticBackupJob[]>(jobFile(), []);
}

function writeJobs(items: ResticBackupJob[]): void {
  writeJson(jobFile(), items);
}

function readRuns(): Array<Record<string, unknown>> {
  return readJson<Array<Record<string, unknown>>>(runFile(), []);
}

function writeRuns(items: Array<Record<string, unknown>>): void {
  writeJson(runFile(), items.slice(-MAX_RUNS));
}

function readRestores(): Array<Record<string, unknown>> {
  return readJson<Array<Record<string, unknown>>>(restoreFile(), []);
}

function writeRestores(items: Array<Record<string, unknown>>): void {
  writeJson(restoreFile(), items.slice(-MAX_RESTORES));
}

function safeRepo(repo: ResticRepoConfig): SafeResticRepo {
  const { passwordSealed, ...rest } = repo;
  return { ...rest, hasPassword: Boolean(passwordSealed), passwordMasked: '••••••••' };
}

export function listResticRepos(): SafeResticRepo[] {
  return readRepos().map(safeRepo);
}

export function listResticJobs(): ResticBackupJob[] {
  return readJobs().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function listResticRuns(limit = 30): Array<Record<string, unknown>> {
  return readRuns().slice(-limit).reverse();
}

export function listResticRestores(limit = 20): Array<Record<string, unknown>> {
  return readRestores().slice(-limit).reverse();
}

const ROOT_ONLY_PREFIXES = [
  '/root', '/etc', '/usr', '/boot', '/proc', '/sys', '/dev',
  '/var/lib', '/var/lib/docker', '/var/lib/containerd',
];

export function validateHostPath(input: string, options: { writable?: boolean; create?: boolean } = {}): string {
  if (!input || !path.isAbsolute(input)) {
    throw new AppError('FNBOX_BAD_REQUEST', '备份路径必须是绝对路径', '例如 /srv/fnbox-backup/data');
  }
  const resolved = path.resolve(input);
  if (resolved === '/' || ROOT_ONLY_PREFIXES.some((prefix) => resolved === prefix || resolved.startsWith(`${prefix}/`))) {
    throw new AppError('FNBOX_BAD_REQUEST', `预演拒绝 root 专属路径：${resolved}`, 'fnbox 以 package 非 root 身份运行；请选择已授权可读目录，避免 /root、/etc、/usr、/var/lib 等系统路径');
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    if (!options.create) throw new AppError('FNBOX_BAD_REQUEST', `路径不存在：${resolved}`, '先在宿主机创建目录，或勾选允许创建本地仓库目录');
    fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
    stat = fs.statSync(resolved);
  }
  if (!stat.isDirectory()) throw new AppError('FNBOX_BAD_REQUEST', `路径不是目录：${resolved}`);
  try {
    fs.accessSync(resolved, options.writable ? fs.constants.W_OK : fs.constants.R_OK);
  } catch {
    throw new AppError('FNBOX_BAD_REQUEST', `当前 fnbox 用户无权${options.writable ? '写入' : '读取'}：${resolved}`, '检查目录属主和权限；不要通过 root 提权绕过应用边界');
  }
  return resolved;
}

function validateRepoLocation(type: ResticRepoType, location: string): string {
  const value = location.trim();
  if (!value) throw new AppError('FNBOX_BAD_REQUEST', '仓库地址不能为空');
  if (type === 'local') return validateHostPath(value, { writable: true, create: true });
  if (type === 'sftp' && !/^sftp:\/\/[^/\s]+@[^/\s]+\/.+/.test(value) && !/^[^@\s]+@[^:\s]+:.+/.test(value)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'SFTP 仓库格式不正确', '示例：sftp:user@host:/backup/fnbox 或 sftp://user@host/backup/fnbox');
  }
  if (type === 'webdav' && !/^https?:\/\/.+/.test(value)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'WebDAV 仓库必须以 http(s):// 开头');
  }
  if (type === 's3' && !/^s3:\/\/.+/.test(value)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'S3 仓库格式不正确', '示例：s3:s3.amazonaws.com/bucket/prefix');
  }
  return value;
}

function validateRetention(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 3650) {
    throw new AppError('FNBOX_BAD_REQUEST', `${label}必须是 0–3650 的整数`);
  }
  return value;
}

function normalizeExcludes(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map((x) => String(x).trim()).filter(Boolean))].slice(0, 100);
}

export interface ResticRepoInput {
  name: string;
  type: ResticRepoType;
  location: string;
  password: string;
  username?: string;
  accessKeyId?: string;
}

export function createResticRepo(input: ResticRepoInput, actor: string): SafeResticRepo {
  const name = input.name?.trim();
  if (!name) throw new AppError('FNBOX_BAD_REQUEST', '仓库名称不能为空');
  if (!['local', 'sftp', 'webdav', 's3'].includes(input.type)) throw new AppError('FNBOX_BAD_REQUEST', '不支持的仓库类型');
  if (!input.password || input.password.length < 8) throw new AppError('FNBOX_BAD_REQUEST', '仓库密码至少 8 位', '密码仅以 AES-256-GCM 密文保存，界面不会回显；忘记密码只能重建仓库');
  const location = validateRepoLocation(input.type, input.location);
  const repos = readRepos();
  if (repos.some((r) => r.name === name)) throw new AppError('FNBOX_CONFLICT', '仓库名称已存在');
  const repo: ResticRepoConfig = {
    id: newId('repo'),
    name,
    type: input.type,
    location,
    username: input.username?.trim() || undefined,
    accessKeyId: input.accessKeyId?.trim() || undefined,
    passwordSealed: seal(input.password),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    lastTestAt: null,
    lastTestStatus: null,
  };
  repos.push(repo);
  writeRepos(repos);
  audit(actor, 'restic.repo.create', repo.id, { name: repo.name, type: repo.type, location: repo.location }, { result: 'success' });
  return safeRepo(repo);
}

export interface ResticRepoPatch {
  name?: string;
  location?: string;
  password?: string;
  username?: string;
  accessKeyId?: string;
}

export function updateResticRepo(id: string, patch: ResticRepoPatch, actor: string): SafeResticRepo {
  const repos = readRepos();
  const repo = repos.find((r) => r.id === id);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', 'restic 仓库不存在');
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new AppError('FNBOX_BAD_REQUEST', '仓库名称不能为空');
    if (repos.some((r) => r.id !== id && r.name === name)) throw new AppError('FNBOX_CONFLICT', '仓库名称已存在');
    repo.name = name;
  }
  if (patch.location !== undefined) repo.location = validateRepoLocation(repo.type, patch.location);
  if (patch.username !== undefined) repo.username = patch.username.trim() || undefined;
  if (patch.accessKeyId !== undefined) repo.accessKeyId = patch.accessKeyId.trim() || undefined;
  if (patch.password !== undefined) {
    if (patch.password.length < 8) throw new AppError('FNBOX_BAD_REQUEST', '仓库密码至少 8 位');
    repo.passwordSealed = seal(patch.password);
  }
  repo.updatedAt = nowIso();
  writeRepos(repos);
  audit(actor, 'restic.repo.update', id, { name: repo.name, type: repo.type, location: repo.location, passwordChanged: Boolean(patch.password) }, { result: 'success' });
  return safeRepo(repo);
}

export function deleteResticRepo(id: string, actor: string): { deleted: string } {
  const repos = readRepos();
  const repo = repos.find((r) => r.id === id);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', 'restic 仓库不存在');
  writeRepos(repos.filter((r) => r.id !== id));
  audit(actor, 'restic.repo.delete', id, { name: repo.name, type: repo.type, location: repo.location }, { result: 'success', note: '仅删除 fnbox 仓库配置，不删除 restic 数据' });
  return { deleted: id };
}

export async function getResticRuntime(force = false): Promise<ResticRuntimeStatus> {
  if (!force && runtimeCache && Date.now() - runtimeCache.at < 30_000) return runtimeCache.status;
  const image = RESTIC_IMAGE;
  try {
    const result = await runner('docker', ['info', '--format', '{{.ServerVersion}}'], { timeoutMs: 8_000 });
    if (result.code === 0) {
      const status: ResticRuntimeStatus = { available: true, mode: 'docker', image, dockerVersion: result.stdout.trim(), reason: '' };
      runtimeCache = { at: Date.now(), status };
      return status;
    }
    const status: ResticRuntimeStatus = { available: false, mode: 'unavailable', image, reason: result.stderr.trim().slice(0, 300) || 'docker info 失败' };
    runtimeCache = { at: Date.now(), status };
    return status;
  } catch (err) {
    const status: ResticRuntimeStatus = { available: false, mode: 'unavailable', image, reason: err instanceof Error ? err.message : 'Docker 不可用' };
    runtimeCache = { at: Date.now(), status };
    return status;
  }
}

async function ensureResticRuntime(): Promise<ResticRuntimeStatus> {
  const status = await getResticRuntime();
  if (!status.available) {
    throw new AppError('FNBOX_CAPABILITY', '未检测到可用 Docker 引擎，restic 备份已整页降级', '在飞牛应用中心启用 Docker，并确保 fnbox 应用用户可访问 docker.sock；fnbox 不会在宿主机直接安装 restic 或提权运行');
  }
  return status;
}

function createPasswordFile(password: string): string {
  const dir = dataPath('restic', 'tmp');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `password-${crypto.randomBytes(8).toString('hex')}`);
  fs.writeFileSync(file, password, { mode: 0o600 });
  return file;
}

function dockerResticArgs(repo: ResticRepoConfig, resticArgs: string[], options: {
  passwordFile: string;
  sourcePaths?: string[];
  targetPath?: string;
}): { args: string[]; env: NodeJS.ProcessEnv } {
  const args = ['run', '--rm', '--name', `fnbox-restic-${process.pid}-${crypto.randomBytes(4).toString('hex')}`];
  args.push('-v', `${options.passwordFile}:/tmp/fnbox-restic-password:ro`);
  if (repo.type === 'local') args.push('-v', `${repo.location}:/repo:rw`);
  for (const source of options.sourcePaths ?? []) args.push('-v', `${source}:${source}:ro`);
  if (options.targetPath) args.push('-v', `${options.targetPath}:${options.targetPath}:rw`);
  if (repo.type === 's3' && repo.accessKeyId) {
    args.push('-e', `AWS_ACCESS_KEY_ID=${repo.accessKeyId}`);
    args.push('-e', `AWS_SECRET_ACCESS_KEY=${openSealed(repo.passwordSealed)}`);
  }
  args.push(RESTIC_IMAGE, '--password-file', '/tmp/fnbox-restic-password');
  if (repo.type === 'local') args.push('--repo', '/repo');
  else args.push('--repo', repo.location);
  args.push(...resticArgs);
  return { args, env: {} };
}

async function execRestic(repo: ResticRepoConfig, resticArgs: string[], options: {
  sourcePaths?: string[];
  targetPath?: string;
  timeoutMs?: number;
} = {}): Promise<CommandResult> {
  await ensureResticRuntime();
  const password = openSealed(repo.passwordSealed);
  const passwordFile = createPasswordFile(password);
  try {
    const { args, env } = dockerResticArgs(repo, resticArgs, { passwordFile, ...options });
    const result = await runner('docker', args, { timeoutMs: options.timeoutMs ?? 300_000, env });
    if (result.code !== 0) {
      throw new AppError('FNBOX_EXEC_FAILED', `restic 命令失败：${result.stderr.slice(0, 500) || result.stdout.slice(0, 500)}`, '检查仓库地址、密码、Docker 挂载和网络；密码不会写入日志');
    }
    return result;
  } finally {
    try { fs.rmSync(passwordFile, { force: true }); } catch { /* 临时密码文件清理失败不覆盖主错误 */ }
  }
}

function parseJsonOrJsonl<T>(text: string): T[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed as T[] : [parsed as T];
  } catch {
    return trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      try { return JSON.parse(line) as T; } catch { return null; }
    }).filter((x): x is T => x !== null);
  }
}

function extractSummary(text: string): Record<string, unknown> {
  const rows = parseJsonOrJsonl<Record<string, unknown>>(text);
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.message_type === 'summary' || row.total_bytes_processed !== undefined || row.total_bytes !== undefined || row.files_new !== undefined) return row;
  }
  return rows[rows.length - 1] ?? {};
}

export async function initResticRepo(id: string, actor: string): Promise<SafeResticRepo> {
  const repo = readRepos().find((r) => r.id === id);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', 'restic 仓库不存在');
  const started = Date.now();
  let status: 'success' | 'failed' = 'success';
  let error = '';
  try {
    const result = await execRestic(repo, ['init', '--json'], { timeoutMs: 180_000 });
    if (/already initialized/i.test(`${result.stdout}\n${result.stderr}`)) {
      error = '仓库已初始化，跳过重复 init';
    }
  } catch (err) {
    status = 'failed';
    error = err instanceof Error ? err.message : String(err);
    if (!/already initialized/i.test(error)) throw err;
  } finally {
    const repos = readRepos();
    const current = repos.find((r) => r.id === id);
    if (current) {
      current.lastTestAt = nowIso();
      current.lastTestStatus = status;
      current.lastTestError = error.slice(0, 500);
      current.updatedAt = nowIso();
      writeRepos(repos);
    }
    audit(actor, 'restic.repo.init', id, { name: repo.name, type: repo.type, durationMs: Date.now() - started, result: status, error: error.slice(0, 300) }, { result: status });
  }
  return safeRepo(readRepos().find((r) => r.id === id)!);
}

export async function testResticRepo(id: string, actor: string): Promise<SafeResticRepo> {
  const repo = readRepos().find((r) => r.id === id);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', 'restic 仓库不存在');
  const started = Date.now();
  let status: 'success' | 'failed' = 'success';
  let error = '';
  try {
    await execRestic(repo, ['snapshots', '--no-lock', '--json'], { timeoutMs: 120_000 });
  } catch (err) {
    status = 'failed';
    error = err instanceof Error ? err.message : String(err);
  }
  const repos = readRepos();
  const current = repos.find((r) => r.id === id);
  if (current) {
    current.lastTestAt = nowIso();
    current.lastTestStatus = status;
    current.lastTestError = error.slice(0, 500);
    writeRepos(repos);
  }
  audit(actor, 'restic.repo.test', id, { durationMs: Date.now() - started, result: status, error: error.slice(0, 300) }, { result: status });
  return safeRepo(current!);
}

export interface ResticJobInput {
  repoId: string;
  name: string;
  paths: string[];
  excludes?: string[];
  keepDaily?: number;
  keepWeekly?: number;
  keepMonthly?: number;
  compression?: ResticCompression;
}

function validateJobInput(input: ResticJobInput, existingId?: string): ResticBackupJob {
  const repo = readRepos().find((r) => r.id === input.repoId);
  if (!repo) throw new AppError('FNBOX_BAD_REQUEST', '请选择已配置的 restic 仓库');
  const name = input.name?.trim();
  if (!name) throw new AppError('FNBOX_BAD_REQUEST', '备份任务名称不能为空');
  const paths = [...new Set((input.paths ?? []).map((p) => p.trim()).filter(Boolean))].map((p) => validateHostPath(p, { writable: false }));
  if (!paths.length) throw new AppError('FNBOX_BAD_REQUEST', '至少选择一个备份目录');
  const compression = input.compression ?? 'auto';
  if (!['auto', 'off', 'max'].includes(compression)) throw new AppError('FNBOX_BAD_REQUEST', '压缩策略无效');
  const jobs = readJobs();
  if (jobs.some((j) => j.name === name && j.id !== existingId)) throw new AppError('FNBOX_CONFLICT', '备份任务名称已存在');
  return {
    id: existingId ?? newId('job'),
    repoId: input.repoId,
    name,
    paths,
    excludes: normalizeExcludes(input.excludes),
    keepDaily: validateRetention(input.keepDaily ?? 7, 'keep-daily'),
    keepWeekly: validateRetention(input.keepWeekly ?? 4, 'keep-weekly'),
    keepMonthly: validateRetention(input.keepMonthly ?? 6, 'keep-monthly'),
    compression,
    createdAt: existingId ? jobs.find((j) => j.id === existingId)?.createdAt ?? nowIso() : nowIso(),
    updatedAt: nowIso(),
    lastRunAt: existingId ? jobs.find((j) => j.id === existingId)?.lastRunAt ?? null : null,
  };
}

export function createResticJob(input: ResticJobInput, actor: string): ResticBackupJob {
  const job = validateJobInput(input);
  const jobs = readJobs();
  jobs.push(job);
  writeJobs(jobs);
  audit(actor, 'restic.job.create', job.id, { name: job.name, repoId: job.repoId, paths: job.paths, excludes: job.excludes, retention: { daily: job.keepDaily, weekly: job.keepWeekly, monthly: job.keepMonthly } }, { result: 'success' });
  return job;
}

export function updateResticJob(id: string, input: Partial<ResticJobInput>, actor: string): ResticBackupJob {
  const jobs = readJobs();
  const existing = jobs.find((j) => j.id === id);
  if (!existing) throw new AppError('FNBOX_NOT_FOUND', '备份任务不存在');
  const merged: ResticJobInput = {
    repoId: input.repoId ?? existing.repoId,
    name: input.name ?? existing.name,
    paths: input.paths ?? existing.paths,
    excludes: input.excludes ?? existing.excludes,
    keepDaily: input.keepDaily ?? existing.keepDaily,
    keepWeekly: input.keepWeekly ?? existing.keepWeekly,
    keepMonthly: input.keepMonthly ?? existing.keepMonthly,
    compression: input.compression ?? existing.compression,
  };
  const updated = validateJobInput(merged, id);
  updated.lastRunAt = existing.lastRunAt;
  writeJobs(jobs.map((j) => (j.id === id ? updated : j)));
  audit(actor, 'restic.job.update', id, { name: updated.name, paths: updated.paths, excludes: updated.excludes }, { result: 'success' });
  return updated;
}

export function deleteResticJob(id: string, actor: string): { deleted: string } {
  const jobs = readJobs();
  if (!jobs.some((j) => j.id === id)) throw new AppError('FNBOX_NOT_FOUND', '备份任务不存在');
  writeJobs(jobs.filter((j) => j.id !== id));
  audit(actor, 'restic.job.delete', id, {}, { result: 'success' });
  return { deleted: id };
}

function walkSourceStats(root: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        files += 1;
        try { bytes += fs.statSync(full).size; } catch { /* 竞态删除忽略 */ }
      }
    }
  };
  walk(root);
  return { files, bytes };
}

function buildBackupArgs(job: ResticBackupJob, dryRun: boolean): string[] {
  const args = ['backup', ...job.paths, '--json', '--tag', 'fnbox', '--tag', `job:${job.id}`];
  if (dryRun) args.push('--dry-run');
  if (job.compression !== 'auto') args.push('--compression', job.compression);
  for (const exclude of job.excludes) args.push('--exclude', exclude);
  return args;
}

export async function dryRunResticBackup(jobId: string, actor: string): Promise<ResticDryRunResult> {
  const job = readJobs().find((j) => j.id === jobId);
  if (!job) throw new AppError('FNBOX_NOT_FOUND', '备份任务不存在');
  const repo = readRepos().find((r) => r.id === job.repoId);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', '备份仓库不存在');
  const started = Date.now();
  const command = buildBackupArgs(job, true);
  let output = '';
  let summary: Record<string, unknown> = {};
  let sourceWalkFallback = false;
  try {
    const result = await execRestic(repo, command, { sourcePaths: job.paths, timeoutMs: 180_000 });
    output = result.stdout || result.stderr;
    summary = extractSummary(output);
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    output = err.message;
    sourceWalkFallback = true;
  }
  let fileCount = Number(summary.files_new ?? 0) + Number(summary.files_changed ?? 0);
  let totalBytes = Number(summary.total_bytes_processed ?? summary.total_bytes ?? 0);
  if (!fileCount || !totalBytes || sourceWalkFallback) {
    const stats = job.paths.reduce((acc, root) => {
      const s = walkSourceStats(root);
      return { files: acc.files + s.files, bytes: acc.bytes + s.bytes };
    }, { files: 0, bytes: 0 });
    if (!fileCount) fileCount = stats.files;
    if (!totalBytes) totalBytes = stats.bytes;
    sourceWalkFallback = true;
  }
  const result: ResticDryRunResult = {
    repoId: repo.id,
    jobId: job.id,
    paths: job.paths,
    excludes: job.excludes,
    fileCount,
    totalBytes,
    durationMs: Date.now() - started,
    command: ['docker', 'run', RESTIC_IMAGE, ...command],
    output: output.slice(-4000),
    sourceWalkFallback,
  };
  audit(actor, 'restic.backup.dry-run', job.id, { repoId: repo.id, fileCount, totalBytes, durationMs: result.durationMs, fallback: sourceWalkFallback }, { result: 'success' });
  return result;
}

function parseBackupSummary(text: string): { snapshotId: string; shortId: string; filesNew: number; filesChanged: number; totalBytes: number } {
  const summary = extractSummary(text);
  const snapshotId = String(summary.snapshot_id ?? summary.snapshot ?? '');
  return {
    snapshotId,
    shortId: String(summary.short_id ?? snapshotId.slice(0, 8)),
    filesNew: Number(summary.files_new ?? 0),
    filesChanged: Number(summary.files_changed ?? 0),
    totalBytes: Number(summary.total_bytes_processed ?? summary.total_bytes ?? 0),
  };
}

export async function runResticBackup(jobId: string, actor: string): Promise<ResticBackupResult> {
  const job = readJobs().find((j) => j.id === jobId);
  if (!job) throw new AppError('FNBOX_NOT_FOUND', '备份任务不存在');
  const repo = readRepos().find((r) => r.id === job.repoId);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', '备份仓库不存在');
  const started = Date.now();
  const command = buildBackupArgs(job, false);
  const result = await execRestic(repo, command, { sourcePaths: job.paths, timeoutMs: 3_600_000 });
  const parsed = parseBackupSummary(result.stdout || result.stderr);
  let retention: unknown;
  if (job.keepDaily || job.keepWeekly || job.keepMonthly) {
    const forgetArgs = ['forget', '--json'];
    if (job.keepDaily) forgetArgs.push('--keep-daily', String(job.keepDaily));
    if (job.keepWeekly) forgetArgs.push('--keep-weekly', String(job.keepWeekly));
    if (job.keepMonthly) forgetArgs.push('--keep-monthly', String(job.keepMonthly));
    forgetArgs.push('--prune');
    const forget = await execRestic(repo, forgetArgs, { timeoutMs: 3_600_000 });
    retention = { output: (forget.stdout || forget.stderr).slice(-2000) };
  }
  const durationMs = Date.now() - started;
  const backup: ResticBackupResult = {
    repoId: repo.id,
    jobId: job.id,
    snapshotId: parsed.snapshotId,
    shortId: parsed.shortId,
    filesNew: parsed.filesNew,
    filesChanged: parsed.filesChanged,
    totalBytesProcessed: parsed.totalBytes,
    durationMs,
    retention,
    output: (result.stdout || result.stderr).slice(-4000),
  };
  const jobs = readJobs();
  const current = jobs.find((j) => j.id === job.id);
  if (current) { current.lastRunAt = nowIso(); writeJobs(jobs); }
  const runs = readRuns();
  runs.push({ id: newId('run'), at: nowIso(), actor, type: 'backup', result: 'success', ...backup });
  writeRuns(runs);
  audit(actor, 'restic.backup', job.id, { repoId: repo.id, snapshotId: backup.snapshotId, shortId: backup.shortId, filesNew: backup.filesNew, filesChanged: backup.filesChanged, totalBytes: backup.totalBytesProcessed, durationMs, result: 'success' }, { result: 'success' });
  return backup;
}

export async function unlockResticRepo(repoId: string, actor: string): Promise<{ repoId: string; output: string; durationMs: number }> {
  const repo = readRepos().find((r) => r.id === repoId);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', '备份仓库不存在');
  const started = Date.now();
  const result = await execRestic(repo, ['unlock', '--remove-all'], { timeoutMs: 180_000 });
  const output = (result.stdout || result.stderr).slice(-2000);
  audit(actor, 'restic.repo.unlock', repoId, { durationMs: Date.now() - started, output: output.slice(0, 300) }, { result: 'success' });
  return { repoId, output, durationMs: Date.now() - started };
}

export async function listResticSnapshotsForRepo(repo: ResticRepoConfig): Promise<ResticSnapshot[]> {
  const result = await execRestic(repo, ['snapshots', '--no-lock', '--json'], { timeoutMs: 180_000 });
  const rows = parseJsonOrJsonl<Record<string, unknown>>(result.stdout || result.stderr);
  const snapshots: ResticSnapshot[] = rows.map((row) => ({
    id: String(row.id ?? ''),
    shortId: String(row.short_id ?? String(row.id ?? '').slice(0, 8)),
    time: String(row.time ?? ''),
    hostname: String(row.hostname ?? ''),
    paths: Array.isArray(row.paths) ? row.paths.map(String) : [],
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    size: typeof row.size === 'number' ? row.size : null,
    files: typeof row.files === 'number' ? row.files : null,
  })).filter((s) => s.id);
  await Promise.all(snapshots.slice(0, 50).map(async (snapshot) => {
    try {
      const stats = await execRestic(repo, ['stats', snapshot.id, '--no-lock', '--json'], { timeoutMs: 60_000 });
      const parsed = parseJsonOrJsonl<Record<string, unknown>>(stats.stdout || stats.stderr)[0];
      if (parsed) {
        snapshot.size = Number(parsed.total_size ?? snapshot.size ?? 0) || snapshot.size;
        snapshot.files = Number(parsed.total_file_count ?? snapshot.files ?? 0) || snapshot.files;
      }
    } catch { /* 单快照统计失败不阻断列表 */ }
  }));
  return snapshots.sort((a, b) => b.time.localeCompare(a.time));
}

export async function listResticSnapshots(repoId: string): Promise<ResticSnapshot[]> {
  const repo = readRepos().find((r) => r.id === repoId);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', '备份仓库不存在');
  return listResticSnapshotsForRepo(repo);
}

export interface ResticTreeNode {
  name: string;
  path: string;
  type: string;
  size: number;
  mtime: string;
}

export async function listResticSnapshotTree(repoId: string, snapshotId: string, subPath = ''): Promise<ResticTreeNode[]> {
  const repo = readRepos().find((r) => r.id === repoId);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', '备份仓库不存在');
  if (!/^[a-f0-9]{8,64}$/i.test(snapshotId)) throw new AppError('FNBOX_BAD_REQUEST', '快照 ID 无效');
  const args = ['ls', snapshotId, '--no-lock', '--json'];
  if (subPath) args.push(subPath);
  const result = await execRestic(repo, args, { timeoutMs: 180_000 });
  const rows = parseJsonOrJsonl<Record<string, unknown>>(result.stdout || result.stderr);
  return rows.map((row) => ({
    name: String(row.name ?? path.basename(String(row.path ?? ''))),
    path: String(row.path ?? ''),
    type: String(row.type ?? 'file'),
    size: Number(row.size ?? 0),
    mtime: String(row.mtime ?? ''),
  })).filter((node) => node.path).sort((a, b) => a.path.localeCompare(b.path));
}

export async function deleteResticSnapshot(repoId: string, snapshotId: string, confirm: string, actor: string): Promise<{ deleted: string; snapshots: ResticSnapshot[]; repoBytes: number }> {
  if (confirm !== 'DELETE') throw new AppError('FNBOX_PRECONDITION', '删除快照必须输入确认词 DELETE');
  const repo = readRepos().find((r) => r.id === repoId);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', '备份仓库不存在');
  if (!/^[a-f0-9]{8,64}$/i.test(snapshotId)) throw new AppError('FNBOX_BAD_REQUEST', '快照 ID 无效');
  const started = Date.now();
  await execRestic(repo, ['forget', snapshotId, '--prune', '--json'], { timeoutMs: 1_800_000 });
  const snapshots = await listResticSnapshots(repoId);
  let repoBytes = 0;
  if (repo.type === 'local') {
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) { try { repoBytes += fs.statSync(full).size; } catch { /* ignore */ } }
      }
    };
    try { walk(repo.location); } catch { repoBytes = 0; }
  }
  audit(actor, 'restic.snapshot.delete', snapshotId, { repoId, durationMs: Date.now() - started, repoBytes, result: 'success' }, { result: 'success' });
  return { deleted: snapshotId, snapshots, repoBytes };
}

function sha256File(file: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

function walkFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  walk(root);
  return out.sort();
}

export interface ResticRestoreInput {
  repoId: string;
  snapshotId: string;
  mode?: ResticRestoreMode;
  targetPath?: string;
  confirm?: string;
  overwriteOriginal?: boolean;
  sourcePaths?: string[];
}

export async function restoreResticSnapshot(input: ResticRestoreInput, actor: string): Promise<ResticRestoreResult> {
  const repo = readRepos().find((r) => r.id === input.repoId);
  if (!repo) throw new AppError('FNBOX_NOT_FOUND', '备份仓库不存在');
  if (!/^[a-f0-9]{8,64}$/i.test(input.snapshotId)) throw new AppError('FNBOX_BAD_REQUEST', '快照 ID 无效');
  const mode: ResticRestoreMode = input.mode === 'original' ? 'original' : 'temp';
  let targetDir: string;
  if (mode === 'temp') {
    targetDir = dataPath('restic', 'restore', `${input.snapshotId.slice(0, 8)}-${Date.now()}`);
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  } else {
    if (input.confirm !== 'RESTORE') throw new AppError('FNBOX_PRECONDITION', '恢复到原路径必须输入确认词 RESTORE');
    if (!input.overwriteOriginal) throw new AppError('FNBOX_PRECONDITION', '恢复原路径必须显式确认覆盖原文件');
    if (!input.targetPath) throw new AppError('FNBOX_BAD_REQUEST', '恢复到原路径必须指定目标目录');
    targetDir = validateHostPath(input.targetPath, { writable: true });
  }
  const started = Date.now();
  const result = await execRestic(repo, ['restore', input.snapshotId, '--target', targetDir, '--json'], { sourcePaths: input.sourcePaths ?? [], targetPath: targetDir, timeoutMs: 3_600_000 });
  const restoredFiles = walkFiles(targetDir);
  const totalBytes = restoredFiles.reduce((sum, file) => sum + fs.statSync(file).size, 0);
  const sourcePaths = input.sourcePaths ?? [];
  const sampleSize = restoredFiles.length ? Math.max(1, Math.ceil(restoredFiles.length * 0.01)) : 0;
  const selected = restoredFiles.length ? Array.from({ length: sampleSize }, (_, i) => restoredFiles[Math.min(restoredFiles.length - 1, Math.floor(i * restoredFiles.length / sampleSize))]!) : [];
  let matched = 0;
  const mismatches: string[] = [];
  for (const restoredFile of selected) {
    const relToTarget = path.relative(targetDir, restoredFile);
    let sourceFile: string | null = null;
    for (const sourceRoot of sourcePaths) {
      const rootRel = path.relative('/', sourceRoot).replace(/^[/\\]+/, '');
      if (relToTarget === rootRel || relToTarget.startsWith(`${rootRel}${path.sep}`)) {
        const sourceRel = path.relative(sourceRoot, path.join('/', relToTarget));
        const candidate = path.join(sourceRoot, sourceRel);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) { sourceFile = candidate; break; }
      }
    }
    if (!sourceFile) { mismatches.push(`${relToTarget}: 未找到源文件`); continue; }
    if (sha256File(restoredFile) === sha256File(sourceFile)) matched += 1;
    else mismatches.push(`${relToTarget}: sha256 不一致`);
  }
  const verified = restoredFiles.length > 0 && mismatches.length === 0 && (sourcePaths.length === 0 || matched === selected.length);
  const restore: ResticRestoreResult = {
    repoId: repo.id,
    snapshotId: input.snapshotId,
    mode,
    restoreDir: targetDir,
    fileCount: restoredFiles.length,
    totalBytes,
    sampled: selected.length,
    matched,
    mismatches: mismatches.slice(0, 50),
    durationMs: Date.now() - started,
    verified,
    reason: sourcePaths.length === 0 ? '未提供源路径，仅完成恢复文件计数；未执行源文件 sha256 比对' : undefined,
    output: (result.stdout || result.stderr).slice(-4000),
  };
  const restores = readRestores();
  restores.push({ id: newId('restore'), at: nowIso(), actor, ...restore });
  writeRestores(restores);
  audit(actor, 'restic.restore', input.snapshotId, { repoId: repo.id, mode, restoreDir: targetDir, fileCount: restore.fileCount, totalBytes, sampled: restore.sampled, matched, durationMs: restore.durationMs, verified, result: verified ? 'success' : 'warning' }, { result: verified ? 'success' : 'warning' });
  return restore;
}

function redactBackrestConfig(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactBackrestConfig);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (/password|secret|token|api[_-]?key|access[_-]?key/i.test(key)) out[key] = '••••••••';
      else out[key] = redactBackrestConfig(item);
    }
    return out;
  }
  return value;
}

function extractBackrestConfigPath(processes: string[]): string | undefined {
  const envPath = process.env.FNBOX_BACKREST_CONFIG || process.env.BACKREST_CONFIG;
  if (envPath && fs.existsSync(envPath)) return envPath;
  for (const line of processes) {
    const match = line.match(/--config(?:=|\s+)([^\s]+)/);
    if (match?.[1] && fs.existsSync(match[1])) return match[1];
  }
  const homeConfig = path.join(process.env.HOME ?? '/root', '.config', 'backrest', 'config.json');
  return fs.existsSync(homeConfig) ? homeConfig : undefined;
}

async function readBackrestRepoSnapshots(repo: Record<string, unknown>): Promise<ResticSnapshot[]> {
  const uri = String(repo.uri ?? repo.location ?? '');
  const password = String(repo.password ?? '');
  if (!uri || !password || !path.isAbsolute(uri)) return [];
  const tempRepo: ResticRepoConfig = {
    id: 'backrest-readonly',
    name: String(repo.name ?? 'backrest'),
    type: 'local',
    location: uri,
    passwordSealed: seal(password),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  return listResticSnapshotsForRepo(tempRepo);
}

export async function detectBackrest(): Promise<BackrestStatus> {
  const started = Date.now();
  let processes: string[] = [];
  try {
    const result = await runner('pgrep', ['-af', 'backrest'], { timeoutMs: 8_000 });
    if (result.code === 0) processes = result.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  } catch { /* pgrep 不可用时按未运行处理 */ }
  const configPath = extractBackrestConfigPath(processes);
  let config: unknown;
  const repos: BackrestRepoView[] = [];
  if (configPath) {
    const raw = readJson<unknown>(configPath, null);
    config = redactBackrestConfig(raw);
    const rawRepos = (raw as { repos?: unknown[]; repositories?: unknown[] })?.repos ?? (raw as { repositories?: unknown[] })?.repositories ?? [];
    for (const item of Array.isArray(rawRepos) ? rawRepos : []) {
      const repo = item as Record<string, unknown>;
      const view: BackrestRepoView = {
        id: String(repo.id ?? repo.name ?? newId('br')),
        name: String(repo.name ?? repo.id ?? '未命名仓库'),
        uri: String(repo.uri ?? repo.location ?? ''),
        type: String(repo.type ?? 'unknown'),
        snapshots: [],
      };
      try { view.snapshots = await readBackrestRepoSnapshots(repo); }
      catch (err) { view.error = err instanceof Error ? err.message.slice(0, 300) : '只读快照读取失败'; }
      repos.push(view);
    }
  }
  return {
    running: processes.length > 0,
    detectedAt: nowIso(),
    processes: processes.slice(0, 20),
    configPath,
    config,
    repos,
    readOnly: true,
    note: 'fnbox 仅只读检测 backrest 进程、配置与本地仓库快照；不会写入 backrest 数据库、配置或调度计划。',
  };
}
