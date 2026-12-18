<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import StateView from '../components/StateView.vue';
import { ApiError } from '../api/client';
import { fetchNetworkOverview, type NetworkOverview } from '../api/network';
import { useAsyncState } from '../composables/useAsyncState';

const networkState = useAsyncState<NetworkOverview>(null);
const { data, loading, error, run } = networkState;
const forbidden = ref(false);
let timer: ReturnType<typeof setInterval> | undefined;

const interfaces = computed(() => data.value?.interfaces ?? []);
const trafficRows = computed(() => (data.value?.traffic ?? []).filter((item) => item.name !== 'lo'));
const portRows = computed(() => (data.value?.ports ?? []).slice(0, 100));
const routeRows = computed(() => data.value?.routes ?? []);
const dnsRows = computed(() => data.value?.dns ?? []);
const degradedRows = computed(() => data.value?.degraded ?? []);
const ipv4Count = computed(() => interfaces.value.filter((item) => item.family === 'IPv4').length);
const externalInterfaceCount = computed(() => interfaces.value.filter((item) => !item.internal).length);
const defaultRoutes = computed(() => routeRows.value.filter((route) => route.destination === '0.0.0.0'));
const showInitialLoading = computed(() => loading.value && !data.value);
const showInitialError = computed(() => Boolean(error.value) && !data.value);
const showForbidden = computed(() => forbidden.value && !data.value);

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

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString('zh-CN', { hour12: false });
}

