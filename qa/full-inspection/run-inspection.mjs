import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('/opt/vm/preinstall/npm-global/lib/node_modules/playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.FNBOX_QA_OUT_DIR ? path.resolve(process.env.FNBOX_QA_OUT_DIR) : path.join(here, 'output');
const shotDir = path.join(outDir, 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(shotDir, { recursive: true });
const adminHeaders = process.env.FNBOX_QA_ADMIN_HEADERS === '1' ? {
  'x-trim-userid': 'seven',
  'x-trim-username': 'seven',
  'x-trim-isadmin': '1',
} : {};
const BASE = process.env.FNBOX_QA_BASE || 'http://127.0.0.1:8621/app/fnbox/';
const inventory = JSON.parse(fs.readFileSync(path.join(outDir, 'inventory.json'), 'utf8'));
const routeTargets = [];
const seen = new Set();
for (const r of inventory.routes.filter((x) => x.path !== '/')) {
  if (!seen.has(r.path)) { seen.add(r.path); routeTargets.push({ path: r.path, title: r.title || r.name || r.path, group: r.group || '', source: 'router' }); }
}
for (const tab of ['sites','certs','dns','templates','runtimes','logs']) routeTargets.push({ path: `/sites?tab=${tab}`, title: `站点-${tab}`, group: '服务管理', source: 'deep-link' });
for (const tab of ['overview','containers','compose','images','registry','networks','volumes']) routeTargets.push({ path: `/docker?tab=${tab}`, title: `Docker-${tab}`, group: '运行', source: 'deep-link' });
const results = { meta: { startedAt: new Date().toISOString(), base: BASE, routes: routeTargets.length }, routes: [], interactions: [], copies: [], secrets: [], permissions: [], mobile: [], shell: [], consoleErrors: [], pageErrors: [], apiRequests: [], blockedMutations: [], passwordInputs: [] };
if (process.env.FNBOX_QA_SKIP_ROUTES === '1') {
  const savedPath = path.join(outDir, 'results.json');
  if (fs.existsSync(savedPath)) {
    const saved = JSON.parse(fs.readFileSync(savedPath, 'utf8'));
    for (const key of Object.keys(saved)) results[key] = saved[key];
    results.meta = { ...results.meta, ...saved.meta, skippedRoutes: true };
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const safeName = (s) => String(s).replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 120) || 'route';
const now = () => new Date().toISOString();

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
  if (!(await modalInfo(page))) return false;
  const cancel = page.locator('.modal-backdrop button, [role="dialog"] button').filter({ hasText: /^(取消|关闭|×|返回)$/ }).first();
  try { if (await cancel.isVisible({ timeout: 500 })) { await cancel.click({ timeout: 1000 }); await page.waitForTimeout(250); if (!(await modalInfo(page))) return true; } } catch {}
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(250);
  return !(await modalInfo(page));
}
async function dismissOverlays(page) {
  for (let i = 0; i < 3; i += 1) {
    if (!(await modalInfo(page))) break;
    await closeOverlays(page);
    await page.waitForTimeout(180);
  }
}
async function collectElements(page) {
  return page.evaluate(() => {
    const sel = 'main.content button, main.content a[href], main.content [role="button"], main.content input, main.content select, main.content textarea, main.content [tabindex]';
    return [...document.querySelectorAll(sel)].map((el, i) => {
      const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
      const label = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 180);
      const eye = el.type === 'password' ? [...(el.closest('label,.field,td,div')?.querySelectorAll('button') || [])].map((b) => (b.innerText || b.getAttribute('aria-label') || '').trim()).join('|') : '';
      return { i, tag: el.tagName.toLowerCase(), text: label, visible: r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none', x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'), type: el.type || '', href: el.getAttribute('href') || '', name: el.name || '', placeholder: el.placeholder || '', value: el.value ? String(el.value).slice(0, 120) : '', passwordEye: eye, classes: String(el.className || '').slice(0, 180) };
    });
  });
}
function attachContextListeners(context, tag) {
  context.on('request', (req) => { if (req.url().includes('/app/fnbox/api/')) results.apiRequests.push({ at: now(), tag, method: req.method(), url: req.url().replace(BASE, ''), postData: (req.postData() || '').slice(0, 2000) }); });
  context.on('response', async (res) => {
    if (!res.url().includes('/app/fnbox/api/')) return;
    const rec = [...results.apiRequests].reverse().find((r) => r.url === res.url().replace(BASE, '') && r.method === res.request().method() && !r.status);
    if (rec) { rec.status = res.status(); try { if (res.status() >= 400) rec.body = (await res.text()).slice(0, 1200); } catch {} }
  });
}
async function installMutationGuard(context) {
  let allow = false;
  await context.route('**/app/fnbox/api/**', (route) => {
    const req = route.request();
    if (!allow && ['POST','PUT','PATCH','DELETE'].includes(req.method())) { results.blockedMutations.push({ at: now(), method: req.method(), url: req.url().replace(BASE, '') }); return route.abort('failed'); }
    return route.continue();
  });
  return { setAllowed(v) { allow = v; }, async post(path, data, headers = {}) { allow = true; try { return await context.request.post(path, { data, headers }); } finally { allow = false; } } };
}
async function crawlRoute(page, target, index) {
  const started = results.apiRequests.length;
  const consoleStart = results.consoleErrors.length;
  const pageErrorStart = results.pageErrors.length;
  const routeResult = { ...target, index, url: BASE + '#' + target.path, status: 'ok', title: '', textLength: 0, elements: 0, visibleElements: 0, screenshot: '', consoleErrors: [], pageErrors: [], apiErrors: [], modal: null, whiteScreen: false, overflowX: false };
  try {
    await page.goto(BASE + '#' + target.path, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
    await page.waitForSelector('main.content', { timeout: 10000 });
    await page.waitForTimeout(850);
    routeResult.title = await page.title();
    routeResult.textLength = await page.locator('main.content').innerText().then((x) => x.length).catch(() => 0);
    routeResult.whiteScreen = routeResult.textLength < 20;
    routeResult.overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    const elements = await collectElements(page);
    routeResult.elements = elements.length;
    routeResult.visibleElements = elements.filter((e) => e.visible).length;
    fs.writeFileSync(path.join(outDir, `elements-${String(index).padStart(2,'0')}-${safeName(target.path)}.json`), JSON.stringify(elements, null, 2));
    routeResult.screenshot = `screenshots/route-${String(index).padStart(2,'0')}-${safeName(target.path)}.png`;
    await page.screenshot({ path: path.join(shotDir, path.basename(routeResult.screenshot)), fullPage: false }).catch(() => {});
    for (const e of elements.filter((x) => x.visible && x.type === 'password')) results.passwordInputs.push({ route: target.path, placeholder: e.placeholder, eye: e.passwordEye, valueLength: e.value.length });
    const safeRe = /^(刷新|搜索|查询|筛选|重置|展开|收起|取消|关闭|返回|上一页|下一页|详情|查看|编辑|新建|添加|复制|下载|导出|日志|配置|证书|DNS|模板|运行环境|站点|容器|编排|镜像|仓库|网络|存储卷|概览|全部|已启动|已停止|正常|警告|错误|更多|设置|预览|生成|检测|测试|连接|扫描)/;
    const highRiskRe = /^(删除|停止|重启|卸载|清空|覆盖|恢复|还原|拉黑|封禁|升级|安装|执行|提交|保存|确认|备份|上传|启用|禁用|应用)([\s:：]|$)/;
    const isHighRisk = (value) => {
      const text = value.trim();
      if (!highRiskRe.test(text) || text.length > 16) return false;
      if ((target.path === '/logs' || target.path === '/audit') && text === '清空') return false;
      return true;
    };
    const handles = await page.$$('main.content button, main.content a[href], main.content [role="button"]');
    let actions = 0;
    for (const handle of handles) {
      if (actions >= 22) break;
      try {
        if (!(await handle.isVisible()) || !(await handle.isEnabled())) continue;
        const text = (await handle.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        const aria = await handle.getAttribute('aria-label').catch(() => '');
        const label = `${text} ${aria}`.trim();
        if (!label || isHighRisk(label) || /^https?:/.test(await handle.getAttribute('href').catch(() => '') || '')) continue;
        if (!safeRe.test(label) && label.length > 14) continue;
        const before = results.apiRequests.length;
        await handle.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
        await handle.click({ timeout: 2500 }).catch(() => {});
        await page.waitForTimeout(360);
        const modal = await modalInfo(page);
        const toast = await toastText(page);
        const newRequests = results.apiRequests.slice(before).map((r) => ({ method: r.method, url: r.url, status: r.status }));
        results.interactions.push({ route: target.path, element: label.slice(0,160), clicked: true, url: page.url(), modal: modal?.title || null, toast, requests: newRequests, at: now() });
        actions += 1;
        if (modal) { routeResult.modal = modal.title || modal.text.slice(0,120); await page.screenshot({ path: path.join(shotDir, `modal-${String(index).padStart(2,'0')}-${safeName(target.path)}-${safeName(label)}.png`) }).catch(() => {}); await closeOverlays(page); }
        if (!page.url().includes('#' + target.path.split('?')[0])) { await page.goto(BASE + '#' + target.path, { waitUntil: 'domcontentloaded' }).catch(() => {}); await page.waitForTimeout(350); }
      } catch (error) { results.interactions.push({ route: target.path, element: 'unknown', clicked: false, error: String(error).slice(0,300), at: now() }); }
    }
    const riskHandles = await page.$$('main.content button');
    let riskActions = 0;
    for (const handle of riskHandles) {
      if (riskActions >= 5) break;
      try {
        if (!(await handle.isVisible()) || !(await handle.isEnabled())) continue;
        const text = (await handle.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        if (!isHighRisk(text)) continue;
        const before = results.apiRequests.length;
        await handle.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
        await handle.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(750);
        const modal = await modalInfo(page);
        const toast = await toastText(page);
        const newRequests = results.apiRequests.slice(before).map((r) => ({ method: r.method, url: r.url, status: r.status }));
        results.interactions.push({ route: target.path, element: text.slice(0,160), highRiskProbe: true, clicked: true, modal: modal?.title || null, modalText: modal?.text?.slice(0,500) || null, toast, requests: newRequests, at: now() });
        if (modal) { await page.screenshot({ path: path.join(shotDir, `risk-${String(index).padStart(2,'0')}-${safeName(target.path)}-${safeName(text)}.png`) }).catch(() => {}); await closeOverlays(page); }
        riskActions += 1;
      } catch (error) { results.interactions.push({ route: target.path, element: 'risk-unknown', highRiskProbe: true, clicked: false, error: String(error).slice(0,300), at: now() }); }
    }
    const formButtons = await page.$$('main.content button');
    let formActions = 0;
    for (const handle of formButtons) {
      if (formActions >= 2) break;
      try {
        if (!(await handle.isVisible()) || !(await handle.isEnabled())) continue;
        const text = (await handle.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        if (!/^(新建|添加|编辑|创建)/.test(text)) continue;
        await handle.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(450);
        const form = page.locator('main.content form, main.content .form-grid, main.content [role="dialog"]').first();
        if (!(await form.isVisible({ timeout: 500 }).catch(() => false))) continue;
        const submit = form.locator('button').filter({ hasText: /^(保存|创建|提交|确定|加密保存)/ }).first();
        if (await submit.isVisible({ timeout: 500 }).catch(() => false)) { await submit.click({ timeout: 1500 }).catch(() => {}); await page.waitForTimeout(450); results.interactions.push({ route: target.path, element: `空表单提交:${text}`, formValidation: true, toast: await toastText(page), at: now() }); }
        await closeOverlays(page); formActions += 1;
      } catch {}
    }
    await dismissOverlays(page);
  } catch (error) { routeResult.status = 'error'; routeResult.error = String(error).slice(0,500); }
  routeResult.consoleErrors = results.consoleErrors.slice(consoleStart).map((x) => x.text).slice(0,20);
  routeResult.pageErrors = results.pageErrors.slice(pageErrorStart).map((x) => x.text).slice(0,20);
  routeResult.apiErrors = results.apiRequests.slice(started).filter((r) => r.status && r.status >= 400).map((r) => ({ method: r.method, url: r.url, status: r.status, body: r.body })).slice(0,20);
  results.routes.push(routeResult);
  return routeResult;
}
async function runTargetedCopyTests(page) {
  const record = (item) => results.copies.push({ at: now(), ...item });
  try {
    await page.goto(BASE + '#/settings', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('main.content', { timeout: 10000 });
    await page.waitForTimeout(500);
    await dismissOverlays(page);
    await page.evaluate(() => { window.__qaCopied = []; });
    await page.getByRole('button', { name: '复制' }).first().click({ timeout: 5000 });
    await page.waitForTimeout(400);
    const copied = await page.evaluate(() => window.__qaCopied.at(-1) || '');
    const clipboard = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '<clipboard-read-denied>');
    record({ route: '/settings', element: '主题 JSON 复制', copied: copied.slice(0, 500), clipboard: clipboard.slice(0, 500), toast: await toastText(page), match: Boolean(copied && clipboard === copied && copied.length > 20) });
  } catch (error) { record({ route: '/settings', element: '主题 JSON 复制', error: String(error).slice(0, 300) }); }
  try {
    await page.goto(BASE + '#/medialib', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('main.content', { timeout: 10000 });
    await page.waitForTimeout(500);
    await dismissOverlays(page);
    await page.getByRole('button', { name: '容器配置引导' }).click({ timeout: 5000 });
    await page.waitForTimeout(500);
    const copyButton = page.locator('main.content button', { hasText: '复制' }).first();
    if (await copyButton.isVisible({ timeout: 3000 }).catch(() => false)) {
      await page.evaluate(() => { window.__qaCopied = []; });
      await copyButton.click({ timeout: 5000 });
      await page.waitForTimeout(400);
      const copied = await page.evaluate(() => window.__qaCopied.at(-1) || '');
      const clipboard = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '<clipboard-read-denied>');
      record({ route: '/medialib', element: '容器配置片段复制', copied: copied.slice(0, 500), clipboard: clipboard.slice(0, 500), toast: await toastText(page), match: Boolean(copied && clipboard === copied && copied.length > 10) });
    } else {
      record({ route: '/medialib', element: '容器配置片段复制', skipped: '当前本地环境未展示可复制配置片段' });
    }
  } catch (error) { record({ route: '/medialib', element: '容器配置片段复制', error: String(error).slice(0, 300) }); }
  try {
    await page.goto(BASE + '#/files', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('main.content', { timeout: 10000 });
    await page.waitForTimeout(500);
    await dismissOverlays(page);
    const copyButton = page.locator('main.content button', { hasText: '复制' }).first();
    if (await copyButton.isVisible({ timeout: 2000 }).catch(() => false)) {
      await copyButton.click({ timeout: 3000 });
      await page.waitForTimeout(500);
      const modal = await modalInfo(page);
      record({ route: '/files', element: '文件复制计划入口', modalTitle: modal?.title || null, modalText: modal?.text?.slice(0, 500) || null, highRiskPreviewOnly: true });
      await page.screenshot({ path: path.join(shotDir, 'files-copy-plan-modal.png') }).catch(() => {});
      await closeOverlays(page);
    } else {
      record({ route: '/files', element: '文件复制计划入口', skipped: '本地无可用文件行，环境不具备' });
    }
  } catch (error) { record({ route: '/files', element: '文件复制计划入口', error: String(error).slice(0, 300) }); }
  record({ route: '/sites?tab=logs', element: '站点日志复制', skipped: '本地 QA 实例无站点与容器日志，环境不具备；NAS 真机需补测' });
}
async function runCopyTests(page) {
  await runTargetedCopyTests(page);
  for (const target of routeTargets) {
    try {
      await page.goto(BASE + '#' + target.path, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(500);
      await dismissOverlays(page);
      const handles = await page.$$('main.content button');
      let n = 0;
      for (const handle of handles) {
        if (n >= 8) break;
        const label = `${await handle.innerText().catch(() => '')} ${await handle.getAttribute('aria-label').catch(() => '')} ${await handle.getAttribute('title').catch(() => '')}`;
        if (!/复制|copy/i.test(label) || !(await handle.isVisible().catch(() => false))) continue;
        await page.evaluate(() => { window.__qaCopied = []; });
        await handle.scrollIntoViewIfNeeded().catch(() => {});
        await handle.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(300);
        const copied = await page.evaluate(() => window.__qaCopied || []).catch(() => []);
        let clipboard = '';
        try { clipboard = await page.evaluate(() => navigator.clipboard.readText()); } catch { clipboard = '<clipboard-read-denied>'; }
        results.copies.push({ route: target.path, element: label.replace(/\s+/g,' ').trim().slice(0,160), copied: copied.at(-1)?.slice(0,500) || '', clipboard: clipboard.slice(0,500), toast: await toastText(page), at: now() });
        n += 1;
        if (await modalInfo(page)) await closeOverlays(page);
      }
    } catch (error) { results.copies.push({ route: target.path, error: String(error).slice(0,300), at: now() }); }
  }
}

async function runSecretTests(context, page, guard) {
  const sessionResp = await context.request.get('api/v1/session');
  const sessionJson = await sessionResp.json();
  const csrf = sessionJson.data.csrf;
  guard.setAllowed(true);
  const existingResp = await context.request.get('api/v1/config/credentials');
  const existingJson = await existingResp.json().catch(() => ({ data: [] }));
  for (const row of existingJson.data || []) {
    if (String(row.label || '').startsWith('QA 巡检临时凭据')) {
      await context.request.delete(`api/v1/config/credentials/${encodeURIComponent(row.id)}`, { headers: { 'x-fnbox-csrf': csrf } }).catch(() => {});
    }
  }
  guard.setAllowed(false);
  await guard.post('api/v1/config/credentials', { kind: 'other', label: 'QA 巡检临时凭据 A', username: 'qa-a', secret: 'QA-SECRET-A-1234567890' }, { 'x-fnbox-csrf': csrf });
  await guard.post('api/v1/config/credentials', { kind: 'other', label: 'QA 巡检临时凭据 B', username: 'qa-b', secret: 'QA-SECRET-B-0987654321' }, { 'x-fnbox-csrf': csrf });
  guard.setAllowed(true);
  const listResponsePromise = page.waitForResponse((r) => r.url().includes('/api/v1/config/credentials') && r.request().method() === 'GET', { timeout: 15000 });
  await page.goto(BASE + '#/credentials', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main.content', { timeout: 10000 });
  await page.waitForTimeout(800);
  await dismissOverlays(page);
  const listResponse = await listResponsePromise;
  const listJson = await listResponse.json();
  const listText = JSON.stringify(listJson);
  results.secrets.push({ group: 'credentials-list', status: listResponse.status(), leaksSecretField: /secretSealed|"secret"\s*:/.test(listText), count: listJson.data?.length || 0 });
  async function revealRow(label) {
    await dismissOverlays(page);
    const row = page.locator('tr', { hasText: label }).first();
    await row.getByRole('button', { name: '查看' }).click({ timeout: 5000 });
    const resp = await page.waitForResponse((r) => r.url().includes('/reveal') && r.request().method() === 'POST', { timeout: 8000 });
    const json = await resp.json();
    await page.waitForSelector('.secret-plain', { timeout: 5000 });
    const dom = await page.locator('.secret-plain').innerText();
    const storage = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage }, href: location.href }));
    return { status: resp.status(), keys: Object.keys(json.data || {}), domMatches: dom === json.data.secret, domPreview: dom.slice(0,80), storageLeak: JSON.stringify(storage).includes(json.data.secret), expiresInSec: json.data.expiresInSec };
  }
  const a = await revealRow('QA 巡检临时凭据 A');
  results.secrets.push({ group: 'reveal-a', ...a });
  await page.goto(BASE + '#/dashboard', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  results.secrets.push({ group: 'route-change-hide', visibleCards: await page.locator('.secret-plain').count() });
  await page.goto(BASE + '#/credentials', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main.content', { timeout: 10000 });
  await page.waitForTimeout(700);
  const b = await revealRow('QA 巡检临时凭据 B');
  results.secrets.push({ group: 'reveal-b', ...b });
  const autoHideMs = Math.max(31000, Number(b.expiresInSec || 30) * 1000 + 1500);
  await page.waitForTimeout(autoHideMs);
  results.secrets.push({ group: 'auto-hide-timeout', waitedMs: autoHideMs, visibleCards: await page.locator('.secret-plain').count() });
  const a2 = await revealRow('QA 巡检临时凭据 A');
  results.secrets.push({ group: 'reveal-a-again', ...a2 });
  results.secrets.push({ group: 'single-reveal-card', visibleCards: await page.locator('.secret-plain').count() });
  await page.getByRole('button', { name: '隐藏' }).first().click();
  await page.waitForSelector('.secret-plain', { state: 'detached', timeout: 3000 });
  await page.locator('tr', { hasText: 'QA 巡检临时凭据 A' }).first().getByRole('button', { name: '编辑' }).click();
  await page.waitForSelector('input[type="password"]', { timeout: 5000 });
  const editValue = await page.locator('input[type="password"]').first().inputValue();
  results.secrets.push({ group: 'edit-form-no-backfill', passwordValueLength: editValue.length });
  await page.getByRole('button', { name: '取消编辑' }).click().catch(() => page.keyboard.press('Escape'));
  await dismissOverlays(page);
  guard.setAllowed(false);
  const blockedBeforeDelete = results.blockedMutations.length;
  const deleteRequestsBefore = results.apiRequests.filter((r) => r.method === 'DELETE' && r.url.includes('/config/credentials/')).length;
  await page.locator('tr', { hasText: 'QA 巡检临时凭据 A' }).first().getByRole('button', { name: '删除' }).click();
  await page.waitForSelector('.confirm-modal', { timeout: 4000 });
  const deleteModal = await modalInfo(page);
  results.secrets.push({ group: 'credential-delete-confirm', modalTitle: deleteModal?.title || null, buttons: deleteModal?.buttons || [], blockedMutationsBeforeCancel: results.blockedMutations.length - blockedBeforeDelete, deleteRequestsBeforeCancel: results.apiRequests.filter((r) => r.method === 'DELETE' && r.url.includes('/config/credentials/')).length - deleteRequestsBefore });
  await page.screenshot({ path: path.join(shotDir, 'credential-delete-confirm.png') }).catch(() => {});
  await page.locator('.confirm-modal').getByRole('button', { name: '取消' }).click();
  await page.waitForTimeout(300);
  const auditResp = await context.request.get('api/v1/logs/search?source=audit&q=credential.reveal');
  const auditJson = await auditResp.json();
  results.secrets.push({ group: 'audit-read', status: auditResp.status(), revealEvents: (auditJson.data || []).filter((x) => String(x.action || x.event || '').includes('credential.reveal')).length });
  await page.goto(BASE + '#/medialib', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await dismissOverlays(page);
  await page.getByRole('button', { name: '媒体服务' }).click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(600);
  const mediaInputs = await collectElements(page);
  const eyeButtons = page.locator('.eye-btn');
  const eyeCount = await eyeButtons.count();
  const mediaEye = { group: 'media-service-eye', eyeCount, clicked: false };
  if (eyeCount > 0) {
    const beforeReveal = results.apiRequests.filter((r) => r.url.includes('/media-library/config/reveal')).length;
    await eyeButtons.first().click({ timeout: 4000 });
    await page.waitForTimeout(600);
    const revealRequests = results.apiRequests.filter((r) => r.url.includes('/media-library/config/reveal')).slice(beforeReveal);
    const firstInput = page.locator('.secret-input input').first();
    mediaEye.clicked = true;
    mediaEye.toast = await toastText(page);
    mediaEye.inputType = await firstInput.getAttribute('type').catch(() => '');
    mediaEye.revealRequests = revealRequests.map((r) => ({ method: r.method, url: r.url, status: r.status }));
    mediaEye.storageLeak = await page.evaluate(() => {
      const value = document.querySelector('.secret-input input')?.value || '';
      return value ? JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, href: location.href }).includes(value) : false;
    });
    if (await eyeButtons.first().isVisible().catch(() => false)) await eyeButtons.first().click({ timeout: 2000 }).catch(() => {});
  }
  results.secrets.push(mediaEye);
  results.secrets.push({ group: 'media-page-password-controls', passwordInputs: mediaInputs.filter((e) => e.type === 'password').length, eyeButtons: mediaInputs.filter((e) => /查看|显示|eye/i.test(e.text)).length });
  guard.setAllowed(false);
}
async function runPermissionTests(browser) {
  const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: { 'x-trim-userid': 'qa-nonadmin', 'x-trim-username': 'qa-nonadmin', 'x-trim-isadmin': '0' }, permissions: ['clipboard-read','clipboard-write'] });
  attachContextListeners(context, 'non-admin');
  await installMutationGuard(context);
  const page = await context.newPage();
  await page.goto(BASE + '#/credentials', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const list = await context.request.get('api/v1/config/credentials');
  const reveal = await context.request.post('api/v1/config/credentials/cred-qa/reveal');
  results.permissions.push({ principal: 'non-admin', credentialsListStatus: list.status(), revealStatus: reveal.status(), pageText: (await page.locator('main.content').innerText().catch(() => '')).slice(0,500) });
  await context.close();
}

async function runMobileTests(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', extraHTTPHeaders: adminHeaders });
  attachContextListeners(context, 'mobile');
  await installMutationGuard(context);
  const page = await context.newPage();
  for (const target of routeTargets) {
    try {
      await page.goto(BASE + '#' + target.path, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(500);
      const m = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, overflow: document.documentElement.scrollWidth > window.innerWidth + 2, buttons: document.querySelectorAll('main.content button, main.content a').length, visibleButtons: [...document.querySelectorAll('main.content button, main.content a')].filter((e) => e.offsetParent !== null).length }));
      results.mobile.push({ route: target.path, ...m });
      if (m.overflow || target.path === '/dashboard') await page.screenshot({ path: path.join(shotDir, `mobile-${safeName(target.path)}.png`) }).catch(() => {});
    } catch (error) { results.mobile.push({ route: target.path, error: String(error).slice(0,250) }); }
  }
  await page.goto(BASE + '#/dashboard');
  await page.waitForTimeout(500);
  await page.locator('.menu-btn').click().catch(() => {});
  await page.waitForTimeout(400);
  results.mobile.push({ route: 'mobile-menu', sidebarOpen: await page.locator('.sidebar.open').count() > 0 });
  await page.screenshot({ path: path.join(shotDir, 'mobile-menu.png') }).catch(() => {});
  await context.close();
}

async function runShellTests(page) {
  await page.goto(BASE + '#/dashboard');
  await page.waitForTimeout(800);
  await page.locator('.cmd-trigger').click();
  await page.waitForTimeout(300);
  await page.keyboard.type('站点', { delay: 30 });
  await page.waitForTimeout(500);
  results.shell.push({ component: 'command-palette', open: await page.locator('.command-palette, [role="dialog"]').count() > 0, text: (await page.locator('body').innerText()).includes('站点') });
  await page.screenshot({ path: path.join(shotDir, 'command-palette.png') }).catch(() => {});
  await page.keyboard.press('Escape');
  await page.locator('.notification-trigger').click();
  await page.waitForTimeout(400);
  results.shell.push({ component: 'notifications', open: await page.locator('.notification-panel').isVisible().catch(() => false) });
  await page.screenshot({ path: path.join(shotDir, 'notifications.png') }).catch(() => {});
  await page.locator('.notification-panel .icon-btn').click().catch(() => {});
  const group = page.locator('.nav-group-head').first();
  const before = await group.getAttribute('aria-expanded').catch(() => '');
  await group.click();
  await page.waitForTimeout(250);
  const after = await group.getAttribute('aria-expanded').catch(() => '');
  results.shell.push({ component: 'sidebar-group-collapse', before, after, changed: before !== after });
}

function writeMarkdown() {
  const lines = ['# FnBox Playwright 巡检原始结果', '', `生成时间：${results.meta.startedAt}`, `路由数：${results.routes.length}；交互动作：${results.interactions.length}；复制动作：${results.copies.length}；敏感专项：${results.secrets.length}；移动端：${results.mobile.length}`, '', '## 路由冒烟', '| 路由 | 标题 | 元素 | 可见 | 白屏 | 横向溢出 | API 错误 | 控制台错误 | 截图 |', '| --- | --- | ---: | ---: | --- | --- | --- | --- | --- |'];
  for (const r of results.routes) lines.push(`| ${r.path} | ${r.title} | ${r.elements} | ${r.visibleElements} | ${r.whiteScreen ? '是' : '否'} | ${r.overflowX ? '是' : '否'} | ${r.apiErrors.length} | ${r.consoleErrors.length} | ${r.screenshot} |`);
  lines.push('', '## API 错误');
  for (const r of results.routes.filter((x) => x.apiErrors.length)) { lines.push(`### ${r.path}`); for (const e of r.apiErrors) lines.push(`- ${e.method} ${e.url} → ${e.status}：${(e.body || '').slice(0,220)}`); }
  lines.push('', '## 复制专项', '| 路由 | 元素 | 复制内容预览 | 剪贴板 | 提示 |', '| --- | --- | --- | --- | --- |');
  for (const c of results.copies) lines.push(`| ${c.route} | ${c.element || ''} | ${(c.copied || '').replace(/\|/g,'/').slice(0,100)} | ${(c.clipboard || '').replace(/\|/g,'/').slice(0,100)} | ${c.toast || ''} |`);
  lines.push('', '## 敏感明文与权限');
  for (const s of results.secrets) lines.push(`- ${s.group}: ${JSON.stringify(s).slice(0,700)}`);
  for (const p of results.permissions) lines.push(`- permission ${p.principal}: list=${p.credentialsListStatus}, reveal=${p.revealStatus}`);
  lines.push('', '## 移动端溢出');
  for (const m of results.mobile.filter((x) => x.overflow || x.error)) lines.push(`- ${m.route}: ${m.error || `scrollWidth=${m.scrollWidth}, innerWidth=${m.innerWidth}`}`);
  fs.writeFileSync(path.join(outDir, 'inspection-results.md'), lines.join('\n'));
}

const browser = await chromium.launch({ executablePath: '/usr/local/bin/chromium', headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
try {
  const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read','clipboard-write'], ignoreHTTPSErrors: true, extraHTTPHeaders: adminHeaders });
  attachContextListeners(context, 'admin');
  const guard = await installMutationGuard(context);
  const page = await context.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') results.consoleErrors.push({ at: now(), tag: 'admin', type: msg.type(), text: msg.text().slice(0,800) }); });
  page.on('pageerror', (err) => results.pageErrors.push({ at: now(), tag: 'admin', text: String(err).slice(0,800) }));
  await page.addInitScript(() => { window.__qaCopied = []; const original = navigator.clipboard?.writeText?.bind(navigator.clipboard); if (original) navigator.clipboard.writeText = async (text) => { window.__qaCopied.push(String(text)); return original(text); }; });
  await page.goto(BASE + '#/dashboard', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main.content', { timeout: 15000 });
  await page.waitForTimeout(1000);
  if (process.env.FNBOX_QA_SKIP_ROUTES !== '1') {
    for (let i = 0; i < routeTargets.length; i += 1) { await crawlRoute(page, routeTargets[i], i); results.meta.completedRoutes = i + 1; fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2)); }
  }
  await runCopyTests(page);
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  if (process.env.FNBOX_QA_SKIP_SECRETS !== '1') {
    await runSecretTests(context, page, guard);
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  }
  await runShellTests(page);
  await runPermissionTests(browser);
  await runMobileTests(browser);
  writeMarkdown();
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ routes: results.routes.length, interactions: results.interactions.length, copies: results.copies.length, secrets: results.secrets.length, mobile: results.mobile.length, consoleErrors: results.consoleErrors.length, pageErrors: results.pageErrors.length }, null, 2));
} finally { await browser.close(); }

