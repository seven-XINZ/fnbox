import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readJson, writeJson } from './util.js';

/**
 * Root 授权（不保存密码）：
 * - 用户填写一次 root 密码，仅用于通过 su 写入 /etc/sudoers.d/fnbox 白名单；
 * - 之后只执行 `sudo -n`，密码不落盘、不进日志、不进内存快照；
 * - 白名单只包含 FnBox 实际使用的固定命令，不提供任意 root shell API。
 * - 清除授权时删除 sudoers 文件与标记文件。
 */
const SUDOERS_FILE = '/etc/sudoers.d/fnbox';
const MARKER = 'root-auth.json';
const ALLOWED = {
  id: '/usr/bin/id',
  onepanel: '/usr/local/bin/1pctl',
  tar: '/bin/tar',
  update: '/usr/local/bin/appcenter-cli',
  rm: '/usr/bin/rm',
};

function markerFile(dir) { return path.join(dir, MARKER); }

function sudoersBody() {
  return [
    '# FnBox controlled root actions. Do not edit by hand.',
    'Cmnd_Alias FNB_ID = /usr/bin/id -u',
    'Cmnd_Alias FNB_1P = /usr/local/bin/1pctl version, /usr/local/bin/1pctl user-info, /usr/local/bin/1pctl start, /usr/local/bin/1pctl stop, /usr/local/bin/1pctl restart, /usr/local/bin/1pctl uninstall',
    'Cmnd_Alias FNB_BACKUP = /bin/tar -czf * -C /vol1/1000/docker 1panel',
    'Cmnd_Alias FNB_UPDATE = /usr/local/bin/appcenter-cli install-fpk *',
    'Cmnd_Alias FNB_RM = /usr/bin/rm -f /etc/sudoers.d/fnbox',
    'fnbox ALL=(root) NOPASSWD: FNB_ID, FNB_1P, FNB_BACKUP, FNB_UPDATE, FNB_RM',
    '',
  ].join('\n');
}

export function rootStatus(dir) {
  const data = readJson(markerFile(dir), null);
  if (!data || !data.configured) return { configured: false, username: 'root', updatedAt: null, method: 'sudoers' };
  return { configured: true, username: 'root', updatedAt: data.updatedAt || null, method: 'sudoers' };
}

function collect(cmd, args, { input = '', timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    let done = false;
    let child;
    try {
      child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    } catch (e) {
      resolve({ ok: false, code: -1, stdout: '', stderr: e.message });
      return;
    }
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill('SIGKILL'); } catch {}
      resolve({ ok: false, code: -1, stdout, stderr: stderr + '\n操作超时' });
    }, timeout);
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: false, code: -1, stdout, stderr: stderr + e.message });
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, code: code ?? -1, stdout, stderr });
    });
    try { child.stdin.end(input); } catch {}
  });
}

function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function suExec(command, password, timeout = 15000) {
  return collect('script', ['-qec', `su -s /bin/sh root -c ${shellQuote(command)}`, '/dev/null'], {
    input: String(password || '') + '\n',
    timeout,
  });
}

function verifySudo() {
  return collect('sudo', ['-n', '-u', 'root', '--', ALLOWED.id, '-u'], { timeout: 6000 });
}

/**
 * 设置 root：验证一次密码，写入 sudoers 白名单；成功后才落标记，密码立即丢弃。
 * 只支持 root 账号；sudoers 内容固定，不接受用户自定义命令。
 */
export async function setRootAuth(dir, input = {}) {
  const username = String(input.username || 'root').trim() || 'root';
  const password = String(input.password || '');
  if (username !== 'root') throw Object.assign(new Error('当前仅支持 root 账号授权'), { status: 400 });
  if (!password || password.length > 256) throw Object.assign(new Error('请输入有效的 root 密码'), { status: 400 });

  const tmp = path.join('/tmp', 'fnbox-sudoers-' + process.pid + '-' + Date.now());
  fs.writeFileSync(tmp, sudoersBody(), { mode: 0o600 });
  const install = `command -v visudo >/dev/null 2>&1 && visudo -cf ${shellQuote(tmp)} >/dev/null 2>&1 || true; install -m 0440 ${shellQuote(tmp)} ${SUDOERS_FILE} && rm -f ${shellQuote(tmp)}`;
  const r = await suExec(install, password, 20000);
  try { fs.rmSync(tmp, { force: true }); } catch {}
  if (!r.ok) {
    throw Object.assign(new Error('root 校验失败：' + (r.stderr || r.stdout || '请检查 root 密码').trim().slice(0, 160)), { status: 400, code: 'ROOT_INVALID' });
  }
  const v = await verifySudo();
  if (!v.ok || !String(v.stdout).trim().startsWith('0')) {
    try { await collect('sudo', ['-n', '-u', 'root', '--', ALLOWED.rm, '-f', SUDOERS_FILE], { timeout: 5000 }); } catch {}
    throw Object.assign(new Error('sudoers 白名单写入后校验失败：' + (v.stderr || v.stdout || 'sudo -n 不可用').trim().slice(0, 160)), { status: 400, code: 'ROOT_SUDOERS_FAILED' });
  }
  writeJson(markerFile(dir), { configured: true, username: 'root', updatedAt: Date.now(), method: 'sudoers' });
  try { fs.chmodSync(markerFile(dir), 0o600); } catch {}
  return rootStatus(dir);
}

export async function clearRootAuth(dir) {
  try {
    await collect('sudo', ['-n', '-u', 'root', '--', ALLOWED.rm, '-f', SUDOERS_FILE], { timeout: 6000 });
  } catch {}
  try { fs.rmSync(markerFile(dir), { force: true }); } catch {}
  return { configured: false };
}

/**
 * 以 root 执行白名单命令，使用 sudo -n；调用方必须传固定绝对路径与固定参数。
 * 不接受 API 传入的任意命令字符串。
 */
export async function runAsRoot(dir, command, args = [], { input = '', timeout = 20000 } = {}) {
  const st = rootStatus(dir);
  if (!st.configured) throw Object.assign(new Error('尚未完成 root 授权，请先在设置中填写 root 密码'), { status: 403, code: 'ROOT_REQUIRED' });
  if (!path.isAbsolute(command)) throw new Error('内部错误：root 命令必须是绝对路径');
  const r = await collect('sudo', ['-n', '-u', 'root', '--', command, ...args], {
    input: input || '',
    timeout,
  });
  if (!r.ok) {
    throw Object.assign(new Error((r.stderr || r.stdout || 'root 命令执行失败').trim().slice(0, 220)), { status: 500, code: 'ROOT_EXEC_FAILED' });
  }
  return r;
}

export async function testRootAuth(dir) {
  const r = await runAsRoot(dir, ALLOWED.id, ['-u'], { timeout: 8000 });
  if (!String(r.stdout).trim().startsWith('0')) {
    throw Object.assign(new Error('root 校验失败：uid 不是 0'), { status: 400, code: 'ROOT_INVALID' });
  }
  return { ok: true, uid: 0, method: 'sudoers' };
}

export function validateOnePanelAction(action) {
  return ['start', 'stop', 'restart', 'uninstall'].includes(String(action));
}
