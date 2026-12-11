import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execContainer, putArchive } from '../adapters/t3.js';
import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';
import { openSealed, seal } from '../core/secrets.js';
import { issueDns01 } from './acme.js';
import { openRestySnapshot, readSiteConfig, siteAction, type SiteActionInput } from './sites.js';

export type CertSource = 'upload' | 'selfsigned' | 'acme' | 'adopted';
export type CertRecord = { domain: string; source: CertSource; createdAt: string; certPath: string; keyPath: string; altNames?: string[]; accountId?: string; note?: string; autoRenew?: boolean };
export type ManagedCert = { domain: string; source: CertSource; createdAt: string; certPath: string; keyPath: string; altNames: string[]; issuer: string; subject: string; fingerprint: string; expiresAt: string; daysLeft: number; state: 'ok' | 'warn' | 'bad'; sites: string[]; note: string; autoRenew: boolean };

const META_FILE = () => dataPath('cert-meta.json');
const DNS_FILE = () => dataPath('dns-accounts.json');
const CERT_ROOT = '/www/fnbox-certs';
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251})$/;

type DnsRecord = { id: string; name: string; provider: 'aliyun'; zone: string; auth: string; enabled: boolean; createdAt: string; updatedAt: string };
type DnsPublic = { id: string; name: string; provider: 'aliyun'; zone: string; accessKeyId: string; enabled: boolean; updatedAt: string };

function domainOf(input: string): string {
  const d = String(input ?? '').trim().toLowerCase();
  if (!DOMAIN_RE.test(d) || d.includes('..') || !d.includes('.')) throw new AppError('FNBOX_BAD_REQUEST', '域名不合法', '填写类似 app.example.com 的完整域名');
  return d;
}

function certMeta(): Record<string, CertRecord> { return readJson<Record<string, CertRecord>>(META_FILE(), {}); }

function altNamesOf(input: string, primary: string): string[] {
  const list = String(input ?? '').split(/[\s,，;；]+/).map((x) => x.trim()).filter(Boolean);
  const out: string[] = [];
  for (const item of list) { const d = domainOf(item); if (d !== primary && !out.includes(d)) out.push(d); }
  if (out.length > 10) throw new AppError('FNBOX_BAD_REQUEST', '其他域名最多 10 个', '拆分为多张证书');
  return out;
}

function readLocalCert(domain: string): { cert: string; key: string } | null {
  try {
    const dir = dataPath('certs', domain);
    return { cert: fs.readFileSync(path.join(dir, 'fullchain.pem'), 'utf8'), key: fs.readFileSync(path.join(dir, 'privkey.pem'), 'utf8') };
  } catch { return null; }
}

function writeLocalCert(domain: string, cert: string, key: string): void {
  const dir = dataPath('certs', domain);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const certFile = path.join(dir, 'fullchain.pem'); const keyFile = path.join(dir, 'privkey.pem');
  const tc = `${certFile}.${process.pid}.tmp`; const tk = `${keyFile}.${process.pid}.tmp`;
  fs.writeFileSync(tc, cert, { mode: 0o600 }); fs.writeFileSync(tk, key, { mode: 0o600 });
  fs.renameSync(tc, certFile); fs.renameSync(tk, keyFile);
  fs.chmodSync(certFile, 0o600); fs.chmodSync(keyFile, 0o600);
}

async function certRoot(id: string): Promise<string> {
  const r = await execContainer(id, ['sh', '-lc', 'if [ -d /www ]; then printf /www; else printf /usr/local/openresty/nginx/conf; fi'], 8_000);
  if (r.exitCode !== 0) throw new AppError('FNBOX_CAPABILITY', '无法确定容器证书目录', '检查 OpenResty 容器');
  return `${r.output.trim()}/fnbox-certs`;
}

