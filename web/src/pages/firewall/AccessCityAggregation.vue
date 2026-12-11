<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  fetchAccessAggregates,
  type AccessAggregateResult,
  type AccessDecision,
} from '../../api/access-map';

const range = ref<'24h' | '7d' | '30d'>('24h');
const decision = ref<'all' | AccessDecision>('all');
const page = ref(1);
const pageSize = 20;
const cityKey = ref('');
const data = ref<AccessAggregateResult | null>(null);
const loading = ref(false);
const error = ref('');

const totalPages = computed(() => Math.max(1, Math.ceil((data.value?.totalCities ?? 0) / pageSize)));
const currentCity = computed(() => data.value?.city ?? null);

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const params: Record<string, string> = {
      range: range.value,
      decision: decision.value,
      page: String(page.value),
      pageSize: String(pageSize),
    };
    if (cityKey.value) params.city = cityKey.value;
    data.value = await fetchAccessAggregates(params);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '城市聚合读取失败';
  } finally {
    loading.value = false;
  }
}

function changeRange(value: '24h' | '7d' | '30d'): void {
  range.value = value;
  page.value = 1;
  cityKey.value = '';
  void load();
}

function changeDecision(value: 'all' | AccessDecision): void {
  decision.value = value;
  page.value = 1;
  cityKey.value = '';
  void load();
}

function openCity(key: string): void {
  cityKey.value = key;
  page.value = 1;
  void load();
}

function backToCities(): void {
  cityKey.value = '';
  page.value = 1;
  void load();
}

function changePage(delta: number): void {
  const next = page.value + delta;
  if (next < 1 || next > totalPages.value) return;
  page.value = next;
  void load();
}

function decisionLabel(value: AccessDecision): string {
  return value === 'allow' ? '放行' : value === 'deny' ? '拦截' : '未知';
}

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

onMounted(() => void load());
</script>

