#!/usr/bin/env node
/**
 * 零依赖 .fpk 打包器（fnbox）。
 *
 * fpk 本质是 tar.gz：
 *   manifest      key=value 清单（含 app.tgz 的 md5）
 *   app.tgz       应用可执行文件（解压到 TRIM_APPDEST）
 *   cmd/ config/ wizard/ ui/  生命周期脚本与桌面入口
 *   ICON.PNG / ICON_256.PNG
 *
 * 用法：
 *   node scripts/build-fpk.mjs
 *   node scripts/build-fpk.mjs --platform arm
 *   node scripts/build-fpk.mjs --platform both
 *   node scripts/build-fpk.mjs --version 1.0.1
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FPK_DIR = path.join(ROOT, 'fpk');
const DIST = path.join(ROOT, 'dist');

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const platformArg = arg('platform', 'x86');
const versionArg = arg('version', '');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/* ------------------------------------------------------------------ */
/* 极简 tar 写入（ustar）                                              */
/* ------------------------------------------------------------------ */

function octal(value, width) {
  return Math.max(0, Math.floor(value)).toString(8).padStart(width - 1, '0') + '\0';
}

function tarHeader(name, size, mode, type, mtime) {
  const buf = Buffer.alloc(512, 0);
  let nm = name;
  let prefix = '';

  if (Buffer.byteLength(nm) > 100) {
    const parts = nm.split('/');
    prefix = parts.shift();
    nm = parts.join('/');
    while (Buffer.byteLength(prefix) > 155 && parts.length > 1) {
      prefix = prefix.split('/').slice(1).join('/');
    }
  }

  buf.write(nm, 0, 100, 'utf8');
  buf.write(octal(mode & 0o7777, 7), 100, 8, 'ascii');
  buf.write(octal(0, 7), 108, 8, 'ascii');
  buf.write(octal(0, 7), 116, 8, 'ascii');
  buf.write(octal(size, 11), 124, 12, 'ascii');
  buf.write(octal(mtime, 11), 136, 12, 'ascii');
  buf.fill(' ', 148, 156);
  buf.write(type, 156, 1, 'ascii');
  buf.write('ustar\0', 257, 6, 'ascii');
  buf.write('00', 263, 2, 'ascii');
  buf.write('root', 265, 32, 'ascii');
  buf.write('root', 297, 32, 'ascii');
  buf.write(octal(0, 7), 329, 8, 'ascii');
  buf.write(octal(0, 7), 337, 8, 'ascii');
  buf.write(prefix, 345, 155, 'utf8');

  let sum = 0;
  for (const b of buf) sum += b;
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return buf;
}

function walkTar(dir, base = '') {
  const entries = [];
  const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const item of items) {
    const rel = base ? `${base}/${item.name}` : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      entries.push({ name: `${rel}/`, type: '5', mode: 0o755, size: 0, full });
      entries.push(...walkTar(full, rel));
    } else if (item.isFile()) {
      const isScript = item.name === 'main' || rel.startsWith('cmd/') || /\.sh$/.test(item.name);
      entries.push({
        name: rel,
        type: '0',
        mode: isScript ? 0o755 : 0o644,
        size: fs.statSync(full).size,
        full,
      });
    }
  }
  return entries;
}