async function installToContainer(id: string, domain: string, cert: string, key: string): Promise<{ certPath: string; keyPath: string }> {
  const root = await certRoot(id);
  const dir = `${root}/${domain}`;
  const mk = await execContainer(id, ['sh', '-lc', `mkdir -p '${dir}' && chmod 700 '${dir}'`], 8_000);
  if (mk.exitCode !== 0) throw new AppError('FNBOX_CAPABILITY', '创建证书目录失败', '检查容器 /www 写权限');
  await putArchive(id, dir, [{ name: 'fullchain.pem', content: Buffer.from(cert, 'utf8') }, { name: 'privkey.pem', content: Buffer.from(key, 'utf8') }]);
  const chmod = await execContainer(id, ['sh', '-lc', `chmod 644 '${dir}/fullchain.pem' && chmod 600 '${dir}/privkey.pem'`], 8_000);
  if (chmod.exitCode !== 0) throw new AppError('FNBOX_CAPABILITY', '设置证书权限失败', '检查容器文件权限');
  return { certPath: `${dir}/fullchain.pem`, keyPath: `${dir}/privkey.pem` };
}

function parseCert(cert: string): { issuer: string; subject: string; fingerprint: string; expiresAt: string; daysLeft: number; state: 'ok' | 'warn' | 'bad' } {
  try {
    const x = new crypto.X509Certificate(cert);
    const at = new Date(x.validTo);
    const daysLeft = Math.ceil((at.getTime() - Date.now()) / 86_400_000);
    const cn = (x.issuer ?? '').split('\n').find((l) => l.startsWith('O='))?.slice(2) ?? (x.issuer ?? '').split('\n').find((l) => l.startsWith('CN='))?.slice(3) ?? x.issuer;
    const subject = (x.subject ?? '').split('\n').find((l) => l.startsWith('CN='))?.slice(3) ?? x.subject;
    return { issuer: cn, subject, fingerprint: String(x.fingerprint256 ?? '').replace(/:/g, '').toLowerCase(), expiresAt: at.toISOString(), daysLeft, state: daysLeft < 0 ? 'bad' : daysLeft <= 30 ? 'warn' : 'ok' };
  } catch {
    return { issuer: '', subject: '', fingerprint: '', expiresAt: '', daysLeft: -1, state: 'bad' };
  }
}

async function applyToSite(site: string, certPath: string, keyPath: string, input: SiteActionInput, adminPasswordOk: (s: string) => boolean, actor: string): Promise<void> {
  const file = String(site ?? '').trim();
  if (!file) return;
  const cur = await readSiteConfig(file);
  if (!/ssl_certificate\s+/.test(cur.content)) throw new AppError('FNBOX_PRECONDITION', `${cur.file} 没有 ssl_certificate，无法替换证书`, '先在站点配置中启用 HTTPS');
  let text = cur.content;
  const hasKey = /ssl_certificate_key\s+/.test(text);
  if (hasKey) text = text.replace(/ssl_certificate_key\s+[^;]+;/g, `ssl_certificate_key ${keyPath};`);
  const certLine = `ssl_certificate ${certPath};`;
  text = hasKey
    ? text.replace(/ssl_certificate\s+[^;]+;/g, certLine)
    : text.replace(/ssl_certificate\s+[^;]+;/g, `${certLine}\n    ssl_certificate_key ${keyPath};`);
  if (text === cur.content) throw new AppError('FNBOX_BAD_REQUEST', '配置未发生变化', '检查站点证书路径');
  const payload: SiteActionInput = { file: cur.file, content: text, enabled: cur.enabled };
  if (input.adminPassword !== undefined) payload.adminPassword = input.adminPassword;
  await siteAction('save', payload, adminPasswordOk, actor);
}

export async function managedCertificates(): Promise<ManagedCert[]> {
  const meta = certMeta();
  const snap = await openRestySnapshot();
  return Object.entries(meta).map(([domain, r]) => {
    const local = readLocalCert(domain);
    const parsed = local ? parseCert(local.cert) : { issuer: '', subject: '', fingerprint: '', expiresAt: '', daysLeft: -1, state: 'bad' as const };
    const sites = snap.sites.filter((s) => s.certificate === r.certPath).map((s) => s.file);
    return { domain, source: r.source, createdAt: r.createdAt, certPath: r.certPath, keyPath: r.keyPath, altNames: r.altNames ?? [], ...parsed, sites, note: r.note ?? '', autoRenew: r.autoRenew ?? (r.source === 'acme') };
  }).sort((a, b) => a.domain.localeCompare(b.domain));
}

