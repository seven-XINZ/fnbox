<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import { useDockerResourcesStore, type DockerNetworkRow } from '../../stores/dockerResources';
import { useDockerStore } from '../../stores/docker';
import { useUiStore } from '../../stores/ui';
import { nativeDockerAction } from '../../api/docker';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const store = useDockerResourcesStore();
const docker = useDockerStore();
const ui = useUiStore();

const query = ref('');
const pending = ref('');
const createOpen = ref(false);
const createSaving = ref(false);
const createName = ref('');
const createDriver = ref('bridge');
const detailOpen = ref(false);
const detailRow = ref<DockerNetworkRow | null>(null);
const connectOpen = ref(false);
const connectMode = ref<'connect' | 'disconnect'>('connect');
const connectRow = ref<DockerNetworkRow | null>(null);
const connectContainer = ref('');
const connectSaving = ref(false);

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return store.networks.filter((network) => {
    if (!keyword) return true;
    return `${network.name} ${network.driver} ${network.scope} ${network.shortId}`.toLowerCase().includes(keyword);
  });
});

async function runAction(action: string, params: Record<string, unknown>, label: string, risk: 'yellow' | 'red', confirmWord: 'YES' | 'APPLY'): Promise<boolean> {
  if (pending.value) return false;
  const ok = await ui.confirmAction({
    title: `确认${label}？`,
    detail: risk === 'red' ? '删除网络前需要确保没有容器仍连接该网络；操作会立即影响网络连通性。' : '该操作会改变容器网络连接，运行中的容器可能短暂断网。',
    tone: risk === 'red' ? 'danger' : 'warn',
    confirmLabel: risk === 'red' ? '确认执行' : '确认'
  });
  if (!ok) return false;
  pending.value = action;
  try {
    await nativeDockerAction(action, params, confirmWord);
    ui.toast(`${label}已完成`, 'ok');
    await Promise.all([store.load('networks', { soft: true }), docker.load({ soft: true })]);
    return true;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : `${label}失败`, 'bad');
    return false;
  } finally {
    pending.value = '';
  }
}

async function submitCreate(): Promise<void> {
  const name = createName.value.trim();
  const driver = createDriver.value.trim() || 'bridge';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) {
    ui.toast('网络名称不合法：字母、数字、点、下划线、短横线', 'bad');
    return;
  }
  createSaving.value = true;
  try {
    const ok = await runAction('docker.network.create', { fields: { Name: name, Driver: driver } }, `创建网络 ${name}`, 'yellow', 'YES');
    if (ok) createOpen.value = false;
  } finally {
    createSaving.value = false;
  }
}

function openConnect(row: DockerNetworkRow, mode: 'connect' | 'disconnect'): void {
  connectRow.value = row;
  connectMode.value = mode;
  connectContainer.value = '';
  connectOpen.value = true;
}

async function submitConnect(): Promise<void> {
  if (!connectRow.value) return;
  const container = connectContainer.value.trim();
  if (!container) {
    ui.toast('请选择容器', 'bad');
    return;
  }
  const action = connectMode.value === 'connect' ? 'docker.network.connect' : 'docker.network.disconnect';
  const label = `${connectMode.value === 'connect' ? '连接' : '断开'}容器到 ${connectRow.value.name}`;
  connectSaving.value = true;
  try {
    const params = connectMode.value === 'connect'
      ? { fields: { NetworkID: connectRow.value.id, Container: container } }
      : { fields: { NetworkID: connectRow.value.id, Container: container, Force: false } };
    const ok = await runAction(action, params, label, 'yellow', 'YES');
    if (ok) connectOpen.value = false;
  } finally {
    connectSaving.value = false;
  }
}

function openDetail(row: DockerNetworkRow): void {
  detailRow.value = row;
  detailOpen.value = true;
}

useAutoRefresh(() => store.load('networks', { soft: true }), 15_000, { immediate: false });
onMounted(() => {
  void store.load('networks');
  if (!docker.items.length) void docker.load();
});
</script>

