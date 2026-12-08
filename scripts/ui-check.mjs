#!/usr/bin/env node
/**
 * 1.5.0 UI 视口断言：六种宽度逐页检查横向溢出、侧栏关闭状态、标题单行，并截图。
 * 用法：node scripts/ui-check.mjs
 * 依赖仓库已有的 Playwright 全局安装，不写入 package.json。
 */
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
const ALL_VIEWPORTS = [
  { w: 390, h: 844, mobile: true },
  { w: 414, h: 896, mobile: true },
  { w: 768, h: 1024, mobile: true },
  { w: 1024, h: 768, mobile: false },
  { w: 1280, h: 800, mobile: false },
  { w: 1920, h: 1080, mobile: false },
];
const VIEWPORTS = process.env.UI_VP ? ALL_VIEWPORTS.filter((v) => process.env.UI_VP.split(',').map(Number).includes(v.w)) : ALL_VIEWPORTS;
const PAGES = ['dashboard', 'guide', 'monitor', 'storage', 'docker', 'apps', 'media', 'medialib', 'ops', 'files', 'users', 'network', 'map', 'logs', 'tasks', 'backups', 'guard', 'alerts', 'audit', 'access', 'terminal', 'ai', 'settings'];

const require = createRequire(import.meta.url);
let chromium;
for (const candidate of [
  '/opt/vm/preinstall/npm-global/lib/node_modules/playwright',
  'playwright',
]) {
  try { ({ chromium } = require(candidate)); break; } catch {}
}
if (!chromium) {
  console.error('未找到 Playwright；请确认 VM 已预装 /opt/vm/preinstall/npm-global/lib/node_modules/playwright');
  process.exit(2);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-ui-'));
const dataDir = path.join(tmpRoot, 'var');
const etcDir = path.join(tmpRoot, 'etc');
const authDir = path.join(tmpRoot, 'files');
fs.mkdirSync(authDir, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

let port;
let child;

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function waitHealth(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function start() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: {
      ...process.env,
      SS_PORT: String(port),
      SS_HOST: '127.0.0.1',
      SS_BASE: BASE,
      SS_DATA_DIR: dataDir,
      SS_ETC_DIR: etcDir,
      SS_AUTH_FILE: path.join(etcDir, 'auth.env'),
      SS_PATHS_FILE: path.join(etcDir, 'paths.env'),
      SS_ROOTS: authDir,
      SS_SOCKETS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  child.stdout.on('data', (d) => log.push(String(d)));
  child.stderr.on('data', (d) => log.push(String(d)));
  const up = await waitHealth(`http://127.0.0.1:${port}${BASE}/api/health`);
  if (!up) throw new Error('UI 检查服务未启动：\n' + log.join('').slice(-3000));
}

function reportFailures(label, failures) {
  if (!failures.length) {
    console.log(`  ✓ ${label}`);
    return true;
  }
  console.log(`  ✗ ${label}`);
  for (const f of failures.slice(0, 8)) console.log('      - ' + f);
  return false;
}

async function checkPage(page, vp, pageName) {
  await page.goto(`http://127.0.0.1:${port}${BASE}/#/${pageName}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(200);

  const out = await page.evaluate(({ mobile }) => {
    const fails = [];
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const body = document.body;
    if (doc.scrollWidth > vw + 1) fails.push(`documentElement.scrollWidth=${doc.scrollWidth} > viewport ${vw}`);
    if (body.scrollWidth > vw + 1) fails.push(`body.scrollWidth=${body.scrollWidth} > viewport ${vw}`);
    for (const el of document.querySelectorAll('body *')) {
      // 表格允许在 .table-wrap 内横向滚动；只要求页面本身不被撑破。
      if (el.closest('.table-wrap') && !el.classList.contains('table-wrap')) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.right > vw + 1 && getComputedStyle(el).visibility !== 'hidden') {
        fails.push(`right>${vw}: <${el.tagName.toLowerCase()} class="${String(el.className || '').slice(0, 50)}"> right=${Math.round(r.right)}`);
        if (fails.length > 12) break;
      }
    }
    const sidebar = document.querySelector('.sidebar');
    if (sidebar) {
      const r = sidebar.getBoundingClientRect();
      if (mobile && !sidebar.classList.contains('open') && r.right > 0.5) fails.push(`侧栏关闭时仍占用视口：right=${r.right}`);
      if (!mobile && r.right < 1) fails.push(`桌面侧栏被藏起：right=${r.right}`);
    }
    const title = document.querySelector('.page-title');
    if (title) {
      const fs = parseFloat(getComputedStyle(title).fontSize) || 16;
      if (title.clientHeight > fs * 1.6) fails.push(`标题换行：clientHeight=${title.clientHeight}, fontSize=${fs}`);
      if (title.scrollWidth > title.clientWidth + 1 && getComputedStyle(title).overflow !== 'hidden') fails.push('标题未设置省略');
    }
    if (document.querySelector('datalist')) fails.push('仍存在 datalist 目录选择');
    for (const t of document.querySelectorAll('table')) {
      if (!t.closest('.table-wrap') && !t.closest('.wz-table-wrap') && !t.classList.contains('no-wrap')) fails.push(`表格未包 .table-wrap：${String(t.className).slice(0, 30)}`);
    }
    const cards = document.querySelector('.stat');
    if (cards) {
      const r = cards.getBoundingClientRect();
      const content = document.querySelector('.content');
      if (content) {
        const cr = content.getBoundingClientRect();
        if (r.left - cr.left < 0 || cr.right - r.right < 0) fails.push('指标卡片超出内容区');
      }
    }
    return { fails, vw, scrollWidth: doc.scrollWidth };
  }, { mobile: vp.mobile });

  await page.screenshot({ path: path.join(OUT, `ui-${vp.w}-${pageName}.png`), fullPage: false });
  if (pageName === 'dashboard') await page.screenshot({ path: path.join(OUT, `ui-${vp.w}.png`), fullPage: false });
  if (pageName === 'dashboard' && (vp.w === 390 || vp.w === 1280)) {
    await page.evaluate(() => FB.goto('/docker', '#docker-overview'));
    await page.waitForTimeout(900);
    const g = await page.evaluate(() => ({
      hash: location.hash,
      flash: !!document.querySelector('[data-anchor="docker-overview"].flash'),
      right: Math.round((document.querySelector('[data-anchor="docker-overview"]')?.getBoundingClientRect().right || 0)),
      vw: innerWidth,
    }));
    if (!g.hash.includes('#docker-overview')) out.fails.push('FB.goto 未写入锚点：' + g.hash);
    if (!g.flash) out.fails.push('FB.goto 未触发 .flash 高亮');
    if (g.right > g.vw + 1) out.fails.push(`跳转目标 right=${g.right} > ${g.vw}`);
    await page.screenshot({ path: path.join(OUT, `accept-1.6-goto-${vp.w}.png`), fullPage: false });
  }
  return reportFailures(`${vp.w}×${vp.h} ${pageName}`, out.fails);
}

async function main() {
  await start();
  const exe = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    '/usr/local/bin/chromium',
    '/usr/bin/chromium',
    '/opt/vm/preinstall/ms-playwright/chromium-1169/chrome-linux/chrome',
    chromium.executablePath(),
  ].find((p) => p && fs.existsSync(p));
  if (!exe) throw new Error('未找到 Chromium 可执行文件');
  const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  let failed = 0;
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      viewport: { width: vp.w, height: vp.h },
      deviceScaleFactor: 1,
      isMobile: vp.mobile,
      hasTouch: vp.mobile,
    });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    for (const p of PAGES) {
      if (!(await checkPage(page, vp, p))) failed++;
    }
    if (!reportFailures(`${vp.w}×${vp.h} 无页面脚本异常`, errs)) failed++;
    await ctx.close();
  }
  await browser.close();
  console.log(failed ? `\nUI 检查：${failed} 项失败` : '\nUI 检查：全部通过');
  if (failed) process.exitCode = 1;
}

try {
  await main();
} finally {
  try { child?.kill('SIGTERM'); } catch {}
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
}