export function certPem(domainInput: string): { cert: string; key: string } {
  const domain = domainOf(domainInput);
  const local = readLocalCert(domain);
  if (!local) throw new AppError('FNBOX_NOT_FOUND', '证书文件不存在', '刷新证书列表后重试');
  return local;
}

export function certUpdate(input: { domain?: string; note?: string; autoRenew?: boolean }): Record<string, unknown> {
  const domain = domainOf(String(input.domain ?? ''));
  const meta = certMeta();
  const rec = meta[domain];
  if (!rec) throw new AppError('FNBOX_NOT_FOUND', '证书不存在', '刷新证书列表后重试');
  if (input.note !== undefined) rec.note = String(input.note).slice(0, 120);
  if (input.autoRenew !== undefined) rec.autoRenew = Boolean(input.autoRenew) && rec.source === 'acme';
  meta[domain] = rec;
  writeJson(META_FILE(), meta);
  return { domain, note: rec.note ?? '', autoRenew: rec.autoRenew ?? rec.source === 'acme' };
}

export async function certUpload(input: { domain?: string; altNames?: string; cert?: string; key?: string; site?: string; adminPassword?: string; source?: CertSource }, adminPasswordOk: (s: string) => boolean, actor: string): Promise<Record<string, unknown>> {
  const domain = domainOf(String(input.domain ?? ''));
  const altNames = altNamesOf(String(input.altNames ?? ''), domain);
  const cert = String(input.cert ?? '').trim();
  const key = String(input.key ?? '').trim();
  if (!cert.includes('BEGIN CERTIFICATE') || cert.length < 300) throw new AppError('FNBOX_BAD_REQUEST', '证书 PEM 不完整', '粘贴包含 BEGIN CERTIFICATE 的完整证书链');
  if (!key.includes('PRIVATE KEY') || key.length < 100) throw new AppError('FNBOX_BAD_REQUEST', '私钥 PEM 不完整', '粘贴包含 PRIVATE KEY 的私钥');
  if (cert.length > 200_000 || key.length > 100_000) throw new AppError('FNBOX_BAD_REQUEST', '证书或私钥过大', '只保留必要证书链');
  const snap = await openRestySnapshot(true);
  if (!snap.container) throw new AppError('FNBOX_PRECONDITION', '未发现 OpenResty 容器', '先创建 OpenResty');
  const id = snap.container.id; const stamp = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const cf = `fnbox-cert-${stamp}.pem`; const kf = `fnbox-key-${stamp}.pem`;
  await putArchive(id, '/tmp', [{ name: cf, content: Buffer.from(cert, 'utf8') }, { name: kf, content: Buffer.from(key, 'utf8') }]);
  const check = await execContainer(id, ['sh', '-lc', `cd /tmp || exit 9
openssl x509 -in '${cf}' -noout -subject -issuer -enddate >/tmp/fnbox-cert-info-${stamp}.txt 2>&1 || exit 3
openssl x509 -in '${cf}' -noout -pubkey > /tmp/fnbox-cert-pub-${stamp} 2>/dev/null || exit 4
openssl pkey -in '${kf}' -pubout > /tmp/fnbox-key-pub-${stamp} 2>/dev/null || exit 5
cmp -s /tmp/fnbox-cert-pub-${stamp} /tmp/fnbox-key-pub-${stamp} || { echo FNBOX_KEY_MISMATCH; exit 6; }
openssl x509 -in '${cf}' -noout -checkhost '${domain}' 2>&1 || true
cat /tmp/fnbox-cert-info-${stamp}.txt
rm -f '${cf}' '${kf}' /tmp/fnbox-cert-pub-${stamp} /tmp/fnbox-key-pub-${stamp} /tmp/fnbox-cert-info-${stamp}.txt`], 20_000);
  if (check.exitCode !== 0) {
    throw new AppError('FNBOX_BAD_REQUEST', check.exitCode === 6 ? '证书与私钥不匹配' : `证书校验失败（exit ${check.exitCode}）：${check.output.trim().slice(0, 200)}`, '确认上传的是同一套证书与私钥 PEM');
  }
  const host = (check.output.match(/does (?:match|not match)/i)?.[0] ?? '').toLowerCase();
  if (host.includes('not match')) throw new AppError('FNBOX_BAD_REQUEST', `证书不包含域名 ${domain}`, '确认证书 Common Name / SAN 与域名一致');
  if (altNames.length) {
    try {
      const x = new crypto.X509Certificate(cert); const san = String(x.subjectAltName ?? '');
      const missing = altNames.filter((d) => !san.split(',').map((v) => v.trim()).includes(`DNS:${d}`));
      if (missing.length) throw new AppError('FNBOX_BAD_REQUEST', `证书 SAN 不包含：${missing.join('、')}`, '重新上传包含全部域名的证书');
    } catch (e) { if (e instanceof AppError) throw e; throw new AppError('FNBOX_BAD_REQUEST', '无法读取证书 SAN', '确认证书格式'); }
  }
  const installed = await installToContainer(id, domain, cert, key);
  writeLocalCert(domain, cert, key);
  const source: CertSource = input.source ?? 'upload';
  const meta = certMeta(); meta[domain] = { domain, source, createdAt: new Date().toISOString(), altNames, ...installed };
  writeJson(META_FILE(), meta);
  if (input.site) await applyToSite(String(input.site), installed.certPath, installed.keyPath, input, adminPasswordOk, actor);
  audit(actor, `certs.${source}`, `${snap.container.name}/${domain}`, { site: input.site ?? '', certPath: installed.certPath });
  return { domain, source, ...installed, checked: check.output.trim().slice(0, 400) };
}

