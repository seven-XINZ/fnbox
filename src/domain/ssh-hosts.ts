import crypto from 'node:crypto';
import net from 'node:net';
import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import { openSealed, seal } from '../core/secrets.js';

export type SshAuthType = 'password' | 'privateKey';
export type SshPrivilegeMode = 'direct' | 'sudo';

export interface SshHostRecord {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  privilegeMode: SshPrivilegeMode;
  passwordSealed?: string;
  privateKeySealed?: string;
  passphraseSealed?: string;
  sudoPasswordSealed?: string;
  fingerprint?: string | undefined;
  fingerprintAlgorithm?: string | undefined;
  fingerprintAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
  lastConnectedAt?: string | undefined;
}

export interface SshHostPublic {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  privilegeMode: SshPrivilegeMode;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasPassphrase: boolean;
  hasSudoPassword: boolean;
  fingerprint?: string | undefined;
  fingerprintAlgorithm?: string | undefined;
  fingerprintAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
  lastConnectedAt?: string | undefined;
}

export interface SshHostInput {
  name?: string;
  host?: string;
  port?: number | string;
  username?: string;
  authType?: SshAuthType;
  privilegeMode?: SshPrivilegeMode;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  sudoPassword?: string;
  fingerprint?: string;
}

const FILE = () => dataPath('ssh-hosts.json');

function bad(message: string, hint = ''): never {
  throw new AppError('FNBOX_BAD_REQUEST', message, hint);
}

function normalizeName(value: unknown): string {
  const name = String(value ?? '').trim();
  if (name.length < 1 || name.length > 60) bad('主机名称长度需为 1-60 个字符', '例如：飞牛 NAS、家里的主机');
  return name;
}

function normalizeHost(value: unknown): string {
  const host = String(value ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host) > 0) return host;
  if (host === 'localhost') return host;
  if (/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) return host;
  bad('SSH 地址不合法', '填写 IP、localhost 或域名，例如 192.168.3.20 或 nas.example.com');
}

function normalizePort(value: unknown): number {
  const port = Number(value ?? 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535) bad('SSH 端口必须是 1-65535 的整数');
  return port;
}

function normalizeUsername(value: unknown): string {
  const username = String(value ?? '').trim();
  if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(username)) bad('SSH 用户名不合法', '允许字母、数字、点、下划线和短横线；root 也可填写');
  return username;
}

function normalizeAuthType(value: unknown): SshAuthType {
  if (value === 'privateKey' || value === 'password') return value;
  bad('认证方式只能是 password 或 privateKey');
}

function normalizePrivilegeMode(value: unknown, username: string): SshPrivilegeMode {
  if (value === 'sudo' || value === 'direct') return value;
  return username === 'root' ? 'direct' : 'direct';
}

function normalizePrivateKey(value: string): string {
  const key = value.trim();
  if (!key) return '';
  if (!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(key)) bad('私钥格式不正确', '粘贴完整 PEM/OpenSSH 私钥，包含 BEGIN/END 行');
  return key;
}

function normalizeFingerprint(value: unknown): string | undefined {
  const fp = String(value ?? '').trim();
  if (!fp) return undefined;
  const normalized = fp.startsWith('SHA256:') ? fp : `SHA256:${fp}`;
  if (!/^SHA256:[A-Za-z0-9+/]{43}={0,2}$/.test(normalized)) bad('主机指纹格式不正确', '应由服务端首次连接时获取，或填写 SHA256 指纹');
  return normalized;
}

function toPublic(host: SshHostRecord): SshHostPublic {
  return {
    id: host.id,
    name: host.name,
    host: host.host,
    port: host.port,
    username: host.username,
    authType: host.authType,
    privilegeMode: host.privilegeMode ?? 'direct',
    hasPassword: Boolean(host.passwordSealed),
    hasPrivateKey: Boolean(host.privateKeySealed),
    hasPassphrase: Boolean(host.passphraseSealed),
    hasSudoPassword: Boolean(host.sudoPasswordSealed),
    fingerprint: host.fingerprint,
    fingerprintAlgorithm: host.fingerprintAlgorithm,
    fingerprintAt: host.fingerprintAt,
    createdAt: host.createdAt,
    updatedAt: host.updatedAt,
    lastConnectedAt: host.lastConnectedAt,
  };
}

