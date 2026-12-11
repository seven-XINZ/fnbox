import http from 'node:http';
import type net from 'node:net';
import { DOCKER_SOCKET } from '../config.js';
import { AppError } from '../core/errors.js';

function req<T>(method: string, path: string, body?: unknown, timeout = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({
      socketPath: DOCKER_SOCKET, path, method, timeout,
      headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {},
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => {
        if (!res.statusCode || res.statusCode >= 400) {
          reject(new AppError('FNBOX_CAPABILITY', `Docker API ${res.statusCode}: ${text.slice(0, 200)}`, '检查 docker.sock 权限与容器引擎状态'));
          return;
        }
        try { resolve((text ? JSON.parse(text) : {}) as T); }
        catch { resolve({ raw: text } as T); }
      });
    });
    r.on('timeout', () => r.destroy(new AppError('FNBOX_CAPABILITY', 'Docker API 超时', 'Docker 引擎可能繁忙')));
    r.on('error', (e) => reject(new AppError('FNBOX_CAPABILITY', `Docker 不可达：${e.message}`, '当前应用用户可能无 docker.sock 权限')));
    if (payload) r.write(payload);
    r.end();
  });
}

function reqRaw(method: string, path: string, timeout = 12_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const r = http.request({ socketPath: DOCKER_SOCKET, path, method, timeout, headers: { accept: 'application/vnd.docker.raw-stream' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (!res.statusCode || res.statusCode >= 400) {
          reject(new AppError('FNBOX_CAPABILITY', `Docker API ${res.statusCode}: ${buf.toString('utf8').slice(0, 200)}`, '检查 docker.sock 权限与容器引擎状态'));
          return;
        }
        resolve(buf);
      });
    });
    r.on('timeout', () => r.destroy(new AppError('FNBOX_CAPABILITY', 'Docker 日志读取超时', '缩小日志条数后重试')));
    r.on('error', (e) => reject(new AppError('FNBOX_CAPABILITY', `Docker 不可达：${e.message}`, '当前应用用户可能无 docker.sock 权限')));
    r.end();
  });
}

export type DockerExecResult = { output: string; exitCode: number };

function octal(value: number, width: number): string {
  return `${Math.max(0, Math.floor(value)).toString(8).padStart(width - 1, '0')}\0`;
}

function tarHeader(name: string, size: number): Buffer {
  if (Buffer.byteLength(name) > 100) throw new AppError('FNBOX_BAD_REQUEST', '容器内文件名过长', '缩短文件名');
  const h = Buffer.alloc(512, 0);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100, 8, 'ascii');
  h.write('0000000\0', 108, 8, 'ascii');
  h.write('0000000\0', 116, 8, 'ascii');
  h.write(octal(size, 12), 124, 12, 'ascii');
  h.write(octal(Date.now() / 1000, 12), 136, 12, 'ascii');
  h.fill(0x20, 148, 156);
  h.write('0', 156, 1, 'ascii');
  h.write('ustar\0', 257, 6, 'ascii');
  h.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return h;
}

function tarOne(name: string, content: Buffer): Buffer {
  const body = Buffer.concat([tarHeader(name, content.length), content, Buffer.alloc((512 - (content.length % 512 || 512)) % 512, 0)]);
  return body;
}

/** 通过 Docker archive API 把单个文件放进容器目录，内容不经过 shell，避免引号与注入问题。 */
export async function putArchive(id: string, dir: string, files: Array<{ name: string; content: Buffer }>): Promise<void> {
  const archive = Buffer.concat([...files.map((f) => tarOne(f.name, f.content)), Buffer.alloc(1024, 0)]);
  await new Promise<void>((resolve, reject) => {
    const r = http.request({
      socketPath: DOCKER_SOCKET,
      path: `/containers/${encodeURIComponent(id)}/archive?path=${encodeURIComponent(dir)}`,
      method: 'PUT', timeout: 20_000,
      headers: { 'content-type': 'application/x-tar', 'content-length': archive.length },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        if (!res.statusCode || res.statusCode >= 400) {
          reject(new AppError('FNBOX_CAPABILITY', `Docker 写入失败 ${res.statusCode}: ${Buffer.concat(chunks).toString('utf8').slice(0, 200)}`, '检查容器目录写权限'));
          return;
        }
        resolve();
      });
    });
    r.on('timeout', () => r.destroy(new AppError('FNBOX_CAPABILITY', 'Docker 写入超时', '配置可能过大')));
    r.on('error', (e) => reject(new AppError('FNBOX_CAPABILITY', `Docker 写入不可达：${e.message}`, '检查 docker.sock 权限')));
    r.end(archive);
  });
}