<template>
  <section class="card city-card">
    <div class="city-toolbar">
      <div>
        <h2>城市聚合</h2>
        <p>按国家、省、市、运营商汇总访问记录；点击城市可下钻到 IP 明细分页。历史覆盖取决于飞牛宿主日志保留与可读性。</p>
      </div>
      <div class="toolbar-controls">
        <div class="segmented" role="group" aria-label="时间范围">
          <button type="button" :class="{ active: range === '24h' }" @click="changeRange('24h')">24 小时</button>
          <button type="button" :class="{ active: range === '7d' }" @click="changeRange('7d')">7 天</button>
          <button type="button" :class="{ active: range === '30d' }" @click="changeRange('30d')">30 天</button>
        </div>
        <select v-model="decision" class="select" @change="changeDecision(decision)">
          <option value="all">全部决策</option>
          <option value="allow">放行</option>
          <option value="deny">拦截</option>
          <option value="unknown">未知</option>
        </select>
        <button class="btn secondary" type="button" :disabled="loading" @click="load()">刷新</button>
      </div>
    </div>

    <div v-if="error" class="card error-card"><b>城市聚合读取失败</b><p>{{ error }}</p></div>

    <div class="summary-grid">
      <div class="metric-tile"><span>输入记录</span><b>{{ data?.totalRecords ?? 0 }}</b></div>
      <div class="metric-tile"><span>命中记录</span><b>{{ data?.matchedRecords ?? 0 }}</b></div>
      <div class="metric-tile"><span>城市分组</span><b>{{ data?.totalCities ?? 0 }}</b></div>
      <div class="metric-tile"><span>未知归属</span><b>{{ data?.unknownCount ?? 0 }}</b></div>
    </div>

    <div v-if="loading && !data" class="empty-state">正在聚合访问记录…</div>

    <template v-else-if="!cityKey">
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>城市</th>
              <th>运营商</th>
              <th class="num">总数</th>
              <th class="num">放行</th>
              <th class="num">拦截</th>
              <th class="num">未知</th>
              <th class="num">IP 数</th>
              <th>最近出现</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="city in data?.cities ?? []" :key="city.key">
              <td>
                <div class="city-name">{{ city.country }} / {{ city.province }} / {{ city.city }}</div>
                <div class="muted small">{{ city.key }}</div>
              </td>
              <td>{{ city.isp || '—' }}</td>
              <td class="num strong">{{ city.total }}</td>
              <td class="num ok">{{ city.allow }}</td>
              <td class="num bad">{{ city.deny }}</td>
              <td class="num muted">{{ city.unknown }}</td>
              <td class="num">{{ city.ips }}</td>
              <td class="small">{{ formatTime(city.lastSeen) }}</td>
              <td><button class="btn tiny" type="button" @click="openCity(city.key)">下钻</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="!data?.cities.length" class="empty-state">当前范围没有可聚合的访问记录。</div>
      <div class="pagination">
        <button class="btn secondary" type="button" :disabled="page <= 1 || loading" @click="changePage(-1)">上一页</button>
        <span>第 {{ page }} / {{ totalPages }} 页</span>
        <button class="btn secondary" type="button" :disabled="page >= totalPages || loading" @click="changePage(1)">下一页</button>
      </div>
    </template>

    <template v-else>
      <div class="drill-head">
        <button class="btn secondary" type="button" @click="backToCities">返回城市列表</button>
        <div v-if="currentCity">
          <h3>{{ currentCity.country }} / {{ currentCity.province }} / {{ currentCity.city }}</h3>
          <p>{{ currentCity.isp }} · {{ currentCity.total }} 条 · {{ currentCity.ips }} 个 IP</p>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>IP</th><th>决策</th><th class="num">事件</th><th>来源</th><th>归属来源</th><th>最近出现</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in data?.details ?? []" :key="item.ip">
              <td class="mono">{{ item.ip }}</td>
              <td><span class="state-pill" :class="item.decision === 'allow' ? 'ok' : item.decision === 'deny' ? 'bad' : 'muted'">{{ decisionLabel(item.decision) }}</span></td>
              <td class="num">{{ item.eventCount }}</td>
              <td class="small">{{ item.sources.join('、') || '—' }}</td>
              <td class="small">{{ item.geoSource }}{{ item.degraded ? '（降级）' : '' }}</td>
              <td class="small">{{ formatTime(item.lastSeen) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="!data?.details?.length" class="empty-state">该城市当前页没有 IP 明细。</div>
      <div class="pagination">
        <button class="btn secondary" type="button" :disabled="page <= 1 || loading" @click="changePage(-1)">上一页</button>
        <span>第 {{ page }} 页</span>
        <button class="btn secondary" type="button" :disabled="(data?.details?.length ?? 0) < pageSize || loading" @click="changePage(1)">下一页</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.city-card { padding: 16px; display: grid; gap: 14px; }
.city-toolbar { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.city-toolbar h2 { margin: 0 0 5px; font-size: 18px; }
.city-toolbar p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; max-width: 720px; }
.toolbar-controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.segmented { display: inline-flex; padding: 3px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); }
.segmented button { border: 0; background: transparent; color: var(--muted); padding: 7px 12px; border-radius: 9px; cursor: pointer; font: inherit; font-size: 12px; }
.segmented button.active { background: var(--accent); color: #fff; }
.select { min-height: 38px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 0 12px; }
.summary-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.metric-tile { border: 1px solid var(--line); border-radius: 14px; padding: 13px; background: var(--panel-soft); display: grid; gap: 6px; }
.metric-tile span { color: var(--muted); font-size: 12px; }
.metric-tile b { font-size: 22px; font-variant-numeric: tabular-nums; }
.table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 14px; }
.data-table { min-width: 760px; font-size: 12px; }
.data-table th, .data-table td { padding: 11px 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
.data-table th { color: var(--muted); font-weight: 600; background: var(--panel-soft); white-space: nowrap; }
.data-table tr:last-child td { border-bottom: 0; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.strong { font-weight: 700; }
.ok { color: #16a34a; }
.bad { color: #dc2626; }
.small { font-size: 11px; color: var(--muted); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.city-name { font-weight: 650; }
.pagination { display: flex; align-items: center; justify-content: flex-end; gap: 12px; color: var(--muted); font-size: 12px; }
.drill-head { display: flex; gap: 14px; align-items: center; }
.drill-head h3 { margin: 0 0 4px; font-size: 15px; }
.drill-head p { margin: 0; color: var(--muted); font-size: 12px; }
.btn { min-height: 36px; border-radius: 11px; border: 1px solid var(--line); background: var(--panel-soft); color: var(--text); padding: 0 14px; cursor: pointer; font: inherit; font-size: 12px; }
.btn.secondary { background: transparent; }
.btn.tiny { min-height: 30px; padding: 0 10px; }
.btn:disabled { opacity: .55; cursor: not-allowed; }
@media (max-width: 900px) { .summary-grid { grid-template-columns: repeat(2, 1fr); } .city-toolbar { flex-direction: column; } .toolbar-controls { width: 100%; } }
@media (max-width: 640px) { .summary-grid { grid-template-columns: 1fr; } .pagination { justify-content: space-between; } }
</style>
