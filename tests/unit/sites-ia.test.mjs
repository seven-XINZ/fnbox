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
const siteLogsTab = read('web/src/pages/sites/SiteLogsTab.vue');
const siteSettingsUtil = read('web/src/utils/siteSettings.ts');
const sitesApi = read('web/src/api/sites.ts');
const serverSource = read('src/server.ts');
const sitesDomain = read('src/domain/sites.ts');
const siteInventoryDomain = read('src/domain/site-inventory.ts');

test('站点管理顶层信息架构对齐网站、证书、DNS、模板和运行环境', () => {
  assert.match(sitesPage, /import CertsPage from '\.\/CertsPage\.vue'/);
  assert.match(sitesPage, /import SiteDnsTab from '\.\/sites\/SiteDnsTab\.vue'/);
  assert.match(sitesPage, /import SiteExtrasTab from '\.\/sites\/SiteExtrasTab\.vue'/);
  assert.match(sitesPage, /import SiteLogsTab from '\.\/sites\/SiteLogsTab\.vue'/);
  assert.match(sitesPage, /type SiteTab = 'sites' \| 'certs' \| 'dns' \| 'templates' \| 'runtimes' \| 'logs'/);
  assert.match(sitesPage, /switchTab\('sites'\)/);
  assert.match(sitesPage, /switchTab\('certs'\)/);
  assert.match(sitesPage, /switchTab\('dns'\)/);
  assert.match(sitesPage, /switchTab\('templates'\)/);
  assert.match(sitesPage, /switchTab\('runtimes'\)/);
  assert.match(sitesPage, /switchTab\('logs'\)/);
  assert.match(sitesPage, />网站</);
  assert.match(sitesPage, />证书</);
  assert.match(sitesPage, />DNS 管理</);
  assert.match(sitesPage, />模板</);
  assert.match(sitesPage, />运行环境</);
  assert.match(sitesPage, />网站日志</);
  assert.match(sitesPage, /<CertsPage v-if="tab === 'certs'" \/>/);
  assert.match(sitesPage, /<SiteDnsTab v-else-if="tab === 'dns'" \/>/);
  assert.match(sitesPage, /<SiteLogsTab v-else-if="tab === 'logs'" :sites="store\.sites" \/>/);
  assert.match(siteLogsTab, /fetchSiteLogs/);
  assert.match(siteLogsTab, /v-model="selectedFile"/);
  assert.match(siteLogsTab, /downloadLogs/);
  assert.match(sitesPage, /initial-subtab="templates"/);
  assert.match(sitesPage, /initial-subtab="runtimes"/);
});

test('站点接管扫描支持只读分类、冲突提示和登记导入', () => {
  assert.match(sitesPage, /接管扫描/);
  assert.match(sitesPage, /fetchSiteInventory/);
  assert.match(sitesPage, /importSiteInventory/);
  assert.match(sitesPage, /inventoryReport\.conflictGroups/);
  assert.match(sitesApi, /export function fetchSiteInventory/);
  assert.match(sitesApi, /export function importSiteInventory/);
  assert.match(serverSource, /\/api\/v1\/sites\/inventory\/import/);
  assert.match(siteInventoryDomain, /sites\.inventory-import/);
  assert.match(siteInventoryDomain, /export function buildSiteInventory/);
  assert.match(siteInventoryDomain, /export async function importSiteInventory/);
});

test('网站列表保留业务站点与全局配置二级视图', () => {
  assert.match(sitesPage, /const siteView = ref<'business' \| 'global'>\('business'\)/);
  assert.match(sitesPage, /siteView\.value === 'business' \? store\.sites : store\.globals/);
  assert.match(sitesPage, /switchSiteView\('business'\)/);
  assert.match(sitesPage, /switchSiteView\('global'\)/);
  assert.match(sitesPage, /业务网站（\{\{ store\.sites\.length \}\}）/);
  assert.match(sitesPage, /全局配置（\{\{ store\.globals\.length \}\}）/);
});

