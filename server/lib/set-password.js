#!/usr/bin/env node
// 供 fpk 生命周期脚本调用：写入访问密码文件（scrypt 散列，600 权限）
import { setPasswordFile } from './security.js';

const [file, pwd] = process.argv.slice(2);
if (!file) {
  console.error('usage: set-password <auth.env> [password]');
  process.exit(1);
}
setPasswordFile(file, pwd || '');
process.exit(0);