/** 在容器内执行固定命令并回收 stdout/stderr。只接受调用方构造的静态命令，不拼接用户输入。 */
export async function execContainer(id: string, cmd: string[], timeout = 15_000): Promise<DockerExecResult> {
  const created = await req<{ Id?: string }>('POST', `/containers/${encodeURIComponent(id)}/exec`, {
    AttachStdout: true, AttachStderr: true, Cmd: cmd, Tty: false,
  }, 8_000);
  if (!created.Id) throw new AppError('FNBOX_CAPABILITY', 'Docker exec 未返回执行 ID', '检查容器是否运行');
  const payload = Buffer.from(JSON.stringify({ Detach: false, Tty: false }));
  const buf = await new Promise<Buffer>((resolve, reject) => {
    const r = http.request({
      socketPath: DOCKER_SOCKET, path: `/exec/${encodeURIComponent(created.Id!)}/start`, method: 'POST', timeout,
      headers: { 'content-type': 'application/json', 'content-length': payload.length, accept: 'application/vnd.docker.raw-stream' },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        if (!res.statusCode || res.statusCode >= 400) { reject(new AppError('FNBOX_CAPABILITY', `Docker exec ${res.statusCode}`, '容器可能已停止')); return; }
        resolve(Buffer.concat(chunks));
      });
    });
    r.on('timeout', () => r.destroy(new AppError('FNBOX_CAPABILITY', 'Docker exec 超时', '命令执行过久，缩小操作范围')));
    r.on('error', (e) => reject(new AppError('FNBOX_CAPABILITY', `Docker exec 失败：${e.message}`, '检查 docker.sock 权限')));
    r.write(payload); r.end();
  });
  const info = await req<{ ExitCode?: number | null }>('GET', `/exec/${encodeURIComponent(created.Id)}/json`, undefined, 5_000).catch(() => ({ ExitCode: null }));
  return { output: decodeDockerLogs(buf), exitCode: typeof info.ExitCode === 'number' ? info.ExitCode : -1 };
}

export interface DockerExecCreateOptions {
  cmd?: string[];
  tty?: boolean;
  cols?: number;
  rows?: number;
}

export async function createExec(id: string, options: DockerExecCreateOptions = {}): Promise<{ Id: string }> {
  const cmd = options.cmd?.length ? options.cmd : ['/bin/sh'];
  const tty = options.tty ?? true;
  const body: Record<string, unknown> = {
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    Tty: tty,
    Cmd: cmd,
    Env: [],
    WorkingDir: '',
  };
  if (options.cols && options.rows) body.ConsoleSize = [options.rows, options.cols];
  return req<{ Id?: string }>('POST', `/containers/${encodeURIComponent(id)}/exec`, body, 8_000).then((created) => {
    if (!created.Id) throw new AppError('FNBOX_CAPABILITY', 'Docker exec 未返回执行 ID', '检查容器是否运行');
    return { Id: created.Id };
  });
}

