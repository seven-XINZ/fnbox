import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIST = path.join(ROOT, 'dist');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const platformArg = arg('platform', 'x86');
const version = arg('version', PKG.version);

function octal(v, w) { return Math.max(0, Math.floor(v)).toString(8).padStart(w - 1, '0') + '\0'; }
function tarHeader(name, size, mode, type, mtime) {
  const b = Buffer.alloc(512, 0); let nm = name; let prefix = '';
  if (Buffer.byteLength(nm) > 100) { const parts = nm.split('/'); prefix = parts.shift(); nm = parts.join('/'); }
  b.write(nm, 0, 100); b.write(octal(mode & 0o7777, 7), 100, 8); b.write(octal(0, 7), 108, 8); b.write(octal(0, 7), 116, 8);
  b.write(octal(size, 11), 124, 12); b.write(octal(mtime, 11), 136, 12); b.fill(' ', 148, 156); b.write(type, 156, 1);
  b.write('ustar\0', 257, 6); b.write('00', 263, 2); b.write('root', 265, 32); b.write('root', 297, 32); b.write(prefix, 345, 155);
  let sum = 0; for (const x of b) sum += x; b.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8); return b;
}
function walk(dir, base = '') {
  const out = [];
  for (const it of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = base ? `${base}/${it.name}` : it.name; const full = path.join(dir, it.name);
    if (it.isDirectory()) { out.push({ name: rel + '/', type: '5', mode: 0o755, size: 0, full }); out.push(...walk(full, rel)); }
    else if (it.isFile()) out.push({ name: rel, type: '0', mode: (rel.startsWith('cmd/') || rel === 'main' || it.name === 'fnos-cli') ? 0o755 : 0o644, size: fs.statSync(full).size, full });
  }
  return out;
}
function tarGz(dir) {
  const chunks = []; const mtime = 0;
  for (const e of walk(dir)) { chunks.push(tarHeader(e.name, e.size, e.mode, e.type, mtime)); if (e.type === '0') { const d = fs.readFileSync(e.full); chunks.push(d); const pad = (512 - d.length % 512) % 512; if (pad) chunks.push(Buffer.alloc(pad)); } }
  chunks.push(Buffer.alloc(1024)); return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}
function copy(src, dst) { fs.cpSync(src, dst, { recursive: true }); }
function must(p) { if (!fs.existsSync(p)) { console.error(`缺少 ${p}`); process.exit(1); } }

// 组装“运行时载荷目录”：server/（dist/public/data/bin）、桌面 ui/、package.json、LICENSE、openapi.json、PRIVACY.md。
// 该目录会被打成 app.tgz：既嵌入外层 FPK 供飞牛应用中心安装向导/解包使用，也产出独立热更新载荷。
function stagePayload(platform) {
  const arch = platform === 'x86' ? 'x64' : 'arm64';
  const dir = path.join(DIST, '.stage', 'app');
  fs.rmSync(dir, { recursive: true, force: true });
  copy(path.join(ROOT, 'app/server'), path.join(dir, 'server'));
  const cli = path.join(ROOT, 'vendor', 'fnos-cli', `fnos-cli-linux-${arch}`);
  must(cli);
  const cliDir = path.join(dir, 'server', 'bin', `linux-${arch}`);
  fs.mkdirSync(cliDir, { recursive: true });
  fs.copyFileSync(cli, path.join(cliDir, 'fnos-cli'));
  fs.chmodSync(path.join(cliDir, 'fnos-cli'), 0o755);
  copy(path.join(ROOT, 'app/ui'), path.join(dir, 'ui'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ ...PKG, version, devDependencies: {} }, null, 2));
  for (const f of ['LICENSE', 'PRIVACY.md', 'openapi.json']) if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  return dir;
}

