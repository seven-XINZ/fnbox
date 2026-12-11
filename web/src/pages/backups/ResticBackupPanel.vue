<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import { useUiStore } from '../../stores/ui';
import { useAutoRefresh } from '../../composables/useAutoRefresh';
import {
  createResticJob,
  createResticRepo,
  deleteResticJob,
  deleteResticRepo,
  deleteResticSnapshot,
  dryRunResticJob,
  fetchBackrestStatus,
  fetchResticSnapshotTree,
  fetchResticSnapshots,
  fetchResticStatus,
  initResticRepo,
  runResticJob,
  restoreResticSnapshot,
  testResticRepo,
  unlockResticRepo,
  updateResticJob,
  updateResticRepo,
  type BackrestStatus,
  type ResticJob,
  type ResticRepo,
  type ResticSnapshot,
  type ResticTreeNode,
  type ResticDryRun,
  type ResticBackupResult,
  type ResticRestoreResult,
  type ResticRuntime,
} from '../../api/restic-backup';

const ui = useUiStore();
const loading = ref(false);
const busyKey = ref('');
const status = ref<Awaited<ReturnType<typeof fetchResticStatus>> | null>(null);
const runtime = computed<ResticRuntime | null>(() => status.value?.runtime ?? null);
const repos = computed<ResticRepo[]>(() => status.value?.repos ?? []);
const jobs = computed<ResticJob[]>(() => status.value?.jobs ?? []);
const selectedRepoId = ref('');
const selectedRepo = computed(() => repos.value.find((r) => r.id === selectedRepoId.value) ?? null);

const snapshots = ref<ResticSnapshot[]>([]);
const snapshotsLoading = ref(false);
const treeModalOpen = ref(false);
const treeLoading = ref(false);
const treeNodes = ref<ResticTreeNode[]>([]);
const treeSnapshot = ref<ResticSnapshot | null>(null);
const treePath = ref('');

const repoModalOpen = ref(false);
const editingRepo = ref<ResticRepo | null>(null);
const repoForm = ref({ name: '', type: 'local' as ResticRepo['type'], location: '', password: '', username: '', accessKeyId: '' });

const jobModalOpen = ref(false);
const editingJob = ref<ResticJob | null>(null);
const jobForm = ref({
  repoId: '', name: '', pathsText: '', excludesText: '',
  keepDaily: 7, keepWeekly: 4, keepMonthly: 6, compression: 'auto' as ResticJob['compression'],
});

const deleteModalOpen = ref(false);
const deleteTarget = ref<ResticSnapshot | null>(null);
const deleteConfirm = ref('');

const restoreModalOpen = ref(false);
const restoreTarget = ref<ResticSnapshot | null>(null);
const restoreForm = ref({ mode: 'temp' as 'temp' | 'original', targetPath: '', confirm: '', overwriteOriginal: false });
const restoreResult = ref<ResticRestoreResult | null>(null);

const infoModalOpen = ref(false);
const infoTitle = ref('');
const infoBody = ref('');
const dryRunResult = ref<ResticDryRun | null>(null);
const backupResult = ref<ResticBackupResult | null>(null);

const backrestOpen = ref(false);
const backrest = ref<BackrestStatus | null>(null);
const backrestLoading = ref(false);

function formatTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false });
}

function formatBytes(bytes?: number | null): string {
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

function linesToValues(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean))];
}

async function loadSnapshots(): Promise<void> {
  if (!selectedRepoId.value) {
    snapshots.value = [];
    return;
  }
  snapshotsLoading.value = true;
  try {
    const result = await fetchResticSnapshots(selectedRepoId.value);
    snapshots.value = result.snapshots ?? [];
  } catch (error) {
    snapshots.value = [];
    ui.toast(error instanceof Error ? error.message : '快照读取失败', 'bad');
  } finally {
    snapshotsLoading.value = false;
  }
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  try {
    status.value = await fetchResticStatus();
    if (!selectedRepoId.value && repos.value[0]) selectedRepoId.value = repos.value[0].id;
    if (selectedRepoId.value && !repos.value.some((r) => r.id === selectedRepoId.value)) selectedRepoId.value = repos.value[0]?.id ?? '';
    await loadSnapshots();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'restic 状态加载失败', 'bad');
  } finally {
    loading.value = false;
  }
}

