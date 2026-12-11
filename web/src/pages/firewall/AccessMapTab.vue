<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import OfflineAccessMap from '../../components/OfflineAccessMap.vue';
import AccessCityAggregation from './AccessCityAggregation.vue';
import IpdbManager from './IpdbManager.vue';
import { fetchAccessMap, type AccessMapSnapshot } from '../../api/access-map';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

type AccessMapView = 'live' | 'cities' | 'ipdb';
const view = ref<AccessMapView>('live');
const viewTabs: Array<{ id: AccessMapView; label: string }> = [
  { id: 'live', label: '实时地图' },
  { id: 'cities', label: '城市聚合' },
  { id: 'ipdb', label: '离线库管理' },
];

const snapshot = ref<AccessMapSnapshot | null>(null);
const loading = ref(false);
const error = ref('');
const q = ref('');
const source = ref('');
const status = ref('');
const includeOutbound = ref(false);

const sourceOptions = computed(() => snapshot.value?.sources ?? []);
const records = computed(() => snapshot.value?.records ?? []);

function toggleSource(sourceId: string): void {
  source.value = source.value === sourceId ? '' : sourceId;
  void load();
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    const params: Record<string, string> = {};
    if (q.value.trim()) params.q = q.value.trim();
    if (source.value) params.source = source.value;
    if (status.value) params.status = status.value;
    if (includeOutbound.value) params.includeOutbound = '1';
    snapshot.value = await fetchAccessMap(params);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '访问地图读取失败';
  } finally {
    loading.value = false;
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(q, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void load(true), 300);
});

useAutoRefresh(() => load(true), 12_000, { immediate: true });
</script>

<template>
  <div class="access-tab">
    <section class="card map-filter-card">
      <div class="map-title-row">
        <div>
          <h2>IP 访问地图</h2>
          <p>聚合当前宿主连接、fnbox API 请求与飞牛 IP 防护名单；地图和归属地库均在本地运行，不加载在线瓦片。</p>
        </div>
        <div class="view-tabs" role="tablist" aria-label="访问地图视图">
          <button
            v-for="tab in viewTabs"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="view === tab.id"
            :class="{ active: view === tab.id }"
            @click="view = tab.id"
          >{{ tab.label }}</button>
        </div>
      </div>
      <div v-show="view === 'live'" class="filter-grid">
        <input v-model="q" class="input" placeholder="搜索 IP / 国家 / 端口" @keyup.enter="load()" />
        <select v-model="source" class="select" @change="load()">
          <option value="">全部来源</option>
          <option v-for="item in sourceOptions" :key="item.source" :value="item.source">{{ item.label }}</option>
        </select>
        <select v-model="status" class="select" @change="load()">
          <option value="">全部状态</option>
          <option value="active">活动连接</option>
          <option value="blocked">黑名单</option>
          <option value="allowed">白名单</option>
          <option value="lan">内网/本机</option>
        </select>
        <label class="check-field"><input v-model="includeOutbound" type="checkbox" @change="load()" /> 包含外联</label>
      </div>
    </section>

    <template v-if="view === 'live'">
      <section class="source-grid">
        <button v-for="item in snapshot?.sources ?? []" :key="item.source" type="button" class="card source-card" :class="{ ok: item.ok, active: source === item.source }" @click="toggleSource(item.source)">
          <div class="source-head">
            <b>{{ item.label }}</b>
            <span class="state-pill" :class="item.ok ? 'ok' : 'muted'">{{ item.ok ? '已覆盖' : '未覆盖' }}</span>
          </div>
          <p>{{ item.detail }}</p>
        </button>
      </section>

      <div v-if="error" class="card error-card"><b>访问地图读取失败</b><p>{{ error }}</p></div>
      <OfflineAccessMap :records="records" :loading="loading" :error="error" :home="snapshot?.meta.home" />
    </template>

    <AccessCityAggregation v-else-if="view === 'cities'" />
    <IpdbManager v-else />
  </div>
</template>

<style scoped>
.access-tab { display: grid; gap: 16px; }
.map-filter-card { padding: 16px; display: grid; gap: 14px; }
.map-title-row { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.map-filter-card h2 { margin: 0 0 5px; font-size: 18px; }
.map-filter-card p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
.view-tabs { display: inline-flex; padding: 3px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); flex-wrap: wrap; }
.view-tabs button { border: 0; background: transparent; color: var(--muted); padding: 8px 13px; border-radius: 9px; cursor: pointer; font: inherit; font-size: 12px; white-space: nowrap; }
.view-tabs button.active { background: var(--accent); color: #fff; }
.filter-grid { display: grid; grid-template-columns: minmax(220px, 1.4fr) repeat(2, minmax(150px, .7fr)) auto; gap: 10px; align-items: center; }
.input, .select { min-height: 38px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 0 12px; box-sizing: border-box; }
.check-field { display: inline-flex; gap: 8px; align-items: center; color: var(--muted); font-size: 12px; white-space: nowrap; }
.source-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
.source-card { padding: 13px; display: grid; gap: 8px; border: 1px solid var(--line); text-align: left; font: inherit; color: inherit; cursor: pointer; transition: border-color .18s ease, box-shadow .18s ease, transform .18s ease; }
.source-card:hover { transform: translateY(-1px); border-color: var(--accent); }
.source-card.active { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.source-card.ok { border-color: rgba(34,197,94,.35); }
.source-head { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
.source-head b { font-size: 13px; }
.source-card p { margin: 0; color: var(--muted); font-size: 11px; line-height: 1.45; }
.state-pill { font-size: 11px; }
@media (max-width: 1100px) { .source-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } .filter-grid { grid-template-columns: 1fr 1fr; } }
@media (max-width: 640px) { .source-grid { grid-template-columns: 1fr; } .filter-grid { grid-template-columns: 1fr; } .check-field { justify-content: flex-start; } }
</style>
