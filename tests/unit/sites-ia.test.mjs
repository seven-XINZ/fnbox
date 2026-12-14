import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const sitesPage = read('web/src/pages/SitesPage.vue');
const dnsTab = read('web/src/pages/sites/SiteDnsTab.vue');
const extrasTab = read('web/src/pages/sites/SiteExtrasTab.vue');
const settingsPanel = read('web/src/pages/sites/SiteSettingsPanel.vue');
const siteSettingsUtil = read('web/src/utils/siteSettings.ts');
const sitesApi = read('web/src/api/sites.ts');

test('站点管理顶层信息架构对齐网站、证书、DNS、模板和运行环境', () => {
  assert.match(sitesPage, /import CertsPage from '\.\/CertsPage\.vue'/);
  assert.match(sitesPage, /import SiteDnsTab from '\.\/sites\/SiteDnsTab\.vue'/);
  assert.match(sitesPage, /import SiteExtrasTab from '\.\/sites\/SiteExtrasTab\.vue'/);
  assert.match(sitesPage, /tab = ref<'sites' \| 'certs' \| 'dns' \| 'templates' \| 'runtimes'>/);
  assert.match(sitesPage, /switchTab\('sites'\)/);
  assert.match(sitesPage, /switchTab\('certs'\)/);
  assert.match(sitesPage, /switchTab\('dns'\)/);
  assert.match(sitesPage, /switchTab\('templates'\)/);
  assert.match(sitesPage, /switchTab\('runtimes'\)/);
  assert.match(sitesPage, />网站</);
  assert.match(sitesPage, />证书</);
  assert.match(sitesPage, />DNS 管理</);
  assert.match(sitesPage, />模板</);
  assert.match(sitesPage, />运行环境</);
  assert.match(sitesPage, /<CertsPage v-if="tab === 'certs'" \/>/);
  assert.match(sitesPage, /<SiteDnsTab v-else-if="tab === 'dns'" \/>/);
  assert.match(sitesPage, /initial-subtab="templates"/);
  assert.match(sitesPage, /initial-subtab="runtimes"/);
});

test('网站列表保留业务站点与全局配置二级视图', () => {
  assert.match(sitesPage, /const siteView = ref<'business' \| 'global'>\('business'\)/);
  assert.match(sitesPage, /siteView\.value === 'business' \? store\.sites : store\.globals/);
  assert.match(sitesPage, /switchSiteView\('business'\)/);
  assert.match(sitesPage, /switchSiteView\('global'\)/);
  assert.match(sitesPage, /业务网站（\{\{ store\.sites\.length \}\}）/);
  assert.match(sitesPage, /全局配置（\{\{ store\.globals\.length \}\}）/);
});

