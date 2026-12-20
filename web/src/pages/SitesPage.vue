<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Modal from '../components/Modal.vue';
import CertsPage from './CertsPage.vue';
import SiteDnsTab from './sites/SiteDnsTab.vue';
import SiteExtrasTab from './sites/SiteExtrasTab.vue';
import SiteLogsTab from './sites/SiteLogsTab.vue';
import SiteSettingsPanel from './sites/SiteSettingsPanel.vue';
import { useSitesStore } from '../stores/sites';
import { useUiStore } from '../stores/ui';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import {
  backupSite,
  clearSiteAccess,
  fetchDefaultPages,
  fetchDefaultSite,
  fetchSiteAccess,
  fetchSiteBackups,
  fetchSiteConfig,
  fetchSiteLogs,
  fetchSiteInventory,
  importSiteInventory,
  installOpenResty,
  restoreSiteBackup,
  runSiteAction,
  runSiteBatch,
  saveDefaultPages as saveDefaultPagesApi,
  saveSiteAccess,
  setDefaultSite,
  fetchRuntimes,
  type DefaultPagesStatus,
  type DefaultSiteStatus,
  type RuntimeInfo,
  type SiteAccessStatus,
  type SiteBackup,
  type SiteInfo,
  type SiteInventoryItem,
  type SiteInventoryReport,
  type SiteLogsResponse
} from '../api/sites';
import { parseSiteConfigSummary } from '../utils/siteConfig';
import { batchApplyCert, fetchCertBundle, runCertAction, type ManagedCert } from '../api/certs';

const store = useSitesStore();
const ui = useUiStore();
const route = useRoute();
const router = useRouter();

type SiteTab = 'sites' | 'certs' | 'dns' | 'templates' | 'runtimes' | 'logs';
const SITE_TABS: SiteTab[] = ['sites', 'certs', 'dns', 'templates', 'runtimes', 'logs'];
function initialSiteTab(): SiteTab {
  const requested = String(route.query.tab ?? 'sites');
  return (SITE_TABS as string[]).includes(requested) ? requested as SiteTab : 'sites';
}
const tab = ref<SiteTab>(initialSiteTab());
watch(() => route.query.tab, (next) => {
  if (typeof next === 'string' && (SITE_TABS as string[]).includes(next)) tab.value = next as SiteTab;
});
const siteView = ref<'business' | 'global'>('business');
const query = ref('');
const statusFilter = ref<'all' | 'enabled' | 'disabled'>('all');
const typeFilter = ref('all');
const groupFilter = ref('all');
const selected = ref<Set<string>>(new Set());
const pending = ref('');
const engineAvailable = computed(() => !store.error && Boolean(store.snapshot?.container));

const configOpen = ref(false);
const configRow = ref<SiteInfo | null>(null);
const configInitialTab = ref('basic');
const configLoading = ref(false);
const configSaving = ref(false);
const configFile = ref('');
const configContent = ref('');
const configEnabled = ref(true);
const configTab = ref<'basic' | 'https' | 'file' | 'logs'>('basic');
const configCerts = ref<ManagedCert[]>([]);
const configCertDomain = ref('');
const configCertApplying = ref(false);
const siteLogs = ref<SiteLogsResponse | null>(null);
const siteLogsLoading = ref(false);
const siteLogsError = ref('');

const backupOpen = ref(false);
const backupLoading = ref(false);
const backupSaving = ref(false);
const backupRow = ref<SiteInfo | null>(null);
const backupRows = ref<SiteBackup[]>([]);

const metaOpen = ref(false);
const metaSaving = ref(false);
const metaRow = ref<SiteInfo | null>(null);
const metaGroup = ref('');
const metaNote = ref('');

const groupOpen = ref(false);
const groupSaving = ref(false);
const groupName = ref('');
const groupEditing = ref('');
const customGroups = ref<string[]>(loadCustomGroups());
const defaultGroup = ref(loadDefaultGroup());

const menuOpen = ref(false);
const menuRow = ref<SiteInfo | null>(null);

const deleteOpen = ref(false);
const deleteRow = ref<SiteInfo | null>(null);
const deleteBackups = ref(false);
const deleteConfirmWord = ref('');
const deleteSaving = ref(false);

const createOpen = ref(false);
const createSaving = ref(false);
const createType = ref<'proxy' | 'static' | 'runtime'>('proxy');
const createRuntimes = ref<RuntimeInfo[]>([]);
const createRuntimeId = ref('');
const createRuntimePort = ref('');
const createRuntimeRoot = ref('/www/sites/runtime');
const createDomain = ref('');
const createPort = ref('80');
const createUpstream = ref('http://127.0.0.1:8096');
const createRoot = ref('/www/sites/new-site');
const createTemplateConfig = ref('');
const createCerts = ref<ManagedCert[]>([]);
const createCertsLoading = ref(false);
const createHttps = ref(false);
const createCertMode = ref<'existing' | 'upload'>('existing');
const createCertDomain = ref('');
const createCertCert = ref('');
const createCertKey = ref('');
const createHttpsPort = ref('4444');
const createProxyProtocol = ref(true);
const createCode = ref('');
const createOtherDomains = ref('');
const createIpv6 = ref(false);
const createGroup = ref('');
const createNote = ref('');

const accessOpen = ref(false);
const accessLoading = ref(false);
const accessSaving = ref(false);
const accessRow = ref<SiteInfo | null>(null);
const accessStatus = ref<SiteAccessStatus | null>(null);
const accessUsername = ref('admin');
const accessPassword = ref('');

const defaultOpen = ref(false);
const defaultLoading = ref(false);
const defaultSaving = ref(false);
const defaultStatus = ref<DefaultSiteStatus | null>(null);
const defaultFile = ref('');

const pagesOpen = ref(false);
const pagesLoading = ref(false);
const pagesSaving = ref(false);
const pagesStatus = ref<DefaultPagesStatus | null>(null);
const pagesIndex = ref('');
const pagesNotFound = ref('');

const inventoryOpen = ref(false);
const inventoryLoading = ref(false);
const inventorySaving = ref(false);
const inventoryReport = ref<SiteInventoryReport | null>(null);
const inventorySelected = ref<Set<string>>(new Set());

const currentRows = computed<SiteInfo[]>(() => siteView.value === 'business' ? store.sites : store.globals);
const typeOptions = computed(() => [...new Set(currentRows.value.map((row) => row.type))]);
const configSummary = computed(() => parseSiteConfigSummary(configContent.value));
const createSelectedCert = computed(() => createCerts.value.find((cert) => cert.domain === createCertDomain.value) ?? null);
const createTemplateOverridden = computed(() => Boolean(createTemplateConfig.value.trim()));

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return currentRows.value.filter((row) => {
    if (statusFilter.value === 'enabled' && !row.enabled) return false;
    if (statusFilter.value === 'disabled' && row.enabled) return false;
    if (typeFilter.value !== 'all' && row.type !== typeFilter.value) return false;
    if (groupFilter.value !== 'all' && row.group !== groupFilter.value) return false;
    if (!keyword) return true;
    return `${row.domain} ${row.file} ${row.upstream} ${row.root} ${row.note} ${row.group} ${row.listen}`.toLowerCase().includes(keyword);
  });
});

const allSelected = computed(() => filtered.value.length > 0 && filtered.value.every((row) => selected.value.has(row.file)));
const enabledCount = computed(() => store.sites.filter((row) => row.enabled).length);
const certRiskCount = computed(() => (store.snapshot?.certificates ?? []).filter((cert) => cert.state === 'warn' || cert.state === 'bad' || cert.state === 'missing').length);
const certExpiringCount = computed(() => (store.snapshot?.certificates ?? []).filter((cert) => cert.daysLeft >= 0 && cert.daysLeft <= 30).length);
const defaultSiteOptions = computed(() => {
  const files = new Set<string>();
  for (const site of store.sites) {
    if (site.enabled && site.file.endsWith('.conf')) files.add(site.file);
  }
  for (const file of defaultStatus.value?.files ?? []) files.add(file);
  return [...files].sort();
});

function switchTab(next: SiteTab): void {
  tab.value = next;
  selected.value.clear();
  typeFilter.value = 'all';
  groupFilter.value = 'all';
  if (route.query.tab !== next) void router.replace({ query: { ...route.query, tab: next } });
}

function switchSiteView(next: 'business' | 'global'): void {
  siteView.value = next;
  selected.value.clear();
  typeFilter.value = 'all';
  groupFilter.value = 'all';
}

function loadCustomGroups(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('fnbox.site.groups') || '[]');
    return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function loadDefaultGroup(): string {
  try {
    return localStorage.getItem('fnbox.site.default-group') || '';
  } catch {
    return '';
  }
}

function persistGroups(): void {
  localStorage.setItem('fnbox.site.groups', JSON.stringify(customGroups.value));
  localStorage.setItem('fnbox.site.default-group', defaultGroup.value);
}

