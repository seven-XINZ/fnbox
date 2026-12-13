<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import Modal from '../components/Modal.vue';
import ResticBackupPanel from './backups/ResticBackupPanel.vue';
import { useUiStore } from '../stores/ui';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import {
  applyBackupCreatePlan,
  applyBackupVerifyPlan,
  applyTaskCreatePlan,
  applyTaskDeletePlan,
  applyTaskUpdatePlan,
  createBackupPlan,
  createBackupVerifyPlan,
  createTaskDeletePlan,
  createTaskPlan,
  createTaskUpdatePlan,
  fetchBackups,
  fetchTasks,
  runTask,
  type BackupRecord,
  type BackupVerification,
  type Task,
  type TaskAction,
  type TaskPlan,
  type TaskRun
} from '../api/tasks-backups';

const props = withDefaults(defineProps<{ initialTab?: 'tasks' | 'backups' }>(), { initialTab: 'tasks' });
const ui = useUiStore();

const tab = ref<'tasks' | 'backups'>(props.initialTab);
const backupView = ref<'json' | 'restic'>('json');
watch(() => props.initialTab, (next) => { tab.value = next; });
const loading = ref(false);
const error = ref('');
const tasks = ref<Task[]>([]);
const runs = ref<TaskRun[]>([]);
const backups = ref<BackupRecord[]>([]);
const verifications = ref<BackupVerification[]>([]);

const taskModalOpen = ref(false);
const editingTask = ref<Task | null>(null);
const taskForm = ref({ name: '', action: 'checks' as TaskAction, intervalMinutes: 60, enabled: true });
const taskSaving = ref(false);

const backupModalOpen = ref(false);
const backupName = ref('');
const backupSaving = ref(false);

// IMP-004a：五动作统一“创建计划 → 预览 summary/impacts → 确认 → apply”两步流。
interface PendingPlan {
  plan: TaskPlan;
  title: string;
  confirmLabel: string;
  danger: boolean;
  apply: () => Promise<void>;
}
const planModalOpen = ref(false);
const pendingPlan = ref<PendingPlan | null>(null);
const planApplying = ref(false);

function openPlanConfirm(plan: TaskPlan, opts: { title: string; confirmLabel: string; danger?: boolean; apply: () => Promise<void> }): void {
  pendingPlan.value = { plan, title: opts.title, confirmLabel: opts.confirmLabel, danger: opts.danger ?? false, apply: opts.apply };
  planModalOpen.value = true;
}

async function confirmPendingPlan(): Promise<void> {
  const pending = pendingPlan.value;
  if (!pending) return;
  planApplying.value = true;
  try {
    await pending.apply();
    planModalOpen.value = false;
    pendingPlan.value = null;
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '计划执行失败', 'bad');
  } finally {
    planApplying.value = false;
  }
}

const actionLabels: Record<TaskAction, string> = {
  checks: '健康体检',
  report: '诊断报告',
  probe: '能力探测',
  backup: '配置备份',
  'cert-renew': '证书续签'
};

const enabledCount = computed(() => tasks.value.filter((t) => t.enabled).length);
const failedRuns = computed(() => runs.value.filter((r) => r.status === 'failed').length);
const latestVerification = computed(() => verifications.value[0] ?? null);

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

async function loadTasks(): Promise<void> {
  const result = await fetchTasks();
  tasks.value = result.tasks ?? [];
  runs.value = result.runs ?? [];
}

async function loadBackups(): Promise<void> {
  const result = await fetchBackups();
  backups.value = result.backups ?? [];
  verifications.value = result.verifications ?? [];
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    await Promise.all([loadTasks(), loadBackups()]);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '任务与备份数据加载失败';
  } finally {
    loading.value = false;
  }
}

function switchTab(next: 'tasks' | 'backups'): void {
  tab.value = next;
}

function switchBackupView(next: 'json' | 'restic'): void {
  backupView.value = next;
}

function openCreateTask(): void {
  editingTask.value = null;
  taskForm.value = { name: '', action: 'checks', intervalMinutes: 60, enabled: true };
  taskModalOpen.value = true;
}

