import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('/opt/vm/preinstall/npm-global/lib/node_modules/playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'output');
const shotDir = path.join(outDir, 'screenshots');
fs.mkdirSync(shotDir, { recursive: true });
const BASE = process.env.FNBOX_QA_BASE || 'http://127.0.0.1:8621/app/fnbox/';
const resultsPath = path.join(outDir, 'results.json');
const results = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
results.formValidation = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();
const safeName = (s) => String(s).replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 100);

async function modalInfo(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.modal-backdrop, .confirm-modal, [role="dialog"]');
    if (!el) return null;
    const rects = el.getClientRects();
    const style = getComputedStyle(el);
    if (!rects.length || style.display === 'none' || style.visibility === 'hidden') return null;
    const title = el.querySelector('h1,h2,h3,.confirm-head b,.modal-title')?.innerText?.trim() || '';
    const buttons = [...el.querySelectorAll('button')].map((b) => ({ text: (b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 80), disabled: b.disabled }));
    return { title, text: (el.innerText || '').slice(0, 1200), buttons };
  });
}

async function toastText(page) {
  return page.evaluate(() => [...document.querySelectorAll('.toast-stack .toast')].map((x) => (x.innerText || '').trim()).filter(Boolean).join(' | ').slice(0, 500));
}

async function closeOverlays(page) {
  for (let i = 0; i < 3; i += 1) {
    if (!(await modalInfo(page))) break;
    const cancel = page.locator('.modal-backdrop button, [role="dialog"] button').filter({ hasText: /^(取消|关闭|×|返回)$/ }).first();
    try {
      if (await cancel.isVisible({ timeout: 500 })) {
        await cancel.click({ timeout: 1000 });
        await page.waitForTimeout(250);
        if (!(await modalInfo(page))) return;
      }
    } catch {}
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(250);
  }
}

const cases = [
  { name: '凭据中心空表单', route: '/credentials', open: '新建凭据', submit: '加密保存' },
  { name: '新建站点空表单', route: '/sites', open: '创建网站', submit: '创建并检查' },
  { name: 'SSH 主机空表单', route: '/terminal', open: '新增 SSH 主机', submit: '保存主机' },
  { name: 'DNS 账户空表单', route: '/certs', open: 'DNS 账户', submit: '创建账户' }
];

const browser = await chromium.launch({ executablePath: '/usr/local/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
try {
  const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const blocked = [];
  await context.route('**/app/fnbox/api/**', (route) => {
    const req = route.request();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method())) {
      blocked.push({ at: now(), method: req.method(), url: req.url().replace(BASE, '') });
      return route.abort('failed');
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => results.pageErrors.push({ at: now(), tag: 'form-validation', text: String(err).slice(0, 800) }));

  for (const item of cases) {
    const record = { ...item, at: now(), status: 'unknown' };
    try {
      await page.goto(BASE + '#' + item.route, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForSelector('main.content', { timeout: 10000 });
      await page.waitForTimeout(700);
      await closeOverlays(page);
      await page.getByRole('button', { name: item.open }).first().click({ timeout: 5000 });
      let modalVisible = true;
      try {
        await page.waitForSelector('.modal-backdrop, [role="dialog"]', { timeout: 1500 });
      } catch {
        modalVisible = false;
        await page.waitForSelector('main.content .form-grid', { timeout: 5000 });
      }
      await page.waitForTimeout(400);
      const beforeModal = modalVisible ? await modalInfo(page) : null;
      const container = modalVisible ? page.locator('.modal-backdrop, [role="dialog"]').last() : page.locator('main.content').first();
      const submit = container.getByRole('button', { name: item.submit }).first();
      record.inlineForm = !modalVisible;
      record.modalTitle = beforeModal?.title || null;
      record.submitVisible = await submit.isVisible({ timeout: 2000 }).catch(() => false);
      record.submitDisabled = await submit.isDisabled().catch(() => true);
      const blockedBefore = blocked.length;
      await submit.click({ timeout: 4000 });
      await page.waitForTimeout(800);
      record.toast = await toastText(page);
      record.modalAfterSubmit = await modalInfo(page);
      record.blockedMutations = blocked.slice(blockedBefore);
      record.modalStillOpen = Boolean(record.modalAfterSubmit);
      record.validationText = record.modalAfterSubmit?.text?.slice(0, 800) || '';
      record.screenshot = `screenshots/form-${safeName(item.name)}.png`;
      await page.screenshot({ path: path.join(shotDir, `form-${safeName(item.name)}.png`) }).catch(() => {});
      record.status = record.toast || record.validationText ? 'validated' : 'no-feedback';
      await closeOverlays(page);
    } catch (error) {
      record.status = 'error';
      record.error = String(error).slice(0, 500);
      await page.screenshot({ path: path.join(shotDir, `form-${safeName(item.name)}-error.png`) }).catch(() => {});
      await closeOverlays(page).catch(() => {});
    }
    results.formValidation.push(record);
    fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2));
  }
  await context.close();
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(outDir, 'form-validation.json'), JSON.stringify(results.formValidation, null, 2));
console.log(JSON.stringify(results.formValidation, null, 2));