const siteGroups = computed(() => [...new Set(store.sites.map((row) => row.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN')));
const allGroups = computed(() => [...new Set([...customGroups.value, ...siteGroups.value])].sort((a, b) => a.localeCompare(b, 'zh-CN')));

function groupCount(name: string): number {
  return store.sites.filter((row) => row.group === name).length;
}

function openGroups(): void {
  groupName.value = '';
  groupEditing.value = '';
  groupOpen.value = true;
}

function startRenameGroup(name: string): void {
  groupEditing.value = name;
  groupName.value = name;
}

function cancelRenameGroup(): void {
  groupEditing.value = '';
  groupName.value = '';
}

function createSiteGroup(): void {
  const name = groupName.value.trim();
  if (!name) return ui.toast('请输入分组名称', 'bad');
  if (allGroups.value.includes(name)) return ui.toast('分组已存在', 'bad');
  customGroups.value = [...customGroups.value, name];
  if (!defaultGroup.value) defaultGroup.value = name;
  persistGroups();
  groupName.value = '';
  ui.toast('分组已创建，可在新建站点时选择', 'ok');
}

async function saveRenameGroup(): Promise<void> {
  const oldName = groupEditing.value;
  const nextName = groupName.value.trim();
  if (!oldName || !nextName) return ui.toast('分组名称不能为空', 'bad');
  if (nextName !== oldName && allGroups.value.includes(nextName)) return ui.toast('目标分组已存在', 'bad');
  groupSaving.value = true;
  try {
    for (const row of store.sites.filter((item) => item.group === oldName)) {
      await runSiteAction('meta', { file: row.file, group: nextName, note: row.note });
    }
    customGroups.value = customGroups.value.map((item) => item === oldName ? nextName : item);
    if (defaultGroup.value === oldName) defaultGroup.value = nextName;
    persistGroups();
    groupEditing.value = '';
    groupName.value = '';
    await store.load({ soft: true, refresh: true });
    ui.toast('分组已重命名', 'ok');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '分组重命名失败', 'bad');
  } finally {
    groupSaving.value = false;
  }
}

function setDefaultGroup(name: string): void {
  defaultGroup.value = name;
  persistGroups();
  ui.toast(`新站点将默认归入「${name || '未分组'}」`, 'ok');
}

async function deleteGroup(name: string): Promise<void> {
  const count = groupCount(name);
  const ok = await ui.confirmAction({
    title: `确认删除分组「${name}」？`,
    detail: count ? `组内 ${count} 个站点会移动到默认分组；站点配置不会删除。` : '该分组没有站点，删除后不影响现有站点。',
    tone: 'danger',
    confirmLabel: '确认删除'
  });
  if (!ok) return;
  groupSaving.value = true;
  try {
    const target = defaultGroup.value !== name ? defaultGroup.value : '';
    for (const row of store.sites.filter((item) => item.group === name)) {
      await runSiteAction('meta', { file: row.file, group: target, note: row.note });
    }
    customGroups.value = customGroups.value.filter((item) => item !== name);
    if (defaultGroup.value === name) defaultGroup.value = '';
    persistGroups();
    await store.load({ soft: true, refresh: true });
    ui.toast('分组已删除', 'ok');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '分组删除失败', 'bad');
  } finally {
    groupSaving.value = false;
  }
}

function toggleSelected(file: string): void {
  const next = new Set(selected.value);
  if (next.has(file)) next.delete(file);
  else next.add(file);
  selected.value = next;
}

function toggleAll(): void {
  if (allSelected.value) {
    const next = new Set(selected.value);
    for (const row of filtered.value) next.delete(row.file);
    selected.value = next;
  } else {
    selected.value = new Set(filtered.value.map((row) => row.file));
  }
}

async function refresh(): Promise<void> {
  await store.load({ soft: true, refresh: true });
}

const inventoryEligible = computed<SiteInventoryItem[]>(() =>
  (inventoryReport.value?.items ?? []).filter((item) => !item.registered && !item.global && item.enabled)
);
const inventoryAllSelected = computed(() =>
  inventoryEligible.value.length > 0 && inventoryEligible.value.every((item) => inventorySelected.value.has(item.file))
);

function inventoryStatusLabel(status: SiteInventoryItem['status']): string {
  if (status === 'registered') return '已登记';
  if (status === 'external') return '未登记';
  if (status === 'disabled') return '已停用';
  if (status === 'global') return '全局配置';
  return '待确认';
}

async function loadInventory(): Promise<void> {
  inventoryLoading.value = true;
  try {
    inventoryReport.value = await fetchSiteInventory(true);
    inventorySelected.value = new Set(
      inventoryReport.value.items
        .filter((item) => !item.registered && !item.global && item.enabled)
        .map((item) => item.file)
    );
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '接管扫描失败', 'bad');
  } finally {
    inventoryLoading.value = false;
  }
}

function openInventory(): void {
  inventoryOpen.value = true;
  void loadInventory();
}

function toggleInventorySelected(file: string): void {
  const next = new Set(inventorySelected.value);
  if (next.has(file)) next.delete(file);
  else next.add(file);
  inventorySelected.value = next;
}

function toggleAllInventory(): void {
  if (inventoryAllSelected.value) inventorySelected.value.clear();
  else inventorySelected.value = new Set(inventoryEligible.value.map((item) => item.file));
}

async function submitInventory(): Promise<void> {
  const files = [...inventorySelected.value];
  if (!files.length) {
    ui.toast('请先选择要登记的站点', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: `确认登记 ${files.length} 个现有站点？`,
    detail: '只在 fnbox 数据目录写入扫描登记，不修改站点配置、不重载引擎；重复域名和无法解析项会继续保留提示。',
    tone: 'warn',
    confirmLabel: '确认登记'
  });
  if (!ok) return;
  inventorySaving.value = true;
  try {
    const result = await importSiteInventory(files);
    inventoryReport.value = result.report;
    inventorySelected.value.clear();
    ui.toast(`已登记 ${result.imported.length} 个站点`, 'ok');
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '站点登记失败', 'bad');
  } finally {
    inventorySaving.value = false;
  }
}

async function installEngine(): Promise<void> {
  const ok = await ui.confirmAction({
    title: '一键安装 OpenResty？',
    detail: '将拉取官方 openresty/openresty:alpine 镜像，创建 fnbox-openresty 容器，开放 18080/18443，并把站点配置、证书、日志和网站目录放入 fnbox 数据目录。',
    tone: 'warn',
    confirmLabel: '确认安装'
  });
  if (!ok) return;
  pending.value = 'install';
  try {
    await installOpenResty();
    ui.toast('OpenResty 安装任务已提交', 'ok');
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '安装失败', 'bad');
  } finally {
    pending.value = '';
  }
}

async function engineAction(action: 'test' | 'reload' | 'restart' | 'stop', label: string, risk: 'yellow' | 'red', confirmWord?: 'YES' | 'APPLY'): Promise<void> {
  if (pending.value) return;
  if (!engineAvailable.value) {
    ui.toast('未检测到可用站点引擎，请先安装或恢复 OpenResty/Nginx', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: `确认${label}？`,
    detail: action === 'test' ? '只执行 nginx -t 语法检查，不会中断服务。' : '该操作会影响所有站点，执行前会先做配置检查；失败时后端自动回滚。',
    tone: risk === 'red' ? 'danger' : 'warn',
    confirmLabel: risk === 'red' ? '确认执行' : '确认'
  });
  if (!ok) return;
  pending.value = `engine:${action}`;
  try {
    await runSiteAction(action, confirmWord ? { confirm: confirmWord } : {});
    ui.toast(`${label}完成`, 'ok');
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : `${label}失败`, 'bad');
  } finally {
    pending.value = '';
  }
}

async function toggleSite(row: SiteInfo): Promise<void> {
  if (pending.value) return;
  const action = row.enabled ? 'disable' : 'enable';
  const label = row.enabled ? '停用' : '启用';
  const ok = await ui.confirmAction({
    title: `确认${label}「${row.domain}」？`,
    tone: row.enabled ? 'warn' : 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标站点：${row.domain}`,
      `配置文件：${row.file}`,
      row.enabled
        ? '停用后配置文件会改为 .conf.disabled，引擎会执行语法检查并重载；可随时重新启用。'
        : '启用后配置文件会恢复为 .conf，引擎会执行语法检查并重载；启用失败时后端尝试回滚。',
      '操作会写入审计。'
    ],
    confirmLabel: `确认${label}`
  });
  if (!ok) return;
  pending.value = `${action}:${row.file}`;
  try {
    await runSiteAction(action, { file: row.file, confirm: 'APPLY' });
    ui.toast(`已${label} ${row.domain}`, 'ok');
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : `${label}失败`, 'bad');
  } finally {
    pending.value = '';
  }
}

function openDeleteSite(row: SiteInfo): void {
  if (pending.value) return;
  deleteRow.value = row;
  deleteBackups.value = false;
  deleteConfirmWord.value = '';
  deleteOpen.value = true;
}

async function confirmDeleteSite(): Promise<void> {
  const row = deleteRow.value;
  if (!row || deleteSaving.value) return;
  if (deleteConfirmWord.value.trim() !== 'DELETE') {
    ui.toast('请输入 DELETE 后再确认删除', 'bad');
    return;
  }
  deleteSaving.value = true;
  pending.value = `delete:${row.file}`;
  try {
    await runSiteAction('delete', { file: row.file, confirm: 'DELETE', deleteBackups: deleteBackups.value });
    ui.toast('站点配置已移入回收站', 'ok');
    selected.value.delete(row.file);
    deleteOpen.value = false;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '删除失败', 'bad');
  } finally {
    deleteSaving.value = false;
    pending.value = '';
  }
}

async function runBatch(action: 'enable' | 'disable' | 'delete', label: string): Promise<void> {
  const files = [...selected.value];
  if (!files.length || pending.value) return;
  const ok = await ui.confirmAction({
    title: `确认批量${label} ${files.length} 个配置？`,
    tone: action === 'delete' ? 'danger' : 'warn',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `操作类型：批量${label}`,
      `目标配置：${files.join('、')}`,
      action === 'delete'
        ? '批量删除会移动到 .trash，不会删除网站目录和证书；删除动作会写入审计。'
        : '批量操作会统一执行语法检查和重载，失败时自动回滚；操作会写入审计。'
    ],
    confirmLabel: action === 'delete' ? '确认删除' : '确认执行'
  });
  if (!ok) return;
  pending.value = `batch:${action}`;
  try {
    await runSiteBatch(action, files, 'APPLY');
    ui.toast(`批量${label}完成`, 'ok');
    selected.value.clear();
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : `批量${label}失败`, 'bad');
  } finally {
    pending.value = '';
  }
}

function openConfig(row: SiteInfo, initialTab = 'basic'): void {
  configRow.value = row;
  configInitialTab.value = initialTab;
  configOpen.value = true;
}

function openLogs(row: SiteInfo): void {
  openConfig(row, 'logs');
}

async function onSiteSaved(): Promise<void> {
  configOpen.value = false;
  await store.load({ soft: true, refresh: true });
}

async function loadSiteLogs(silent = false): Promise<void> {
  if (!configFile.value) return;
  if (!silent) siteLogsLoading.value = true;
  siteLogsError.value = '';
  try {
    siteLogs.value = await fetchSiteLogs(configFile.value, 300);
  } catch (error) {
    siteLogsError.value = error instanceof Error ? error.message : '站点日志读取失败';
  } finally {
    siteLogsLoading.value = false;
  }
}

function switchConfigTab(next: 'basic' | 'https' | 'file' | 'logs'): void {
  configTab.value = next;
  if (next === 'logs' && !siteLogs.value && !siteLogsLoading.value) void loadSiteLogs();
}

async function applyConfigCert(): Promise<void> {
  if (!configFile.value || !configCertDomain.value) {
    ui.toast('请选择要绑定的证书', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: '将证书应用到站点？',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标站点：${configFile.value}`,
      `证书域名：${configCertDomain.value}`,
      '将替换证书路径并执行配置检查与 reload；失败时后端尝试回滚。'
    ]
  });
  if (!confirmed) return;
  configCertApplying.value = true;
  try {
    const result = await batchApplyCert([configFile.value], configCertDomain.value, 'APPLY');
    const failed = Number(result.failed ?? 0);
    if (failed) throw new Error(String(result.results?.[0]?.reason ?? '证书应用失败'));
    ui.toast('证书已应用到站点', 'ok');
    const config = await fetchSiteConfig(configFile.value);
    configContent.value = config.content;
    configEnabled.value = config.enabled;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '证书应用失败', 'bad');
  } finally {
    configCertApplying.value = false;
  }
}

