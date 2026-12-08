#!/usr/bin/env node
/**
 * 上架包结构校验：签名、清单、校验和、禁止文件。
 * 用法：node scripts/verify-store-package.mjs <signed.fpk> <x86|arm>
 *
 * 注意：本脚本只校验结构与 manifest 自洽，不替代 fnOS 平台的证书归属/注销在线校验。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.resolve(process.argv[2] || '');
const platform = String(process.argv[3] || '').toLowerCase();
let errors = 0;
let warnings = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => { errors++; console.log(`  ✗ ${m}`); };
const warn = (m) => { warnings++; console.log(`  ! ${m}`); };

if (!file || !fs.existsSync(file)) {
  console.error('用法：node scripts/verify-store-package.mjs <signed.fpk> <x86|arm>');
  process.exit(2);
}
if (!['x86', 'arm'].includes(platform)) {
  console.error('平台参数必须是 x86 或 arm');
  process.exit(2);
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function tarList(args, input) {
  return spawnSync('tar', args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, input });
}
function tarRead(archive, member) {
  const r = spawnSync('tar', ['xzf', archive, '-O', member], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : '';
}

console.log(`审查包：${file}`);
const outer = tarList(['tzf', file]);
if (outer.status !== 0) {
  console.error('不是合法 tar.gz：' + String(outer.stderr || '').trim());
  process.exit(1);
}
const entries = outer.stdout.split('\n').filter(Boolean);
for (const need of ['manifest', 'app.tgz', 'ICON_256.PNG', 'cmd/main', 'config/privilege']) {
  entries.includes(need) ? ok(`包含 ${need}`) : bad(`缺少 ${need}`);
}
for (const need of ['META-INF/signature.json', 'META-INF/checksums.json', 'META-INF/developer.crt']) {
  entries.includes(need) ? ok(`签名文件 ${need}`) : bad(`缺少签名文件 ${need}（当前包不能提交商店）`);
}

const manifest = tarRead(file, 'manifest');
const field = (name) => {
  const m = manifest.match(new RegExp(`^${name}\\s*=\\s*(.+)$`, 'm'));
  return m ? m[1].trim() : '';
};
const version = field('version');
const mPlatform = field('platform');
const appname = field('appname');
const checksum = field('checksum');
const displayName = field('display_name');

appname === 'fnbox' ? ok('appname = fnbox') : bad(`appname 异常：${appname}`);
version === pkg.version ? ok(`版本 ${version} 与 package.json 一致`) : bad(`版本 ${version} 与 package.json ${pkg.version} 不一致`);
mPlatform === platform ? ok(`平台 ${platform}`) : bad(`manifest 平台 ${mPlatform}，期望 ${platform}`);

const appTgz = path.join(path.dirname(file), '.fnbox-app.tgz');
fs.writeFileSync(appTgz, spawnSync('tar', ['xzf', file, '-O', 'app.tgz'], { maxBuffer: 128 * 1024 * 1024 }).stdout);
const actual = crypto.createHash('md5').update(fs.readFileSync(appTgz)).digest('hex');
fs.rmSync(appTgz, { force: true });
actual === checksum ? ok(`app.tgz MD5 ${actual}`) : bad(`checksum 不匹配：manifest=${checksum} actual=${actual}`);

const cert = tarRead(file, 'META-INF/developer.crt');
cert.includes('BEGIN CERTIFICATE') ? ok('developer.crt 为 PEM 证书') : bad('developer.crt 不是 PEM 证书');
const sig = tarRead(file, 'META-INF/signature.json');
sig.trim().length > 0 ? ok('signature.json 非空') : bad('signature.json 为空');

const inner = spawnSync('tar', ['xzf', file, '-O', 'app.tgz'], { maxBuffer: 128 * 1024 * 1024 });
const list = tarList(['tzf', '-'], inner.stdout);
const files = (list.stdout || '').split('\n').filter(Boolean);

const forbidden = [
  'docs/fnbox-regions.csv',
  'docs/geoip-sample-report.json',
  'etc/auth.env',
  'var/',
  '.git/',
];
for (const f of forbidden) {
  files.some((x) => x === f || x.startsWith(f)) ? bad(`app.tgz 不应包含 ${f}`) : ok(`app.tgz 不含 ${f}`);
}
files.some((x) => x.includes('docs/screenshots/')) ? bad('app.tgz 包含验收截图') : ok('app.tgz 不含验收截图');
files.some((x) => x.endsWith('/key.pem') || x.endsWith('/developer.key')) ? bad('app.tgz 包含私钥文件') : ok('app.tgz 不含私钥文件');
if (platform === 'arm') {
  files.includes('server/lib/check_token_shim.so') ? bad('arm 包包含 x86-64 shim') : ok('arm 包不含 x86-64 shim');
} else {
  files.includes('server/lib/check_token_shim.so') ? warn('x86 包含未公开源码的 check_token_shim.so，需补源码/许可或移除') : ok('x86 未包含 native shim');
}

if (displayName.includes('飞牛')) warn(`display_name“${displayName}”含“飞牛”商标，需改名或取得授权`);
if (field('checkport') === 'false' && field('service_port')) warn('固定端口却 checkport=false，建议改为 true 或去掉固定端口');

console.log(`\n结果：${errors ? `${errors} 项失败` : '结构校验通过'}${warnings ? `，${warnings} 项警告` : ''}`);
process.exit(errors ? 1 : 0);
