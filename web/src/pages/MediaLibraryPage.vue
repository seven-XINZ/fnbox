<script setup lang="ts">
import { computed, ref } from 'vue';
import Modal from '../components/Modal.vue';
import { useUiStore } from '../stores/ui';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import { useSecretReveal } from '../composables/useSecretReveal';
import { useClipboard } from '../composables/useClipboard';
import CopyButton from '../components/CopyButton.vue';
import {
  applyMediaPlan,
  createMediaPlan,
  fetchMediaStackGuides,
  fetchMediaStackInspection,
  fetchMediaStatus,
  listMediaPlans,
  previewMediaCompose,
  revealMediaApiKey,
  saveMediaConfig,
  scanMediaLibrary,
  type MediaImageOption,
  type MediaLibraryConfig,
  type MediaLibrarySnapshot,
  type MediaPlan,
  type MediaScanResult,
  type MediaServiceKind,
  type MediaStackGuide,
  type MediaStackInspection,
  type MediaComposePreview,
} from '../api/media-library';

const ui = useUiStore();
const tab = ref<'overview' | 'inspection' | 'paths' | 'services' | 'guides' | 'compose' | 'plans'>('overview');
const loading = ref(false);
const error = ref('');
const status = ref<MediaLibrarySnapshot | null>(null);
const guides = ref<MediaStackGuide[]>([]);
const inspection = ref<MediaStackInspection | null>(null);
const activeGuideId = ref<string>('moviepilot');
const plans = ref<MediaPlan[]>([]);
const scanResult = ref<MediaScanResult | null>(null);
const composePreview = ref<MediaComposePreview | null>(null);
const selectedServices = ref<MediaServiceKind[]>([]);
const apiKeys = ref<Record<string, string>>({});
const visibleApiKeys = ref<Record<string, boolean>>({});
const secretReveal = useSecretReveal({
  ttlSec: 30,
  onExpire: (kind) => {
    if (!kind) return;
    visibleApiKeys.value[kind] = false;
    apiKeys.value[kind] = '';
  },
});
const { copyText } = useClipboard();
const revealingKey = ref('');
const busy = ref('');
const pendingPlan = ref<MediaPlan | null>(null);
const confirmText = ref('');

interface ServiceFormRow {
  kind: MediaServiceKind;
  label: string;
  enabled: boolean;
  image: string;
  hostPort: number;
  containerPort: number;
  baseUrl: string;
  volumePath: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  imageOptions: MediaImageOption[];
}

interface ConfigFormState {
  downloadRootsText: string;
  libraryRootsText: string;
  tempRootsText: string;
  composeProject: string;
  composeDir: string;
  timezone: string;
  puid: number;
  pgid: number;
  restartPolicy: MediaLibraryConfig['restartPolicy'];
  workflowHardlink: boolean;
  workflowCopyFallback: boolean;
  workflowOrganize: boolean;
  workflowRequireConfirm: boolean;
  services: ServiceFormRow[];
}

function emptyForm(): ConfigFormState {
  return {
    downloadRootsText: '', libraryRootsText: '', tempRootsText: '',
    composeProject: 'fnbox-media', composeDir: '', timezone: 'Asia/Shanghai',
    puid: 1000, pgid: 1000, restartPolicy: 'unless-stopped',
    workflowHardlink: true, workflowCopyFallback: false, workflowOrganize: false, workflowRequireConfirm: true,
    services: [],
  };
}

const form = ref<ConfigFormState>(emptyForm());
const hardlinkForm = ref({ sourceRoot: '', targetRoot: '', mode: 'hardlink' as 'hardlink' | 'copy', maxFiles: 1000 });

const serviceLabels: Record<MediaServiceKind, string> = {
  jellyfin: 'Jellyfin', emby: 'Emby', plex: 'Plex', qbittorrent: 'qBittorrent',
  transmission: 'Transmission', moviepilot: 'MoviePilot', sonarr: 'Sonarr', radarr: 'Radarr',
  prowlarr: 'Prowlarr', navidrome: 'Navidrome', audiobookshelf: 'Audiobookshelf',
};

function imageSourceLabel(source: MediaImageOption['source']): string {
  if (source === 'official') return '官方';
  if (source === 'linuxserver') return 'LinuxServer';
  return '社区';
}

function linesToText(values: string[]): string { return values.join('\n'); }
function textToLines(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean))];
}

function initForm(config: MediaLibraryConfig): void {
  const catalogByKind = new Map((config.catalog ?? []).map((item) => [item.kind, item]));
  form.value = {
    downloadRootsText: linesToText(config.downloadRoots),
    libraryRootsText: linesToText(config.libraryRoots),
    tempRootsText: linesToText(config.tempRoots),
    composeProject: config.composeProject,
    composeDir: config.composeDir,
    timezone: config.timezone,
    puid: config.puid,
    pgid: config.pgid,
    restartPolicy: config.restartPolicy,
    workflowHardlink: config.workflow.hardlink,
    workflowCopyFallback: config.workflow.copyFallback,
    workflowOrganize: config.workflow.organize,
    workflowRequireConfirm: config.workflow.requireConfirm,
    services: (Object.entries(config.services) as Array<[MediaServiceKind, MediaLibraryConfig['services'][MediaServiceKind]]>)
      .map(([kind, service]) => ({
        kind,
        label: serviceLabels[kind],
        enabled: service.enabled,
        image: service.image,
        hostPort: service.hostPort,
        containerPort: service.containerPort,
        baseUrl: service.baseUrl,
        volumePath: service.volumePath,
        hasApiKey: service.hasApiKey ?? false,
        apiKeyMasked: service.apiKeyMasked ?? '',
        imageOptions: catalogByKind.get(kind)?.imageOptions ?? [],
      })),
  };
  selectedServices.value = form.value.services.filter((s) => s.enabled).map((s) => s.kind);
  secretReveal.stop();
  apiKeys.value = {};
  visibleApiKeys.value = {};
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    const [snapshot, planResult, guideResult, inspectionResult] = await Promise.all([
      fetchMediaStatus(),
      listMediaPlans(),
      fetchMediaStackGuides(),
      fetchMediaStackInspection(),
    ]);
    status.value = snapshot;
    plans.value = planResult.plans;
    guides.value = guideResult.guides;
    inspection.value = inspectionResult;
    if (!guides.value.some((guide) => guide.id === activeGuideId.value)) {
      activeGuideId.value = guides.value[0]?.id ?? 'moviepilot';
    }
    if (form.value.services.length === 0) initForm(snapshot.config);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '媒体库状态加载失败';
  } finally {
    loading.value = false;
  }
}

