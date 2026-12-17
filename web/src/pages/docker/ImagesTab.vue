<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import StateView from '../../components/StateView.vue';
import { useDockerResourcesStore, type DockerImageRow } from '../../stores/dockerResources';
import { useUiStore } from '../../stores/ui';
import { nativeDockerAction } from '../../api/docker';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const store = useDockerResourcesStore();
const ui = useUiStore();

const query = ref('');
const pending = ref('');
const pullOpen = ref(false);
const pullRef = ref('');
const pullSaving = ref(false);
const importOpen = ref(false);
const importPath = ref('');
const importSaving = ref(false);
const exportOpen = ref(false);
const exportRow = ref<DockerImageRow | null>(null);
const exportPath = ref('');
const exportSaving = ref(false);
const inspectOpen = ref(false);
const inspectRow = ref<DockerImageRow | null>(null);
const inspectData = ref<unknown>(null);
const inspectError = ref('');
const inspectLoading = ref(false);

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return store.images.filter((image) => {
    if (!keyword) return true;
    return `${image.ref} ${image.tags.join(' ')} ${image.shortId} ${image.id}`.toLowerCase().includes(keyword);
  });
});

const usedCount = computed(() => store.images.filter((image) => image.containers > 0).length);
const totalSize = computed(() => store.images.reduce((sum, image) => sum + image.sizeBytes, 0));

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

async function runAction(action: string, params: Record<string, unknown>, label: string, risk: 'yellow' | 'red', confirmWord: 'YES' | 'APPLY'): Promise<boolean> {
  if (pending.value) return false;
  const impact = risk === 'red'
    ? [
      `目标动作：${label}；动作标识：${action}`,
      '删除或清理后，镜像层需要重新拉取或构建；依赖该镜像的容器可能无法继续启动。',
      '后端独立校验管理员、CSRF、APPLY 确认词和原生动作审计；本操作不自动删除容器或卷数据。',
    ]
    : [
      `目标动作：${label}；动作标识：${action}`,
      '该操作会访问 Docker 引擎或 NAS 文件路径，可能需要等待一段时间。',
      '后端独立校验管理员、CSRF、YES 确认词和原生动作审计；执行结果以 Docker 读回和 toast 为准。',
    ];
  const ok = await ui.confirmAction({
    title: `确认${label}？`,
    detail: risk === 'red' ? '该操作会立即改变本地镜像，删除后需要重新拉取或构建。' : '该操作会访问 Docker 引擎或 NAS 文件路径，可能需要等待一段时间。',
    tone: risk === 'red' ? 'danger' : 'warn',
    confirmLabel: risk === 'red' ? '确认执行' : '确认',
    impact,
    requireConfirmWord: true,
    confirmWord,
    confirmWordLabel: confirmWord
  });
  if (!ok) return false;
  pending.value = action;
  try {
    await nativeDockerAction(action, params, confirmWord);
    ui.toast(`${label}已完成`, 'ok');
    await store.load('images', { soft: true });
    return true;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : `${label}失败`, 'bad');
    return false;
  } finally {
    pending.value = '';
  }
}

function openPull(): void {
  pullRef.value = '';
  pullOpen.value = true;
}

async function submitPull(): Promise<void> {
  const ref = pullRef.value.trim();
  if (!ref) {
    ui.toast('请填写镜像引用，例如 nginx:latest', 'bad');
    return;
  }
  pullSaving.value = true;
  try {
    const ok = await runAction('docker.image.pull', { ref }, `拉取镜像 ${ref}`, 'yellow', 'YES');
    if (ok) pullOpen.value = false;
  } finally {
    pullSaving.value = false;
  }
}

async function submitImport(): Promise<void> {
  const filePath = importPath.value.trim();
  if (!filePath) {
    ui.toast('请填写 NAS 上的镜像 tar 文件路径', 'bad');
    return;
  }
  importSaving.value = true;
  try {
    const ok = await runAction('docker.image.load', { fields: { filePath } }, '导入镜像', 'yellow', 'YES');
    if (ok) importOpen.value = false;
  } finally {
    importSaving.value = false;
  }
}

