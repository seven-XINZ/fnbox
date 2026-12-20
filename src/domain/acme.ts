import crypto from 'node:crypto';
import fs from 'node:fs';
import { execContainer, putArchive } from '../adapters/t3.js';
import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';

const PROD_DIRECTORY = 'https://acme-v02.api.letsencrypt.org/directory';
const STAGING_DIRECTORY = 'https://acme-staging-v02.api.letsencrypt.org/directory';
const DIRECTORY = PROD_DIRECTORY;
const ACCOUNT_FILE = () => dataPath('acme-account.json');

type Account = { kid: string; privateKey: string; jwk: Record<string, string>; thumbprint: string; email?: string; directory?: string; createdAt?: string };
type Json = Record<string, unknown>;

function b64(v: string | Buffer): string { return Buffer.from(v).toString('base64url'); }
function safeDomain(d: string): string {
  const v = String(d ?? '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9.-]{0,251})$/.test(v) || v.includes('..') || !v.includes('.')) {
    throw new AppError('FNBOX_BAD_REQUEST', '域名不合法', '填写类似 app.example.com 的完整域名');
  }
  return v;
}

function directoryCacheFile(url: string): string {
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 12);
  return dataPath(`acme-directory-${hash}.json`);
}

async function directory(force = false, url: string = PROD_DIRECTORY): Promise<Json> {
  const cacheFile = directoryCacheFile(url);
  const cached = readJson<{ at?: number; data?: Json; url?: string }>(cacheFile, {});
  if (!force && cached.url === url && cached.data && Date.now() - Number(cached.at ?? 0) < 3_600_000) return cached.data;
  const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new AppError('FNBOX_CAPABILITY', `ACME 目录不可达（HTTP ${r.status}）`, '检查 NAS 出网与 DNS');
  const data = await r.json() as Json;
  writeJson(cacheFile, { at: Date.now(), url, data });
  return data;
}

async function newNonce(): Promise<string> {
  const d = await directory();
  const r = await fetch(String(d.newNonce), { method: 'HEAD', signal: AbortSignal.timeout(15_000) });
  const n = r.headers.get('replay-nonce');
  if (!n) throw new AppError('FNBOX_CAPABILITY', 'ACME 未返回 nonce', '稍后重试');
  return n;
}

function createAccount(): Account {
  const keys = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = keys.publicKey.export({ format: 'jwk' }) as Record<string, string>;
  const canon = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  const thumbprint = b64(crypto.createHash('sha256').update(canon).digest());
  return { kid: '', privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), jwk: { crv: jwk.crv!, kty: jwk.kty!, x: jwk.x!, y: jwk.y! }, thumbprint };
}

async function account(): Promise<Account> {
  const saved = readJson<Account | null>(ACCOUNT_FILE(), null);
  if (saved?.kid && saved.privateKey && saved.jwk) return saved;
  const a = createAccount();
  const d = await directory();
  const res = await postSigned(String(d.newAccount), { termsOfServiceAgreed: true, contact: [] }, a, true);
  const kid = res.headers.get('location') ?? '';
  if (!kid) throw new AppError('FNBOX_CAPABILITY', 'ACME 账号注册未返回 kid', '检查 ACME 服务状态');
  const out: Account = { ...a, kid, email: '', directory: PROD_DIRECTORY, createdAt: new Date().toISOString() };
  writeJson(ACCOUNT_FILE(), out);
  return out;
}

