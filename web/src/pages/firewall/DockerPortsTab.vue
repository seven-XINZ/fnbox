<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { fetchContainers } from '../../api/docker';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

interface DockerPortRow {
  key: string;
  container: string;
  image: string;
  state: string;
  host: string;
  containerPort: string;
  protocol: string;
  exposure: 'public' | 'local';
  exposureLabel: string;
}

const containers = ref<Array<Record<string, unknown>>>([]);
const loading = ref(false);
const error = ref('');

const rows = computed<DockerPortRow[]>(() => {
  const out: DockerPortRow[] = [];
  for (const container of containers.value) {
    const names = Array.isArray(container.Names) ? container.Names.map(String) : [];
    const name = names[0]?.replace(/^\//, '') || String(container.Id ?? '').slice(0, 12) || 'unknown';
    const image = String(container.Image ?? '—');
    const state = String(container.State ?? '—');
    const ports = Array.isArray(container.Ports) ? container.Ports as Array<Record<string, unknown>> : [];
    for (const port of ports) {
      const publicPort = Number(port.PublicPort ?? 0);
      const privatePort = Number(port.PrivatePort ?? 0);
      if (!publicPort || !privatePort) continue;
      const binding = String(port.IP ?? '0.0.0.0');
      const local = binding === '127.0.0.1' || binding === '::1' || binding === 'localhost';
      out.push({
        key: `${name}-${publicPort}-${privatePort}-${port.Type ?? 'tcp'}`,
        container: name,
        image,
        state,
        host: `${binding}:${publicPort}`,
        containerPort: `${privatePort}/${String(port.Type ?? 'tcp')}`,
        protocol: String(port.Type ?? 'tcp').toUpperCase(),
        exposure: local ? 'local' : 'public',
        exposureLabel: local ? '仅本机' : '所有接口'
      });
    }
  }
  return out.sort((a, b) => a.host.localeCompare(b.host));
});

const publicCount = computed(() => rows.value.filter((row) => row.exposure === 'public').length);
const localCount = computed(() => rows.value.filter((row) => row.exposure === 'local').length);
const containerCount = computed(() => new Set(rows.value.map((row) => row.container)).size);

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    containers.value = await fetchContainers();
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Docker 端口读取失败';
  } finally {
    loading.value = false;
  }
}

useAutoRefresh(() => load(true), 15_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="docker-ports-tab">
    <div class="card ports-hero">
      <div>
        <h2>Docker 端口防护</h2>
        <p>汇总所有容器发布到宿主的端口与绑定地址。Docker 发布端口会由 Docker 自身的 NAT/过滤规则管理，普通 INPUT 防火墙规则不一定覆盖；来源封禁请使用飞牛原生防火墙或 IP 防护。</p>
      </div>
      <div class="port-stats">
        <div><span>发布端口</span><b>{{ rows.length }}</b></div>
        <div><span>所有接口</span><b class="warn">{{ publicCount }}</b></div>
        <div><span>仅本机</span><b class="ok">{{ localCount }}</b></div>
        <div><span>涉及容器</span><b>{{ containerCount }}</b></div>
      </div>
    </div>

    <div v-if="loading && !rows.length" class="card muted">正在读取 Docker 端口…</div>
    <div v-else-if="error" class="card error-card"><b>Docker 端口不可用</b><p>{{ error }}</p></div>

    <section v-else class="card table-card">
      <div class="table-scroll desktop-table">
        <table class="ports-table">
          <thead>
            <tr><th>容器</th><th>镜像</th><th>状态</th><th>宿主绑定</th><th>容器端口</th><th>暴露范围</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.key">
              <td><b>{{ row.container }}</b></td>
              <td class="image-cell">{{ row.image }}</td>
              <td><span class="state-pill" :class="row.state === 'running' ? 'ok' : 'warn'">{{ row.state }}</span></td>
              <td class="mono">{{ row.host }}</td>
              <td class="mono">{{ row.containerPort }}</td>
              <td><span class="state-pill" :class="row.exposure === 'public' ? 'warn' : 'ok'">{{ row.exposureLabel }}</span></td>
            </tr>
            <tr v-if="!rows.length"><td colspan="6" class="empty-row">当前没有发布到宿主的 Docker 端口</td></tr>
          </tbody>
        </table>
      </div>
      <div class="mobile-cards">
        <article v-for="row in rows" :key="`m-${row.key}`" class="port-card">
          <div class="card-top"><b>{{ row.container }}</b><span class="state-pill" :class="row.exposure === 'public' ? 'warn' : 'ok'">{{ row.exposureLabel }}</span></div>
          <p>{{ row.image }}</p>
          <div class="card-meta">
            <span class="mono">{{ row.host }}</span>
            <span class="mono">{{ row.containerPort }}</span>
            <span>{{ row.state }}</span>
          </div>
        </article>
      </div>
    </section>

    <section class="card boundary-card">
      <h3>当前边界</h3>
      <ul>
        <li>本页只做只读暴露面盘点，不直接改写 Docker 端口映射；修改端口需要重建容器或调整 Compose。</li>
        <li>对 0.0.0.0/:: 发布的端口，应结合飞牛原生防火墙、IP 防护和访问地图确认来源。</li>
        <li>需要限制为本机访问时，应在容器端口映射中绑定 127.0.0.1，例如 <code>127.0.0.1:8080:80</code>。</li>
      </ul>
    </section>
  </section>
</template>

<style scoped>
.docker-ports-tab { display: grid; gap: 16px; }
.ports-hero { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; flex-wrap: wrap; }
.ports-hero h2 { margin: 0 0 6px; font-size: 18px; }
.ports-hero p { margin: 0; max-width: 760px; color: var(--muted); font-size: 12px; line-height: 1.65; }
.port-stats { display: grid; grid-template-columns: repeat(4, minmax(86px, 1fr)); gap: 10px; }
.port-stats div { min-width: 86px; padding: 11px 13px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); display: grid; gap: 4px; }
.port-stats span { color: var(--muted); font-size: 11px; }
.port-stats b { font-size: 21px; font-variant-numeric: tabular-nums; }
.port-stats b.ok { color: var(--ok); }
.port-stats b.warn { color: var(--warn); }
.table-card { padding: 0; overflow: hidden; }
.ports-table { width: 100%; min-width: 900px; border-collapse: collapse; font-size: 13px; }
.ports-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); white-space: nowrap; }
.ports-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.ports-table tbody tr:hover { background: var(--panel-soft); }
.image-cell { max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.state-pill { display: inline-flex; border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 800; white-space: nowrap; }
.state-pill.ok { color: #15803d; background: rgba(34,197,94,.13); }
.state-pill.warn { color: #b45309; background: rgba(245,158,11,.14); }
.empty-row { text-align: center; color: var(--muted); padding: 30px !important; }
.error-card { display: grid; gap: 8px; color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.error-card p { margin: 0; }
.boundary-card h3 { margin: 0 0 10px; font-size: 15px; }
.boundary-card ul { margin: 0; padding-left: 20px; display: grid; gap: 8px; color: var(--muted); font-size: 13px; line-height: 1.65; }
.mobile-cards { display: none; }
.port-card { display: grid; gap: 8px; padding: 13px; border-bottom: 1px solid var(--line); }
.port-card p { margin: 0; color: var(--muted); font-size: 12px; word-break: break-all; }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.card-meta { display: flex; flex-wrap: wrap; gap: 10px; color: var(--muted); font-size: 12px; }
@media (max-width: 760px) { .desktop-table { display: none; } .mobile-cards { display: grid; } .port-stats { grid-template-columns: repeat(2, 1fr); width: 100%; } }
</style>
