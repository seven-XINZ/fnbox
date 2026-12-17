// 额外管理员确认口令已移除：红动作统一由管理员会话、CSRF 与显式确认词约束。
// 本测试锁定当前模型，防止旧口令门、向导字段和前端输入重新出现。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const webDir = path.join(root, 'web', 'src');

function walkWeb(dir = webDir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkWeb(full, out);
    else if (ent.isFile() && /\.(ts|vue)$/.test(ent.name)) out.push(full);
  }
  return out;
}

test('当前安全文档只描述会话、CSRF 与确认词，不再描述额外口令门', () => {
  const security = read('docs/security.md');
  const readme = read('README.md');
  for (const token of [
    'X-Trim-Isadmin',
    'X-Fnbox-Csrf',
    'confirm=APPLY',
    '不再设置额外应用管理员口令',
    'POST /api/v1/appstore/fnpack-install/apply',
  ]) {
    assert.ok(security.includes(token), `docs/security.md 缺少当前安全模型：${token}`);
  }
  for (const token of ['管理员会话', 'CSRF', 'confirm=APPLY', '不再设置额外应用管理员口令']) {
    assert.ok(readme.includes(token), `README.md 缺少当前安全模型：${token}`);
  }
  for (const stale of ['adminPasswordOk', 'verifyPassword', 'scrypt', 'wizard_admin_password', '额外管理员确认口令仅用于']) {
    assert.ok(!security.includes(stale), `docs/security.md 残留旧口令模型：${stale}`);
    assert.ok(!readme.includes(stale), `README.md 残留旧口令模型：${stale}`);
  }
});

test('前端不再发送或输入额外管理员口令，AI 设置进入面板', () => {
  const files = walkWeb();
  assert.ok(files.length > 20, `web/src 应扫描到大量文件，实际 ${files.length}`);
  for (const full of files) {
    const rel = path.relative(root, full).split(path.sep).join('/');
    const code = fs.readFileSync(full, 'utf8');
    assert.ok(!/adminPassword/i.test(code), `${rel} 不得残留 adminPassword 字段`);
    assert.ok(!/installPassword/.test(code), `${rel} 不得残留安装口令状态`);
  }
  const appStore = read('web/src/pages/AppStorePage.vue');
  assert.ok(appStore.includes('/api/v1/appstore/fnpack-install/apply'));
  assert.ok(appStore.includes("installConfirmText.value.trim() !== 'APPLY'"));

  const settings = read('web/src/pages/SettingsPage.vue');
  for (const token of ['/api/v1/settings/ai', 'SecretInput', 'aiForm.provider', 'aiForm.model', 'aiForm.apiKey']) {
    assert.ok(settings.includes(token), `SettingsPage 缺少 AI 面板配置：${token}`);
  }
});

test('后端口令校验链路已删除，AI 设置保存路由已接通', () => {
  const server = read('src/server.ts');
  assert.ok(!server.includes('adminPasswordOk'), 'server.ts 不得保留 adminPasswordOk');
  assert.ok(!server.includes('verifyPassword'), 'server.ts 不得保留口令校验导入/调用');
  assert.ok(server.includes("path: '/api/v1/settings/ai',\n  admin: true,\n  csrf: true"));
  assert.ok(server.includes('saveAiSettings('));

  const fnpack = read('src/domain/fnpack-sources.ts');
  assert.ok(!fnpack.includes('assertAdminPassword'), 'fnpack-sources.ts 不得保留 assertAdminPassword');
  assert.ok(!fnpack.includes('verifyPassword'), 'fnpack-sources.ts 不得保留 verifyPassword');
  assert.ok(!fnpack.includes('getSettings'), 'fnpack-sources.ts 不得再读取口令哈希设置');

  for (const rel of [
    'src/domain/appstore.ts',
    'src/domain/sites.ts',
    'src/domain/certs.ts',
    'src/domain/plans.ts',
  ]) {
    assert.ok(!read(rel).includes('adminPassword'), `${rel} 不得残留 adminPassword 形参或透传`);
  }
  assert.ok(!exists('src/core/password.ts'), '未使用的口令哈希原语文件应删除');
});

test('飞牛安装/配置/升级向导只保留访问方式，脚本不再生成安装口令', () => {
  for (const rel of ['wizard/install', 'wizard/config', 'wizard/upgrade']) {
    const wizard = JSON.parse(read(rel));
    const text = JSON.stringify(wizard);
    assert.ok(!text.includes('wizard_admin_password'), `${rel} 不得收集管理员口令`);
    assert.ok(!text.includes('wizard_ai_'), `${rel} 不得收集 AI 配置`);
  }
  const install = read('cmd/install_init');
  const upgradeInit = read('cmd/upgrade_init');
  const upgradeCallback = read('cmd/upgrade_callback');
  const configCallback = read('cmd/config_callback');
  for (const [rel, script] of [
    ['cmd/install_init', install],
    ['cmd/upgrade_init', upgradeInit],
    ['cmd/upgrade_callback', upgradeCallback],
    ['cmd/config_callback', configCallback],
  ]) {
    assert.ok(!script.includes('wizard_admin_password'), `${rel} 不得读取向导管理员口令`);
    assert.ok(!/sha256sum\s+.*admin-password/.test(script), `${rel} 不得生成管理员口令哈希`);
  }
  assert.ok(install.includes('wizard_access_mode'));
  assert.ok(install.includes('wizard_service_port'));
});
