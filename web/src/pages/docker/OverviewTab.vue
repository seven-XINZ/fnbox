<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { fetchDockerOverview, type DockerOverview } from '../../api/docker';
import { formatDockerBytes } from '../../stores/dockerResources';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const emit = defineEmits<{
  (event: 'navigate', tab: 'containers' | 'images' | 'volumes' | 'networks' | 'compose' | 'registry' | 'settings'): void;
}>();

const overview = ref<DockerOverview | null>(null);
const loading = ref(false);
const error = ref('');

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    overview.value = await fetchDockerOverview();
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Docker 概览读取失败';
  } finally {
    loading.value = false;
  }
}

useAutoRefresh(() => load(true), 15_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="docker-overview-tab">
    <div v-if="loading && !overview" class="card muted">正在读取 Docker 引擎状态…</div>
    <div v-else-if="error" class="card error-card">
      <b>Docker 概览不可用</b>
      <p>{{ error }}</p>
    </div>

    <template v-else-if="overview">
      <div class="stat-grid">
        <button class="stat-tile" type="button" @click="emit('navigate', 'containers')">
          <span>容器</span><b>{{ overview.counts.containers }}</b><small>{{ overview.counts.running }} 运行中 · {{ overview.counts.stopped }} 已停止</small>
        </button>
        <button class="stat-tile" type="button" @click="emit('navigate', 'images')">
          <span>镜像</span><b>{{ overview.counts.images }}</b><small>{{ formatDockerBytes(overview.disk.images.size) }} 占用</small>
        </button>
        <button class="stat-tile" type="button" @click="emit('navigate', 'volumes')">
          <span>数据卷</span><b>{{ overview.counts.volumes }}</b><small>{{ formatDockerBytes(overview.disk.volumes.size) }} 占用</small>
        </button>
        <button class="stat-tile" type="button" @click="emit('navigate', 'networks')">
          <span>网络</span><b>{{ overview.counts.networks }}</b><small>自定义与内置网络</small>
        </button>
        <button class="stat-tile" type="button" @click="emit('navigate', 'compose')">
          <span>Compose 项目</span><b>{{ overview.counts.stacks }}</b><small>按容器标签聚合</small>
        </button>
        <button class="stat-tile" type="button" @click="emit('navigate', 'registry')">
          <span>镜像仓库</span><b>搜索</b><small>Docker Hub 公共镜像</small>
        </button>
      </div>

      <div class="overview-grid">
        <section class="card info-card">
          <div class="card-head">
            <div>
              <h2>引擎信息</h2>
              <p>{{ overview.daemon.name || 'Docker Engine' }} · {{ overview.daemon.version || '版本未知' }}</p>
            </div>
            <button class="btn mini" type="button" @click="emit('navigate', 'settings')">引擎设置</button>
          </div>
          <dl class="kv-grid">
            <div><dt>操作系统</dt><dd>{{ overview.daemon.os || '—' }}</dd></div>
            <div><dt>架构</dt><dd>{{ overview.daemon.architecture || '—' }}</dd></div>
            <div><dt>内核</dt><dd>{{ overview.daemon.kernel || '—' }}</dd></div>
            <div><dt>存储驱动</dt><dd>{{ overview.daemon.driver || '—' }}</dd></div>
            <div><dt>Cgroup</dt><dd>{{ overview.daemon.cgroupDriver || '—' }} {{ overview.daemon.cgroupVersion }}</dd></div>
            <div><dt>日志驱动</dt><dd>{{ overview.daemon.loggingDriver || '—' }}</dd></div>
            <div><dt>Live Restore</dt><dd>{{ overview.daemon.liveRestore ? '已启用' : '未启用' }}</dd></div>
            <div><dt>数据目录</dt><dd class="mono">{{ overview.daemon.rootDir || '—' }}</dd></div>
            <div class="span-2"><dt>Registry Mirrors</dt><dd>{{ overview.daemon.mirrors.join('，') || '未配置' }}</dd></div>
            <div class="span-2"><dt>Insecure Registries</dt><dd>{{ overview.daemon.insecureRegistries.join('，') || '未配置' }}</dd></div>
          </dl>
        </section>

        <section class="card disk-card">
          <div class="card-head">
            <div>
              <h2>磁盘占用</h2>
              <p>Docker 系统视图，清理操作请在镜像/数据卷页确认后执行。</p>
            </div>
          </div>
          <div class="disk-list">
            <div class="disk-row"><span>镜像</span><b>{{ overview.disk.images.count }} 个 · {{ formatDockerBytes(overview.disk.images.size) }}</b></div>
            <div class="disk-row"><span>容器可写层</span><b>{{ overview.disk.containers.count }} 个 · {{ formatDockerBytes(overview.disk.containers.size) }}</b></div>
            <div class="disk-row"><span>数据卷</span><b>{{ overview.disk.volumes.count }} 个 · {{ formatDockerBytes(overview.disk.volumes.size) }}</b></div>
            <div class="disk-row"><span>构建缓存</span><b>{{ overview.disk.buildCache.count }} 个 · {{ formatDockerBytes(overview.disk.buildCache.size) }}</b></div>
            <div class="disk-row total"><span>Layers 总计</span><b>{{ formatDockerBytes(overview.disk.layersSize) }}</b></div>
          </div>
          <div class="button-row">
            <button class="btn" type="button" @click="emit('navigate', 'images')">管理镜像</button>
            <button class="btn" type="button" @click="emit('navigate', 'volumes')">管理数据卷</button>
            <button class="btn" type="button" @click="emit('navigate', 'compose')">Compose</button>
          </div>
        </section>
      </div>
    </template>
  </section>
</template>

<style scoped>
.docker-overview-tab { display: grid; gap: 16px; }
.stat-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
.stat-tile { text-align: left; border: 1px solid var(--line); background: var(--panel); border-radius: var(--radius); padding: 14px; display: grid; gap: 6px; color: var(--text); box-shadow: var(--shadow); cursor: pointer; font: inherit; }
.stat-tile:hover { border-color: var(--accent); transform: translateY(-1px); }
.stat-tile span { color: var(--muted); font-size: 12px; }
.stat-tile b { font-size: 24px; font-variant-numeric: tabular-nums; }
.stat-tile small { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.overview-grid { display: grid; grid-template-columns: 1.45fr .9fr; gap: 16px; align-items: start; }
.card { padding: 16px; }
.card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.card-head h2 { margin: 0 0 4px; font-size: 17px; }
.card-head p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
.kv-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; margin: 0; }
.kv-grid div { min-width: 0; }
.kv-grid dt { color: var(--muted); font-size: 11px; margin-bottom: 4px; }
.kv-grid dd { margin: 0; font-size: 12px; font-weight: 650; overflow-wrap: anywhere; }
.kv-grid .span-2 { grid-column: span 2; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.disk-list { display: grid; gap: 10px; margin-bottom: 14px; }
.disk-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); font-size: 12px; }
.disk-row span { color: var(--muted); }
.disk-row b { font-variant-numeric: tabular-nums; text-align: right; }
.disk-row.total { border-color: color-mix(in srgb, var(--accent) 35%, var(--line)); background: var(--accent-soft); }
.button-row { display: flex; gap: 8px; flex-wrap: wrap; }
.error-card { display: grid; gap: 8px; color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.error-card p { margin: 0; }
@media (max-width: 1200px) { .stat-grid { grid-template-columns: repeat(3, 1fr); } .overview-grid { grid-template-columns: 1fr; } }
@media (max-width: 700px) { .stat-grid { grid-template-columns: repeat(2, 1fr); } .kv-grid { grid-template-columns: 1fr; } .kv-grid .span-2 { grid-column: span 1; } }
</style>
