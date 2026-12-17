<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Modal from '../components/Modal.vue';
import StateView from '../components/StateView.vue';
import ImagesTab from './docker/ImagesTab.vue';
import VolumesTab from './docker/VolumesTab.vue';
import NetworksTab from './docker/NetworksTab.vue';
import ComposeTab from './docker/ComposeTab.vue';
import OverviewTab from './docker/OverviewTab.vue';
import RegistryTab from './docker/RegistryTab.vue';
import SettingsTab from './docker/SettingsTab.vue';
import ContainerExecModal from './docker/ContainerExecModal.vue';
import ContainerCommandModal from './docker/ContainerCommandModal.vue';
import StatsChart from './docker/StatsChart.vue';
import { useDockerStore, type DockerContainerRow } from '../stores/docker';
import { useUiStore } from '../stores/ui';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import {
  commitContainer,
  fetchContainerInspect,
  fetchContainerLogs,
  fetchContainerStats,
  nativeDockerAction,
  renameContainer
} from '../api/docker';
import {
  buildStatsSample,
  formatBytes,
  normalizeContainerStats,
  pushStatsSample,
  type DockerContainerStats,
  type DockerStatsCounter,
  type DockerStatsSample
} from '../utils/dockerStats';

const docker = useDockerStore();
const ui = useUiStore();
const route = useRoute();
const router = useRouter();

type DockerTab = 'overview' | 'containers' | 'images' | 'volumes' | 'networks' | 'compose' | 'registry' | 'settings';
const DOCKER_TABS: DockerTab[] = ['overview', 'containers', 'images', 'volumes', 'networks', 'compose', 'registry', 'settings'];
function initialDockerTab(): DockerTab {
  const requested = String(route.query.tab ?? 'overview');
  return (DOCKER_TABS as string[]).includes(requested) ? requested as DockerTab : 'overview';
}
const tab = ref<DockerTab>(initialDockerTab());
watch(() => route.query.tab, (next) => {
  if (typeof next === 'string' && (DOCKER_TABS as string[]).includes(next)) tab.value = next as DockerTab;
});
const query = ref('');
const stateFilter = ref<'all' | 'running' | 'stopped'>('all');
const projectFilter = ref('all');
const selected = ref<Set<string>>(new Set());
const pending = ref('');

const logsOpen = ref(false);
const logsRow = ref<DockerContainerRow | null>(null);
const logsTail = ref('100');
const logsData = ref('');
const logsError = ref('');
const logsLoading = ref(false);

const detailOpen = ref(false);
const detailRow = ref<DockerContainerRow | null>(null);
const detailData = ref<Record<string, unknown> | null>(null);
const detailLoading = ref(false);

const menuOpen = ref(false);
const menuRow = ref<DockerContainerRow | null>(null);

const renameOpen = ref(false);
const renameRow = ref<DockerContainerRow | null>(null);
const renameValue = ref('');

const commitOpen = ref(false);
const commitRow = ref<DockerContainerRow | null>(null);
const commitRepo = ref('');
const commitTag = ref('latest');

const execOpen = ref(false);
const execRow = ref<DockerContainerRow | null>(null);
const commandOpen = ref(false);
const commandRow = ref<DockerContainerRow | null>(null);

const statsData = ref<DockerContainerStats | null>(null);
const statsLoading = ref(false);
const statsError = ref('');
const statsHistory = ref<DockerStatsSample[]>([]);
const statsCounter = ref<DockerStatsCounter | null>(null);
let statsTimer: ReturnType<typeof setInterval> | null = null;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const projects = computed(() => [...new Set(docker.items.map((item) => item.project).filter(Boolean))].sort());
const latestStatsSample = computed(() => statsHistory.value[statsHistory.value.length - 1] ?? null);
const cpuHistory = computed(() => statsHistory.value.map((item) => item.cpu));
const memoryHistory = computed(() => statsHistory.value.map((item) => item.memory));
const networkInHistory = computed(() => statsHistory.value.map((item) => item.netIn));
const networkOutHistory = computed(() => statsHistory.value.map((item) => item.netOut));
const diskReadHistory = computed(() => statsHistory.value.map((item) => item.diskRead));
const diskWriteHistory = computed(() => statsHistory.value.map((item) => item.diskWrite));

