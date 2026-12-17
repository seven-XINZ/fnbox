<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import StateView from '../../components/StateView.vue';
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
    const containerText = volume.containers.map((container) => `${container.name} ${container.state} ${container.destination}`).join(' ');
    return `${volume.name} ${volume.driver} ${volume.mountpoint} ${containerText}`.toLowerCase().includes(keyword);
  });
});

async function submitCreate(): Promise<void> {
  const name = createName.value.trim();
  const driver = createDriver.value.trim() || 'local';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) {
    ui.toast('卷名称不合法：字母、数字、点、下划线、短横线', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: `确认创建数据卷「${name}」？`,
    detail: '将在 Docker 中创建 local 驱动数据卷；创建后可在容器挂载配置中选择。',
    tone: 'warn',
    confirmLabel: '确认创建',
    impact: [
      `卷名称：${name}；驱动：${driver}`,
      '该操作只创建空卷，不会格式化或修改现有卷数据',
      '后端独立校验管理员、CSRF、YES 确认词和 docker.volume.create 审计',
    ],
    requireConfirmWord: true,
    confirmWord: 'YES',
    confirmWordLabel: 'YES',
  });
  if (!confirmed) return;
  createSaving.value = true;
  try {
    await createDockerVolume(name, driver, 'YES');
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
  const mountedNames = row.containers.map((container) => container.name).filter(Boolean);
  const impact = [
    `数据卷「${row.name}」将被强制删除，挂载点：${row.mountpoint || '未知'}`,
    mountedNames.length
      ? `当前仍有容器挂载：${mountedNames.join('、')}；Docker 可能拒绝删除，需先停止并移除相关容器`
      : '当前没有容器挂载该卷',
    '卷内数据不可恢复；后端独立校验管理员、CSRF、APPLY 确认词和 docker.volume.delete 审计',
  ];
  const ok = await ui.confirmAction({
    title: `确认删除数据卷「${row.name}」？`,
    detail: '将强制删除该卷；卷内数据不可恢复。若仍有容器挂载，Docker 可能拒绝删除，请先停止并移除相关容器。',
    tone: 'danger',
    confirmLabel: '确认删除',
    impact,
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY',
  });
  if (!ok) return;
  pending.value = row.name;
  try {
    await deleteDockerVolume(row.name, true, 'APPLY');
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

    <StateView
      v-if="store.error.volumes"
      variant="error"
      title="数据卷不可用"
      :message="store.error.volumes"
      retry-label="重新探测"
      @retry="store.load('volumes')"
    />

    <section v-else class="card resource-table-card">
      <div class="resource-table-scroll desktop-table">
        <table class="resource-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>驱动</th>
              <th>挂载点</th>
              <th>挂载容器</th>
              <th>创建时间</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in filtered" :key="row.name">
              <td><div class="cell-main">{{ row.name }}</div></td>
              <td>{{ row.driver }}</td>
              <td class="mono">{{ row.mountpoint }}</td>
              <td>
                <div v-if="row.containers.length" class="volume-container-list">
                  <span
                    v-for="container in row.containers"
                    :key="`${container.name}-${container.destination}`"
                    class="volume-container-chip"
                    :title="`${container.destination || '卷挂载点'} · ${container.state || '未知状态'}${container.readOnly ? ' · 只读' : ''}`"
                  >
                    {{ container.name }}
                    <small>{{ container.state || '未知' }}</small>
                  </span>
                </div>
                <span v-else class="muted">未挂载</span>
              </td>
              <td class="mono">{{ row.created }}</td>
              <td>
                <div class="resource-row-actions">
                  <button class="btn mini" @click="openDetail(row)">详情</button>
                  <button class="btn mini danger" :disabled="pending === row.name" @click="removeVolume(row)">删除</button>
                </div>
              </td>
            </tr>
            <tr v-if="!filtered.length">
              <td colspan="6" class="resource-empty">{{ store.loading.volumes ? '正在读取数据卷…' : '没有符合条件的数据卷' }}</td>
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
            <span>挂载容器：{{ row.containers.length ? row.containers.map((c) => c.name).join('、') : '未挂载' }}</span>
          </div>
          <div class="resource-row-actions">
            <button class="btn mini" @click="openDetail(row)">详情</button>
            <button class="btn mini danger" :disabled="pending === row.name" @click="removeVolume(row)">删除</button>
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
      <div class="volume-detail-summary">
        <div><b>挂载容器</b></div>
        <div v-if="detailRow?.containers.length" class="volume-container-list">
          <span
            v-for="container in detailRow.containers"
            :key="`detail-${container.name}-${container.destination}`"
            class="volume-container-chip"
            :title="`${container.destination || '卷挂载点'} · ${container.state || '未知状态'}${container.readOnly ? ' · 只读' : ''}`"
          >
            {{ container.name }}
            <small>{{ container.state || '未知' }} · {{ container.destination || '未知挂载点' }}{{ container.readOnly ? ' · 只读' : '' }}</small>
          </span>
        </div>
        <p v-else class="muted">当前没有容器挂载该数据卷。</p>
      </div>
      <pre class="resource-json">{{ JSON.stringify(detailRow?.raw ?? {}, null, 2) }}</pre>
    </Modal>
  </section>
</template>

<style scoped>
.docker-volumes-tab { display: grid; gap: 16px; }
.volume-container-list { display: flex; flex-wrap: wrap; gap: 6px; }
.volume-container-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel-soft);
  color: var(--text);
  font-size: 12px;
  white-space: nowrap;
}
.volume-container-chip small { color: var(--muted); font-size: 11px; }
.volume-detail-summary { display: grid; gap: 8px; margin-bottom: 12px; }
.volume-detail-summary p { margin: 0; }
</style>
