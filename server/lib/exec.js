/**
 * fnbox 唯一外部命令入口。
 *
 * 安全边界：
 *  - 只允许白名单二进制，按 basename 解析，不执行任意 shell；
 *  - 所有参数直接传给子进程 argv，禁止拼接命令字符串；
 *  - 拒绝换行、分号、管道、重定向、反引号等 shell 元字符；
 *  - 统一超时、maxBuffer 与错误返回，调用方不再直接接触 child_process。
 *
 * server/ 下除本文件外不允许直接调用 child_process。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { assertCommandAllowed } from './privilege.js';

const PATH_DIRS = (process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin')
  .split(':')
  .filter(Boolean);

const WHITELIST = new Set([
  'appcenter-cli', 'check_token', 'compose', 'docker', 'dotnet', 'du',
  'firewall-cmd', 'fstrim', 'go', 'id', 'ip', 'iptables', 'journalctl', 'lsblk', 'nft',
  'node', 'openssl', 'php', 'ping', 'python3', 'rm', 'rsync', 'smartctl', 'ss',
  'systemctl', 'tar', 'ufw', 'acme.sh', 'shutdown', 'reboot', 'df', 'find',
]);

// 允许直接以绝对路径调用的固定系统工具；只接受系统 PATH 与 fnOS 固定目录，防止 /tmp 下的同名伪程序。
const ALLOWED_DIRS = new Set([
  ...PATH_DIRS, '/usr/trim/bin', '/usr/local/bin', '/usr/local/sbin', '/usr/sbin', '/usr/bin', '/sbin', '/bin',
]);

const SHELL_META = /[;&|`<>\n\r\0]/;
const MAX_ARG = 1024;

function isExecutable(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function resolveBinary(name) {
  const raw = String(name || '');
  if (!raw) throw new Error('拒绝执行：命令为空');
  if (raw.includes('/')) {
    const base = path.basename(raw);
    if (!WHITELIST.has(base)) throw new Error(`拒绝执行：命令不在白名单（${base}）`);
    if (path.isAbsolute(raw)) {
      if (!ALLOWED_DIRS.has(path.dirname(raw))) throw new Error(`拒绝执行：绝对路径目录未授权（${raw}）`);
      if (!isExecutable(raw)) throw new Error(`命令不存在或不可执行：${raw}`);
      return raw;
    }
  }
  const base = path.basename(raw);
  if (!WHITELIST.has(base)) throw new Error(`拒绝执行：命令不在白名单（${base}）`);
  for (const dir of PATH_DIRS) {
    const p = path.join(dir, base);
    if (isExecutable(p)) return p;
  }
  throw new Error(`命令不存在：${base}`);
}

function validateArgs(args, literal = false) {
  if (!Array.isArray(args)) throw new Error('拒绝执行：参数必须是数组');
  for (const a of args) {
    if (typeof a !== 'string' && typeof a !== 'number') throw new Error('拒绝执行：参数必须是字符串');
    const s = String(a);
    if (s.length > MAX_ARG) throw new Error('拒绝执行：参数过长');
    if (!literal && SHELL_META.test(s)) throw new Error(`拒绝执行：参数包含 shell 元字符（${s.slice(0, 40)}）`);
  }
}

function normalizeResult(child, opts, done) {
  let stdout = '';
  let stderr = '';
  let over = false;
  const maxBuffer = opts.maxBuffer || 8 * 1024 * 1024;
  const append = (which, chunk) => {
    const s = String(chunk);
    if (which === 'stdout') stdout += s; else stderr += s;
    if (stdout.length + stderr.length > maxBuffer && !over) {
      over = true;
      child.kill('SIGKILL');
    }
  };
  child.stdout?.on('data', (c) => append('stdout', c));
  child.stderr?.on('data', (c) => append('stderr', c));

  let timer = null;
  if (opts.timeout) {
    timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, opts.timeout);
  }

  child.on('error', (e) => {
    if (timer) clearTimeout(timer);
    done({ ok: false, code: -1, stdout, stderr: stderr + (e.message || ''), error: e.message, timedOut: false });
  });
  child.on('close', (code, signal) => {
    if (timer) clearTimeout(timer);
    const text = over ? stderr + '\n[fnbox] 输出超过 maxBuffer，已终止' : stderr;
    done({ ok: code === 0 && !over, code: code == null ? -1 : code, signal: signal || '', stdout, stderr: text, timedOut: !!opts.timeout && code === null && signal === 'SIGKILL' && !over, over });
  });
}

/** 暴露执行面白名单与边界，供设置页/发布门禁只读核对；不返回任何凭据。 */
export function execPosture() {
  return {
    shell: false,
    whitelist: [...WHITELIST],
    allowedDirs: [...ALLOWED_DIRS],
    maxArgBytes: MAX_ARG,
    rejectsShellMeta: true,
  };
}

/** 启动长任务；返回 child，调用方自行监听 close。 */
export function killTree(child, signal = 'SIGTERM') {
  if (!child || child.killed) return;
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    try { child.kill(signal); } catch {}
  }
}

export function start(command, args = [], opts = {}) {
  const bin = resolveBinary(command);
  assertCommandAllowed(bin, args);
  const literal = opts.literalArgs === true && path.basename(bin) === 'docker' && ['create', 'run'].includes(String(args[0]));
  validateArgs(args, literal);
  const child = spawn(bin, args.map(String), {
    cwd: opts.cwd,
    env: opts.env || process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  if (opts.input !== undefined && opts.input !== null) {
    try { child.stdin.end(String(opts.input)); } catch {}
  } else {
    try { child.stdin.end(); } catch {}
  }
  if (opts.onLine) {
    const emit = (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (line) {
          try { opts.onLine(line); } catch {}
        }
      }
    };
    child.stdout?.on('data', emit);
    child.stderr?.on('data', emit);
  }
  if (opts.timeout) {
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, opts.timeout);
    child.on('close', () => clearTimeout(t));
  }
  return child;
}

/** 执行并等待结束；返回值同时兼容旧 util.sh 与旧 child_process.run 的调用方。 */
export function run(command, args = [], opts = {}) {
  return new Promise((resolve, reject) => {
    if (opts.signal && opts.signal.aborted) {
      const e = new Error('任务已取消');
      e.code = 'EJOBCANCELED';
      reject(e);
      return;
    }
    let child;
    try {
      child = start(command, args, opts);
    } catch (e) {
      reject(e);
      return;
    }
    const onAbort = () => {
      killTree(child, 'SIGTERM');
      setTimeout(() => killTree(child, 'SIGKILL'), 1500).unref?.();
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    normalizeResult(child, opts, (result) => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.signal?.aborted) resolve({ ...result, ok: false, canceled: true });
      else resolve(result);
    });
  });
}

/** 简单命令行解析：只按空白切分，不做 shell 展开，拒绝元字符。 */
export function parseCommand(line) {
  const s = String(line || '').trim();
  if (!s) throw new Error('命令为空');
  if (SHELL_META.test(s)) throw new Error('命令包含 shell 元字符，已拒绝');
  const args = [];
  let buf = '';
  let quote = '';
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = ''; else buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (/\s/.test(ch)) {
      if (buf) { args.push(buf); buf = ''; }
      continue;
    }
    buf += ch;
  }
  if (quote) throw new Error('命令引号未闭合');
  if (buf) args.push(buf);
  if (!args.length) throw new Error('命令为空');
  return { command: args[0], args: args.slice(1) };
}

export function allowed(name) {
  return WHITELIST.has(path.basename(String(name || '')));
}

export const whitelist = [...WHITELIST];
