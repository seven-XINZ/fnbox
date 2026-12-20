<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../components/Modal.vue';
import StateView from '../components/StateView.vue';
import { useUiStore } from '../stores/ui';
import { useSessionStore } from '../stores/session';
import { useAsyncState } from '../composables/useAsyncState';
import {
  applyPlan,
  cancelPlan,
  createPlan,
  createRollbackDraft,
  getPlan,
  listPlans,
  verifyPlan,
  type PlanRecord,
  type PlanState,
  type PlanRisk
} from '../api/plans';
import type { PlanVerification, PlanRollbackDraftResult } from '../api/ai';

const ui = useUiStore();
const session = useSessionStore();
const { data: plans, loading, error, run } = useAsyncState<PlanRecord[]>([]);

const stateFilter = ref<'all' | PlanState>('all');
const selectedPlan = ref<PlanRecord | null>(null);
const verification = ref<PlanVerification | null>(null);
const rollbackResult = ref<PlanRollbackDraftResult | null>(null);
const busyAction = ref('');

const filters: Array<{ value: 'all' | PlanState; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'planned', label: '待执行' },
  { value: 'applied', label: '已执行' },
  { value: 'failed', label: '失败' },
  { value: 'canceled', label: '已取消' }
];

const filteredPlans = computed(() => {
  const rows = plans.value ?? [];
  if (stateFilter.value === 'all') return rows;
  return rows.filter((plan) => plan.state === stateFilter.value);
});

const canWrite = computed(() => session.principal?.isAdmin === true);
const loadErrorVariant = computed(() => /403|没有访问权限|权限/.test(error.value) ? 'forbidden' as const : 'error' as const);

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

function stateLabel(state: string): string {
  return {
    planned: '待执行',
    applied: '已执行',
    failed: '失败',
    canceled: '已取消'
  }[state] ?? state;
}

function stateTone(state: string): string {
  return {
    planned: 'info',
    applied: 'ok',
    failed: 'bad',
    canceled: 'muted'
  }[state] ?? 'muted';
}

function riskLabel(risk: PlanRisk): string {
  return { green: '低风险', yellow: '中风险', red: '高风险', black: '黑级' }[risk] ?? risk;
}

function riskTone(risk: PlanRisk): string {
  return { green: 'ok', yellow: 'warn', red: 'bad', black: 'bad' }[risk] ?? 'muted';
}

function jsonText(value: unknown): string {
  if (value === undefined || value === null) return '无';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

async function loadPlans(): Promise<void> {
  await run((signal) => listPlans(signal));
}

async function openPlan(plan: PlanRecord): Promise<void> {
  selectedPlan.value = plan;
  verification.value = null;
  rollbackResult.value = null;
  try {
    selectedPlan.value = await getPlan(plan.id);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '计划详情加载失败', 'bad');
  }
}

function closePlan(): void {
  selectedPlan.value = null;
  verification.value = null;
  rollbackResult.value = null;
}

async function applySelected(): Promise<void> {
  const plan = selectedPlan.value;
  if (!plan || !canWrite.value || busyAction.value) return;
  const highRisk = plan.risk === 'red' || plan.risk === 'black';
  const confirmed = await ui.confirmAction({
    title: highRisk ? `执行高风险计划 ${plan.id}` : `执行计划 ${plan.id}`,
    detail: plan.summary,
    confirmLabel: highRisk ? '输入 APPLY 并执行' : '确认执行',
    tone: highRisk ? 'danger' : 'warn',
    impact: plan.impacts.length ? plan.impacts : ['该操作会立即作用于当前 NAS；执行结果写入审计。'],
    requireConfirmWord: highRisk,
    confirmWord: 'APPLY',
    confirmWordLabel: '执行确认词',
    onConfirm: async () => {
      busyAction.value = `apply:${plan.id}`;
      try {
        const updated = await applyPlan(plan.id, plan.resourceVersion, highRisk ? 'APPLY' : 'YES');
        selectedPlan.value = updated;
        await loadPlans();
        ui.toast(`计划 ${plan.id} 已执行`, 'ok');
      } finally {
        busyAction.value = '';
      }
    }
  });
  if (!confirmed) return;
}