test('新建网站支持 1Panel 风格代号、附加域名、IPv6、分组和备注', () => {
  for (const field of ['createCode', 'createOtherDomains', 'createIpv6', 'createGroup', 'createNote']) {
    assert.match(sitesPage, new RegExp(`const ${field} = ref`), `缺少新建站点字段 ${field}`);
  }
  assert.match(sitesPage, /v-model="createCode"/);
  assert.match(sitesPage, /v-model="createOtherDomains"/);
  assert.match(sitesPage, /v-model="createIpv6"/);
  assert.match(sitesPage, /v-model="createGroup"/);
  assert.match(sitesPage, /v-model="createNote"/);
  assert.match(sitesPage, /const serverName = \[domain, \.\.\.otherDomains\]\.join\(' '\)/);
  assert.match(sitesPage, /runSiteAction\('meta', \{/);
});

test('新建网站覆盖反向代理、静态、运行环境和一键部署入口', () => {
  assert.match(sitesPage, /createType = ref<'proxy' \| 'static' \| 'runtime'>\('proxy'\)/);
  assert.match(sitesPage, /fetchRuntimes\(\)/);
  assert.match(sitesPage, /createRuntimeId/);
  assert.match(sitesPage, /createRuntimePort/);
  assert.match(sitesPage, /createRuntimeRoot/);
  assert.match(sitesPage, /@click="createType = 'runtime'"/);
  assert.match(sitesPage, /@click="goAppStore"/);
  assert.match(sitesPage, /fastcgi_pass \$\{runtime\.name\}:9000/);
  assert.match(sitesPage, /proxy_pass http:\/\/\$\{runtime\.name\}:\$\{port\}/);
});

test('网站分组支持创建、默认、重命名和删除', () => {
  assert.match(sitesPage, /<button class="btn" @click="openGroups">分组<\/button>/);
  assert.match(sitesPage, /<Modal :open="groupOpen" title="网站分组"/);
  assert.match(sitesPage, /function createSiteGroup\(\)/);
  assert.match(sitesPage, /async function saveRenameGroup\(\)/);
  assert.match(sitesPage, /function setDefaultGroup\(name: string\)/);
  assert.match(sitesPage, /async function deleteGroup\(name: string\)/);
  assert.match(sitesPage, /localStorage\.setItem\('fnbox\.site\.groups'/);
  assert.match(sitesPage, /localStorage\.setItem\('fnbox\.site\.default-group'/);
});

test('站点设置中心按 1Panel 结构提供完整设置导航', () => {
  assert.match(sitesPage, /import SiteSettingsPanel from '\.\/sites\/SiteSettingsPanel\.vue'/);
  assert.match(sitesPage, /<SiteSettingsPanel/);
  for (const label of ['域名设置', '网站目录', '默认文档', '流量限制', '反向代理', '密码访问', 'HTTPS', '伪静态', '防盗链', '重定向', '其他设置', '配置文件', '日志', '备份恢复']) {
    assert.match(settingsPanel, new RegExp(label), `缺少站点设置项：${label}`);
  }
  assert.match(settingsPanel, /batchApplyCert\(\[file\.value\], certDomain\.value\)/);
  assert.match(settingsPanel, /fetchSiteLogs\(file\.value, 300\)/);
  assert.match(settingsPanel, /fetchSiteBackups\(file\.value\)/);
  assert.match(settingsPanel, /restoreSiteBackup\(item\.id\)/);
  assert.match(settingsPanel, /saveSiteAccess\(file\.value/);
  assert.match(settingsPanel, /clearSiteAccess\(file\.value\)/);
  assert.match(sitesApi, /export interface SiteBackup/);
  assert.match(sitesApi, /export function fetchSiteBackups/);
  assert.match(sitesApi, /export function restoreSiteBackup/);
});

test('站点设置纯函数支持受管 Nginx 片段与基础指令改写', () => {
  for (const name of ['setServerNames', 'setRoot', 'setIndex', 'setListenPorts', 'buildRateLimitSnippet', 'buildProxyLocationSnippet', 'buildRefererSnippet', 'buildRedirectSnippet', 'buildCorsSnippet', 'buildRealIpSnippet', 'buildRewriteSnippet', 'upsertManagedBlock']) {
    assert.match(siteSettingsUtil, new RegExp(`export function ${name}\\(`), `缺少 ${name}`);
  }
  assert.match(siteSettingsUtil, /# fnbox:begin:\$\{id\}/);
  assert.match(siteSettingsUtil, /limit_req_zone/);
  assert.match(siteSettingsUtil, /valid_referers/);
  assert.match(siteSettingsUtil, /location = \$\{path\}/);
});

test('DNS 管理页具备账户 CRUD 与正确弹窗状态', () => {
  assert.match(dnsTab, /const modalOpen = ref\(false\)/);
  assert.match(dnsTab, /<Modal :open="modalOpen" :title="editing \? '编辑 DNS 账户' : '新建 DNS 账户'/);
  assert.doesNotMatch(dnsTab, /<Modal :open="true"/);
  assert.match(dnsTab, /modalOpen\.value = true/);
  assert.match(dnsTab, /modalOpen\.value = false/);
  assert.match(dnsTab, /saveDnsAccount\(\{[\s\S]*action: editing\.value \? 'update' : 'create'/);
  assert.match(dnsTab, /saveDnsAccount\(\{ action: 'delete', id: account\.id \}\)/);
});

test('模板与运行环境复用同一组件并可定位子页', () => {
  assert.match(extrasTab, /const props = defineProps<\{[\s\S]*?initialSubtab\?: 'templates' \| 'runtimes';[\s\S]*?\}>/);
  assert.match(extrasTab, /const subtab = ref<'templates' \| 'runtimes'>\(props\.initialSubtab \?\? 'templates'\)/);
});
