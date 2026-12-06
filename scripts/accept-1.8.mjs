#!/usr/bin/env node
/** 生成 1.8 三张验收截图：多目录安装抽屉、清理预演抽屉、跳转高亮。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const OUT = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const require = createRequire(import.meta.url);
let chromium;
for (const c of ['/opt/vm/preinstall/npm-global/lib/node_modules/playwright', 'playwright']) {
  try { ({ chromium } = require(c)); break; } catch {}
}
if (!chromium) { console.error('未找到 Playwright'); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-accept-'));
const dataDir = path.join(tmp, 'var');
const etcDir = path.join(tmp, 'etc');
const authDir = path.join(tmp, 'files');
fs.mkdirSync(authDir, { recursive: true });
let child; let port;

function freePort() { return new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); }); }
async function wait(url) { for (let i = 0; i < 60; i++) { try { if ((await fetch(url)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 200)); } throw new Error('服务未启动'); }

async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: dataDir, SS_ETC_DIR: etcDir, SS_AUTH_FILE: path.join(etcDir, 'auth.env'), SS_PATHS_FILE: path.join(etcDir, 'paths.env'), SS_ROOTS: authDir, SS_SOCKETS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  await wait(`http://127.0.0.1:${port}${BASE}/api/health`);
  const exe = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, '/usr/local/bin/chromium', '/usr/bin/chromium', '/opt/vm/preinstall/ms-playwright/chromium-1169/chrome-linux/chrome', chromium.executablePath()].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE:', m.text().slice(0, 200)); });
  const candidates = [
    { path: '/vol1/docker/media', label: 'Docker 同级 media', source: 'docker-root', exists: true, writable: true, freeBytes: 3.2e12, fsId: 64768, usedBy: ['emby'] },
    { path: '/vol1/1000/media', label: '媒体根', source: 'media-root', exists: true, writable: true, freeBytes: 3.1e12, fsId: 64768, usedBy: ['qB','MoviePilot'] },
    { path: '/vol2/media', label: '存储池 2', source: 'storage-pool', exists: false, writable: true, freeBytes: 7.4e12, fsId: 64769, usedBy: [] },
  ];
  await page.route('**/api/paths/candidates*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, candidates, remembered: ['/vol1/docker/media','/vol1/1000/media'], dockerRoot: '/vol1/docker', defaultPath: '/vol1/docker/media', mediaRoot: '/vol1/docker/media', data: { candidates } }) }));
  await page.route('**/api/docker/prune/preview*', (route) => {
    const kind = new URL(route.request().url()).searchParams.get('kind') || 'images';
    const items = kind === 'images'
      ? [{ id: 'sha256:aaa', name: 'ghcr.io/acme/old:<none>', sizeBytes: 1.2e9, size: '1.2 GB', owner: 'unknown', lastUsed: '3 天前' }, { id: 'sha256:bbb', name: 'moviepilot-v3:<none>', sizeBytes: 460e6, size: '460 MB', owner: 'compose', lastUsed: '12 天前' }]
      : [{ id: 'vol_anon', name: 'a1b2c3d4', sizeBytes: 120e6, size: '120 MB', anonymous: true, owner: 'compose', lastUsed: '—' }, { id: 'vol_named', name: 'emby-config', sizeBytes: 80e6, size: '80 MB', anonymous: false, owner: 'compose', mountpoint: '/var/lib/docker/volumes/emby-config/_data', lastUsed: '昨天' }];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, kind, count: items.length, reclaimBytes: items.reduce((a, b) => a + b.sizeBytes, 0), items, note: kind === 'volumes' ? '默认仅匿名且未挂载；命名卷逐项确认' : '', data: { kind, count: items.length, items } }) });
  });

  await page.goto(`http://127.0.0.1:${port}${BASE}/#/media`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const btn = page.locator('.js-install[data-id="emby"]').first();
  await btn.evaluate((b) => { b.disabled = false; });
  await btn.click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, 'accept-1.8-install-paths.png') });
  await page.locator('#overlay-host .drawer .js-close').last().click();
  await page.waitForTimeout(500);

  await page.goto(`http://127.0.0.1:${port}${BASE}/#/docker`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await page.click('#dk-prune');
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, 'accept-1.8-prune.png') });
  await page.locator('.drawer [data-kind="volumes"]').click().catch(() => {});
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'accept-1.8-prune-volumes.png') });
  await page.locator('#overlay-host .drawer .js-close').last().click();
  await page.waitForTimeout(500);

  await page.goto(`http://127.0.0.1:${port}${BASE}/#/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await page.evaluate(() => FB.goto('/docker', '#docker-overview'));
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUT, 'accept-1.8-goto.png') });
  const g = await page.evaluate(() => ({ hash: location.hash, flash: document.querySelector('[data-anchor="docker-overview"]')?.classList.contains('flash') }));
  console.log('截图完成：accept-1.8-install-paths.png / accept-1.8-prune.png / accept-1.8-goto.png');
  console.log('跳转断言:', JSON.stringify(g));
  await browser.close();
  child.kill('SIGTERM');
  if (!g.hash.includes('#docker-overview') || !g.flash) process.exit(1);
}
main().catch((e) => { console.error(e); child?.kill('SIGTERM'); process.exit(2); });
