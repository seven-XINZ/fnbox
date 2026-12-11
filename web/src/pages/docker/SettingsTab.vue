<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { fetchDockerOverview, type DockerOverview } from '../../api/docker';
import { formatDockerBytes } from '../../stores/dockerResources';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const overview = ref<DockerOverview | null>(null);
const loading = ref(false);
const error = ref('');

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    overview.value = await fetchDockerOverview();
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Docker 设置读取失败';
  } finally {
    loading.value = false;
  }
}

useAutoRefresh(() => load(true), 20_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="docker-settings-tab">
    <div v-if="loading && !overview" class="card muted">正在读取 Docker 引擎设置…</div>
    <div v-else-if="error" class="card error-card"><b>Docker 设置不可用</b><p>{{ error }}</p></div>

    <template v-else-if="overview">
      <section class="card settings-card">
        <div class="card-head">
          <div>
            <h2>引擎设置</h2>
            <p>当前为只读视图。镜像加速、日志驱动、Cgroup、IPv6 与 daemon.json 写入属于宿主级变更，应通过飞牛系统或 Docker 官方配置流程执行。</p>
          </div>
          <span class="state-pill ok">只读监控</span>
        </div>
        <dl class="settings-grid">
          <div><dt>引擎版本</dt><dd>{{ overview.daemon.version || '—' }}</dd></div>
          <div><dt>引擎 ID</dt><dd class="mono">{{ overview.daemon.id || '—' }}</dd></div>
          <div><dt>操作系统</dt><dd>{{ overview.daemon.os || '—' }}</dd></div>
          <div><dt>架构 / 内核</dt><dd>{{ overview.daemon.architecture || '—' }} · {{ overview.daemon.kernel || '—' }}</dd></div>
          <div><dt>存储驱动</dt><dd>{{ overview.daemon.driver || '—' }}</dd></div>
          <div><dt>数据目录</dt><dd class="mono">{{ overview.daemon.rootDir || '—' }}</dd></div>
          <div><dt>Cgroup</dt><dd>{{ overview.daemon.cgroupDriver || '—' }} / {{ overview.daemon.cgroupVersion || '—' }}</dd></div>
          <div><dt>日志驱动</dt><dd>{{ overview.daemon.loggingDriver || '—' }}</dd></div>
          <div><dt>Live Restore</dt><dd>{{ overview.daemon.liveRestore ? '已启用' : '未启用' }}</dd></div>
          <div><dt>镜像层占用</dt><dd>{{ formatDockerBytes(overview.disk.layersSize) }}</dd></div>
          <div class="span-2"><dt>Registry Mirrors</dt><dd>{{ overview.daemon.mirrors.join('，') || '未配置' }}</dd></div>
          <div class="span-2"><dt>Insecure Registries</dt><dd>{{ overview.daemon.insecureRegistries.join('，') || '未配置' }}</dd></div>
        </dl>
      </section>

      <section class="card boundary-card">
        <h2>为什么这里不直接改 daemon.json？</h2>
        <ul>
          <li>Docker 引擎配置影响所有容器和飞牛应用，错误的 mirror、Cgroup 或日志配置可能导致容器无法启动。</li>
          <li>fnbox 当前以应用沙箱身份运行，宿主级 Docker daemon 写操作需要额外授权与备份回滚；本轮先提供真实状态和容量证据。</li>
          <li>镜像清理、卷删除、容器重启等常规运维仍可在对应 Tab 中按二次确认执行。</li>
        </ul>
      </section>
    </template>
  </section>
</template>

<style scoped>
.docker-settings-tab { display: grid; gap: 16px; }
.settings-card, .boundary-card { padding: 16px; }
.card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.card-head h2 { margin: 0 0 5px; font-size: 18px; }
.card-head p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.65; max-width: 760px; }
.state-pill { display: inline-flex; border-radius: 999px; padding: 4px 10px; font-size: 12px; font-weight: 800; white-space: nowrap; }
.state-pill.ok { color: #15803d; background: rgba(34,197,94,.13); }
.settings-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 16px; margin: 0; }
.settings-grid dt { color: var(--muted); font-size: 11px; margin-bottom: 4px; }
.settings-grid dd { margin: 0; font-size: 12px; font-weight: 650; overflow-wrap: anywhere; }
.settings-grid .span-2 { grid-column: span 2; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.boundary-card h2 { margin: 0 0 10px; font-size: 16px; }
.boundary-card ul { margin: 0; padding-left: 20px; display: grid; gap: 8px; color: var(--muted); font-size: 13px; line-height: 1.65; }
.error-card { display: grid; gap: 8px; color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.error-card p { margin: 0; }
@media (max-width: 900px) { .settings-grid { grid-template-columns: 1fr; } .settings-grid .span-2 { grid-column: span 1; } }
</style>