function navigateTab(next: DockerTab): void {
  tab.value = next;
  if (route.query.tab !== next) void router.replace({ query: { ...route.query, tab: next } });
}

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return docker.items.filter((item) => {
    if (stateFilter.value === 'running' && item.state !== 'running') return false;
    if (stateFilter.value === 'stopped' && item.state === 'running') return false;
    if (projectFilter.value !== 'all' && item.project !== projectFilter.value) return false;
    if (!keyword) return true;
    return `${item.name} ${item.id} ${item.image} ${item.ports} ${item.project} ${item.status}`.toLowerCase().includes(keyword);
  });
});

const allSelected = computed(() => filtered.value.length > 0 && filtered.value.every((item) => selected.value.has(item.fullId)));

function toggleSelected(id: string): void {
  const next = new Set(selected.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selected.value = next;
}

function toggleAll(): void {
  if (allSelected.value) {
    const next = new Set(selected.value);
    for (const item of filtered.value) next.delete(item.fullId);
    selected.value = next;
  } else {
    selected.value = new Set(filtered.value.map((item) => item.fullId));
  }
}

useAutoRefresh(() => {
  if (tab.value === 'containers') return docker.load({ soft: true });
  return undefined;
}, 5_000, { immediate: false });
useAutoRefresh(() => loadLogs(), 5_000, { immediate: false, enabled: () => logsOpen.value });

async function runContainerAction(row: DockerContainerRow, action: string, label: string, risk: 'yellow' | 'red', confirmWord: 'YES' | 'APPLY'): Promise<void> {
  if (pending.value) return;
  const isRemove = action === 'docker.container.rm';
  const impact = isRemove
    ? [
        `容器「${row.name}」将被强制删除，容器 ID：${row.id}`,
        '删除容器不可自动回滚；命名卷与应用数据目录默认保留，不会自动删除卷数据',
        '后端独立校验管理员、CSRF、APPLY 确认词和 docker.container.rm 审计',
      ]
    : risk === 'red'
      ? [
          `容器「${row.name}」将被${label}，容器 ID：${row.id}`,
          '依赖该容器的服务会立即中断或重启；不会删除容器、命名卷或应用数据',
          '后端独立校验管理员、CSRF、APPLY 确认词和原生动作审计',
        ]
      : [
          `容器「${row.name}」将被${label}，容器 ID：${row.id}`,
          '服务可能短暂恢复、中断或产生外部访问变化',
          '后端独立校验管理员、CSRF、YES 确认词和原生动作审计',
        ];
  const ok = await ui.confirmAction({
    title: `确认${label}「${row.name}」？`,
    detail: isRemove
      ? '这是高风险操作，会立即删除容器；删除容器默认保留命名卷与应用数据目录。'
      : risk === 'red'
        ? '这是高风险操作，会立即改变容器运行状态；停止/重启不会删除容器或数据。'
        : '该操作会立即改变容器运行状态，服务可能短暂中断。',
    tone: risk === 'red' ? 'danger' : 'warn',
    confirmLabel: risk === 'red' ? '确认执行' : '确认',
    impact,
    requireConfirmWord: true,
    confirmWord,
    confirmWordLabel: confirmWord
  });
  if (!ok) return;
  pending.value = `${action}:${row.fullId}`;
  try {
    const params = action === 'docker.container.rm' ? { id: row.fullId, force: true } : { id: row.fullId };
    await nativeDockerAction(action, params, confirmWord);
    ui.toast(`${label}已完成`, 'ok');
    selected.value.delete(row.fullId);
    await docker.load({ soft: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : `${label}失败`, 'bad');
  } finally {
    pending.value = '';
  }
}

async function runBatch(action: string, label: string, risk: 'yellow' | 'red', confirmWord: 'YES' | 'APPLY'): Promise<void> {
  const ids = [...selected.value];
  if (!ids.length || pending.value) return;
  const isRemove = action === 'docker.container.rm';
  const previewNames = docker.items
    .filter((item) => ids.includes(item.fullId))
    .slice(0, 5)
    .map((item) => item.name)
    .join('、');
  const impact = [
    `本次将${label} ${ids.length} 个容器${previewNames ? `：${previewNames}${ids.length > 5 ? ' 等' : ''}` : ''}`,
    isRemove
      ? '批量删除不可自动回滚；默认保留命名卷和应用数据目录，不会自动删除卷数据'
      : '批量操作会立即影响这些容器，服务可能短暂中断或重启',
    '后端逐个校验管理员、CSRF、确认词和原生动作审计；单个失败不会回滚已成功动作',
  ];
  const ok = await ui.confirmAction({
    title: `确认批量${label} ${ids.length} 个容器？`,
    detail: risk === 'red' ? '批量删除/停止/重启属于高风险操作，请核对选中容器。' : '批量操作会立即影响这些容器，服务可能短暂中断。',
    tone: risk === 'red' ? 'danger' : 'warn',
    confirmLabel: risk === 'red' ? '确认执行' : '确认',
    impact,
    requireConfirmWord: true,
    confirmWord,
    confirmWordLabel: confirmWord
  });
  if (!ok) return;
  pending.value = `batch:${action}`;
  let failed = 0;
  for (const id of ids) {
    try {
      const params = action === 'docker.container.rm' ? { id, force: true } : { id };
      await nativeDockerAction(action, params, confirmWord);
    } catch {
      failed += 1;
    }
  }
  ui.toast(failed ? `批量${label}完成，${failed} 个失败` : `批量${label}完成`, failed ? 'bad' : 'ok');
  selected.value.clear();
  await docker.load({ soft: true });
  pending.value = '';
}

async function openLogs(row: DockerContainerRow): Promise<void> {
  logsRow.value = row;
  logsOpen.value = true;
  logsTail.value = '100';
  await loadLogs();
}

async function loadLogs(): Promise<void> {
  if (!logsRow.value) return;
  logsLoading.value = true;
  logsData.value = '';
  logsError.value = '';
  try {
    const tail = logsTail.value === 'all' ? 'all' : Number(logsTail.value);
    const result = await fetchContainerLogs(logsRow.value.fullId, tail);
    logsData.value = result.logs || '(暂无日志)';
  } catch (error) {
    logsError.value = error instanceof Error ? error.message : String(error);
  } finally {
    logsLoading.value = false;
  }
}

async function openDetail(row: DockerContainerRow): Promise<void> {
  detailRow.value = row;
  detailOpen.value = true;
  detailLoading.value = true;
  detailData.value = null;
  statsData.value = null;
  statsError.value = '';
  statsHistory.value = [];
  statsCounter.value = null;
  stopStatsTimer();
  try {
    detailData.value = await fetchContainerInspect(row.fullId);
    if (row.state === 'running') startStatsTimer();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '容器详情读取失败', 'bad');
  } finally {
    detailLoading.value = false;
  }
}

function closeDetail(): void {
  detailOpen.value = false;
  stopStatsTimer();
  statsHistory.value = [];
  statsCounter.value = null;
}

async function loadStats(): Promise<void> {
  if (!detailRow.value || detailRow.value.state !== 'running') return;
  statsLoading.value = true;
  try {
    const raw = await fetchContainerStats(detailRow.value.fullId);
    statsData.value = normalizeContainerStats(raw);
    const sample = buildStatsSample(statsData.value, statsCounter.value);
    statsHistory.value = pushStatsSample(statsHistory.value, sample);
    statsCounter.value = {
      t: sample.t,
      networkRx: statsData.value.networkRx,
      networkTx: statsData.value.networkTx,
      blockRead: statsData.value.blockRead,
      blockWrite: statsData.value.blockWrite
    };
    statsError.value = '';
  } catch (error) {
    statsError.value = error instanceof Error ? error.message : '资源监控读取失败';
  } finally {
    statsLoading.value = false;
  }
}

function startStatsTimer(): void {
  stopStatsTimer();
  void loadStats();
  statsTimer = setInterval(() => void loadStats(), 3000);
}

function stopStatsTimer(): void {
  if (statsTimer) clearInterval(statsTimer);
  statsTimer = null;
}

async function openExec(row: DockerContainerRow): Promise<void> {
  if (row.state !== 'running') {
    ui.toast('仅运行中的容器可以打开终端', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: `打开容器终端「${row.name}」？`,
    detail: '将以容器内默认 Shell 建立交互式会话，输入会直接在容器内执行；fnbox 记录连接审计，不记录按键内容。',
    tone: 'danger',
    confirmLabel: '打开终端'
  });
  if (!ok) return;
  execRow.value = row;
  execOpen.value = true;
}

function openCommand(row: DockerContainerRow): void {
  if (row.state !== 'running') {
    ui.toast('仅运行中的容器可以执行命令', 'bad');
    return;
  }
  commandRow.value = row;
  commandOpen.value = true;
}

const detailMounts = computed(() => {
  const mounts = detailData.value?.Mounts;
  return Array.isArray(mounts) ? mounts.map((item) => asRecord(item)) : [];
});

const detailEnv = computed(() => {
  const config = asRecord(detailData.value?.Config);
  return Array.isArray(config.Env) ? config.Env.map(String) : [];
});

const detailPorts = computed(() => {
  const network = asRecord(detailData.value?.NetworkSettings);
  const ports = asRecord(network.Ports);
  return Object.entries(ports).map(([key, value]) => ({ key, bindings: Array.isArray(value) ? value : [] }));
});

function openMenu(row: DockerContainerRow): void {
  menuRow.value = row;
  menuOpen.value = true;
}

function openRename(row: DockerContainerRow): void {
  renameRow.value = row;
  renameValue.value = row.name;
  menuOpen.value = false;
  renameOpen.value = true;
}

async function saveRename(): Promise<void> {
  if (!renameRow.value) return;
  const name = renameValue.value.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name)) {
    ui.toast('容器名称不合法：字母、数字、点、下划线、短横线', 'bad');
    return;
  }
  try {
    await renameContainer(renameRow.value.fullId, name);
    ui.toast('容器已重命名', 'ok');
    renameOpen.value = false;
    await docker.load({ soft: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '重命名失败', 'bad');
  }
}

