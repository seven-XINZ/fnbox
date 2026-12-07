#!/usr/bin/env node
/**
 * 扫描媒体库真实导出符号，生成 media-symbols.json。
 * 用法：node scripts/extract-media-symbols.js [--out media-symbols.json]
 *
 * 仓库实现把服务端库放在 server/lib/，因此扫描 media.js / mediaops.js /
 * media-ecosystem.js，而不是规划中的 lib/media/ 目录。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(ROOT, 'server', 'lib');
const files = fs.readdirSync(LIB)
  .filter((name) => /^media(?:ops|-ecosystem)?\.js$/.test(name))
  .sort();

function parseFile(file) {
  const abs = path.join(LIB, file);
  const lines = fs.readFileSync(abs, 'utf8').split('\n');
  const symbols = [];
  const seen = new Set();
  const add = (name, kind, line) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    symbols.push({ name, kind, line });
  };

  lines.forEach((raw, idx) => {
    const line = raw.trim();
    let m = line.match(/^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/);
    if (m) return add(m[1], 'function', idx + 1);
    m = line.match(/^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
    if (m) return add(m[1], 'const', idx + 1);
    m = line.match(/^export\s+class\s+([A-Za-z_$][\w$]*)/);
    if (m) return add(m[1], 'class', idx + 1);
    m = line.match(/^export\s*\{([^}]+)\}/);
    if (m) {
      for (const part of m[1].split(',')) {
        const alias = part.trim().split(/\s+as\s+/);
        add((alias[1] || alias[0] || '').trim(), 're-export', idx + 1);
      }
    }
  });
  return { file: path.relative(ROOT, abs).split(path.sep).join('/'), symbols };
}

const outArg = process.argv.indexOf('--out');
const out = path.resolve(ROOT, outArg >= 0 ? (process.argv[outArg + 1] || 'media-symbols.json') : 'media-symbols.json');
const modules = files.map(parseFile);
const payload = {
  generatedAt: new Date().toISOString(),
  sourceRoot: 'server/lib',
  modules,
  total: modules.reduce((n, m) => n + m.symbols.length, 0),
};
fs.writeFileSync(out, JSON.stringify(payload, null, 2) + '\n');
console.log(`[media-symbols] ${modules.length} modules, ${payload.total} exports -> ${path.relative(ROOT, out)}`);
