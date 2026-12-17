<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import StateView from '../../components/StateView.vue';
import ComposeEditorModal from './ComposeEditorModal.vue';
import { useDockerResourcesStore } from '../../stores/dockerResources';
import { useUiStore } from '../../stores/ui';
import { nativeDockerAction } from '../../api/docker';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

interface ComposeRow {
  name: string;
  status: string;
  raw: string;
  containers: string;
  config: string;
  file?: string;
  folder?: string;
  created?: number;
  orphaned: boolean;
  source: 'native' | 'derived';
  rawData?: unknown;
}

const store = useDockerResourcesStore();
const ui = useUiStore();

const query = ref('');
const pending = ref('');
const nativeRows = ref<ComposeRow[]>([]);
const nativeAvailable = ref(true);
const createOpen = ref(false);
const createSaving = ref(false);
const createProject = ref('');
const createFolder = ref('');
const createFile = ref('docker-compose.yml');
const createAutoBuild = ref(false);
const logsOpen = ref(false);
const logsRow = ref<ComposeRow | null>(null);
const logsData = ref('');
const logsLoading = ref(false);
const detailOpen = ref(false);
const detailRow = ref<ComposeRow | null>(null);
const menuOpen = ref(false);
const menuRow = ref<ComposeRow | null>(null);
const editorOpen = ref(false);
const editorRow = ref<ComposeRow | null>(null);

const rows = computed<ComposeRow[]>(() => {
  if (nativeRows.value.length) return nativeRows.value;
  return store.stacks.map((stack) => ({
    name: stack.name,
    status: stack.containers ? '部分运行' : '已停止',
    raw: stack.containers ? 'mixed' : 'stopped',
    containers: `${stack.containers} 个容器`,
    config: '容器标签推导',
    orphaned: false,
    source: 'derived' as const
  }));
});

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return rows.value.filter((row) => !keyword || `${row.name} ${row.status} ${row.config} ${row.folder ?? ''}`.toLowerCase().includes(keyword));
});

function statusLabel(raw: string): string {
  const map: Record<string, string> = {
    ready: '运行中',
    running: '运行中',
    created: '已创建',
    stopped: '已停止',
    exited: '已停止',
    failed: '启动失败',
    building: '构建中',
    starting: '启动中',
    stopping: '停止中',
    restarting: '重启中',
    mixed: '部分运行'
  };
  return map[raw.toLowerCase()] ?? raw;
}

function statusTone(raw: string): 'ok' | 'warn' | 'bad' {
  if (['ready', 'running'].includes(raw.toLowerCase())) return 'ok';
  if (['failed', 'building', 'restarting'].includes(raw.toLowerCase())) return 'bad';
  return 'warn';
}

function normalizeConfigPath(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '—';
  if (raw.startsWith('/')) return raw;
  if (raw.startsWith('vol1/')) return `/${raw}`;
  return raw;
}

function extractNativeList(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    for (const key of ['list', 'items', 'projects', 'data']) {
      if (Array.isArray(record[key])) return (record[key] as unknown[]).filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
    }
  }
  return [];
}

function normalizeNativeRow(raw: Record<string, unknown>): ComposeRow {
  const box = (raw.Containers ?? {}) as Record<string, unknown>;
  const running = Number(box.running ?? 0);
  const total = Number(box.total ?? 0);
  const status = String(raw.Status ?? (running === total && total > 0 ? 'ready' : 'mixed'));
  const file = normalizeConfigPath(raw.ConfigFiles ?? raw.configFiles);
  const folder = normalizeConfigPath(raw.Folder ?? raw.folder);
  return {
    name: String(raw.Name ?? raw.project ?? '—'),
    status: statusLabel(status),
    raw: status,
    containers: total ? `${running}/${total}` : String(raw.Containers ?? '—'),
    config: file,
    file: file === '—' ? undefined : file,
    folder: folder === '—' ? undefined : folder,
    created: Number(raw.Created ?? 0),
    orphaned: Boolean(raw.Orphaned),
    source: 'native',
    rawData: raw
  };
}