function openEditTask(task: Task): void {
  editingTask.value = task;
  taskForm.value = { name: task.name, action: task.action, intervalMinutes: task.intervalMinutes, enabled: task.enabled };
  taskModalOpen.value = true;
}

async function submitTask(): Promise<void> {
  const name = taskForm.value.name.trim();
  if (!name) return ui.toast('请填写任务名称', 'bad');
  if (!Number.isFinite(taskForm.value.intervalMinutes) || taskForm.value.intervalMinutes < 1) return ui.toast('周期必须大于 0 分钟', 'bad');
  taskSaving.value = true;
  try {
    if (editingTask.value) {
      const id = editingTask.value.id;
      const plan = await createTaskUpdatePlan(id, { ...taskForm.value, name });
      openPlanConfirm(plan, {
        title: `确认更新任务「${name}」？`,
        confirmLabel: '保存修改',
        apply: async () => {
          await applyTaskUpdatePlan(plan.id, plan.resourceVersion);
          ui.toast('任务已更新', 'ok');
          taskModalOpen.value = false;
          await loadTasks();
        }
      });
    } else {
      const plan = await createTaskPlan({ ...taskForm.value, name });
      openPlanConfirm(plan, {
        title: '确认创建计划任务？',
        confirmLabel: '创建任务',
        apply: async () => {
          await applyTaskCreatePlan(plan.id, plan.resourceVersion);
          ui.toast('任务已创建', 'ok');
          taskModalOpen.value = false;
          await loadTasks();
        }
      });
    }
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '保存任务失败', 'bad');
  } finally {
    taskSaving.value = false;
  }
}

async function toggleTask(task: Task): Promise<void> {
  try {
    const plan = await createTaskUpdatePlan(task.id, { enabled: !task.enabled });
    openPlanConfirm(plan, {
      title: task.enabled ? `确认停用任务「${task.name}」？` : `确认启用任务「${task.name}」？`,
      confirmLabel: task.enabled ? '停用' : '启用',
      apply: async () => {
        await applyTaskUpdatePlan(plan.id, plan.resourceVersion);
        ui.toast(task.enabled ? '任务已停用' : '任务已启用', 'ok');
        await loadTasks();
      }
    });
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '状态更新失败', 'bad');
  }
}

async function runTaskNow(task: Task): Promise<void> {
  const confirmed = await ui.confirmAction({
    title: `确认立即执行「${task.name}」？`,
    detail: `动作：${actionLabels[task.action]}；任务会在后台执行并写入运行历史。`,
    tone: 'warn',
    confirmLabel: '立即执行'
  });
  if (!confirmed) return;
  try {
    const run = await runTask(task.id);
    ui.toast(run.status === 'success' ? '任务执行完成' : '任务执行失败', run.status === 'success' ? 'ok' : 'bad');
    await loadTasks();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '任务执行失败', 'bad');
  }
}

async function removeTask(task: Task): Promise<void> {
  try {
    const plan = await createTaskDeletePlan(task.id);
    openPlanConfirm(plan, {
      title: `确认删除任务「${task.name}」？`,
      confirmLabel: '确认删除',
      danger: true,
      apply: async () => {
        // 红级动作：apply 必须携带 APPLY 确认词（对象或位置参数等价写法，此处用位置参数）。
        await applyTaskDeletePlan(plan.id, plan.resourceVersion, 'APPLY');
        ui.toast('任务已删除', 'ok');
        await loadTasks();
      }
    });
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '删除失败', 'bad');
  }
}

function openCreateBackup(): void {
  backupName.value = `配置备份 ${new Date().toISOString().slice(0, 10)}`;
  backupModalOpen.value = true;
}

async function submitBackup(): Promise<void> {
  const name = backupName.value.trim();
  if (!name) return ui.toast('请填写备份名称', 'bad');
  backupSaving.value = true;
  try {
    const plan = await createBackupPlan(name);
    openPlanConfirm(plan, {
      title: '确认创建配置备份？',
      confirmLabel: '创建备份',
      apply: async () => {
        const applied = await applyBackupCreatePlan(plan.id, plan.resourceVersion);
        const record = applied.result as BackupRecord | undefined;
        ui.toast(record?.status === 'success' ? `备份完成：${record.files} 个文件` : '备份已执行', 'ok');
        backupModalOpen.value = false;
        await loadBackups();
      }
    });
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '备份失败', 'bad');
  } finally {
    backupSaving.value = false;
  }
}

