<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { nativeDockerAction, searchDockerRegistry, type DockerRegistryItem } from '../../api/docker';
import { useUiStore } from '../../stores/ui';

const ui = useUiStore();
const query = ref('nginx');
const items = ref<DockerRegistryItem[]>([]);
const loading = ref(false);
const error = ref('');
const pending = ref('');

async function search(): Promise<void> {
  const keyword = query.value.trim();
  if (!keyword) {
    ui.toast('请输入镜像关键词', 'bad');
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const result = await searchDockerRegistry(keyword, 12);
    items.value = result.items;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '镜像仓库搜索失败';
    items.value = [];
  } finally {
    loading.value = false;
  }
}

async function pull(item: DockerRegistryItem): Promise<void> {
  if (pending.value) return;
  const ok = await ui.confirmAction({
    title: `确认拉取镜像「${item.name}」？`,
    detail: '将通过 Docker 引擎从 Docker Hub 拉取镜像；镜像较大时可能需要等待。',
    tone: 'warn',
    confirmLabel: '确认拉取'
  });
  if (!ok) return;
  pending.value = item.name;
  try {
    await nativeDockerAction('docker.image.pull', { ref: item.name }, 'YES');
    ui.toast(`镜像 ${item.name} 拉取任务已提交`, 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '镜像拉取失败', 'bad');
  } finally {
    pending.value = '';
  }
}

onMounted(() => void search());
</script>

<template>
  <section class="registry-tab">
    <div class="card registry-toolbar">
      <div>
        <h2>镜像仓库</h2>
        <p>搜索 Docker Hub 公共镜像并直接提交拉取；私有仓库登录与镜像加速请在 Docker 引擎配置中维护。</p>
      </div>
      <div class="search-row">
        <input v-model="query" class="search-input" placeholder="搜索镜像，例如 nginx、redis、postgres" @keyup.enter="search" />
        <button class="btn primary" :disabled="loading" @click="search">{{ loading ? '搜索中…' : '搜索' }}</button>
      </div>
    </div>

    <div v-if="error" class="card error-card"><b>仓库搜索失败</b><p>{{ error }}</p></div>

    <section v-else class="card table-card">
      <div class="table-scroll desktop-table">
        <table class="registry-table">
          <thead>
            <tr><th>镜像</th><th>说明</th><th>Star</th><th>拉取量</th><th>来源</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="item.name">
              <td><b>{{ item.name }}</b><span v-if="item.official" class="official-badge">官方</span></td>
              <td class="desc-cell">{{ item.description || '—' }}</td>
              <td>{{ item.stars.toLocaleString() }}</td>
              <td>{{ item.pulls.toLocaleString() }}</td>
              <td>{{ item.owner }}</td>
              <td><button class="btn mini primary" :disabled="pending === item.name" @click="pull(item)">{{ pending === item.name ? '拉取中' : '拉取' }}</button></td>
            </tr>
            <tr v-if="!loading && !items.length"><td colspan="6" class="empty-row">没有找到匹配镜像</td></tr>
          </tbody>
        </table>
      </div>
      <div class="mobile-cards">
        <article v-for="item in items" :key="`m-${item.name}`" class="registry-card">
          <div class="card-top"><b>{{ item.name }}</b><span v-if="item.official" class="official-badge">官方</span></div>
          <p>{{ item.description || '—' }}</p>
          <div class="card-meta"><span>Star {{ item.stars.toLocaleString() }}</span><span>拉取 {{ item.pulls.toLocaleString() }}</span><span>{{ item.owner }}</span></div>
          <button class="btn mini primary" :disabled="pending === item.name" @click="pull(item)">{{ pending === item.name ? '拉取中' : '拉取' }}</button>
        </article>
      </div>
    </section>
  </section>
</template>

<style scoped>
.registry-tab { display: grid; gap: 16px; }
.registry-toolbar { display: grid; gap: 14px; }
.registry-toolbar h2 { margin: 0 0 5px; font-size: 18px; }
.registry-toolbar p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
.search-row { display: flex; gap: 10px; }
.search-input { flex: 1; min-width: 220px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 10px 12px; }
.table-card { padding: 0; overflow: hidden; }
.registry-table { width: 100%; min-width: 900px; border-collapse: collapse; font-size: 13px; }
.registry-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); white-space: nowrap; }
.registry-table td { padding: 11px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.registry-table tbody tr:hover { background: var(--panel-soft); }
.desc-cell { max-width: 420px; color: var(--muted); font-size: 12px; }
.official-badge { display: inline-flex; margin-left: 8px; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 800; color: #15803d; background: rgba(34,197,94,.13); }
.empty-row { text-align: center; color: var(--muted); padding: 30px !important; }
.error-card { display: grid; gap: 8px; color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.error-card p { margin: 0; }
.mobile-cards { display: none; }
.registry-card { display: grid; gap: 9px; padding: 13px; border-bottom: 1px solid var(--line); }
.registry-card p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.card-meta { display: flex; flex-wrap: wrap; gap: 10px; color: var(--muted); font-size: 12px; }
@media (max-width: 760px) { .desktop-table { display: none; } .mobile-cards { display: grid; } .search-row { flex-direction: column; } }
</style>
