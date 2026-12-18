<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import LineChart from '../components/LineChart.vue';
import StateView from '../components/StateView.vue';
import { ApiError } from '../api/client';
import { fetchMetrics, fetchMonitorSystem, type MetricSample, type MonitorSystem } from '../api/monitor';
import { useAsyncState } from '../composables/useAsyncState';

type Range = '1h' | '24h' | '7d';
interface MonitorData {
  samples: MetricSample[];
  system: MonitorSystem;
}

const ranges: Array<{ id: Range; label: string }> = [
  { id: '1h', label: '1 小时' },
  { id: '24h', label: '24 小时' },
  { id: '7d', label: '7 天' }
];

const range = ref<Range>('1h');
const monitorState = useAsyncState<MonitorData>(null);
const { data, loading, error, run } = monitorState;
const forbidden = ref(false);
let timer: ReturnType<typeof setInterval> | undefined;

const samples = computed<MetricSample[]>(() => data.value?.samples ?? []);
const system = computed<MonitorSystem | null>(() => data.value?.system ?? null);
const latest = computed(() => samples.value.at(-1) ?? null);
const cores = computed(() => system.value?.cpu?.cores ?? 1);
const cpuSeries = computed(() => samples.value.map((s) => Number(s.cpu.toFixed(2))));
const memSeries = computed(() => samples.value.map((s) => Number(s.mem.toFixed(2))));
const loadSeries = computed(() => samples.value.map((s) => Number(Math.min(100, (s.load1 / Math.max(1, cores.value)) * 100).toFixed(2))));
const tempSeries = computed(() => samples.value.filter((s) => s.temp !== null).map((s) => Number((s.temp ?? 0).toFixed(1))));
const rxSeries = computed(() => rateSeries('rx'));
const txSeries = computed(() => rateSeries('tx'));

const diskRows = computed(() => (system.value?.disks ?? []).filter((d) => d.size > 0 && !/^(tmpfs|devtmpfs|overlay|shm|squashfs)$/.test(d.fs)));
const processRows = computed(() => system.value?.processes ?? []);
const portRows = computed(() => (system.value?.ports ?? []).slice(0, 24));
const netRows = computed(() => (system.value?.nets ?? []).filter((n) => n.name !== 'lo'));
const degradedRows = computed(() => system.value?.degraded ?? []);
const showInitialLoading = computed(() => loading.value && !system.value);
const showInitialError = computed(() => Boolean(error.value) && !system.value);
const showForbidden = computed(() => forbidden.value && !system.value);
const showEmptySamples = computed(() => !loading.value && !error.value && Boolean(system.value) && samples.value.length === 0);