async function load(): Promise<void> {
  await store.load('stacks', { soft: true });
  try {
    const result = await nativeDockerAction('docker.compose.list', {}, 'YES');
    const list = extractNativeList((result as { result?: unknown }).result ?? result);
    nativeRows.value = list.map(normalizeNativeRow);
    nativeAvailable.value = true;
  } catch {
    nativeRows.value = [];
    nativeAvailable.value = false;
  }
}

async function runComposeAction(row: ComposeRow, action: string, label: string, risk: 'yellow' | 'red', confirmWord: 'YES' | 'APPLY'): Promise<void> {
  if (pending.value) return;
  const impact = risk === 'red'
    ? [
      `目标项目：${row.name}；动作标识：${action}`,
      '清理/删除可能移除容器、网络或项目记录；卷、镜像和目录是否保留取决于 Docker 原生动作，执行前应核对备份。',
      '后端独立校验管理员、CSRF、APPLY 确认词和原生动作审计；该操作不自动删除宿主文件。',
    ]
    : [
      `目标项目：${row.name}；动作标识：${action}`,
      '该操作会作用于项目内全部服务，服务可能短暂中断或需要重新构建。',
      '后端独立校验管理员、CSRF、YES 确认词和原生动作审计；执行结果以 Docker 读回为准。',
    ];
  const ok = await ui.confirmAction({
    title: `确认${label}「${row.name}」？`,
    detail: risk === 'red'
      ? '该操作会影响整个 Compose 项目；清理/删除可能移除容器、网络或项目记录，卷与目录是否保留取决于 Docker 动作。'
      : '该操作会作用于项目内全部服务，服务可能短暂中断。',
    tone: risk === 'red' ? 'danger' : 'warn',
    confirmLabel: risk === 'red' ? '确认执行' : '确认',
    impact,
    requireConfirmWord: true,
    confirmWord,
    confirmWordLabel: confirmWord
  });
  if (!ok) return;
  pending.value = `${action}:${row.name}`;
  try {
    await nativeDockerAction(action, { project: row.name }, confirmWord);
    ui.toast(`${label}已完成`, 'ok');
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : `${label}失败`, 'bad');
  } finally {
    pending.value = '';
  }
}

async function submitCreate(): Promise<void> {
  const projectName = createProject.value.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(projectName)) {
    ui.toast('项目名不合法：字母、数字、点、下划线、短横线', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: `确认创建 Compose 项目「${projectName}」？`,
    detail: '将通过飞牛 Docker 原生能力创建项目记录；勾选自动构建/启动时会立即执行构建和启动。',
    tone: 'warn',
    confirmLabel: '确认创建',
    impact: [
      `项目名：${projectName}；目录：${createFolder.value.trim() || 'Docker 默认目录'}；文件：${createFile.value.trim() || 'docker-compose.yml'}`,
      `创建后自动构建/启动：${createAutoBuild.value ? '是' : '否'}`,
      '后端独立校验管理员、CSRF、YES 确认词和原生动作审计；不会绕过权限直接改写宿主文件。',
    ],
    requireConfirmWord: true,
    confirmWord: 'YES',
    confirmWordLabel: 'YES',
  });
  if (!confirmed) return;
  createSaving.value = true;
  try {
    await nativeDockerAction('docker.compose.create', {
      fields: {
        project_name: projectName,
        folder: createFolder.value.trim(),
        file: createFile.value.trim() || 'docker-compose.yml',
        auto_build: createAutoBuild.value
      }
    }, 'YES');
    ui.toast('Compose 项目已创建', 'ok');
    createOpen.value = false;
    createProject.value = '';
    createFolder.value = '';
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '创建 Compose 项目失败', 'bad');
  } finally {
    createSaving.value = false;
  }
}