function buildOne(platform) {
  const arch = platform === 'x86' ? 'x64' : 'arm64';
  const payloadDir = stagePayload(platform);
  const payloadTgz = tarGz(payloadDir);
  const md5 = crypto.createHash('md5').update(payloadTgz).digest('hex');

  // 独立载荷包：仅产出到 dist/，供 deploy/remote/deploy-remote-hot.sh 等热更新场景使用。
  const appTgzName = `fnbox_${version}_app_${platform}.tgz`;
  fs.writeFileSync(path.join(DIST, appTgzName), payloadTgz);

  // 组装 FPK 根目录：飞牛应用中心会先把外层 FPK 解到
  // 系统数据卷下的 appcenter-downloads/<app>-<version>-tpk/，并在安装向导阶段打开根级 app.tgz。
  // 因此外层必须保留 app.tgz；server/ui/package.json 等运行时文件只放在 app.tgz 内。
  const pkg = path.join(DIST, '.stage', platform);
  fs.rmSync(pkg, { recursive: true, force: true });
  for (const d of ['cmd', 'config', 'wizard']) { must(path.join(ROOT, d)); copy(path.join(ROOT, d), path.join(pkg, d)); }
  for (const f of ['ICON.PNG', 'ICON_256.PNG', 'manifest']) { must(path.join(ROOT, f)); fs.copyFileSync(path.join(ROOT, f), path.join(pkg, f)); }
  fs.writeFileSync(path.join(pkg, 'app.tgz'), payloadTgz);

  // 外层结构自检：应用中心向导、生命周期脚本和桌面入口所需文件必须在 FPK 根级。
  for (const rel of ['app.tgz', 'cmd/main', 'cmd/common.sh', 'config/privilege', 'config/resource', 'wizard/install', 'wizard/upgrade', 'ICON.PNG', 'ICON_256.PNG', 'manifest']) {
    must(path.join(pkg, rel));
  }
  if (fs.existsSync(path.join(pkg, 'server')) || fs.existsSync(path.join(pkg, 'ui'))) {
    throw new Error('外层 FPK 不应直铺 server/ui；请将运行时载荷放入 app.tgz');
  }

  // 内层载荷自检：真实启动入口、前端静态资源、原生引擎和桌面配置必须存在。
  const payloadMembers = execFileSync('tar', ['-tzf', path.join(pkg, 'app.tgz')], { encoding: 'utf8' })
    .split(/\r?\n/).filter(Boolean);
  for (const rel of ['server/dist/index.js', 'server/public/index.html', `server/bin/linux-${arch}/fnos-cli`, 'ui/config', 'package.json']) {
    if (!payloadMembers.includes(rel)) throw new Error(`app.tgz 缺少 ${rel}`);
  }
  if (payloadMembers.includes('server/dist/core/password.js')) {
    throw new Error('app.tgz 残留已删除的额外管理员口令模块');
  }
  if (fs.existsSync(path.join(payloadDir, 'openapi.json')) && fs.readFileSync(path.join(payloadDir, 'openapi.json'), 'utf8').includes('adminPassword')) {
    throw new Error('app.tgz 的 OpenAPI 仍声明旧管理员口令字段');
  }

  let m = fs.readFileSync(path.join(pkg, 'manifest'), 'utf8');
  m = m.replace(/^version\s*=.*$/m, `version         = ${version}`)
       .replace(/^platform\s*=.*$/m, `platform        = ${platform}`)
       .replace(/^checksum\s*=.*$/m, `checksum        = ${md5}`);
  fs.writeFileSync(path.join(pkg, 'manifest'), m);

  const out = path.join(DIST, `fnbox_${version}_${platform}.fpk`);
  const buf = tarGz(pkg); fs.writeFileSync(out, buf); fs.writeFileSync(out + '.tar.gz', buf);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  console.log(`[fpk] ${path.basename(out)} ${(buf.length / 1024 / 1024).toFixed(2)}MB outer-app-tgz=${(payloadTgz.length / 1024 / 1024).toFixed(2)}MB payload-md5=${md5} sha256=${sha}`);
  console.log(`[fpk] 独立热更新载荷 ${appTgzName} ${(payloadTgz.length / 1024 / 1024).toFixed(2)}MB`);
  return { name: path.basename(out), sha, md5 };
}
fs.mkdirSync(DIST, { recursive: true });
const ps = platformArg === 'both' ? ['x86', 'arm'] : [platformArg];
if (!ps.every((p) => p === 'x86' || p === 'arm')) { console.error('platform 必须为 x86/arm/both'); process.exit(1); }
const out = ps.map(buildOne);
fs.writeFileSync(path.join(DIST, 'SHA256SUMS.txt'), out.map((o) => `${o.sha}  ${o.name}\n`).join(''));
console.log('完成：dist/');