async function selfSignGenerate(id: string, domain: string, days: number, altNames: string[] = []): Promise<{ cert: string; key: string; certPath: string; keyPath: string }> {
  const root = await certRoot(id); const dir = `${root}/${domain}`; const stamp = `${Date.now()}`;
  const san = [domain, ...altNames].map((d) => `DNS:${d}`).join(',');
  const script = `mkdir -p '${dir}' || exit 9
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout '${dir}/privkey.pem' -out '${dir}/fullchain.pem' -days ${days} -subj '/CN=${domain}' -addext 'subjectAltName=${san}' >/tmp/fnbox-self-${stamp}.log 2>&1 || { cat /tmp/fnbox-self-${stamp}.log; exit 3; }
chmod 700 '${dir}'; chmod 644 '${dir}/fullchain.pem'; chmod 600 '${dir}/privkey.pem'
printf '\\n@@@CERT\\n'; cat '${dir}/fullchain.pem'; printf '\\n@@@KEY\\n'; cat '${dir}/privkey.pem'; rm -f /tmp/fnbox-self-${stamp}.log`;
  const r = await execContainer(id, ['sh', '-lc', script], 25_000);
  if (r.exitCode !== 0) throw new AppError('FNBOX_CAPABILITY', `自签证书生成失败（exit ${r.exitCode}）：${r.output.trim().slice(0, 200)}`, '检查容器内 openssl');
  const m = r.output.match(/@@@CERT\n([\s\S]*?)\n@@@KEY\n([\s\S]*)$/);
  if (!m) throw new AppError('FNBOX_CAPABILITY', '自签证书输出不完整', '稍后重试');
  return { cert: m[1]!.trim(), key: m[2]!.trim(), certPath: `${dir}/fullchain.pem`, keyPath: `${dir}/privkey.pem` };
}

