<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Modal from '../components/Modal.vue';
import { useUiStore } from '../stores/ui';
import { fetchDatabases, runDatabaseQuery, type DatabaseInstance, type DatabaseQueryResult } from '../api/databases';
import { nativeDockerAction } from '../api/docker';
import { useAutoRefresh } from '../composables/useAutoRefresh';

const ui = useUiStore();
const router = useRouter();
const loading = ref(false);
const error = ref('');
const databases = ref<DatabaseInstance[]>([]);
const queryModalOpen = ref(false);
const selected = ref<DatabaseInstance | null>(null);
const database = ref('');
const query = ref('');
const querying = ref(false);
const result = ref<DatabaseQueryResult | null>(null);
const pendingAction = ref('');

const engineLabels: Record<string, string> = {
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  postgres: 'PostgreSQL',
  redis: 'Redis',
  mongodb: 'MongoDB',
  unknown: '数据库'
};

const templates: Record<string, string> = {
  mysql: 'SHOW DATABASES;',
  mariadb: 'SHOW DATABASES;',
  postgres: "SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname;",
  redis: 'INFO keyspace',
  mongodb: 'db.adminCommand({ listDatabases: 1 })'
};

const writePattern = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|REPLACE|RENAME)\b/i;

const runningCount = computed(() => databases.value.filter((item) => item.running).length);
const engineCount = computed(() => new Set(databases.value.map((item) => item.engine)).size);
const writeQuery = computed(() => writePattern.test(query.value));

function engineLabel(engine: string): string {
  return engineLabels[engine] ?? engine;
}

function portText(db: DatabaseInstance): string {
  if (!db.ports.length) return '未映射端口';
  return db.ports.map((port) => port.host ? `${port.host}→${port.container}` : port.container).join('，');
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    databases.value = await fetchDatabases();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '数据库实例加载失败';
  } finally {
    loading.value = false;
  }
}

function openQuery(db: DatabaseInstance): void {
  selected.value = db;
  database.value = db.credentials.database ?? '';
  query.value = templates[db.engine] ?? '';
  result.value = null;
  queryModalOpen.value = true;
}

function useTemplate(): void {
  if (!selected.value) return;
  query.value = templates[selected.value.engine] ?? '';
  result.value = null;
}

async function executeQuery(): Promise<void> {
  if (!selected.value) return;
  if (!query.value.trim()) return ui.toast('请输入查询内容', 'bad');
  if (writeQuery.value) {
    const confirmed = await ui.confirmAction({
      title: '确认执行写操作？',
      detail: '该查询包含 INSERT/UPDATE/DELETE/DROP/ALTER/CREATE 等写操作，会直接修改数据库数据。',
      tone: 'danger',
      confirmLabel: '确认执行'
    });
    if (!confirmed) return;
  }
  querying.value = true;
  result.value = null;
  try {
    result.value = await runDatabaseQuery(selected.value.id, {
      query: query.value,
      database: database.value.trim() || undefined,
      confirm: writeQuery.value ? 'APPLY' : undefined,
      timeout: 30
    });
    ui.toast('查询执行完成', 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '查询失败', 'bad');
  } finally {
    querying.value = false;
  }
}

async function containerAction(db: DatabaseInstance, action: string, label: string, risk: 'yellow' | 'red', word: 'YES' | 'APPLY'): Promise<void> {
  const confirmed = await ui.confirmAction({
    title: `确认${label}数据库「${db.name}」？`,
    detail: risk === 'red' ? '数据库服务会中断，未提交事务可能回滚。' : '数据库服务可能短暂中断，连接会自动重连。',
    tone: risk === 'red' ? 'danger' : 'warn',
    confirmLabel: risk === 'red' ? '确认执行' : '确认'
  });
  if (!confirmed) return;
  pendingAction.value = `${action}:${db.id}`;
  try {
    await nativeDockerAction(action, { id: db.id }, word);
    ui.toast(`${label}已完成`, 'ok');
    await load();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : `${label}失败`, 'bad');
  } finally {
    pendingAction.value = '';
  }
}