async function openLogs(row: ComposeRow): Promise<void> {
  logsRow.value = row;
  logsOpen.value = true;
  logsData.value = '';
  logsLoading.value = true;
  try {
    const result = await nativeDockerAction('docker.compose.log', { project: row.name }, 'YES');
    const data = (result as { result?: unknown }).result ?? result;
    logsData.value = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  } catch (error) {
    logsData.value = `日志读取失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    logsLoading.value = false;
  }
}

function openDetail(row: ComposeRow): void {
  detailRow.value = row;
  detailOpen.value = true;
}

function openEditor(row: ComposeRow): void {
  editorRow.value = row;
  editorOpen.value = true;
  menuOpen.value = false;
}

function openMenu(row: ComposeRow): void {
  menuRow.value = row;
  menuOpen.value = true;
}

function closeMenuAnd(action: () => void): void {
  menuOpen.value = false;
  action();
}

useAutoRefresh(() => load(), 15_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="docker-compose-tab">
    <div class="card resource-toolbar">
      <input v-model="query" class="search-input" placeholder="搜索 Compose 项目、状态或配置路径" />
      <span class="muted">{{ nativeAvailable ? '飞牛原生 Compose 状态' : '容器标签推导状态（原生授权不可用）' }} · 共 {{ rows.length }} 个项目</span>
      <div class="toolbar-spacer button-row">
        <button class="btn primary" :disabled="!!pending" @click="createOpen = true">创建项目</button>
      </div>
    </div>

    <StateView
      v-if="store.error.stacks"
      variant="error"
      title="Compose 数据不可用"
      :message="store.error.stacks"
      retry-label="重新探测"
      @retry="load"
    />

    <section v-else class="card resource-table-card">
      <div class="resource-table-scroll desktop-table">
        <table class="resource-table">
          <thead>
            <tr>
              <th>项目</th>
              <th>状态</th>
              <th>容器</th>
              <th>配置</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in filtered" :key="row.name">
              <td>
                <div class="cell-main">{{ row.name }}</div>
                <div v-if="row.orphaned" class="cell-sub bad-text">配置缺失或项目孤立</div>
              </td>
              <td><span class="state-pill" :class="statusTone(row.raw)">{{ row.status }}</span></td>
              <td>{{ row.containers }}</td>
              <td>
                <div class="mono config-main" :title="row.config">{{ row.config }}</div>
                <div v-if="row.folder" class="cell-sub mono">{{ row.folder }}</div>
              </td>
              <td>
                <div class="resource-row-actions">
                  <button class="btn mini primary" :disabled="!!pending" @click="openEditor(row)">编辑 YAML</button>
                  <button v-if="!['ready', 'running'].includes(row.raw.toLowerCase())" class="btn mini" :disabled="!!pending" @click="runComposeAction(row, 'docker.compose.start', '启动', 'yellow', 'YES')">启动</button>
                  <button v-else class="btn mini" :disabled="!!pending" @click="runComposeAction(row, 'docker.compose.stop', '停止', 'red', 'APPLY')">停止</button>
                  <button class="btn mini" :disabled="!!pending" @click="runComposeAction(row, 'docker.compose.restart', '重启', 'yellow', 'YES')">重启</button>
                  <button class="btn mini" @click="openLogs(row)">日志</button>
                  <button class="btn mini" @click="openMenu(row)">更多</button>
                </div>
              </td>
            </tr>
            <tr v-if="!filtered.length">
              <td colspan="5" class="resource-empty">{{ store.loading.stacks ? '正在读取 Compose 项目…' : '没有 Compose 项目；可从容器标签自动识别或手动创建' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="resource-mobile-cards">
        <article v-for="row in filtered" :key="row.name" class="resource-card">
          <div class="resource-card-top">
            <div>
              <b>{{ row.name }}</b>
              <small>{{ row.containers }} · {{ row.config }}</small>
            </div>
            <span class="state-pill" :class="statusTone(row.raw)">{{ row.status }}</span>
          </div>
          <div class="resource-row-actions">
            <button class="btn mini primary" :disabled="!!pending" @click="openEditor(row)">编辑 YAML</button>
            <button v-if="!['ready', 'running'].includes(row.raw.toLowerCase())" class="btn mini" :disabled="!!pending" @click="runComposeAction(row, 'docker.compose.start', '启动', 'yellow', 'YES')">启动</button>
            <button v-else class="btn mini" :disabled="!!pending" @click="runComposeAction(row, 'docker.compose.stop', '停止', 'red', 'APPLY')">停止</button>
            <button class="btn mini" :disabled="!!pending" @click="runComposeAction(row, 'docker.compose.restart', '重启', 'yellow', 'YES')">重启</button>
            <button class="btn mini" :disabled="!!pending" @click="openLogs(row)">日志</button>
            <button class="btn mini" :disabled="!!pending" @click="openMenu(row)">更多</button>
          </div>
        </article>
      </div>
    </section>

    <Modal :open="createOpen" title="创建 Compose 项目" width="620px" @close="createOpen = false">
      <div class="resource-modal-grid">
        <label class="form-field">
          <span>项目名称</span>
          <input v-model="createProject" placeholder="例如 my-app" />
        </label>
        <label class="form-field">
          <span>项目目录（留空使用默认 Docker 目录）</span>
          <input v-model="createFolder" placeholder="/vol1/@appdata/fnbox/docker-compose/my-app" />
        </label>
        <label class="form-field">
          <span>Compose 文件名</span>
          <input v-model="createFile" placeholder="docker-compose.yml" />
        </label>
        <label class="checkbox-field form-field">
          <input v-model="createAutoBuild" type="checkbox" />
          <span>创建后自动构建/启动</span>
        </label>
        <p class="help-text">fnbox 通过飞牛官方 Docker 与文件能力操作；保存前自动备份，不会绕过权限直接改写宿主文件。</p>
        <div class="resource-modal-actions">
          <button class="btn ghost" @click="createOpen = false">取消</button>
          <button class="btn primary" :disabled="createSaving" @click="submitCreate">{{ createSaving ? '提交中…' : '确认创建' }}</button>
        </div>
      </div>
    </Modal>

    <Modal :open="logsOpen" :title="`Compose 日志 · ${logsRow?.name ?? ''}`" width="860px" @close="logsOpen = false">
      <div v-if="logsLoading" class="muted">正在读取项目日志…</div>
      <pre v-else class="resource-json">{{ logsData || '暂无日志' }}</pre>
    </Modal>

    <Modal :open="detailOpen" :title="`Compose 详情 · ${detailRow?.name ?? ''}`" width="780px" @close="detailOpen = false">
      <pre class="resource-json">{{ JSON.stringify(detailRow?.rawData ?? detailRow ?? {}, null, 2) }}</pre>
    </Modal>

    <Modal :open="menuOpen" :title="`更多操作 · ${menuRow?.name ?? ''}`" width="420px" @close="menuOpen = false">
      <div class="menu-list">
        <button class="btn primary" @click="menuRow && openEditor(menuRow)">编辑 YAML / 升级重建</button>
        <button class="btn" :disabled="!!pending" @click="menuRow && closeMenuAnd(() => runComposeAction(menuRow, 'docker.compose.build', '构建', 'yellow', 'YES'))">构建项目</button>
        <button class="btn" @click="menuRow && closeMenuAnd(() => openDetail(menuRow))">查看详情</button>
        <button class="btn danger" :disabled="!!pending" @click="menuRow && closeMenuAnd(() => runComposeAction(menuRow, 'docker.compose.clear', '清理', 'red', 'APPLY'))">清理项目</button>
        <button class="btn danger" :disabled="!!pending" @click="menuRow && closeMenuAnd(() => runComposeAction(menuRow, 'docker.compose.delete', '删除', 'red', 'APPLY'))">删除项目</button>
      </div>
    </Modal>

    <ComposeEditorModal :open="editorOpen" :row="editorRow" @close="editorOpen = false" @saved="load" />
  </section>
</template>

<style scoped>
.docker-compose-tab { display: grid; gap: 16px; }
.bad-text { color: var(--bad); }
.config-main { max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.menu-list { display: grid; gap: 10px; }
.menu-list .btn { width: 100%; justify-content: flex-start; }
</style>
