import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseDocument } from 'yaml';
import { AppError } from '../core/errors.js';
import { audit, dataPath } from '../core/store.js';
import { execute as nativeExecute } from '../adapters/native.js';

export interface ComposeProjectRef {
  name: string;
  file: string;
  folder: string;
  raw?: Record<string, unknown>;
}

export interface ComposeFileResult {
  project: string;
  file: string;
  folder: string;
  content: string;
  source: 'local' | 'native';
  bytes: number;
  updatedAt: string | null;
}

export interface ComposeUpgradeStep {
  action: string;
  ok: boolean;
  ms: number;
  result: unknown;
}

export interface ComposeUpgradeResult {
  project: string;
  file: string;
  steps: ComposeUpgradeStep[];
  status: string;
}

const MAX_COMPOSE_BYTES = 256 * 1024;
const PROJECT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const execFileAsync = promisify(execFile);
let dockerComposeAvailableCache: boolean | null = null;

export function buildComposeUpArgs(project: string, composeFile: string, projectDirectory: string): string[] {
  return [
    'compose', '-p', project,
    '--project-directory', projectDirectory,
    '-f', composeFile,
    'up', '-d', '--build'
  ];
}

async function dockerComposeAvailable(): Promise<boolean> {
  if (dockerComposeAvailableCache !== null) return dockerComposeAvailableCache;
  try {
    await execFileAsync('docker', ['compose', 'version'], { timeout: 8000, maxBuffer: 1024 * 1024 });
    dockerComposeAvailableCache = true;
  } catch {
    dockerComposeAvailableCache = false;
  }
  return dockerComposeAvailableCache;
}

function tailOutput(value: string, max = 12_000): string {
  const text = String(value ?? '').trim();
  return text.length > max ? text.slice(-max) : text;
}

export function normalizeComposeProjectName(input: unknown): string {
  const name = String(input ?? '').trim();
  if (!PROJECT_RE.test(name)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'Compose 项目名不合法', '只允许字母、数字、点、下划线和短横线，长度 1-64');
  }
  return name;
}

export function normalizeComposePath(input: unknown): string {
  const raw = String(input ?? '').trim();
  if (!raw || raw.length > 4096 || /[\u0000-\u001f]/.test(raw)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'Compose 文件路径不合法', '填写 /vol1 下的绝对路径');
  }
  const resolved = path.resolve('/', raw);
  if (!/^\/vol\d+(?:\/|$)/.test(resolved)) {
    throw new AppError('FNBOX_BAD_REQUEST', '只允许编辑 /vol 存储卷内的 Compose 文件', '不要编辑系统目录或宿主敏感文件');
  }
  if (!/\.(ya?ml)$/i.test(resolved)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'Compose 文件必须是 .yml 或 .yaml', '选择项目中的 docker-compose.yml');
  }
  return resolved;
}

export function validateComposeYaml(content: string): { services: number; warnings: string[] } {
  if (!content.trim()) throw new AppError('FNBOX_BAD_REQUEST', 'Compose 内容为空', '填写 YAML 后再保存');
  if (Buffer.byteLength(content, 'utf8') > MAX_COMPOSE_BYTES) {
    throw new AppError('FNBOX_BAD_REQUEST', 'Compose 文件超过 256KB', '请拆分服务或精简配置');
  }
  const doc = parseDocument(content, { prettyErrors: true, strict: true });
  if (doc.errors.length) {
    const first = doc.errors[0];
    throw new AppError('FNBOX_BAD_REQUEST', `YAML 语法错误：${first?.message ?? '格式不正确'}`, '修正缩进、引号或冒号后再保存');
  }
  const value = doc.toJS() as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'Compose 根节点必须是 YAML 对象', '通常以 services: 开头');
  }
  const record = value as Record<string, unknown>;
  const services = record.services && typeof record.services === 'object' && !Array.isArray(record.services)
    ? Object.keys(record.services as Record<string, unknown>).length
    : 0;
  const warnings: string[] = [];
  if (!services) warnings.push('未发现 services 节点；文件可保存，但不会启动业务服务。');
  return { services, warnings };
}

function normalizeConfigFile(value: unknown, folder: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const resolved = path.resolve('/', raw);
  if (/^\/vol\d+(?:\/|$)/.test(resolved) && /\.(ya?ml)$/i.test(resolved)) return resolved;
  const dir = String(folder ?? '').trim();
  if (dir) {
    const folderResolved = path.resolve('/', dir);
    if (/^\/vol\d+(?:\/|$)/.test(folderResolved)) {
      return path.join(folderResolved, path.basename(raw));
    }
  }
  return '';
}

export async function listComposeProjects(uid: string, actor: string): Promise<Array<Record<string, unknown>>> {
  const result = await nativeExecute(uid, 'docker.compose.list', {}, actor);
  const list = result.result;
  return Array.isArray(list) ? list.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')) : [];
}