async function cancelSelected(): Promise<void> {
  const plan = selectedPlan.value;
  if (!plan || !canWrite.value || busyAction.value || plan.state !== 'planned') return;
  const confirmed = await ui.confirmAction({
    title: `取消计划 ${plan.id}`,
    detail: '取消后该计划不能继续执行；已生成的预演参数不会被自动回滚。',
    confirmLabel: '确认取消',
    tone: 'warn',
    impact: ['仅取消待执行计划，不执行目标系统变更。', '取消原因与操作人会写入审计。'],
    onConfirm: async () => {
      busyAction.value = `cancel:${plan.id}`;
      try {
        const updated = await cancelPlan(plan.id, plan.resourceVersion, '计划中心手动取消');
        selectedPlan.value = updated;
        await loadPlans();
        ui.toast(`计划 ${plan.id} 已取消`, 'ok');
      } finally {
        busyAction.value = '';
      }
    }
  });
  if (!confirmed) return;
}

async function verifySelected(): Promise<void> {
  const plan = selectedPlan.value;
  if (!plan || busyAction.value) return;
  busyAction.value = `verify:${plan.id}`;
  try {
    verification.value = await verifyPlan(plan.id);
    ui.toast(verification.value.ok ? '读回核验通过' : '读回核验发现差异', verification.value.ok ? 'ok' : 'bad');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '核验失败', 'bad');
  } finally {
    busyAction.value = '';
  }
}

async function draftRollback(): Promise<void> {
  const plan = selectedPlan.value;
  if (!plan || busyAction.value) return;
  busyAction.value = `draft:${plan.id}`;
  try {
    rollbackResult.value = await createRollbackDraft(plan.id);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '回滚草案生成失败', 'bad');
  } finally {
    busyAction.value = '';
  }
}

async function createRollbackPlan(): Promise<void> {
  const draft = rollbackResult.value?.draft;
  if (!draft || !canWrite.value || busyAction.value) return;
  busyAction.value = `create-rollback:${draft.id}`;
  try {
    const created = await createPlan({ kind: draft.kind, target: draft.target, params: draft.params });
    rollbackResult.value = null;
    selectedPlan.value = created;
    await loadPlans();
    ui.toast('回滚计划已生成，请在详情中核对后手动执行', 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '回滚计划创建失败', 'bad');
  } finally {
    busyAction.value = '';
  }
}

onMounted(() => void loadPlans());
</script>