useAutoRefresh(() => load(true), 15_000, { immediate: true });

const mediaContainers = computed(() => status.value?.containers.filter((c) => c.media) ?? []);
const runningMedia = computed(() => mediaContainers.value.filter((c) => c.state === 'running').length);
const badChecks = computed(() => status.value?.checks.filter((c) => c.level === 'bad').length ?? 0);
const warnChecks = computed(() => status.value?.checks.filter((c) => c.level === 'warn').length ?? 0);
const pendingPlans = computed(() => plans.value.filter((p) => p.state === 'planned'));
const activeGuide = computed(() => guides.value.find((guide) => guide.id === activeGuideId.value) ?? guides.value[0] ?? null);

async function copyGuideCode(code: string): Promise<void> {
  await copyText(code, {
    scope: 'config',
    source: `media-guide:${activeGuide.value?.id ?? 'unknown'}`,
    successMessage: '配置片段已复制',
    failureMessage: '浏览器拒绝剪贴板访问，请手动选择代码复制',
  });
}

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function checkClass(level: string): string {
  return level === 'ok' ? 'ok' : level === 'warn' ? 'warn' : level === 'info' ? 'ok' : 'bad';
}

function linkStatusClass(status: string): string {
  return status === 'ok' ? 'ok' : status === 'warn' ? 'warn' : status === 'bad' ? 'bad' : 'warn';
}

function linkStatusLabel(status: string): string {
  if (status === 'ok') return '可达';
  if (status === 'warn') return '警告';
  if (status === 'bad') return '异常';
  return '未知';
}

function planStateClass(state: string): string {
  return state === 'applied' ? 'ok' : state === 'failed' ? 'bad' : 'warn';
}

async function toggleApiKey(row: ServiceFormRow): Promise<void> {
  if (visibleApiKeys.value[row.kind]) {
    secretReveal.stop();
    visibleApiKeys.value[row.kind] = false;
    apiKeys.value[row.kind] = '';
    return;
  }
  if (apiKeys.value[row.kind]) {
    visibleApiKeys.value[row.kind] = true;
    secretReveal.start(row.kind, 30);
    return;
  }
  if (!row.hasApiKey) {
    ui.toast('请先输入 API Key 并保存', 'bad');
    return;
  }
  revealingKey.value = row.kind;
  try {
    const result = await revealMediaApiKey(row.kind);
    apiKeys.value[row.kind] = result.apiKey;
    visibleApiKeys.value[row.kind] = true;
    secretReveal.start(row.kind, result.expiresInSec);
    ui.toast('已临时显示，倒计时结束、切页或窗口失焦后自动隐藏', 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : 'API Key 查看失败', 'bad');
  } finally {
    revealingKey.value = '';
  }
}

async function saveConfig(): Promise<void> {
  busy.value = 'config';
  try {
    const services = Object.fromEntries(form.value.services.map((row) => [row.kind, {
      enabled: row.enabled,
      image: row.image,
      hostPort: Number(row.hostPort),
      containerPort: Number(row.containerPort),
      baseUrl: row.baseUrl.trim(),
      volumePath: row.volumePath.trim(),
      ...(apiKeys.value[row.kind] ? { apiKey: apiKeys.value[row.kind] } : {}),
    }]));
    const payload = {
      downloadRoots: textToLines(form.value.downloadRootsText),
      libraryRoots: textToLines(form.value.libraryRootsText),
      tempRoots: textToLines(form.value.tempRootsText),
      composeProject: form.value.composeProject.trim(),
      composeDir: form.value.composeDir.trim(),
      timezone: form.value.timezone.trim(),
      puid: Number(form.value.puid),
      pgid: Number(form.value.pgid),
      restartPolicy: form.value.restartPolicy,
      workflow: {
        hardlink: form.value.workflowHardlink,
        copyFallback: form.value.workflowCopyFallback,
        organize: form.value.workflowOrganize,
        requireConfirm: form.value.workflowRequireConfirm,
      },
      services,
    };
    const result = await saveMediaConfig(payload);
    initForm(result.config);
    apiKeys.value = {};
    ui.toast('媒体库配置已保存', 'ok');
    await load(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '配置保存失败', 'bad');
  } finally {
    busy.value = '';
  }
}

async function runScan(): Promise<void> {
  busy.value = 'scan';
  try {
    const roots = textToLines(form.value.libraryRootsText);
    scanResult.value = await scanMediaLibrary({ roots, maxFiles: 2000, maxDepth: 6 });
    ui.toast(`扫描完成：${scanResult.value.mediaCount} 个媒体文件`, 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '媒体扫描失败', 'bad');
  } finally {
    busy.value = '';
  }
}