function readAll(): SshHostRecord[] {
  return readJson<SshHostRecord[]>(FILE(), []);
}

function writeAll(rows: SshHostRecord[]): void {
  writeJson(FILE(), rows);
}

export function listSshHosts(): SshHostPublic[] {
  return readAll().map(toPublic).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function createSshHost(input: SshHostInput, actor: string): SshHostPublic {
  const authType = normalizeAuthType(input.authType);
  const now = new Date().toISOString();
  const host: SshHostRecord = {
    id: `ssh-${crypto.randomBytes(6).toString('hex')}`,
    name: normalizeName(input.name),
    host: normalizeHost(input.host),
    port: normalizePort(input.port),
    username: normalizeUsername(input.username),
    authType,
    privilegeMode: normalizePrivilegeMode(input.privilegeMode, normalizeUsername(input.username)),
    createdAt: now,
    updatedAt: now,
  };
  const password = String(input.password ?? '').trim();
  const privateKey = normalizePrivateKey(String(input.privateKey ?? ''));
  const passphrase = String(input.passphrase ?? '').trim();
  const sudoPassword = String(input.sudoPassword ?? '').trim();
  if (authType === 'password') {
    if (!password) bad('密码认证需要填写 SSH 密码');
    host.passwordSealed = seal(password);
  } else {
    if (!privateKey) bad('私钥认证需要粘贴 SSH 私钥');
    host.privateKeySealed = seal(privateKey);
    if (passphrase) host.passphraseSealed = seal(passphrase);
  }
  if (host.privilegeMode === 'sudo') {
    if (sudoPassword) host.sudoPasswordSealed = seal(sudoPassword);
  }
  const fingerprint = normalizeFingerprint(input.fingerprint);
  if (fingerprint) {
    host.fingerprint = fingerprint;
    host.fingerprintAlgorithm = 'sha256';
    host.fingerprintAt = now;
  }
  const rows = readAll();
  rows.push(host);
  writeAll(rows);
  audit(actor, 'ssh.host.create', host.id, { name: host.name, host: host.host, port: host.port, username: host.username, authType: host.authType, privilegeMode: host.privilegeMode, fingerprint: Boolean(host.fingerprint) });
  return toPublic(host);
}

export function updateSshHost(id: string, input: SshHostInput, actor: string): SshHostPublic {
  const rows = readAll();
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) throw new AppError('FNBOX_NOT_FOUND', 'SSH 主机不存在', '刷新主机列表后重试');
  const current = rows[index]!;
  const authType = input.authType === undefined ? current.authType : normalizeAuthType(input.authType);
  const next: SshHostRecord = {
    ...current,
    name: input.name === undefined ? current.name : normalizeName(input.name),
    host: input.host === undefined ? current.host : normalizeHost(input.host),
    port: input.port === undefined ? current.port : normalizePort(input.port),
    username: input.username === undefined ? current.username : normalizeUsername(input.username),
    authType,
    privilegeMode: input.privilegeMode === undefined ? current.privilegeMode ?? 'direct' : normalizePrivilegeMode(input.privilegeMode, input.username ?? current.username),
    updatedAt: new Date().toISOString(),
  };
  const password = String(input.password ?? '').trim();
  const privateKey = normalizePrivateKey(String(input.privateKey ?? ''));
  const passphrase = String(input.passphrase ?? '').trim();
  const sudoPassword = String(input.sudoPassword ?? '').trim();
  if (input.password !== undefined) {
    if (password) next.passwordSealed = seal(password);
    else if (authType === 'password' && !next.passwordSealed) bad('密码认证需要填写 SSH 密码');
  }
  if (input.privateKey !== undefined) {
    if (privateKey) next.privateKeySealed = seal(privateKey);
    else if (authType === 'privateKey' && !next.privateKeySealed) bad('私钥认证需要粘贴 SSH 私钥');
  }
  if (input.passphrase !== undefined) {
    if (passphrase) next.passphraseSealed = seal(passphrase);
    else delete next.passphraseSealed;
  }
  if (input.sudoPassword !== undefined) {
    if (sudoPassword) next.sudoPasswordSealed = seal(sudoPassword);
    else delete next.sudoPasswordSealed;
  }
  if (next.privilegeMode === 'direct') delete next.sudoPasswordSealed;
  if (authType === 'password') {
    delete next.privateKeySealed;
    delete next.passphraseSealed;
    if (!next.passwordSealed) bad('密码认证需要填写 SSH 密码');
  } else {
    delete next.passwordSealed;
    if (!next.privateKeySealed) bad('私钥认证需要粘贴 SSH 私钥');
  }
  if (input.fingerprint !== undefined) {
    const fingerprint = normalizeFingerprint(input.fingerprint);
    if (fingerprint) {
      next.fingerprint = fingerprint;
      next.fingerprintAlgorithm = 'sha256';
      next.fingerprintAt = new Date().toISOString();
    } else {
      delete next.fingerprint;
      delete next.fingerprintAlgorithm;
      delete next.fingerprintAt;
    }
  }
  rows[index] = next;
  writeAll(rows);
  audit(actor, 'ssh.host.update', id, { name: next.name, host: next.host, port: next.port, username: next.username, authType: next.authType, privilegeMode: next.privilegeMode, fingerprint: Boolean(next.fingerprint) });
  return toPublic(next);
}