test('新建网站支持站点代号、附加域名、IPv6、分组和备注', () => {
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

test('站点设置中心按网站管理结构提供完整设置导航', () => {
  assert.match(sitesPage, /import SiteSettingsPanel from '\.\/sites\/SiteSettingsPanel\.vue'/);
  assert.match(sitesPage, /<SiteSettingsPanel/);
  for (const label of ['域名设置', '网站目录', '默认文档', '流量限制', '反向代理', '负载均衡', '密码访问', 'CORS', 'HTTPS', '真实 IP', '伪静态', '防盗链', '重定向', 'PHP', '其他设置', '配置文件', '日志', '备份恢复']) {
    assert.match(settingsPanel, new RegExp(label), `缺少站点设置项：${label}`);
  }
  assert.match(settingsPanel, /batchApplyCert\(\[file\.value\], certDomain\.value, 'APPLY'\)/);
  assert.match(settingsPanel, /runSiteAction\('save', \{ file: file\.value, content: content\.value, enabled: enabled\.value, confirm: 'APPLY' \}\)/);
  assert.match(settingsPanel, /fetchSiteLogs\(file\.value, logTail\.value, undefined, signal\)/);
  assert.match(settingsPanel, /fetchSiteBackups\(file\.value, signal\)/);
  assert.match(settingsPanel, /restoreSiteBackup\(item\.id, 'APPLY'\)/);
  assert.match(settingsPanel, /saveSiteAccess\(file\.value, accessUsername\.value\.trim\(\), accessPassword\.value, 'APPLY'\)/);
  assert.match(settingsPanel, /clearSiteAccess\(file\.value, 'APPLY'\)/);
  assert.match(settingsPanel, /const logFilter = ref<'all' \| 'access' \| 'error'>\('all'\)/);
  assert.match(settingsPanel, /const logTail = ref\(300\)/);
  assert.match(settingsPanel, /const logAuto = ref\(true\)/);
  assert.match(settingsPanel, /const logRecordingEnabled = ref\(true\)/);
  assert.match(settingsPanel, /function applyLogSwitch\(/);
  assert.match(settingsPanel, /access_log off;\\nerror_log off;/);
  assert.match(settingsPanel, /tab !== 'access' && tab !== 'https' && tab !== 'backups'/);
  assert.match(settingsPanel, /function downloadLog\(/);
  assert.match(settingsPanel, /async function copyLog\(/);
  assert.match(settingsPanel, /async function clearLog\(/);
  assert.match(settingsPanel, /clearSiteLog\(file\.value, log\.path, 'APPLY'\)/);
  assert.match(settingsPanel, /function applyLoadBalance\(/);
  assert.match(settingsPanel, /function applyPhp\(/);
  assert.match(sitesApi, /export interface SiteBackup/);
  assert.match(sitesApi, /export function fetchSiteBackups/);
  assert.match(sitesApi, /export function restoreSiteBackup/);
  assert.match(sitesApi, /export function clearSiteLog\(/);
  assert.match(sitesApi, /'logs-clear'/);
  assert.match(serverSource, /'logs-clear'/);
  assert.match(serverSource, /if \(b\.logPath !== undefined\) input\.logPath = String\(b\.logPath\)/);
  assert.match(sitesDomain, /export async function clearSiteLog\(/);
  assert.match(sitesDomain, /logs-clear/);
});

test('站点设置纯函数支持受管 Nginx 片段、负载均衡和 PHP 片段', () => {
  for (const name of ['setServerNames', 'setRoot', 'setIndex', 'setListenPorts', 'buildRateLimitSnippet', 'buildProxyLocationSnippet', 'buildRefererSnippet', 'buildRedirectSnippet', 'buildCorsSnippet', 'buildRealIpSnippet', 'buildRewriteSnippet', 'buildLoadBalanceUpstream', 'buildLoadBalanceLocation', 'buildPhpLocationSnippet', 'upsertManagedBlock']) {
    assert.match(siteSettingsUtil, new RegExp(`export function ${name}\\(`), `缺少 ${name}`);
  }
  assert.match(siteSettingsUtil, /# fnbox:begin:\$\{id\}/);
  assert.match(siteSettingsUtil, /limit_req_zone/);
  assert.match(siteSettingsUtil, /valid_referers/);
  assert.match(siteSettingsUtil, /location = \$\{path\}/);
  assert.match(siteSettingsUtil, /upstream \$\{name\}/);
  assert.match(siteSettingsUtil, /fastcgi_pass \$\{runtimeName\}:\$\{port\}/);
});

test('网站列表支持分组筛选并保留批量操作', () => {
  assert.match(sitesPage, /const groupFilter = ref\('all'\)/);
  assert.match(sitesPage, /if \(groupFilter\.value !== 'all' && row\.group !== groupFilter\.value\) return false/);
  assert.match(sitesPage, /<select v-model="groupFilter" aria-label="按分组筛选">/);
  assert.match(sitesPage, /runBatch\('enable', '启用'\)/);
  assert.match(sitesPage, /runBatch\('disable', '停用'\)/);
  assert.match(sitesPage, /runBatch\('delete', '删除'\)/);
});

test('DNS 管理页具备账户 CRUD 与正确弹窗状态', () => {
  assert.match(dnsTab, /const modalOpen = ref\(false\)/);
  assert.match(dnsTab, /<Modal :open="modalOpen" :title="editing \? '编辑 DNS 账户' : '新建 DNS 账户'/);
  assert.doesNotMatch(dnsTab, /<Modal :open="true"/);
  assert.match(dnsTab, /modalOpen\.value = true/);
  assert.match(dnsTab, /modalOpen\.value = false/);
  assert.match(dnsTab, /saveDnsAccount\(\{[\s\S]*action: editing\.value \? 'update' : 'create'/);
  assert.match(dnsTab, /saveDnsAccount\(\{ action: 'delete', id: account\.id \}, 'APPLY'\)/);
});

test('模板与运行环境复用同一组件并可定位子页', () => {
  assert.match(extrasTab, /const props = defineProps<\{[\s\S]*?initialSubtab\?: 'templates' \| 'runtimes';[\s\S]*?\}>/);
  assert.match(extrasTab, /const subtab = ref<'templates' \| 'runtimes'>\(props\.initialSubtab \?\? 'templates'\)/);
});

test('网站日志支持时间范围、异常摘要、AI 诊断入口和变更时间线', () => {
  assert.match(siteLogsTab, /const range = ref\('all'\)/);
  assert.match(siteLogsTab, /fetchSiteLogs\(selectedFile\.value, tail\.value, sinceIso\(\), signal\)/);
  assert.match(siteLogsTab, /fetchSiteChanges\(selectedFile\.value, selectedSite\.value\?\.domain \?\? '', 100, signal\)/);
  assert.match(siteLogsTab, /变更时间线/);
  assert.match(siteLogsTab, /log-summary-grid/);
  assert.match(siteLogsTab, /recentErrors/);
  assert.match(siteLogsTab, /copyDiagnosisAndOpenAi/);
  assert.match(siteLogsTab, /change-timeline/);
  assert.match(sitesApi, /export interface SiteLogSummary/);
  assert.match(sitesApi, /export function fetchSiteChanges/);
  assert.match(serverSource, /\/api\/v1\/sites\/changes/);
  assert.match(serverSource, /url\.searchParams\.get\('since'\)/);
  assert.match(sitesDomain, /import \{ filterSiteLogsSince, summarizeSiteLogs/);
  assert.match(sitesDomain, /sinceInput\?: string/);
  const siteChangesDomain = read('src/domain/site-changes.ts');
  assert.match(siteChangesDomain, /export function listSiteChanges/);
  assert.match(siteChangesDomain, /listJsonlFiles\('audit'\)/);
  assert.match(siteChangesDomain, /listSiteBackups\(file\)/);
});

test('网站概览展示证书风险并提供受控删除影响确认', () => {
  assert.match(sitesApi, /export interface SiteCertificateSummary/);
  assert.match(sitesPage, /const certRiskCount = computed/);
  assert.match(sitesPage, /const certExpiringCount = computed/);
  assert.match(sitesPage, /<button type="button" class="stat-tile stat-tile-button" @click="switchTab\('certs'\)">/);
  assert.match(sitesPage, /证书风险/);
  assert.match(sitesPage, /30 天内到期/);

  assert.match(sitesPage, /const deleteOpen = ref\(false\)/);
  assert.match(sitesPage, /const deleteRow = ref<SiteInfo \| null>\(null\)/);
  assert.match(sitesPage, /const deleteBackups = ref\(false\)/);
  assert.match(sitesPage, /const deleteConfirmWord = ref\(''\)/);
  assert.match(sitesPage, /function openDeleteSite\(row: SiteInfo\)/);
  assert.match(sitesPage, /async function confirmDeleteSite\(\)/);
  assert.match(sitesPage, /<Modal :open="deleteOpen" :title="`删除站点 · \$\{deleteRow\?\.domain \?\? ''\}`"/);
  assert.match(sitesPage, /不会删除网站目录、证书、DNS 记录、反向代理上游或运行容器/);
  assert.match(sitesPage, /v-model="deleteBackups"/);
  assert.match(sitesPage, /v-model="deleteConfirmWord"/);
  assert.match(sitesPage, /deleteConfirmWord\.trim\(\) !== 'DELETE'/);
  assert.match(sitesPage, /runSiteAction\('delete', \{ file: row\.file, confirm: 'DELETE', deleteBackups: deleteBackups\.value \}\)/);
  assert.match(serverSource, /if \(b\.deleteBackups !== undefined\) input\.deleteBackups = b\.deleteBackups === true \|\| b\.deleteBackups === 'YES'/);
  assert.match(sitesDomain, /if \(input\.deleteBackups\)/);
  assert.match(sitesDomain, /audit\(actor, 'sites\.delete'/);
});
