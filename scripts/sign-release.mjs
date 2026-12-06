import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, 'dist');
const rel = path.join(root, 'release');
const keyFile = process.env.FNBOX_SIGN_KEY || path.join(os.homedir(), '.fnbox-release', 'ed25519.pem');
const pubFile = path.join(rel, 'update-public.pem');
if (!fs.existsSync(keyFile)) {
  console.error('缺少签名私钥：' + keyFile + '\n先运行 npm run keygen 或手动放置 Ed25519 PKCS8 PEM。');
  process.exit(2);
}
const priv = fs.readFileSync(keyFile);
const pub = crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' });
fs.mkdirSync(rel, { recursive: true });
fs.writeFileSync(pubFile, pub);

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const platforms = {};
for (const p of ['x86', 'arm']) {
  const f = path.join(dist, `fnbox_${pkg.version}_${p}.fpk.tar.gz`);
  if (!fs.existsSync(f)) continue;
  const buf = fs.readFileSync(f);
  platforms[p] = {
    url: `https://github.com/seven-XINZ/fnbox/releases/download/v${pkg.version}/fnbox_${pkg.version}_${p}.fpk.tar.gz`,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    size: buf.length,
  };
}
if (!Object.keys(platforms).length) { console.error('dist 中没有 FPK，请先 npm run release'); process.exit(2); }
const body = {
  version: pkg.version,
  channel: 'stable',
  publishedAt: new Date().toISOString(),
  minVersion: '1.2.0',
  configSchema: 1,
  platforms,
};
const data = crypto.sign(null, Buffer.from(stable(body)), priv).toString('base64');
const manifest = { ...body, signature: data };
fs.writeFileSync(path.join(rel, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(rel, 'SHA256SUMS.txt'), Object.entries(platforms).map(([k, v]) => `${v.sha256}  dist/fnbox_${pkg.version}_${k}.fpk.tar.gz`).join('\n') + '\n');
console.log(JSON.stringify(manifest, null, 2));

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
