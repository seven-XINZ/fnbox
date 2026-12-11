import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const webSrc = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../web/src');

function listSourceFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listSourceFiles(full));
    else if (/\.(?:vue|ts)$/.test(entry.name)) files.push(full);
  }
  return files;
}

test('新版前端不使用整页刷新或整页跳转', () => {
  const forbidden = [
    /\blocation\s*\.\s*reload\s*\(/,
    /\blocation\s*\.\s*(?:href|assign|replace)\s*=/,
    /\bwindow\s*\.\s*location\s*\.\s*(?:href|assign|replace)\s*=/,
    /\bdocument\s*\.\s*location\s*=/,
    /\brouter\s*\.\s*go\s*\(\s*0\s*\)/,
    /http-equiv\s*=\s*["']refresh/i
  ];
  const files = listSourceFiles(webSrc);
  assert.ok(files.length > 20, `应扫描到新版前端源码，实际 ${files.length} 个文件`);
  const violations = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const pattern of forbidden) {
      if (pattern.test(source)) violations.push(`${path.relative(webSrc, file)}: ${pattern}`);
    }
  }
  assert.deepEqual(violations, []);
});
