<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import StateView from '../../components/StateView.vue';
import { ApiError } from '../../api/client';
import {
  fetchSiteChanges,
  fetchSiteLogs,
  type SiteChangeEvent,
  type SiteInfo,
  type SiteLogsResponse,
} from '../../api/sites';
import { useAsyncState } from '../../composables/useAsyncState';
import { useClipboard } from '../../composables/useClipboard';

const props = defineProps<{ sites: SiteInfo[] }>();
const router = useRouter();
const { copyText } = useClipboard();

const selectedFile = ref('');
const tail = ref(300);
const range = ref('all');
const keyword = ref('');
const activeView = ref<'logs' | 'changes'>('logs');
const logsState = useAsyncState<SiteLogsResponse>(null);
const changesState = useAsyncState<SiteChangeEvent[]>(null);
const { data: logsData, loading: logsLoading, error: logsError, run: runLogs } = logsState;
const { data: changesData, loading: changesLoading, error: changesError, run: runChanges } = changesState;
const changes = computed<SiteChangeEvent[]>(() => changesData.value ?? []);
const logsForbidden = ref(false);
const changesForbidden = ref(false);
const showLogsInitialLoading = computed(() => logsLoading.value && !logsData.value);
const showLogsInitialError = computed(() => Boolean(logsError.value) && !logsData.value && !logsForbidden.value);
const showLogsForbidden = computed(() => logsForbidden.value && !logsData.value);
const showChangesInitialLoading = computed(() => changesLoading.value && !changesData.value);
const showChangesInitialError = computed(() => Boolean(changesError.value) && !changesData.value && !changesForbidden.value);
const showChangesForbidden = computed(() => changesForbidden.value && !changesData.value);
const aiHint = ref('');

const rangeOptions = [
  { value: 'all', label: '全部最近行数' },
  { value: '15m', label: '最近 15 分钟' },
  { value: '1h', label: '最近 1 小时' },
  { value: '24h', label: '最近 24 小时' },
];

const rangeMs: Record<string, number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
};

const availableSites = computed(() => props.sites
  .filter((site) => site.enabled)
  .sort((a, b) => a.domain.localeCompare(b.domain, 'zh-CN')));

const selectedSite = computed(() => availableSites.value.find((site) => site.file === selectedFile.value) ?? null);

watch(availableSites, (sites) => {
  if (!selectedFile.value && sites[0]) selectedFile.value = sites[0].file;
}, { immediate: true });

function sinceIso(): string | undefined {
  const ms = rangeMs[range.value];
  return ms ? new Date(Date.now() - ms).toISOString() : undefined;
}

async function loadLogs(): Promise<void> {
  if (!selectedFile.value) {
    logsForbidden.value = false;
    logsState.reset();
    return;
  }
  logsForbidden.value = false;
  await runLogs(async (signal) => {
    try {
      return await fetchSiteLogs(selectedFile.value, tail.value, sinceIso(), signal);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) logsForbidden.value = true;
      throw cause;
    }
  }, { resetDataOnRun: true, throwOnError: false });
}

async function loadChanges(): Promise<void> {
  if (!selectedFile.value) {
    changesForbidden.value = false;
    changesState.reset();
    return;
  }
  changesForbidden.value = false;
  await runChanges(async (signal) => {
    try {
      const result = await fetchSiteChanges(selectedFile.value, selectedSite.value?.domain ?? '', 100, signal);
      return result.events;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) changesForbidden.value = true;
      throw cause;
    }
  }, { resetDataOnRun: true, throwOnError: false });
}

watch([selectedFile, tail, range], () => {
  void loadLogs();
});

watch(activeView, (view) => {
  if (view === 'changes') void loadChanges();
});

watch(selectedFile, () => {
  if (activeView.value === 'changes') void loadChanges();
});

const filteredLogs = computed(() => {
  const keywordValue = keyword.value.trim().toLowerCase();
  return (logsData.value?.logs ?? []).map((log) => {
    if (!keywordValue) return log;
    const lines = log.content.split(/\r?\n/);
    return { ...log, content: lines.filter((line) => line.toLowerCase().includes(keywordValue)).join('\n') };
  }).filter((log) => log.content.trim().length > 0);
});

const summary = computed(() => logsData.value?.summary ?? null);