async function postSigned(url: string, payload: Json | null, acct: Account, useJwk = false): Promise<{ status: number; headers: Headers; body: string; json: Json | null }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const nonce = await newNonce();
    const prot: Json = { alg: 'ES256', nonce, url };
    if (useJwk) prot.jwk = acct.jwk; else prot.kid = acct.kid;
    const p64 = b64(JSON.stringify(prot));
    const d64 = payload === null ? '' : b64(JSON.stringify(payload));
    const sig = crypto.sign('sha256', Buffer.from(`${p64}.${d64}`), { key: acct.privateKey, dsaEncoding: 'ieee-p1363' });
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/jose+json' },
      body: JSON.stringify({ protected: p64, payload: d64, signature: b64(sig) }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = await r.text();
    let json: Json | null = null;
    try { json = body ? JSON.parse(body) as Json : null; } catch { /* PEM */ }
    if (r.status < 400) return { status: r.status, headers: r.headers, body, json };
    const type = String(json?.type ?? '');
    if (type.endsWith(':badNonce') && attempt === 0) continue;
    throw new AppError('FNBOX_CAPABILITY', `ACME ${url.split('/').pop()} 失败：${String(json?.detail ?? body).slice(0, 300)}`, '检查域名与 DNS 账户');
  }
  throw new AppError('FNBOX_CAPABILITY', 'ACME nonce 重试失败', '稍后重试');
}