export async function certSelfSign(input: { domain?: string; altNames?: string; days?: number; site?: string; adminPassword?: string }, adminPasswordOk: (s: string) => boolean, actor: string): Promise<Record<string, unknown>> {
  const domain = domainOf(String(input.domain ?? ''));
  const altNames = altNamesOf(String(input.altNames ?? ''), domain);
  const days = Math.max(30, Math.min(825, Number(input.days ?? 365)));
  const snap = await openRestySnapshot(true); if (!snap.container) throw new AppError('FNBOX_PRECONDITION', '未发现 OpenResty 容器', '先创建 OpenResty');
  const id = snap.container.id;
  const r = await selfSignGenerate(id, domain, days, altNames);
  writeLocalCert(domain, r.cert, r.key);
  const meta = certMeta(); meta[domain] = { domain, source: 'selfsigned', createdAt: new Date().toISOString(), altNames, certPath: r.certPath, keyPath: r.keyPath };
  writeJson(META_FILE(), meta);
  if (input.site) await applyToSite(String(input.site), r.certPath, r.keyPath, input, adminPasswordOk, actor);
  audit(actor, 'certs.selfsign', `${snap.container.name}/${domain}`, { days, site: input.site ?? '', certPath: r.certPath });
  return { domain, source: 'selfsigned', days, ...parseCert(r.cert), certPath: r.certPath };
}

export async function certIssue(input: { domain?: string; altNames?: string; accountId?: string; site?: string; adminPassword?: string }, adminPasswordOk: (s: string) => boolean, actor: string): Promise<Record<string, unknown>> {
  const domain = domainOf(String(input.domain ?? ''));
  const altNames = altNamesOf(String(input.altNames ?? ''), domain);
  const list = dnsRecords(); const account = list.find((x) => x.id === String(input.accountId ?? ''));
  if (!account) throw new AppError('FNBOX_PRECONDITION', '请选择 DNS 账户', '先在 DNS 账户中创建阿里云密钥');
  if (!account.enabled) throw new AppError('FNBOX_PRECONDITION', 'DNS 账户已停用', '启用后再申请');
  let auth: { accessKeyId: string; accessKeySecret: string };
  try { auth = JSON.parse(openSealed(account.auth)) as { accessKeyId: string; accessKeySecret: string }; }
  catch { throw new AppError('FNBOX_CAPABILITY', 'DNS 账户密钥解密失败', '重新编辑 DNS 账户'); }
  const snap = await openRestySnapshot(true); if (!snap.container) throw new AppError('FNBOX_PRECONDITION', '未发现 OpenResty 容器', '先创建 OpenResty');
  const id = snap.container.id;
  const steps: string[] = [];
  const issued = await issueDns01(domain, id, { ...auth, zone: account.zone }, (m) => steps.push(m), altNames);
  const installed = await installToContainer(id, domain, issued.cert, issued.key);
  writeLocalCert(domain, issued.cert, issued.key);
  const meta = certMeta(); meta[domain] = { domain, source: 'acme', createdAt: new Date().toISOString(), altNames, accountId: account.id, ...installed };
  writeJson(META_FILE(), meta);
  try {
    if (input.site) await applyToSite(String(input.site), installed.certPath, installed.keyPath, input, adminPasswordOk, actor);
  } catch (e) {
    throw new AppError('FNBOX_PRECONDITION', `证书已签发，但应用到站点失败：${e instanceof Error ? e.message : String(e)}`, '证书已保存到证书库；请手动选择站点应用');
  }
  audit(actor, 'certs.issue', `${snap.container.name}/${domain}`, { account: account.name, site: input.site ?? '', certPath: installed.certPath, expiresAt: issued.expiresAt });
  return { domain, source: 'acme', ...parseCert(issued.cert), certPath: installed.certPath, steps };
}