export function startExecHijack(execId: string, tty = true): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify({ Detach: false, Tty: tty }));
    const request = http.request({
      socketPath: DOCKER_SOCKET,
      path: `/exec/${encodeURIComponent(execId)}/start`,
      method: 'POST',
      timeout: 15_000,
      headers: {
        'content-type': 'application/json',
        'content-length': payload.length,
        connection: 'upgrade',
        upgrade: 'tcp',
      },
    });
    let settled = false;
    request.on('upgrade', (response, socket, head) => {
      if (response.statusCode === 101) {
        settled = true;
        socket.setTimeout(0);
        if (head && head.length > 0) socket.unshift(head);
        resolve(socket);
        return;
      }
      socket.destroy();
      reject(new AppError('FNBOX_CAPABILITY', `Docker exec 升级失败：HTTP ${response.statusCode}`, '检查容器是否运行'));
    });
    request.on('response', (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      response.on('end', () => {
        if (settled) return;
        reject(new AppError('FNBOX_CAPABILITY', `Docker exec 启动失败 ${response.statusCode}: ${Buffer.concat(chunks).toString('utf8').slice(0, 200)}`, '检查容器是否运行'));
      });
    });
    request.on('timeout', () => request.destroy(new AppError('FNBOX_CAPABILITY', 'Docker exec 连接超时', 'Docker 引擎可能繁忙')));
    request.on('error', (error) => {
      if (!settled) reject(new AppError('FNBOX_CAPABILITY', `Docker exec 不可达：${error.message}`, '检查 docker.sock 权限与容器状态'));
    });
    request.end(payload);
  });
}

export async function resizeExec(execId: string, cols: number, rows: number): Promise<void> {
  await req<void>('POST', `/exec/${encodeURIComponent(execId)}/resize?w=${Math.max(1, Math.floor(cols))}&h=${Math.max(1, Math.floor(rows))}`, undefined, 5_000);
}

/** Docker 日志流可能是 8 字节帧头（stdout/stderr）或 TTY 原始文本，逐帧剥离后保留可读内容。 */
export function decodeDockerLogs(buf: Buffer): string {
  let out = ''; let i = 0;
  while (i + 8 <= buf.length) {
    const stream = buf[i]!; const b1 = buf[i + 1]!; const b2 = buf[i + 2]!; const b3 = buf[i + 3]!;
    if ((stream === 0 || stream === 1 || stream === 2) && b1 === 0 && b2 === 0 && b3 === 0) {
      const size = buf.readUInt32BE(i + 4);
      if (size === 0) { i += 8; continue; }
      if (i + 8 + size <= buf.length) { out += buf.subarray(i + 8, i + 8 + size).toString('utf8'); i += 8 + size; continue; }
      out += buf.subarray(i + 8).toString('utf8'); i = buf.length; continue;
    }
    out += buf.subarray(i).toString('utf8'); i = buf.length;
  }
  if (i < buf.length) out += buf.subarray(i).toString('utf8');
  return out;
}

export async function pullImage(ref: string, timeout = 300_000): Promise<{ ref: string; output: string }> {
  const clean = ref.replace(/^docker\.io\//, '');
  const [image, tag = 'latest'] = clean.split(':');
  return new Promise((resolve, reject) => {
    const r = http.request({ socketPath: DOCKER_SOCKET, path: `/images/create?fromImage=${encodeURIComponent(image!)}&tag=${encodeURIComponent(tag)}`, method: 'POST', timeout }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; if (text.length > 4_000_000) text = text.slice(-2_000_000); });
      res.on('end', () => {
        if (!res.statusCode || res.statusCode >= 400) { reject(new AppError('FNBOX_CAPABILITY', `镜像拉取 HTTP ${res.statusCode}`, '检查镜像地址与网络')); return; }
        const err = text.split('\n').filter(Boolean).map((x) => { try { return JSON.parse(x); } catch { return null; } }).find((x) => x && (x.error || x.errorDetail));
        if (err) { reject(new AppError('FNBOX_CAPABILITY', `镜像拉取失败：${String(err.errorDetail?.message ?? err.error ?? '')}`.slice(0, 300), '检查镜像名称、仓库可达性与登录状态')); return; }
        resolve({ ref, output: text.slice(-800) });
      });
    });
    r.on('timeout', () => r.destroy(new AppError('FNBOX_CAPABILITY', '镜像拉取超时', '网络较慢，稍后在 Docker 页重试')));
    r.on('error', (e) => reject(new AppError('FNBOX_CAPABILITY', `镜像拉取失败：${e.message}`, '检查 Docker 引擎网络')));
    r.end();
  });
}

export async function createContainer(body: Record<string, unknown>, name?: string): Promise<{ Id: string; Warnings?: string[] }> {
  const q = name ? `?name=${encodeURIComponent(name)}` : '';
  return req<{ Id: string; Warnings?: string[] }>('POST', `/containers/create${q}`, body, 15_000);
}

