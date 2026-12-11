<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import { useDockerResourcesStore, type DockerVolumeRow } from '../../stores/dockerResources';
import { useUiStore } from '../../stores/ui';
import { createDockerVolume, deleteDockerVolume } from '../../api/docker';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const store = useDockerResourcesStore();
const ui = useUiStore();

const query = ref('');
const pending = ref('');
const createOpen = ref(false);
const createSaving = ref(false);
const createName = ref('');
const createDriver = ref('local');
const detailOpen = ref(false);
const detailRow = ref<DockerVolumeRow | null>(null);

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return store.volumes.filter((volume) => {
    if (!keyword) return true;
    return `${volume.name} ${volume.driver} ${volume.mountpoint}`.toLowerCase().includes(keyword);
  });
});

async function submitCreate(): Promise<void> {
  const name = createName.value.trim();
  const driver = createDriver.value.trim() || 'local';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) {
    ui.toast('卷名称不合法：字母、数字、点、下划线、短横线', 'bad');
    return;
  }
  createSaving.value = true;
  try {
    await createDockerVolume(name, driver);
    ui.toast('数据卷已创建', 'ok');
    createOpen.value = false;
    createName.value = '';
    await store.load('volumes', { soft: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '创建数据卷失败', 'bad');
  } finally {
    createSaving.value = false;
  }
}

async function removeVolume(row: DockerVolumeRow): Promise<void> {
  if (pending.value) return;
  const ok = await ui.confirmAction({
    title: `确认删除数据卷「${row.name}」？`,
    detail: '将强制删除该卷；卷内数据不可恢复。若仍有容器挂载，Docker 可能拒绝删除，请先停止并移除相关容器。',
    tone: 'danger',
    confirmLabel: '确认删除'
  });
  if (!ok) return;
  pending.value = row.name;
  try {
    await deleteDockerVolume(row.name, true);
    ui.toast('数据卷已删除', 'ok');
    await store.load('volumes', { soft: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '删除数据卷失败', 'bad');
  } finally {
    pending.value = '';
  }
}

function openDetail(row: DockerVolumeRow): void {
  detailRow.value = row;
  detailOpen.value = true;
}

useAutoRefresh(() => store.load('volumes', { soft: true }), 15_000, { immediate: false });
onMounted(() => void store.load('volumes'));
</script>

<template>
  <section class="docker-volumes-tab">
    <div class="card resource-toolbar">
      <input v-model="query" class="search-input" placeholder="搜索卷名、驱动或挂载点" />
      <span class="muted">共 {{ store.volumes.length }} 个数据卷</span>
      <div class="toolbar-spacer button-row">
        <button class="btn primary" :disabled="!!pending" @click="createOpen = true">新建数据卷</button>
      </div>
    </div>

    <div v-if="store.error.volumes" class="card error-card">
      <b>数据卷不可用</b>
      <p>{{ store.error.volumes }}</p>
      <button class="btn primary" @click="store.load('volumes')">重新探测</button>
    </div>

    <section v-else class="card resource-table-card">
      <div class="resource-table-scroll desktop-table">
        <table class="resource-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>驱动</th>
              <th>挂载点</th>
              <th>创建时间</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in filtered" :key="row.name">
              <td><div class="cell-main">{{ row.name }}</div></td>
              <td>{{ row.driver }}</td>
              <td class="mono">{{ row.mountpoint }}</td>
              <td class="mono">{{ row.created }}</td>
              <td>
                <div class="resource-row-actions">
                  <button class="btn mini" @click="openDetail(row)">详情</button>
                  <button class="btn mini danger" :disabled="pending === row.name" @click="removeVolume(row)">删除</button>
                </div>
              </td>
            </tr>
            <tr v-if="!filtered.length">
              <td colspan="5" class="resource-empty">{{ store.loading.volumes ? '正在读取数据卷…' : '没有符合条件的数据卷' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="resource-mobile-cards">
        <article v-for="row in filtered" :key="row.name" class="resource-card">
          <div class="resource-card-top">
            <div>
              <b>{{ row.name }}</b>
              <small>{{ row.driver }} · {{ row.created }}</small>
            </div>
          </div>
          <div class="resource-card-meta">
            <span>挂载点：{{ row.mountpoint }}</span>
          </div>
          <div class="resource-row-actions">
            <button class="btn mini" @click="openDetail(row)">详情</button>
            <button class="btn mini danger" @click="removeVolume(row)">删除</button>
          </div>
        </article>
      </div>
    </section>

    <Modal :open="createOpen" title="新建数据卷" width="520px" @close="createOpen = false">
      <div class="resource-modal-grid">
        <label class="form-field">
          <span>卷名称</span>
          <input v-model="createName" placeholder="例如 app-data" />
        </label>
        <label class="form-field">
          <span>驱动</span>
          <input v-model="createDriver" placeholder="local" />
        </label>
        <p class="help-text">默认使用 Docker local 驱动；创建后可在容器挂载配置中选择该卷。</p>
        <div class="resource-modal-actions">
          <button class="btn ghost" @click="createOpen = false">取消</button>
          <button class="btn primary" :disabled="createSaving" @click="submitCreate">{{ createSaving ? '创建中…' : '确认创建' }}</button>
        </div>
      </div>
    </Modal>

    <Modal :open="detailOpen" :title="`数据卷详情 · ${detailRow?.name ?? ''}`" width="760px" @close="detailOpen = false">
      <pre class="resource-json">{{ JSON.stringify(detailRow?.raw ?? {}, null, 2) }}</pre>
    </Modal>
  </section>
</template>

<style scoped>
.docker-volumes-tab { display: grid; gap: 16px; }
.error-card { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); display: grid; gap: 8px; }
.error-card p { margin: 0; }
</style>
