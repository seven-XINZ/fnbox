<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../components/Modal.vue';
import { api } from '../api/client';
import { useUiStore } from '../stores/ui';
import { useSessionStore } from '../stores/session';
import { useAutoRefresh } from '../composables/useAutoRefresh';

interface StoreRelease { version: string; tag?: string; body?: string; publishedAt?: string; prerelease?: boolean; asset?: { name: string; url: string; size: number } }
interface StoreApp {
  key: string; appName: string; name: string; version: string; icon?: string; description?: string;
  tags?: string[]; category?: string; source?: string; sourceLabel?: string; installed?: boolean;
  canUpgrade?: boolean; newVersion?: string; download?: number; running?: boolean; openPath?: string;
  openPort?: string; repo?: string; sourceId?: string; asset?: { name: string; url: string; size: number };
  releases?: StoreRelease[]; releaseCount?: number; homepage?: string;
}
interface StoreSource { id: string; repo: string; label?: string; ok?: boolean; error?: string; count?: number }
interface StoreData { apps: StoreApp[]; sources: StoreSource[]; categories: string[]; stats: Record<string, number>; generatedAt?: string }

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

const tabs = computed(() => ['全部', '最新发布', '已安装', ...(data.value?.categories ?? []), 'GitHub 源']);
const filteredApps = computed(() => {
  const q = query.value.trim().toLowerCase();
  let list = (data.value?.apps ?? []).filter((app) => `${app.name} ${app.appName} ${(app.tags ?? []).join(' ')}`.toLowerCase().includes(q));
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
async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try { data.value = await api<StoreData>('/api/v1/appstore/data'); }
  catch (e) { error.value = e instanceof Error ? e.message : '应用商店加载失败'; }
  finally { loading.value = false; }
}
async function openDetail(app: StoreApp): Promise<void> {
  detailApp.value = app;
  detailDesc.value = app.description ?? '';
  releaseIndex.value = 0;
  detailLoading.value = true;
  try {
    if (app.source !== 'github') {
      const detail = await api<{ desc?: string }>(`/api/v1/appstore/detail?appName=${encodeURIComponent(app.appName)}&version=${encodeURIComponent(app.version)}&sourceID=${encodeURIComponent(app.sourceId ?? '')}`);
      if (detail.desc) detailDesc.value = detail.desc;
    }
  } catch { /* 详情接口受 T5 授权影响时保留列表简介 */ }
  finally { detailLoading.value = false; }
}
async function runAction(app: StoreApp, action: string, release?: StoreRelease | null): Promise<void> {
  if (action === 'open') { openUrl(app); return; }
  const red = ['install', 'update', 'uninstall', 'install-fpk'].includes(action);
  const verb: Record<string, string> = { install: '安装', update: '更新', uninstall: '卸载', start: '启动', stop: '停止', restart: '重启', 'install-fpk': '安装' };
  const ok = await ui.confirmAction({
    title: `确认${verb[action] ?? action}「${app.name}」？`,
    detail: red ? '该操作会改变应用文件或运行状态，过程中可能短暂停止服务；确认后结果写入审计。' : '该操作会立即改变应用运行状态。',
    tone: red ? 'danger' : 'warn',
    confirmLabel: red ? '确认 APPLY' : '确认执行'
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
  const ok = await ui.confirmAction({ title: `移除 GitHub 源「${source.repo}」？`, detail: '已安装应用不受影响；该源提供的版本入口会消失。', tone: 'danger' });
  if (!ok) return;
  try {
    const result = await api<{ sources: StoreSource[] }>(`/api/v1/appstore/sources?id=${encodeURIComponent(source.id)}`, { method: 'DELETE' });
    if (data.value) data.value.sources = result.sources;
    ui.toast('源已移除', 'ok');
    await load();
  } catch (e) { ui.toast(e instanceof Error ? e.message : '移除源失败', 'bad'); }
}
async function uploadAndInstall(): Promise<void> {
  let filePath = manualPath.value.trim();
  if (!filePath && !manualFile.value) return ui.toast('选择 FPK 文件或填写 NAS 绝对路径', 'bad');
  installing.value = true;
  try {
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
    const ok = await ui.confirmAction({ title: '确认安装手动 FPK？', detail: `安装包：${filePath}。安装会调用飞牛应用中心，过程中可能短暂中断服务。`, tone: 'danger', confirmLabel: '确认 APPLY' });
    if (!ok) return;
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
        <p>官方应用、GitHub Release 源与本地 FPK 安装；安装、更新、卸载均二次确认并写入审计。</p>
      </div>
      <div class="toolbar-actions">
        <button class="btn ghost" @click="sourcesOpen = true">GitHub 源</button>
        <button class="btn primary" @click="manualOpen = true">手动安装</button>
      </div>
    </div>

    <div v-if="loading" class="card loading-card"><div class="skeleton-line title"></div><div class="skeleton-line"></div><div class="skeleton-line"></div></div>
    <div v-else-if="error" class="card error-card"><b>应用商店不可用</b><p>{{ error }}</p><button class="btn primary" @click="load">重新加载</button></div>

    <template v-else-if="data">
      <div class="stat-grid">
        <div class="card stat-card"><span>应用总数</span><b>{{ data.stats.total ?? data.apps.length }}</b></div>
        <div class="card stat-card"><span>已安装</span><b>{{ data.stats.installed ?? 0 }}</b></div>
        <div class="card stat-card"><span>可更新</span><b>{{ data.stats.updatable ?? 0 }}</b></div>
        <div class="card stat-card"><span>GitHub 版本</span><b>{{ data.stats.githubReleases ?? 0 }}</b></div>
      </div>

      <div class="card store-controls">
        <input v-model="query" class="store-search" type="search" placeholder="搜索应用名称、标签…" />
        <div class="store-tabs">
          <button v-for="item in tabs" :key="item" type="button" class="store-tab" :class="{ active: tab === item }" @click="tab = item">{{ item }}</button>
        </div>
      </div>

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
            <span class="store-source" :class="app.source">{{ app.source === 'official' ? '官方' : app.source === 'github' ? 'GitHub' : '第三方' }}</span>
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
      <div v-if="!filteredApps.length" class="card empty-card">没有匹配应用；可更换关键词、分类或添加 GitHub 源。</div>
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
            <p>{{ detailApp.category }} · {{ detailApp.sourceLabel }} · v{{ detailApp.version }}</p>
          </div>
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
          <a v-if="detailApp.homepage" :href="detailApp.homepage" target="_blank" rel="noopener noreferrer" class="btn ghost">GitHub 仓库</a>
        </div>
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
          <button class="btn mini danger" @click="removeSource(source)">删除</button>
        </div>
        <div v-if="!(data?.sources ?? []).length" class="empty-row">还没有 GitHub 源。</div>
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
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 7px; padding: 16px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; }
.store-controls { display: grid; gap: 12px; padding: 14px; }
.store-search { width: 100%; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--text); padding: 11px 13px; }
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
.store-desc { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; color: var(--text-soft); font-size: 13px; line-height: 1.6; min-height: 62px; }
.store-meta { display: flex; gap: 7px; align-items: center; flex-wrap: wrap; color: var(--muted); font-size: 12px; margin: 8px 0 12px; }
.store-actions { display: flex; gap: 7px; flex-wrap: wrap; }
.empty-card, .loading-card, .error-card { padding: 24px; color: var(--muted); }
.error-card b { color: var(--bad); }
.detail-head { display: flex; gap: 14px; align-items: center; margin-bottom: 14px; }
.detail-head h3 { margin: 0 0 5px; }
.detail-head p { margin: 0; color: var(--muted); font-size: 13px; }
.release-picker { margin-bottom: 12px; }
.release-picker label { display: grid; gap: 7px; font-size: 13px; }
.release-picker select, .source-add input, .form-field input { width: 100%; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 10px 11px; }
.detail-desc { max-height: 34vh; overflow: auto; white-space: pre-wrap; line-height: 1.7; }
.modal-actions { display: flex; justify-content: flex-end; gap: 9px; flex-wrap: wrap; margin-top: 16px; }
.source-add { display: flex; gap: 9px; margin-bottom: 14px; }
.source-list { display: grid; gap: 10px; }
.source-row { display: flex; justify-content: space-between; gap: 12px; align-items: center; padding: 12px; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); }
.source-row small { display: block; color: var(--muted); margin-top: 4px; }
.form-field { display: grid; gap: 7px; margin-bottom: 13px; font-size: 13px; }
.form-desc { color: var(--muted); line-height: 1.6; }
.skeleton-line { height: 14px; border-radius: 8px; margin: 12px 0; background: linear-gradient(90deg, var(--panel-soft), var(--line), var(--panel-soft)); background-size: 200% 100%; animation: shimmer 1.4s infinite; }
.skeleton-line.title { width: 42%; height: 24px; }
@keyframes shimmer { to { background-position: -200% 0; } }
@media (max-width: 760px) { .stat-grid { grid-template-columns: repeat(2, 1fr); } .store-grid { grid-template-columns: 1fr; } .source-add { flex-direction: column; } }
</style>