export async function certDelete(input: { domain?: string; force?: boolean; confirm?: string; adminPassword?: string }, adminPasswordOk: (s: string) => boolean, actor: string): Promise<Record<string, unknown>> {
  const domain = domainOf(String(input.domain ?? ''));
  if (input.confirm !== 'DELETE') throw new AppError('FNBOX_PRECONDITION', '删除证书需要确认词 DELETE', '传入 confirm=DELETE');
  const meta = certMeta(); const rec = meta[domain];
  if (!rec) throw new AppError('FNBOX_NOT_FOUND', '证书库中没有该域名', '只删除 fnbox 管理的证书');
  const snap = await openRestySnapshot(true); if (!snap.container) throw new AppError('FNBOX_PRECONDITION', '未发现 OpenResty 容器', '先创建 OpenResty');
  const refs = snap.sites.filter((s) => s.certificate === rec.certPath);
  if (refs.length && !input.force) throw new AppError('FNBOX_PRECONDITION', `证书仍被 ${refs.map((x) => x.file).join('、')} 引用`, '先从站点配置替换证书，或传入 force=YES');
  const id = snap.container.id; const stamp = `${Date.now()}`; const trash = `${path.posix.dirname(rec.certPath)}/../.trash/${domain}.${stamp}`;
  const r = await execContainer(id, ['sh', '-lc', `root='${path.posix.dirname(path.posix.dirname(rec.certPath))}'; mkdir -p "$root/.trash"; mv '${path.posix.dirname(rec.certPath)}' "$root/.trash/${domain}.${stamp}"`], 12_000);
  if (r.exitCode !== 0) throw new AppError('FNBOX_CAPABILITY', `删除容器证书失败（exit ${r.exitCode}）`, '检查证书目录权限');
  delete meta[domain]; writeJson(META_FILE(), meta);
  try { fs.rmSync(dataPath('certs', domain), { recursive: true, force: true }); } catch { /* ignore */ }
  audit(actor, 'certs.delete', `${snap.container.name}/${domain}`, { trash, force: Boolean(input.force) });
  return { domain, trash, refs: refs.map((x) => x.file) };
}


type AdoptItem = { file: string; domain: string; status: 'adopted' | 'skipped' | 'failed'; reason?: string; certPath?: string };

