#!/usr/bin/env node
// 供 fpk 生命周期脚本调用：把授权目录持久化到 paths.env（可被 shell source）
import fs from 'node:fs';
import path from 'node:path';

const [file, key, value = ''] = process.argv.slice(2);
if (!file || !key) {
  console.error('usage: write-env <file> <KEY> [value]');
  process.exit(1);
}
fs.mkdirSync(path.dirname(file), { recursive: true });
const safe = String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
fs.writeFileSync(file, `${key}="${safe}"\n`, { mode: 0o644 });
process.exit(0);