function openExport(row: DockerImageRow): void {
  exportRow.value = row;
  exportPath.value = `/vol1/@appdata/fnbox/exports/${row.shortId}.tar`;
  exportOpen.value = true;
}

async function submitExport(): Promise<void> {
  if (!exportRow.value) return;
  const filePath = exportPath.value.trim();
  if (!filePath) {
    ui.toast('请填写导出文件路径', 'bad');
    return;
  }
  exportSaving.value = true;
  try {
    const ok = await runAction('docker.image.save', { fields: { imageId: exportRow.value.id, filePath } }, `导出镜像 ${exportRow.value.ref}`, 'yellow', 'YES');
    if (ok) exportOpen.value = false;
  } finally {
    exportSaving.value = false;
  }
}

async function openInspect(row: DockerImageRow): Promise<void> {
  inspectRow.value = row;
  inspectOpen.value = true;
  inspectData.value = null;
  inspectError.value = '';
  inspectLoading.value = true;
  try {
    const result = await nativeDockerAction('docker.image.inspect', { ref: row.ref }, 'YES');
    inspectData.value = (result as { result?: unknown }).result ?? result;
  } catch (error) {
    inspectError.value = error instanceof Error ? error.message : '镜像详情读取失败';
  } finally {
    inspectLoading.value = false;
  }
}

useAutoRefresh(() => store.load('images', { soft: true }), 15_000, { immediate: false });
onMounted(() => void store.load('images'));
</script>