async function verifyBackupNow(backup: BackupRecord): Promise<void> {
  try {
    const plan = await createBackupVerifyPlan(backup.id);
    openPlanConfirm(plan, {
      title: `确认校验备份「${backup.name}」？`,
      confirmLabel: '开始校验',
      apply: async () => {
        const applied = await applyBackupVerifyPlan(plan.id, plan.resourceVersion);
        const row = applied.result as BackupVerification | undefined;
        ui.toast(row?.result === 'pass' ? `校验通过：${row.detail}` : `校验失败：${row?.detail ?? ''}`, row?.result === 'pass' ? 'ok' : 'bad');
        await loadBackups();
      }
    });
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '校验失败', 'bad');
  }
}

useAutoRefresh(() => load(true), 15_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="tasks-page">
    <div class="card page-toolbar">
      <div>
        <h1>计划任务与备份</h1>
        <p>任务调度、立即执行、配置备份与可读性校验；写操作保留审计与二次确认。</p>
      </div>
      <div class="toolbar-actions">
        <button v-if="tab === 'tasks'" class="btn primary" @click="openCreateTask">新建任务</button>
        <button v-else class="btn primary" @click="openCreateBackup">创建备份</button>
      </div>
    </div>

    <div class="card view-switch">
      <button class="switch-btn" :class="{ active: tab === 'tasks' }" @click="switchTab('tasks')">计划任务</button>
      <button class="switch-btn" :class="{ active: tab === 'backups' }" @click="switchTab('backups')">配置备份</button>
    </div>

    <div v-if="error" class="card error-card"><b>数据加载失败</b><p>{{ error }}</p><button class="btn primary" @click="load">重新加载</button></div>

    <template v-else-if="tab === 'tasks'">
      <div class="stat-grid">
        <div class="card stat-card"><span>任务总数</span><b>{{ tasks.length }}</b></div>
        <div class="card stat-card"><span>启用中</span><b>{{ enabledCount }}</b></div>
        <div class="card stat-card"><span>最近失败</span><b :class="{ bad: failedRuns > 0 }">{{ failedRuns }}</b></div>
        <div class="card stat-card"><span>最近运行</span><b>{{ formatTime(runs[0]?.at) }}</b></div>
      </div>

      <section class="card table-card">
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>任务</th><th>动作</th><th>周期</th><th>状态</th><th>上次运行</th><th>下次运行</th><th class="actions-col">操作</th></tr></thead>
            <tbody>
              <tr v-for="task in tasks" :key="task.id">
                <td><b>{{ task.name }}</b><div class="muted small">{{ task.id }}</div></td>
                <td>{{ actionLabels[task.action] }}</td>
                <td>每 {{ task.intervalMinutes }} 分钟</td>
                <td><span class="state-pill" :class="task.enabled ? 'ok' : 'muted'">{{ task.enabled ? '已启用' : '已停用' }}</span></td>
                <td>{{ formatTime(task.lastRun) }}</td>
                <td>{{ task.enabled ? formatTime(task.nextRun) : '—' }}</td>
                <td>
                  <div class="row-actions">
                    <button class="btn mini" @click="runTaskNow(task)">执行</button>
                    <button class="btn mini" @click="toggleTask(task)">{{ task.enabled ? '停用' : '启用' }}</button>
                    <button class="btn mini" @click="openEditTask(task)">编辑</button>
                    <button class="btn mini danger" @click="removeTask(task)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!tasks.length"><td colspan="7" class="empty-row">还没有计划任务。</td></tr>
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          <article v-for="task in tasks" :key="`m-${task.id}`" class="mobile-item">
            <div class="mobile-head"><b>{{ task.name }}</b><span class="state-pill" :class="task.enabled ? 'ok' : 'muted'">{{ task.enabled ? '启用' : '停用' }}</span></div>
            <div class="mobile-meta"><span>{{ actionLabels[task.action] }}</span><span>每 {{ task.intervalMinutes }} 分钟</span></div>
            <div class="mobile-meta"><span>上次：{{ formatTime(task.lastRun) }}</span><span>下次：{{ task.enabled ? formatTime(task.nextRun) : '—' }}</span></div>
            <div class="row-actions">
              <button class="btn mini" @click="runTaskNow(task)">执行</button>
              <button class="btn mini" @click="toggleTask(task)">{{ task.enabled ? '停用' : '启用' }}</button>
              <button class="btn mini" @click="openEditTask(task)">编辑</button>
              <button class="btn mini danger" @click="removeTask(task)">删除</button>
            </div>
          </article>
          <div v-if="!tasks.length" class="empty-row">还没有计划任务。</div>
        </div>
      </section>
    </template>

    <template v-else>
      <div class="card view-switch backup-subswitch">
        <button class="switch-btn" :class="{ active: backupView === 'json' }" @click="switchBackupView('json')">配置备份</button>
        <button class="switch-btn" :class="{ active: backupView === 'restic' }" @click="switchBackupView('restic')">restic 快照备份</button>
      </div>

      <ResticBackupPanel v-if="backupView === 'restic'" />
      <template v-else>
      <section class="card table-card">
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>备份</th><th>时间</th><th>文件数</th><th>大小</th><th>状态</th><th class="actions-col">操作</th></tr></thead>
            <tbody>
              <tr v-for="backup in backups" :key="backup.id">
                <td><b>{{ backup.name }}</b><div class="muted small">{{ backup.id }}</div></td>
                <td>{{ formatTime(backup.at) }}</td>
                <td>{{ backup.files }}</td>
                <td>{{ formatBytes(backup.bytes) }}</td>
                <td><span class="state-pill" :class="backup.status === 'success' ? 'ok' : 'bad'">{{ backup.status === 'success' ? '成功' : '失败' }}</span></td>
                <td><div class="row-actions"><button class="btn mini" @click="verifyBackupNow(backup)">校验</button></div></td>
              </tr>
              <tr v-if="!backups.length"><td colspan="6" class="empty-row">还没有配置备份。</td></tr>
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          <article v-for="backup in backups" :key="`m-${backup.id}`" class="mobile-item">
            <div class="mobile-head"><b>{{ backup.name }}</b><span class="state-pill" :class="backup.status === 'success' ? 'ok' : 'bad'">{{ backup.status === 'success' ? '成功' : '失败' }}</span></div>
            <div class="mobile-meta"><span>{{ formatTime(backup.at) }}</span><span>{{ backup.files }} 个文件 · {{ formatBytes(backup.bytes) }}</span></div>
            <div class="row-actions"><button class="btn mini" @click="verifyBackupNow(backup)">校验</button></div>
          </article>
          <div v-if="!backups.length" class="empty-row">还没有配置备份。</div>
        </div>
      </section>

      <section class="card table-card verification-card">
        <h2>最近校验</h2>
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>备份</th><th>结果</th><th>详情</th><th>时间</th></tr></thead>
            <tbody>
              <tr v-for="item in verifications" :key="item.id">
                <td>{{ item.target }}</td>
                <td><span class="state-pill" :class="item.result === 'pass' ? 'ok' : 'bad'">{{ item.result === 'pass' ? '通过' : '失败' }}</span></td>
                <td>{{ item.detail }}</td>
                <td>{{ formatTime(item.at) }}</td>
              </tr>
              <tr v-if="!verifications.length"><td colspan="4" class="empty-row">暂无校验记录。</td></tr>
            </tbody>
          </table>
        </div>
        <p v-if="latestVerification" class="muted small">最近一次：{{ latestVerification.detail }}</p>
      </section>
      </template>
    </template>

    <Modal :open="taskModalOpen" :title="editingTask ? '编辑计划任务' : '新建计划任务'" width="560px" @close="taskModalOpen = false">
      <label class="form-field"><span>任务名称</span><input v-model="taskForm.name" placeholder="例如 每日健康体检" /></label>
      <label class="form-field"><span>执行动作</span>
        <select v-model="taskForm.action">
          <option v-for="(label, value) in actionLabels" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label class="form-field"><span>执行周期（分钟，1–10080）</span><input v-model.number="taskForm.intervalMinutes" type="number" min="1" max="10080" /></label>
      <label class="check-field"><input v-model="taskForm.enabled" type="checkbox" /> 启用调度</label>
      <div class="modal-actions">
        <button class="btn ghost" @click="taskModalOpen = false">取消</button>
        <button class="btn primary" :disabled="taskSaving" @click="submitTask">{{ taskSaving ? '保存中…' : '保存任务' }}</button>
      </div>
    </Modal>

    <Modal :open="backupModalOpen" title="创建配置备份" width="480px" @close="backupModalOpen = false">
      <label class="form-field"><span>备份名称</span><input v-model="backupName" placeholder="例如 升级前配置备份" @keyup.enter="submitBackup" /></label>
      <p class="help-text">备份仅包含应用数据目录中的 JSON/JSONL 配置、审计与索引，不包含媒体和容器数据。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="backupModalOpen = false">取消</button>
        <button class="btn primary" :disabled="backupSaving" @click="submitBackup">{{ backupSaving ? '备份中…' : '创建备份' }}</button>
      </div>
    </Modal>

    <Modal :open="planModalOpen" :title="pendingPlan?.title ?? '确认执行计划'" width="520px" @close="planModalOpen = false">
      <div v-if="pendingPlan" class="plan-preview">
        <p class="plan-summary">{{ pendingPlan.plan.summary }}</p>
        <ul class="plan-impacts">
          <li v-for="(impact, index) in pendingPlan.plan.impacts" :key="index">{{ impact }}</li>
        </ul>
        <p class="muted small">风险等级：{{ pendingPlan.plan.risk }}；资源版本：{{ pendingPlan.plan.resourceVersion }}</p>
        <div class="modal-actions">
          <button class="btn ghost" @click="planModalOpen = false">取消</button>
          <button class="btn primary" :class="{ danger: pendingPlan.danger }" :disabled="planApplying" @click="confirmPendingPlan">{{ planApplying ? '执行中…' : pendingPlan.confirmLabel }}</button>
        </div>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.tasks-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.view-switch { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.switch-btn { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 750; cursor: pointer; }
.switch-btn.active { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 8px; padding: 16px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; letter-spacing: -.02em; }
.stat-card b.bad { color: var(--bad); }
.table-card { padding: 0; overflow: hidden; }
.verification-card { padding: 16px; display: grid; gap: 12px; }
.verification-card h2 { margin: 0; font-size: 16px; }

.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 12px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 11px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.actions-col { width: 250px; }
.row-actions { flex-wrap: nowrap; }
.state-pill { font-size: 11px; }
.small { font-size: 11px; margin-top: 3px; }
.form-field { margin-bottom: 12px; }
.form-field input, .form-field select { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); font-weight: 400; }
.check-field { display: flex; gap: 8px; align-items: center; font-size: 13px; color: var(--text); margin-bottom: 12px; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; }
.plan-preview { display: grid; gap: 12px; }
.plan-summary { margin: 0; font-weight: 700; font-size: 14px; }
.plan-impacts { margin: 0; padding-left: 18px; display: grid; gap: 6px; color: var(--text); font-size: 13px; line-height: 1.6; }
.btn.danger { background: var(--bad); border-color: var(--bad); color: #fff; }


.mobile-item { gap: 9px; padding: 13px 14px; border-bottom: 1px solid var(--line); }
.mobile-head, .mobile-meta { display: flex; justify-content: space-between; gap: 10px; align-items: center; }
.mobile-head b { font-size: 14px; word-break: break-all; }
.mobile-meta { flex-wrap: wrap; }
@media (max-width: 900px) {
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; }
  .actions-col { width: auto; }
  .row-actions { flex-wrap: wrap; }
}
</style>