function shQuote(v: string): string { return `'${v.replace(/'/g, `'\\''`)}'`; }

async function runCertAdopt(adminPassword: string, adminPasswordOk: (s: string) => boolean, actor: string): Promise<Record<string, unknown>> {
  const snap = await openRestySnapshot(true);
  if (!snap.container) throw new AppError('FNBOX_PRECONDITION', '未发现 OpenResty 容器', '先创建 OpenResty');
  const id = snap.container.id;
  const meta = certMeta();
  const items: AdoptItem[] = [];
  for (const site of snap.sites) {
    const domain = String((site as { domain?: string }).domain ?? site.file.replace(/\.conf$/i, '')).toLowerCase();
    if (!site.certificate) { items.push({ file: site.file, domain, status: 'skipped', reason: '未启用 HTTPS' }); continue; }
    if (site.certificate.startsWith(`${CERT_ROOT}/`)) { items.push({ file: site.file, domain, status: 'skipped', reason: '已由 fnbox 管理' }); continue; }
    if (!DOMAIN_RE.test(domain) || !domain.includes('.')) { items.push({ file: site.file, domain, status: 'skipped', reason: '文件名不是完整域名' }); continue; }
    const cur = await readSiteConfig(site.file);
    const certPath = cur.content.match(/ssl_certificate\s+([^;]+);/)?.[1]?.trim() ?? site.certificate;
    const keyMatch = cur.content.match(/ssl_certificate_key\s+([^;]+);/)?.[1]?.trim();
    const keyPath = keyMatch ?? certPath.replace(/fullchain\.pem$/i, 'privkey.pem');
    const r = await execContainer(id, ['sh', '-lc', `[ -f ${shQuote(certPath)} ] && [ -f ${shQuote(keyPath)} ] || exit 3
printf '@@@CERT\\n'; cat ${shQuote(certPath)}; printf '\\n@@@KEY\\n'; cat ${shQuote(keyPath)}`], 20_000);
    if (r.exitCode !== 0) { items.push({ file: site.file, domain, status: 'failed', reason: `读取证书或私钥失败（exit ${r.exitCode}）` }); continue; }
    const m = r.output.match(/@@@CERT\n([\s\S]*?)\n@@@KEY\n([\s\S]*)$/);
    if (!m) { items.push({ file: site.file, domain, status: 'failed', reason: '证书输出不完整' }); continue; }
    const cert = m[1]!.trim(); const key = m[2]!.trim();
    const parsed = parseCert(cert);
    if (parsed.state === 'bad') { items.push({ file: site.file, domain, status: 'skipped', reason: '证书已过期或无法解析' }); continue; }
    if (meta[domain]?.certPath && !meta[domain]!.certPath.startsWith(`${CERT_ROOT}/`)) { /* replace stale local record */ }
    try {
      const out = await certUpload({ domain, cert, key, site: site.file, adminPassword, source: 'adopted' }, adminPasswordOk, actor);
      const cp = String(out.certPath ?? '');
      items.push({ file: site.file, domain, status: 'adopted', certPath: cp });
    } catch (e) {
      items.push({ file: site.file, domain, status: 'failed', reason: e instanceof Error ? e.message : String(e) });
    }
  }
  const ok = items.filter((x) => x.status === 'adopted').length;
  const skipped = items.filter((x) => x.status === 'skipped').length;
  const failed = items.filter((x) => x.status === 'failed').length;
  audit(actor, 'certs.adopt-all', `${snap.container.name}`, { ok, skipped, failed });
  return { adopted: ok, skipped, failed, items };
}


export type AdoptJob = { state: 'idle' | 'running' | 'done' | 'failed'; startedAt?: string; finishedAt?: string; result?: Record<string, unknown>; error?: string };
let adoptJob: AdoptJob = { state: 'idle' };

export function certAdoptStatus(): AdoptJob { return { ...adoptJob }; }

export function startCertAdopt(adminPassword: string, adminPasswordOk: (s: string) => boolean, actor: string): AdoptJob {
  if (adoptJob.state === 'running') throw new AppError('FNBOX_PRECONDITION', '已有证书接管任务在运行', '等待当前任务结束后再试');
  adoptJob = { state: 'running', startedAt: new Date().toISOString() };
  const started = adoptJob;
  void runCertAdopt(adminPassword, adminPasswordOk, actor)
    .then((result) => { adoptJob = { state: 'done', startedAt: started.startedAt ?? new Date().toISOString(), finishedAt: new Date().toISOString(), result }; })
    .catch((e) => { adoptJob = { state: 'failed', startedAt: started.startedAt ?? new Date().toISOString(), finishedAt: new Date().toISOString(), error: e instanceof Error ? e.message : String(e) }; });
  return { ...adoptJob };
}

function dnsRecords(): DnsRecord[] { return readJson<DnsRecord[]>(DNS_FILE(), []); }

export function dnsAccounts(): DnsPublic[] {
  return dnsRecords().map((r) => {
    let accessKeyId = '';
    try { accessKeyId = String((JSON.parse(openSealed(r.auth)) as { accessKeyId?: string }).accessKeyId ?? ''); } catch { accessKeyId = '解密失败'; }
    return { id: r.id, name: r.name, provider: r.provider, zone: r.zone, accessKeyId: accessKeyId ? `${accessKeyId.slice(0, 4)}••••` : '', enabled: r.enabled, updatedAt: r.updatedAt };
  });
}

export function dnsSave(input: { action?: string; id?: string; name?: string; zone?: string; accessKeyId?: string; accessKeySecret?: string; enabled?: boolean }, actor: string): Record<string, unknown> {
  const list = dnsRecords(); const action = String(input.action ?? 'create');
  if (action === 'delete') {
    const id = String(input.id ?? ''); const i = list.findIndex((x) => x.id === id);
    if (i < 0) throw new AppError('FNBOX_NOT_FOUND', 'DNS 账户不存在', '刷新后重试');
    const [removed] = list.splice(i, 1); writeJson(DNS_FILE(), list);
    audit(actor, 'dns.delete', removed?.name ?? id, { zone: removed?.zone ?? '' });
    return { deleted: id };
  }
  const name = String(input.name ?? '').trim().slice(0, 64);
  const zone = String(input.zone ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!name) throw new AppError('FNBOX_BAD_REQUEST', '账户名称不能为空', '填写易识别的名称');
  if (!DOMAIN_RE.test(zone) || !zone.includes('.')) throw new AppError('FNBOX_BAD_REQUEST', 'DNS 区域不合法', '填写如 xinz.fun 的根域名');
  const accessKeyId = String(input.accessKeyId ?? '').trim();
  const accessKeySecret = String(input.accessKeySecret ?? '').trim();
  const existing = action === 'update' ? list.find((x) => x.id === String(input.id ?? '')) : null;
  if (action === 'update' && !existing) throw new AppError('FNBOX_NOT_FOUND', 'DNS 账户不存在', '刷新后重试');
  if (!accessKeyId || !accessKeySecret) throw new AppError('FNBOX_BAD_REQUEST', 'AccessKey ID 与 Secret 都要填写', '阿里云 RAM 用户需具备 DNS 读写权限');
  const now = new Date().toISOString();
  const rec: DnsRecord = {
    id: existing?.id ?? crypto.randomUUID(), name, provider: 'aliyun', zone,
    auth: seal(JSON.stringify({ accessKeyId, accessKeySecret })), enabled: input.enabled !== false,
    createdAt: existing?.createdAt ?? now, updatedAt: now,
  };
  if (existing) Object.assign(existing, rec); else list.push(rec);
  writeJson(DNS_FILE(), list);
  audit(actor, existing ? 'dns.update' : 'dns.create', name, { zone, provider: 'aliyun' });
  return { id: rec.id, name, zone, enabled: rec.enabled };
}

export async function batchApplyCert(files: string[], certDomain: string, actor: string, adminPasswordOk: (s: string) => boolean): Promise<Record<string, unknown>> {
  const domain = domainOf(certDomain);
  const rec = certMeta()[domain];
  if (!rec) throw new AppError('FNBOX_NOT_FOUND', '证书库中没有该域名', '先在证书页申请或上传');
  if (!files.length) throw new AppError('FNBOX_BAD_REQUEST', '没有选中站点', '先勾选站点');
  const results: Array<{ file: string; ok: boolean; reason?: string }> = [];
  for (const file of [...new Set(files)].slice(0, 20)) {
    try { await applyToSite(file, rec.certPath, rec.keyPath, {}, adminPasswordOk, actor); results.push({ file, ok: true }); }
    catch (e) { results.push({ file, ok: false, reason: e instanceof Error ? e.message : String(e) }); }
  }
  const okCount = results.filter((x) => x.ok).length;
  audit(actor, 'certs.batch-apply', domain, { total: results.length, ok: okCount });
  return { domain, total: results.length, ok: okCount, failed: results.length - okCount, results };
}


export async function renewDueCerts(actor = 'scheduler'): Promise<Record<string, unknown>> {
  const due = (await managedCertificates()).filter((c) => c.source === 'acme' && c.daysLeft <= 30);
  const meta = certMeta(); const renewed: string[] = []; const skipped: string[] = []; const failed: Array<{ domain: string; reason: string }> = [];
  for (const c of due) {
    const rec = meta[c.domain];
    if (!rec?.accountId) { skipped.push(c.domain); continue; }
    try {
      await certIssue({ domain: c.domain, altNames: (rec.altNames ?? []).join(','), accountId: rec.accountId }, () => true, actor);
      renewed.push(c.domain);
    } catch (e) { failed.push({ domain: c.domain, reason: e instanceof Error ? e.message : String(e) }); }
  }
  audit(actor, 'certs.renew', `${renewed.length}/${due.length}`, { renewed, skipped, failed });
  return { due: due.length, renewed, skipped, failed };
}