function openCommit(row: DockerContainerRow): void {
  commitRow.value = row;
  commitRepo.value = `fnbox/${row.name.toLowerCase().replace(/[^a-z0-9_.-]/g, '-')}`;
  commitTag.value = 'latest';
  menuOpen.value = false;
  commitOpen.value = true;
}

async function saveCommit(): Promise<void> {
  if (!commitRow.value) return;
  const repo = commitRepo.value.trim();
  const tag = commitTag.value.trim() || 'latest';
  if (!repo) {
    ui.toast('请填写镜像仓库名', 'bad');
    return;
  }
  try {
    await commitContainer(commitRow.value.fullId, repo, tag);
    ui.toast('镜像已制作', 'ok');
    commitOpen.value = false;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '制作镜像失败', 'bad');
  }
}

onMounted(() => void docker.load());
onBeforeUnmount(() => stopStatsTimer());
</script>

<template>
  <section class="docker-page">
    <div class="card page-toolbar">
      <div>
        <h1>Docker 管理</h1>
        <p>容器、镜像、卷、网络与 Compose 均在当前页静默更新；风险操作执行二次确认。</p>
      </div>
      <div class="toolbar-actions">
        <span v-if="docker.lastUpdated && tab === 'containers'" class="muted">更新 {{ docker.lastUpdated }}</span>
      </div>
    </div>

    <div class="resource-tabs" role="tablist" aria-label="Docker 资源分类">
      <button class="resource-tab" :class="{ active: tab === 'overview' }" type="button" @click="navigateTab('overview')">概览</button>
      <button class="resource-tab" :class="{ active: tab === 'containers' }" type="button" @click="navigateTab('containers')">容器</button>
      <button class="resource-tab" :class="{ active: tab === 'images' }" type="button" @click="navigateTab('images')">镜像</button>
      <button class="resource-tab" :class="{ active: tab === 'volumes' }" type="button" @click="navigateTab('volumes')">数据卷</button>
      <button class="resource-tab" :class="{ active: tab === 'networks' }" type="button" @click="navigateTab('networks')">网络</button>
      <button class="resource-tab" :class="{ active: tab === 'compose' }" type="button" @click="navigateTab('compose')">Compose</button>
      <button class="resource-tab" :class="{ active: tab === 'registry' }" type="button" @click="navigateTab('registry')">仓库</button>
      <button class="resource-tab" :class="{ active: tab === 'settings' }" type="button" @click="navigateTab('settings')">设置</button>
    </div>

    <template v-if="tab === 'containers'">
    <div class="stat-grid">
      <button class="stat-tile" :class="{ active: stateFilter === 'all' }" @click="stateFilter = 'all'">
        <span>全部容器</span><b>{{ docker.items.length }}</b>
      </button>
      <button class="stat-tile" :class="{ active: stateFilter === 'running' }" @click="stateFilter = 'running'">
        <span>运行中</span><b class="ok">{{ docker.runningCount }}</b>
      </button>
      <button class="stat-tile" :class="{ active: stateFilter === 'stopped' }" @click="stateFilter = 'stopped'">
        <span>已停止</span><b class="warn">{{ docker.stoppedCount }}</b>
      </button>
      <div class="stat-tile">
        <span>Compose 项目</span><b>{{ docker.projectCount }}</b>
      </div>
    </div>

    <div class="card filter-bar">
      <input v-model="query" class="search-input" placeholder="搜索名称、镜像、端口、项目" />
      <select v-model="stateFilter">
        <option value="all">全部状态</option>
        <option value="running">运行中</option>
        <option value="stopped">已停止</option>
      </select>
      <select v-model="projectFilter">
        <option value="all">全部 Compose 项目</option>
        <option v-for="project in projects" :key="project" :value="project">{{ project }}</option>
      </select>
      <span class="muted">共 {{ filtered.length }} 个容器</span>
    </div>

    <div v-if="selected.size" class="card batch-bar">
      <b>已选 {{ selected.size }} 个容器</b>
      <div class="button-row">
        <button class="btn primary" :disabled="!!pending" @click="runBatch('docker.container.start', '启动', 'yellow', 'YES')">批量启动</button>
        <button class="btn" :disabled="!!pending" @click="runBatch('docker.container.stop', '停止', 'red', 'APPLY')">批量停止</button>
        <button class="btn danger" :disabled="!!pending" @click="runBatch('docker.container.rm', '删除', 'red', 'APPLY')">批量删除</button>
        <button class="btn ghost" @click="selected.clear()">清除选择</button>
      </div>
    </div>

    <div v-if="docker.error" class="card error-card">
      <b>Docker 数据不可用</b>
      <p>{{ docker.error }}</p>
      <button class="btn primary" @click="docker.load()">重新探测</button>
    </div>

    <section v-else class="card table-card">
      <div class="table-scroll desktop-table">
        <table class="docker-table">
          <thead>
            <tr>
              <th class="check-col"><input type="checkbox" :checked="allSelected" @change="toggleAll" /></th>
              <th>容器</th>
              <th>镜像</th>
              <th>状态</th>
              <th>端口</th>
              <th>Compose</th>
              <th>创建时间</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in filtered" :key="row.fullId">
              <td><input type="checkbox" :checked="selected.has(row.fullId)" @change="toggleSelected(row.fullId)" /></td>
              <td>
                <div class="container-name">{{ row.name }}</div>
                <div class="container-id">{{ row.id }}</div>
              </td>
              <td class="image-cell" :title="row.image">{{ row.image }}</td>
              <td>
                <span class="state-pill" :class="row.state === 'running' ? 'ok' : 'warn'">{{ row.status || row.state }}</span>
              </td>
              <td class="ports-cell">{{ row.ports }}</td>
              <td>{{ row.project || '—' }}</td>
              <td class="time-cell">{{ row.created }}</td>
              <td>
                <div class="row-actions">
                  <button v-if="row.state === 'running'" class="btn mini" :disabled="!!pending" @click="runContainerAction(row, 'docker.container.stop', '停止', 'red', 'APPLY')">停止</button>
                  <button v-else class="btn mini primary" :disabled="!!pending" @click="runContainerAction(row, 'docker.container.start', '启动', 'yellow', 'YES')">启动</button>
                  <button class="btn mini" :disabled="!!pending" @click="runContainerAction(row, 'docker.container.restart', '重启', 'red', 'APPLY')">重启</button>
                  <button class="btn mini" @click="openLogs(row)">日志</button>
                  <button v-if="row.state === 'running'" class="btn mini primary" @click="openExec(row)">终端</button>
                  <button v-if="row.state === 'running'" class="btn mini" @click="openCommand(row)">命令</button>
                  <button class="btn mini" @click="openDetail(row)">详情</button>
                  <button class="btn mini" @click="openMenu(row)">更多</button>
                </div>
              </td>
            </tr>
            <tr v-if="!filtered.length">
              <td colspan="8" class="empty-row">{{ docker.loading ? '正在读取容器…' : '没有符合条件的容器' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mobile-cards">
        <article v-for="row in filtered" :key="row.fullId" class="container-card">
          <div class="card-top">
            <div>
              <b>{{ row.name }}</b>
              <small>{{ row.id }} · {{ row.image }}</small>
            </div>
            <span class="state-pill" :class="row.state === 'running' ? 'ok' : 'warn'">{{ row.status || row.state }}</span>
          </div>
          <div class="card-meta">
            <span>端口：{{ row.ports }}</span>
            <span>项目：{{ row.project || '—' }}</span>
            <span>创建：{{ row.created }}</span>
          </div>
          <div class="row-actions">
            <button v-if="row.state === 'running'" class="btn mini" @click="runContainerAction(row, 'docker.container.stop', '停止', 'red', 'APPLY')">停止</button>
            <button v-else class="btn mini primary" @click="runContainerAction(row, 'docker.container.start', '启动', 'yellow', 'YES')">启动</button>
            <button class="btn mini" @click="runContainerAction(row, 'docker.container.restart', '重启', 'red', 'APPLY')">重启</button>
            <button class="btn mini" @click="openLogs(row)">日志</button>
            <button v-if="row.state === 'running'" class="btn mini primary" @click="openExec(row)">终端</button>
            <button v-if="row.state === 'running'" class="btn mini" @click="openCommand(row)">命令</button>
            <button class="btn mini" @click="openDetail(row)">详情</button>
            <button class="btn mini" @click="openMenu(row)">更多</button>
          </div>
        </article>
      </div>
    </section>
    </template>

    <OverviewTab v-if="tab === 'overview'" @navigate="navigateTab" />
    <ImagesTab v-if="tab === 'images'" />
    <VolumesTab v-if="tab === 'volumes'" />
    <NetworksTab v-if="tab === 'networks'" />
    <ComposeTab v-if="tab === 'compose'" />
    <RegistryTab v-if="tab === 'registry'" />
    <SettingsTab v-if="tab === 'settings'" />

    <Modal :open="logsOpen" :title="`容器日志 · ${logsRow?.name ?? ''}`" width="860px" @close="logsOpen = false">
      <div class="modal-toolbar">
        <select v-model="logsTail" :disabled="logsLoading" @change="loadLogs">
          <option value="100">最近 100 行</option>
          <option value="500">最近 500 行</option>
          <option value="1000">最近 1000 行</option>
          <option value="all">全部</option>
        </select>
        <button class="btn mini" :disabled="logsLoading" @click="loadLogs">{{ logsLoading ? '读取中…' : '重新读取' }}</button>
      </div>
      <StateView
        v-if="logsLoading"
        variant="loading"
        title="正在读取容器日志"
        message="日志来自 Docker 引擎，大日志可能需要等待。"
      />
      <StateView
        v-else-if="logsError"
        variant="error"
        title="容器日志读取失败"
        :message="logsError"
        retry-label="重新读取"
        @retry="loadLogs"
      />
      <pre v-else class="logs-pre">{{ logsData || '暂无日志' }}</pre>
    </Modal>

    <Modal :open="detailOpen" :title="`容器详情 · ${detailRow?.name ?? ''}`" width="820px" @close="closeDetail">
      <div v-if="detailLoading" class="muted">正在读取容器配置…</div>
      <div v-else-if="detailData" class="detail-grid">
        <section v-if="detailRow?.state === 'running'">
          <div class="detail-section-head">
            <h3>实时资源</h3>
          </div>
          <div v-if="statsError" class="inline-error">{{ statsError }}</div>
          <div v-else-if="statsData" class="stats-grid">
            <div class="metric-tile"><span>CPU</span><b>{{ statsData.cpuPercent.toFixed(1) }}%</b></div>
            <div class="metric-tile"><span>内存</span><b>{{ formatBytes(statsData.memoryUsed) }} / {{ formatBytes(statsData.memoryLimit) }}</b><small>{{ statsData.memoryPercent.toFixed(1) }}%</small></div>
            <div class="metric-tile"><span>网络入/出</span><b>{{ formatBytes(statsData.networkRx) }} / {{ formatBytes(statsData.networkTx) }}</b></div>
            <div class="metric-tile"><span>磁盘读/写</span><b>{{ formatBytes(statsData.blockRead) }} / {{ formatBytes(statsData.blockWrite) }}</b></div>
            <div class="metric-tile"><span>进程数</span><b>{{ statsData.pids }}</b></div>
            <div class="stats-chart-grid">
              <StatsChart label="CPU 使用率" :values="cpuHistory" :display="`${statsData.cpuPercent.toFixed(1)}%`" color="#5b8cff" :max="100" />
              <StatsChart label="内存使用率" :values="memoryHistory" :display="`${statsData.memoryPercent.toFixed(1)}%`" color="#22c55e" :max="100" />
              <StatsChart label="网络入站速率" :values="networkInHistory" :display="`${formatBytes(latestStatsSample?.netIn ?? 0)}/s`" color="#f59e0b" />
              <StatsChart label="网络出站速率" :values="networkOutHistory" :display="`${formatBytes(latestStatsSample?.netOut ?? 0)}/s`" color="#06b6d4" />
              <StatsChart label="磁盘读取速率" :values="diskReadHistory" :display="`${formatBytes(latestStatsSample?.diskRead ?? 0)}/s`" color="#a855f7" />
              <StatsChart label="磁盘写入速率" :values="diskWriteHistory" :display="`${formatBytes(latestStatsSample?.diskWrite ?? 0)}/s`" color="#ef4444" />
            </div>
          </div>
          <p v-else class="muted">正在读取实时资源…</p>
        </section>
        <section>
          <h3>挂载目录</h3>
          <div v-for="mount in detailMounts" :key="String(mount.Source ?? mount.Destination)" class="detail-line">
            <b>{{ mount.Source ?? '—' }}</b><span>→ {{ mount.Destination ?? '—' }}（{{ mount.Type ?? 'volume' }}）</span>
          </div>
          <p v-if="!detailMounts.length" class="muted">没有挂载目录。</p>
        </section>
        <section>
          <h3>端口映射</h3>
          <div v-for="port in detailPorts" :key="port.key" class="detail-line">
            <b>{{ port.key }}</b><span>{{ port.bindings.length ? JSON.stringify(port.bindings) : '未发布' }}</span>
          </div>
        </section>
        <section>
          <h3>环境变量</h3>
          <div v-for="env in detailEnv" :key="env" class="detail-line"><span>{{ env }}</span></div>
        </section>
        <section class="detail-json">
          <h3>原始配置</h3>
          <pre>{{ JSON.stringify(detailData, null, 2) }}</pre>
        </section>
      </div>
    </Modal>

    <Modal :open="menuOpen" :title="`更多操作 · ${menuRow?.name ?? ''}`" width="420px" @close="menuOpen = false">
      <div class="menu-list">
        <button v-if="menuRow?.state === 'running'" class="btn primary" @click="menuOpen = false; menuRow && openExec(menuRow)">打开容器终端</button>
        <button v-if="menuRow?.state === 'running'" class="btn" @click="menuOpen = false; menuRow && openCommand(menuRow)">一次性执行命令</button>
        <button class="btn" @click="menuRow && openRename(menuRow)">重命名容器</button>
        <button class="btn" @click="menuRow && openCommit(menuRow)">制作镜像</button>
        <button class="btn danger" @click="menuRow && runContainerAction(menuRow, 'docker.container.rm', '删除', 'red', 'APPLY'); menuOpen = false">删除容器</button>
      </div>
    </Modal>

    <Modal :open="renameOpen" title="重命名容器" width="460px" @close="renameOpen = false">
      <label class="form-field">
        <span>新容器名称</span>
        <input v-model="renameValue" placeholder="例如 wechat-viewer" />
      </label>
      <p class="help-text">只修改 Docker 容器名称，不移动数据目录；依赖旧名称的脚本需要同步调整。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="renameOpen = false">取消</button>
        <button class="btn primary" @click="saveRename">保存并重命名</button>
      </div>
    </Modal>

    <Modal :open="commitOpen" title="制作容器镜像" width="520px" @close="commitOpen = false">
      <div class="form-grid">
        <label class="form-field">
          <span>镜像仓库名</span>
          <input v-model="commitRepo" placeholder="fnbox/emby" />
        </label>
        <label class="form-field">
          <span>标签</span>
          <input v-model="commitTag" placeholder="latest" />
        </label>
      </div>
      <p class="help-text">把当前容器文件系统提交为本地镜像，不会推送远程仓库。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="commitOpen = false">取消</button>
        <button class="btn primary" @click="saveCommit">制作镜像</button>
      </div>
    </Modal>

    <ContainerExecModal :open="execOpen" :container="execRow" @close="execOpen = false" />
    <ContainerCommandModal :open="commandOpen" :container="commandRow" @close="commandOpen = false" />
  </section>
</template>

<style scoped>
.docker-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.page-toolbar h1 { margin: 0 0 4px; font-size: 22px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 12px; }
.toolbar-actions { display: flex; align-items: center; gap: 10px; }
.stat-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
.stat-tile { text-align: left; border: 1px solid var(--line); background: var(--panel); border-radius: var(--radius); padding: 15px; display: grid; gap: 6px; color: var(--text); box-shadow: var(--shadow); }
.stat-tile:hover, .stat-tile.active { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 13%, transparent); }
.stat-tile span { color: var(--muted); font-size: 12px; }
.stat-tile b { font-size: 24px; font-variant-numeric: tabular-nums; }
.stat-tile b.ok { color: var(--ok); }
.stat-tile b.warn { color: var(--warn); }
.filter-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.search-input { flex: 1; min-width: 240px; border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 8px 11px; }
.filter-bar select { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 8px 10px; }
.batch-bar { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; border-color: color-mix(in srgb, var(--accent) 35%, var(--line)); background: var(--accent-soft); }
.button-row { display: flex; gap: 8px; flex-wrap: wrap; }
.table-card { padding: 0; overflow: hidden; }
.table-scroll { overflow: auto; }
.docker-table { width: 100%; min-width: 1080px; border-collapse: collapse; font-size: 13px; }
.docker-table th { position: sticky; top: 0; z-index: 1; text-align: left; background: var(--panel-soft); color: var(--muted); font-weight: 700; padding: 10px 12px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.docker-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.docker-table tbody tr:hover { background: var(--panel-soft); }
.check-col { width: 38px; }
.actions-col { width: 430px; }
.container-name { font-weight: 700; white-space: nowrap; }
.container-id { color: var(--muted); font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.image-cell { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ports-cell { max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.time-cell { white-space: nowrap; color: var(--muted); font-size: 12px; }



.modal-toolbar { display: flex; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
.modal-toolbar select { border: 1px solid var(--line); background: var(--panel); border-radius: 9px; padding: 7px 9px; }
.logs-pre { margin: 0; max-height: 56vh; overflow: auto; padding: 13px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
.detail-grid { display: grid; gap: 16px; }
.detail-grid h3 { margin: 0 0 8px; font-size: 14px; }
.detail-section-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
.detail-section-head h3 { margin: 0; }
.stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; min-width: 0; }
.stats-chart-grid { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 2px; }
.metric-tile { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); padding: 11px 12px; display: grid; gap: 5px; min-width: 0; }
.metric-tile span { color: var(--muted); font-size: 11px; }
.metric-tile b { font-size: 14px; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.metric-tile small { color: var(--muted); font-size: 11px; }
.inline-error { color: var(--bad); font-size: 12px; margin-bottom: 8px; }
.detail-line { display: grid; grid-template-columns: minmax(120px, 1fr) 2fr; gap: 10px; padding: 7px 0; border-bottom: 1px solid var(--line); font-size: 12px; }
.detail-line span { color: var(--muted); word-break: break-all; }
.detail-json pre { max-height: 320px; overflow: auto; margin: 0; padding: 12px; border-radius: 10px; background: var(--panel-soft); border: 1px solid var(--line); font: 12px/1.6 ui-monospace, monospace; }
.menu-list { display: grid; gap: 10px; }
.menu-list .btn { width: 100%; justify-content: flex-start; }

.form-field input { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); }
.form-grid { display: grid; grid-template-columns: 1fr 140px; gap: 12px; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; }

@media (max-width: 1100px) { .stat-grid { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 900px) {
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; padding: 12px; }
  .container-card { border: 1px solid var(--line); border-radius: var(--radius-sm); padding: 13px; background: var(--panel-soft); display: grid; gap: 10px; }
  .card-top { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
  .card-top b { display: block; }
  .card-top small { color: var(--muted); word-break: break-all; }
  .card-meta { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
  .row-actions { gap: 6px; }
  .form-grid { grid-template-columns: 1fr; }
  .detail-line { grid-template-columns: 1fr; gap: 3px; }
  .stats-grid { grid-template-columns: 1fr; }
  .stats-chart-grid { grid-template-columns: 1fr; }
}
</style>
