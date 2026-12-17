<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../components/Modal.vue';
import StateView from '../components/StateView.vue';
import { api } from '../api/client';
import { useUiStore } from '../stores/ui';
import { useSessionStore } from '../stores/session';
import { useAutoRefresh } from '../composables/useAutoRefresh';

interface StoreRelease { version: string; tag?: string; body?: string; publishedAt?: string; prerelease?: boolean; asset?: { name: string; url: string; size: number } }
interface StoreApp {
  key: string; appName: string; upstreamAppName?: string; name: string; version: string; icon?: string; description?: string;
  tags?: string[]; category?: string; source?: string; sourceLabel?: string; sourceName?: string; installed?: boolean;
  canUpgrade?: boolean; newVersion?: string; download?: number; running?: boolean; openPath?: string;
  openPort?: string; repo?: string; sourceId?: string; asset?: { name: string; url: string; size: number };
  releases?: StoreRelease[]; releaseCount?: number; homepage?: string; publishAt?: string; arch?: string; servicePort?: string;
  sha256?: string; readmeUrl?: string; maintainer?: string; releaseNotes?: string;
}
interface StoreSource { id: string; repo: string; label?: string; ok?: boolean; error?: string; count?: number }
interface FnpackSource {
  id: string; name: string; url: string; type: string; priority: number; enabled: boolean; allowInternal: boolean;
  createdAt: string; updatedAt: string; lastSyncAt?: string; lastSyncStatus?: string; lastSyncError?: string | null;
  etag?: string | null; lastModified?: string | null; cacheSha256?: string | null; appCount?: number;
  cacheAvailable?: boolean; cacheFetchedAt?: string | null; skippedCount?: number;
}
interface FnpackPreview {
  source: FnpackSource;
  app: StoreApp;
  installed: boolean;
  currentVersion: string;
  willWrite: Record<string, string>;
  risks: string[];
  rollback: string;
  previewedAt: string;
}
interface FnpackInstallResult {
  action?: string;
  ms?: number;
  path?: string;
  readback?: { appName?: string; version?: string; status?: string; state?: string } | null;
}
interface StoreData { apps: StoreApp[]; sources: StoreSource[]; fnpackSources?: FnpackSource[]; categories: string[]; stats: Record<string, number>; generatedAt?: string }

const ui = useUiStore();
const session = useSessionStore();
const loading = ref(true);
const error = ref('');
const data = ref<StoreData | null>(null);
const query = ref('');
const tab = ref('全部');
const detailApp = ref<StoreApp | null>(null);
const detailDesc = ref('');
const detailLoading = ref(false);
const releaseIndex = ref(0);
const sourcesOpen = ref(false);
const sourceInput = ref('');
const sourceSaving = ref(false);
const manualOpen = ref(false);
const manualPath = ref('');
const manualFile = ref<File | null>(null);
const installing = ref(false);

const fnpackSources = ref<FnpackSource[]>([]);
const fnpackLoading = ref(false);
const fnpackError = ref('');
const sourceForm = ref({ name: '', url: '', type: 'fnpack', priority: 100, enabled: true, allowInternal: false });
const editingSourceId = ref('');
const fnpackSaving = ref(false);
const syncingSourceId = ref('');
const sourceRemovingId = ref('');
const deletingSourceId = ref('');
const togglingSourceId = ref('');
const sourceFilter = ref('all');
const onlyUninstalled = ref(false);
const onlyUpdatable = ref(false);
const fnpackPreview = ref<FnpackPreview | null>(null);
const fnpackPreviewLoading = ref(false);
const fnpackPreviewError = ref('');
const previewApp = ref<StoreApp | null>(null);
const installConfirmText = ref('');
const installingFnpack = ref(false);
const fnpackInstallError = ref('');
const fnpackInstallResult = ref<FnpackInstallResult | null>(null);

const tabs = computed(() => ['全部', '最新发布', '已安装', ...(data.value?.categories ?? []), 'GitHub 源', '源管理']);
const filteredApps = computed(() => {
  const q = query.value.trim().toLowerCase();
  let list = (data.value?.apps ?? []).filter((app) => `${app.name} ${app.appName} ${(app.tags ?? []).join(' ')}`.toLowerCase().includes(q));
  if (sourceFilter.value === 'official') list = list.filter((app) => app.source === 'official');
  else if (sourceFilter.value === 'github') list = list.filter((app) => app.source === 'github');
  else if (sourceFilter.value === 'fnpack') list = list.filter((app) => app.source === 'fnpack');
  if (onlyUninstalled.value) list = list.filter((app) => !app.installed);
  if (onlyUpdatable.value) list = list.filter((app) => app.canUpgrade);
  if (tab.value === '已安装') list = list.filter((app) => app.installed);
  else if (tab.value === 'GitHub 源') list = list.filter((app) => app.source === 'github');
  else if (tab.value === '最新发布') list = list.filter((app) => app.publishAt).sort((a, b) => String(b.publishAt ?? '').localeCompare(String(a.publishAt ?? '')));
  else if (tab.value !== '全部') list = list.filter((app) => app.category === tab.value);
  if (tab.value !== '最新发布') list.sort((a, b) => Number(b.installed ?? false) - Number(a.installed ?? false) || a.name.localeCompare(b.name, 'zh-CN'));
  return list;
});
const selectedRelease = computed<StoreRelease | null>(() => detailApp.value?.releases?.[releaseIndex.value] ?? null);