useAutoRefresh(() => {
  if (configOpen.value && configTab.value === 'logs') void loadSiteLogs(true);
}, 10_000, { immediate: false });

async function saveConfig(): Promise<void> {
  if (!configFile.value || !configContent.value.trim()) {
    ui.toast('配置内容不能为空', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: '保存站点配置并 reload？',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标配置：${configFile.value}`,
      '保存前执行 nginx -t；失败时后端尝试回滚原配置。',
      '成功后重载 OpenResty，站点可能短暂中断。'
    ]
  });
  if (!confirmed) return;
  configSaving.value = true;
  try {
    await runSiteAction('save', { file: configFile.value, content: configContent.value, enabled: configEnabled.value, confirm: 'APPLY' });
    ui.toast('配置已保存并重载', 'ok');
    configOpen.value = false;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '保存失败，已回滚', 'bad');
  } finally {
    configSaving.value = false;
  }
}

function openMeta(row: SiteInfo): void {
  metaRow.value = row;
  metaGroup.value = row.group;
  metaNote.value = row.note;
  metaOpen.value = true;
}

async function saveMeta(): Promise<void> {
  if (!metaRow.value) return;
  metaSaving.value = true;
  try {
    await runSiteAction('meta', { file: metaRow.value.file, group: metaGroup.value.trim(), note: metaNote.value.trim() });
    ui.toast('备注已保存', 'ok');
    metaOpen.value = false;
    await store.load({ soft: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '备注保存失败', 'bad');
  } finally {
    metaSaving.value = false;
  }
}

async function backupNow(row: SiteInfo): Promise<void> {
  if (pending.value) return;
  pending.value = `backup:${row.file}`;
  try {
    const result = await backupSite(row.file);
    ui.toast(`已备份 ${String(result.backup ?? row.file)}`, 'ok');
    if (backupOpen.value && backupRow.value?.file === row.file) await loadBackups(row.file);
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '备份失败', 'bad');
  } finally {
    pending.value = '';
  }
}

async function loadBackups(file: string): Promise<void> {
  backupLoading.value = true;
  try {
    backupRows.value = await fetchSiteBackups(file);
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '备份列表读取失败', 'bad');
  } finally {
    backupLoading.value = false;
  }
}

async function openBackups(row: SiteInfo): Promise<void> {
  backupRow.value = row;
  backupRows.value = [];
  backupOpen.value = true;
  await loadBackups(row.file);
}

async function restoreBackup(backup: SiteBackup): Promise<void> {
  if (!backupRow.value) return;
  const ok = await ui.confirmAction({
    title: `确认恢复备份「${backup.backup}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `备份文件：${backup.backup}`,
      `目标站点：${backupRow.value.file}`,
      '会用备份内容覆盖当前站点配置，后端先执行语法检查，失败自动回滚；恢复成功后自动 reload。',
      '恢复前请确认已保留当前配置备份；恢复动作会写入审计。'
    ],
    confirmLabel: '确认恢复'
  });
  if (!ok) return;
  backupSaving.value = true;
  try {
    await restoreSiteBackup(backup.id, 'APPLY');
    ui.toast('备份已恢复', 'ok');
    backupOpen.value = false;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '备份恢复失败', 'bad');
  } finally {
    backupSaving.value = false;
  }
}

function openMenu(row: SiteInfo): void {
  menuRow.value = row;
  menuOpen.value = true;
}

function detectCreatePort(ssl: boolean): string {
  for (const row of store.sites) {
    const segments = String(row.listen ?? '').split(/[;；]/);
    for (const segment of segments) {
      const match = segment.match(/(\d+)/);
      if (!match) continue;
      const isSsl = /\bssl\b/i.test(segment);
      if (ssl === isSsl) return match[1];
    }
  }
  return ssl ? '443' : '80';
}

function detectCreateProxyProtocol(): boolean {
  return store.sites.some((row) => /proxy_protocol/i.test(String(row.listen ?? '')));
}

async function loadCreateCerts(): Promise<void> {
  createCertsLoading.value = true;
  try {
    const bundle = await fetchCertBundle();
    createCerts.value = bundle.certificates;
    if (!createCertDomain.value && createCerts.value.length) {
      createCertDomain.value = createCerts.value[0]!.domain;
    }
  } catch (error) {
    createCerts.value = [];
    ui.toast(error instanceof Error ? `证书列表加载失败：${error.message}` : '证书列表加载失败', 'bad');
  } finally {
    createCertsLoading.value = false;
  }
}

async function loadCreateRuntimes(): Promise<void> {
  try {
    createRuntimes.value = await fetchRuntimes();
  } catch {
    createRuntimes.value = [];
  }
}

