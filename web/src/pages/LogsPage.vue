<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Modal from '../components/Modal.vue';
import StateView from '../components/StateView.vue';
import { ApiError } from '../api/client';
import { exportAuditLogs, fetchLogs, type LogRow, type LogSource } from '../api/logs';
import { useSessionStore } from '../stores/session';
import { useUiStore } from '../stores/ui';

const props = withDefaults(defineProps<{ initialSource?: LogSource }>(), { initialSource: 'audit' });
const ui = useUiStore();
const session = useSessionStore();
const sources: Array<{ id: LogSource; label: string; hint: string }> = [
  { id: 'events', label: '系统事件', hint: '运行事件与状态变化' },
  { id: 'audit', label: '操作审计', hint: '管理员写操作与哈希链' },
  { id: 'changes', label: '配置变更', hint: '计划执行前后快照' }
];

const source = ref<LogSource>(props.initialSource);
const query = ref('');
const fromDate = ref('');
const toDate = ref('');
const rows = ref<LogRow[]>([]);
const loading = ref(false);
const exporting = ref(false);
const error = ref('');
const forbidden = ref(false);
const selected = ref<LogRow | null>(null);
let timer: ReturnType<typeof setInterval> | undefined;

const filteredRows = computed(() => rows.value.filter((row) => {
  const time = rowTime(row);
  if (!time) return true;
  const day = time.slice(0, 10);
  if (fromDate.value && day < fromDate.value) return false;
  if (toDate.value && day > toDate.value) return false;
  return true;
}));

const sourceHint = computed(() => sources.find((item) => item.id === source.value)?.hint ?? '');
const visibleSources = computed(() => sources.filter((item) => item.id === 'events' || session.principal?.isAdmin));
const canExportAudit = computed(() => Boolean(session.principal?.isAdmin));

function rowTime(row: LogRow): string {
  const value = row.ts ?? row.time ?? row.at ?? row.timestamp;
  return typeof value === 'string' ? value : '';
}

