<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import StateView from '../components/StateView.vue';
import Modal from '../components/Modal.vue';
import { ApiError } from '../api/client';
import { useUiStore } from '../stores/ui';
import { fetchDatabases, runDatabaseQuery, type DatabaseInstance, type DatabaseQueryResult } from '../api/databases';
import { useAsyncState } from '../composables/useAsyncState';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import { databaseWriteWarning, detectDatabaseWrite } from '../utils/database-query';

const ui = useUiStore();
const databaseState = useAsyncState<DatabaseInstance[]>([]);
const { data, loading, error, run } = databaseState;

const forbidden = ref(false);
const capability = ref(false);
const queryModalOpen = ref(false);
const selected = ref<DatabaseInstance | null>(null);
const database = ref('');
const query = ref('');
const querying = ref(false);
const queryError = ref('');
const result = ref<DatabaseQueryResult | null>(null);
let queryController: AbortController | null = null;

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

const databases = computed(() => data.value ?? []);
const runningCount = computed(() => databases.value.filter((item) => item.running).length);
const engineCount = computed(() => new Set(databases.value.map((item) => item.engine)).size);
const writeQuery = computed(() => selected.value ? detectDatabaseWrite(selected.value.engine, query.value) : false);
const showInitialLoading = computed(() => loading.value && databases.value.length === 0);
const showInitialError = computed(() => Boolean(error.value) && databases.value.length === 0 && !forbidden.value && !capability.value);
const showForbidden = computed(() => forbidden.value && databases.value.length === 0);
const showCapability = computed(() => capability.value && databases.value.length === 0);

function engineLabel(engine: string): string {
  return engineLabels[engine] ?? engine;
}

function portText(db: DatabaseInstance): string {
  if (!db.ports.length) return '未映射端口';
  return db.ports.map((port) => port.host ? `${port.host}→${port.container}` : port.container).join('，');
}