async function ensureDirectories(): Promise<void> {
  const paths = [
    ...textToLines(form.value.downloadRootsText),
    ...textToLines(form.value.libraryRootsText),
    ...textToLines(form.value.tempRootsText),
  ];
  if (!paths.length) return ui.toast('请先填写至少一个媒体目录', 'bad');
  busy.value = 'dirs';
  try {
    const result = await createMediaPlan({ kind: 'media.directories.ensure', params: { paths } });
    openPlan(result.plan);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '目录计划创建失败', 'bad');
  } finally {
    busy.value = '';
  }
}

async function previewCompose(): Promise<void> {
  busy.value = 'compose-preview';
  try {
    composePreview.value = await previewMediaCompose({
      services: selectedServices.value,
      composeDir: form.value.composeDir.trim(),
      project: form.value.composeProject.trim(),
    });
    ui.toast('Compose 预览已生成', 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : 'Compose 预览失败', 'bad');
  } finally {
    busy.value = '';
  }
}

async function writeCompose(): Promise<void> {
  if (!composePreview.value) return ui.toast('请先生成 Compose 预览', 'bad');
  busy.value = 'compose-write';
  try {
    const result = await createMediaPlan({
      kind: 'media.compose.write',
      params: {
        composeDir: composePreview.value.composeDir,
        project: composePreview.value.project,
        composeYaml: composePreview.value.composeYaml,
      },
    });
    openPlan(result.plan);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : 'Compose 写入计划失败', 'bad');
  } finally {
    busy.value = '';
  }
}

async function upCompose(): Promise<void> {
  if (!form.value.composeDir.trim()) return ui.toast('请先填写 Compose 目录', 'bad');
  busy.value = 'compose-up';
  try {
    const result = await createMediaPlan({
      kind: 'media.compose.up',
      params: { composeDir: form.value.composeDir.trim(), project: form.value.composeProject.trim() },
    });
    openPlan(result.plan);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : 'Compose 启动计划失败', 'bad');
  } finally {
    busy.value = '';
  }
}

async function previewHardlink(): Promise<void> {
  if (!hardlinkForm.value.sourceRoot.trim() || !hardlinkForm.value.targetRoot.trim()) {
    return ui.toast('请填写源目录和目标媒体库', 'bad');
  }
  busy.value = 'hardlink-preview';
  try {
    const result = await createMediaPlan({
      kind: 'media.hardlink.apply',
      params: { ...hardlinkForm.value, maxFiles: Number(hardlinkForm.value.maxFiles) || 1000 },
    });
    openPlan(result.plan);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '硬链接预览失败', 'bad');
  } finally {
    busy.value = '';
  }
}

async function scanServer(kind: MediaServiceKind): Promise<void> {
  busy.value = `scan-${kind}`;
  try {
    const result = await createMediaPlan({ kind: 'media.server.scan', params: { service: kind } });
    openPlan(result.plan);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '媒体服务器扫描计划失败', 'bad');
  } finally {
    busy.value = '';
  }
}

function openPlan(plan: MediaPlan): void {
  pendingPlan.value = plan;
  confirmText.value = '';
}

function closePlan(): void {
  pendingPlan.value = null;
  confirmText.value = '';
}

async function applyPendingPlan(): Promise<void> {
  if (!pendingPlan.value) return;
  const required = pendingPlan.value.risk === 'red' ? 'APPLY' : 'YES';
  if (confirmText.value.trim() !== required) return ui.toast(`请输入确认词 ${required}`, 'bad');
  busy.value = `apply-${pendingPlan.value.id}`;
  try {
    const result = await applyMediaPlan(pendingPlan.value.id, {
      expectedVersion: pendingPlan.value.resourceVersion,
      confirm: confirmText.value.trim(),
    });
    ui.toast(`计划 ${result.plan.id} 已执行`, 'ok');
    closePlan();
    await load(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '计划执行失败', 'bad');
    await load(true);
  } finally {
    busy.value = '';
  }
}

function planPreviewJson(plan: MediaPlan): string {
  try { return JSON.stringify(plan.diff.preview ?? plan.diff, null, 2); } catch { return String(plan.diff); }
}
</script>