function formatTime(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

function rowActor(row: LogRow): string {
  return String(row.actor ?? row.username ?? row.user ?? row.deviceUser ?? '—');
}

function rowAction(row: LogRow): string {
  return String(row.action ?? row.kind ?? row.type ?? row.event ?? '—');
}

function rowTarget(row: LogRow): string {
  return String(row.target ?? row.object ?? row.resource ?? '—');
}

function compact(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

function rowSummary(row: LogRow): string {
  const direct = row.message ?? row.summary ?? row.detail ?? row.result ?? row.error ?? row.after ?? row.before;
  const text = compact(direct);
  return text.length > 190 ? `${text.slice(0, 190)}…` : text;
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  forbidden.value = false;
  try {
    rows.value = await fetchLogs(source.value, query.value, {
      from: fromDate.value || undefined,
      to: toDate.value || undefined,
      limit: 200,
    });
  } catch (e) {
    forbidden.value = e instanceof ApiError && e.status === 403;
    error.value = e instanceof Error ? e.message : '日志加载失败';
  } finally {
    loading.value = false;
  }
}

function search(): void {
  void load();
}

function switchSource(next: LogSource): void {
  source.value = next;
}

function startTimer(): void {
  stopTimer();
  timer = setInterval(() => void load(true), 10000);
}

function stopTimer(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

async function exportAudit(): Promise<void> {
  exporting.value = true;
  try {
    const data = await exportAuditLogs();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `fnbox-audit-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    ui.toast(`已导出 ${data.length} 条审计记录`, 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '导出失败', 'bad');
  } finally {
    exporting.value = false;
  }
}

watch(source, () => void load());
watch(() => props.initialSource, (next) => { source.value = next; });

onMounted(() => {
  if (!session.principal?.isAdmin && source.value !== 'events') {
    source.value = 'events';
  } else {
    void load();
  }
  startTimer();
});

onBeforeUnmount(stopTimer);
</script>

<template>
  <section class="logs-page">
    <div class="card page-toolbar">
      <div>
        <h1>日志与审计</h1>
        <p>{{ sourceHint }}；查询、筛选和导出均在当前页面完成，列表每 10 秒静默更新。</p>
      </div>
      <div class="toolbar-actions">
        <span class="auto-hint">10 秒自动更新</span>
        <button v-if="source === 'audit' && canExportAudit" class="btn primary" :disabled="exporting" @click="exportAudit">{{ exporting ? '导出中…' : '导出审计 JSON' }}</button>
      </div>
    </div>

    <div class="card filter-card">
      <div class="source-tabs">
        <button v-for="item in visibleSources" :key="item.id" class="source-btn" :class="{ active: source === item.id }" @click="switchSource(item.id)">
          <b>{{ item.label }}</b><small>{{ item.hint }}</small>
        </button>
      </div>
      <div class="filter-row">
        <input v-model="query" class="search-input" placeholder="搜索动作、对象、操作者或详情关键字" @keyup.enter="search" />
        <label class="date-field"><span>开始日期</span><input v-model="fromDate" type="date" /></label>
        <label class="date-field"><span>结束日期</span><input v-model="toDate" type="date" /></label>
        <button class="btn primary" :disabled="loading" @click="search">{{ loading ? '查询中…' : '查询' }}</button>
        <button class="btn ghost" :disabled="loading" @click="query = ''; fromDate = ''; toDate = ''; search()">清空</button>
      </div>
    </div>

    <section class="card table-card">
      <div class="table-meta"><span>共 {{ filteredRows.length }} 条（接口最多返回最近 200 条）</span><span>点击行查看完整 JSON</span></div>
      <StateView
        v-if="loading"
        variant="loading"
        compact
        title="正在加载日志…"
        message="正在读取当前来源的最近记录。"
      />
      <StateView
        v-else-if="error"
        :variant="forbidden ? 'forbidden' : 'error'"
        compact
        :title="forbidden ? '没有访问权限' : '日志加载失败'"
        :message="error"
        @retry="load()"
      />
      <StateView
        v-else-if="!filteredRows.length"
        variant="empty"
        compact
        title="没有符合条件的日志"
        message="可调整关键字、日期范围或切换日志来源后重试。"
      />
      <template v-else>
      <div class="table-scroll desktop-table">
        <table class="data-table">
          <thead><tr><th>时间</th><th>操作者</th><th>类型</th><th>对象</th><th>摘要</th></tr></thead>
          <tbody>
            <tr v-for="(row, index) in filteredRows" :key="`${rowTime(row)}-${index}`" class="clickable-row" @click="selected = row">
              <td class="nowrap">{{ formatTime(rowTime(row)) }}</td>
              <td>{{ rowActor(row) }}</td>
              <td><span class="type-pill">{{ rowAction(row) }}</span></td>
              <td class="target-cell">{{ rowTarget(row) }}</td>
              <td class="summary-cell">{{ rowSummary(row) || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="mobile-cards">
        <article v-for="(row, index) in filteredRows" :key="`m-${rowTime(row)}-${index}`" class="log-card" @click="selected = row">
          <div class="log-head"><b>{{ rowAction(row) }}</b><span>{{ formatTime(rowTime(row)) }}</span></div>
          <div class="log-meta"><span>{{ rowActor(row) }}</span><span>{{ rowTarget(row) }}</span></div>
          <p>{{ rowSummary(row) || '无摘要' }}</p>
        </article>
      </div>
      </template>
    </section>

    <Modal :open="selected !== null" title="日志详情" width="760px" @close="selected = null">
      <pre class="json-view">{{ selected ? JSON.stringify(selected, null, 2) : '' }}</pre>
      <div class="modal-actions"><button class="btn primary" @click="selected = null">关闭</button></div>
    </Modal>
  </section>
</template>

<style scoped>
.logs-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.auto-check, .auto-hint { display: inline-flex; gap: 7px; align-items: center; color: var(--muted); font-size: 12px; font-weight: 700; }
.auto-hint::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 4px color-mix(in srgb, var(--ok) 14%, transparent); }
.filter-card { padding: 14px; display: grid; gap: 12px; }
.source-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.source-btn { text-align: left; border: 1px solid var(--line); background: var(--panel-soft); border-radius: 13px; padding: 11px 13px; cursor: pointer; display: grid; gap: 4px; color: var(--text); }
.source-btn b { font-size: 13px; }
.source-btn small { color: var(--muted); font-size: 11px; }
.source-btn.active { border-color: var(--accent); background: var(--accent-soft); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 12%, transparent); }
.filter-row { display: flex; gap: 10px; align-items: end; flex-wrap: wrap; }
.search-input { flex: 1 1 280px; border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); }
.date-field { display: grid; gap: 5px; font-size: 11px; color: var(--muted); font-weight: 800; }
.date-field input { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 8px 10px; color: var(--text); }
.table-card { padding: 0; overflow: hidden; }
.table-meta { display: flex; justify-content: space-between; gap: 12px; padding: 12px 14px; color: var(--muted); font-size: 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }

.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 11px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); white-space: nowrap; }
.data-table td { padding: 11px 14px; border-bottom: 1px solid var(--line); vertical-align: top; }
.clickable-row { cursor: pointer; transition: background .18s ease; }
.clickable-row:hover { background: var(--accent-soft); }
.nowrap { white-space: nowrap; }
.type-pill { display: inline-flex; border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 800; background: var(--accent-soft); color: var(--accent); white-space: nowrap; }
.target-cell { max-width: 220px; word-break: break-all; }
.summary-cell { max-width: 520px; color: var(--muted); line-height: 1.55; }

.log-card { padding: 13px 14px; border-bottom: 1px solid var(--line); cursor: pointer; }
.log-head, .log-meta { display: flex; justify-content: space-between; gap: 10px; align-items: center; }
.log-head b { font-size: 13px; word-break: break-all; }
.log-head span, .log-meta { color: var(--muted); font-size: 11px; }
.log-card p { margin: 8px 0 0; color: var(--muted); font-size: 12px; line-height: 1.55; word-break: break-word; }
.json-view { margin: 0; max-height: 58vh; overflow: auto; padding: 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--text); font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }

@media (max-width: 900px) {
  .source-tabs { grid-template-columns: 1fr; }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; }
  .filter-row { align-items: stretch; }
  .search-input, .date-field { flex: 1 1 100%; }
}
</style>