export async function removeContainer(id: string, force = false): Promise<void> {
  await req<void>('DELETE', `/containers/${encodeURIComponent(id)}?force=${force ? 1 : 0}&v=1`, undefined, 15_000);
}

export const docker = {
  ping: () => req<string>('GET', '/_ping'),
  info: () => req<Record<string, unknown>>('GET', '/info'),
  containers: () => req<Array<Record<string, unknown>>>('GET', '/containers/json?all=1'),
  images: () => req<Array<Record<string, unknown>>>('GET', '/images/json'),
  volumes: () => req<{ Volumes?: Array<Record<string, unknown>>; Warnings?: unknown[] }>('GET', '/volumes'),
  networks: () => req<Array<Record<string, unknown>>>('GET', '/networks'),
  createVolume: (name: string, driver = 'local') => req<Record<string, unknown>>('POST', '/volumes', { Name: name, Driver: driver }),
  removeVolume: (name: string, force = true) => req<void>('DELETE', `/volumes/${encodeURIComponent(name)}?force=${force ? 1 : 0}`),
  inspect: (id: string) => req<Record<string, unknown>>('GET', `/containers/${encodeURIComponent(id)}/json`),
  stats: (id: string) => req<Record<string, unknown>>('GET', `/containers/${encodeURIComponent(id)}/stats?stream=false`, undefined, 8_000),
  rename: (id: string, name: string) => req<void>('POST', `/containers/${encodeURIComponent(id)}/rename?name=${encodeURIComponent(name)}`, undefined, 10_000),
  commit: (id: string, repo: string, tag: string) => req<Record<string, unknown>>('POST', `/commit?container=${encodeURIComponent(id)}&repo=${encodeURIComponent(repo)}&tag=${encodeURIComponent(tag)}`, undefined, 30_000),
  start: (id: string) => req<void>('POST', `/containers/${encodeURIComponent(id)}/start`),
  stop: (id: string) => req<void>('POST', `/containers/${encodeURIComponent(id)}/stop?t=10`),
  restart: (id: string) => req<void>('POST', `/containers/${encodeURIComponent(id)}/restart?t=10`),
  logs: async (id: string, tail: number | 'all' = 100): Promise<{ logs: string; bytes: number; truncated: boolean }> => {
    const q = `stdout=1&stderr=1&timestamps=0&tail=${String(tail)}`;
    const buf = await reqRaw('GET', `/containers/${encodeURIComponent(id)}/logs?${q}`, tail === 'all' ? 30_000 : 15_000);
    const text = decodeDockerLogs(buf).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
    const MAX = 8 * 1024 * 1024;
    if (text.length > MAX) return { logs: text.slice(text.length - MAX), bytes: buf.length, truncated: true };
    return { logs: text, bytes: buf.length, truncated: false };
  },
  systemDf: () => req<Record<string, unknown>>('GET', '/system/df'),
  prune: () => req<Record<string, unknown>>('POST', '/images/prune?dangling=1'),
  registrySearch: async (q: string, limit = 12): Promise<Array<Record<string, unknown>>> => {
    const url = `https://hub.docker.com/v2/search/repositories/?query=${encodeURIComponent(q)}&page_size=${Math.min(25, Math.max(1, limit))}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { accept: 'application/json', 'user-agent': 'fnbox/3.1.3' } });
    if (!res.ok) throw new AppError('FNBOX_CAPABILITY', `Docker Hub 搜索 HTTP ${res.status}`, '检查 NAS 外网与 Docker Hub 可达性');
    const j = await res.json() as { results?: Array<Record<string, unknown>> };
    return (j.results ?? []).map((r) => ({
      name: String(r.repo_name ?? ''), description: String(r.short_description ?? ''),
      stars: Number(r.star_count ?? 0), pulls: Number(r.pull_count ?? 0), official: Boolean(r.is_official),
      owner: String(r.repo_owner ?? r.namespace ?? String(r.repo_name ?? '').split('/')[0] ?? 'library'), kind: 'registry',
    }));
  },
};