export function deleteSshHost(id: string, actor: string): void {
  const rows = readAll();
  const found = rows.find((row) => row.id === id);
  if (!found) throw new AppError('FNBOX_NOT_FOUND', 'SSH 主机不存在', '刷新主机列表后重试');
  writeAll(rows.filter((row) => row.id !== id));
  audit(actor, 'ssh.host.delete', id, { name: found.name, host: found.host, port: found.port, username: found.username });
}

export interface SshConnectHost extends SshHostRecord {
  password?: string | undefined;
  privateKey?: string | undefined;
  passphrase?: string | undefined;
  sudoPassword?: string | undefined;
}

export function getSshHostForConnect(id: string): SshConnectHost {
  const host = readAll().find((row) => row.id === id);
  if (!host) throw new AppError('FNBOX_NOT_FOUND', 'SSH 主机不存在', '刷新主机列表后重试');
  return {
    ...host,
    password: host.passwordSealed ? openSealed(host.passwordSealed) : undefined,
    privateKey: host.privateKeySealed ? openSealed(host.privateKeySealed) : undefined,
    passphrase: host.passphraseSealed ? openSealed(host.passphraseSealed) : undefined,
    sudoPassword: host.sudoPasswordSealed ? openSealed(host.sudoPasswordSealed) : undefined,
  };
}

export function saveSshHostFingerprint(id: string, fingerprint: string, actor: string): void {
  const rows = readAll();
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) throw new AppError('FNBOX_NOT_FOUND', 'SSH 主机不存在', '刷新主机列表后重试');
  rows[index] = { ...rows[index]!, fingerprint, fingerprintAlgorithm: 'sha256', fingerprintAt: new Date().toISOString() };
  writeAll(rows);
  audit(actor, 'ssh.host.fingerprint', id, { fingerprint });
}

export function markSshHostConnected(id: string): void {
  const rows = readAll();
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) return;
  rows[index] = { ...rows[index]!, lastConnectedAt: new Date().toISOString() };
  writeAll(rows);
}