async function load(silent = false): Promise<void> {
  forbidden.value = false;
  capability.value = false;
  await run(async (signal) => {
    try {
      return await fetchDatabases(signal);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) forbidden.value = true;
      if (caught instanceof ApiError && (caught.code === 'FNBOX_CAPABILITY' || caught.status === 503)) capability.value = true;
      throw caught;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

function openQuery(db: DatabaseInstance): void {
  selected.value = db;
  database.value = db.credentials.database ?? '';
  query.value = templates[db.engine] ?? '';
  result.value = null;
  queryError.value = '';
  queryModalOpen.value = true;
}

function closeQueryModal(): void {
  if (querying.value) return;
  queryModalOpen.value = false;
}

function useTemplate(): void {
  if (!selected.value) return;
  query.value = templates[selected.value.engine] ?? '';
  result.value = null;
  queryError.value = '';
}

async function executeQuery(): Promise<void> {
  if (!selected.value || querying.value) return;
  const queryText = query.value.trim();
  if (!queryText) {
    queryError.value = '请输入查询内容';
    return;
  }
  if (queryText.length > 8000) {
    queryError.value = '查询内容不能超过 8000 字符';
    return;
  }

  const write = detectDatabaseWrite(selected.value.engine, queryText);
  if (write) {
    const confirmed = await ui.confirmAction({
      title: '确认执行数据库写操作？',
      detail: `${databaseWriteWarning(selected.value.engine)} 该操作会直接修改数据库数据，服务端会再次要求 APPLY 并写入审计。`,
      tone: 'danger',
      confirmLabel: '确认执行写操作'
    });
    if (!confirmed) return;
  }

  querying.value = true;
  queryError.value = '';
  result.value = null;
  queryController = new AbortController();
  try {
    result.value = await runDatabaseQuery(selected.value.id, {
      query: queryText,
      database: database.value.trim() || undefined,
      confirm: write ? 'APPLY' : undefined,
      timeout: 30
    }, queryController.signal);
    ui.toast('查询执行完成', 'ok');
  } catch (caught) {
    if (queryController.signal.aborted) return;
    const message = caught instanceof ApiError
      ? `${caught.message}${caught.hint ? `：${caught.hint}` : ''}`
      : caught instanceof Error ? caught.message : '查询失败';
    queryError.value = message;
    ui.toast(message, 'bad');
  } finally {
    querying.value = false;
    queryController = null;
  }
}

useAutoRefresh(() => void load(true), 15_000, { immediate: false });
onMounted(() => void load());
onBeforeUnmount(() => queryController?.abort());
</script>

<template>
  <section class="databases-page">
    <div class="card page-toolbar">
      <div>
        <h1>数据库管理</h1>
        <p>自动识别 Docker 中的 MySQL、MariaDB、PostgreSQL、Redis 与 MongoDB；查询通过容器内官方客户端执行，不经过宿主 shell。</p>
      </div>
      <div class="toolbar-actions">
        <span class="auto-hint">15 秒静默更新</span>
        <router-link class="btn ghost" to="/docker">Docker 容器管理</router-link>
      </div>
    </div>

    <div class="card readonly-banner" role="note">
      <b>数据库域边界</b>
      <span>本页只展示数据库实例并提供受控查询；容器启动、重启和停止统一在 Docker 页按计划、影响说明、确认词和审计流程执行。写查询必须经过管理员、CSRF、APPLY 确认、超时与输出截断，审计不记录完整查询文本。</span>
    </div>

    <StateView
      v-if="showForbidden"
      variant="forbidden"
      title="没有访问数据库列表的权限"
      message="当前会话未获得数据库读取权限，请联系管理员确认飞牛网关身份与应用授权。"
      @retry="load()"
    >
      <template #actions>
        <button class="btn primary" type="button" @click="load()">重新加载</button>
      </template>
    </StateView>
    <StateView
      v-else-if="showCapability"
      variant="capability"
      title="Docker 能力当前不可用"
      message="数据库实例由 Docker 容器发现；请确认 Docker 服务和应用访问权限后重试。本页不会伪造数据库实例。"
      @retry="load()"
    >
      <template #actions>
        <button class="btn primary" type="button" @click="load()">重新加载</button>
        <router-link class="btn ghost" to="/docker">前往 Docker</router-link>
      </template>
    </StateView>
    <StateView
      v-else-if="showInitialError"
      variant="error"
      title="数据库实例加载失败"
      :message="error"
      @retry="load()"
    />
    <StateView
      v-else-if="showInitialLoading"
      variant="loading"
      title="正在读取数据库实例…"
      message="正在通过 Docker 容器元数据识别数据库引擎、端口和凭据状态。"
    />

    <template v-else>
      <div v-if="forbidden && databases.length" class="card inline-error">
        <b>数据库刷新被拒绝</b>
        <p>当前会话没有数据库读取权限，已保留上一次成功快照。</p>
        <button class="btn primary" :disabled="loading" @click="load()">重新加载</button>
      </div>
      <div v-else-if="capability && databases.length" class="card inline-error">
        <b>Docker 能力刷新失败</b>
        <p>当前无法读取 Docker 容器状态，已保留上一次成功快照。</p>
        <button class="btn primary" :disabled="loading" @click="load()">重新加载</button>
      </div>
      <div v-else-if="error && databases.length" class="card inline-error">
        <b>数据库刷新失败</b>
        <p>{{ error }}</p>
        <button class="btn primary" :disabled="loading" @click="load()">重新加载</button>
      </div>

      <div class="stat-grid">
        <div class="card stat-card"><span>数据库实例</span><b>{{ databases.length }}</b><em>来自 Docker 容器发现</em></div>
        <div class="card stat-card"><span>运行中</span><b>{{ runningCount }}</b><em>仅统计当前运行容器</em></div>
        <div class="card stat-card"><span>引擎类型</span><b>{{ engineCount }}</b><em>MySQL / MariaDB / PostgreSQL / Redis / MongoDB</em></div>
        <div class="card stat-card"><span>执行方式</span><b class="compact-value">容器内 Exec</b><em>查询受超时、长度和输出上限约束</em></div>
      </div>

      <section v-if="databases.length" class="card table-card">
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
                    <button class="btn mini primary" type="button" @click="openQuery(db)">查询</button>
                  </div>
                </td>
              </tr>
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
              <button class="btn mini primary" type="button" @click="openQuery(db)">查询</button>
            </div>
          </article>
        </div>
      </section>

      <StateView
        v-else
        variant="empty"
        title="未发现数据库容器"
        message="请先在 Docker 页部署 MySQL、MariaDB、PostgreSQL、Redis 或 MongoDB；数据库页不会直接创建或启停容器。"
      >
        <template #actions>
          <router-link class="btn primary" to="/docker">前往 Docker 部署</router-link>
        </template>
      </StateView>
    </template>

    <Modal :open="queryModalOpen" :title="selected ? `数据库查询 · ${selected.name}` : '数据库查询'" width="760px" @close="closeQueryModal">
      <div v-if="selected" class="query-meta">
        <span class="engine-pill">{{ engineLabel(selected.engine) }} {{ selected.version }}</span>
        <span class="muted small">{{ selected.image }}</span>
        <span class="muted small">容器 ID：{{ selected.id }}</span>
      </div>
      <label class="form-field"><span>数据库 / Schema（可选）</span><input v-model="database" :placeholder="selected?.credentials.database || '使用容器默认库'" /></label>
      <label class="form-field">
        <span>查询内容</span>
        <textarea
          v-model="query"
          rows="8"
          maxlength="8000"
          class="query-editor"
          :placeholder="selected?.engine === 'redis' ? '例如 INFO keyspace' : selected?.engine === 'mongodb' ? '例如 db.adminCommand({ listDatabases: 1 })' : '输入 SQL'"
        ></textarea>
      </label>
      <div class="query-toolbar">
        <button class="btn mini" type="button" @click="useTemplate">填入示例</button>
        <span v-if="writeQuery" class="write-warning" role="status">{{ databaseWriteWarning(selected?.engine ?? 'unknown') }}</span>
        <span class="char-count" :class="{ over: query.length > 8000 }">{{ query.length }}/8000</span>
      </div>
      <div v-if="queryError" class="card query-error" role="alert">
        <b>查询失败</b>
        <p>{{ queryError }}</p>
      </div>
      <div v-if="result" class="result-meta">
        <span class="state-pill" :class="result.write ? 'warn' : 'ok'">{{ result.write ? '写查询已执行' : '只读查询' }}</span>
        <span class="muted small">退出码 {{ result.exitCode }}</span>
        <span class="muted small">{{ result.durationMs }} ms</span>
        <span v-if="result.truncated" class="warn-text">输出超过 256KiB，仅保留末尾内容</span>
      </div>
      <pre v-if="result" class="query-output" :class="{ error: result.exitCode !== 0 }">{{ result.output || '（无输出）' }}</pre>
      <div class="modal-actions">
        <button class="btn ghost" type="button" :disabled="querying" @click="closeQueryModal">关闭</button>
        <button class="btn primary" type="button" :disabled="querying || !query.trim()" @click="executeQuery">{{ querying ? '执行中…' : '执行查询' }}</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.databases-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.auto-hint { display: inline-flex; gap: 7px; align-items: center; color: var(--muted); font-size: 12px; font-weight: 700; }
.auto-hint::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 4px color-mix(in srgb, var(--ok) 14%, transparent); }
.readonly-banner { display: grid; gap: 6px; padding: 14px 16px; border-left: 4px solid var(--accent); background: color-mix(in srgb, var(--accent) 7%, var(--panel)); }
.readonly-banner b { font-size: 13px; }
.readonly-banner span { color: var(--muted); font-size: 12px; line-height: 1.6; }
.inline-error { display: grid; gap: 8px; padding: 14px 16px; border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.inline-error p { margin: 0; color: var(--muted); font-size: 13px; }
.inline-error .btn { justify-self: start; }
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 8px; padding: 16px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; letter-spacing: -.02em; }
.stat-card b.compact-value { font-size: 19px; padding-top: 4px; }
.stat-card em { color: var(--muted); font-size: 11px; font-style: normal; line-height: 1.45; }
.table-card { padding: 0; overflow: hidden; }

.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 12px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 11px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.actions-col { width: 120px; }
.row-actions { flex-wrap: nowrap; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }

.engine-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 9px; font-size: 12px; font-weight: 750; white-space: nowrap; color: var(--accent); background: var(--accent-soft); }
.port-cell { max-width: 220px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; word-break: break-all; }
.cred-line { font-size: 12px; color: var(--muted); line-height: 1.55; }

.query-meta { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.query-editor { width: 100%; resize: vertical; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--text); padding: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.6; }
.query-toolbar { display: flex; align-items: center; gap: 10px; margin: 8px 0 12px; flex-wrap: wrap; }
.write-warning { color: #b45309; font-size: 12px; font-weight: 750; }
.char-count { margin-left: auto; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.char-count.over { color: var(--bad); font-weight: 800; }
.query-error { margin-bottom: 12px; padding: 12px 14px; border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.query-error p { margin: 4px 0 0; color: var(--muted); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.result-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.warn-text { color: #b45309; font-size: 12px; font-weight: 750; }
.query-output { max-height: 280px; overflow: auto; margin: 0 0 12px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: #0b1220; color: #d1fae5; font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
.query-output.error { color: #fecaca; }
@media (max-width: 860px) {
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; padding: 12px; }
  .mobile-item { border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); }
  .mobile-head { align-items: flex-start; }
  .mobile-meta { display: grid; gap: 4px; }
  .char-count { margin-left: 0; }
}
@media (max-width: 520px) { .stat-grid { grid-template-columns: 1fr; } }
</style>