const summaryCards = computed(() => {
  const value = summary.value;
  if (!value) return [];
  return [
    { label: '日志行数', value: value.totalLines },
    { label: '访问日志', value: value.accessLines },
    { label: '错误日志', value: value.errorLines },
    { label: '4xx', value: value.status4xx },
    { label: '5xx', value: value.status5xx },
  ];
});

const diagnosisPrompt = computed(() => {
  const value = summary.value;
  if (!value || !selectedFile.value) return '';
  const lines = [
    `请基于 fnbox 站点日志做只读诊断：站点文件 ${selectedFile.value}，域名 ${selectedSite.value?.domain ?? '未知'}。`,
    `读取范围：最近 ${tail.value} 行，时间范围：${rangeOptions.find((item) => item.value === range.value)?.label ?? range.value}。`,
    `总行数 ${value.totalLines}，访问 ${value.accessLines}，错误 ${value.errorLines}，4xx ${value.status4xx}，5xx ${value.status5xx}。`,
    `状态码分布：${Object.entries(value.statusCounts).map(([status, count]) => `${status}=${count}`).join('，') || '无'}。`,
    `错误级别：${Object.entries(value.errorLevelCounts).map(([level, count]) => `${level}=${count}`).join('，') || '无'}。`,
    '最近异常：',
    ...value.recentErrors.slice(0, 8).map((line) => `- ${line}`),
    '请只依据以上日志和可读取的站点配置给出排查顺序，不要执行写操作。',
  ];
  return lines.join('\n');
});

async function copyDiagnosisAndOpenAi(): Promise<void> {
  if (!diagnosisPrompt.value) return;
  aiHint.value = '';
  const success = await copyText(diagnosisPrompt.value, {
    scope: 'error',
    source: 'site-logs-diagnosis',
    successMessage: '诊断摘要已复制，可在 AI 助手输入框粘贴。',
    failureMessage: '浏览器阻止了剪贴板访问，请手动选择摘要复制。',
  });
  if (success) aiHint.value = '诊断摘要已复制，可在 AI 助手输入框粘贴。';
  await router.push('/assistant');
}