function openDocker(): void {
  void router.push('/docker');
}

useAutoRefresh(() => load(true), 15_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="databases-page">
    <div class="card page-toolbar">
      <div>
        <h1>数据库管理</h1>
        <p>自动识别 Docker 中的 MySQL、MariaDB、PostgreSQL、Redis 与 MongoDB；查询通过容器内官方客户端执行，不经过宿主 shell。</p>
      </div>
      <div class="toolbar-actions">
        <button class="btn ghost" @click="openDocker">容器终端</button>
      </div>
    </div>

    <div class="stat-grid">
      <div class="card stat-card"><span>数据库实例</span><b>{{ databases.length }}</b></div>
      <div class="card stat-card"><span>运行中</span><b>{{ runningCount }}</b></div>
      <div class="card stat-card"><span>引擎类型</span><b>{{ engineCount }}</b></div>
      <div class="card stat-card"><span>执行方式</span><b>容器内 Exec</b></div>
    </div>

    <div v-if="error" class="card error-card">
      <b>数据加载失败</b><p>{{ error }}</p>
      <button class="btn primary" @click="load">重新加载</button>
    </div>

    <section v-else class="card table-card">
      <div class="table-scroll desktop-table">
        <table class="data-table">
          <thead>
            <tr><th>实例</th><th>引擎</th><th>状态</th><th>端口</th><th>凭据</th><th class="actions-col">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="db in databases" :key="db.id">
              <td>
                <b>{{ db.name }}</b>
                <div class="muted small mono">{{ db.image }}</div>
              </td>
              <td><span class="engine-pill">{{ engineLabel(db.engine) }} {{ db.version }}</span></td>
              <td><span class="state-pill" :class="db.running ? 'ok' : 'muted'">{{ db.running ? '运行中' : db.state || '已停止' }}</span></td>
              <td class="port-cell">{{ portText(db) }}</td>
              <td>
                <div class="cred-line">用户：{{ db.credentials.user || '—' }}</div>
                <div class="cred-line">库：{{ db.credentials.database || '—' }}</div>
                <div class="cred-line">{{ db.credentials.hasPassword ? '密码已配置' : '未检测到密码环境变量' }}</div>
              </td>
              <td>
                <div class="row-actions">
                  <button class="btn mini primary" @click="openQuery(db)">查询</button>
                  <button v-if="!db.running" class="btn mini" :disabled="pendingAction === `docker.container.start:${db.id}`" @click="containerAction(db, 'docker.container.start', '启动', 'yellow', 'YES')">启动</button>
                  <template v-else>
                    <button class="btn mini" :disabled="pendingAction === `docker.container.restart:${db.id}`" @click="containerAction(db, 'docker.container.restart', '重启', 'yellow', 'YES')">重启</button>
                    <button class="btn mini danger" :disabled="pendingAction === `docker.container.stop:${db.id}`" @click="containerAction(db, 'docker.container.stop', '停止', 'red', 'APPLY')">停止</button>
                  </template>
                </div>
              </td>
            </tr>
            <tr v-if="!databases.length"><td colspan="6" class="empty-row">未发现数据库容器。请先在 Docker 页部署 MySQL、PostgreSQL、Redis 或 MongoDB。</td></tr>
          </tbody>
        </table>
      </div>

      <div class="mobile-cards">
        <article v-for="db in databases" :key="`m-${db.id}`" class="mobile-item">
          <div class="mobile-head">
            <b>{{ db.name }}</b>
            <span class="state-pill" :class="db.running ? 'ok' : 'muted'">{{ db.running ? '运行中' : '已停止' }}</span>
          </div>
          <div class="mobile-meta"><span>{{ engineLabel(db.engine) }} {{ db.version }}</span><span>{{ portText(db) }}</span></div>
          <p class="muted small">{{ db.image }}</p>
          <div class="row-actions">
            <button class="btn mini primary" @click="openQuery(db)">查询</button>
            <button v-if="!db.running" class="btn mini" @click="containerAction(db, 'docker.container.start', '启动', 'yellow', 'YES')">启动</button>
            <button v-else class="btn mini" @click="containerAction(db, 'docker.container.restart', '重启', 'yellow', 'YES')">重启</button>
            <button v-if="db.running" class="btn mini danger" @click="containerAction(db, 'docker.container.stop', '停止', 'red', 'APPLY')">停止</button>
          </div>
        </article>
        <div v-if="!databases.length" class="empty-row">未发现数据库容器。</div>
      </div>
    </section>

    <Modal :open="queryModalOpen" :title="selected ? `数据库查询 · ${selected.name}` : '数据库查询'" width="760px" @close="queryModalOpen = false">
      <div v-if="selected" class="query-meta">
        <span class="engine-pill">{{ engineLabel(selected.engine) }} {{ selected.version }}</span>
        <span class="muted small">{{ selected.image }}</span>
      </div>
      <label class="form-field"><span>数据库 / Schema（可选）</span><input v-model="database" :placeholder="selected.credentials.database || '使用容器默认库'" /></label>
      <label class="form-field"><span>查询内容</span>
        <textarea v-model="query" rows="8" class="query-editor" :placeholder="selected.engine === 'redis' ? '例如 INFO keyspace' : selected.engine === 'mongodb' ? '例如 db.adminCommand({ listDatabases: 1 })' : '输入 SQL'"></textarea>
      </label>
      <div class="query-toolbar">
        <button class="btn mini" type="button" @click="useTemplate">填入示例</button>
        <span v-if="writeQuery" class="write-warning">检测到写操作，执行前需二次确认</span>
      </div>
      <pre v-if="result" class="query-output" :class="{ error: result.exitCode !== 0 }">{{ result.output || '（无输出）' }}</pre>
      <div class="modal-actions">
        <button class="btn ghost" @click="queryModalOpen = false">关闭</button>
        <button class="btn primary" :disabled="querying" @click="executeQuery">{{ querying ? '执行中…' : '执行查询' }}</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.databases-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 8px; padding: 16px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; letter-spacing: -.02em; }