function percent(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export type AliyunCreds = { accessKeyId: string; accessKeySecret: string; zone: string };
type AliyunResult = Json & { RecordId?: string; Code?: string; Message?: string };

async function aliyun(action: string, params: Record<string, string>, creds: AliyunCreds): Promise<AliyunResult> {
  const all: Record<string, string> = {
    AccessKeyId: creds.accessKeyId,
    Action: action,
    Format: 'JSON',
    SignatureMethod: 'HMAC-SHA1',
    SignatureVersion: '1.0',
    SignatureNonce: crypto.randomUUID(),
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    Version: '2015-01-09',
    ...params,
  };
  const qs = Object.keys(all).sort().map((k) => `${percent(k)}=${percent(all[k]!)}`).join('&');
  const hmac = crypto.createHmac('sha1', `${creds.accessKeySecret}&`).update(`GET&%2F&${percent(qs)}`).digest('base64');
  const url = `https://alidns.aliyuncs.com/?${qs}&Signature=${percent(hmac)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  let data: AliyunResult = {};
  try { data = JSON.parse(text) as AliyunResult; } catch { throw new AppError('FNBOX_CAPABILITY', `阿里云 DNS 返回非 JSON：${text.slice(0, 120)}`, '检查网络'); }
  if (!r.ok || data.Code) throw new AppError('FNBOX_CAPABILITY', `阿里云 DNS ${action} 失败：${String(data.Code ?? r.status)} ${String(data.Message ?? '')}`.trim(), '检查 AccessKey 权限与域名归属');
  return data;
}

async function addTxt(domain: string, value: string, creds: AliyunCreds): Promise<string> {
  const zone = creds.zone.toLowerCase().replace(/\.$/, '');
  if (domain !== zone && !domain.endsWith(`.${zone}`)) throw new AppError('FNBOX_BAD_REQUEST', `域名 ${domain} 不属于 DNS 账户区域 ${zone}`, '选择正确的 DNS 账户');
  const rr = `${domain === zone ? '' : `${domain.slice(0, -(zone.length + 1))}.`}_acme-challenge`;
  const r = await aliyun('AddDomainRecord', { DomainName: zone, RR: rr, Type: 'TXT', Value: value, TTL: '600' }, creds);
  if (!r.RecordId) throw new AppError('FNBOX_CAPABILITY', '阿里云未返回 TXT 记录 ID', '检查 DNS 账户权限');
  return r.RecordId;
}

async function delTxt(recordId: string, creds: AliyunCreds): Promise<void> {
  await aliyun('DeleteDomainRecord', { RecordId: recordId }, creds).catch(() => undefined);
}

async function txtVisible(name: string, value: string): Promise<boolean> {
  const endpoints = [
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
    `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=TXT`,
  ];
  for (const url of endpoints) {
    try {
      const r = await fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(10_000) });
      const j = await r.json() as { Answer?: Array<{ data?: string }> };
      for (const a of j.Answer ?? []) {
        if (String(a.data ?? '').replace(/^"|"$/g, '').replace(/\\"/g, '"') === value) return true;
      }
    } catch { /* try next */ }
  }
  return false;
}

async function waitTxt(name: string, value: string, timeoutMs = 120_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await txtVisible(name, value)) return;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new AppError('FNBOX_CAPABILITY', `DNS TXT 未生效：${name}`, '等待 DNS 传播后重试，或检查记录是否被覆盖');
}

function makeKey(): string { return crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(); }

async function makeCsr(containerId: string, domain: string, keyPem: string, altDomains: string[] = []): Promise<string> {
  const stamp = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const keyFile = `fnbox-acme-key-${stamp}.pem`;
  await putArchive(containerId, '/tmp', [{ name: keyFile, content: Buffer.from(keyPem, 'utf8') }]);
  const san = [domain, ...altDomains].map((d) => `DNS:${d}`).join(',');
  const script = `cd /tmp || exit 9
openssl req -new -key '${keyFile}' -subj '/CN=${domain}' -addext 'subjectAltName=${san}' -out 'fnbox-acme-${stamp}.csr' >/dev/null 2>&1 || exit 3
openssl req -in 'fnbox-acme-${stamp}.csr' -outform DER -out 'fnbox-acme-${stamp}.der' 2>/dev/null || exit 4
openssl base64 -A -in 'fnbox-acme-${stamp}.der'
rm -f '${keyFile}' 'fnbox-acme-${stamp}.csr' 'fnbox-acme-${stamp}.der'`;
  const r = await execContainer(containerId, ['sh', '-lc', script], 25_000);
  if (r.exitCode !== 0 || !r.output.trim()) throw new AppError('FNBOX_CAPABILITY', `生成 CSR 失败（exit ${r.exitCode}）`, '检查 OpenResty 容器内 openssl');
  return r.output.trim();
}

export type Issued = { domain: string; cert: string; key: string; expiresAt: string; notBefore: string };

export async function issueDns01(domainInput: string, containerId: string, creds: AliyunCreds, progress: (msg: string) => void = () => undefined, altInput: string[] = []): Promise<Issued> {
  const domain = safeDomain(domainInput);
  const altDomains = altInput.map((x) => safeDomain(x)).filter((x) => x !== domain);
  const allDomains = [domain, ...altDomains];
  const acct = await account();
  const d = await directory();
  progress(`创建 ACME 订单（${allDomains.length} 个域名）…`);
  const orderRes = await postSigned(String(d.newOrder), { identifiers: allDomains.map((x) => ({ type: 'dns', value: x })) }, acct);
  const order = orderRes.json as Json | null;
  const authzUrls = (order?.authorizations as string[] | undefined) ?? [];
  const finalize = String(order?.finalize ?? '');
  if (!authzUrls.length || !finalize) throw new AppError('FNBOX_CAPABILITY', 'ACME 订单缺少授权或 finalize', '稍后重试');
  const challenges: Array<{ url: string; recordId: string; name: string; value: string }> = [];
  try {
    for (const authzUrl of authzUrls) {
      const azRes = await postSigned(authzUrl, null, acct);
      const az = azRes.json as Json | null;
      const status = String(az?.status ?? '');
      if (status === 'valid') continue;
      const items = (az?.challenges as Json[] | undefined) ?? [];
      const ch = items.find((x) => String(x.type) === 'dns-01');
      if (!ch?.url || !ch.token) throw new AppError('FNBOX_CAPABILITY', 'ACME 未提供 dns-01 挑战', '检查 ACME 服务');
      const keyAuth = `${String(ch.token)}.${acct.thumbprint}`;
      const value = b64(crypto.createHash('sha256').update(keyAuth).digest());
      const authDomain = String((az?.identifier as Json | undefined)?.value ?? domain);
      const name = `_acme-challenge.${authDomain}`;
      progress(`写入 TXT：${name}`);
      const recordId = await addTxt(authDomain, value, creds);
      challenges.push({ url: String(ch.url), recordId, name, value });
      progress('等待 DNS 传播…');
      await waitTxt(name, value);
      await postSigned(String(ch.url), {}, acct);
      progress('等待 ACME 校验…');
      let valid = false;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 2_000));
        const now = await postSigned(authzUrl, null, acct);
        const nj = now.json as Json | null;
        if (String(nj?.status) === 'valid') { valid = true; break; }
        if (String(nj?.status) === 'invalid') throw new AppError('FNBOX_CAPABILITY', `DNS 校验失败：${String((nj?.challenges as Json[] | undefined)?.find((x) => String(x.type) === 'dns-01')?.error ?? '').slice(0, 200)}`, '检查 TXT 记录与域名解析');
      }
      if (!valid) throw new AppError('FNBOX_CAPABILITY', 'ACME 校验超时', '稍后重试');
    }
    progress('生成私钥与 CSR…');
    const key = makeKey();
    const csrB64 = await makeCsr(containerId, domain, key, altDomains);
    progress('提交 CSR…');
    await postSigned(finalize, { csr: csrB64 }, acct);
    let certUrl = '';
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 2_000));
      const o = await postSigned(String(orderRes.headers.get('location') ?? ''), null, acct).catch(() => null);
      const oj = o?.json as Json | null;
      if (String(oj?.status) === 'valid' && oj?.certificate) { certUrl = String(oj.certificate); break; }
      if (String(oj?.status) === 'invalid') throw new AppError('FNBOX_CAPABILITY', 'ACME 订单失败', '检查域名状态');
    }
    if (!certUrl) throw new AppError('FNBOX_CAPABILITY', 'ACME 签发超时', '稍后重试');
    const certRes = await postSigned(certUrl, null, acct);
    const cert = certRes.body.trim();
    if (!cert.includes('BEGIN CERTIFICATE')) throw new AppError('FNBOX_CAPABILITY', 'ACME 未返回证书 PEM', '稍后重试');
    const pubKey = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
    const x = new crypto.X509Certificate(cert);
    const certPub = x.publicKey.export({ type: 'spki', format: 'der' });
    if (!Buffer.from(pubKey).equals(Buffer.from(certPub))) throw new AppError('FNBOX_CAPABILITY', '证书与私钥不匹配', '重新签发');
    return { domain, cert, key, expiresAt: new Date(x.validTo).toISOString(), notBefore: new Date(x.validFrom).toISOString() };
  } finally {
    for (const c of challenges) await delTxt(c.recordId, creds);
  }
}

export type AcmeAccountInfo = {
  exists: boolean;
  ca: 'letsencrypt' | 'letsencrypt-staging';
  directory: string;
  email: string;
  kid: string;
  thumbprint: string;
  keyType: 'EC P-256';
  createdAt: string;
  alreadyExists?: boolean;
};

export function normalizeAcmeCa(ca: string): 'letsencrypt' | 'letsencrypt-staging' {
  const value = String(ca ?? '').trim().toLowerCase();
  if (!value || value === 'letsencrypt' || value === 'prod') return 'letsencrypt';
  if (value === 'letsencrypt-staging' || value === 'staging') return 'letsencrypt-staging';
  throw new AppError('FNBOX_BAD_REQUEST', '不支持的 ACME CA', '当前支持 Let’s Encrypt 生产与预发环境');
}

export function normalizeAcmeEmail(email: string): string {
  const value = String(email ?? '').trim();
  if (!value) return '';
  if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new AppError('FNBOX_BAD_REQUEST', 'ACME 邮箱格式不正确', '填写可接收证书到期通知的邮箱，或留空');
  }
  return value;
}

function acmeDirectoryFor(ca: 'letsencrypt' | 'letsencrypt-staging'): string {
  return ca === 'letsencrypt-staging' ? STAGING_DIRECTORY : PROD_DIRECTORY;
}

export function acmeAccountStatus(): AcmeAccountInfo {
  const saved = readJson<Account | null>(ACCOUNT_FILE(), null);
  if (!saved?.kid || !saved.privateKey || !saved.jwk) {
    return { exists: false, ca: 'letsencrypt', directory: PROD_DIRECTORY, email: '', kid: '', thumbprint: '', keyType: 'EC P-256', createdAt: '' };
  }
  const directoryUrl = saved.directory || PROD_DIRECTORY;
  return {
    exists: true,
    ca: directoryUrl.includes('staging') ? 'letsencrypt-staging' : 'letsencrypt',
    directory: directoryUrl,
    email: saved.email ?? '',
    kid: saved.kid,
    thumbprint: saved.thumbprint,
    keyType: 'EC P-256',
    createdAt: saved.createdAt ?? ''
  };
}

export async function createAcmeAccount(input: { email?: string; ca?: string; force?: boolean; confirm?: string }, actor: string): Promise<AcmeAccountInfo> {
  if (input.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '创建或重建 ACME 账户需要 APPLY 确认词', '确认账户注册、私钥替换和审计影响后重试');
  }
  const ca = normalizeAcmeCa(input.ca ?? 'letsencrypt');
  const directoryUrl = acmeDirectoryFor(ca);
  const email = normalizeAcmeEmail(input.email ?? '');
  const existing = readJson<Account | null>(ACCOUNT_FILE(), null);
  if (existing?.kid && !input.force) {
    return { ...acmeAccountStatus(), alreadyExists: true };
  }
  if (existing?.kid) {
    const backup = dataPath(`acme-account.backup-${Date.now()}.json`);
    fs.renameSync(ACCOUNT_FILE(), backup);
  }
  const account = createAccount();
  const d = await directory(false, directoryUrl);
  const contact = email ? [`mailto:${email}`] : [];
  const res = await postSigned(String(d.newAccount), { termsOfServiceAgreed: true, contact }, account, true);
  const kid = res.headers.get('location') ?? '';
  if (!kid) throw new AppError('FNBOX_CAPABILITY', 'ACME 账号注册未返回 kid', '检查 ACME 服务状态');
  const out: Account = { ...account, kid, email, directory: directoryUrl, createdAt: new Date().toISOString() };
  writeJson(ACCOUNT_FILE(), out);
  audit(actor, 'certs.acme-account.create', ca, { email: email ? 'set' : 'empty', force: Boolean(input.force) });
  return acmeAccountStatus();
}

export async function updateAcmeAccountEmail(email: string, actor: string, confirm?: string): Promise<AcmeAccountInfo> {
  if (confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '更新 ACME 账户邮箱需要 APPLY 确认词', '确认会向 ACME CA 提交联系信息变更后重试');
  }
  const normalized = normalizeAcmeEmail(email);
  const saved = readJson<Account | null>(ACCOUNT_FILE(), null);
  if (!saved?.kid || !saved.privateKey || !saved.jwk) throw new AppError('FNBOX_NOT_FOUND', 'ACME 账户不存在', '先创建 ACME 账户');
  const res = await postSigned(saved.kid, { contact: normalized ? [`mailto:${normalized}`] : [] }, saved);
  if (res.status >= 400) throw new AppError('FNBOX_CAPABILITY', `ACME 邮箱更新失败：${res.body.slice(0, 240)}`, '检查 ACME 服务与账户状态');
  saved.email = normalized;
  writeJson(ACCOUNT_FILE(), saved);
  audit(actor, 'certs.acme-account.update-email', saved.kid.slice(0, 12), { email: normalized ? 'set' : 'cleared' });
  return acmeAccountStatus();
}

export function deleteAcmeAccount(actor: string, confirm?: string): { deleted: boolean } {
  if (confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '删除本地 ACME 账户需要 APPLY 确认词', '确认只删除本地账户配置和私钥、不删除已签发证书后重试');
  }
  const existed = fs.existsSync(ACCOUNT_FILE());
  fs.rmSync(ACCOUNT_FILE(), { force: true });
  audit(actor, 'certs.acme-account.delete', 'local', { existed });
  return { deleted: existed };
}
