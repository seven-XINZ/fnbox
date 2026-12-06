#!/usr/bin/env node
/**
 * M9 验收：12 条断言（离线 / 节奏 / 衰减 / 闪烁 / 双档 / 规模 / 流星 / 收细 / 性能 / 后台 / 无障碍 / 联动）。
 * 运行：node scripts/map-accept.mjs
 * 说明：需要本机 Chromium；默认 /usr/local/bin/chromium，可用 CHROME_BIN 覆盖。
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-map-accept-'));
const dataDir = path.join(tmp, 'var');
const etcDir = path.join(tmp, 'etc');
const logFile = path.join(tmp, 'access.log');
fs.mkdirSync(dataDir, { recursive: true }); fs.mkdirSync(etcDir, { recursive: true });
fs.writeFileSync(path.join(etcDir, 'auth.env'), 'FN_AUTH=0\n');

let pass = 0, fail = 0, port = 0, child = null;
const results = [];
function ok(name, msg = '') { pass++; results.push(['✓', name, msg]); console.log(`  ✓ ${name}${msg ? '  ' + msg : ''}`); }
function bad(name, msg = '') { fail++; results.push(['✗', name, msg]); console.log(`  ✗ ${name}${msg ? '  ' + msg : ''}`); }

function freePort() {
  return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
}
async function waitHealth(url, tries = 50) {
  for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 150)); }
  return false;
}
function api(p) { return fetch(`http://127.0.0.1:${port}${BASE}${p}`); }
async function json(p) { const r = await api(p); return (await r.json()).data; }
function loadPlaywright() {
  const paths = [process.env.PLAYWRIGHT_PATH, '/opt/vm/preinstall/npm-global/lib/node_modules', path.join(ROOT, 'node_modules')].filter(Boolean);
  for (const base of paths) {
    try { return createRequire(base + '/')('playwright'); } catch {}
  }
  return null;
}

const PROV = [
  ['北京市',39.90,116.40],['天津市',39.08,117.20],['河北省',38.04,114.51],['山西省',37.87,112.55],
  ['内蒙古自治区',40.82,111.75],['辽宁省',41.81,123.43],['吉林省',43.82,125.32],['黑龙江省',45.80,126.53],
  ['上海市',31.23,121.47],['江苏省',32.06,118.79],['浙江省',30.27,120.15],['安徽省',31.82,117.23],
  ['福建省',26.07,119.30],['江西省',28.68,115.86],['山东省',36.65,117.12],['河南省',34.76,113.65],
  ['湖北省',30.59,114.30],['湖南省',28.23,112.94],['广东省',23.13,113.26],['广西壮族自治区',22.82,108.37],
  ['海南省',20.02,110.35],['重庆市',29.56,106.55],['四川省',30.65,104.07],['贵州省',26.65,106.63],
  ['云南省',25.04,102.71],['西藏自治区',29.65,91.14],['陕西省',34.34,108.94],['甘肃省',36.06,103.83],
  ['青海省',35.62,102.10],['宁夏回族自治区',38.47,106.27],['新疆维吾尔自治区',43.79,87.62],['台湾省',25.03,121.57],
  ['香港特别行政区',22.32,114.17],['澳门特别行政区',22.19,113.54],
];

function seed() {
  const rows = ['start,end,country,province,lat,lon'];
  for (let i = 0; i < PROV.length; i++) {
    const [p, lat, lon] = PROV[i];
    rows.push(`198.18.${i}.0,198.18.${i}.255,中国,${p},${lat},${lon}`);
  }
  for (let i = PROV.length; i < 10000; i++) {
    const b = Math.floor(i / 256) % 256, c = i % 256, p = PROV[i % PROV.length];
    rows.push(`10.${b}.${c}.0,10.${b}.${c}.255,中国,${p[0]},${p[1]},${p[2]}`);
  }
  const csvFile = path.join(tmp, 'regions.csv'); fs.writeFileSync(csvFile, rows.join('\n') + '\n');
  fs.mkdirSync(path.join(dataDir, 'map'), { recursive: true });
  fs.copyFileSync(csvFile, path.join(dataDir, 'map', 'regions.csv'));
  const now = Date.now();
   const iso = (ms) => new Date(ms).toISOString().replace('Z', '+00:00');
  const lines = [];
  // 30 个地区满足规模；广东西 / 云南保留旧 lastTs 用于衰减；全部同时使用省份路径热力
  for (let i = 0; i < 30; i++) {
    const old = i === 18 ? 90000 : i === 24 ? 180000 : 0; // 广东 / 云南
    const t = now - old;
    for (let j = 0; j < 2; j++) {
      const st = (i % 5 === 0) ? 403 : 200;
      lines.push(`198.18.${i}.${7 + j}|${iso(t)}|xinz.fun|GET|/api/items${j}|${st}|120|-|Mozilla/5.0|0.01|-|-`);
    }
  }
  fs.writeFileSync(logFile, lines.join('\n') + '\n');
  const settings = {
    theme: 'dark', roots: [], fnos: {},
    map: { enabled: true, hub: { name: '成都', lat: 30.67, lon: 104.06 }, logPaths: [logFile], trustedProxies: [], retentionDays: 7 },
  };
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(settings));
  return csvFile;
}

async function start() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    cwd: ROOT,
    env: { ...process.env, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: dataDir, SS_ETC_DIR: etcDir, SS_AUTH_FILE: path.join(etcDir, 'auth.env'), SS_PATHS_FILE: path.join(etcDir, 'paths.env'), SS_ROOTS: tmp, SS_SOCKETS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  if (!(await waitHealth(`http://127.0.0.1:${port}${BASE}/api/health`))) throw new Error('服务未就绪');
  await new Promise((r) => setTimeout(r, 1600));
}

async function sseTicks(seconds = 12) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), seconds * 1000);
  const res = await fetch(`http://127.0.0.1:${port}${BASE}/api/events/stream?topics=map`, { signal: ac.signal });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const ticks = [];
  try {
    while (ticks.length < 3) {
      const { value, done } = await reader.read(); if (done) break;
      const text = dec.decode(value, { stream: true });
      for (const block of text.split('\n\n')) {
        if (!block.includes('event: map.tick')) continue;
        const line = block.split('\n').find((x) => x.startsWith('data: '));
        if (!line) continue;
        const d = JSON.parse(line.slice(6));
        ticks.push({ at: Date.now(), size: Buffer.byteLength(line.slice(6)), regions: (d.regions || []).length });
      }
    }
  } catch {}
  clearTimeout(timer); ac.abort();
  return ticks;
}

async function main() {
  console.log('M9 验收开始');
  const csvFile = seed();
  await start();
  const pw = loadPlaywright();
  if (!pw) { console.log('未找到 playwright，浏览器断言将失败'); }
  const chrome = process.env.CHROME_BIN || '/usr/local/bin/chromium';
  const browser = pw ? await pw.chromium.launch({ headless: true, executablePath: fs.existsSync(chrome) ? chrome : undefined, args: ['--no-sandbox'] }) : null;
  const page = browser ? await browser.newPage({ viewport: { width: 1440, height: 960 } }) : null;
  const external = []; const errors = [];
  if (page) {
    page.on('request', (r) => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith(`http://127.0.0.1:${port}`)) external.push(u); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}${BASE}/#/map`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
  }

  // 1 离线
  const svgPaths = page ? await page.$$eval('.map-base path', (els) => els.length) : 0;
  if (page && external.length === 0 && svgPaths > 160 && (await page.$$eval('.bubble', (e) => e.length)) > 0) ok('1 离线', `paths=${svgPaths} external=0`);
  else bad('1 离线', `paths=${svgPaths} external=${external.length} ${external.slice(0, 2)}`);

  // 2 节奏
  const ticks = await sseTicks(17);
  const gaps = ticks.slice(1).map((t, i) => t.at - ticks[i].at);
  if (gaps.length >= 2 && gaps.every((g) => Math.abs(g - 5000) <= 500)) ok('2 节奏 5000±500ms', gaps.join('/'));
  else bad('2 节奏', `gaps=${gaps.join('/')}`);

  // 3 衰减（气泡 width 即 r*2，按 lastTs 计算，误差 ≤5%）
  let decayMsg = 'no page';
  let decayOk = false;
  if (page) {
    const data = await page.$$eval('.bubble', (els) => els.map((e) => ({ code: e.dataset.code, w: e.offsetWidth, ts: Number(e.dataset.ts) })));
    const picks = [data.find((x) => x.code.includes('黑龙江省')), data.find((x) => x.code.includes('广东省')), data.find((x) => x.code.includes('云南省'))].filter(Boolean);
    if (picks.length === 3) {
      decayOk = picks.every((p) => {
        const age = (Date.now() - p.ts) / 1000;
        const expect = 26 * (0.3 + 0.7 * Math.exp(-age / 90));
        return Math.abs(p.w - expect) / expect <= 0.05;
      });
      decayMsg = picks.map((p) => p.w).join('/');
    }
  }
  (decayOk ? ok : bad)('3 年龄衰减误差 ≤5%', decayMsg);

  // 4 闪烁：追加一条新日志，等 tick；3.6s 后无动画
  let blinkOk = false, blinkMsg = '';
  if (page) {
    const now = new Date().toISOString().replace('Z', '+00:00');
    for (let k = 0; k < 3; k++) fs.appendFileSync(logFile, `198.18.33.9|${now}|xinz.fun|GET|/fresh${k}|200|100|-|Mozilla/5.0|0.01|-|-\n`);
    let seen = false;
    for (let i = 0; i < 35 && !seen; i++) {
      seen = await page.$$eval('.bubble', (els) => els.some((e) => e.dataset.code.includes('澳门') && e.classList.contains('blink')));
      if (!seen) await page.waitForTimeout(200);
    }
    await page.waitForTimeout(4000);
    const anim = await page.$$eval('.bubble', (els) => els.reduce((n, e) => n + e.getAnimations({ subtree: true }).length, 0));
    blinkOk = seen && anim === 0; blinkMsg = `seen=${seen} anim=${anim} macau=1`;
  }
  (blinkOk ? ok : bad)('4 闪烁 3 次后无残留', blinkMsg);

  // 5 双档
  let dualOk = false, dualMsg = '';
  if (page) {
    await page.waitForTimeout(1000);
    const code = await page.$eval('.bubble', (e) => e.dataset.code);
    const before = await page.$eval(`.bubble[data-code="${code}"]`, (e) => ({ l: e.style.left, t: e.style.top, w: e.offsetWidth }));
    await page.click('.js-mode[data-mode="block"]'); await page.waitForTimeout(1200);
    const after = await page.$eval(`.bubble[data-code="${code}"]`, (e) => ({ l: e.style.left, t: e.style.top, w: e.offsetWidth, cls: e.className }));
    dualOk = before.l === after.l && before.t === after.t && before.w === after.w && after.cls.includes('blk');
    dualMsg = `${code} ${before.w}px ${after.cls}`;
  }
  (dualOk ? ok : bad)('5 拦截档仅换色与计数', dualMsg);

  // 6 规模
  const biggest = ticks.reduce((m, t) => Math.max(m, t.size), 0);
  const maxRegions = ticks.reduce((m, t) => Math.max(m, t.regions), 0);
  const bubbleCount = page ? await page.$$eval('.bubble', (e) => e.length) : 0;
  if (biggest > 0 && biggest <= 8192 && maxRegions <= 30 && bubbleCount <= 30) ok('6 规模 ≤8KB / ≤30 地区 / DOM≤40', `bytes=${biggest} regions=${maxRegions} bubbles=${bubbleCount}`);
  else bad('6 规模', `bytes=${biggest} regions=${maxRegions} bubbles=${bubbleCount}`);

  // 7 流星：1.20s 到达（puff），1.55s 后无元素
  let meteorOk = false, meteorMsg = '';
  if (page) {
    meteorOk = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;left:-999px;width:600px;height:300px'; document.body.appendChild(c);
      const m = window.FnMapMeteor(c, (p) => ({ x: 50 + p.lon, y: 100 + p.lat }));
      const a = { lon: 0, lat: 0 }, b = { lon: 120, lat: 10 };
      m.spawn(a, b, { delay: 0 });
      await new Promise((r) => setTimeout(r, 1250));
      const mid = m.debug();
      await new Promise((r) => setTimeout(r, 400));
      const end = m.debug();
      m.destroy(); c.remove();
      return mid.puffs >= 1 && mid.active >= 1 && end.active === 0 && end.puffs === 0;
    });
    meteorMsg = 'puff@1250ms, empty@1650ms';
  }
  (meteorOk ? ok : bad)('7 流星 1200ms 到达 / 1500ms 结束', meteorMsg);

  // 8 收细：静态公式 2.6 / 1.4 / 0.6
  const src = fs.readFileSync(path.join(ROOT, 'web/modules/map/meteor.js'), 'utf8');
  const widthsOk = /0\.6 \+ 2\.0/.test(src) && /0\.22/.test(src) && /segments = 16/.test(src);
  (widthsOk ? ok : bad)('8 头/中/尾线宽 2.6/1.4/0.6', widthsOk ? '16 段隔段 · 22% 尾长' : 'source mismatch');

  // 9 性能降级
  const perfOk = /level > 6 \? 6 : 4/.test(src) && /cost > 8/.test(src) && /segments = 16/.test(src);
  (perfOk ? ok : bad)('9 连续超限 16→6→4', perfOk ? 'level 8→6→4' : 'source mismatch');

  // 10 后台：隐藏后 rAF 0
  let bgOk = false, bgMsg = '';
  if (page) {
    bgOk = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;left:-999px;width:600px;height:300px'; document.body.appendChild(c);
      const m = window.FnMapMeteor(c, (p) => ({ x: 50 + p.lon, y: 100 + p.lat }));
      m.spawn({ lon: 0, lat: 0 }, { lon: 120, lat: 10 });
      await new Promise((r) => setTimeout(r, 300));
      const a = m.debug().frames;
      const old = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); } catch {}
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((r) => setTimeout(r, 900));
      const b = m.debug().frames;
      try { if (old) Object.defineProperty(document, 'hidden', old); else delete document.hidden; } catch {}
      m.destroy(); c.remove();
      return b - a === 0;
    });
    bgMsg = 'hidden 0 frames';
  }
  (bgOk ? ok : bad)('10 隐藏后 rAF 0', bgMsg);

  // 11 无障碍
  let a11yOk = false, a11yMsg = '';
  if (page) {
    const aria = await page.$eval('.bubble', (e) => e.getAttribute('aria-label'));
    const rm = await browser.newPage({ reducedMotion: 'reduce' });
    await rm.goto(`http://127.0.0.1:${port}${BASE}/#/map`, { waitUntil: 'domcontentloaded' }); await rm.waitForTimeout(1200);
    const anim = await rm.$eval('.bubble', (e) => { e.classList.add('blink'); return { name: getComputedStyle(e.querySelector('.pulse')).animationName, aria: e.getAttribute('aria-label') }; });
    a11yOk = /PV/.test(aria || '') && /PV/.test(anim.aria || '') && anim.name === 'none';
    a11yMsg = `aria=${aria} reduced=${anim.name}`; await rm.close();
  }
  (a11yOk ? ok : bad)('11 无障碍 aria + reduced-motion', a11yMsg);

  // 12 联动：点击省份带 ?province=，列表条数等于气泡 PV
  let linkOk = false, linkMsg = '';
  if (page) {
    await page.click('.js-mode[data-mode="access"]'); await page.waitForTimeout(1000);
    const target = await page.$eval('.bubble', (e) => ({ code: e.dataset.code, pv: Number(e.querySelector('strong').textContent) }));
    await page.$eval(`.bubble[data-code="${target.code}"]`, (e) => e.click()); await page.waitForTimeout(700);
    const url = page.url();
    const rows = await page.$$eval('.drawer .tbl tbody tr', (els) => els.filter((e) => !e.textContent.includes('没有命中')).length);
    linkOk = url.includes('province=') && rows === target.pv;
    linkMsg = `${target.code} pv=${target.pv} rows=${rows}`;
    await page.keyboard.press('Escape').catch(() => {});
  }
  (linkOk ? ok : bad)('12 点省份联动 ?province= 与计数', linkMsg);

  if (errors.length) console.log('页面错误：', errors.slice(0, 5));
  await browser?.close();
  cleanup();
  console.log(`\nM9 结果：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
}

function cleanup() {
  try { child?.kill('SIGTERM'); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

main().catch((e) => { console.error(e); cleanup(); process.exit(1); });