<template>
  <section class="plans-page">
    <div class="card hero-card">
      <div class="hero-copy">
        <div class="eyebrow">总览 / 计划中心</div>
        <h1>统一计划中心</h1>
        <p>所有受控写操作先形成计划、影响说明、确认词和审计记录；执行后通过读回核验确认实际状态。计划参数中的密钥与配置正文仅在执行期解密，列表和详情始终脱敏。</p>
        <div class="hero-tags">
          <span class="tag">预演 → 确认 → 执行 → 读回</span>
          <span class="tag">红级动作必须输入 APPLY</span>
          <span class="tag">回滚草案不自动执行</span>
        </div>
      </div>
      <div class="hero-actions">
        <button class="btn" type="button" :disabled="loading" @click="loadPlans">刷新</button>
      </div>
    </div>

    <div class="card filter-card">
      <div class="filter-bar" role="tablist" aria-label="计划状态筛选">
        <button
          v-for="item in filters"
          :key="item.value"
          type="button"
          class="filter-btn"
          :class="{ active: stateFilter === item.value }"
          :aria-pressed="stateFilter === item.value"
          @click="stateFilter = item.value"
        >
          {{ item.label }}
        </button>
      </div>
      <p class="muted small">共 {{ filteredPlans.length }} 条；非管理员可查看计划，但执行、取消和创建回滚计划需要管理员权限。</p>
    </div>

    <StateView
      v-if="loading && !plans?.length"
      variant="loading"
      title="正在加载计划…"
      message="正在读取本地计划工单与脱敏参数。"
    />
    <StateView
      v-else-if="error && !plans?.length"
      :variant="loadErrorVariant"
      title="计划列表加载失败"
      :message="error"
      @retry="loadPlans"
    />
    <StateView
      v-else-if="!filteredPlans.length"
      variant="empty"
      title="当前筛选下没有计划"
      message="可以在站点、Docker、防火墙、备份等模块发起受控写操作；写操作会先进入这里。"
    />

    <section v-else class="card list-card">
      <div class="table-scroll desktop-table">
        <table class="data-table">
          <thead>
            <tr>
              <th>计划</th>
              <th>动作</th>
              <th>对象</th>
              <th>风险</th>
              <th>状态</th>
              <th>执行人</th>
              <th>创建时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="plan in filteredPlans" :key="plan.id">
              <td class="mono small">{{ plan.id }}</td>
              <td><b>{{ plan.kind }}</b><div class="muted small">{{ plan.summary }}</div></td>
              <td class="target-cell">{{ plan.target }}</td>
              <td><span class="state-pill" :class="riskTone(plan.risk)">{{ riskLabel(plan.risk) }}</span></td>
              <td><span class="state-pill" :class="stateTone(plan.state)">{{ stateLabel(plan.state) }}</span></td>
              <td>{{ plan.actor }}</td>
              <td class="small">{{ formatTime(plan.createdAt) }}</td>
              <td><button class="btn mini" type="button" @click="openPlan(plan)">详情</button></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mobile-cards">
        <article v-for="plan in filteredPlans" :key="`m-${plan.id}`" class="mobile-item" @click="openPlan(plan)">
          <div class="mobile-head">
            <b class="mono small">{{ plan.id }}</b>
            <span class="state-pill" :class="stateTone(plan.state)">{{ stateLabel(plan.state) }}</span>
          </div>
          <b>{{ plan.kind }}</b>
          <p>{{ plan.summary }}</p>
          <div class="mobile-meta">
            <span class="state-pill" :class="riskTone(plan.risk)">{{ riskLabel(plan.risk) }}</span>
            <span>{{ plan.target }}</span>
          </div>
          <div class="mobile-meta"><span>{{ plan.actor }}</span><span>{{ formatTime(plan.createdAt) }}</span></div>
        </article>
      </div>
    </section>

    <Modal :open="Boolean(selectedPlan)" :title="selectedPlan ? `计划 ${selectedPlan.id}` : '计划详情'" width="820px" @close="closePlan">
      <div v-if="selectedPlan" class="detail-stack">
        <div class="detail-badges">
          <span class="state-pill" :class="riskTone(selectedPlan.risk)">{{ riskLabel(selectedPlan.risk) }}</span>
          <span class="state-pill" :class="stateTone(selectedPlan.state)">{{ stateLabel(selectedPlan.state) }}</span>
          <span class="tag">{{ selectedPlan.kind }}</span>
        </div>

        <div class="plan-grid">
          <div><span>对象</span><b>{{ selectedPlan.target }}</b></div>
          <div><span>执行人</span><b>{{ selectedPlan.actor }}</b></div>
          <div><span>创建时间</span><b>{{ formatTime(selectedPlan.createdAt) }}</b></div>
          <div><span>过期时间</span><b>{{ formatTime(selectedPlan.expiresAt) }}</b></div>
          <div><span>资源版本</span><b class="mono small">{{ selectedPlan.resourceVersion }}</b></div>
          <div><span>预计耗时</span><b>{{ selectedPlan.etaSec }} 秒</b></div>
        </div>

        <div><h3>计划摘要</h3><p>{{ selectedPlan.summary }}</p></div>
        <div v-if="selectedPlan.impacts.length">
          <h3>影响范围</h3>
          <ul><li v-for="impact in selectedPlan.impacts" :key="impact">{{ impact }}</li></ul>
        </div>
        <div>
          <h3>回滚说明</h3>
          <p>{{ selectedPlan.rollback }}</p>
        </div>

        <div>
          <h3>脱敏参数</h3>
          <pre class="json-output">{{ jsonText(selectedPlan.params) }}</pre>
        </div>

        <div v-if="selectedPlan.error">
          <h3>失败原因</h3>
          <p class="error-text">{{ selectedPlan.error.code }}：{{ selectedPlan.error.message }}</p>
        </div>
        <div v-if="selectedPlan.result !== undefined">
          <h3>执行结果</h3>
          <pre class="json-output">{{ jsonText(selectedPlan.result) }}</pre>
        </div>

        <div v-if="verification" class="verification-box">
          <div class="verification-head">
            <h3>读回核验</h3>
            <span class="state-pill" :class="verification.ok ? 'ok' : 'bad'">{{ verification.ok ? '通过' : '差异' }}</span>
          </div>
          <p>{{ verification.summary }}</p>
          <ul class="check-list">
            <li v-for="check in verification.checks" :key="check.name" :class="{ ok: check.ok, bad: !check.ok }">
              <b>{{ check.name }}</b>
              <span>{{ check.detail }}</span>
            </li>
          </ul>
        </div>

        <div v-if="rollbackResult" class="rollback-box">
          <div class="verification-head">
            <h3>确定性回滚草案</h3>
            <span class="tag">{{ rollbackResult.draft.kind }}</span>
          </div>
          <p>{{ rollbackResult.draft.reason }}</p>
          <ul>
            <li v-for="impact in rollbackResult.draft.impacts" :key="impact">{{ impact }}</li>
          </ul>
          <p class="muted small">草案只生成新的待执行计划，不会自动回滚；请核对参数、影响和确认词后手动执行。</p>
          <div class="modal-actions">
            <button class="btn" type="button" :disabled="!canWrite || Boolean(busyAction)" @click="createRollbackPlan">生成回滚计划</button>
          </div>
        </div>

        <div class="modal-actions detail-actions">
          <button class="btn" type="button" :disabled="Boolean(busyAction)" @click="verifySelected">读回核验</button>
          <button class="btn" type="button" :disabled="selectedPlan.state !== 'applied' || Boolean(busyAction)" @click="draftRollback">生成回滚草案</button>
          <button
            v-if="selectedPlan.state === 'planned'"
            class="btn"
            type="button"
            :disabled="!canWrite || Boolean(busyAction)"
            @click="cancelSelected"
          >
            取消计划
          </button>
          <button
            v-if="selectedPlan.state === 'planned'"
            class="btn primary"
            type="button"
            :disabled="!canWrite || Boolean(busyAction)"
            @click="applySelected"
          >
            {{ selectedPlan.risk === 'red' || selectedPlan.risk === 'black' ? '高危执行' : '确认执行' }}
          </button>
          <button class="btn" type="button" @click="closePlan">关闭</button>
        </div>
        <p v-if="!canWrite" class="muted small">当前会话不是管理员，仅可查看计划；执行、取消和回滚计划创建已禁用。</p>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.plans-page { display: grid; gap: 16px; }