async function load(silent = false): Promise<void> {
  forbidden.value = false;
  await run(async (signal) => {
    try {
      return await fetchNetworkOverview(signal);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) forbidden.value = true;
      throw caught;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

function startTimer(): void {
  stopTimer();
  timer = setInterval(() => void load(true), 10_000);
}

function stopTimer(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

onMounted(() => {
  void load();
  startTimer();
});

onBeforeUnmount(stopTimer);
</script>

<template>
  <section class="network-page">
    <div class="card page-toolbar">
      <div>
        <h1>网络</h1>
        <p>只读查看网卡、流量、监听端口、路由和 DNS；网络配置与防火墙写操作由飞牛系统或管理员确认流程承接。</p>
      </div>
      <div class="toolbar-actions">
        <span class="auto-hint">10 秒自动更新</span>
        <router-link class="btn ghost" to="/map">IP 访问地图</router-link>
        <router-link class="btn ghost" to="/firewall">宿主防火墙</router-link>
      </div>
    </div>

    <div class="card readonly-banner" role="note">
      <b>只读网络边界</b>
      <span>本页不提供网卡启停、IP/DNS/路由修改、端口转发新增、防火墙规则写入或服务重启。监听端口和进程名仅用于暴露面排查；防火墙、DDNS、FN Connect 与链路诊断请使用飞牛网络设置或管理员受控写操作。</span>
    </div>

    <StateView
      v-if="showForbidden"
      variant="forbidden"
      title="没有访问网络概览的权限"
      message="当前会话未获得网络读取权限，请联系管理员确认飞牛网关身份与应用授权。"
      @retry="load()"
    />
    <StateView
      v-else-if="showInitialError"
      variant="error"
      title="网络概览加载失败"
      :message="error"
      @retry="load()"
    />
    <StateView
      v-else-if="showInitialLoading"
      variant="loading"
      title="正在读取网络概览…"
      message="正在采集网卡、监听端口、路由和 DNS 快照。"
    />

    <template v-else-if="data">
      <div v-if="forbidden" class="card inline-error">
        <b>网络刷新被拒绝</b>
        <p>当前会话没有网络读取权限，已保留上一次成功快照。</p>
        <button class="btn primary" @click="load()">重新加载</button>
      </div>
      <div v-else-if="error" class="card inline-error">
        <b>网络刷新失败</b>
        <p>{{ error }}</p>
        <button class="btn primary" :disabled="loading" @click="load()">重新加载</button>
      </div>

      <div v-if="degradedRows.length" class="card degraded-card" role="status">
        <b>部分网络采集项降级</b>
        <ul>
          <li v-for="(item, index) in degradedRows" :key="index">{{ item }}</li>
        </ul>
      </div>

      <div class="stat-grid">
        <div class="card stat-card">
          <span>网络接口</span><b>{{ externalInterfaceCount }}</b>
          <em>非回环接口 · {{ interfaces.length }} 个地址条目</em>
        </div>
        <div class="card stat-card">
          <span>IPv4 地址</span><b>{{ ipv4Count }}</b>
          <em>包含本机与内网地址</em>
        </div>
        <div class="card stat-card">
          <span>监听端口</span><b>{{ portRows.length }}</b>
          <em>最多展示前 100 条</em>
        </div>
        <div class="card stat-card">
          <span>路由条目</span><b>{{ routeRows.length }}</b>
          <em>默认路由 {{ defaultRoutes.length }} 条</em>
        </div>
        <div class="card stat-card">
          <span>DNS 服务器</span><b>{{ dnsRows.length }}</b>
          <em>来自本机解析配置</em>
        </div>
        <div class="card stat-card">
          <span>采集时间</span><b class="time-value">{{ formatTime(data.at) }}</b>
          <em>本地应用层快照</em>
        </div>
      </div>

      <div class="detail-grid">
        <section class="card table-card">
          <header class="card-head"><h2>接口与地址</h2><span>{{ interfaces.length }} 条</span></header>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>接口</th><th>地址</th><th>族</th><th>CIDR</th><th>内网</th></tr></thead>
              <tbody>
                <tr v-for="item in interfaces" :key="`${item.name}-${item.address}`">
                  <td><b>{{ item.name }}</b></td>
                  <td class="mono-cell">{{ item.address }}</td>
                  <td><span class="state-pill">{{ item.family }}</span></td>
                  <td class="muted small">{{ item.cidr || '—' }}</td>
                  <td>{{ item.internal ? '是' : '否' }}</td>
                </tr>
                <tr v-if="!interfaces.length"><td colspan="5" class="empty-row">未取得网络接口。</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card table-card">
          <header class="card-head"><h2>网卡流量</h2><span>累计字节</span></header>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>接口</th><th>接收</th><th>发送</th></tr></thead>
              <tbody>
                <tr v-for="item in trafficRows" :key="item.name">
                  <td><b>{{ item.name }}</b></td>
                  <td>{{ formatBytes(item.rx) }}</td>
                  <td>{{ formatBytes(item.tx) }}</td>
                </tr>
                <tr v-if="!trafficRows.length"><td colspan="3" class="empty-row">未取得网卡流量。</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card table-card wide">
          <header class="card-head"><h2>监听与暴露面</h2><span>前 100 条</span></header>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>本地地址</th><th>端口</th><th>协议</th><th>进程</th></tr></thead>
              <tbody>
                <tr v-for="item in portRows" :key="`${item.proto}-${item.address}-${item.port}`">
                  <td class="mono-cell">{{ item.address || '*' }}</td>
                  <td><b>{{ item.port }}</b></td>
                  <td><span class="state-pill">{{ item.proto }}</span></td>
                  <td class="muted small">{{ item.process || '—' }}</td>
                </tr>
                <tr v-if="!portRows.length"><td colspan="4" class="empty-row">未取得监听端口；可能是 ss 不可用或当前应用权限不足。</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card table-card">
          <header class="card-head"><h2>路由</h2><span>{{ routeRows.length }} 条</span></header>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>接口</th><th>目标</th><th>网关</th><th>标志</th></tr></thead>
              <tbody>
                <tr v-for="route in routeRows" :key="`${route.iface}-${route.destination}-${route.gateway}`">
                  <td><b>{{ route.iface }}</b></td>
                  <td class="mono-cell">{{ route.destination }}</td>
                  <td class="mono-cell">{{ route.gateway }}</td>
                  <td class="muted small">{{ route.flags || '—' }}</td>
                </tr>
                <tr v-if="!routeRows.length"><td colspan="4" class="empty-row">未读取到路由表。</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card table-card">
          <header class="card-head"><h2>DNS</h2><span>{{ dnsRows.length }} 个服务器</span></header>
          <div class="dns-list">
            <span v-for="dns in dnsRows" :key="dns" class="dns-chip">{{ dns }}</span>
            <p v-if="!dnsRows.length" class="empty-row">未读取到 DNS 配置。</p>
          </div>
        </section>
      </div>

      <section class="card meta-card">
        <h2>网络诊断入口</h2>
        <p>离线 IP 地图、城市聚合和 IPDB 管理位于 <router-link to="/map">IP 访问地图</router-link>；宿主防火墙规则与 NAT 端口转发位于 <router-link to="/firewall">宿主防火墙</router-link>。这些入口中的写操作仍需管理员权限、CSRF、计划确认和审计。</p>
      </section>
    </template>

    <StateView
      v-else
      variant="empty"
      title="暂无网络概览数据"
      message="当前会话未取得网络快照；请确认服务正在运行，或稍后点击重新加载。"
      @retry="load()"
    />
  </section>
</template>

<style scoped>
.network-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.auto-hint { display: inline-flex; gap: 7px; align-items: center; color: var(--muted); font-size: 12px; font-weight: 700; }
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
.stat-card b.time-value { font-size: 18px; padding-top: 4px; }
.stat-card em { color: var(--muted); font-size: 11px; font-style: normal; line-height: 1.45; }
.detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.table-card { padding: 0; overflow: hidden; }
.table-card.wide { grid-column: 1 / -1; }
.card-head { padding: 14px 16px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; gap: 12px; align-items: center; }
.card-head h2 { margin: 0; font-size: 15px; }
.card-head span { color: var(--muted); font-size: 12px; }
.table-scroll { overflow-x: auto; }
.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 11px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); white-space: nowrap; }
.data-table td { padding: 10px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.mono-cell { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.small { font-size: 11px; }
.dns-list { display: flex; flex-wrap: wrap; gap: 8px; padding: 16px; }
.dns-chip { display: inline-flex; align-items: center; min-height: 32px; padding: 0 11px; border: 1px solid var(--line); border-radius: 999px; background: var(--panel-soft); color: var(--text); font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.meta-card { padding: 16px; display: grid; gap: 8px; }
.meta-card h2 { margin: 0; font-size: 15px; }
.meta-card p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.7; }
.meta-card a { color: var(--accent); font-weight: 700; }
@media (max-width: 1100px) { .stat-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 900px) { .detail-grid { grid-template-columns: 1fr; } .table-card.wide { grid-column: auto; } .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .toolbar-actions { align-items: stretch; } }
@media (max-width: 560px) { .stat-grid { grid-template-columns: 1fr; } .toolbar-actions .btn { width: 100%; justify-content: center; } }
</style>