function rateSeries(key: 'rx' | 'tx'): number[] {
  return samples.value.map((sample, index) => {
    if (index === 0) return 0;
    const previous = samples.value[index - 1];
    const seconds = (Date.parse(sample.ts) - Date.parse(previous.ts)) / 1000;
    if (seconds <= 0) return 0;
    return Number(Math.max(0, (sample[key] - previous[key]) / seconds / 1024 / 1024).toFixed(2));
  });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return `${days} 天 ${hours} 小时`;
  if (hours) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分钟`;
}

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString('zh-CN', { hour12: false });
}

function diskPercent(used: number, size: number): number {
  return size > 0 ? Math.min(100, used / size * 100) : 0;
}

async function load(silent = false): Promise<void> {
  forbidden.value = false;
  await run(async (signal) => {
    try {
      const [metrics, snapshot] = await Promise.all([
        fetchMetrics(range.value, signal),
        fetchMonitorSystem(signal),
      ]);
      return {
        samples: metrics.samples ?? [],
        system: snapshot,
      };
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) forbidden.value = true;
      throw caught;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

function startTimer(): void {
  stopTimer();
  timer = setInterval(() => void load(true), 5000);
}

function stopTimer(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

watch(range, () => void load(true));

onMounted(() => {
  void load();
  startTimer();
});

onBeforeUnmount(stopTimer);
</script>

<template>
  <section class="monitor-page">
    <div class="card page-toolbar">
      <div>
        <h1>系统监控</h1>
        <p>CPU、内存、负载、温度、网络与磁盘实时采样，数据在当前页面静默更新。</p>
      </div>
      <div class="toolbar-actions">
        <div class="range-group" role="group" aria-label="时间范围">
          <button v-for="item in ranges" :key="item.id" class="btn mini" :class="{ primary: range === item.id }" @click="range = item.id">{{ item.label }}</button>
        </div>
        <span class="auto-hint">5 秒自动更新</span>
      </div>
    </div>

    <div class="card readonly-banner" role="note">
      <b>只读监控边界</b>
      <span>本页仅提供 CPU、内存、网络、进程、端口和系统摘要；不提供关机、重启、挂载、格式化或 Docker 服务控制。电源与重启操作永久禁用，监控采集失败时显示降级项，不伪造数据。</span>
    </div>

    <StateView
      v-if="showForbidden"
      variant="forbidden"
      title="没有访问系统监控的权限"
      message="当前会话未获得系统监控读取权限，请联系管理员确认飞牛网关身份与 T5 授权。"
      @retry="load()"
    />
    <StateView
      v-else-if="showInitialError"
      variant="error"
      title="监控数据加载失败"
      :message="error"
      @retry="load()"
    />
    <StateView v-else-if="showInitialLoading" variant="loading" title="正在读取系统监控…" message="正在采集 CPU、内存、网络、进程和端口快照。" />

    <template v-else-if="system">
      <div v-if="forbidden" class="card inline-error">
        <b>监控刷新被拒绝</b>
        <p>当前会话没有系统监控读取权限，已保留上一次成功快照。</p>
        <button class="btn primary" @click="load()">重新加载</button>
      </div>
      <div v-else-if="error" class="card inline-error">
        <b>监控刷新失败</b>
        <p>{{ error }}</p>
        <button class="btn primary" :disabled="loading" @click="load()">重新加载</button>
      </div>

      <div v-if="degradedRows.length" class="card degraded-card" role="status">
        <b>部分监控项降级</b>
        <ul>
          <li v-for="(item, index) in degradedRows" :key="index">{{ item }}</li>
        </ul>
      </div>

      <div class="stat-grid">
        <div class="card stat-card">
          <span>CPU</span><b>{{ latest ? latest.cpu.toFixed(1) : '—' }}<small>%</small></b>
          <em>{{ system?.cpu?.cores ?? '—' }} 核 · {{ latest ? formatTime(latest.ts) : '暂无采样' }}</em>
        </div>
        <div class="card stat-card">
          <span>内存</span><b>{{ latest ? latest.mem.toFixed(1) : '—' }}<small>%</small></b>
          <em>{{ system ? `${formatBytes(system.memory.used)} / ${formatBytes(system.memory.total)}` : '读取中' }}</em>
        </div>
        <div class="card stat-card">
          <span>负载</span><b>{{ latest ? latest.load1.toFixed(2) : '—' }}</b>
          <em>1 / 5 / 15 分钟：{{ system?.load.map((x) => x.toFixed(2)).join(' / ') ?? '—' }}</em>
        </div>
        <div class="card stat-card">
          <span>温度</span><b>{{ system?.temp ?? latest?.temp ?? '—' }}<small v-if="system?.temp || latest?.temp">℃</small></b>
          <em>运行时长：{{ system ? formatUptime(system.uptime) : '—' }}</em>
        </div>
        <div class="card stat-card">
          <span>下行速率</span><b>{{ rxSeries.at(-1)?.toFixed(2) ?? '0.00' }}<small>MB/s</small></b>
          <em>累计接收：{{ latest ? formatBytes(latest.rx) : '—' }}</em>
        </div>
        <div class="card stat-card">
          <span>上行速率</span><b>{{ txSeries.at(-1)?.toFixed(2) ?? '0.00' }}<small>MB/s</small></b>
          <em>累计发送：{{ latest ? formatBytes(latest.tx) : '—' }}</em>
        </div>
      </div>

      <div class="chart-grid">
        <section class="card chart-card">
          <header><h2>CPU 使用率</h2><span>最近 {{ range }}</span></header>
          <LineChart :series="[{ name: 'CPU', color: '#4f7cff', points: cpuSeries }]" :max="100" unit="%" />
        </section>
        <section class="card chart-card">
          <header><h2>内存使用率</h2><span>最近 {{ range }}</span></header>
          <LineChart :series="[{ name: '内存', color: '#22c55e', points: memSeries }]" :max="100" unit="%" />
        </section>
        <section class="card chart-card">
          <header><h2>负载 / 核数</h2><span>归一化为百分比</span></header>
          <LineChart :series="[{ name: '负载', color: '#f59e0b', points: loadSeries }]" :max="100" unit="%" />
        </section>
        <section class="card chart-card">
          <header><h2>网络速率</h2><span>按采样间隔计算</span></header>
          <LineChart :series="[{ name: '下行', color: '#38bdf8', points: rxSeries }, { name: '上行', color: '#a78bfa', points: txSeries }]" unit="MB/s" />
        </section>
        <section v-if="tempSeries.length" class="card chart-card wide">
          <header><h2>CPU 温度</h2><span>最近 {{ range }}</span></header>
          <LineChart :series="[{ name: '温度', color: '#fb7185', points: tempSeries }]" unit="℃" />
        </section>
      </div>

      <StateView
        v-if="showEmptySamples"
        compact
        variant="empty"
        title="当前时间范围暂无趋势采样"
        message="系统快照仍可查看；可切换时间范围，或等待下一次 5 秒采样。"
      />

      <div class="detail-grid">
        <section class="card table-card">
          <header class="card-head"><h2>磁盘挂载</h2><span>{{ diskRows.length }} 个文件系统</span></header>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>挂载点</th><th>文件系统</th><th>使用</th><th>容量</th><th>使用率</th></tr></thead>
              <tbody>
                <tr v-for="disk in diskRows" :key="`${disk.fs}-${disk.mount}`">
                  <td><b>{{ disk.mount }}</b></td>
                  <td class="muted">{{ disk.fs }}</td>
                  <td>{{ formatBytes(disk.used) }}</td>
                  <td>{{ formatBytes(disk.size) }}</td>
                  <td>
                    <div class="disk-bar"><i :style="{ width: `${diskPercent(disk.used, disk.size)}%` }" :class="{ warn: diskPercent(disk.used, disk.size) >= 85 }"></i></div>
                    <span class="small muted">{{ diskPercent(disk.used, disk.size).toFixed(1) }}%</span>
                  </td>
                </tr>
                <tr v-if="!diskRows.length"><td colspan="5" class="empty-row">未取得磁盘信息。</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card table-card">
          <header class="card-head"><h2>网络接口</h2><span>排除 loopback</span></header>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>接口</th><th>接收</th><th>发送</th></tr></thead>
              <tbody>
                <tr v-for="net in netRows" :key="net.name">
                  <td><b>{{ net.name }}</b></td>
                  <td>{{ formatBytes(net.rx) }}</td>
                  <td>{{ formatBytes(net.tx) }}</td>
                </tr>
                <tr v-if="!netRows.length"><td colspan="3" class="empty-row">未取得网络接口。</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card table-card">
          <header class="card-head"><h2>高占用进程</h2><span>按 CPU + 内存排序</span></header>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>PID</th><th>进程</th><th>CPU</th><th>内存</th><th>RSS</th><th>状态</th></tr></thead>
              <tbody>
                <tr v-for="proc in processRows" :key="proc.pid">
                  <td>{{ proc.pid }}</td>
                  <td><b>{{ proc.name }}</b></td>
                  <td>{{ proc.cpu.toFixed(1) }}%</td>
                  <td>{{ proc.mem.toFixed(1) }}%</td>
                  <td>{{ formatBytes(proc.rss) }}</td>
                  <td><span class="state-pill">{{ proc.state }}</span></td>
                </tr>
                <tr v-if="!processRows.length"><td colspan="6" class="empty-row">未取得进程信息。</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card table-card">
          <header class="card-head"><h2>监听端口</h2><span>最多显示 24 条</span></header>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>地址</th><th>端口</th><th>协议</th><th>进程</th></tr></thead>
              <tbody>
                <tr v-for="port in portRows" :key="`${port.proto}-${port.address}-${port.port}`">
                  <td>{{ port.address }}</td>
                  <td><b>{{ port.port }}</b></td>
                  <td><span class="state-pill">{{ port.proto }}</span></td>
                  <td class="muted small">{{ port.process || '—' }}</td>
                </tr>
                <tr v-if="!portRows.length"><td colspan="4" class="empty-row">未取得监听端口。</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section class="card meta-card">
        <h2>网络与系统摘要</h2>
        <div class="meta-grid">
          <div><span>DNS</span><b>{{ system.dns.join('、') || '—' }}</b></div>
          <div><span>默认路由</span><b>{{ system.routes.filter((r) => r.destination === '0.0.0.0').map((r) => `${r.iface} → ${r.gateway}`).join('；') || '—' }}</b></div>
          <div><span>块设备</span><b>{{ system.blockDevices.map((d) => `${d.name}${d.model ? `（${d.model}）` : ''}`).join('、') || '—' }}</b></div>
        </div>
      </section>
    </template>

    <StateView
      v-else
      variant="empty"
      title="暂无系统监控数据"
      message="当前会话未取得系统快照；请确认服务正在运行，或稍后点击重新加载。"
      @retry="load()"
    />
  </section>
</template>

<style scoped>
.monitor-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.range-group { display: flex; gap: 6px; padding: 4px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); }
.auto-check, .auto-hint { display: inline-flex; gap: 7px; align-items: center; color: var(--muted); font-size: 12px; font-weight: 700; }
.auto-hint::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 4px color-mix(in srgb, var(--ok) 14%, transparent); }
.readonly-banner { display: grid; gap: 6px; padding: 14px 16px; border-left: 4px solid var(--accent); background: color-mix(in srgb, var(--accent) 7%, var(--panel)); }
.readonly-banner b { font-size: 13px; }
.readonly-banner span { color: var(--muted); font-size: 12px; line-height: 1.6; }
.inline-error, .degraded-card { display: grid; gap: 8px; padding: 14px 16px; }
.inline-error { border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.inline-error p { margin: 0; color: var(--muted); font-size: 13px; }
.inline-error .btn { justify-self: start; }
.degraded-card { border-color: color-mix(in srgb, var(--warn) 35%, var(--line)); background: color-mix(in srgb, var(--warn) 8%, var(--panel)); }
.degraded-card ul { margin: 0; padding-left: 18px; display: grid; gap: 4px; color: var(--muted); font-size: 12px; line-height: 1.5; }
.stat-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 8px; padding: 15px; min-height: 112px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 800; }
.stat-card b { font-size: 25px; line-height: 1; letter-spacing: -.03em; }
.stat-card b small { font-size: 12px; color: var(--muted); margin-left: 3px; font-weight: 800; }
.stat-card em { color: var(--muted); font-size: 11px; font-style: normal; line-height: 1.45; }
.chart-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.chart-card { padding: 16px; display: grid; gap: 10px; }
.chart-card.wide { grid-column: 1 / -1; }
.chart-card header, .card-head { display: flex; justify-content: space-between; gap: 12px; align-items: center; }
.chart-card h2, .card-head h2, .meta-card h2 { margin: 0; font-size: 15px; }
.chart-card header span, .card-head span { color: var(--muted); font-size: 12px; }
.detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.table-card { padding: 0; overflow: hidden; }
.card-head { padding: 14px 16px; border-bottom: 1px solid var(--line); }
.table-scroll { overflow-x: auto; }

.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 11px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); white-space: nowrap; }
.data-table td { padding: 10px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.small { font-size: 11px; }
.disk-bar { width: 130px; height: 7px; border-radius: 999px; background: var(--panel-soft); overflow: hidden; display: inline-block; vertical-align: middle; margin-right: 9px; }
.disk-bar i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--accent), color-mix(in srgb, var(--accent) 55%, #fff)); transition: width .45s ease; }
.disk-bar i.warn { background: linear-gradient(90deg, var(--warn), #f97316); }
.state-pill { font-size: 11px; }
.meta-card { padding: 16px; display: grid; gap: 12px; }
.meta-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.meta-grid div { display: grid; gap: 6px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); }
.meta-grid span { color: var(--muted); font-size: 12px; font-weight: 800; }
.meta-grid b { font-size: 13px; line-height: 1.5; word-break: break-all; }
@media (max-width: 1100px) { .stat-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 900px) {
  .chart-grid, .detail-grid, .meta-grid { grid-template-columns: 1fr; }
  .chart-card.wide { grid-column: auto; }
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .toolbar-actions { align-items: stretch; }
  .range-group { width: 100%; overflow-x: auto; }
}
@media (max-width: 560px) { .stat-grid { grid-template-columns: 1fr; } .disk-bar { width: 90px; } }
</style>