function selectRepo(id: string): void {
  selectedRepoId.value = id;
  void loadSnapshots();
}

function openCreateRepo(): void {
  editingRepo.value = null;
  repoForm.value = { name: '', type: 'local', location: '', password: '', username: '', accessKeyId: '' };
  repoModalOpen.value = true;
}

function openEditRepo(repo: ResticRepo): void {
  editingRepo.value = repo;
  repoForm.value = {
    name: repo.name, type: repo.type, location: repo.location, password: '',
    username: repo.username ?? '', accessKeyId: repo.accessKeyId ?? '',
  };
  repoModalOpen.value = true;
}

async function submitRepo(): Promise<void> {
  if (!repoForm.value.name.trim()) return ui.toast('请填写仓库名称', 'bad');
  if (!repoForm.value.location.trim()) return ui.toast('请填写仓库地址', 'bad');
  if (!editingRepo.value && repoForm.value.password.length < 8) return ui.toast('仓库密码至少 8 位', 'bad');
  busyKey.value = 'repo-save';
  try {
    if (editingRepo.value) {
      await updateResticRepo(editingRepo.value.id, {
        name: repoForm.value.name.trim(),
        location: repoForm.value.location.trim(),
        username: repoForm.value.username.trim(),
        accessKeyId: repoForm.value.accessKeyId.trim(),
        ...(repoForm.value.password ? { password: repoForm.value.password } : {}),
      });
      ui.toast('仓库配置已更新', 'ok');
    } else {
      const result = await createResticRepo({
        name: repoForm.value.name.trim(),
        type: repoForm.value.type,
        location: repoForm.value.location.trim(),
        password: repoForm.value.password,
        username: repoForm.value.username.trim() || undefined,
        accessKeyId: repoForm.value.accessKeyId.trim() || undefined,
      });
      selectedRepoId.value = result.repo.id;
      ui.toast('仓库配置已保存，下一步请初始化', 'ok');
    }
    repoModalOpen.value = false;
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '仓库保存失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

async function removeRepo(repo: ResticRepo): Promise<void> {
  const confirmed = await ui.confirmAction({
    title: `确认删除仓库配置「${repo.name}」？`,
    detail: '仅删除 fnbox 中保存的仓库连接配置和密文密码，不会删除 restic 仓库数据；删除后需重新配置密码才能访问。',
    tone: 'danger',
    confirmLabel: '删除配置',
  });
  if (!confirmed) return;
  try {
    await deleteResticRepo(repo.id);
    ui.toast('仓库配置已删除', 'ok');
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '仓库删除失败', 'bad');
  }
}

async function repoAction(repo: ResticRepo, action: 'init' | 'test' | 'unlock'): Promise<void> {
  busyKey.value = `${action}-${repo.id}`;
  try {
    if (action === 'init') {
      const result = await initResticRepo(repo.id);
      ui.toast(result.repo.lastTestStatus === 'success' ? '仓库初始化完成' : '初始化未完成，请查看状态', result.repo.lastTestStatus === 'success' ? 'ok' : 'bad');
    } else if (action === 'test') {
      const result = await testResticRepo(repo.id);
      ui.toast(result.repo.lastTestStatus === 'success' ? '仓库连接正常' : '仓库连接失败', result.repo.lastTestStatus === 'success' ? 'ok' : 'bad');
    } else {
      const result = await unlockResticRepo(repo.id);
      ui.toast(`残留锁已清理：${result.output.slice(0, 80) || '完成'}`, 'ok');
    }
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '仓库操作失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

function openCreateJob(): void {
  if (!selectedRepoId.value) return ui.toast('请先创建并选择 restic 仓库', 'bad');
  editingJob.value = null;
  jobForm.value = {
    repoId: selectedRepoId.value, name: '', pathsText: '', excludesText: '',
    keepDaily: 7, keepWeekly: 4, keepMonthly: 6, compression: 'auto',
  };
  jobModalOpen.value = true;
}

function openEditJob(job: ResticJob): void {
  editingJob.value = job;
  jobForm.value = {
    repoId: job.repoId, name: job.name, pathsText: job.paths.join('\n'), excludesText: job.excludes.join('\n'),
    keepDaily: job.keepDaily, keepWeekly: job.keepWeekly, keepMonthly: job.keepMonthly, compression: job.compression,
  };
  jobModalOpen.value = true;
}

async function submitJob(): Promise<void> {
  const paths = linesToValues(jobForm.value.pathsText);
  if (!jobForm.value.name.trim()) return ui.toast('请填写任务名称', 'bad');
  if (!paths.length) return ui.toast('至少填写一个备份目录', 'bad');
  busyKey.value = 'job-save';
  try {
    const payload = {
      repoId: jobForm.value.repoId,
      name: jobForm.value.name.trim(),
      paths,
      excludes: linesToValues(jobForm.value.excludesText),
      keepDaily: Number(jobForm.value.keepDaily) || 0,
      keepWeekly: Number(jobForm.value.keepWeekly) || 0,
      keepMonthly: Number(jobForm.value.keepMonthly) || 0,
      compression: jobForm.value.compression,
    };
    if (editingJob.value) await updateResticJob(editingJob.value.id, payload);
    else await createResticJob(payload);
    ui.toast('备份任务已保存', 'ok');
    jobModalOpen.value = false;
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '任务保存失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

async function removeJob(job: ResticJob): Promise<void> {
  const confirmed = await ui.confirmAction({
    title: `确认删除备份任务「${job.name}」？`,
    detail: '只删除 fnbox 中的任务定义，不会删除已经生成的 restic 快照。',
    tone: 'danger',
    confirmLabel: '删除任务',
  });
  if (!confirmed) return;
  try {
    await deleteResticJob(job.id);
    ui.toast('任务已删除', 'ok');
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '任务删除失败', 'bad');
  }
}

async function dryRunJob(job: ResticJob): Promise<void> {
  busyKey.value = `dry-${job.id}`;
  try {
    dryRunResult.value = await dryRunResticJob(job.id);
    infoTitle.value = `预演结果：${job.name}`;
    infoBody.value = JSON.stringify(dryRunResult.value, null, 2);
    infoModalOpen.value = true;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '预演失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

async function runJob(job: ResticJob): Promise<void> {
  const confirmed = await ui.confirmAction({
    title: `确认立即执行备份「${job.name}」？`,
    detail: '将通过 Docker 中的官方 restic 镜像执行；备份期间会创建仓库锁，完成后自动释放。',
    tone: 'warn',
    confirmLabel: '开始备份',
  });
  if (!confirmed) return;
  busyKey.value = `run-${job.id}`;
  try {
    backupResult.value = await runResticJob(job.id);
    infoTitle.value = '备份完成';
    infoBody.value = JSON.stringify(backupResult.value, null, 2);
    infoModalOpen.value = true;
    await load();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '备份失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

async function openTree(snapshot: ResticSnapshot): Promise<void> {
  treeSnapshot.value = snapshot;
  treePath.value = '';
  treeModalOpen.value = true;
  treeLoading.value = true;
  try {
    const result = await fetchResticSnapshotTree(selectedRepoId.value, snapshot.id);
    treeNodes.value = result.nodes ?? [];
  } catch (error) {
    treeNodes.value = [];
    ui.toast(error instanceof Error ? error.message : '文件树读取失败', 'bad');
  } finally {
    treeLoading.value = false;
  }
}

async function reloadTree(): Promise<void> {
  if (!treeSnapshot.value) return;
  treeLoading.value = true;
  try {
    const result = await fetchResticSnapshotTree(selectedRepoId.value, treeSnapshot.value.id, treePath.value.trim());
    treeNodes.value = result.nodes ?? [];
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '文件树读取失败', 'bad');
  } finally {
    treeLoading.value = false;
  }
}

function openRestore(snapshot: ResticSnapshot): void {
  restoreTarget.value = snapshot;
  restoreForm.value = { mode: 'temp', targetPath: '', confirm: '', overwriteOriginal: false };
  restoreResult.value = null;
  restoreModalOpen.value = true;
}

async function submitRestore(): Promise<void> {
  if (!restoreTarget.value) return;
  if (restoreForm.value.mode === 'original') {
    if (restoreForm.value.confirm !== 'RESTORE') return ui.toast('恢复原路径必须输入 RESTORE 确认词', 'bad');
    if (!restoreForm.value.overwriteOriginal) return ui.toast('恢复原路径必须显式勾选覆盖确认', 'bad');
    if (!restoreForm.value.targetPath.trim()) return ui.toast('请填写原路径恢复目标目录', 'bad');
  }
  busyKey.value = 'restore';
  try {
    restoreResult.value = await restoreResticSnapshot({
      repoId: selectedRepoId.value,
      snapshotId: restoreTarget.value.id,
      mode: restoreForm.value.mode,
      targetPath: restoreForm.value.mode === 'original' ? restoreForm.value.targetPath.trim() : undefined,
      confirm: restoreForm.value.mode === 'original' ? restoreForm.value.confirm : undefined,
      overwriteOriginal: restoreForm.value.mode === 'original' ? restoreForm.value.overwriteOriginal : undefined,
      sourcePaths: restoreTarget.value.paths,
    });
    ui.toast(restoreResult.value.verified ? '恢复与抽样校验完成' : '恢复完成，但抽样校验存在提示', restoreResult.value.verified ? 'ok' : 'warn');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '恢复失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

function openDeleteSnapshot(snapshot: ResticSnapshot): void {
  deleteTarget.value = snapshot;
  deleteConfirm.value = '';
  deleteModalOpen.value = true;
}

async function submitDeleteSnapshot(): Promise<void> {
  if (!deleteTarget.value) return;
  if (deleteConfirm.value !== 'DELETE') return ui.toast('请输入 DELETE 确认词', 'bad');
  busyKey.value = 'delete-snapshot';
  try {
    const result = await deleteResticSnapshot(selectedRepoId.value, deleteTarget.value.id, deleteConfirm.value);
    snapshots.value = result.snapshots;
    ui.toast(`快照已删除，仓库占用 ${formatBytes(result.repoBytes)}`, 'ok');
    deleteModalOpen.value = false;
    deleteTarget.value = null;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '快照删除失败', 'bad');
  } finally {
    busyKey.value = '';
  }
}

async function openBackrest(): Promise<void> {
  backrestOpen.value = true;
  backrestLoading.value = true;
  try {
    backrest.value = await fetchBackrestStatus();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'backrest 状态读取失败', 'bad');
  } finally {
    backrestLoading.value = false;
  }
}

onMounted(() => void load());
useAutoRefresh(() => load(true), 20_000, { immediate: false });
</script>

<template>
  <div class="rb-panel">
    <section v-if="!runtime?.available" class="card rb-degraded">
      <h2>restic 备份未启用</h2>
      <p>当前未检测到可用 Docker 引擎，fnbox 不会在宿主机直接安装 restic 或提权运行。请先在飞牛应用中心启用 Docker，并确认 fnbox 应用用户可访问 Docker socket。</p>
      <p class="muted small">检测原因：{{ runtime?.reason || 'Docker 状态尚未加载' }}。启用后刷新本页即可使用仓库初始化、备份、快照恢复与审计。</p>
      <button class="btn primary" :disabled="loading" @click="load()">重新检测</button>
    </section>

    <template v-else>
      <section class="card rb-toolbar">
        <div>
          <h2>restic 加密备份</h2>
          <p>官方 restic 容器执行；仓库密码使用 AES-256-GCM 密文保存，界面不回显。恢复默认进入临时目录，不覆盖原路径。</p>
        </div>
        <div class="rb-actions">
          <select class="select" :value="selectedRepoId" @change="selectRepo(($event.target as HTMLSelectElement).value)">
            <option value="">选择仓库</option>
            <option v-for="repo in repos" :key="repo.id" :value="repo.id">{{ repo.name }} · {{ repo.type }}</option>
          </select>
          <button class="btn" @click="load()">刷新</button>
          <button class="btn" @click="openBackrest">backrest 只读状态</button>
          <button class="btn primary" @click="openCreateRepo">新建仓库</button>
          <button class="btn primary" :disabled="!selectedRepoId" @click="openCreateJob">新建备份任务</button>
        </div>
      </section>

      <section class="card rb-section">
        <div class="rb-section-head"><h3>仓库配置</h3><span class="muted small">密码仅显示掩码；忘记密码无法解密已有仓库</span></div>
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>名称</th><th>类型</th><th>地址</th><th>密码</th><th>最近检测</th><th class="actions-col">操作</th></tr></thead>
            <tbody>
              <tr v-for="repo in repos" :key="repo.id">
                <td><b>{{ repo.name }}</b><div class="muted small">{{ repo.id }}</div></td>
                <td>{{ repo.type }}</td>
                <td class="rb-location">{{ repo.location }}</td>
                <td>{{ repo.passwordMasked }}</td>
                <td>
                  <span class="state-pill" :class="repo.lastTestStatus === 'success' ? 'ok' : repo.lastTestStatus === 'failed' ? 'bad' : 'muted'">
                    {{ repo.lastTestStatus === 'success' ? '正常' : repo.lastTestStatus === 'failed' ? '失败' : '未检测' }}
                  </span>
                  <div class="muted small">{{ formatTime(repo.lastTestAt) }}</div>
                </td>
                <td>
                  <div class="row-actions">
                    <button class="btn mini" :disabled="busyKey === `init-${repo.id}`" @click="repoAction(repo, 'init')">初始化</button>
                    <button class="btn mini" :disabled="busyKey === `test-${repo.id}`" @click="repoAction(repo, 'test')">检测</button>
                    <button class="btn mini" @click="repoAction(repo, 'unlock')">清锁</button>
                    <button class="btn mini" @click="openEditRepo(repo)">编辑</button>
                    <button class="btn mini danger" @click="removeRepo(repo)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!repos.length"><td colspan="6" class="empty-row">还没有 restic 仓库；先创建本地、SFTP、WebDAV 或 S3 仓库。</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card rb-section">
        <div class="rb-section-head"><h3>备份任务</h3><span class="muted small">支持排除规则、keep-daily/weekly/monthly 与压缩策略</span></div>
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>任务</th><th>路径</th><th>保留策略</th><th>压缩</th><th>上次执行</th><th class="actions-col">操作</th></tr></thead>
            <tbody>
              <tr v-for="job in jobs" :key="job.id">
                <td><b>{{ job.name }}</b><div class="muted small">{{ job.repoId }}</div></td>
                <td><div v-for="p in job.paths" :key="p" class="rb-path">{{ p }}</div><div v-if="job.excludes.length" class="muted small">排除：{{ job.excludes.join('、') }}</div></td>
                <td>日 {{ job.keepDaily }} / 周 {{ job.keepWeekly }} / 月 {{ job.keepMonthly }}</td>
                <td>{{ job.compression }}</td>
                <td>{{ formatTime(job.lastRunAt) }}</td>
                <td>
                  <div class="row-actions">
                    <button class="btn mini" :disabled="busyKey === `dry-${job.id}`" @click="dryRunJob(job)">预演</button>
                    <button class="btn mini primary" :disabled="busyKey === `run-${job.id}`" @click="runJob(job)">立即备份</button>
                    <button class="btn mini" @click="openEditJob(job)">编辑</button>
                    <button class="btn mini danger" @click="removeJob(job)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!jobs.length"><td colspan="6" class="empty-row">还没有备份任务。</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card rb-section">
        <div class="rb-section-head">
          <h3>快照与恢复</h3>
          <button class="btn mini" :disabled="!selectedRepoId || snapshotsLoading" @click="loadSnapshots()">刷新快照</button>
        </div>
        <div v-if="!selectedRepoId" class="empty-row">请先选择仓库。</div>
        <div v-else class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>时间</th><th>快照</th><th>主机</th><th>路径/标签</th><th>大小/文件</th><th class="actions-col">操作</th></tr></thead>
            <tbody>
              <tr v-for="snapshot in snapshots" :key="snapshot.id">
                <td>{{ formatTime(snapshot.time) }}</td>
                <td><b>{{ snapshot.shortId }}</b><div class="muted small">{{ snapshot.id }}</div></td>
                <td>{{ snapshot.hostname || '—' }}</td>
                <td><div v-for="p in snapshot.paths" :key="p" class="rb-path">{{ p }}</div><div v-if="snapshot.tags.length" class="muted small">{{ snapshot.tags.join('、') }}</div></td>
                <td>{{ formatBytes(snapshot.size) }}<div class="muted small">{{ snapshot.files ?? '—' }} 个文件</div></td>
                <td>
                  <div class="row-actions">
                    <button class="btn mini" @click="openTree(snapshot)">文件树</button>
                    <button class="btn mini primary" @click="openRestore(snapshot)">恢复演练</button>
                    <button class="btn mini danger" @click="openDeleteSnapshot(snapshot)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!snapshots.length && !snapshotsLoading"><td colspan="6" class="empty-row">该仓库暂无快照；完成一次备份后会显示在这里。</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card rb-section">
        <h3>最近备份与恢复审计记录</h3>
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>时间</th><th>类型</th><th>结果</th><th>关键指标</th></tr></thead>
            <tbody>
              <tr v-for="(run, index) in (status?.runs ?? []).slice(0, 12)" :key="String(run.id ?? index)">
                <td>{{ formatTime(String(run.at ?? '')) }}</td>
                <td>{{ run.type === 'backup' ? '备份' : '恢复' }}</td>
                <td><span class="state-pill" :class="run.result === 'success' ? 'ok' : 'warn'">{{ run.result === 'success' ? '成功' : '警告' }}</span></td>
                <td class="rb-location">{{ JSON.stringify({ snapshot: run.shortId, files: run.filesNew ?? run.fileCount, bytes: run.totalBytesProcessed ?? run.totalBytes, sampled: run.sampled, matched: run.matched, durationMs: run.durationMs }) }}</td>
              </tr>
              <tr v-if="!(status?.runs ?? []).length"><td colspan="4" class="empty-row">暂无 restic 运行记录。</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <Modal :open="repoModalOpen" :title="editingRepo ? '编辑 restic 仓库' : '新建 restic 仓库'" width="620px" @close="repoModalOpen = false">
      <div class="rb-form-grid">
        <label class="form-field"><span>仓库名称</span><input v-model="repoForm.name" placeholder="例如 NAS 本地备份" /></label>
        <label class="form-field"><span>仓库类型</span>
          <select v-model="repoForm.type" :disabled="Boolean(editingRepo)">
            <option value="local">本地目录</option>
            <option value="sftp">SFTP</option>
            <option value="webdav">WebDAV</option>
            <option value="s3">S3 兼容对象存储</option>
          </select>
        </label>
        <label class="form-field rb-span-2"><span>仓库地址</span><input v-model="repoForm.location" :placeholder="repoForm.type === 'local' ? '/srv/fnbox-restic-repo' : repoForm.type === 'sftp' ? 'sftp:user@host:/backup/fnbox' : repoForm.type === 'webdav' ? 'https://host/webdav/fnbox' : 's3:s3.amazonaws.com/bucket/prefix'" /></label>
        <label class="form-field"><span>仓库密码{{ editingRepo ? '（留空表示不修改）' : '' }}</span><input v-model="repoForm.password" type="password" autocomplete="new-password" placeholder="至少 8 位" /></label>
        <label class="form-field"><span>SFTP/WebDAV 用户名</span><input v-model="repoForm.username" autocomplete="off" /></label>
        <label class="form-field rb-span-2"><span>S3 Access Key ID</span><input v-model="repoForm.accessKeyId" autocomplete="off" /></label>
      </div>
      <p class="help-text">密码使用本机 AES-256-GCM 密钥加密保存；界面不会回显。忘记密码后无法解密已有仓库，只能在 restic 侧重建或使用已有密码恢复。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="repoModalOpen = false">取消</button>
        <button class="btn primary" :disabled="busyKey === 'repo-save'" @click="submitRepo">保存仓库</button>
      </div>
    </Modal>

    <Modal :open="jobModalOpen" :title="editingJob ? '编辑备份任务' : '新建备份任务'" width="680px" @close="jobModalOpen = false">
      <div class="rb-form-grid">
        <label class="form-field"><span>任务名称</span><input v-model="jobForm.name" placeholder="例如 每日应用数据备份" /></label>
        <label class="form-field"><span>目标仓库</span>
          <select v-model="jobForm.repoId">
            <option v-for="repo in repos" :key="repo.id" :value="repo.id">{{ repo.name }}</option>
          </select>
        </label>
        <label class="form-field rb-span-2"><span>备份目录（每行一个绝对路径）</span><textarea v-model="jobForm.pathsText" rows="4" placeholder="/srv/fnbox-backup/data"></textarea></label>
        <label class="form-field rb-span-2"><span>排除规则（每行一个 glob）</span><textarea v-model="jobForm.excludesText" rows="3" placeholder="*.tmp&#10;node_modules"></textarea></label>
        <label class="form-field"><span>keep-daily</span><input v-model.number="jobForm.keepDaily" type="number" min="0" max="3650" /></label>
        <label class="form-field"><span>keep-weekly</span><input v-model.number="jobForm.keepWeekly" type="number" min="0" max="3650" /></label>
        <label class="form-field"><span>keep-monthly</span><input v-model.number="jobForm.keepMonthly" type="number" min="0" max="3650" /></label>
        <label class="form-field"><span>压缩策略</span>
          <select v-model="jobForm.compression"><option value="auto">auto</option><option value="off">off</option><option value="max">max</option></select>
        </label>
      </div>
      <p class="help-text">备份目录会以只读方式挂载进 restic 容器；预演阶段会拒绝 /root、/etc、/usr、/var/lib 等 root 专属路径。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="jobModalOpen = false">取消</button>
        <button class="btn primary" :disabled="busyKey === 'job-save'" @click="submitJob">保存任务</button>
      </div>
    </Modal>

    <Modal :open="treeModalOpen" :title="`快照文件树：${treeSnapshot?.shortId ?? ''}`" width="760px" @close="treeModalOpen = false">
      <div class="rb-tree-toolbar">
        <input class="input" v-model="treePath" placeholder="可选：输入快照内子路径" @keyup.enter="reloadTree" />
        <button class="btn" :disabled="treeLoading" @click="reloadTree">读取</button>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>名称</th><th>类型</th><th>大小</th><th>修改时间</th></tr></thead>
          <tbody>
            <tr v-for="node in treeNodes" :key="node.path">
              <td class="rb-location">{{ node.path }}</td>
              <td>{{ node.type }}</td>
              <td>{{ formatBytes(node.size) }}</td>
              <td>{{ formatTime(node.mtime) }}</td>
            </tr>
            <tr v-if="!treeNodes.length"><td colspan="4" class="empty-row">暂无文件节点。</td></tr>
          </tbody>
        </table>
      </div>
    </Modal>

    <Modal :open="restoreModalOpen" :title="`恢复演练：${restoreTarget?.shortId ?? ''}`" width="680px" @close="restoreModalOpen = false">
      <div class="rb-form-grid">
        <label class="form-field rb-span-2"><span>恢复模式</span>
          <select v-model="restoreForm.mode">
            <option value="temp">临时目录（默认，不覆盖原路径）</option>
            <option value="original">恢复到原路径（高危，需二次确认）</option>
          </select>
        </label>
        <label v-if="restoreForm.mode === 'original'" class="form-field rb-span-2"><span>原路径目标目录</span><input v-model="restoreForm.targetPath" placeholder="例如 /srv/fnbox-restore-target" /></label>
        <label v-if="restoreForm.mode === 'original'" class="check-field rb-span-2"><input v-model="restoreForm.overwriteOriginal" type="checkbox" /> 我确认覆盖目标目录中的同名文件</label>
        <label v-if="restoreForm.mode === 'original'" class="form-field rb-span-2"><span>输入 RESTORE 确认词</span><input v-model="restoreForm.confirm" placeholder="RESTORE" /></label>
      </div>
      <div v-if="restoreResult" class="rb-result">
        <b :class="restoreResult.verified ? 'rb-ok' : 'rb-warn-text'">{{ restoreResult.verified ? '恢复与抽样校验通过' : '恢复完成但存在提示' }}</b>
        <p>目录：{{ restoreResult.restoreDir }}</p>
        <p>文件 {{ restoreResult.fileCount }} 个 / {{ formatBytes(restoreResult.totalBytes) }}；抽样 {{ restoreResult.sampled }} 个，匹配 {{ restoreResult.matched }} 个，耗时 {{ restoreResult.durationMs }}ms。</p>
        <p v-if="restoreResult.reason" class="muted small">{{ restoreResult.reason }}</p>
        <div v-if="restoreResult.mismatches.length" class="rb-mismatch">{{ restoreResult.mismatches.join('\n') }}</div>
      </div>
      <p class="help-text">临时恢复会在 fnbox 数据目录下创建 0700 临时目录，并按 1% 抽样比对源文件 SHA-256；恢复原路径不会作为默认选项。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="restoreModalOpen = false">关闭</button>
        <button class="btn primary" :disabled="busyKey === 'restore'" @click="submitRestore">执行恢复</button>
      </div>
    </Modal>

    <Modal :open="deleteModalOpen" title="删除 restic 快照" width="560px" @close="deleteModalOpen = false">
      <p>即将删除快照 <b>{{ deleteTarget?.shortId }}</b>（{{ deleteTarget?.id }}），并执行 prune 回收数据。此操作不可撤销。</p>
      <label class="form-field"><span>输入 DELETE 确认词</span><input v-model="deleteConfirm" placeholder="DELETE" /></label>
      <div class="modal-actions">
        <button class="btn ghost" @click="deleteModalOpen = false">取消</button>
        <button class="btn danger" :disabled="busyKey === 'delete-snapshot' || deleteConfirm !== 'DELETE'" @click="submitDeleteSnapshot">确认删除</button>
      </div>
    </Modal>

    <Modal :open="infoModalOpen" :title="infoTitle" width="760px" @close="infoModalOpen = false">
      <pre class="rb-code">{{ infoBody }}</pre>
      <div class="modal-actions"><button class="btn primary" @click="infoModalOpen = false">知道了</button></div>
    </Modal>

    <Modal :open="backrestOpen" title="backrest 只读状态" width="760px" @close="backrestOpen = false">
      <div v-if="backrestLoading" class="empty-row">正在读取 backrest 状态…</div>
      <template v-else-if="backrest">
        <p><span class="state-pill" :class="backrest.running ? 'ok' : 'muted'">{{ backrest.running ? '检测到进程' : '未检测到进程' }}</span> {{ backrest.note }}</p>
        <p class="muted small">配置文件：{{ backrest.configPath || '未发现可读取配置' }}</p>
        <div v-for="repo in backrest.repos" :key="repo.id" class="rb-backrest-repo">
          <b>{{ repo.name }}</b> <span class="muted small">{{ repo.uri }}</span>
          <div v-if="repo.error" class="rb-warn-text">{{ repo.error }}</div>
          <div v-for="snapshot in repo.snapshots" :key="snapshot.id" class="rb-path">{{ formatTime(snapshot.time) }} · {{ snapshot.shortId }} · {{ formatBytes(snapshot.size) }}</div>
        </div>
        <pre class="rb-code">{{ JSON.stringify(backrest.config, null, 2) }}</pre>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.rb-panel { display: grid; gap: 16px; }
.rb-degraded { padding: 20px; display: grid; gap: 10px; }
.rb-degraded h2 { margin: 0; font-size: 18px; }
.rb-toolbar { padding: 16px; display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.rb-toolbar h2, .rb-section h3 { margin: 0 0 6px; font-size: 17px; }
.rb-toolbar p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.6; max-width: 720px; }
.rb-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.rb-section { padding: 16px; display: grid; gap: 12px; }
.rb-section-head { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; }
.rb-location { max-width: 320px; word-break: break-all; font-size: 12px; }
.rb-path { font-size: 12px; word-break: break-all; }
.rb-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.rb-span-2 { grid-column: span 2; }
.rb-form-grid textarea { width: 100%; border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); font: inherit; }
.rb-tree-toolbar { display: flex; gap: 8px; margin-bottom: 12px; }
.rb-tree-toolbar .input { flex: 1; }
.rb-result { border: 1px solid var(--line); border-radius: 12px; padding: 12px; display: grid; gap: 6px; background: var(--panel-soft); }
.rb-result p { margin: 0; font-size: 13px; }
.rb-ok { color: var(--ok); }
.rb-warn-text { color: var(--warn); }
.rb-mismatch { white-space: pre-wrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--bad); }
.rb-code { max-height: 420px; overflow: auto; margin: 0; padding: 12px; border-radius: 12px; background: var(--panel-soft); border: 1px solid var(--line); font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
.rb-backrest-repo { display: grid; gap: 5px; padding: 10px 0; border-bottom: 1px solid var(--line); }
@media (max-width: 760px) {
  .rb-form-grid { grid-template-columns: 1fr; }
  .rb-span-2 { grid-column: span 1; }
  .rb-toolbar { flex-direction: column; }
  .rb-actions { width: 100%; }
  .rb-actions .select { flex: 1; min-width: 180px; }
  .rb-section .table-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .rb-section table.data-table { min-width: 760px; }
  .rb-section table.data-table th { white-space: nowrap; }
  .rb-section .row-actions { flex-wrap: wrap; }
}
</style>
