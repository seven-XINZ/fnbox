import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readJson, writeJson } from './util.js';

/**
 * Root 授权：
 * - 密码用 AES-256-GCM 加密后保存到 etc/root-auth.json（0600），密钥单独保存（0600）。
 * - 只在“1Panel 启停/卸载、root 身份校验”等受控动作中使用，不提供任意 root shell API。
 * - 默认先尝试 sudo -S；若 FnBox 服务账号没有 sudo 权限，再回退到 su。
 * 这是用户明确选择的本机能力；不写入 fnOS 用户库，也不修改系统 sudoers。
 */
function keyFile(dir) {
  return path.join(dir, 'root.key');
}
function credFile(dir) {
  return path.join(dir, 'root-auth.json');
}

function ensureKey(dir) {
  const f = keyFile(dir);
  try {
    const raw = fs.readFileSync(f, 'utf8').trim();
    if (raw.length === 64) return Buffer.from(raw, 'hex');
  } catch {}
  const key = crypto.randomBytes(32);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, key.toString('hex'), { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch {}
  return key;
}

function encrypt(dir, plain) {
  const key = ensureKey(dir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: enc.toString('base64') };
}

function decrypt(dir, box) {
  const key = ensureKey(dir);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8');
}

export function rootStatus(dir) {
  const data = readJson(credFile(dir), null);
  if (!data || !data.box) return { configured: false, username: '', updatedAt: null };
  return { configured: true, username: data.username || 'root', updatedAt: data.updatedAt || null };
}

export function setRootAuth(dir, input = {}) {
  const username = String(input.username || 'root').trim() || 'root';
  const password = String(input.password || '');
  if (username !== 'root') throw Object.assign(new Error('当前仅支持 root 账号授权'), { status: 400 });
  if (!password || password.length > 256) throw Object.assign(new Error('请输入有效的 root 密码'), { status: 400 });
  const box = encrypt(dir, password);
  writeJson(credFile(dir), { username, box, updatedAt: Date.now() });
  try { fs.chmodSync(credFile(dir), 0o600); } catch {}
  return { configured: true, username, updatedAt: Date.now() };
}

export function clearRootAuth(dir) {
  try { fs.rmSync(credFile(dir), { force: true }); } catch {}
  return { configured: false };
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

async function authCreds(dir) {
  const data = readJson(credFile(dir), null);
  if (!data || !data.box) throw Object.assign(new Error('尚未设置 root 授权，请先在设置中填写 root 密码'), { status: 403 });
  return { username: data.username || 'root', password: decrypt(dir, data.box) };
}

/**
 * 以 root 执行受控命令。优先 sudo，失败后用 su（需要 root 密码）。
 * 命令必须由调用方硬编码，API 不接受任意命令字符串。
 */
export async function runAsRoot(dir, command, args = [], { input = '', timeout = 20000 } = {}) {
  const creds = await authCreds(dir);
  if (!path.isAbsolute(command)) throw new Error('内部错误：root 命令必须是绝对路径');
  const stdin = creds.password + '\n' + (input || '');
  const sudo = await collect('sudo', ['-S', '-p', '', '-u', 'root', '--', command, ...args], {
    input: stdin,
    timeout,
  });
  const sudoNoPwd = /no password|not in the sudoers|not allowed|权限|密码/i.test(sudo.stderr) || sudo.code === 1;
  if (sudo.ok || !sudoNoPwd) return sudo;

  // 用 script 为 su 提供 pty；只把一个已知命令交给 root shell。
  const cmdline = [command, ...args].map(shellQuote).join(' ');
  const su = await collect('script', ['-qec', `su -s /bin/sh root -c ${shellQuote('exec ' + cmdline)}`, '/dev/null'], {
    input: stdin,
    timeout,
  });
  return su;
}

export async function testRootAuth(dir) {
  const r = await runAsRoot(dir, '/usr/bin/id', ['-u'], { timeout: 8000 });
  if (!r.ok || !String(r.stdout).trim().startsWith('0')) {
    throw Object.assign(new Error('root 校验失败：' + (r.stderr || r.stdout || '请检查密码').trim().slice(0, 160)), { status: 400 });
  }
  return { ok: true, uid: 0 };
}

export function validateOnePanelAction(action) {
  return ['start', 'stop', 'restart', 'uninstall'].includes(String(action));
}