export async function findComposeProject(uid: string, projectInput: unknown, explicitFile?: unknown, actor = 'system'): Promise<ComposeProjectRef> {
  const name = normalizeComposeProjectName(projectInput);
  if (explicitFile) {
    const file = normalizeComposePath(explicitFile);
    return { name, file, folder: path.dirname(file) };
  }
  const projects = await listComposeProjects(uid, actor);
  const row = projects.find((item) => String(item.Name ?? item.name ?? '') === name);
  if (!row) throw new AppError('FNBOX_NOT_FOUND', `未找到 Compose 项目：${name}`, '先在 Docker 页刷新项目列表');
  const file = normalizeConfigFile(row.ConfigFiles ?? row.configFiles, row.Folder ?? row.folder);
  if (!file) throw new AppError('FNBOX_NOT_FOUND', `项目 ${name} 缺少可编辑的 Compose 文件路径`, '可在编辑框中手动指定 docker-compose.yml 路径');
  return { name, file, folder: path.dirname(file), raw: row };
}

function deepFindString(value: unknown, keys: string[], depth = 0): string {
  if (!value || typeof value !== 'object' || depth > 5) return '';
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = deepFindString(item, keys, depth + 1);
      if (found) return found;
    }
    return '';
  }
  const record = value as Record<string, unknown>;
  for (const key of keys) {
    const candidate = record[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  for (const key of Object.keys(record)) {
    const found = deepFindString(record[key], keys, depth + 1);
    if (found) return found;
  }
  return '';
}

async function readViaNativeFileBridge(uid: string, file: string, actor: string): Promise<string> {
  const result = await nativeExecute(uid, 'files.download-url', { path: file }, actor);
  const direct = deepFindString(result.result, ['content', 'data', 'text', 'fileContent']);
  if (direct && !/^https?:\/\//i.test(direct)) return direct;
  const url = deepFindString(result.result, ['url', 'downloadUrl', 'download_url', 'link', 'href']);
  if (!url) throw new AppError('FNBOX_CAPABILITY', '官方文件桥未返回下载地址', '检查飞牛文件读取授权与 trim.file.read 权限');
  const absolute = url.startsWith('http://') || url.startsWith('https://') ? url : new URL(url, 'https://localhost').href;
  const response = await fetch(absolute, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new AppError('FNBOX_CAPABILITY', `官方文件下载失败：HTTP ${response.status}`, '重新授权文件读取权限后重试');
  return await response.text();
}

export async function readComposeFile(uid: string, projectInput: unknown, explicitFile: unknown, actor: string): Promise<ComposeFileResult> {
  const ref = await findComposeProject(uid, projectInput, explicitFile, actor);
  try {
    const content = await fs.promises.readFile(ref.file, 'utf8');
    const stat = await fs.promises.stat(ref.file);
    return { project: ref.name, file: ref.file, folder: ref.folder, content, source: 'local', bytes: Buffer.byteLength(content, 'utf8'), updatedAt: stat.mtime.toISOString() };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EACCES' && code !== 'EPERM' && code !== 'ENOENT') {
      throw new AppError('FNBOX_CAPABILITY', `读取 Compose 文件失败：${error instanceof Error ? error.message : String(error)}`, '检查文件权限或官方文件桥');
    }
  }
  const content = await readViaNativeFileBridge(uid, ref.file, actor);
  return { project: ref.name, file: ref.file, folder: ref.folder, content, source: 'native', bytes: Buffer.byteLength(content, 'utf8'), updatedAt: null };
}

async function uploadViaNativeBridge(uid: string, file: string, content: string, actor: string): Promise<void> {
  const tmpDir = dataPath('compose-tmp');
  fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
  const tmpFile = path.join(tmpDir, `${Date.now()}-${path.basename(file)}`);
  fs.writeFileSync(tmpFile, content, { mode: 0o600 });
  try {
    await nativeExecute(uid, 'files.upload', { remoteDir: path.dirname(file), localFile: tmpFile, overwrite: true }, actor);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

export async function saveComposeFile(uid: string, projectInput: unknown, explicitFile: unknown, contentInput: unknown, actor: string): Promise<ComposeFileResult & { backup: string | null; warnings: string[] }> {
  const content = String(contentInput ?? '');
  const validation = validateComposeYaml(content);
  const ref = await findComposeProject(uid, projectInput, explicitFile, actor);

  let previous: string | null = null;
  try {
    previous = (await readComposeFile(uid, ref.name, ref.file, actor)).content;
  } catch { previous = null; }

  let backup: string | null = null;
  if (previous !== null) {
    const backupDir = dataPath('compose-backups', ref.name);
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backup = path.join(backupDir, `${stamp}-${path.basename(ref.file)}`);
    fs.writeFileSync(backup, previous, { mode: 0o600 });
  }

  let source: 'local' | 'native' = 'local';
  try {
    fs.mkdirSync(path.dirname(ref.file), { recursive: true });
    await fs.promises.writeFile(ref.file, content, { mode: 0o644 });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!['EACCES', 'EPERM', 'EROFS', 'ENOENT'].includes(code ?? '')) {
      throw new AppError('FNBOX_CAPABILITY', `写入 Compose 文件失败：${error instanceof Error ? error.message : String(error)}`, '检查目录权限或使用官方文件桥');
    }
    source = 'native';
    await uploadViaNativeBridge(uid, ref.file, content, actor);
  }

  const after = await readComposeFile(uid, ref.name, ref.file, actor);
  if (after.content.replace(/\r\n/g, '\n') !== content.replace(/\r\n/g, '\n')) {
    throw new AppError('FNBOX_CAPABILITY', '文件已提交但回读内容不一致', '请检查官方文件桥或文件编码');
  }
  audit(actor, 'docker.compose.file.save', ref.name, { file: ref.file, source, bytes: Buffer.byteLength(content, 'utf8'), backup });
  return { ...after, source, backup, warnings: validation.warnings };
}

async function upgradeViaDockerCli(uid: string, ref: ComposeProjectRef, actor: string): Promise<ComposeUpgradeResult> {
  const fileResult = await readComposeFile(uid, ref.name, ref.file, actor);
  let composeFile = ref.file;
  let tempFile = '';
  if (fileResult.source === 'native') {
    const tmpDir = dataPath('compose-tmp');
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
    tempFile = path.join(tmpDir, `${Date.now()}-${path.basename(ref.file)}`);
    fs.writeFileSync(tempFile, fileResult.content, { mode: 0o600 });
    composeFile = tempFile;
  }

  const started = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync('docker', buildComposeUpArgs(ref.name, composeFile, ref.folder), {
      timeout: 300_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true
    });
    const step: ComposeUpgradeStep = {
      action: 'docker.compose.up',
      ok: true,
      ms: Date.now() - started,
      result: { stdout: tailOutput(stdout), stderr: tailOutput(stderr) }
    };
    audit(actor, 'docker.compose.upgrade', ref.name, { file: ref.file, engine: 'docker-cli', actions: [step.action] });
    return { project: ref.name, file: ref.file, steps: [step], status: 'applied' };
  } catch (error) {
    const execError = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    const detail = tailOutput(execError.stderr || execError.stdout || execError.message);
    throw new AppError('FNBOX_CAPABILITY', `Docker Compose 升级失败：${detail || 'docker compose up 执行失败'}`, '检查 YAML、构建上下文、端口占用和容器日志');
  } finally {
    if (tempFile) fs.rmSync(tempFile, { force: true });
  }
}

async function upgradeViaNative(uid: string, ref: ComposeProjectRef, options: { build?: boolean; restart?: boolean }, actor: string): Promise<ComposeUpgradeResult> {
  const steps: ComposeUpgradeStep[] = [];
  if (options.build !== false) {
    const started = Date.now();
    const build = await nativeExecute(uid, 'docker.compose.build', { project: ref.name }, actor);
    steps.push({ action: 'build', ok: true, ms: Date.now() - started, result: build.result });
  }
  const projects = await listComposeProjects(uid, actor);
  const row = projects.find((item) => String(item.Name ?? item.name ?? '') === ref.name);
  const rawStatus = String(row?.Status ?? '').toLowerCase();
  const running = ['ready', 'running'].includes(rawStatus);
  const action = options.restart === false && !running ? 'docker.compose.start' : running ? 'docker.compose.restart' : 'docker.compose.start';
  const started = Date.now();
  const run = await nativeExecute(uid, action, { project: ref.name }, actor);
  steps.push({ action, ok: true, ms: Date.now() - started, result: run.result });
  audit(actor, 'docker.compose.upgrade', ref.name, { file: ref.file, engine: 'native', actions: steps.map((step) => step.action) });
  return { project: ref.name, file: ref.file, steps, status: rawStatus || 'unknown' };
}

export async function upgradeComposeProject(
  uid: string,
  projectInput: unknown,
  explicitFile: unknown,
  options: { build?: boolean; restart?: boolean; engine?: 'auto' | 'native' | 'docker-cli' },
  actor: string
): Promise<ComposeUpgradeResult> {
  const ref = await findComposeProject(uid, projectInput, explicitFile, actor);
  const engine = options.engine ?? 'auto';
  if (engine === 'native') return upgradeViaNative(uid, ref, options, actor);
  if (await dockerComposeAvailable()) return upgradeViaDockerCli(uid, ref, actor);
  if (engine === 'docker-cli') {
    throw new AppError('FNBOX_CAPABILITY', '未找到可用的 docker compose CLI', '确认 Docker Compose 插件已安装，或改用飞牛原生引擎');
  }
  return upgradeViaNative(uid, ref, options, actor);
}