<template>
  <section class="docker-images-tab">
    <div class="card resource-toolbar">
      <input v-model="query" class="search-input" placeholder="搜索镜像名、标签或 ID" />
      <span class="muted">共 {{ store.images.length }} 个 · 使用中 {{ usedCount }} · 合计 {{ formatBytes(totalSize) }}</span>
      <div class="toolbar-spacer button-row">
        <button class="btn" :disabled="!!pending" @click="openPull">拉取镜像</button>
        <button class="btn" :disabled="!!pending" @click="importOpen = true">导入镜像</button>
        <button class="btn danger" :disabled="!!pending" @click="runAction('docker.image.prune', {}, '清理未使用镜像', 'red', 'APPLY')">清理悬空镜像</button>
      </div>
    </div>

    <StateView
      v-if="store.error.images"
      variant="error"
      title="镜像数据不可用"
      :message="store.error.images"
      retry-label="重新探测"
      @retry="store.load('images')"
    />

    <section v-else class="card resource-table-card">
      <div class="resource-table-scroll desktop-table">
        <table class="resource-table">
          <thead>
            <tr>
              <th>镜像</th>
              <th>大小</th>
              <th>容器</th>
              <th>创建时间</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in filtered" :key="row.id">
              <td>
                <div class="cell-main">{{ row.tags.join('，') || '<none>' }}</div>
                <div class="cell-sub mono">{{ row.shortId }}</div>
              </td>
              <td>{{ row.size }}</td>
              <td>{{ row.containers }}</td>
              <td class="mono">{{ row.created }}</td>
              <td>
                <div class="resource-row-actions">
                  <button class="btn mini" :disabled="!!pending" @click="runAction('docker.image.pull', { ref: row.ref }, `拉取 ${row.ref}`, 'yellow', 'YES')">拉取</button>
                  <button class="btn mini" @click="openInspect(row)">详情</button>
                  <button class="btn mini" @click="openExport(row)">导出</button>
                  <button class="btn mini danger" :disabled="!!pending" @click="runAction('docker.image.rm', { ref: row.ref }, `删除镜像 ${row.ref}`, 'red', 'APPLY')">删除</button>
                </div>
              </td>
            </tr>
            <tr v-if="!filtered.length">
              <td colspan="5" class="resource-empty">{{ store.loading.images ? '正在读取镜像…' : '没有符合条件的镜像' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="resource-mobile-cards">
        <article v-for="row in filtered" :key="row.id" class="resource-card">
          <div class="resource-card-top">
            <div>
              <b>{{ row.tags.join('，') || '<none>' }}</b>
              <small class="mono">{{ row.shortId }}</small>
            </div>
            <span class="state-pill" :class="row.containers ? 'ok' : 'warn'">{{ row.containers ? `${row.containers} 容器` : '未使用' }}</span>
          </div>
          <div class="resource-card-meta">
            <span>大小：{{ row.size }}</span>
            <span>创建：{{ row.created }}</span>
          </div>
          <div class="resource-row-actions">
            <button class="btn mini" :disabled="!!pending" @click="runAction('docker.image.pull', { ref: row.ref }, `拉取 ${row.ref}`, 'yellow', 'YES')">拉取</button>
            <button class="btn mini" :disabled="!!pending" @click="openInspect(row)">详情</button>
            <button class="btn mini" :disabled="!!pending" @click="openExport(row)">导出</button>
            <button class="btn mini danger" :disabled="!!pending" @click="runAction('docker.image.rm', { ref: row.ref }, `删除镜像 ${row.ref}`, 'red', 'APPLY')">删除</button>
          </div>
        </article>
      </div>
    </section>

    <Modal :open="pullOpen" title="拉取镜像" width="520px" @close="pullOpen = false">
      <div class="resource-modal-grid">
        <label class="form-field">
          <span>镜像引用</span>
          <input v-model="pullRef" placeholder="例如 nginx:latest、postgres:16" />
        </label>
        <p class="help-text">会从配置的镜像仓库拉取；若镜像较大，等待时间可能超过普通接口超时。</p>
        <div class="resource-modal-actions">
          <button class="btn ghost" @click="pullOpen = false">取消</button>
          <button class="btn primary" :disabled="pullSaving" @click="submitPull">{{ pullSaving ? '提交中…' : '确认拉取' }}</button>
        </div>
      </div>
    </Modal>

    <Modal :open="importOpen" title="导入镜像" width="520px" @close="importOpen = false">
      <div class="resource-modal-grid">
        <label class="form-field">
          <span>NAS 上的 tar 路径</span>
          <input v-model="importPath" placeholder="/vol1/@appdata/fnbox/exports/image.tar" />
        </label>
        <div class="resource-modal-actions">
          <button class="btn ghost" @click="importOpen = false">取消</button>
          <button class="btn primary" :disabled="importSaving" @click="submitImport">{{ importSaving ? '导入中…' : '确认导入' }}</button>
        </div>
      </div>
    </Modal>

    <Modal :open="exportOpen" :title="`导出镜像 · ${exportRow?.ref ?? ''}`" width="560px" @close="exportOpen = false">
      <div class="resource-modal-grid">
        <label class="form-field">
          <span>导出文件路径</span>
          <input v-model="exportPath" placeholder="/vol1/@appdata/fnbox/exports/image.tar" />
        </label>
        <p class="help-text">导出为 Docker 可识别的 tar 归档；不会删除本地镜像。</p>
        <div class="resource-modal-actions">
          <button class="btn ghost" @click="exportOpen = false">取消</button>
          <button class="btn primary" :disabled="exportSaving" @click="submitExport">{{ exportSaving ? '导出中…' : '确认导出' }}</button>
        </div>
      </div>
    </Modal>

    <Modal :open="inspectOpen" :title="`镜像详情 · ${inspectRow?.ref ?? ''}`" width="820px" @close="inspectOpen = false">
      <StateView
        v-if="inspectLoading"
        variant="loading"
        title="正在读取镜像配置"
        message="正在通过 Docker 引擎读取镜像元数据。"
      />
      <StateView
        v-else-if="inspectError"
        variant="error"
        title="镜像详情读取失败"
        :message="inspectError"
        retry-label="重新读取"
        @retry="inspectRow && openInspect(inspectRow)"
      />
      <pre v-else class="resource-json">{{ JSON.stringify(inspectData, null, 2) }}</pre>
    </Modal>
  </section>
</template>

<style scoped>
.docker-images-tab { display: grid; gap: 16px; }
</style>
