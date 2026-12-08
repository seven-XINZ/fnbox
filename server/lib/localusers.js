import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJson, writeJson } from './util.js';
import { hashPassword, verifyPassword } from './security.js';

/**
 * fnbox 本地账号。
 * 这些账号只用于 fnbox 自身登录，不会写入 fnOS 用户库；
 * NAS 账号仍由 fnOS 原生登录/一键 SSO 负责。
 */
const USERNAME_RE = /^[a-zA-Z0-9_.-]{2,32}$/;
const ROLES = new Set(['admin', 'operator', 'viewer']);

function fileOf(dir) {
  return path.join(dir, 'fnbox-users.json');
}

function load(dir) {
  const data = readJson(fileOf(dir), { version: 1, users: [] });
  return data && Array.isArray(data.users) ? data : { version: 1, users: [] };
}

function save(dir, data) {
  writeJson(fileOf(dir), data);
  try {
    fs.chmodSync(fileOf(dir), 0o600);
  } catch {}
}

function safeUser(u) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    enabled: u.enabled !== false,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    lastLoginAt: u.lastLoginAt || null,
  };
}

export function listLocalUsers(dir, { includeDisabled = true } = {}) {
  return load(dir)
    .users.filter((u) => includeDisabled || u.enabled !== false)
    .map(safeUser)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export function publicLocalUsers(dir) {
  return listLocalUsers(dir).filter((u) => u.enabled).map((u) => ({ username: u.username }));
}

export function createLocalUser(dir, input = {}) {
  const username = String(input.username || '').trim();
  const password = String(input.password || '');
  const role = String(input.role || 'viewer');
  if (!USERNAME_RE.test(username)) {
    throw Object.assign(new Error('用户名需为 2–32 位字母、数字、点、下划线或短横线'), { status: 400 });
  }
  if (username.toLowerCase() === 'root' || /^(admin|administrator|system)$/i.test(username)) {
    throw Object.assign(new Error('该用户名已保留，请换一个名称'), { status: 400 });
  }
  if (password.length < 6) throw Object.assign(new Error('密码至少 6 位'), { status: 400 });
  if (!ROLES.has(role)) throw Object.assign(new Error('角色无效'), { status: 400 });

  const data = load(dir);
  if (data.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    throw Object.assign(new Error('FNBox 本地账号已存在'), { status: 409 });
  }
  const now = Date.now();
  const user = {
    id: crypto.randomBytes(8).toString('hex'),
    username,
    role,
    enabled: true,
    passwordHash: hashPassword(password),
    createdAt: now,
    updatedAt: now,
  };
  data.users.push(user);
  save(dir, data);
  return safeUser(user);
}

export function updateLocalUser(dir, id, input = {}) {
  const data = load(dir);
  const user = data.users.find((u) => u.id === id);
  if (!user) throw Object.assign(new Error('账号不存在'), { status: 404 });
  if ('role' in input) {
    if (!ROLES.has(String(input.role))) throw Object.assign(new Error('角色无效'), { status: 400 });
    user.role = String(input.role);
  }
  if ('enabled' in input) user.enabled = !!input.enabled;
  if ('password' in input && String(input.password || '').length) {
    if (String(input.password).length < 6) throw Object.assign(new Error('密码至少 6 位'), { status: 400 });
    user.passwordHash = hashPassword(String(input.password));
  }
  user.updatedAt = Date.now();
  save(dir, data);
  return safeUser(user);
}

export function deleteLocalUser(dir, id) {
  const data = load(dir);
  const i = data.users.findIndex((u) => u.id === id);
  if (i < 0) throw Object.assign(new Error('账号不存在'), { status: 404 });
  const [removed] = data.users.splice(i, 1);
  save(dir, data);
  return safeUser(removed);
}

export function verifyLocalUser(dir, username, password) {
  const name = String(username || '').trim().toLowerCase();
  const data = load(dir);
  const user = data.users.find((u) => u.username.toLowerCase() === name && u.enabled !== false);
  if (!user || !verifyPassword(String(password || ''), user.passwordHash)) return null;
  user.lastLoginAt = Date.now();
  save(dir, data);
  return safeUser(user);
}