function tarBuffer(dir) {
  const chunks = [];
  // 可复现构建：默认固定 mtime（可用 SOURCE_DATE_EPOCH 复现历史构建）
  const mtime = Math.max(0, Number(process.env.SOURCE_DATE_EPOCH || 0) || 0);
  for (const entry of walkTar(dir)) {
    chunks.push(tarHeader(entry.name, entry.size, entry.mode, entry.type, mtime));
    if (entry.type === '0') {
      const data = fs.readFileSync(entry.full);
      chunks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad) chunks.push(Buffer.alloc(pad, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

const tarGz = (dir) => zlib.gzipSync(tarBuffer(dir), { level: 9 });

/* ------------------------------------------------------------------ */
/* 构建                                                                */
/* ------------------------------------------------------------------ */

function copyDir(src, dest) {
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (p) => !p.includes(`${path.sep}.git${path.sep}`) && !p.endsWith('.log') && !p.split(path.sep).includes('screenshots') && !p.endsWith('fnbox-regions.csv') && !p.endsWith('geoip-sample-report.json'),
  });
}

function assertFile(file) {
  if (!fs.existsSync(file)) {
    console.error(`[build-fpk] 缺少必需文件：${path.relative(ROOT, file)}`);
    process.exit(1);
  }
}

function buildAppTgz(appDir, appVersion, platform) {
  // 应用本体：server + web + data + package.json（零第三方依赖，无需 node_modules）
  fs.mkdirSync(appDir, { recursive: true });
  copyDir(path.join(ROOT, 'server'), path.join(appDir, 'server'));
  copyDir(path.join(ROOT, 'web'), path.join(appDir, 'web'));
  copyDir(path.join(ROOT, 'data'), path.join(appDir, 'data'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ ...pkg, version: appVersion }, null, 2) + '\n');
  // 不把内部 docs 打进应用包；上架包只保留运行所需文件、许可与发布清单。
  for (const extra of ['README.md', 'LICENSE', 'release', 'openapi.json', 'routes-manifest.json']) {
    if (fs.existsSync(path.join(ROOT, extra))) copyDir(path.join(ROOT, extra), path.join(appDir, extra));
  }
  // 发布闸门同时保留在 docs/ 兼容既有发布管道读取；运行端点优先读 release/。
  const gateDocs = path.join(ROOT, 'docs/release-gate-latest.json');
  if (fs.existsSync(gateDocs)) {
    fs.mkdirSync(path.join(appDir, 'docs'), { recursive: true });
    fs.copyFileSync(gateDocs, path.join(appDir, 'docs/release-gate-latest.json'));
  }
  // 桌面入口配置必须在应用目录内（解压后为 target/ui/config）
  copyDir(path.join(FPK_DIR, 'ui'), path.join(appDir, 'ui'));
  return tarGz(appDir);
}

function buildOne(platform, version) {
  const stage = path.join(DIST, 'stage', platform);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  const appDir = path.join(stage, 'app');
  const appTgz = buildAppTgz(appDir, version, platform);
  const checksum = crypto.createHash('md5').update(appTgz).digest('hex');

  const pkgDir = path.join(stage, 'package');
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.writeFileSync(path.join(pkgDir, 'app.tgz'), appTgz);

  for (const dir of ['cmd', 'config', 'wizard', 'ui']) {
    const src = path.join(FPK_DIR, dir);
    assertFile(src);
    copyDir(src, path.join(pkgDir, dir));
  }
  for (const icon of ['ICON.PNG', 'ICON_256.PNG']) {
    assertFile(path.join(FPK_DIR, icon));
    fs.copyFileSync(path.join(FPK_DIR, icon), path.join(pkgDir, icon));
  }

  let manifest = fs.readFileSync(path.join(FPK_DIR, 'manifest'), 'utf8');
  manifest = manifest.replace(/^version\s*=.*$/m, `version         = ${version}`);
  manifest = manifest.replace(/^platform\s*=.*$/m, `platform        = ${platform}`);
  manifest = manifest.replace(/^checksum\s*=.*$/m, `checksum        = ${checksum}`);
  fs.writeFileSync(path.join(pkgDir, 'manifest'), manifest);

  const appname = (manifest.match(/^appname\s*=\s*(.+)$/m) || [, 'fnbox'])[1].trim();
  const fpkName = `${appname}_${version}_${platform}.fpk`;
  const outFile = path.join(DIST, fpkName);
  const outerGz = tarGz(pkgDir);
  const sha256 = crypto.createHash('sha256').update(outerGz).digest('hex');
  fs.writeFileSync(outFile, outerGz);
  // GitHub Release 不接受 .fpk 后缀；同一份 gzip tar 字节复制为 .fpk.tar.gz 供下载。
  fs.writeFileSync(outFile + '.tar.gz', outerGz);

  const size = fs.statSync(outFile).size;
  console.log(`[build-fpk] ${fpkName}  ${(size / 1024 / 1024).toFixed(2)} MB`);
  console.log(`[build-fpk]   app.tgz md5 = ${checksum}`);
  console.log(`[build-fpk]   fpk sha256 = ${sha256}`);
  console.log(`[build-fpk]   platform=${platform} version=${version} entries=${walkTar(pkgDir).length}`);
  return { outFile, name: fpkName, sha256 };
}

function main() {
  fs.mkdirSync(DIST, { recursive: true });
  const version = versionArg || PKG.version;
  const platforms = platformArg === 'both' ? ['x86', 'arm'] : [platformArg];
  if (!platforms.every((p) => ['x86', 'arm'].includes(p))) {
    console.error('[build-fpk] platform 只能是 x86 / arm / both');
    process.exit(1);
  }

  const outputs = platforms.map((p) => buildOne(p, version));
  if (outputs.length) {
    const sums = outputs.map((o) => o.sha256 + '  ' + o.name).join('\n') + '\n';
    fs.writeFileSync(path.join(DIST, 'SHA256SUMS.txt'), sums, 'ascii');
  }
  console.log('');
  for (const out of outputs) console.log('安装包：' + path.relative(process.cwd(), out.outFile));
  console.log('安装：fnOS 应用中心 → 手动安装 → 选择 .fpk 文件');
}

main();
