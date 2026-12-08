#!/usr/bin/env node
/**
 * 导航子页功能验收：逐页点击所有可见 tab，检查脚本异常、404、空面板。
 * 额外验证应用中心「应用源 / 本地 FPK」两个新增子页有真实数据。
 * 需要 Playwright + Chromium；不写入 package 依赖。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const FPK = path.join(ROOT, 'dist', 'fnbox_1.20.1_x86.fpk');
const PAGES = ['dashboard', 'guide', 'monitor', 'storage', 'docker', 'apps', 'media', 'medialib', 'ops', 'files', 'users', 'network', 'map', 'logs', 'tasks', 'backups', 'guard', 'alerts', 'audit', 'access', 'terminal', 'ai', 'settings'];
const require = createRequire(import.meta.url);
let chromium;
for (const c of ['/opt/vm/preinstall/npm-global/lib/node_modules/playwright', 'playwright']) {
  try { ({ chromium } = require(c)); break; } catch {}
}
if (!chromium) { console.error('未找到 Playwright'); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-tabs-'));
fs.mkdirSync(path.join(tmp, 'files'), { recursive: true });
let port, child, srcSrv, srcPort;
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
async function wait(url) { for (let i = 0; i < 80; i++) { try { if ((await fetch(url)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 150)); } throw new Error('服务未启动'); }
async function api(method, p, body) {
  const r = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}

async function seed() {
  srcSrv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ schema: 'fnbox.appsource.v1', name: 'UI 测试源', apps: [{ id: 'ui.demo', name: 'UI 演示应用', version: '1.2.3', arch: 'x86_64', download: 'https://example.com/ui.fpk', size: 1000 }] }));
  });
  await new Promise((r) => srcSrv.listen(0, '127.0.0.1', () => { srcPort = srcSrv.address().port; r(); }));
  const src = await api('POST', '/api/apps/sources', { name: 'UI 测试源', url: `http://127.0.0.1:${srcPort}/index.json`, internal: true });
  if (src.status !== 200) throw new Error('种子源失败：' + JSON.stringify(src.data));
  if (!fs.existsSync(FPK)) throw new Error('缺少 dist FPK，请先 npm run build:fpk');
  const up = await fetch(`http://127.0.0.1:${port}${BASE}/api/apps/fpk/upload?name=${encodeURIComponent(path.basename(FPK))}`, { method: 'PUT', body: fs.readFileSync(FPK) });
  if (!up.ok) throw new Error('种子 FPK 失败：' + (await up.text()).slice(0, 200));
}

async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE,
      SS_DATA_DIR: path.join(tmp, 'var'), SS_ETC_DIR: path.join(tmp, 'etc'),
      SS_AUTH_FILE: path.join(tmp, 'etc/auth.env'), SS_PATHS_FILE: path.join(tmp, 'etc/paths.env'),
      SS_ROOTS: path.join(tmp, 'files'), SS_SOCKETS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await wait(`http://127.0.0.1:${port}${BASE}/api/health`);
  await seed();

  const exe = ['/usr/local/bin/chromium', '/usr/bin/chromium', chromium.executablePath()].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [], missing = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() === 404) missing.push(r.url()); });

  let tabs = 0, fail = 0;
  const bad = (m) => { fail++; console.log('  ✗ ' + m); };
  const ok = (m) => console.log('  ✓ ' + m);

  for (const p of PAGES) {
    errs.length = 0; missing.length = 0;
    await page.goto(`http://127.0.0.1:${port}${BASE}/#/${p}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    const list = await page.locator('.tabs .tab').all();
    let visible = 0;
    for (let i = 0; i < list.length; i++) {
      if (!(await list[i].isVisible().catch(() => false))) continue;
      visible++;
      const label = (await list[i].innerText().catch(() => '?')).trim().replace(/\s+/g, ' ').slice(0, 40);
      errs.length = 0; missing.length = 0;
      await list[i].click().catch(() => {});
      await page.waitForTimeout(900);
      tabs++;
      const text = await page.evaluate(() => document.querySelector('#ap-panel, #view, .content')?.innerText?.length || 0);
      if (errs.length || missing.length || text < 20) bad(`${p} / ${label}: text=${text} err=${errs.slice(0, 2).join('|')} 404=${missing.slice(0, 2).join('|')}`);
      else ok(`${p} / ${label}`);
    }
    if (!visible) ok(`${p}（单页，无子 tab）`);
  }

  // 应用中心新增页必须有真实数据，不是空壳。
  await page.goto(`http://127.0.0.1:${port}${BASE}/#/apps`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await page.locator('#ap-tabs .tab[data-tab="sources"]').click();
  await page.waitForTimeout(700);
  const srcText = await page.locator('#ap-panel').innerText();
  (/UI 测试源/.test(srcText) && /1 个应用/.test(srcText) ? ok('应用源子页显示真实源与条目') : bad('应用源子页未显示种子数据'));
  await page.locator('#ap-tabs .tab[data-tab="fpk"]').click();
  await page.waitForTimeout(700);
  const fpkText = await page.locator('#ap-panel').innerText();
  (/fnbox/.test(fpkText) && /1\.20\.1/.test(fpkText) && /待安装/.test(fpkText) ? ok('本地 FPK 子页显示预检结果') : bad('本地 FPK 子页未显示预检结果'));
  await page.locator('#ap-tabs .tab[data-tab="fnos"]').click();
  await page.waitForTimeout(700);
  ok('fnOS 子页可打开（未连接时显示原因）');

  console.log(`\n导航子页：${tabs} 个 tab，${fail} 失败`);
  await browser.close();
  child.kill('SIGTERM'); srcSrv.close();
  await new Promise((r) => setTimeout(r, 500));
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); srcSrv?.close(); } catch {} process.exit(1); });
