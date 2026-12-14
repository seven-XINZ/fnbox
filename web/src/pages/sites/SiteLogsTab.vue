<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { fetchSiteLogs, type SiteInfo, type SiteLogsResponse } from '../../api/sites';

const props = defineProps<{ sites: SiteInfo[] }>();

const selectedFile = ref('');
const tail = ref(300);
const keyword = ref('');
const data = ref<SiteLogsResponse | null>(null);
const loading = ref(false);
const error = ref('');

const availableSites = computed(() => props.sites
  .filter((site) => site.enabled)
  .sort((a, b) => a.domain.localeCompare(b.domain, 'zh-CN')));

watch(availableSites, (sites) => {
  if (!selectedFile.value && sites[0]) selectedFile.value = sites[0].file;
}, { immediate: true });

async function loadLogs(): Promise<void> {
  if (!selectedFile.value) {
    data.value = null;
    error.value = '';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    data.value = await fetchSiteLogs(selectedFile.value, tail.value);
  } catch (cause) {
    data.value = null;
    error.value = cause instanceof Error ? cause.message : '站点日志读取失败';
  } finally {
    loading.value = false;
  }
}

watch([selectedFile, tail], () => {
  void loadLogs();
});

const filteredLogs = computed(() => {
  const keywordValue = keyword.value.trim().toLowerCase();
  return (data.value?.logs ?? []).map((log) => {
    if (!keywordValue) return log;
    const lines = log.content.split(/\r?\n/);
    return { ...log, content: lines.filter((line) => line.toLowerCase().includes(keywordValue)).join('\n') };
  }).filter((log) => log.content.trim().length > 0);
});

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
</script>

<template>
  <section class="card site-logs-tab">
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
        </select>
      </label>
      <label class="field grow">
        <span>关键字</span>
        <input v-model="keyword" type="search" placeholder="过滤域名、状态码、IP 或错误关键词" />
      </label>
      <button class="btn" type="button" :disabled="!selectedFile || loading" @click="loadLogs">刷新</button>
      <button class="btn ghost" type="button" :disabled="!filteredLogs.length" @click="downloadLogs">下载</button>
    </div>

    <div v-if="loading" class="muted site-logs-state">正在读取站点日志…</div>
    <div v-else-if="error" class="card error-card site-logs-state">{{ error }}</div>
    <div v-else-if="!selectedFile" class="empty-state site-logs-state">当前没有可读取的启用站点。</div>
    <div v-else-if="!filteredLogs.length" class="empty-state site-logs-state">没有符合条件的日志内容。</div>
    <div v-else class="site-logs-list">
      <article v-for="log in filteredLogs" :key="log.path" class="site-log-file">
        <header>
          <b>{{ log.kind === 'access' ? '访问日志' : log.kind === 'error' ? '错误日志' : '其他日志' }}</b>
          <span class="muted">{{ log.path }} · {{ log.bytes }} bytes</span>
        </header>
        <pre>{{ log.content }}</pre>
      </article>
    </div>
  </section>
</template>

<style scoped>
.site-logs-toolbar { display: grid; grid-template-columns: minmax(220px, 1.2fr) 130px minmax(220px, 1.4fr) auto auto; gap: 10px; align-items: end; margin-bottom: 12px; }
.field { display: grid; gap: 5px; font-size: 12px; color: var(--muted); }
.field.grow { min-width: 0; }
.field select, .field input { width: 100%; }
.site-logs-state { padding: 28px 14px; text-align: center; }
.site-logs-list { display: grid; gap: 12px; }
.site-log-file { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: var(--panel-soft); }
.site-log-file header { display: flex; justify-content: space-between; gap: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel); }
.site-log-file header span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.site-log-file pre { margin: 0; padding: 12px; max-height: 420px; overflow: auto; font-size: 12px; line-height: 1.65; white-space: pre-wrap; word-break: break-word; }
@media (max-width: 860px) {
  .site-logs-toolbar { grid-template-columns: 1fr 1fr; }
  .field.grow { grid-column: 1 / -1; }
}
</style>