function runtimeContainerPort(runtime: RuntimeInfo): string {
  return runtime.ports.match(/->(\d+)\//)?.[1] ?? runtime.ports.match(/:(\d+)(?:->|$)/)?.[1] ?? '8080';
}

function selectCreateRuntime(id: string): void {
  createRuntimeId.value = id;
  const runtime = createRuntimes.value.find((item) => item.id === id);
  if (runtime) {
    createRuntimePort.value = runtimeContainerPort(runtime);
    if (!createRuntimeRoot.value || createRuntimeRoot.value === '/www/sites/runtime') {
      createRuntimeRoot.value = runtime.dir || `/www/sites/${runtime.name || 'runtime'}`;
    }
  }
}

function goAppStore(): void {
  createOpen.value = false;
  window.location.hash = '#/appstore';
}

function openCreate(): void {
  createOpen.value = true;
  createType.value = 'proxy';
  createRuntimes.value = [];
  createRuntimeId.value = '';
  createRuntimePort.value = '';
  createRuntimeRoot.value = '/www/sites/runtime';
  createDomain.value = '';
  createPort.value = detectCreatePort(false);
  createUpstream.value = 'http://127.0.0.1:8096';
  createRoot.value = '/www/sites/new-site';
  createTemplateConfig.value = '';
  createCerts.value = [];
  createHttps.value = false;
  createCertMode.value = 'existing';
  createCertDomain.value = '';
  createCertCert.value = '';
  createCertKey.value = '';
  createHttpsPort.value = detectCreatePort(true);
  createProxyProtocol.value = detectCreateProxyProtocol();
  createCode.value = '';
  createOtherDomains.value = '';
  createIpv6.value = store.sites.some((row) => /\[::\]/.test(String(row.listen ?? '')));
  createGroup.value = defaultGroup.value;
  createNote.value = '';
  void loadCreateCerts();
  void loadCreateRuntimes();
}

function applyTemplate(config: string): void {
  openCreate();
  createTemplateConfig.value = config;
}

function buildConfig(cert?: { certPath: string; keyPath: string }): { file: string; content: string } {
  const domain = createDomain.value.trim().toLowerCase();
  const code = createCode.value.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
  const base = code || domain.replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || 'site';
  const otherDomains = [...new Set(
    createOtherDomains.value
      .split(/[\s,，;；]+/)
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item && item !== domain)
  )].slice(0, 20);
  const serverName = [domain, ...otherDomains].join(' ');
  const httpPort = Number(createPort.value) || 80;
  const httpsPort = Number(createHttpsPort.value) || 443;
  const ipv6 = createIpv6.value;
  const useHttps = createHttps.value && Boolean(cert);
  const samePort = useHttps && httpPort === httpsPort;
  const listenLines = [`listen ${httpPort};`];
  if (ipv6 && !samePort) listenLines.push(`listen [::]:${httpPort};`);
  if (useHttps) {
    const proxyProtocol = createProxyProtocol.value ? ' proxy_protocol' : '';
    listenLines.push(`listen ${httpsPort} ssl${proxyProtocol};`);
    if (ipv6) listenLines.push(`listen [::]:${httpsPort} ssl${proxyProtocol};`);
  }
  const realIp = useHttps && createProxyProtocol.value
    ? 'set_real_ip_from 127.0.0.1;\n    real_ip_header proxy_protocol;\n'
    : '';
  const sslBlock = useHttps && cert
    ? [
        `ssl_certificate ${cert.certPath};`,
        `ssl_certificate_key ${cert.keyPath};`,
        'ssl_protocols TLSv1.3 TLSv1.2;',
        'ssl_prefer_server_ciphers off;',
        'ssl_session_cache shared:SSL:10m;',
        'ssl_session_timeout 10m;'
      ].join('\n    ')
    : '';
  const forwardedProto = useHttps ? 'https' : '$scheme';
  const acmeLocation = `location ^~ /.well-known/acme-challenge/ {
        allow all;
        root /usr/share/nginx/html;
    }
`;

  if (createType.value === 'runtime') {
    const runtime = createRuntimes.value.find((item) => item.id === createRuntimeId.value);
    if (!runtime) throw new Error('请选择要绑定的运行环境');
    const port = createRuntimePort.value.trim() || runtimeContainerPort(runtime);
    const root = createRuntimeRoot.value.trim() || `/www/sites/${base}`;
    const appLocation = runtime.kind === 'PHP'
      ? `location ~ \\.php$ {
        root ${root};
        fastcgi_pass ${runtime.name}:9000;
        fastcgi_index index.php;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
        include fastcgi_params;
    }`
      : `location / {
        proxy_pass http://${runtime.name}:${port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto ${forwardedProto};
    }`;
    return {
      file: `${base}.conf`,
      content: `server {
    ${listenLines.join('\n    ')}
    server_name ${serverName};
    ${useHttps ? 'http2 on;\n    ' : ''}${realIp}${sslBlock ? `    ${sslBlock}\n` : ''}
    root ${root};
    index index.html index.php;
    ${acmeLocation}
    ${appLocation}
}
`
    };
  }

  if (createType.value === 'proxy') {
    let upstream = createUpstream.value.trim();
    if (!/^https?:\/\//i.test(upstream)) upstream = `http://${upstream}`;
    return {
      file: `${base}.conf`,
      content: `server {
    ${listenLines.join('\n    ')}
    server_name ${serverName};
    ${useHttps ? 'http2 on;\n    ' : ''}${realIp}${sslBlock ? `    ${sslBlock}\n` : ''}
    ${acmeLocation}
    location / {
        proxy_pass ${upstream};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto ${forwardedProto};
    }
}
`
    };
  }

  const root = createRoot.value.trim() || `/www/sites/${base}`;
  return {
    file: `${base}.conf`,
    content: `server {
    ${listenLines.join('\n    ')}
    server_name ${serverName};
    ${useHttps ? 'http2 on;\n    ' : ''}${realIp}${sslBlock ? `    ${sslBlock}\n` : ''}
    root ${root};
    index index.html;
    ${acmeLocation}
    location / {
        try_files $uri $uri/ /index.html;
    }
}
`
  };
}

async function createSite(): Promise<void> {
  const domain = createDomain.value.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9.-]{0,251})$/.test(domain) || !domain.includes('.')) {
    ui.toast('请输入合法域名，例如 app.example.com', 'bad');
    return;
  }
  if (createHttps.value && createTemplateOverridden.value) {
    ui.toast('高级模板已覆盖表单，请直接在模板中配置 SSL 证书', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: '创建站点并写入 OpenResty 配置？',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `域名：${domain}`,
      '将生成站点配置、执行 nginx -t 并 reload OpenResty。',
      '若选择上传证书，会先写入证书库；配置保存失败时后端尝试回滚。'
    ]
  });
  if (!confirmed) return;

  let cert: { certPath: string; keyPath: string } | undefined;
  if (createHttps.value) {
    if (createCertMode.value === 'existing') {
      const selected = createSelectedCert.value;
      if (!selected) {
        ui.toast('请选择已有证书，或切换到上传新证书', 'bad');
        return;
      }
      cert = { certPath: selected.certPath, keyPath: selected.keyPath };
    } else {
      if (!createCertCert.value.includes('BEGIN CERTIFICATE') || !createCertKey.value.includes('PRIVATE KEY')) {
        ui.toast('请粘贴完整证书链和私钥 PEM', 'bad');
        return;
      }
      try {
        const uploaded = await runCertAction('upload', {
          domain,
          altNames: '',
          cert: createCertCert.value,
          key: createCertKey.value
        });
        cert = { certPath: String(uploaded.certPath ?? ''), keyPath: String(uploaded.keyPath ?? '') };
        if (!cert.certPath || !cert.keyPath) throw new Error('证书安装返回缺少路径');
      } catch (error) {
        ui.toast(error instanceof Error ? error.message : '证书上传失败', 'bad');
        return;
      }
    }
  }

  const base = domain.replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || 'site';
  let generated: { file: string; content: string };
  try {
    generated = createTemplateConfig.value.trim()
      ? { file: `${base}.conf`, content: createTemplateConfig.value.trim() }
      : buildConfig(cert);
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '站点配置生成失败', 'bad');
    return;
  }
  const exists = [...store.sites, ...store.globals].some((row) => row.file === generated.file);
  if (exists) {
    ui.toast(`配置 ${generated.file} 已存在，请直接编辑现有站点`, 'bad');
    return;
  }
  createSaving.value = true;
  try {
    await runSiteAction('save', { file: generated.file, content: generated.content, enabled: true, confirm: 'APPLY' });
    if (createGroup.value.trim() || createNote.value.trim()) {
      try {
        await runSiteAction('meta', {
          file: generated.file,
          group: createGroup.value.trim(),
          note: createNote.value.trim()
        });
      } catch {
        // 站点配置已创建成功；分组/备注属于附加元数据，不回滚建站结果。
      }
    }
    ui.toast('站点已创建并通过语法检查', 'ok');
    createOpen.value = false;
    tab.value = 'sites';
    siteView.value = 'business';
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '创建失败，配置已回滚', 'bad');
  } finally {
    createSaving.value = false;
  }
}

async function openAccess(row: SiteInfo): Promise<void> {
  if (!row.enabled) {
    ui.toast('请先启用站点，再设置访问控制', 'bad');
    return;
  }
  accessRow.value = row;
  accessOpen.value = true;
  accessLoading.value = true;
  accessStatus.value = null;
  accessPassword.value = '';
  try {
    const status = await fetchSiteAccess(row.file);
    accessStatus.value = status;
    accessUsername.value = status.users[0] || 'admin';
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '访问控制读取失败', 'bad');
  } finally {
    accessLoading.value = false;
  }
}

async function saveAccess(): Promise<void> {
  if (!accessRow.value) return;
  const username = accessUsername.value.trim();
  const password = accessPassword.value;
  if (!/^[A-Za-z0-9_.-]{1,32}$/.test(username)) {
    ui.toast('用户名只能包含字母、数字、点、下划线、短横线', 'bad');
    return;
  }
  if (!password || password.length > 128 || password.includes('\n')) {
    ui.toast('请输入 1-128 位密码，且不能包含换行', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: `确认更新「${accessRow.value.domain}」访问控制？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标站点：${accessRow.value.file}`,
      `Basic Auth 用户名：${username}`,
      '将写入密码文件和 include 配置，执行 nginx -t；失败时后端尝试回滚，成功后 reload。',
      '密码不会回显，审计只记录用户名和站点；保存后需使用新凭据访问站点。'
    ],
    confirmLabel: '确认保存'
  });
  if (!ok) return;
  accessSaving.value = true;
  try {
    await saveSiteAccess(accessRow.value.file, username, password, 'APPLY');
    ui.toast('访问控制已生效', 'ok');
    accessOpen.value = false;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '访问控制保存失败', 'bad');
  } finally {
    accessSaving.value = false;
  }
}

