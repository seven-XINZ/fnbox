import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'app', 'server', 'dist');
const PUBLIC_ASSETS = path.join(ROOT, 'app', 'server', 'public', 'assets');
const entry = path.join(DIST, 'index.js');
const temporary = path.join(DIST, 'index.bundle.mjs');

// Vite 配置为 emptyOutDir:false，避免误删旧版入口；每次构建前单独清理带 hash 的前端资源。
fs.rmSync(PUBLIC_ASSETS, { recursive: true, force: true });

if (!fs.existsSync(entry)) {
  console.error(`缺少服务端编译入口：${entry}`);
  process.exit(1);
}

await build({
  entryPoints: [entry],
  outfile: temporary,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: false,
  legalComments: 'none',
  external: [
    // ssh2 的可选原生加速模块；缺失时自动回退到纯 JS 实现。
    'cpu-features',
    'nan',
    '*.node'
  ],
  banner: {
    js: [
      "import { createRequire as __fnboxCreateRequire } from 'node:module';",
      "import { fileURLToPath as __fnboxFileURLToPath } from 'node:url';",
      "import { dirname as __fnboxDirname } from 'node:path';",
      'const __filename = __fnboxFileURLToPath(import.meta.url);',
      'const __dirname = __fnboxDirname(__filename);',
      'const require = __fnboxCreateRequire(import.meta.url);'
    ].join('\n')
  },
  logLevel: 'info'
});

fs.renameSync(temporary, entry);
console.log('[bundle] app/server/dist/index.js 已内联运行时依赖');

const geoSource = path.join(ROOT, 'node_modules', 'geoip-country', 'data');
const geoDest = path.join(ROOT, 'app', 'server', 'data', 'geoip-country');
if (fs.existsSync(geoSource)) {
  fs.mkdirSync(geoDest, { recursive: true });
  for (const name of ['geoip-country.dat', 'geoip-country6.dat', 'LICENSE', 'EULA']) {
    const from = path.join(geoSource, name);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(geoDest, name));
  }
  console.log('[bundle] 已复制离线 GeoIP 数据到 app/server/data/geoip-country');
}
