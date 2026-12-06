import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const DEFAULT_MANIFEST = 'https://api.github.com/repos/seven-XINZ/fnbox/contents/release/manifest.json?ref=main';
const MAX_BYTES = 120 * 1024 * 1024;

function publicKey() {
  return fs.readFileSync(new URL('../../release/update-public.pem', import.meta.url), 'utf8').trim();
}

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function verifyManifest(manifest, key = publicKey()) {
  if (!manifest || typeof manifest !== 'object') throw new Error('更新清单为空');
  const sig = String(manifest.signature || '');
  if (!sig) throw new Error('更新清单缺少签名');
  const body = { ...manifest };
  delete body.signature;
  const ok = crypto.verify(null, Buffer.from(stableJson(body)), crypto.createPublicKey(key), Buffer.from(sig, 'base64'));
  if (!ok) throw Object.assign(new Error('更新清单签名无效，已拒绝'), { code: 'UPDATE_BAD_SIGNATURE' });
  return body;
}

function platformInfo(manifest, platform = process.arch === 'arm64' ? 'arm' : 'x86') {
  const p = manifest.platforms?.[platform];
  if (!p || !p.url || !p.sha256) throw Object.assign(new Error('清单没有当前平台的发布物'), { code: 'UPDATE_NO_PLATFORM' });
  const u = new URL(p.url);
  if (u.protocol !== 'https:') throw Object.assign(new Error('更新地址必须为 HTTPS'), { code: 'UPDATE_BAD_URL' });
  if (!/^github\.com$|^raw\.githubusercontent\.com$|^objects\.githubusercontent\.com$|^api\.github\.com$/.test(u.hostname)) {
    throw Object.assign(new Error('更新地址不是受信任的 GitHub 域'), { code: 'UPDATE_BAD_HOST' });
  }
  return { ...p, platform };
}

const TRUSTED_HOST = /^(github\.com|raw\.githubusercontent\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com|api\.github\.com)$/;

function assertTrusted(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !TRUSTED_HOST.test(u.hostname)) {
    throw Object.assign(new Error('更新链路必须为受信任的 GitHub HTTPS 地址'), { code: 'UPDATE_BAD_URL' });
  }
  return u;
}

function manifestUrl() {
  const env = String(process.env.FNBOX_UPDATE_MANIFEST || '').trim();
  if (env) {
    const u = new URL(env);
    if (u.protocol !== 'https:' || !/^raw\.githubusercontent\.com$|^github\.com$|^api\.github\.com$/.test(u.hostname)) throw new Error('FNBOX_UPDATE_MANIFEST 必须是 GitHub HTTPS 地址');
    u.searchParams.set('t', String(Date.now()));
    return u.toString();
  }
  const u = new URL(DEFAULT_MANIFEST);
  u.searchParams.set('t', String(Date.now()));
  return u.toString();
}

export async function fetchManifest() {
  const r = await fetch(manifestUrl(), { redirect: 'follow', signal: AbortSignal.timeout(12000), headers: { 'cache-control': 'no-cache', accept: 'application/vnd.github.raw', 'user-agent': 'fnbox-update' } });
  assertTrusted(r.url);
  if (!r.ok) throw Object.assign(new Error('读取更新清单失败 HTTP ' + r.status), { code: 'UPDATE_FETCH' });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { throw Object.assign(new Error('更新清单不是合法 JSON'), { code: 'UPDATE_BAD_MANIFEST' }); }
  return verifyManifest(data);
}

export function compareVersion(a, b) {
  const pa = String(a || '0').split('.').map((x) => Number(x) || 0);
  const pb = String(b || '0').split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

export async function downloadVerified(info, target, key) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  assertTrusted(info.url);
  const r = await fetch(info.url, { redirect: 'follow', signal: AbortSignal.timeout(120000) });
  assertTrusted(r.url);
  if (!r.ok) throw Object.assign(new Error('下载更新包失败 HTTP ' + r.status), { code: 'UPDATE_DOWNLOAD' });
  const len = Number(r.headers.get('content-length') || 0);
  if (len && len > MAX_BYTES) throw Object.assign(new Error('更新包超过大小上限'), { code: 'UPDATE_TOO_BIG' });
  const tmp = target + '.part';
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp));
  const size = fs.statSync(tmp).size;
  if (size > MAX_BYTES) { fs.rmSync(tmp, { force: true }); throw Object.assign(new Error('更新包超过大小上限'), { code: 'UPDATE_TOO_BIG' }); }
  const sha = crypto.createHash('sha256').update(fs.readFileSync(tmp)).digest('hex');
  if (sha !== info.sha256) {
    fs.rmSync(tmp, { force: true });
    throw Object.assign(new Error('更新包 SHA256 不匹配，可能被篡改'), { code: 'UPDATE_BAD_SHA' });
  }
  fs.renameSync(tmp, target);
  return { path: target, sha256: sha, size };
}