.hero-card { padding: 22px; display: flex; justify-content: space-between; gap: 20px; align-items: flex-start; flex-wrap: wrap; }
.hero-copy { min-width: 0; max-width: 760px; }
.eyebrow { color: var(--accent); font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; margin-bottom: 8px; }
.hero-copy h1 { margin: 0 0 8px; font-size: 30px; letter-spacing: -.03em; }
.hero-copy p { margin: 0; color: var(--muted); line-height: 1.7; }
.hero-tags { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.tag { display: inline-flex; align-items: center; border: 1px solid var(--line); border-radius: 999px; padding: 5px 10px; font-size: 12px; font-weight: 750; color: var(--muted); background: var(--panel-soft); }
.filter-card { padding: 16px 18px; display: grid; gap: 10px; }
.filter-bar { display: flex; gap: 8px; flex-wrap: wrap; }
.filter-btn { min-height: 38px; padding: 8px 14px; border: 1px solid var(--line); border-radius: 999px; background: var(--panel-soft); color: var(--muted); font-weight: 800; cursor: pointer; }
.filter-btn.active { color: var(--accent-contrast, #fff); background: var(--accent); border-color: var(--accent); }
.list-card { padding: 18px; }
.target-cell { max-width: 220px; overflow-wrap: anywhere; }
.detail-stack { display: grid; gap: 16px; }
.detail-badges { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.plan-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.plan-grid div { display: grid; gap: 4px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); min-width: 0; }
.plan-grid span { color: var(--muted); font-size: 12px; font-weight: 800; }
.plan-grid b { overflow-wrap: anywhere; }
.detail-stack h3 { margin: 0 0 8px; font-size: 14px; }
.detail-stack p { margin: 0; line-height: 1.65; }
.detail-stack ul { margin: 0; padding-left: 20px; display: grid; gap: 6px; }
.json-output { margin: 0; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--text); font-size: 12px; line-height: 1.55; overflow: auto; max-height: 260px; white-space: pre-wrap; overflow-wrap: anywhere; }
.error-text { color: var(--bad); }
.verification-box, .rollback-box { border: 1px solid var(--line); border-radius: 14px; padding: 14px; background: var(--panel-soft); display: grid; gap: 10px; }
.verification-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.verification-head h3 { margin: 0; }
.check-list { list-style: none; padding: 0; }
.check-list li { display: grid; gap: 3px; padding: 9px 10px; border-radius: 10px; background: var(--panel); border: 1px solid var(--line); }
.check-list li.ok { border-color: color-mix(in srgb, var(--ok) 30%, var(--line)); }
.check-list li.bad { border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); }
.check-list li span { color: var(--muted); font-size: 12px; line-height: 1.55; }
.detail-actions { justify-content: flex-end; flex-wrap: wrap; }
@media (max-width: 720px) {
  .hero-card { padding: 18px; }
  .hero-copy h1 { font-size: 24px; }
  .plan-grid { grid-template-columns: 1fr; }
  .detail-actions .btn { flex: 1 1 auto; min-height: 44px; }
}
</style>
