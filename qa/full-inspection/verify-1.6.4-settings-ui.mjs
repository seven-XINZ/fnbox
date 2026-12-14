import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('/opt/vm/preinstall/npm-global/lib/node_modules/playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.FNBOX_QA_OUT_DIR ? path.resolve(process.env.FNBOX_QA_OUT_DIR) : path.join(here, 'output-1.6.4');
fs.mkdirSync(outDir, { recursive: true });
const base = process.env.FNBOX_QA_BASE || 'http://127.0.0.1:8621/app/fnbox/';

const browser = await chromium.launch({ headless: true, executablePath: '/usr/local/bin/chromium' });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  extraHTTPHeaders: {
    'x-trim-userid': 'seven',
    'x-trim-username': 'seven',
    'x-trim-isadmin': '1',
  },
});
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(String(error)));

const result = { ok: false, pageErrors, checks: [] };
function check(name, ok, detail = '') {
  result.checks.push({ name, ok, detail });
  if (!ok) throw new Error(`${name}: ${detail}`);
}

try {
  await page.goto(`${base}#/settings`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForSelector('main.content', { timeout: 10000 });
  await page.getByRole('heading', { name: 'AI 模型设置' }).waitFor({ timeout: 10000 });

  check('设置页不再出现管理员确认口令', await page.locator('main.content').getByText(/管理员确认口令|管理员口令/).count() === 0);
  const aiCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'AI 模型设置' }) });
  check('AI 面板提供 Provider 与密钥表单', await aiCard.getByRole('combobox').count() === 1 && await aiCard.getByPlaceholder('留空表示不修改；保存后仅显示掩码').count() === 1);

  const saveResponse = page.waitForResponse((res) => res.url().includes('/api/v1/settings/ai') && res.request().method() === 'POST', { timeout: 15000 });
  await aiCard.getByRole('checkbox', { name: '启用 AI' }).check();
  await aiCard.getByRole('combobox').selectOption('local');
  await aiCard.getByPlaceholder('例如：本地 Ollama').fill('QA 本地 Ollama');
  await aiCard.getByPlaceholder('例如：qwen2.5:7b').fill('qwen2.5:7b');
  await aiCard.getByPlaceholder('留空表示不修改；保存后仅显示掩码').fill('qa-ui-secret-key');
  await aiCard.getByRole('button', { name: '保存 AI 设置' }).click();
  const response = await saveResponse;
  const body = await response.json();
  check('AI 保存接口返回 200', response.status() === 200, `status=${response.status()} body=${JSON.stringify(body).slice(0, 300)}`);
  check('保存响应不回显明文 Key', body?.data?.ai?.apiKey === '••••••', JSON.stringify(body?.data?.ai));
  await page.getByText('AI 设置已保存').waitFor({ timeout: 10000 });
  await page.screenshot({ path: path.join(outDir, 'settings-ai-saved.png'), fullPage: true });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main.content', { timeout: 10000 });
  await page.getByRole('heading', { name: 'AI 模型设置' }).waitFor({ timeout: 10000 });
  const reloadedCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'AI 模型设置' }) });
  check('刷新后模型名回显', await reloadedCard.getByPlaceholder('例如：qwen2.5:7b').inputValue() === 'qwen2.5:7b');
  check('刷新后密钥输入框留空', await reloadedCard.getByPlaceholder('留空表示不修改；保存后仅显示掩码').inputValue() === '');
  check('刷新后启用状态回显', await reloadedCard.getByRole('checkbox', { name: '启用 AI' }).isChecked());

  await page.goto(`${base}#/appstore`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForSelector('main.content', { timeout: 10000 });
  await page.waitForTimeout(800);
  check('应用商店页无管理员口令输入', await page.locator('main.content input[type="password"]').count() === 0);
  check('应用商店页无管理员口令文案', await page.locator('main.content').getByText(/管理员确认口令|管理员口令/).count() === 0);
  await page.screenshot({ path: path.join(outDir, 'appstore-no-admin-password.png'), fullPage: true });

  check('浏览器无页面级异常', pageErrors.length === 0, pageErrors.join('\n'));
  result.ok = true;
} finally {
  result.pageErrors = pageErrors;
  fs.writeFileSync(path.join(outDir, 'verify-1.6.4-settings-ui.json'), JSON.stringify(result, null, 2));
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