async function clearAccess(): Promise<void> {
  if (!accessRow.value) return;
  const ok = await ui.confirmAction({
    title: `确认关闭「${accessRow.value.domain}」访问控制？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `目标站点：${accessRow.value.file}`,
      '将移除 Basic Auth include 和密码文件，并执行 nginx -t 与 reload。',
      '关闭后站点可能允许匿名访问；站点配置文件本身不会删除。'
    ],
    confirmLabel: '确认关闭'
  });
  if (!ok) return;
  accessSaving.value = true;
  try {
    await clearSiteAccess(accessRow.value.file, 'APPLY');
    ui.toast('访问控制已关闭', 'ok');
    accessOpen.value = false;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '关闭访问控制失败', 'bad');
  } finally {
    accessSaving.value = false;
  }
}

async function openDefaultSite(preselect = ''): Promise<void> {
  defaultOpen.value = true;
  defaultLoading.value = true;
  defaultStatus.value = null;
  defaultFile.value = preselect;
  try {
    const status = await fetchDefaultSite();
    defaultStatus.value = status;
    defaultFile.value = status.defaultFile || preselect;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '默认站点读取失败', 'bad');
  } finally {
    defaultLoading.value = false;
  }
}

async function saveDefaultSite(): Promise<void> {
  if (!defaultFile.value) {
    ui.toast('请选择默认站点配置', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: '确认设置默认站点？',
    detail: '会先清除所有配置中的 default_server，再给所选站点添加默认监听；语法检查失败会自动回滚。',
    tone: 'danger',
    confirmLabel: '确认设置'
  });
  if (!ok) return;
  defaultSaving.value = true;
  try {
    await setDefaultSite(defaultFile.value);
    ui.toast('默认站点已更新', 'ok');
    defaultOpen.value = false;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '默认站点设置失败', 'bad');
  } finally {
    defaultSaving.value = false;
  }
}

async function clearDefaultSite(): Promise<void> {
  const ok = await ui.confirmAction({
    title: '确认清除默认站点？',
    detail: '会移除所有 server 块上的 default_server 标记；未匹配域名将由引擎内置默认行为处理。',
    tone: 'warn',
    confirmLabel: '确认清除'
  });
  if (!ok) return;
  defaultSaving.value = true;
  try {
    await setDefaultSite('');
    ui.toast('默认站点标记已清除', 'ok');
    defaultOpen.value = false;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '清除默认站点失败', 'bad');
  } finally {
    defaultSaving.value = false;
  }
}

async function openDefaultPages(): Promise<void> {
  pagesOpen.value = true;
  pagesLoading.value = true;
  pagesStatus.value = null;
  pagesIndex.value = '';
  pagesNotFound.value = '';
  try {
    const status = await fetchDefaultPages();
    pagesStatus.value = status;
    pagesIndex.value = status.indexHtml;
    pagesNotFound.value = status.notFoundHtml;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '默认页面读取失败', 'bad');
  } finally {
    pagesLoading.value = false;
  }
}

async function saveDefaultPages(): Promise<void> {
  if (pagesIndex.value.trim().length < 20 || pagesNotFound.value.trim().length < 20) {
    ui.toast('首页和 404 页面 HTML 至少 20 个字符', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: '确认保存默认页面？',
    detail: '会更新容器内 /www/fnbox-default-pages，并写入全局 404/5xx 错误页配置后 reload。',
    tone: 'warn',
    confirmLabel: '确认保存'
  });
  if (!ok) return;
  pagesSaving.value = true;
  try {
    const status = await saveDefaultPagesApi(pagesIndex.value, pagesNotFound.value);
    pagesStatus.value = status;
    ui.toast('默认页面已保存', 'ok');
    pagesOpen.value = false;
    await store.load({ soft: true, refresh: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '默认页面保存失败', 'bad');
  } finally {
    pagesSaving.value = false;
  }
}

useAutoRefresh(() => store.load({ soft: true }), 15_000, { immediate: false });
onMounted(() => void store.load());
</script>

<template>
  <section class="sites-page">
    <div class="card site-hero">
      <div class="site-hero-main">
        <div class="site-hero-icon">网</div>
        <div>
          <h1>网站管理</h1>
          <p>统一管理反向代理、静态站点、证书、DNS、模板与运行环境；写操作保留二次确认与审计。</p>
        </div>
      </div>
      <div v-if="tab === 'sites'" class="toolbar-actions">
        <span v-if="store.lastUpdated" class="muted">更新 {{ store.lastUpdated }}</span>
        <button class="btn" :disabled="!!pending || !engineAvailable" :title="engineAvailable ? '' : '未检测到可用站点引擎'" @click="engineAction('test', '测试配置', 'yellow')">测试</button>
        <button class="btn" :disabled="!!pending || !engineAvailable" :title="engineAvailable ? '' : '未检测到可用站点引擎'" @click="engineAction('reload', '重载引擎', 'yellow', 'YES')">重载</button>
        <button class="btn" :disabled="!!pending || !engineAvailable" :title="engineAvailable ? '' : '未检测到可用站点引擎'" @click="engineAction('restart', '重启引擎', 'red', 'APPLY')">重启</button>
        <button class="btn danger" :disabled="!!pending || !engineAvailable" :title="engineAvailable ? '' : '未检测到可用站点引擎'" @click="engineAction('stop', '停止引擎', 'red', 'APPLY')">停止</button>
        <button class="btn primary" @click="openCreate">创建网站</button>
      </div>
    </div>

    <nav class="card site-primary-tabs" aria-label="站点管理主导航">
      <button type="button" :class="{ active: tab === 'sites' }" @click="switchTab('sites')">网站</button>
      <button type="button" :class="{ active: tab === 'certs' }" @click="switchTab('certs')">证书</button>
      <button type="button" :class="{ active: tab === 'dns' }" @click="switchTab('dns')">DNS 管理</button>
      <button type="button" :class="{ active: tab === 'templates' }" @click="switchTab('templates')">模板</button>
      <button type="button" :class="{ active: tab === 'runtimes' }" @click="switchTab('runtimes')">运行环境</button>
      <button type="button" :class="{ active: tab === 'logs' }" @click="switchTab('logs')">网站日志</button>
    </nav>

    <div v-if="tab === 'sites' && store.error" class="card error-card">
      <b>站点数据不可用</b>
      <p>{{ store.error }}</p>
      <button class="btn primary" @click="refresh">重新探测</button>
    </div>

    <CertsPage v-if="tab === 'certs'" />
    <SiteDnsTab v-else-if="tab === 'dns'" />
    <SiteExtrasTab v-else-if="tab === 'templates'" initial-subtab="templates" @apply-template="applyTemplate" />
    <SiteExtrasTab v-else-if="tab === 'runtimes'" initial-subtab="runtimes" @apply-template="applyTemplate" />
    <SiteLogsTab v-else-if="tab === 'logs'" :sites="store.sites" />
    <template v-else-if="tab === 'sites' && !store.error">
      <div v-if="!store.snapshot?.container" class="card engine-card">
        <div>
          <h2>未发现 OpenResty / Nginx 引擎</h2>
          <p>fnbox 可一键创建独立 OpenResty 容器，配置、证书、日志和网站目录均保存在 fnbox 数据目录。</p>
        </div>
        <button class="btn primary" :disabled="pending === 'install'" @click="installEngine">{{ pending === 'install' ? '安装中…' : '一键安装 OpenResty' }}</button>
      </div>

      <div class="stat-grid">
        <div class="stat-tile"><span>站点引擎</span><b>{{ store.snapshot?.provider === 'openresty' ? 'OpenResty' : store.snapshot?.provider === 'nginx' ? 'Nginx' : '未安装' }}</b><small>{{ store.snapshot?.version || store.snapshot?.container?.image || '等待探测' }}</small></div>
        <div class="stat-tile"><span>引擎状态</span><b :class="store.running ? 'ok' : 'warn'">{{ store.snapshot?.container?.state || '—' }}</b><small>{{ store.snapshot?.container?.name || '无容器' }}</small></div>
        <div class="stat-tile"><span>业务站点</span><b>{{ store.sites.length }}</b><small>{{ enabledCount }} 个启用</small></div>
        <div class="stat-tile"><span>HTTPS 配置</span><b class="ok">{{ store.httpsCount }}</b><small>含全局配置</small></div>
        <button type="button" class="stat-tile stat-tile-button" @click="switchTab('certs')">
          <span>证书风险</span><b :class="certRiskCount ? 'warn' : 'ok'">{{ certRiskCount }}</b><small>{{ certExpiringCount }} 个 30 天内到期</small>
        </button>
        <div class="stat-tile"><span>全局配置</span><b>{{ store.globals.length }}</b><small>00-* 公共入口</small></div>
        <div class="stat-tile"><span>配置目录</span><b :class="store.snapshot?.container?.confDir ? 'ok' : 'warn'">{{ store.snapshot?.container?.confDir ? '已挂载' : '未挂载' }}</b><small>{{ store.snapshot?.container?.confDir || '未找到 conf.d' }}</small></div>
      </div>

      <div class="card filter-bar site-filter-bar">
        <div class="segmented" role="tablist" aria-label="站点视图">
          <button type="button" :class="{ active: siteView === 'business' }" @click="switchSiteView('business')">业务网站（{{ store.sites.length }}）</button>
          <button type="button" :class="{ active: siteView === 'global' }" @click="switchSiteView('global')">全局配置（{{ store.globals.length }}）</button>
        </div>
        <input v-model="query" class="search-input" placeholder="搜索域名、文件、上游、目录或备注" />
        <select v-model="statusFilter">
          <option value="all">全部状态</option>
          <option value="enabled">已启用</option>
          <option value="disabled">已停用</option>
        </select>
        <select v-model="typeFilter">
          <option value="all">全部类型</option>
          <option v-for="type in typeOptions" :key="type" :value="type">{{ type }}</option>
        </select>
        <select v-model="groupFilter" aria-label="按分组筛选">
          <option value="all">全部分组</option>
          <option v-for="name in allGroups" :key="name" :value="name">{{ name }}</option>
        </select>
        <button class="btn" @click="openInventory">接管扫描</button>
        <button class="btn" @click="openGroups">分组</button>
        <button class="btn" @click="openDefaultSite">默认站点</button>
        <button class="btn" @click="openDefaultPages">默认页面</button>
      </div>

      <div v-if="selected.size" class="card batch-bar">
        <b>已选 {{ selected.size }} 个配置</b>
        <div class="button-row">
          <button class="btn" @click="runBatch('enable', '启用')">批量启用</button>
          <button class="btn" @click="runBatch('disable', '停用')">批量停用</button>
          <button class="btn danger" @click="runBatch('delete', '删除')">批量删除</button>
          <button class="btn ghost" @click="selected.clear()">清除选择</button>
        </div>
      </div>

      <section class="card table-card">
        <div class="table-scroll desktop-table">
          <table class="site-table">
            <thead>
              <tr>
                <th class="check-col"><input type="checkbox" :checked="allSelected" @change="toggleAll" /></th>
                <th>域名 / 配置文件</th>
                <th>类型</th>
                <th>状态</th>
                <th>监听 / 协议</th>
                <th>上游 / 目录</th>
                <th>证书</th>
                <th>备注</th>
                <th class="actions-col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in filtered" :key="row.file">
                <td><input type="checkbox" :checked="selected.has(row.file)" @change="toggleSelected(row.file)" /></td>
                <td>
                  <div class="site-domain">{{ row.domain }}</div>
                  <div class="site-file">{{ row.file }}</div>
                </td>
                <td><span class="type-badge">{{ row.type }}</span></td>
                <td><span class="state-pill" :class="row.enabled ? 'ok' : 'warn'">{{ row.enabled ? '启用' : '停用' }}</span></td>
                <td><div>{{ row.listen }}</div><small>{{ row.tls ? 'HTTPS' : 'HTTP' }}</small></td>
                <td class="path-cell" :title="row.upstream || row.root">{{ row.upstream || row.root || '—' }}</td>
                <td class="cert-cell" :title="row.certificate">{{ row.certificate ? '已配置' : '—' }}</td>
                <td class="note-cell">{{ row.note || '—' }}</td>
                <td>
                  <div class="row-actions">
                    <button class="btn mini primary" @click="openConfig(row)">设置</button>
                    <button class="btn mini" @click="openLogs(row)">日志</button>
                    <button class="btn mini" @click="toggleSite(row)">{{ row.enabled ? '停用' : '启用' }}</button>
                    <button class="btn mini" @click="openMenu(row)">更多</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filtered.length"><td colspan="9" class="empty-row">没有符合条件的站点配置</td></tr>
            </tbody>
          </table>
        </div>

        <div class="mobile-cards">
          <article v-for="row in filtered" :key="row.file" class="site-card">
            <div class="card-top">
              <div><b>{{ row.domain }}</b><small>{{ row.file }}</small></div>
              <span class="state-pill" :class="row.enabled ? 'ok' : 'warn'">{{ row.enabled ? '启用' : '停用' }}</span>
            </div>
            <div class="card-meta">
              <span>类型：{{ row.type }}</span>
              <span>监听：{{ row.listen }} · {{ row.tls ? 'HTTPS' : 'HTTP' }}</span>
              <span>上游/目录：{{ row.upstream || row.root || '—' }}</span>
              <span>备注：{{ row.note || '—' }}</span>
            </div>
            <div class="row-actions">
              <button class="btn mini primary" @click="openConfig(row)">设置</button>
              <button class="btn mini" @click="openLogs(row)">日志</button>
              <button class="btn mini" @click="toggleSite(row)">{{ row.enabled ? '停用' : '启用' }}</button>
              <button class="btn mini" @click="openMenu(row)">更多</button>
            </div>
          </article>
        </div>
      </section>
    </template>

    <SiteSettingsPanel
      :open="configOpen"
      :row="configRow"
      :initial-tab="configInitialTab"
      @close="configOpen = false"
      @saved="onSiteSaved"
    />

    <Modal :open="inventoryOpen" title="接管现有站点扫描" width="960px" @close="inventoryOpen = false">
      <div v-if="inventoryLoading" class="muted">正在读取容器内站点配置…</div>
      <template v-else-if="inventoryReport">
        <div class="stat-grid" style="grid-template-columns: repeat(5, minmax(0, 1fr)); margin-bottom: 12px;">
          <div class="stat-tile"><span>配置总数</span><b>{{ inventoryReport.total }}</b></div>
          <div class="stat-tile"><span>已登记</span><b class="ok">{{ inventoryReport.registered }}</b></div>
          <div class="stat-tile"><span>未登记</span><b class="warn">{{ inventoryReport.external }}</b></div>
          <div class="stat-tile"><span>重复域名</span><b :class="inventoryReport.conflicts ? 'bad' : 'ok'">{{ inventoryReport.conflicts }}</b></div>
          <div class="stat-tile"><span>待确认</span><b>{{ inventoryReport.unparsed }}</b></div>
        </div>
        <p class="help-text">扫描只读取配置并在 fnbox 内写入登记记录，不覆盖原配置、不重载引擎；重复 server_name 会保留冲突提示，需人工确认后再处理。</p>
        <div v-if="inventoryReport.conflictGroups.length" class="card error-card" style="margin: 10px 0;">
          <b>检测到 {{ inventoryReport.conflicts }} 组重复域名</b>
          <p v-for="group in inventoryReport.conflictGroups" :key="group.domain">{{ group.domain }}：{{ group.files.join('、') }}</p>
        </div>
        <div class="table-scroll" style="max-height: 420px; overflow: auto; border: 1px solid var(--line); border-radius: 12px;">
          <table class="site-table">
            <thead>
              <tr>
                <th class="check-col"><input type="checkbox" :checked="inventoryAllSelected" @change="toggleAllInventory" aria-label="全选可登记站点" /></th>
                <th>域名 / 配置文件</th>
                <th>类型</th>
                <th>上游 / 目录</th>
                <th>登记状态</th>
                <th>冲突</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in inventoryReport.items" :key="item.file">
                <td><input type="checkbox" :checked="inventorySelected.has(item.file)" :disabled="item.registered || item.global || !item.enabled" @change="toggleInventorySelected(item.file)" /></td>
                <td>
                  <div class="site-domain">{{ item.domain }}</div>
                  <div class="site-file">{{ item.file }}</div>
                </td>
                <td>{{ item.type }}</td>
                <td class="path-cell" :title="item.target">{{ item.target || '—' }}</td>
                <td><span class="state-pill" :class="item.registered ? 'ok' : item.conflict ? 'bad' : 'warn'">{{ inventoryStatusLabel(item.status) }}</span></td>
                <td><span v-if="item.conflict" class="state-pill bad">{{ item.conflictDomains.join('、') }}</span><span v-else class="muted">—</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="modal-actions">
          <button class="btn ghost" @click="inventoryOpen = false">关闭</button>
          <button class="btn primary" :disabled="inventorySaving || !inventorySelected.size" @click="submitInventory">{{ inventorySaving ? '登记中…' : `登记选中（${inventorySelected.size}）` }}</button>
        </div>
      </template>
    </Modal>

    <Modal :open="metaOpen" title="站点分组与备注" width="480px" @close="metaOpen = false">
      <label class="form-field"><span>分组</span><input v-model="metaGroup" placeholder="例如 媒体、办公、测试" /></label>
      <label class="form-field"><span>备注</span><textarea v-model="metaNote" rows="4" placeholder="记录用途、负责人或注意事项"></textarea></label>
      <div class="modal-actions">
        <button class="btn ghost" @click="metaOpen = false">取消</button>
        <button class="btn primary" :disabled="metaSaving" @click="saveMeta">保存备注</button>
      </div>
    </Modal>

    <Modal :open="groupOpen" title="网站分组" width="680px" @close="groupOpen = false">
      <div class="group-create-row">
        <input v-model="groupName" class="search-input" :placeholder="groupEditing ? '重命名分组' : '新建分组名称，例如 媒体、办公'" @keydown.enter="groupEditing ? saveRenameGroup() : createSiteGroup()" />
        <button v-if="groupEditing" class="btn primary" :disabled="groupSaving" @click="saveRenameGroup">保存重命名</button>
        <button v-else class="btn primary" @click="createSiteGroup">创建分组</button>
        <button v-if="groupEditing" class="btn" @click="cancelRenameGroup">取消</button>
      </div>
      <p class="help-text">分组保存在站点元数据中；默认分组会在新建网站时自动选中。删除分组不会删除站点，组内站点会移动到默认分组。</p>
      <div class="group-list">
        <article v-for="name in allGroups" :key="name" class="group-item">
          <div>
            <b>{{ name }}</b>
            <span class="state-pill" :class="defaultGroup === name ? 'ok' : 'muted'">{{ defaultGroup === name ? '默认' : '普通' }}</span>
            <small>{{ groupCount(name) }} 个站点</small>
          </div>
          <div class="row-actions">
            <button class="btn mini" :disabled="defaultGroup === name" @click="setDefaultGroup(name)">设为默认</button>
            <button class="btn mini" @click="startRenameGroup(name)">重命名</button>
            <button class="btn mini danger" :disabled="groupSaving" @click="deleteGroup(name)">删除</button>
          </div>
        </article>
        <div v-if="!allGroups.length" class="empty-row">还没有分组，可先创建“媒体”“办公”等分组。</div>
      </div>
    </Modal>

    <Modal :open="menuOpen" :title="`更多操作 · ${menuRow?.domain ?? ''}`" width="420px" @close="menuOpen = false">
      <div class="menu-list">
        <button class="btn" @click="menuRow && openAccess(menuRow); menuOpen = false">访问控制</button>
        <button class="btn" @click="menuRow && openDefaultSite(menuRow.file); menuOpen = false">设为默认站点</button>
        <button class="btn" @click="menuRow && openBackups(menuRow); menuOpen = false">备份与恢复</button>
        <button class="btn" @click="menuRow && openMeta(menuRow); menuOpen = false">分组与备注</button>
        <button class="btn danger" @click="menuRow && openDeleteSite(menuRow); menuOpen = false">删除站点</button>
      </div>
    </Modal>

    <Modal :open="deleteOpen" :title="`删除站点 · ${deleteRow?.domain ?? ''}`" width="620px" @close="deleteOpen = false">
      <div class="delete-impact">
        <p class="help-text">删除前请确认影响范围：</p>
        <ul class="delete-impact-list">
          <li>站点配置会移动到网站引擎配置目录的 <code>.trash</code>，执行语法检查和重载；失败时自动回滚。</li>
          <li>不会删除网站目录、证书、DNS 记录、反向代理上游或运行容器；这些资源需要在对应模块单独处理。</li>
          <li>默认保留 fnbox 保存的站点配置备份；勾选后会同时删除该站点的配置备份，删除后不可从备份恢复。</li>
        </ul>
        <label class="form-field checkbox-field">
          <input type="checkbox" v-model="deleteBackups" />
          <span>同时删除该站点的 fnbox 配置备份</span>
        </label>
        <label class="form-field">
          <span>输入 DELETE 确认删除配置</span>
          <input v-model="deleteConfirmWord" autocomplete="off" placeholder="DELETE" />
        </label>
        <p class="help-text">该操作只影响网站引擎配置和可选的 fnbox 备份，不会清空网站文件或证书。</p>
        <div class="modal-actions">
          <button class="btn ghost" type="button" @click="deleteOpen = false">取消</button>
          <button class="btn danger" type="button" :disabled="deleteSaving || deleteConfirmWord.trim() !== 'DELETE'" @click="confirmDeleteSite">
            {{ deleteSaving ? '删除中…' : '确认删除配置' }}
          </button>
        </div>
      </div>
    </Modal>

    <Modal :open="backupOpen" :title="`备份与恢复 · ${backupRow?.domain ?? ''}`" width="760px" @close="backupOpen = false">
      <div class="backup-toolbar">
        <span class="muted">备份保存在 fnbox 数据目录，恢复前会覆盖当前配置并执行语法检查。</span>
        <button class="btn primary" :disabled="!backupRow || !!pending" @click="backupRow && backupNow(backupRow)">立即备份</button>
      </div>
      <div v-if="backupLoading" class="muted">正在读取备份列表…</div>
      <div v-else-if="!backupRows.length" class="empty-row">还没有该站点的配置备份。</div>
      <div v-else class="backup-list">
        <article v-for="item in backupRows" :key="item.id" class="backup-item">
          <div>
            <b>{{ item.backup }}</b>
            <small>{{ new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false }) }} · {{ item.bytes }} bytes</small>
          </div>
          <button class="btn mini primary" :disabled="backupSaving" @click="restoreBackup(item)">恢复</button>
        </article>
      </div>
    </Modal>

    <Modal :open="createOpen" title="新建网站" width="760px" @close="createOpen = false">
      <div class="create-site-layout">
        <div class="type-cards type-cards-four" role="tablist" aria-label="网站类型">
          <button type="button" class="type-card" :class="{ active: createType === 'proxy' }" @click="createType = 'proxy'">
            <b>反向代理</b>
            <span>转发到 Docker、本机服务或内网地址</span>
          </button>
          <button type="button" class="type-card" :class="{ active: createType === 'static' }" @click="createType = 'static'">
            <b>静态网站</b>
            <span>托管 HTML、前端构建产物或静态资源</span>
          </button>
          <button type="button" class="type-card" :class="{ active: createType === 'runtime' }" @click="createType = 'runtime'">
            <b>运行环境</b>
            <span>绑定 PHP、Node.js、Java、Python 等运行容器</span>
          </button>
          <button type="button" class="type-card" @click="goAppStore">
            <b>一键部署</b>
            <span>从应用商店选择应用后生成站点</span>
          </button>
        </div>
        <div class="form-grid">
          <label class="form-field span-2"><span>主域名</span><input v-model="createDomain" placeholder="app.example.com" /></label>
          <label class="form-field"><span>HTTP 端口</span><input v-model="createPort" inputmode="numeric" /></label>
          <label class="form-field"><span>网站代号</span><input v-model="createCode" placeholder="默认使用域名" /></label>
          <label class="form-field span-2"><span>其他域名（逗号或空格分隔）</span><input v-model="createOtherDomains" placeholder="www.example.com, api.example.com" /></label>
          <label v-if="createType === 'proxy'" class="form-field span-2"><span>代理地址</span><input v-model="createUpstream" placeholder="http://127.0.0.1:8096" /></label>
          <label v-else-if="createType === 'static'" class="form-field span-2"><span>网站目录</span><input v-model="createRoot" placeholder="/www/sites/app.example.com" /></label>
          <template v-else-if="createType === 'runtime'">
            <label class="form-field span-2"><span>运行环境</span>
              <select v-model="createRuntimeId" @change="selectCreateRuntime(createRuntimeId)">
                <option value="" disabled>{{ createRuntimes.length ? '请选择运行环境' : '暂无运行环境，请先在“运行环境”页创建' }}</option>
                <option v-for="runtime in createRuntimes" :key="runtime.id" :value="runtime.id">{{ runtime.name }} · {{ runtime.kind }} · {{ runtime.state || runtime.status }}</option>
              </select>
            </label>
            <label class="form-field"><span>容器端口 / FastCGI 端口</span><input v-model="createRuntimePort" placeholder="8080 或 9000" /></label>
            <label class="form-field"><span>运行目录</span><input v-model="createRuntimeRoot" placeholder="/www/sites/runtime" /></label>
            <p class="help-text span-2">PHP 会生成 fastcgi_pass 到运行容器 9000；其他运行时生成反向代理到容器名和端口。请确保 OpenResty 与运行容器网络可达，保存前仍会执行 nginx -t。</p>
          </template>
          <label class="form-field checkbox-field">
            <input v-model="createIpv6" type="checkbox" />
            <span>监听 IPv6</span>
          </label>
          <label class="form-field"><span>分组</span><input v-model="createGroup" placeholder="例如 媒体、办公" /></label>
          <label class="form-field span-2"><span>备注</span><input v-model="createNote" placeholder="记录用途、负责人或注意事项" /></label>
          <label class="form-field span-2 checkbox-field">
            <input v-model="createHttps" type="checkbox" :disabled="createTemplateOverridden" />
            <span>启用 HTTPS（创建时绑定证书）</span>
          </label>
          <template v-if="createHttps">
            <label class="form-field"><span>HTTPS 端口</span><input v-model="createHttpsPort" inputmode="numeric" :disabled="createTemplateOverridden" placeholder="4444" /></label>
            <label class="form-field checkbox-field">
              <input v-model="createProxyProtocol" type="checkbox" :disabled="createTemplateOverridden" />
              <span>PROXY protocol</span>
            </label>
            <label class="form-field span-2"><span>证书来源</span>
              <select v-model="createCertMode" :disabled="createTemplateOverridden">
                <option value="existing">选择已有证书</option>
                <option value="upload">上传新证书</option>
              </select>
            </label>
            <label v-if="createCertMode === 'existing'" class="form-field span-2"><span>已有证书</span>
              <select v-model="createCertDomain" :disabled="createCertsLoading || createTemplateOverridden">
                <option value="" disabled>{{ createCertsLoading ? '证书加载中…' : '请选择证书' }}</option>
                <option v-for="cert in createCerts" :key="cert.domain" :value="cert.domain">
                  {{ cert.domain }} · {{ cert.source }} · 到期 {{ cert.expiresAt ? new Date(cert.expiresAt).toLocaleDateString('zh-CN') : '—' }}
                </option>
              </select>
            </label>
            <template v-else>
              <label class="form-field span-2"><span>证书链 PEM</span><textarea v-model="createCertCert" rows="4" :disabled="createTemplateOverridden" placeholder="-----BEGIN CERTIFICATE-----"></textarea></label>
              <label class="form-field span-2"><span>私钥 PEM</span><SecretTextarea v-model="createCertKey" :rows="4" :disabled="createTemplateOverridden" placeholder="-----BEGIN PRIVATE KEY-----" /></label>
            </template>
          </template>
          <details class="advanced-details span-2">
            <summary>高级 server 配置 / 模板覆盖（可选）</summary>
            <textarea v-model="createTemplateConfig" class="template-create-editor" spellcheck="false" placeholder="可从模板库套用，或直接粘贴完整 server { ... } 配置"></textarea>
          </details>
        </div>
      </div>
      <p class="help-text">{{ createTemplateOverridden ? '高级模板会覆盖表单生成结果；SSL 请直接写在模板中。' : 'HTTP 配置会先通过 nginx -t；启用 HTTPS 后自动写入证书路径、TLS 参数和 PROXY protocol 真实 IP。' }}</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="createOpen = false">取消</button>
        <button class="btn primary" :disabled="createSaving" @click="createSite">{{ createSaving ? '创建中…' : '创建并检查' }}</button>
      </div>
    </Modal>

    <Modal :open="accessOpen" :title="`访问控制 · ${accessRow?.domain ?? ''}`" width="560px" @close="accessOpen = false">
      <div v-if="accessLoading" class="muted">正在读取访问控制…</div>
      <template v-else>
        <div class="access-status">
          <span class="state-pill" :class="accessStatus?.enabled ? 'ok' : 'warn'">{{ accessStatus?.enabled ? '已启用' : '未启用' }}</span>
          <span v-if="accessStatus?.users?.length" class="muted">已有用户：{{ accessStatus.users.join('、') }}</span>
        </div>
        <label class="form-field"><span>用户名</span><input v-model="accessUsername" autocomplete="off" placeholder="admin" /></label>
        <label class="form-field"><span>新密码</span><SecretInput v-model="accessPassword" placeholder="设置 1-128 位密码" /></label>
        <p class="help-text">保存会覆盖该站点的 Basic Auth 用户文件；密码不会回显。关闭访问控制会移除引用和密码文件。</p>
        <div class="modal-actions">
          <button v-if="accessStatus?.enabled" class="btn danger" type="button" :disabled="accessSaving" @click="clearAccess">关闭访问控制</button>
          <button class="btn ghost" type="button" @click="accessOpen = false">取消</button>
          <button class="btn primary" type="button" :disabled="accessSaving" @click="saveAccess">{{ accessSaving ? '保存中…' : '保存并生效' }}</button>
        </div>
      </template>
    </Modal>

    <Modal :open="defaultOpen" title="默认站点" width="560px" @close="defaultOpen = false">
      <div v-if="defaultLoading" class="muted">正在读取默认站点…</div>
      <template v-else>
        <p class="help-text">默认站点接收未匹配 server_name 的请求。设置时会先清除所有配置中的 default_server，再给所选站点添加标记；语法检查失败会自动回滚。</p>
        <label class="form-field">
          <span>默认站点配置</span>
          <select v-model="defaultFile">
            <option value="">不设置 / 清除标记</option>
            <option v-for="file in defaultSiteOptions" :key="file" :value="file">{{ file }}</option>
          </select>
        </label>
        <p v-if="defaultStatus?.defaultFile" class="help-text">当前默认：{{ defaultStatus.defaultFile }}</p>
        <div class="modal-actions">
          <button class="btn" type="button" :disabled="defaultSaving" @click="clearDefaultSite">清除默认标记</button>
          <button class="btn ghost" type="button" @click="defaultOpen = false">取消</button>
          <button class="btn primary" type="button" :disabled="defaultSaving" @click="saveDefaultSite">{{ defaultSaving ? '保存中…' : '保存默认站点' }}</button>
        </div>
      </template>
    </Modal>

    <Modal :open="pagesOpen" title="默认首页与 404 页面" width="920px" @close="pagesOpen = false">
      <div v-if="pagesLoading" class="muted">正在读取默认页面…</div>
      <template v-else>
        <div class="access-status">
          <span class="state-pill" :class="pagesStatus?.applied ? 'ok' : 'warn'">{{ pagesStatus?.applied ? '已应用' : '未应用' }}</span>
          <span v-if="pagesStatus?.defaultFile" class="muted">默认站点：{{ pagesStatus.defaultFile }}</span>
        </div>
        <label class="form-field"><span>默认首页 HTML</span><textarea v-model="pagesIndex" class="default-page-editor" spellcheck="false"></textarea></label>
        <label class="form-field"><span>404 / 5xx 错误页 HTML</span><textarea v-model="pagesNotFound" class="default-page-editor" spellcheck="false"></textarea></label>
        <p class="help-text">保存后会上传到容器内 /www/fnbox-default-pages，并写入全局错误页配置后 reload。</p>
        <div class="modal-actions">
          <button class="btn ghost" type="button" @click="pagesOpen = false">取消</button>
          <button class="btn primary" type="button" :disabled="pagesSaving" @click="saveDefaultPages">{{ pagesSaving ? '保存中…' : '保存并应用' }}</button>
        </div>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.sites-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 4px; font-size: 22px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 12px; }
.toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.engine-card { display: flex; align-items: center; justify-content: space-between; gap: 18px; border-color: color-mix(in srgb, var(--warn) 35%, var(--line)); background: var(--warn-soft); }
.engine-card h2 { margin: 0 0 6px; font-size: 18px; }
.engine-card p { margin: 0; color: var(--muted); line-height: 1.7; }
.stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.stat-tile { border: 1px solid var(--line); background: var(--panel); border-radius: var(--radius); padding: 14px; display: grid; gap: 5px; box-shadow: var(--shadow); }
.stat-tile-button { width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer; transition: border-color .16s ease, transform .16s ease; }
.stat-tile-button:hover { border-color: color-mix(in srgb, var(--accent) 55%, var(--line)); transform: translateY(-1px); }
.stat-tile span { color: var(--muted); font-size: 12px; }
.stat-tile b { font-size: 21px; font-variant-numeric: tabular-nums; }
.stat-tile b.ok { color: var(--ok); }
.stat-tile b.warn { color: var(--warn); }
.stat-tile small { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.delete-impact { display: grid; gap: 12px; }
.delete-impact-list { margin: 0; padding-left: 18px; display: grid; gap: 8px; color: var(--muted); font-size: 12px; line-height: 1.65; }
.delete-impact-list code { padding: 1px 5px; border-radius: 6px; background: var(--panel-soft); color: var(--text); font-size: 11px; }
.filter-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.view-tabs { display: flex; gap: 8px; overflow-x: auto; }
.view-tab { border: 1px solid var(--line); background: var(--panel); color: var(--muted); border-radius: 999px; padding: 7px 14px; white-space: nowrap; }
.view-tab.active { color: #fff; background: var(--accent); border-color: var(--accent); font-weight: 700; }
.search-input { flex: 1; min-width: 230px; border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 8px 11px; }
.filter-bar select { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 8px 10px; }
.batch-bar { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; border-color: color-mix(in srgb, var(--accent) 35%, var(--line)); background: var(--accent-soft); }
.button-row { display: flex; gap: 8px; flex-wrap: wrap; }
.table-card { padding: 0; overflow: hidden; }
.table-scroll { overflow: auto; }
.site-table { width: 100%; min-width: 1180px; border-collapse: collapse; font-size: 13px; }
.site-table th { position: sticky; top: 0; z-index: 1; text-align: left; background: var(--panel-soft); color: var(--muted); font-weight: 700; padding: 10px 12px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.site-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.site-table tbody tr:hover { background: var(--panel-soft); }
.check-col { width: 38px; }
.actions-col { width: 250px; }
.site-domain { font-weight: 700; white-space: nowrap; }
.site-file { color: var(--muted); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.path-cell, .cert-cell, .note-cell { max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }




.check-field { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; font-size: 13px; }
.config-tabs { display: flex; gap: 8px; padding: 5px; margin-bottom: 14px; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); overflow-x: auto; }
.config-tabs button { border: 0; background: transparent; color: var(--muted); font-weight: 800; font-size: 13px; padding: 9px 14px; border-radius: 10px; white-space: nowrap; cursor: pointer; }
.config-tabs button.active { color: #fff; background: var(--accent); box-shadow: 0 8px 22px var(--accent-soft); }
.config-basic { display: grid; gap: 14px; }
.summary-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.summary-item { display: grid; gap: 5px; min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); }
.summary-item span { color: var(--muted); font-size: 11px; }
.summary-item b { font-size: 12px; font-weight: 750; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.feature-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.feature-card { padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); display: grid; gap: 8px; }
.feature-card.enabled { border-color: color-mix(in srgb, var(--ok) 35%, var(--line)); background: var(--ok-soft); }
.feature-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.feature-head b { font-size: 13px; }
.feature-card p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; word-break: break-all; }
.site-logs { display: grid; gap: 12px; max-height: 560px; overflow: auto; }
.log-block { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: var(--panel-soft); }
.log-block header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel); }
.log-block header b { font-size: 13px; }
.log-block header span { color: var(--muted); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.log-block pre { margin: 0; padding: 12px; max-height: 260px; overflow: auto; color: #dbeafe; background: #0b1220; font: 11px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
.config-editor { width: 100%; min-height: 430px; resize: vertical; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 12px; font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.template-create-editor { width: 100%; min-height: 150px; resize: vertical; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 10px; font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }

.form-field input, .form-field select, .form-field textarea { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); font-weight: 400; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.span-2 { grid-column: span 2; }
.form-field.checkbox-field { display: flex; flex-direction: row; align-items: center; gap: 8px; }
.form-field.checkbox-field input { width: auto; min-width: 16px; height: 16px; padding: 0; }
.form-field.checkbox-field > span { margin: 0; font-weight: 500; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; }
.access-status { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
.default-page-editor { width: 100%; min-height: 220px; resize: vertical; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 12px; font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.menu-list { display: grid; gap: 10px; }
.menu-list .btn { width: 100%; justify-content: flex-start; }
.group-create-row { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.group-create-row .search-input { flex: 1; min-width: 220px; }
.group-list { display: grid; gap: 10px; margin-top: 12px; }
.group-item { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); }
.group-item > div:first-child { display: flex; align-items: center; gap: 10px; min-width: 0; flex-wrap: wrap; }
.group-item b { font-size: 13px; word-break: break-all; }
.group-item small { color: var(--muted); font-size: 11px; }

.site-hero { display: flex; align-items: center; justify-content: space-between; gap: 18px; flex-wrap: wrap; padding: 18px 20px; background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 12%, var(--panel)), var(--panel) 58%); }
.site-hero-main { display: flex; align-items: center; gap: 14px; min-width: 0; }
.site-hero-icon { width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; color: #fff; font-weight: 900; font-size: 20px; background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 55%, #7c3aed)); box-shadow: 0 12px 28px color-mix(in srgb, var(--accent) 28%, transparent); flex: 0 0 auto; }
.site-hero h1 { margin: 0 0 5px; font-size: 22px; letter-spacing: -.02em; }
.site-hero p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
.site-primary-tabs { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; padding: 7px; position: sticky; top: 72px; z-index: 20; }
.site-primary-tabs button { border: 0; background: transparent; color: var(--muted); font-weight: 800; font-size: 13px; padding: 10px 12px; border-radius: 11px; cursor: pointer; white-space: nowrap; transition: background .16s ease, color .16s ease, box-shadow .16s ease; }
.site-primary-tabs button:hover { background: var(--panel-soft); color: var(--text); }
.site-primary-tabs button.active { color: #fff; background: var(--accent); box-shadow: 0 10px 24px color-mix(in srgb, var(--accent) 26%, transparent); }
.site-filter-bar { align-items: center; }
.segmented { display: inline-flex; padding: 4px; gap: 4px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); }
.segmented button { border: 0; background: transparent; color: var(--muted); font-weight: 800; font-size: 12px; padding: 7px 12px; border-radius: 9px; cursor: pointer; white-space: nowrap; }
.segmented button.active { color: #fff; background: var(--accent); }
.type-badge { display: inline-flex; align-items: center; padding: 3px 8px; border-radius: 999px; background: var(--panel-soft); border: 1px solid var(--line); color: var(--muted); font-size: 11px; font-weight: 800; white-space: nowrap; }
.https-panel { display: grid; gap: 14px; }
.https-current { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); }
.https-current div { display: grid; gap: 5px; min-width: 0; }
.https-current b { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.https-panel .modal-actions { margin-top: 0; }
.backup-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-bottom: 14px; }
.backup-list { display: grid; gap: 10px; max-height: 420px; overflow: auto; }
.backup-item { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); }
.backup-item div { display: grid; gap: 5px; min-width: 0; }
.backup-item b { font-size: 13px; word-break: break-all; }
.backup-item small { color: var(--muted); font-size: 11px; }
.create-site-layout { display: grid; gap: 14px; }
.type-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.type-cards-four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.type-card { text-align: left; display: grid; gap: 6px; padding: 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); color: var(--text); cursor: pointer; transition: border-color .16s ease, background .16s ease, transform .16s ease; }
.type-card:hover { transform: translateY(-1px); border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); }
.type-card.active { border-color: var(--accent); background: var(--accent-soft); box-shadow: 0 10px 24px color-mix(in srgb, var(--accent) 16%, transparent); }
.type-card b { font-size: 14px; }
.type-card span { color: var(--muted); font-size: 12px; line-height: 1.5; }
.advanced-details { border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; background: var(--panel-soft); }
.advanced-details summary { cursor: pointer; font-weight: 800; font-size: 13px; }
.advanced-details textarea { margin-top: 10px; }

@media (max-width: 1200px) { .stat-grid { grid-template-columns: repeat(3, 1fr); } .site-primary-tabs { grid-template-columns: repeat(5, minmax(120px, 1fr)); overflow-x: auto; } }
@media (max-width: 900px) {
  .stat-grid { grid-template-columns: repeat(2, 1fr); }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; padding: 12px; }
  .site-card { border: 1px solid var(--line); border-radius: var(--radius-sm); padding: 13px; background: var(--panel-soft); display: grid; gap: 10px; }
  .card-top { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
  .card-top b { display: block; }
  .card-top small { color: var(--muted); word-break: break-all; }
  .card-meta { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
  .form-grid { grid-template-columns: 1fr; }
  .span-2 { grid-column: span 1; }
  .site-primary-tabs { grid-template-columns: repeat(5, minmax(96px, 1fr)); top: 64px; }
  .type-cards { grid-template-columns: 1fr; }
  .https-current, .backup-item { align-items: flex-start; flex-direction: column; }
  .summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .feature-grid { grid-template-columns: 1fr; }
  .config-editor { min-height: 320px; }
  .log-block header { align-items: flex-start; flex-direction: column; }
}
</style>