function downloadLogs(): void {
  if (!filteredLogs.value.length) return;
  const body = filteredLogs.value.map((log) => `# ${log.path}\n${log.content}`).join('\n\n');
  const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${selectedFile.value.replace(/[^a-z0-9._-]+/gi, '_')}.log`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

function formatDetail(detail: Record<string, unknown>): string {
  return Object.entries(detail)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
    .join('；');
}
</script>

<template>
  <section class="card site-logs-tab">
    <div class="site-logs-header">
      <div>
        <h3>网站日志与变更</h3>
        <p class="muted">跨站点读取访问/错误日志，聚合异常状态，并查看配置、证书、备份和登记变更。</p>
      </div>
      <div class="segmented" role="tablist" aria-label="网站日志视图">
        <button type="button" :class="{ active: activeView === 'logs' }" @click="activeView = 'logs'">日志诊断</button>
        <button type="button" :class="{ active: activeView === 'changes' }" @click="activeView = 'changes'">变更时间线</button>
      </div>
    </div>

    <template v-if="activeView === 'logs'">
      <div class="site-logs-toolbar">
        <label class="field">
          <span>站点</span>
          <select v-model="selectedFile" aria-label="选择站点日志">
            <option value="" disabled>请选择站点</option>
            <option v-for="site in availableSites" :key="site.file" :value="site.file">{{ site.domain }} · {{ site.file }}</option>
          </select>
        </label>
        <label class="field">
          <span>最近行数</span>
          <select v-model.number="tail" aria-label="日志行数">
            <option :value="100">100 行</option>
            <option :value="300">300 行</option>
            <option :value="1000">1000 行</option>
            <option :value="2000">2000 行</option>
          </select>
        </label>
        <label class="field">
          <span>时间范围</span>
          <select v-model="range" aria-label="日志时间范围">
            <option v-for="option in rangeOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
        </label>
        <label class="field grow">
          <span>关键字</span>
          <input v-model="keyword" type="search" placeholder="过滤域名、状态码、IP 或错误关键词" />
        </label>
        <button class="btn" type="button" :disabled="!selectedFile || logsLoading" @click="loadLogs">刷新</button>
        <button class="btn ghost" type="button" :disabled="!filteredLogs.length" @click="downloadLogs">下载</button>
        <button class="btn ghost" type="button" :disabled="!summary" @click="copyDiagnosisAndOpenAi">AI 诊断</button>
      </div>

      <p v-if="aiHint" class="ai-hint">{{ aiHint }}</p>

      <div v-if="summary" class="log-summary-grid">
        <div v-for="card in summaryCards" :key="card.label" class="summary-card">
          <span>{{ card.label }}</span>
          <b>{{ card.value }}</b>
        </div>
      </div>

      <div v-if="summary?.topStatuses.length" class="status-chips">
        <span v-for="item in summary.topStatuses" :key="item.status" class="status-chip" :class="{ bad: item.status.startsWith('4') || item.status.startsWith('5') }">
          {{ item.status }} · {{ item.count }}
        </span>
        <span v-for="(count, level) in summary.errorLevelCounts" :key="level" class="status-chip error">
          {{ level }} · {{ count }}
        </span>
      </div>

      <StateView
        v-if="showLogsForbidden"
        variant="forbidden"
        title="无权读取站点日志"
        message="当前账号缺少站点日志读取权限，请联系管理员授权后重试。"
      >
        <template #actions>
          <button class="btn primary" type="button" @click="loadLogs">重新加载</button>
        </template>
      </StateView>
      <StateView
        v-else-if="showLogsInitialError"
        variant="error"
        title="站点日志读取失败"
        :message="logsError"
        retry-label="重试"
        @retry="loadLogs"
      />
      <StateView v-else-if="showLogsInitialLoading" variant="loading" title="正在读取站点日志…" />
      <StateView v-else-if="!selectedFile" variant="empty" title="当前没有可读取的启用站点" message="请先在站点管理中启用至少一个站点。" />
      <StateView v-else-if="!filteredLogs.length" variant="empty" title="没有符合条件的日志内容" message="可调整行数、时间范围或关键字后重试。" />
      <div v-else class="site-logs-list">
        <div v-if="summary.recentErrors.length" class="error-summary">
          <h4>最近异常摘要</h4>
          <pre>{{ summary.recentErrors.join('\n') }}</pre>
        </div>
        <article v-for="log in filteredLogs" :key="log.path" class="site-log-file">
          <header>
            <b>{{ log.kind === 'access' ? '访问日志' : log.kind === 'error' ? '错误日志' : '其他日志' }}</b>
            <span class="muted">{{ log.path }} · {{ log.bytes }} bytes</span>
          </header>
          <pre>{{ log.content }}</pre>
        </article>
      </div>
    </template>

    <template v-else>
      <div class="site-logs-toolbar">
        <label class="field grow">
          <span>站点</span>
          <select v-model="selectedFile" aria-label="选择变更时间线站点">
            <option value="" disabled>请选择站点</option>
            <option v-for="site in availableSites" :key="site.file" :value="site.file">{{ site.domain }} · {{ site.file }}</option>
          </select>
        </label>
        <button class="btn" type="button" :disabled="!selectedFile || changesLoading" @click="loadChanges">刷新时间线</button>
      </div>

      <StateView
        v-if="showChangesForbidden"
        variant="forbidden"
        title="无权读取站点变更时间线"
        message="当前账号缺少站点变更审计读取权限，请联系管理员授权后重试。"
      >
        <template #actions>
          <button class="btn primary" type="button" @click="loadChanges">重新加载</button>
        </template>
      </StateView>
      <StateView
        v-else-if="showChangesInitialError"
        variant="error"
        title="站点变更时间线读取失败"
        :message="changesError"
        retry-label="重试"
        @retry="loadChanges"
      />
      <StateView v-else-if="showChangesInitialLoading" variant="loading" title="正在聚合站点变更…" />
      <StateView v-else-if="!selectedFile" variant="empty" title="请先选择一个站点" message="选择站点后可查看审计、备份和登记变更。" />
      <StateView v-else-if="!changes.length" variant="empty" title="该站点暂无变更记录" message="审计、备份或登记变更出现后会显示在这里。" />
      <ol v-else class="change-timeline">
        <li v-for="event in changes" :key="event.id" class="change-item">
          <div class="change-dot" :class="event.kind"></div>
          <div class="change-body">
            <header>
              <b>{{ event.title }}</b>
              <span class="muted">{{ formatTime(event.ts) }} · {{ event.actor }}</span>
            </header>
            <p class="change-target">{{ event.target }}</p>
            <p v-if="formatDetail(event.detail)" class="change-detail">{{ formatDetail(event.detail) }}</p>
            <span class="change-source">{{ event.source === 'backup' ? '备份文件' : '审计记录' }} · {{ event.action }}</span>
          </div>
        </li>
      </ol>
    </template>
  </section>
</template>

<style scoped>
.site-logs-header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 14px; }
.site-logs-header h3 { margin: 0 0 4px; font-size: 17px; }
.site-logs-header p { margin: 0; font-size: 12px; }
.segmented { display: inline-flex; padding: 3px; border: 1px solid var(--line); border-radius: 999px; background: var(--panel-soft); }
.segmented button { border: 0; background: transparent; color: var(--muted); padding: 7px 13px; border-radius: 999px; cursor: pointer; font-size: 12px; }
.segmented button.active { background: var(--panel); color: var(--accent); box-shadow: var(--shadow-sm); }
.site-logs-toolbar { display: grid; grid-template-columns: minmax(220px, 1.2fr) 120px 140px minmax(220px, 1.4fr) auto auto auto; gap: 10px; align-items: end; margin-bottom: 12px; }
.field { display: grid; gap: 5px; font-size: 12px; color: var(--muted); }
.field.grow { min-width: 0; }
.field select, .field input { width: 100%; }
.ai-hint { margin: -4px 0 10px; color: var(--accent); font-size: 12px; }
.log-summary-grid { display: grid; grid-template-columns: repeat(5, minmax(96px, 1fr)); gap: 10px; margin-bottom: 12px; }
.summary-card { border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; background: var(--panel-soft); display: grid; gap: 4px; }
.summary-card span { color: var(--muted); font-size: 12px; }
.summary-card b { font-size: 20px; }
.status-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.status-chip { border: 1px solid var(--line); border-radius: 999px; padding: 4px 9px; font-size: 12px; background: var(--panel-soft); }
.status-chip.bad, .status-chip.error { border-color: var(--danger); color: var(--danger); }
.site-logs-state { padding: 28px 14px; text-align: center; }
.site-logs-list { display: grid; gap: 12px; }
.error-summary { border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--line)); border-radius: 12px; padding: 10px 12px; background: color-mix(in srgb, var(--danger) 7%, var(--panel)); }
.error-summary h4 { margin: 0 0 8px; font-size: 13px; color: var(--danger); }
.error-summary pre { margin: 0; max-height: 180px; overflow: auto; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.site-log-file { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: var(--panel-soft); }
.site-log-file header { display: flex; justify-content: space-between; gap: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel); }
.site-log-file header span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.site-log-file pre { margin: 0; padding: 12px; max-height: 420px; overflow: auto; font-size: 12px; line-height: 1.65; white-space: pre-wrap; word-break: break-word; }
.change-timeline { list-style: none; margin: 0; padding: 0; display: grid; gap: 0; }
.change-item { display: grid; grid-template-columns: 18px 1fr; gap: 10px; padding: 0 0 16px; position: relative; }
.change-item:not(:last-child)::before { content: ''; position: absolute; left: 8px; top: 18px; bottom: -2px; width: 1px; background: var(--line); }
.change-dot { width: 17px; height: 17px; border-radius: 50%; border: 3px solid var(--panel); background: var(--accent); box-shadow: 0 0 0 1px var(--line); margin-top: 3px; z-index: 1; }
.change-dot.config, .change-dot.certificate { background: var(--success); }
.change-dot.delete, .change-dot.access, .change-dot.logs { background: var(--danger); }
.change-dot.backup, .change-dot.restore { background: var(--warning); }
.change-body { border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; background: var(--panel-soft); }
.change-body header { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.change-body header b { font-size: 13px; }
.change-target { margin: 6px 0 4px; font-size: 12px; word-break: break-all; }
.change-detail { margin: 0 0 6px; color: var(--text-soft); font-size: 12px; word-break: break-word; }
.change-source { color: var(--muted); font-size: 11px; }
@media (max-width: 1100px) {
  .site-logs-toolbar { grid-template-columns: 1fr 1fr 1fr; }
  .field.grow { grid-column: 1 / -1; }
  .log-summary-grid { grid-template-columns: repeat(3, 1fr); }
}
@media (max-width: 720px) {
  .site-logs-header { flex-direction: column; }
  .site-logs-toolbar { grid-template-columns: 1fr 1fr; }
  .log-summary-grid { grid-template-columns: repeat(2, 1fr); }
  .change-body header { flex-direction: column; gap: 3px; }
}
</style>