.table-card { padding: 0; overflow: hidden; }
.data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 12px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 11px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.actions-col { width: 230px; }
.row-actions { display: flex; gap: 6px; flex-wrap: nowrap; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.small { font-size: 12px; }
.muted { color: var(--muted); }
.engine-pill, .state-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 9px; font-size: 12px; font-weight: 750; white-space: nowrap; }
.engine-pill { color: var(--accent); background: var(--accent-soft); }
.state-pill.ok { color: #15803d; background: rgba(34, 197, 94, .13); }
.state-pill.muted { color: var(--muted); background: var(--panel-soft); }
.port-cell { max-width: 220px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; word-break: break-all; }
.cred-line { font-size: 12px; color: var(--muted); line-height: 1.55; }
.mobile-cards { display: none; }
.query-meta { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.query-editor { width: 100%; resize: vertical; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--text); padding: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.6; }
.query-toolbar { display: flex; align-items: center; gap: 10px; margin: 8px 0 12px; flex-wrap: wrap; }
.write-warning { color: #b45309; font-size: 12px; font-weight: 750; }
.query-output { max-height: 280px; overflow: auto; margin: 0 0 12px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: #0b1220; color: #d1fae5; font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
.query-output.error { color: #fecaca; }
@media (max-width: 860px) {
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; padding: 12px; }
  .mobile-item { border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); display: grid; gap: 8px; }
  .mobile-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
  .mobile-meta { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
}
@media (max-width: 520px) { .stat-grid { grid-template-columns: 1fr; } }
</style>
