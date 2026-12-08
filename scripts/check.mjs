#!/usr/bin/env node
/**
 * 静态自检：语法、零依赖、无外链、fpk 结构与图标尺寸。
 * 用法：npm run check
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0;
let passes = 0;

function ok(msg) { passes++; console.log(`  ✓ ${msg}`); }
function bad(msg) { fails++; console.log(`  ✗ ${msg}`); }

function walk(dir, out = []) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, out);
    else if (item.isFile()) out.push(full);
  }
  return out;
}

/* 1. 语法 */
console.log('\n[1/4] 语法检查');
const codeFiles = [
  ...walk(path.join(ROOT, 'server')),
  ...walk(path.join(ROOT, 'web')),
  ...walk(path.join(ROOT, 'scripts')),
].filter((f) => f.endsWith('.js') || f.endsWith('.mjs'));

for (const f of codeFiles) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status === 0) ok(path.relative(ROOT, f));
  else bad(`${path.relative(ROOT, f)}\n${r.stderr}`);
}
console.log(`  共 ${codeFiles.length} 个文件`);

/* 2. 零第三方依赖 */
console.log('\n[2/4] 零依赖校验');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies || {});
const devDeps = Object.keys(pkg.devDependencies || {});
if (deps.length === 0 && devDeps.length === 0) ok('dependencies / devDependencies 均为空');
else bad(`存在第三方依赖：${[...deps, ...devDeps].join(', ')}`);

const importSources = [];
for (const f of codeFiles.filter((x) => x.includes(`${path.sep}server${path.sep}`))) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/from\s+'([^']+)'/g)) importSources.push(m[1]);
}
const external = importSources.filter((s) => !s.startsWith('node:') && !s.startsWith('./') && !s.startsWith('../'));
if (external.length === 0) ok('服务端仅引用 node: 内置模块与相对路径');
else bad(`发现外部模块引用：${[...new Set(external)].join(', ')}`);

/* 3. 前端无外链 */
console.log('\n[3/4] 前端资源自包含');
const webFiles = walk(path.join(ROOT, 'web')).filter((f) => /\.(js|html|css)$/.test(f));
const offenders = [];
for (const f of webFiles) {
  const text = fs.readFileSync(f, 'utf8');
  // 允许显式展示的项目主页与天气数据署名链接；其余外部 URL 仍按“资源自包含”检查拦截。
  const allowed = (text || '').split('https://github.com/seven-XINZ/moviepilot-v3-stack').join('').split('https://github.com/seven-XINZ/fnbox').join('').split('https://open-meteo.com/').join('');
  if (/https?:\/\/[^\s"'`)]+/.test(allowed)) offenders.push(path.relative(ROOT, f));
}
if (!offenders.length) ok(`${webFiles.length} 个前端文件均无外部链接引用`);
else bad(`存在外部链接：${offenders.join(', ')}`);

/* 4. fpk 结构 */
console.log('\n[4/4] fpk 打包素材');
const need = [
  'fpk/manifest',
  'fpk/config/privilege',
  'fpk/config/resource',
  'fpk/cmd/main',
  'fpk/cmd/install_init',
  'fpk/cmd/install_callback',
  'fpk/cmd/config_init',
  'fpk/cmd/config_callback',
  'fpk/cmd/upgrade_init',
  'fpk/cmd/upgrade_callback',
  'fpk/cmd/uninstall_init',
  'fpk/cmd/uninstall_callback',
  'fpk/wizard/install',
  'fpk/wizard/config',
  'fpk/wizard/uninstall',
  'fpk/ui/config',
  'fpk/ui/images/icon_64.png',
  'fpk/ui/images/icon_256.png',
  'fpk/ICON.PNG',
  'fpk/ICON_256.PNG',
];
for (const rel of need) {
  if (fs.existsSync(path.join(ROOT, rel))) ok(rel);
  else bad(`缺少 ${rel}`);
}

const manifest = fs.readFileSync(path.join(ROOT, 'fpk/manifest'), 'utf8');
const keys = ['appname', 'version', 'display_name', 'desc', 'source', 'platform', 'os_min_version',
  'desktop_uidir', 'desktop_applaunchname', 'service_port', 'ctl_stop', 'install_dep_apps', 'checksum'];
for (const k of keys) {
  if (new RegExp(`^${k}\\s*=`, 'm').test(manifest)) ok(`manifest 含 ${k}`);
  else bad(`manifest 缺 ${k}`);
}
for (const f of ['fpk/ICON.PNG', 'fpk/ICON_256.PNG']) {
  const buf = fs.readFileSync(path.join(ROOT, f));
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const expect = f.includes('256') ? 256 : 64;
  if (w === expect && h === expect) ok(`${f} 为 ${w}x${h}`);
  else bad(`${f} 尺寸 ${w}x${h}，期望 ${expect}x${expect}`);
}

console.log(`\n结果：${passes} 通过，${fails} 失败`);
process.exit(fails ? 1 : 0);