<template>
  <section class="docker-networks-tab">
    <div class="card resource-toolbar">
      <input v-model="query" class="search-input" placeholder="搜索网络名称、驱动或 ID" />
      <span class="muted">共 {{ store.networks.length }} 个网络</span>
      <div class="toolbar-spacer button-row">
        <button class="btn primary" :disabled="!!pending" @click="createOpen = true">新建网络</button>
      </div>
    </div>

    <div v-if="store.error.networks" class="card error-card">
      <b>网络数据不可用</b>
      <p>{{ store.error.networks }}</p>
      <button class="btn primary" @click="store.load('networks')">重新探测</button>
    </div>

    <section v-else class="card resource-table-card">
      <div class="resource-table-scroll desktop-table">
        <table class="resource-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>驱动</th>
              <th>范围</th>
              <th>容器</th>
              <th class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in filtered" :key="row.id">
              <td>
                <div class="cell-main">{{ row.name }}</div>
                <div class="cell-sub mono">{{ row.shortId }}</div>
              </td>
              <td>{{ row.driver }}</td>
              <td>{{ row.scope }}</td>
              <td>{{ row.containerCount }}</td>
              <td>
                <div class="resource-row-actions">
                  <button class="btn mini" @click="openConnect(row, 'connect')">连接容器</button>
                  <button class="btn mini" @click="openConnect(row, 'disconnect')">断开</button>
                  <button class="btn mini" @click="openDetail(row)">详情</button>
                  <button class="btn mini danger" :disabled="!!pending" @click="runAction('docker.network.rm', { fields: { NetworkID: row.id } }, `删除网络 ${row.name}`, 'red', 'APPLY')">删除</button>
                </div>
              </td>
            </tr>
            <tr v-if="!filtered.length">
              <td colspan="5" class="resource-empty">{{ store.loading.networks ? '正在读取网络…' : '没有符合条件的网络' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="resource-mobile-cards">
        <article v-for="row in filtered" :key="row.id" class="resource-card">
          <div class="resource-card-top">
            <div>
              <b>{{ row.name }}</b>
              <small class="mono">{{ row.shortId }} · {{ row.driver }} · {{ row.scope }}</small>
            </div>
            <span class="state-pill" :class="row.containerCount ? 'ok' : 'warn'">{{ row.containerCount }} 容器</span>
          </div>
          <div class="resource-row-actions">
            <button class="btn mini" @click="openConnect(row, 'connect')">连接</button>
            <button class="btn mini" @click="openConnect(row, 'disconnect')">断开</button>
            <button class="btn mini" @click="openDetail(row)">详情</button>
            <button class="btn mini danger" @click="runAction('docker.network.rm', { fields: { NetworkID: row.id } }, `删除网络 ${row.name}`, 'red', 'APPLY')">删除</button>
          </div>
        </article>
      </div>
    </section>

    <Modal :open="createOpen" title="新建网络" width="520px" @close="createOpen = false">
      <div class="resource-modal-grid">
        <label class="form-field">
          <span>网络名称</span>
          <input v-model="createName" placeholder="例如 fnbox-net" />
        </label>
        <label class="form-field">
          <span>驱动</span>
          <select v-model="createDriver">
            <option value="bridge">bridge</option>
            <option value="overlay">overlay</option>
            <option value="macvlan">macvlan</option>
            <option value="ipvlan">ipvlan</option>
          </select>
        </label>
        <div class="resource-modal-actions">
          <button class="btn ghost" @click="createOpen = false">取消</button>
          <button class="btn primary" :disabled="createSaving" @click="submitCreate">{{ createSaving ? '创建中…' : '确认创建' }}</button>
        </div>
      </div>
    </Modal>

    <Modal :open="connectOpen" :title="`${connectMode === 'connect' ? '连接容器到' : '从网络断开'} · ${connectRow?.name ?? ''}`" width="520px" @close="connectOpen = false">
      <div class="resource-modal-grid">
        <label class="form-field">
          <span>选择容器</span>
          <select v-model="connectContainer">
            <option value="">请选择容器</option>
            <option v-for="container in docker.items" :key="container.fullId" :value="container.fullId">{{ container.name }} · {{ container.state }}</option>
          </select>
        </label>
        <p class="help-text">连接使用容器完整 ID；断开操作不会删除容器或其数据。</p>
        <div class="resource-modal-actions">
          <button class="btn ghost" @click="connectOpen = false">取消</button>
          <button class="btn primary" :disabled="connectSaving" @click="submitConnect">{{ connectSaving ? '执行中…' : '确认执行' }}</button>
        </div>
      </div>
    </Modal>

    <Modal :open="detailOpen" :title="`网络详情 · ${detailRow?.name ?? ''}`" width="780px" @close="detailOpen = false">
      <pre class="resource-json">{{ JSON.stringify(detailRow?.raw ?? {}, null, 2) }}</pre>
    </Modal>
  </section>
</template>

<style scoped>
.docker-networks-tab { display: grid; gap: 16px; }
.error-card { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); display: grid; gap: 8px; }
.error-card p { margin: 0; }
.state-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 2px 9px; font-size: 12px; background: var(--panel-soft); border: 1px solid var(--line); white-space: nowrap; }
.state-pill.ok { color: var(--ok); background: var(--ok-soft); border-color: color-mix(in srgb, var(--ok) 25%, var(--line)); }
.state-pill.warn { color: var(--warn); background: var(--warn-soft); border-color: color-mix(in srgb, var(--warn) 25%, var(--line)); }
</style>
