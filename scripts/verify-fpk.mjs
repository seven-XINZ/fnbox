#!/usr/bin/env node
/**
 * 校验 fpk：外层 tar.gz 结构、manifest 字段、内层 app.tgz 是否含媒体中心。
 * 用法：node scripts/verify-fpk.mjs dist/fnbox_1.0.0_x86.fpk
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const file = path.resolve(process.argv[2] || 'dist/fnbox_1.0.0_x86.fpk');
let fail = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  fail++;
  console.log(`  ✗ ${m}`);
};

if (!fs.existsSync(file)) {
  bad(`文件不存在：${file}`);
  process.exit(1);
}

const outer = spawnSync('tar', ['tzf', file], { encoding: 'utf8' });
if (outer.status !== 0) {
  bad(`不是合法 tar.gz：${outer.stderr.trim()}`);
  process.exit(1);
}
const entries = outer.stdout.split('\n').filter(Boolean);
for (const need of ['manifest', 'app.tgz', 'ICON_256.PNG', 'cmd/main', 'config/privilege']) {
  entries.includes(need) ? ok(`包含 ${need}`) : bad(`缺少 ${need}`);
}

const manifest = spawnSync('tar', ['xzf', file, '-O', 'manifest'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const text = manifest.stdout || '';
const fields = {
  appname: /appname\s*=\s*fnbox/,
  display: /display_name\s*=\s*飞牛管家/,
  port: /service_port\s*=\s*8621/,
  os: /os_min_version\s*=\s*1\.2\.1102/,
  desktop: /desktop_applaunchname\s*=\s*fnbox\.main/,
};
for (const [k, re] of Object.entries(fields)) (re.test(text) ? ok : bad)(`manifest ${k}`);

const inner = spawnSync('tar', ['xzf', file, '-O', 'app.tgz'], { maxBuffer: 64 * 1024 * 1024 });
if (inner.status !== 0) {
  bad('无法读取 app.tgz');
} else {
  const list = spawnSync('tar', ['tzf', '-'], { input: inner.stdout, maxBuffer: 64 * 1024 * 1024 });
  const files = (list.stdout || '').toString().split('\n').filter(Boolean);
  for (const need of ['server/index.js', 'server/routes/media.js', 'server/lib/media.js', 'web/modules/media.js', 'server/routes/terminal.js', 'server/routes/ai.js', 'web/modules/terminal.js', 'web/modules/ai.js']) {
    files.includes(need) || files.includes(`./${need}`) ? ok(`app.tgz 包含 ${need}`) : bad(`app.tgz 缺少 ${need}`);
  }
}

console.log(fail ? `\n结果：${fail} 项失败` : '\n结果：fpk 结构校验通过');
process.exit(fail ? 1 : 0);
