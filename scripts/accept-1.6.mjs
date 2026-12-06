#!/usr/bin/env node
/**
 * 1.6.0 验收截图：登录真实 NAS，打开安装抽屉 / 清理预演 / 锚点高亮。
 * 用法：
 *   FNBOX_ACCEPT_URL=https://www.xinz.fun:4443/app/fnbox \
 *   FNBOX_USER=seven FNBOX_PASS=... node scripts/accept-1.6.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const BASE = (process.env.FNBOX_ACCEPT_URL || 'https://www.xinz.fun:4443/app/fnbox').replace(/\/+$/, '');
const USER = process.env.FNBOX_USER || 'seven';
const PASS = process.env.FNBOX_PASS || '';
fs.mkdirSync(OUT, { recursive: true });

const require = createRequire(import.meta.url);
let chromium;
for (const c of ['/opt/vm/preinstall/npm-global/lib/node_modules/playwright', 'playwright']) {
  try { ({ chromium } = require(c)); break; } catch {}
}
if (!chromium) throw new Error('未找到 Playwright');
const exe = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, '/usr/local/bin/chromium', '/opt/vm/preinstall/ms-playwright/chromium-1169/chrome-linux/chrome', chromium.executablePath()].find((p) => p && fs.existsSync(p));

async function main() {
  if (!PASS) throw new Error('请设置 FNBOX_PASS');
  const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
  });
  const page = await ctx.newPage();
  const logs = [];
  page.on('pageerror', (e) => logs.push(String(e)));
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  const login = await page.evaluate(async ({ user, pass }) => {
    const r = await fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'fnos', username: user, password: pass }) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, { user: USER, pass: PASS });
  if (login.status !== 200) throw new Error('登录失败 ' + login.status + ' ' + JSON.stringify(login.body));

  async function overflow() {
    return page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      vw: innerWidth,
      right: [...document.querySelectorAll('body *')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > innerWidth + 1;
      }).slice(0, 5).map((e) => `${e.tagName}.${String(e.className).slice(0, 30)}:${Math.round(e.getBoundingClientRect().right)}`),
    }));
  }

  // 1) 安装抽屉多目录
  await page.goto(BASE + '/#/media', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.locator('button.js-install[data-id="emby"]').first().click();
  await page.waitForSelector('.drawer.show', { timeout: 5000 });
  await page.waitForTimeout(800);
  const installOverflow = await overflow();
  await page.screenshot({ path: path.join(OUT, 'accept-1.6-install-paths.png'), fullPage: false });
  console.log('install', JSON.stringify(installOverflow));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);

  // 2) 清理预演抽屉
  await page.goto(BASE + '/#/docker', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.locator('#dk-prune').click();
  await page.waitForSelector('.drawer.show', { timeout: 5000 });
  await page.waitForTimeout(1000);
  const pruneOverflow = await overflow();
  await page.screenshot({ path: path.join(OUT, 'accept-1.6-prune-preview.png'), fullPage: false });
  console.log('prune', JSON.stringify(pruneOverflow));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);

  // 3) 锚点跳转 + 高亮
  await page.evaluate(() => FB.goto('/docker', '#docker-overview'));
  await page.waitForTimeout(900);
  const flash = await page.evaluate(() => ({
    hash: location.hash,
    hasFlash: !!document.querySelector('[data-anchor="docker-overview"].flash'),
    top: Math.round(document.querySelector('[data-anchor="docker-overview"]').getBoundingClientRect().top),
  }));
  const gotoOverflow = await overflow();
  await page.screenshot({ path: path.join(OUT, 'accept-1.6-goto-flash.png'), fullPage: false });
  console.log('goto', JSON.stringify({ flash, gotoOverflow, errors: logs }));

  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