function iconUrl(app: StoreApp): string {
  if (!app.icon) return '';
  if (/^https?:/i.test(app.icon)) return `${import.meta.env.BASE_URL}api/v1/appstore/icon?src=${encodeURIComponent(app.icon)}`;
  return app.icon;
}
function openUrl(app: StoreApp): void {
  let url = `${window.location.origin}/app/${encodeURIComponent(app.appName)}`;
  if (app.openPath) url = app.openPath.startsWith('http') ? app.openPath : `${window.location.origin}${app.openPath}`;
  else if (app.openPort) url = `${window.location.protocol}//${window.location.hostname}:${app.openPort}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}
function humanBytes(n?: number): string {
  if (!n) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = n; let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}
async function loadFnpackSources(silent = false): Promise<void> {
  fnpackLoading.value = true;
  fnpackError.value = '';
  try {
    const result = await api<{ sources: FnpackSource[] }>('/api/v1/appstore/fnpack-sources');
    fnpackSources.value = result.sources;
  } catch (e) {
    fnpackError.value = e instanceof Error ? e.message : 'fnpack 源加载失败';
    if (!silent) ui.toast(fnpackError.value, 'bad');
  } finally {
    fnpackLoading.value = false;
  }
}
async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    data.value = await api<StoreData>('/api/v1/appstore/data');
    await loadFnpackSources(true);
  } catch (e) { error.value = e instanceof Error ? e.message : '应用商店加载失败'; }
  finally { loading.value = false; }
}
async function openDetail(app: StoreApp): Promise<void> {
  detailApp.value = app;
  detailDesc.value = app.description ?? '';
  releaseIndex.value = 0;
  detailLoading.value = true;
  try {
    if (app.source !== 'github' && app.source !== 'fnpack') {
      const detail = await api<{ desc?: string }>(`/api/v1/appstore/detail?appName=${encodeURIComponent(app.appName)}&version=${encodeURIComponent(app.version)}&sourceID=${encodeURIComponent(app.sourceId ?? '')}`);
      if (detail.desc) detailDesc.value = detail.desc;
    }
  } catch { /* 详情接口受 T5 授权影响时保留列表简介 */ }
  finally { detailLoading.value = false; }
}
async function openFnpackPreview(app: StoreApp): Promise<void> {
  previewApp.value = app;
  fnpackPreview.value = null;
  fnpackPreviewError.value = '';
  fnpackInstallError.value = '';
  fnpackInstallResult.value = null;
  installConfirmText.value = '';
  fnpackPreviewLoading.value = true;
  try {
    const appKey = app.upstreamAppName ?? app.appName;
    const preview = await api<FnpackPreview>('/api/v1/appstore/fnpack-install/preview', {
      method: 'POST',
      body: JSON.stringify({ sourceId: app.sourceId ?? '', appKey, version: app.version }),
    });
    fnpackPreview.value = preview;
  } catch (e) {
    fnpackPreviewError.value = e instanceof Error ? e.message : '安装预览失败';
    ui.toast(fnpackPreviewError.value, 'bad');
  } finally {
    fnpackPreviewLoading.value = false;
  }
}
function closeFnpackPreview(): void {
  fnpackPreview.value = null;
  fnpackPreviewLoading.value = false;
  fnpackPreviewError.value = '';
  fnpackInstallError.value = '';
  fnpackInstallResult.value = null;
  installConfirmText.value = '';
  previewApp.value = null;
}
async function runAction(app: StoreApp, action: string, release?: StoreRelease | null): Promise<void> {
  if (action === 'open') { openUrl(app); return; }
  if ((action === 'install' || action === 'update') && app.source === 'fnpack') { await openFnpackPreview(app); return; }
  const red = ['install', 'update', 'uninstall', 'install-fpk'].includes(action);
  const yellow = ['start', 'stop', 'restart'].includes(action);
  const verb: Record<string, string> = { install: '安装', update: '更新', uninstall: '卸载', start: '启动', stop: '停止', restart: '重启', 'install-fpk': '安装' };
  const confirmWord = red ? 'APPLY' : yellow ? 'YES' : '';
  const impact = red
    ? [
      `目标：${app.name} v${release?.version ?? app.version}（${app.sourceLabel || app.source || '应用商店'}）。`,
      action === 'uninstall'
        ? '将调用飞牛应用中心卸载应用入口与程序文件；应用数据是否保留以飞牛应用中心行为为准，不会自动删除备份或旧面板数据。'
        : action === 'update'
          ? '将下载并安装新版本，可能改变应用文件、配置和运行状态，过程中可能短暂中断服务。'
          : '将下载/调用官方安装器安装应用，可能写入应用目录、数据目录和服务配置。',
      '后端会校验管理员、CSRF、APPLY 确认词和动作权限；成功、失败与拒绝均写入审计。'
    ]
    : yellow
      ? ['运行状态会立即改变，应用或容器可能短暂中断。', '后端会校验管理员、CSRF 和 YES 确认词，操作结果写入审计。']
      : undefined;
  const ok = await ui.confirmAction({
    title: `确认${verb[action] ?? action}「${app.name}」？`,
    detail: red ? '该操作会改变应用文件或运行状态，过程中可能短暂停止服务；确认后结果写入审计。' : '该操作会立即改变应用运行状态。',
    tone: red ? 'danger' : 'warn',
    confirmLabel: red ? '确认 APPLY' : yellow ? '确认 YES' : '确认执行',
    impact,
    requireConfirmWord: red || yellow,
    confirmWord: confirmWord || undefined,
    confirmWordLabel: '确认词'
  });
  if (!ok) return;
  try {
    if (action === 'install' && app.source === 'github') {
      const asset = release?.asset ?? app.asset;
      await api('/api/v1/appstore/github-install', { method: 'POST', body: JSON.stringify({ repo: app.repo, assetUrl: asset?.url, assetName: asset?.name, confirm: 'APPLY' }) });
    } else {
      await api('/api/v1/appstore/action', { method: 'POST', body: JSON.stringify({ action, appName: app.appName, version: release?.version ?? app.version, sourceID: app.sourceId ?? '', confirm: red ? 'APPLY' : 'YES' }) });
    }
    ui.toast(`${app.name}：${verb[action] ?? action} 已提交`, 'ok');
    detailApp.value = null;
    await load();
  } catch (e) { ui.toast(e instanceof Error ? e.message : '操作失败', 'bad'); }
}
async function addSource(): Promise<void> {
  const repo = sourceInput.value.trim();
  if (!repo) return ui.toast('输入 owner/repo 或 GitHub 仓库地址', 'bad');
  sourceSaving.value = true;
  try {
    const result = await api<{ sources: StoreSource[] }>('/api/v1/appstore/sources', { method: 'POST', body: JSON.stringify({ repo }) });
    data.value = { ...(data.value as StoreData), sources: result.sources };
    sourceInput.value = '';
    ui.toast('GitHub 源已添加', 'ok');
    await load();
  } catch (e) { ui.toast(e instanceof Error ? e.message : '添加源失败', 'bad'); }
  finally { sourceSaving.value = false; }
}
async function removeSource(source: StoreSource): Promise<void> {
  sourceRemovingId.value = source.id;
  try {
    const ok = await ui.confirmAction({
      title: `移除 GitHub 源「${source.repo}」？`,
      detail: '仅删除 FnBox 内的 GitHub Release 源登记，不会卸载应用或删除已下载安装包。',
      tone: 'danger',
      confirmLabel: '确认移除',
      impact: [
        `目标源：${source.repo}（${source.count ?? 0} 个版本）。`,
        '该源提供的版本入口和后续更新检查会消失；已安装应用不受影响。',
        '后端校验管理员、CSRF 和源 ID，删除动作写入审计；失败不会假装成功。'
      ]
    });
    if (!ok) return;
    const result = await api<{ sources: StoreSource[] }>(`/api/v1/appstore/sources?id=${encodeURIComponent(source.id)}`, { method: 'DELETE' });
    if (data.value) data.value.sources = result.sources;
    ui.toast('源已移除', 'ok');
    await load();
  } catch (e) { ui.toast(e instanceof Error ? e.message : '移除源失败', 'bad'); }
  finally { sourceRemovingId.value = ''; }
}
function resetSourceForm(): void {
  editingSourceId.value = '';
  sourceForm.value = { name: '', url: '', type: 'fnpack', priority: 100, enabled: true, allowInternal: false };
}
function openSourceManager(): void {
  tab.value = '源管理';
  resetSourceForm();
  void loadFnpackSources();
}
function editFnpackSource(source: FnpackSource): void {
  editingSourceId.value = source.id;
  sourceForm.value = { name: source.name, url: source.url, type: source.type || 'fnpack', priority: source.priority, enabled: source.enabled, allowInternal: source.allowInternal };
}
async function saveFnpackSource(): Promise<void> {
  if (!sourceForm.value.name.trim() || !sourceForm.value.url.trim()) return ui.toast('填写源名称和 fnpack.json URL', 'bad');
  fnpackSaving.value = true;
  try {
    const payload = { ...sourceForm.value, priority: Number(sourceForm.value.priority) || 100 };
    const result = editingSourceId.value
      ? await api<{ sources: FnpackSource[] }>(`/api/v1/appstore/fnpack-sources/${encodeURIComponent(editingSourceId.value)}`, { method: 'PATCH', body: JSON.stringify(payload) })
      : await api<{ sources: FnpackSource[] }>('/api/v1/appstore/fnpack-sources', { method: 'POST', body: JSON.stringify(payload) });
    fnpackSources.value = result.sources;
    resetSourceForm();
    ui.toast('fnpack 源已保存', 'ok');
    await load();
  } catch (e) { ui.toast(e instanceof Error ? e.message : '保存源失败', 'bad'); }
  finally { fnpackSaving.value = false; }
}
async function syncFnpackSource(source: FnpackSource): Promise<void> {
  syncingSourceId.value = source.id;
  try {
    const result = await api<{ source: FnpackSource; apps: StoreApp[]; cached: boolean }>(`/api/v1/appstore/fnpack-sources/${encodeURIComponent(source.id)}/sync`, { method: 'POST' });
    await loadFnpackSources();
    ui.toast(`${source.name} 同步完成：${result.apps.length} 个应用${result.cached ? '（缓存）' : ''}`, 'ok');
    await load(true);
  } catch (e) { ui.toast(e instanceof Error ? e.message : '同步失败', 'bad'); }
  finally { syncingSourceId.value = ''; }
}
async function toggleFnpackSource(source: FnpackSource): Promise<void> {
  togglingSourceId.value = source.id;
  try {
    const result = await api<{ sources: FnpackSource[] }>(`/api/v1/appstore/fnpack-sources/${encodeURIComponent(source.id)}`, { method: 'PATCH', body: JSON.stringify({ enabled: !source.enabled }) });
    fnpackSources.value = result.sources;
    await load(true);
  } catch (e) { ui.toast(e instanceof Error ? e.message : '切换源失败', 'bad'); }
  finally { togglingSourceId.value = ''; }
}
async function deleteFnpackSource(source: FnpackSource): Promise<void> {
  deletingSourceId.value = source.id;
  try {
    const ok = await ui.confirmAction({
      title: `删除 fnpack 源「${source.name}」？`,
      detail: '仅删除源登记与本地索引缓存；已安装应用不会被卸载。',
      tone: 'danger',
      confirmLabel: '确认删除',
      impact: [
        `目标源：${source.name}（${source.url}）。`,
        '将删除 FnBox 保存的源配置和本地 fnpack 索引缓存；不会卸载已安装应用，也不会删除应用数据或备份。',
        '后端校验管理员、CSRF 和源 ID，删除动作写入审计；删除后可重新添加同一 fnpack.json 源。'
      ]
    });
    if (!ok) return;
    const result = await api<{ sources: FnpackSource[] }>(`/api/v1/appstore/fnpack-sources/${encodeURIComponent(source.id)}`, { method: 'DELETE' });
    fnpackSources.value = result.sources;
    ui.toast('fnpack 源已删除', 'ok');
    await load();
  } catch (e) { ui.toast(e instanceof Error ? e.message : '删除源失败', 'bad'); }
  finally { deletingSourceId.value = ''; }
}
async function confirmFnpackInstall(): Promise<void> {
  const preview = fnpackPreview.value;
  if (!preview) return;
  if (installConfirmText.value.trim() !== 'APPLY') {
    fnpackInstallError.value = '请输入准确的 APPLY 确认词后再执行安装。';
    return;
  }
  installingFnpack.value = true;
  fnpackInstallError.value = '';
  try {
    const result = await api<FnpackInstallResult>('/api/v1/appstore/fnpack-install/apply', {
      method: 'POST',
      body: JSON.stringify({
        sourceId: preview.source.id,
        appKey: preview.app.upstreamAppName ?? preview.app.appName,
        version: preview.app.version,
        confirm: 'APPLY',
      }),
    });
    fnpackInstallResult.value = result;
    ui.toast(`${preview.app.name} 安装命令已完成`, 'ok');
    detailApp.value = null;
    await load();
  } catch (e) {
    fnpackInstallError.value = e instanceof Error ? e.message : 'fnpack 安装失败';
    ui.toast(fnpackInstallError.value, 'bad');
  } finally { installingFnpack.value = false; }
}
async function uploadAndInstall(): Promise<void> {
  const existingPath = manualPath.value.trim();
  if (!existingPath && !manualFile.value) return ui.toast('选择 FPK 文件或填写 NAS 绝对路径', 'bad');
  const targetLabel = manualFile.value
    ? `${manualFile.value.name}（${humanBytes(manualFile.value.size)}）`
    : existingPath;
  const ok = await ui.confirmAction({
    title: '确认安装手动 FPK？',
    detail: `安装包：${targetLabel}。安装会调用飞牛应用中心，过程中可能短暂中断服务。`,
    tone: 'danger',
    confirmLabel: '确认 APPLY',
    impact: [
      manualFile.value ? '确认后才会上传 FPK 到应用数据临时目录；取消不会产生上传写操作。' : '将直接使用 NAS 上的 FPK 绝对路径，不会复制或移动原文件。',
      '安装/升级会改变应用文件、服务配置和运行状态，可能短暂中断服务。',
      '后端校验管理员、CSRF、APPLY 确认词和安装动作；成功、失败与拒绝均写入审计。',
      '不会自动卸载或删除其他应用，也不会删除旧面板数据。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词'
  });
  if (!ok) return;
  installing.value = true;
  try {
    let filePath = existingPath;
    if (manualFile.value) {
      const response = await fetch('/app/fnbox/api/v1/appstore/upload', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'x-fnbox-csrf': session.csrf, 'x-filename': manualFile.value.name, 'content-type': 'application/octet-stream' },
        body: manualFile.value
      });
      const payload = await response.json() as { ok?: boolean; data?: { path?: string }; error?: { message?: string } };
      if (!response.ok || !payload.ok || !payload.data?.path) throw new Error(payload.error?.message || '上传失败');
      filePath = payload.data.path;
    }
    await api('/api/v1/appstore/action', { method: 'POST', body: JSON.stringify({ action: 'install-fpk', appName: 'manual', path: filePath, confirm: 'APPLY' }) });
    ui.toast('安装任务已提交', 'ok');
    manualOpen.value = false;
    manualPath.value = ''; manualFile.value = null;
    await load();
  } catch (e) { ui.toast(e instanceof Error ? e.message : '手动安装失败', 'bad'); }
  finally { installing.value = false; }
}
useAutoRefresh(() => load(true), 60_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="store-page">
    <div class="card page-toolbar">
      <div>
        <h1>飞牛应用商店</h1>
        <p>官方应用、GitHub Release 源、fnpack.json 外部源与本地 FPK 安装；安装、更新、卸载均二次确认并写入审计。</p>
      </div>
      <div class="toolbar-actions">
        <button class="btn primary" @click="openSourceManager">源管理</button>
        <button class="btn ghost" @click="sourcesOpen = true">GitHub 源</button>
        <button class="btn primary" @click="manualOpen = true">手动安装</button>
      </div>
    </div>

    <section v-if="loading" class="card">
      <StateView variant="loading" title="正在加载应用商店" message="正在读取官方应用、GitHub 源与 fnpack 源。" />
    </section>
    <section v-else-if="error" class="card">
      <StateView variant="error" title="应用商店不可用" :message="error" @retry="load" />
    </section>

    <template v-else-if="data">
      <div v-if="tab !== '源管理'" class="stat-grid">
        <div class="card stat-card"><span>应用总数</span><b>{{ data.stats.total ?? data.apps.length }}</b></div>
        <div class="card stat-card"><span>已安装</span><b>{{ data.stats.installed ?? 0 }}</b></div>
        <div class="card stat-card"><span>可更新</span><b>{{ data.stats.updatable ?? 0 }}</b></div>
        <div class="card stat-card"><span>GitHub 版本</span><b>{{ data.stats.githubReleases ?? 0 }}</b></div>
        <div class="card stat-card"><span>fnpack 源应用</span><b>{{ data.stats.fnpack ?? 0 }}</b></div>
      </div>

      <div class="card store-controls">
        <div v-if="tab !== '源管理'" class="store-filter-row">
          <input v-model="query" class="store-search" type="search" placeholder="搜索应用名称、标签…" />
          <select v-model="sourceFilter" class="store-select" aria-label="按来源筛选">
            <option value="all">全部来源</option>
            <option value="official">飞牛官方</option>
            <option value="github">GitHub</option>
            <option value="fnpack">fnpack 源</option>
          </select>
          <label class="check"><input v-model="onlyUninstalled" type="checkbox" />仅未安装</label>
          <label class="check"><input v-model="onlyUpdatable" type="checkbox" />仅可更新</label>
        </div>
        <div class="store-tabs">
          <button v-for="item in tabs" :key="item" type="button" class="store-tab" :class="{ active: tab === item }" @click="tab = item">{{ item }}</button>
        </div>
      </div>

      <section v-if="tab === '源管理'" class="card source-manager-page">
        <div class="source-manager-head">
          <div>
            <h2>fnpack 源管理</h2>
            <p>添加第三方 FPK 仓库根目录的 fnpack.json；同步时校验结构、版本、下载协议与包摘要，失败自动降级读取本地缓存。</p>
          </div>
          <button class="btn ghost" @click="tab = '全部'">返回应用列表</button>
        </div>
        <div class="source-form-grid">
          <input v-model="sourceForm.name" placeholder="源名称" />
          <input v-model="sourceForm.url" placeholder="https://example.com/fnpack.json" />
          <input v-model="sourceForm.type" placeholder="类型" readonly aria-label="源类型" />
          <input v-model.number="sourceForm.priority" type="number" min="0" max="999" placeholder="优先级" />
          <label class="check"><input v-model="sourceForm.enabled" type="checkbox" />启用</label>
          <label class="check"><input v-model="sourceForm.allowInternal" type="checkbox" />允许内网</label>
          <button class="btn primary" :disabled="fnpackSaving" @click="saveFnpackSource">{{ fnpackSaving ? '保存中…' : editingSourceId ? '保存修改' : '添加源' }}</button>
          <button v-if="editingSourceId" class="btn ghost" @click="resetSourceForm">取消编辑</button>
        </div>
        <StateView
          v-if="fnpackLoading && !fnpackSources.length"
          variant="loading"
          title="正在加载 fnpack 源"
          message="正在读取本地源登记与最近同步状态。"
        />
        <StateView
          v-else-if="fnpackError && !fnpackSources.length"
          variant="error"
          title="fnpack 源加载失败"
          :message="fnpackError"
          @retry="loadFnpackSources"
        />
        <template v-else>
          <div class="source-list">
            <div v-for="source in fnpackSources" :key="source.id" class="source-row fnpack-source-row">
              <div class="source-main">
                <b>{{ source.name }}</b>
                <small class="break-all">{{ source.url }}</small>
                <small>类型 {{ source.type || 'fnpack' }} · 优先级 {{ source.priority }} · {{ source.appCount ?? 0 }} 个应用 · {{ source.lastSyncAt ? new Date(source.lastSyncAt).toLocaleString() : '未同步' }} · {{ source.lastSyncStatus === 'cached' ? '缓存数据' : source.lastSyncStatus === 'failed' ? '同步失败' : source.lastSyncStatus === 'success' ? '已同步' : '未同步' }}</small>
                <small v-if="source.lastSyncError" class="bad-text">{{ source.lastSyncError }}</small>
                <small v-if="source.cacheFetchedAt">缓存时间：{{ new Date(source.cacheFetchedAt).toLocaleString() }}<span v-if="source.cacheSha256"> · sha256 {{ source.cacheSha256.slice(0, 12) }}</span></small>
              </div>
              <div class="source-actions">
                <button class="btn mini primary" :disabled="fnpackLoading || syncingSourceId === source.id" @click="syncFnpackSource(source)">{{ syncingSourceId === source.id ? '同步中…' : '同步' }}</button>
                <button class="btn mini" :disabled="fnpackLoading" @click="editFnpackSource(source)">编辑</button>
                <button class="btn mini" :disabled="fnpackLoading || togglingSourceId === source.id" @click="toggleFnpackSource(source)">{{ togglingSourceId === source.id ? '切换中…' : source.enabled ? '停用' : '启用' }}</button>
                <button class="btn mini danger" :disabled="fnpackLoading || deletingSourceId === source.id" @click="deleteFnpackSource(source)">{{ deletingSourceId === source.id ? '删除中…' : '删除' }}</button>
              </div>
            </div>
          </div>
          <StateView
            v-if="!fnpackSources.length"
            variant="empty"
            title="还没有 fnpack 源"
            message="添加第三方 FPK 仓库根目录的 fnpack.json；同步只读取源清单和安装预览，不会直接安装。"
          />
        </template>
      </section>

      <template v-else>
        <div class="store-grid">
          <article v-for="app in filteredApps" :key="app.key" class="card store-card" @click="openDetail(app)">
            <div class="store-card-head">
              <div class="store-icon" :class="{ letter: !iconUrl(app) }">
                <img v-if="iconUrl(app)" :src="iconUrl(app)" :alt="app.name" loading="lazy" />
                <span v-else>{{ app.name.slice(0, 1).toUpperCase() }}</span>
              </div>
              <div class="store-title">
                <b>{{ app.name }}</b>
                <small>{{ app.category || '应用' }} · v{{ app.version || '—' }}</small>
              </div>
              <span class="store-source" :class="app.source">{{ app.source === 'official' ? '官方' : app.source === 'github' ? 'GitHub' : app.source === 'fnpack' ? 'fnpack' : '第三方' }}</span>
            </div>
            <p class="store-desc">{{ app.description || '暂无简介。' }}</p>
            <div class="store-meta">
              <span v-if="app.installed" class="state-pill ok">已安装</span>
              <span v-if="app.running" class="state-pill ok">运行中</span>
              <span v-if="app.canUpgrade" class="state-pill warn">可更新</span>
              <span v-if="app.download">{{ humanBytes(app.download) }}</span>
            </div>
            <div class="store-actions" @click.stop>
              <button v-if="app.installed && app.running" class="btn mini primary" @click="runAction(app, 'open')">打开</button>
              <button v-if="app.installed && app.running" class="btn mini" @click="runAction(app, 'stop')">停止</button>
              <button v-if="app.installed && app.running" class="btn mini" @click="runAction(app, 'restart')">重启</button>
              <button v-if="app.installed && !app.running" class="btn mini primary" @click="runAction(app, 'start')">启动</button>
              <button v-if="app.canUpgrade" class="btn mini primary" @click="runAction(app, 'update')">更新</button>
              <button v-if="app.installed" class="btn mini danger" @click="runAction(app, 'uninstall')">卸载</button>
              <button v-if="!app.installed" class="btn mini primary" @click="runAction(app, 'install')">安装</button>
              <button class="btn mini ghost" @click="openDetail(app)">详情</button>
            </div>
          </article>
        </div>
        <StateView
          v-if="!filteredApps.length"
          variant="empty"
          title="没有匹配应用"
          message="可更换关键词、来源、分类，或添加 fnpack/GitHub 源。"
        />
      </template>
    </template>

    <Modal :open="Boolean(detailApp)" :title="detailApp?.name ?? '应用详情'" width="720px" @close="detailApp = null">
      <div v-if="detailApp" class="detail-wrap">
        <div class="detail-head">
          <div class="store-icon large" :class="{ letter: !iconUrl(detailApp) }">
            <img v-if="iconUrl(detailApp)" :src="iconUrl(detailApp)" :alt="detailApp.name" />
            <span v-else>{{ detailApp.name.slice(0, 1).toUpperCase() }}</span>
          </div>
          <div>
            <h3>{{ detailApp.name }}</h3>
            <p>{{ detailApp.category }} · {{ detailApp.sourceLabel || detailApp.sourceName || (detailApp.source === 'fnpack' ? 'fnpack 源' : '') }} · v{{ detailApp.version }}</p>
          </div>
        </div>
        <div v-if="detailApp.source === 'fnpack'" class="fnpack-detail">
          <p><b>来源：</b>{{ detailApp.sourceLabel || detailApp.sourceName || detailApp.sourceId }}</p>
          <p><b>架构：</b>{{ detailApp.arch || '—' }} · <b>大小：</b>{{ humanBytes(detailApp.download) }} · <b>端口：</b>{{ detailApp.servicePort || '由应用中心登记' }}</p>
          <p v-if="detailApp.sha256" class="break-all"><b>SHA256：</b>{{ detailApp.sha256 }}</p>
          <a v-if="detailApp.homepage" :href="detailApp.homepage" target="_blank" rel="noopener noreferrer" class="btn mini ghost">上游仓库</a>
        </div>
        <div v-if="detailApp.releases?.length" class="release-picker">
          <label>发布版本
            <select v-model.number="releaseIndex">
              <option v-for="(release, index) in detailApp.releases" :key="release.tag || index" :value="index">v{{ release.version }}{{ release.prerelease ? ' · Pre' : '' }}{{ release.publishedAt ? ` · ${release.publishedAt.slice(0, 10)}` : '' }}</option>
            </select>
          </label>
        </div>
        <div class="prose detail-desc">{{ detailLoading ? '正在读取官方详情…' : selectedRelease?.body || detailDesc || detailApp.description || '暂无简介。' }}</div>
        <div class="modal-actions">
          <button v-if="detailApp.installed && detailApp.running" class="btn" @click="runAction(detailApp, 'stop')">停止</button>
          <button v-if="detailApp.installed && !detailApp.running" class="btn primary" @click="runAction(detailApp, 'start')">启动</button>
          <button v-if="detailApp.canUpgrade" class="btn primary" @click="runAction(detailApp, 'update', selectedRelease)">更新</button>
          <button v-if="detailApp.installed" class="btn danger" @click="runAction(detailApp, 'uninstall')">卸载</button>
          <button v-if="!detailApp.installed" class="btn primary" @click="runAction(detailApp, 'install', selectedRelease)">安装</button>
          <a v-if="detailApp.homepage && detailApp.source !== 'fnpack'" :href="detailApp.homepage" target="_blank" rel="noopener noreferrer" class="btn ghost">GitHub 仓库</a>
        </div>
      </div>
    </Modal>

    <Modal :open="Boolean(fnpackPreview) || fnpackPreviewLoading || Boolean(fnpackPreviewError)" title="fnpack 安装预览" width="760px" @close="closeFnpackPreview">
      <div v-if="fnpackPreviewLoading" class="preview-wrap">
        <StateView variant="loading" title="正在生成安装预览" message="正在读取 fnpack 源、版本、下载地址、风险与回滚信息。" />
      </div>
      <div v-else-if="fnpackPreviewError" class="preview-wrap">
        <StateView variant="error" title="安装预览失败" :message="fnpackPreviewError" @retry="previewApp && openFnpackPreview(previewApp)" />
      </div>
      <div v-else-if="fnpackPreview" class="preview-wrap">
        <div v-if="fnpackInstallResult" class="preview-success" role="status" aria-live="polite">
          <b>安装执行完成</b>
          <p v-if="fnpackInstallResult.readback">后端已读回：{{ fnpackInstallResult.readback.appName || fnpackPreview.app.name }} {{ fnpackInstallResult.readback.version || '' }}（{{ fnpackInstallResult.readback.status || fnpackInstallResult.readback.state || '状态待应用中心刷新' }}）。</p>
          <p v-else>安装命令已成功返回，但应用列表读回暂不可用；请关闭弹窗后刷新应用列表核对版本与运行状态。</p>
          <p class="muted" v-if="fnpackInstallResult.ms">执行耗时 {{ fnpackInstallResult.ms }} ms；安装路径：{{ fnpackInstallResult.path || '由官方安装器管理' }}。</p>
          <button class="btn primary" type="button" @click="closeFnpackPreview">完成</button>
        </div>
        <template v-else>
          <h3>{{ fnpackPreview.app.name }} v{{ fnpackPreview.app.version }}</h3>
          <dl class="preview-grid">
            <dt>来源</dt><dd>{{ fnpackPreview.source.name }} · <span class="break-all">{{ fnpackPreview.source.url }}</span></dd>
            <dt>架构 / 大小</dt><dd>{{ fnpackPreview.app.arch || '—' }} · {{ humanBytes(fnpackPreview.app.size) }}</dd>
            <dt>当前状态</dt><dd>{{ fnpackPreview.installed ? `已安装 ${fnpackPreview.currentVersion || ''}` : '未安装' }}</dd>
            <dt>声明端口</dt><dd>{{ fnpackPreview.willWrite.servicePort }}</dd>
            <dt>应用目录</dt><dd class="break-all">{{ fnpackPreview.willWrite.appDir }}</dd>
            <dt>数据目录</dt><dd class="break-all">{{ fnpackPreview.willWrite.dataDir }}</dd>
            <dt>下载地址</dt><dd class="break-all">{{ fnpackPreview.willWrite.downloadUrl }}</dd>
            <dt>SHA256</dt><dd class="break-all">{{ fnpackPreview.app.sha256 || '源未提供' }}</dd>
          </dl>
          <div class="preview-risks">
            <b>影响与风险</b>
            <ul><li v-for="risk in fnpackPreview.risks" :key="risk">{{ risk }}</li></ul>
          </div>
          <p class="muted">回滚方式：{{ fnpackPreview.rollback }}</p>
          <label class="form-field"><span>输入 APPLY 确认</span><input v-model="installConfirmText" placeholder="APPLY" autocomplete="off" /></label>
          <StateView v-if="fnpackInstallError" variant="error" compact :message="fnpackInstallError" />
          <div class="modal-actions">
            <button class="btn ghost" :disabled="installingFnpack" @click="closeFnpackPreview">取消</button>
            <button class="btn danger" :disabled="installingFnpack || installConfirmText !== 'APPLY'" @click="confirmFnpackInstall">{{ installingFnpack ? '安装中…' : '确认安装' }}</button>
          </div>
        </template>
      </div>
    </Modal>

    <Modal :open="sourcesOpen" title="GitHub 仓库源" width="620px" @close="sourcesOpen = false">
      <p class="form-desc">添加公开 GitHub 仓库，读取 Release 中的 .fpk 资产；安装时下载到 NAS 后调用飞牛应用中心。</p>
      <div class="source-add">
        <input v-model="sourceInput" placeholder="owner/repo 或 https://github.com/owner/repo" @keydown.enter="addSource" />
        <button class="btn primary" :disabled="sourceSaving" @click="addSource">{{ sourceSaving ? '添加中…' : '添加' }}</button>
      </div>
      <div class="source-list">
        <div v-for="source in data?.sources ?? []" :key="source.id" class="source-row">
          <div><b>{{ source.repo }}</b><small>{{ source.count ?? 0 }} 个版本 · {{ source.ok ? '可访问' : source.error || '读取失败' }}</small></div>
          <button class="btn mini danger" :disabled="sourceRemovingId === source.id" @click="removeSource(source)">{{ sourceRemovingId === source.id ? '移除中…' : '删除' }}</button>
        </div>
        <StateView
          v-if="!(data?.sources ?? []).length"
          variant="empty"
          compact
          title="还没有 GitHub 源"
          message="添加公开 GitHub 仓库后，可读取 Release 中的 .fpk 资产。"
        />
      </div>
    </Modal>

    <Modal :open="manualOpen" title="手动安装 FPK" width="560px" @close="manualOpen = false">
      <p class="form-desc">上传本机 .fpk，或填写 NAS 上已有 .fpk 的绝对路径。安装会调用官方 app install-fpk。</p>
      <label class="form-field"><span>安装包</span><input type="file" accept=".fpk" @change="manualFile = ($event.target as HTMLInputElement).files?.[0] ?? null" /></label>
      <label class="form-field"><span>NAS 绝对路径（可选）</span><input v-model="manualPath" placeholder="/vol1/@appdata/fnbox/upload/app.fpk" /></label>
      <div class="modal-actions">
        <button class="btn ghost" @click="manualOpen = false">取消</button>
        <button class="btn primary" :disabled="installing" @click="uploadAndInstall">{{ installing ? '安装中…' : '上传并安装' }}</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.store-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.stat-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 7px; padding: 16px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; }
.store-controls { display: grid; gap: 12px; padding: 14px; }
.store-filter-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.store-search { flex: 1 1 240px; width: 100%; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--text); padding: 11px 13px; }
.store-select { border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 10px 11px; }
.check { display: inline-flex; gap: 6px; align-items: center; color: var(--muted); font-size: 13px; white-space: nowrap; }
.store-tabs { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 2px; }
.store-tab { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 999px; padding: 7px 13px; white-space: nowrap; cursor: pointer; }
.store-tab.active { color: var(--accent-contrast); background: var(--accent); border-color: var(--accent); }
.store-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
.store-card { padding: 16px; cursor: pointer; transition: transform .18s var(--ease-out), border-color .18s, box-shadow .18s; }
.store-card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 38%, var(--line)); box-shadow: var(--shadow); }
.store-card-head { display: flex; gap: 12px; align-items: center; }
.store-icon { width: 46px; height: 46px; border-radius: 13px; overflow: hidden; display: grid; place-items: center; background: var(--accent-soft); flex: 0 0 auto; }
.store-icon img { width: 100%; height: 100%; object-fit: cover; }
.store-icon.letter span { font-weight: 800; color: var(--accent); font-size: 20px; }
.store-icon.large { width: 64px; height: 64px; border-radius: 17px; }
.store-title { min-width: 0; flex: 1; }
.store-title b { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.store-title small { color: var(--muted); font-size: 12px; }
.store-source { font-size: 11px; border-radius: 999px; padding: 4px 8px; background: var(--panel-soft); color: var(--muted); border: 1px solid var(--line); }
.store-source.official { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 35%, var(--line)); }
.store-source.github { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 35%, var(--line)); }
.store-source.fnpack { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 35%, var(--line)); }
.store-desc { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; color: var(--text-soft); font-size: 13px; line-height: 1.6; min-height: 62px; }
.store-meta { display: flex; gap: 7px; align-items: center; flex-wrap: wrap; color: var(--muted); font-size: 12px; margin: 8px 0 12px; }
.store-actions { display: flex; gap: 7px; flex-wrap: wrap; }
.empty-card, .loading-card, .error-card { padding: 24px; color: var(--muted); }
.error-card b { color: var(--bad); }
.detail-head { display: flex; gap: 14px; align-items: center; margin-bottom: 14px; }
.detail-head h3 { margin: 0 0 5px; }
.detail-head p { margin: 0; color: var(--muted); font-size: 13px; }
.fnpack-detail { display: grid; gap: 6px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); margin-bottom: 12px; font-size: 13px; }
.fnpack-detail p { margin: 0; }
.release-picker { margin-bottom: 12px; }
.release-picker label { display: grid; gap: 7px; font-size: 13px; }
.release-picker select, .source-add input, .form-field input { width: 100%; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 10px 11px; }
.detail-desc { max-height: 34vh; overflow: auto; white-space: pre-wrap; line-height: 1.7; }
.source-add { display: flex; gap: 9px; margin-bottom: 14px; }
.source-list { display: grid; gap: 10px; }
.source-row { display: flex; justify-content: space-between; gap: 12px; align-items: center; padding: 12px; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); }
.fnpack-source-row { align-items: flex-start; }
.source-main { min-width: 0; display: grid; gap: 4px; }
.source-main small { display: block; color: var(--muted); margin-top: 2px; }
.source-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; flex: 0 0 auto; }
.source-form-grid { display: grid; grid-template-columns: 1fr 2fr 110px auto auto auto; gap: 9px; align-items: center; margin-bottom: 14px; }
.source-form-grid input { width: 100%; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 10px 11px; }
.source-manager-page { padding: 18px; }
.source-manager-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 14px; }
.source-manager-head h2 { margin: 0 0 6px; font-size: 18px; letter-spacing: -.01em; }
.source-manager-head p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.6; }
.form-field { margin-bottom: 13px; font-size: 13px; }
.form-desc { color: var(--muted); line-height: 1.6; }
.preview-grid { display: grid; grid-template-columns: 110px 1fr; gap: 8px 12px; margin: 12px 0; }
.preview-grid dt { color: var(--muted); font-size: 12px; }
.preview-grid dd { margin: 0; font-size: 13px; }
.preview-risks { background: var(--panel-soft); border: 1px solid var(--line); border-radius: 12px; padding: 12px; margin: 10px 0; }
.preview-risks ul { margin: 8px 0 0; padding-left: 18px; display: grid; gap: 5px; }
.preview-success { display: grid; gap: 10px; padding: 16px; border: 1px solid color-mix(in srgb, var(--ok) 35%, var(--line)); background: color-mix(in srgb, var(--ok-soft) 72%, var(--panel)); border-radius: 14px; }
.preview-success b { color: var(--ok); font-size: 16px; }
.preview-success p { margin: 0; color: var(--text-soft); font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.preview-success .btn { justify-self: start; min-height: 44px; }
.bad-text { color: var(--bad); }
.break-all { word-break: break-all; }
.skeleton-line { height: 14px; border-radius: 8px; margin: 12px 0; background: linear-gradient(90deg, var(--panel-soft), var(--line), var(--panel-soft)); background-size: 200% 100%; animation: shimmer 1.4s infinite; }
.skeleton-line.title { width: 42%; height: 24px; }
@keyframes shimmer { to { background-position: -200% 0; } }
@media (max-width: 980px) { .stat-grid { grid-template-columns: repeat(2, 1fr); } .source-form-grid { grid-template-columns: 1fr 1fr; } }
@media (max-width: 760px) {
  .stat-grid { grid-template-columns: repeat(2, 1fr); }
  .store-grid { grid-template-columns: 1fr; }
  .source-add { flex-direction: column; }
  .source-form-grid { grid-template-columns: 1fr; }
  .source-manager-head { flex-direction: column; }
  .source-row { flex-direction: column; align-items: stretch; }
  .source-actions { justify-content: flex-start; }
  .preview-grid { grid-template-columns: 92px 1fr; }
}
</style>