<template>
  <!-- MediaLibraryPage -->
  <section class="media-page">
    <div class="page-head">
      <div>
        <h1>联动媒体库</h1>
        <p>容器、下载目录、媒体库、硬链接、端口与媒体服务器的只读联动；所有写操作均走预览、确认词、审计和读回。</p>
      </div>
      <button class="btn" :disabled="loading" @click="load()">刷新状态</button>
    </div>

    <div v-if="error" class="error-card">{{ error }}</div>

    <nav class="tab-bar" aria-label="媒体库视图">
      <button :class="{ active: tab === 'overview' }" @click="tab = 'overview'">联动总览</button>
      <button :class="{ active: tab === 'inspection' }" @click="tab = 'inspection'">联动巡检</button>
      <button :class="{ active: tab === 'paths' }" @click="tab = 'paths'">目录与硬链接</button>
      <button :class="{ active: tab === 'services' }" @click="tab = 'services'">媒体服务</button>
      <button :class="{ active: tab === 'guides' }" @click="tab = 'guides'">容器配置引导</button>
      <button :class="{ active: tab === 'compose' }" @click="tab = 'compose'">Compose 编排</button>
      <button :class="{ active: tab === 'plans' }" @click="tab = 'plans'">操作记录</button>
    </nav>

    <template v-if="tab === 'overview'">
      <div class="stat-grid">
        <div class="stat-card"><b>{{ mediaContainers.length }}</b><span>媒体容器</span></div>
        <div class="stat-card"><b>{{ runningMedia }}</b><span>运行中</span></div>
        <div class="stat-card"><b>{{ status?.paths.length ?? 0 }}</b><span>挂载/目录</span></div>
        <div class="stat-card"><b>{{ status?.servers.length ?? 0 }}</b><span>已启用服务</span></div>
        <div class="stat-card warn"><b>{{ warnChecks }}</b><span>警告</span></div>
        <div class="stat-card bad"><b>{{ badChecks }}</b><span>异常</span></div>
      </div>

      <div class="card">
        <div class="card-head"><h2>联动检查</h2><span class="muted">只读体检，不伪造播放数据</span></div>
        <div v-if="!status?.checks.length" class="empty-state">暂无检查结果。</div>
        <div v-for="check in status?.checks ?? []" :key="check.id" class="check-row">
          <span class="state-pill" :class="checkClass(check.level)">{{ check.level.toUpperCase() }}</span>
          <div><strong>{{ check.title }}</strong><p>{{ check.detail }}</p></div>
        </div>
      </div>

      <div class="grid-two">
        <div class="card">
          <div class="card-head"><h2>媒体容器</h2></div>
          <div v-if="!mediaContainers.length" class="empty-state">未发现媒体相关容器。</div>
          <table v-else class="data-table">
            <thead><tr><th>名称</th><th>镜像</th><th>状态</th><th>端口</th></tr></thead>
            <tbody>
              <tr v-for="c in mediaContainers" :key="c.id">
                <td>{{ c.name }}</td><td class="mono">{{ c.image }}</td>
                <td><span class="state-pill" :class="c.state === 'running' ? 'ok' : 'warn'">{{ c.state }}</span></td>
                <td>{{ c.ports.map((p) => `${p.hostPort}:${p.containerPort}`).join('、') || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="card">
          <div class="card-head"><h2>目录与挂载</h2></div>
          <div v-if="!status?.paths.length" class="empty-state">暂无目录证据。</div>
          <table v-else class="data-table">
            <thead><tr><th>路径</th><th>状态</th><th>权限</th></tr></thead>
            <tbody>
              <tr v-for="p in status.paths" :key="p.path">
                <td class="mono">{{ p.path }}</td>
                <td><span class="state-pill" :class="p.exists ? 'ok' : 'bad'">{{ p.exists ? (p.isDirectory ? '目录' : '文件') : '缺失' }}</span></td>
                <td>{{ p.readable ? '读' : '无读' }} / {{ p.writable ? '写' : '无写' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>媒体服务器状态</h2></div>
        <div v-if="!status?.servers.length" class="empty-state">未启用媒体服务；可在“媒体服务”页配置。</div>
        <table v-else class="data-table">
          <thead><tr><th>服务</th><th>地址</th><th>连通</th><th>版本/状态</th></tr></thead>
          <tbody>
            <tr v-for="s in status.servers" :key="s.kind">
              <td>{{ s.label }}</td><td class="mono">{{ s.baseUrl }}</td>
              <td><span class="state-pill" :class="s.reachable ? 'ok' : 'bad'">{{ s.reachable ? '可达' : '不可达' }}</span></td>
              <td>{{ s.version || s.status || s.error || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="tab === 'inspection'">
      <div class="stat-grid inspection-stat-grid">
        <div class="stat-card"><b>{{ inspection?.summary.matched ?? 0 }}/{{ inspection?.summary.total ?? 6 }}</b><span>容器匹配</span></div>
        <div class="stat-card"><b>{{ inspection?.summary.running ?? 0 }}</b><span>运行中</span></div>
        <div class="stat-card warn"><b>{{ inspection?.summary.stopped ?? 0 }}</b><span>未运行</span></div>
        <div class="stat-card bad"><b>{{ inspection?.summary.missing ?? 0 }}</b><span>缺失</span></div>
        <div class="stat-card"><b>{{ inspection?.summary.reachableEndpoints ?? 0 }}/{{ inspection?.summary.totalEndpoints ?? 0 }}</b><span>可达端口</span></div>
        <div class="stat-card warn"><b>{{ inspection?.summary.linksOk ?? 0 }}/{{ inspection?.summary.linksWarn ?? 0 }}/{{ inspection?.summary.linksBad ?? 0 }}</b><span>链路 正常/警告/异常</span></div>
      </div>

      <div v-if="inspection && !inspection.dockerAvailable" class="error-card">
        Docker Socket 不可用：{{ inspection.dockerError || '请检查 docker.sock 权限与 Docker 引擎状态。' }}
      </div>

      <div class="card">
        <div class="card-head"><h2>联动链路</h2><span class="muted">只读 TCP/HTTP 探测，不读取 MP 配置或密钥</span></div>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th>链路</th><th>状态</th><th>预期地址</th><th>探测详情</th></tr></thead>
            <tbody>
              <tr v-for="link in inspection?.links ?? []" :key="link.id">
                <td>{{ link.label }}</td>
                <td><span class="state-pill" :class="linkStatusClass(link.status)">{{ linkStatusLabel(link.status) }}</span></td>
                <td class="mono">{{ link.expectedUrl }}</td>
                <td>{{ link.detail }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>巡检发现</h2><span class="muted">{{ inspection?.summary.warn ?? 0 }} 警告 / {{ inspection?.summary.bad ?? 0 }} 异常</span></div>
        <div v-if="!inspection?.findings.length" class="empty-state">暂无巡检发现。</div>
        <div v-for="finding in inspection?.findings ?? []" :key="finding.id" class="check-row">
          <span class="state-pill" :class="checkClass(finding.level)">{{ finding.level.toUpperCase() }}</span>
          <div>
            <strong>{{ finding.title }}</strong>
            <p>{{ finding.detail }}</p>
            <p v-if="finding.suggestion" class="muted">建议：{{ finding.suggestion }}</p>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>容器与挂载</h2><span class="muted">仅展示 Docker 列表元数据，不展示环境变量</span></div>
        <div v-for="container in inspection?.containers ?? []" :key="container.expectedId" class="inspection-container">
          <div class="inspection-container-head">
            <strong>{{ container.expectedName }}</strong>
            <span class="state-pill" :class="container.state === 'running' ? 'ok' : container.matched ? 'warn' : 'bad'">{{ container.matched ? container.state : '缺失' }}</span>
            <span class="mono">{{ container.image || '未匹配镜像' }}</span>
            <span class="muted">{{ container.networkMode || '—' }}</span>
          </div>
          <p class="muted inspection-probe-line">
            端口：{{ container.ports.map((p) => `${p.hostIp}:${p.hostPort}->${p.containerPort}/${p.proto}`).join('、') || '无发布端口' }}；
            探测：{{ container.probe ? `${container.probe.host}:${container.probe.port} ${container.probe.reachable ? '可达' : '不可达'}${container.probe.httpStatus ? ` HTTP ${container.probe.httpStatus}` : ''}` : '未探测' }}
          </p>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>容器路径</th><th>宿主来源</th><th>模式</th></tr></thead>
              <tbody>
                <tr v-for="mount in container.mounts" :key="`${mount.source}-${mount.destination}`">
                  <td class="mono">{{ mount.destination }}</td>
                  <td class="mono">{{ mount.source }}</td>
                  <td>{{ mount.mode }} / {{ mount.rw ? 'rw' : 'ro' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-for="finding in container.findings" :key="finding.id" class="check-row">
            <span class="state-pill" :class="checkClass(finding.level)">{{ finding.level.toUpperCase() }}</span>
            <div><strong>{{ finding.title }}</strong><p>{{ finding.detail }}</p></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>安全边界</h2></div>
        <ul class="inspection-boundary">
          <li v-for="item in inspection?.boundary ?? []" :key="item">{{ item }}</li>
        </ul>
      </div>
    </template>

    <template v-else-if="tab === 'paths'">
      <div class="card">
        <div class="card-head"><h2>媒体目录配置</h2><button class="btn primary" :disabled="busy === 'config'" @click="saveConfig">保存配置</button></div>
        <div class="form-grid">
          <label>下载目录（每行一个）<textarea v-model="form.downloadRootsText" rows="4" placeholder="/vol1/.../downloads"></textarea></label>
          <label>媒体库目录（每行一个）<textarea v-model="form.libraryRootsText" rows="4" placeholder="/vol1/.../media"></textarea></label>
          <label>临时目录（每行一个）<textarea v-model="form.tempRootsText" rows="3"></textarea></label>
          <div class="form-inline">
            <label>PUID<input v-model.number="form.puid" type="number" min="0" max="65535"></label>
            <label>PGID<input v-model.number="form.pgid" type="number" min="0" max="65535"></label>
            <label>时区<input v-model="form.timezone"></label>
          </div>
          <label class="check"><input v-model="form.workflowHardlink" type="checkbox"> 优先硬链接</label>
          <label class="check"><input v-model="form.workflowCopyFallback" type="checkbox"> 跨卷时允许复制兜底</label>
          <label class="check"><input v-model="form.workflowOrganize" type="checkbox"> 启用自动整理建议（当前仅生成计划）</label>
          <label class="check"><input v-model="form.workflowRequireConfirm" type="checkbox"> 写操作必须二次确认</label>
        </div>
        <div class="action-row">
          <button class="btn" :disabled="busy === 'dirs'" @click="ensureDirectories">预览并创建目录</button>
          <button class="btn" :disabled="busy === 'scan'" @click="runScan">只读扫描媒体库</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>硬链接联动预览</h2><span class="muted">不覆盖目标，不删除源文件</span></div>
        <div class="form-grid">
          <label>源下载目录<input v-model="hardlinkForm.sourceRoot" placeholder="/vol1/.../downloads"></label>
          <label>目标媒体库<input v-model="hardlinkForm.targetRoot" placeholder="/vol1/.../media"></label>
          <label>模式
            <select v-model="hardlinkForm.mode">
              <option value="hardlink">硬链接（同卷）</option>
              <option value="copy">复制（跨卷兜底）</option>
            </select>
          </label>
          <label>最大文件数<input v-model.number="hardlinkForm.maxFiles" type="number" min="1" max="2000"></label>
        </div>
        <button class="btn primary" :disabled="busy === 'hardlink-preview'" @click="previewHardlink">生成硬链接计划</button>
      </div>

      <div v-if="scanResult" class="card">
        <div class="card-head"><h2>扫描结果</h2><span>{{ scanResult.mediaCount }} 个文件 / {{ formatBytes(scanResult.totalBytes) }}</span></div>
        <p v-if="scanResult.truncated" class="warn-text">结果已达到上限，实际扫描可缩小目录或提高上限。</p>
        <table class="data-table">
          <thead><tr><th>相对路径</th><th>大小</th><th>类型</th></tr></thead>
          <tbody>
            <tr v-for="file in scanResult.files.slice(0, 100)" :key="file.path">
              <td class="mono">{{ file.relativePath }}</td><td>{{ formatBytes(file.size) }}</td><td>{{ file.extension }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="tab === 'services'">
      <div class="card">
        <div class="card-head"><h2>媒体服务接入</h2><button class="btn primary" :disabled="busy === 'config'" @click="saveConfig">保存服务配置</button></div>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th>启用</th><th>服务</th><th>镜像</th><th>宿主端口</th><th>地址</th><th>API Key</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="row in form.services" :key="row.kind">
                <td><input v-model="row.enabled" type="checkbox"></td>
                <td>{{ row.label }}</td>
                <td>
                  <div class="image-field">
                    <input
                      v-model="row.image"
                      class="mono"
                      :list="`media-image-options-${row.kind}`"
                      autocomplete="off"
                      placeholder="镜像仓库:标签"
                    >
                    <datalist :id="`media-image-options-${row.kind}`">
                      <option
                        v-for="option in row.imageOptions"
                        :key="option.value"
                        :value="option.value"
                        :label="`${option.label} · ${imageSourceLabel(option.source)}${option.recommended ? ' · 推荐' : ''}`"
                        :title="option.note ?? ''"
                      ></option>
                    </datalist>
                  </div>
                </td>
                <td><input v-model.number="row.hostPort" type="number" min="1" max="65535"></td>
                <td><input v-model="row.baseUrl" placeholder="http://192.168.3.20:8096"></td>
                <td>
                  <div class="secret-input">
                    <input
                      v-model="apiKeys[row.kind]"
                      :type="visibleApiKeys[row.kind] ? 'text' : 'password'"
                      :placeholder="row.hasApiKey ? `已保存 ${row.apiKeyMasked}，点击眼睛查看` : '可选'"
                      autocomplete="off"
                    >
                    <button
                      type="button"
                      class="eye-btn"
                      :disabled="revealingKey === row.kind"
                      :title="visibleApiKeys[row.kind] ? '隐藏 API Key' : '查看 API Key'"
                      :aria-label="visibleApiKeys[row.kind] ? '隐藏 API Key' : '查看 API Key'"
                      @click="toggleApiKey(row)"
                    >
                      <svg v-if="!visibleApiKeys[row.kind]" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path>
                        <circle cx="12" cy="12" r="3"></circle>
                      </svg>
                      <svg v-else viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 3l18 18"></path>
                        <path d="M10.6 5.1A9.7 9.7 0 0 1 12 5c6.5 0 10 7 10 7a17.4 17.4 0 0 1-3.2 4.1M6.2 6.2A17.2 17.2 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 4.2-1"></path>
                        <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path>
                      </svg>
                    </button>
                    <CopyButton
                      v-if="visibleApiKeys[row.kind] && apiKeys[row.kind]"
                      :text="apiKeys[row.kind]"
                      label="复制"
                      copied-label="已复制"
                      scope="secret"
                      :source="`media-api-key:${row.kind}`"
                      sensitive
                    />
                  </div>
                </td>
                <td><button class="btn mini" :disabled="!row.enabled || busy === `scan-${row.kind}`" @click="scanServer(row.kind)">库扫描</button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="muted">API Key 使用 AES-256-GCM 加密保存在 fnbox 数据目录；列表默认只显示掩码，点击小眼睛经管理员鉴权和审计后临时回显 30 秒，倒计时结束、切页或窗口失焦后自动隐藏。镜像输入框可从官方、LinuxServer 或社区可选镜像中选择，也可手动填写可信镜像；第三方镜像需自行确认来源、标签、架构和挂载路径。Jellyfin/Emby/Plex 支持触发库刷新，其他服务先做连通性只读探测。</p>
      </div>
    </template>

    <template v-else-if="tab === 'guides'">
      <div class="card guide-intro">
        <div class="card-head">
          <h2>MoviePilot 联动栈明文配置引导</h2>
          <span class="state-pill info">只读说明</span>
        </div>
        <p>按 MoviePilot、Emby、qBittorrent、Jackett、FlareSolverr、SubFinderPro 的官方文档或项目自带说明整理，覆盖端口、挂载、环境变量、首次初始化和 MoviePilot 联动填写位置。本页不会自动启动容器、改写 Compose、移动媒体文件或删除字幕；真实密钥仍应在各服务控制台或 fnbox 加密配置中录入。</p>
        <div class="guide-selector" role="tablist" aria-label="选择联动容器">
          <button
            v-for="guide in guides"
            :key="guide.id"
            type="button"
            :class="{ active: activeGuide?.id === guide.id }"
            @click="activeGuideId = guide.id"
          >{{ guide.name }}</button>
        </div>
      </div>

      <div v-if="!activeGuide" class="card empty-state">暂无容器配置引导。</div>

      <template v-else>
        <div class="card">
          <div class="card-head guide-title-head">
            <div>
              <h2>{{ activeGuide.name }}</h2>
              <p class="muted">{{ activeGuide.role }}</p>
            </div>
            <div class="guide-doc-links">
              <a
                v-for="doc in activeGuide.officialDocs"
                :key="doc.url"
                :href="doc.url"
                target="_blank"
                rel="noopener noreferrer"
                class="btn mini"
              >{{ doc.label }}</a>
            </div>
          </div>
          <p>{{ activeGuide.summary }}</p>
          <div class="guide-meta-grid">
            <div><span>官方/当前镜像</span><strong class="mono">{{ activeGuide.officialImage }}</strong></div>
            <div v-if="activeGuide.nasObservedImage"><span>NAS 实测镜像</span><strong class="mono">{{ activeGuide.nasObservedImage }}</strong></div>
            <div><span>网络模式</span><strong>{{ activeGuide.network }}</strong></div>
            <div><span>默认端口</span><strong class="mono">{{ activeGuide.defaultPorts.join('、') }}</strong></div>
          </div>
          <p v-if="activeGuide.nasObserved" class="guide-nas-note">{{ activeGuide.nasObserved }}</p>
          <p v-if="activeGuide.sourceNote" class="warn-text">{{ activeGuide.sourceNote }}</p>
        </div>

        <div class="grid-two">
          <div class="card">
            <div class="card-head"><h2>前置条件</h2></div>
            <ul class="guide-list">
              <li v-for="item in activeGuide.prerequisites" :key="item">{{ item }}</li>
            </ul>
          </div>
          <div class="card">
            <div class="card-head"><h2>数据安全边界</h2></div>
            <ul class="guide-list">
              <li v-for="item in activeGuide.safety" :key="item">{{ item }}</li>
            </ul>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>明文配置字段</h2><span class="muted">示例值不是真实密钥；secret 字段只显示占位说明</span></div>
          <div class="table-scroll">
            <table class="data-table guide-field-table">
              <thead><tr><th>字段</th><th>明文示例 / 填写值</th><th>说明</th></tr></thead>
              <tbody>
                <tr v-for="field in activeGuide.fields" :key="field.label">
                  <td><strong>{{ field.label }}</strong><span v-if="field.secret" class="guide-secret-badge">密钥/密码</span></td>
                  <td class="mono guide-field-value">{{ field.value }}</td>
                  <td>{{ field.note || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>分步配置</h2></div>
          <ol class="guide-steps">
            <li v-for="step in activeGuide.steps" :key="step.title">
              <h3>{{ step.title }}</h3>
              <p>{{ step.detail }}</p>
              <div v-if="step.code" class="guide-code-wrap">
                <div class="guide-code-head">
                  <span>配置片段</span>
                  <button type="button" class="btn mini" @click="copyGuideCode(step.code)">复制</button>
                </div>
                <pre class="guide-code"><code>{{ step.code }}</code></pre>
              </div>
            </li>
          </ol>
        </div>

        <div class="card">
          <div class="card-head"><h2>填入 MoviePilot 的联动映射</h2></div>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>MP 字段</th><th>建议值</th><th>注意事项</th></tr></thead>
              <tbody>
                <tr v-for="mapping in activeGuide.mpMappings" :key="mapping.mpField">
                  <td><strong>{{ mapping.mpField }}</strong><span v-if="mapping.secret" class="guide-secret-badge">密钥/密码</span></td>
                  <td class="mono">{{ mapping.value }}</td>
                  <td>{{ mapping.note }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>完成验证</h2></div>
          <ul class="guide-list guide-check-list">
            <li v-for="item in activeGuide.verification" :key="item">{{ item }}</li>
          </ul>
        </div>
      </template>
    </template>

    <template v-else-if="tab === 'compose'">
      <div class="card">
        <div class="card-head"><h2>Compose 编排预览</h2></div>
        <div class="form-grid">
          <label>项目名<input v-model="form.composeProject"></label>
          <label>Compose 目录<input v-model="form.composeDir" placeholder="/vol1/.../docker/media"></label>
          <label>重启策略
            <select v-model="form.restartPolicy">
              <option value="unless-stopped">unless-stopped</option>
              <option value="always">always</option>
              <option value="on-failure">on-failure</option>
              <option value="no">no</option>
            </select>
          </label>
        </div>
        <div class="check-grid">
          <label v-for="row in form.services" :key="row.kind" class="check">
            <input type="checkbox" :value="row.kind" v-model="selectedServices"> {{ row.label }}
          </label>
        </div>
        <div class="action-row">
          <button class="btn primary" :disabled="busy === 'compose-preview'" @click="previewCompose">生成预览</button>
          <button class="btn" :disabled="busy === 'compose-write' || !composePreview" @click="writeCompose">写入 Compose 计划</button>
          <button class="btn danger" :disabled="busy === 'compose-up'" @click="upCompose">启动 Compose 计划</button>
        </div>
      </div>

      <div v-if="composePreview" class="card">
        <div class="card-head"><h2>预览结果</h2><span>{{ composePreview.project }} / {{ composePreview.composeDir || '未指定目录' }}</span></div>
        <div v-for="warning in composePreview.warnings" :key="warning" class="warn-text">{{ warning }}</div>
        <div v-for="check in composePreview.checks" :key="check.id" class="check-row">
          <span class="state-pill" :class="checkClass(check.level)">{{ check.level.toUpperCase() }}</span>
          <div><strong>{{ check.title }}</strong><p>{{ check.detail }}</p></div>
        </div>
        <pre class="yaml-preview">{{ composePreview.composeYaml }}</pre>
      </div>
    </template>

    <template v-else>
      <div class="card">
        <div class="card-head"><h2>媒体编排计划</h2><span class="muted">{{ pendingPlans.length }} 个待执行</span></div>
        <div v-if="!plans.length" class="empty-state">还没有媒体编排计划。</div>
        <table v-else class="data-table">
          <thead><tr><th>计划</th><th>动作</th><th>风险</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="plan in plans" :key="plan.id">
              <td class="mono">{{ plan.id }}</td>
              <td>{{ plan.summary }}</td>
              <td><span class="state-pill" :class="plan.risk === 'red' ? 'bad' : 'warn'">{{ plan.risk }}</span></td>
              <td><span class="state-pill" :class="planStateClass(plan.state)">{{ plan.state }}</span></td>
              <td>{{ formatTime(plan.createdAt) }}</td>
              <td><button v-if="plan.state === 'planned'" class="btn mini" @click="openPlan(plan)">执行</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <Modal :open="Boolean(pendingPlan)" title="确认媒体编排操作" width="720px" @close="closePlan">
      <div v-if="pendingPlan" class="plan-modal">
        <h3>{{ pendingPlan.summary }}</h3>
        <p class="muted">计划编号：{{ pendingPlan.id }}；风险等级：{{ pendingPlan.risk }}。执行结果会写入审计与变更账本。</p>
        <ul class="impact-list">
          <li v-for="item in pendingPlan.impacts" :key="item">{{ item }}</li>
        </ul>
        <p><strong>回滚说明：</strong>{{ pendingPlan.rollback }}</p>
        <pre class="yaml-preview">{{ planPreviewJson(pendingPlan) }}</pre>
        <label class="confirm-label">
          确认词
          <input v-model="confirmText" :placeholder="pendingPlan.risk === 'red' ? 'APPLY' : 'YES'" autocomplete="off">
        </label>
        <div class="modal-actions">
          <button class="btn" @click="closePlan">取消</button>
          <button class="btn primary" :disabled="busy === `apply-${pendingPlan.id}`" @click="applyPendingPlan">确认执行</button>
        </div>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.media-page { display: grid; gap: 16px; }
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.page-head h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-head p { margin: 0; color: var(--muted); line-height: 1.6; }
.tab-bar { display: flex; gap: 8px; flex-wrap: wrap; }
.tab-bar button { border: 1px solid var(--line); background: var(--panel); color: var(--muted); border-radius: 999px; padding: 9px 14px; cursor: pointer; }
.tab-bar button.active { color: #fff; background: var(--accent); border-color: var(--accent); }
.stat-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
.stat-card { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: 15px; display: grid; gap: 6px; }
.stat-card b { font-size: 24px; font-variant-numeric: tabular-nums; }
.stat-card span { color: var(--muted); font-size: 12px; }
.stat-card.warn b { color: var(--warn); }
.stat-card.bad b { color: var(--bad); }
.grid-two { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow); padding: 18px; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.card-head h2 { margin: 0; font-size: 16px; }
.data-table th, .data-table td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
.data-table th { color: var(--muted); font-weight: 600; white-space: nowrap; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; word-break: break-all; }
.table-scroll { overflow-x: auto; }
.secret-input { position: relative; min-width: 230px; }
.secret-input input { width: 100%; box-sizing: border-box; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 9px 38px 9px 10px; font-size: 13px; }
.image-field { min-width: 230px; }
.image-field input { width: 100%; box-sizing: border-box; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 9px 10px; font-size: 12px; }
.eye-btn { position: absolute; right: 5px; top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent; color: var(--muted); cursor: pointer; }
.eye-btn:hover:not(:disabled) { color: var(--accent); background: var(--accent-soft); }
.eye-btn:disabled { cursor: wait; opacity: .6; }
.check-row { display: grid; grid-template-columns: 72px 1fr; gap: 12px; align-items: start; padding: 10px 0; border-bottom: 1px solid var(--line); }
.check-row p { margin: 4px 0 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-bottom: 14px; }
.form-grid label, .form-inline label, .confirm-label { display: grid; gap: 6px; font-size: 13px; color: var(--muted); }
.form-grid textarea, .form-grid input, .form-grid select, .form-inline input, .confirm-label input { width: 100%; box-sizing: border-box; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); color: var(--text); padding: 10px 11px; font-size: 14px; }
.form-inline { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.check { display: flex; align-items: center; gap: 8px; color: var(--text); font-size: 13px; }
.check-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 12px 0; }
.action-row { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 12px; }
.warn-text { color: var(--warn); font-size: 13px; margin: 8px 0; }
.yaml-preview { max-height: 360px; overflow: auto; background: var(--panel-soft); border: 1px solid var(--line); border-radius: 10px; padding: 12px; font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
.impact-list { margin: 10px 0; padding-left: 20px; line-height: 1.7; }
.plan-modal h3 { margin: 0 0 8px; }
.guide-intro p { margin: 0; color: var(--muted); line-height: 1.75; font-size: 13px; }
.guide-selector { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.guide-selector button { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 999px; padding: 8px 13px; cursor: pointer; font-size: 13px; }
.guide-selector button.active { color: #fff; background: var(--accent); border-color: var(--accent); }
.guide-title-head { align-items: flex-start; }
.guide-title-head h2 { margin-bottom: 4px; }
.guide-doc-links { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.guide-meta-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 12px 0; }
.guide-meta-grid div { background: var(--panel-soft); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; display: grid; gap: 4px; min-width: 0; }
.guide-meta-grid span { color: var(--muted); font-size: 12px; }
.guide-meta-grid strong { font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.guide-nas-note { margin: 10px 0 0; background: var(--accent-soft); border-left: 3px solid var(--accent); padding: 10px 12px; border-radius: 8px; font-size: 13px; line-height: 1.65; }
.guide-list { margin: 0; padding-left: 20px; display: grid; gap: 8px; line-height: 1.65; font-size: 13px; }
.guide-steps { margin: 0; padding-left: 22px; display: grid; gap: 16px; }
.guide-steps h3 { margin: 0 0 6px; font-size: 14px; }
.guide-steps p { margin: 0; color: var(--muted); line-height: 1.7; font-size: 13px; }
.guide-code-wrap { margin-top: 10px; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
.guide-code-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 7px 10px; background: var(--panel-soft); color: var(--muted); font-size: 12px; }
.guide-code { margin: 0; max-height: 320px; overflow: auto; padding: 12px; background: var(--panel); font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.guide-field-table td { vertical-align: top; }
.guide-field-value { min-width: 220px; color: var(--text); }
.guide-secret-badge { display: inline-block; margin-left: 8px; padding: 2px 7px; border-radius: 999px; background: var(--panel-soft); color: var(--warn); border: 1px solid var(--line); font-size: 11px; font-weight: 600; }
.guide-check-list li::marker { color: var(--ok); }
.inspection-container { border: 1px solid var(--line); border-radius: var(--radius); padding: 12px; margin-bottom: 12px; background: var(--panel-soft); }
.inspection-container-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.inspection-probe-line { margin: 0 0 10px; }
.inspection-boundary { margin: 0; padding-left: 20px; display: grid; gap: 8px; color: var(--muted); line-height: 1.6; }
@media (max-width: 980px) {
  .stat-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .grid-two, .form-grid, .guide-meta-grid { grid-template-columns: 1fr; }
  .check-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .guide-title-head { flex-direction: column; }
  .guide-doc-links { justify-content: flex-start; }
}
@media (max-width: 640px) {
  .page-head { flex-direction: column; }
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .form-inline, .check-grid { grid-template-columns: 1fr; }
  .check-row { grid-template-columns: 1fr; gap: 6px; }
}
</style>
