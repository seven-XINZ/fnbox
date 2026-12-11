<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../components/Modal.vue';
import { useUiStore } from '../stores/ui';
import { fetchChecks, fetchPlans, runChecks, type CheckLevel, type CheckReport, type CheckResult, type PlanRecord } from '../api/guide';
import { useAutoRefresh } from '../composables/useAutoRefresh';

const ui = useUiStore();
const tab = ref<'report' | 'checks' | 'orders'>('report');
const loading = ref(false);
const running = ref(false);
const error = ref('');
const report = ref<CheckReport | null>(null);
const plans = ref<PlanRecord[]>([]);

const search = ref('');
const levelFilter = ref<'all' | CheckLevel>('all');
const domainFilter = ref('all');
const selectedCheck = ref<CheckResult | null>(null);
const selectedPlan = ref<PlanRecord | null>(null);

const levelLabels: Record<CheckLevel, string> = {
  ok: '正常',
  warn: '警告',
  bad: '异常',
  info: '边界',
  limited: '受限'
};

const levelOrder: CheckLevel[] = ['bad', 'warn', 'limited', 'info', 'ok'];

const summaryCards = computed(() => {
  const s = report.value?.summary ?? {};
  return [
    { key: 'ok', label: 'OK', value: s.ok ?? 0, tone: 'ok' },
    { key: 'warn', label: 'WARN', value: s.warn ?? 0, tone: 'warn' },
    { key: 'bad', label: 'BAD', value: s.bad ?? 0, tone: 'bad' },
    { key: 'info', label: '边界', value: s.info ?? 0, tone: 'info' },
    { key: 'limited', label: 'LIMITED', value: s.limited ?? 0, tone: 'limited' }
  ];
});

const issueChecks = computed(() => {
  if (!report.value) return [];
  return report.value.checks
    .filter((item) => item.level === 'bad' || item.level === 'warn')
    .sort((a, b) => levelOrder.indexOf(a.level) - levelOrder.indexOf(b.level));
});

const domains = computed(() => report.value?.domains ?? []);

const filteredChecks = computed(() => {
  if (!report.value) return [];
  const q = search.value.trim().toLowerCase();
  return report.value.checks.filter((item) => {
    if (levelFilter.value !== 'all' && item.level !== levelFilter.value) return false;
    if (domainFilter.value !== 'all' && item.domain !== domainFilter.value) return false;
    if (!q) return true;
    return [item.id, item.domain, item.title, item.detail, item.advice, item.why]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
});

const domainOptions = computed(() => Array.from(new Set((report.value?.checks ?? []).map((item) => item.domain))));

function levelLabel(level: string): string {
  return levelLabels[level as CheckLevel] ?? level;
}

function levelClass(level: string): string {
  return `level-${level}`;
}

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

function ringOffset(value: number): number {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  return circumference * (1 - Math.max(0, Math.min(100, value)) / 100);
}

function ringColor(score: number): string {
  if (score >= 90) return '#34d399';
  if (score >= 75) return '#60a5fa';
  if (score >= 60) return '#fbbf24';
  return '#f87171';
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    const [checkReport, planRows] = await Promise.all([fetchChecks(), fetchPlans()]);
    report.value = checkReport;
    plans.value = planRows ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '体检数据加载失败';
  } finally {
    loading.value = false;
  }
}

async function runNow(): Promise<void> {
  running.value = true;
  try {
    report.value = await runChecks();
    plans.value = await fetchPlans();
    ui.toast('体检已完成，报告已局部更新', 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '体检执行失败', 'bad');
  } finally {
    running.value = false;
  }
}

function openCheck(check: CheckResult): void {
  selectedCheck.value = check;
}

function openPlan(plan: PlanRecord): void {
  selectedPlan.value = plan;
}

function planStateLabel(state: string): string {
  if (state === 'applied') return '已执行';
  if (state === 'failed') return '失败';
  return '待执行';
}

function planRiskLabel(risk: string): string {
  return { green: '低风险', yellow: '中风险', red: '高风险', black: '黑级' }[risk] ?? risk;
}

function planResultText(plan: PlanRecord): string {
  if (plan.result === undefined || plan.result === null) return '无返回结果';
  try {
    return JSON.stringify(plan.result, null, 2);
  } catch {
    return String(plan.result);
  }
}

useAutoRefresh(() => load(true), 30_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="guide-page">
    <div class="card hero-card">
      <div class="hero-main">
        <div class="hero-copy">
          <div class="eyebrow">总览 / 体检与闭环</div>
          <h1>体检与闭环</h1>
          <p>十域体检、闭环口径与下一步动作。所有结果均来自当前应用可读取的系统、Docker、备份、任务与安全证据。</p>
          <div class="hero-tags">
            <span class="tag">3 个视图</span>
            <span class="tag">更新 {{ report ? formatTime(report.at) : '加载中' }}</span>
            <span class="tag ok">能力 {{ report?.verified ?? 0 }}/{{ report?.verifiable ?? 0 }}</span>
            <span class="tag">写操作先预演</span>
          </div>
        </div>
        <div class="hero-rings">
          <div class="ring-wrap">
            <svg viewBox="0 0 120 120" class="ring">
              <circle cx="60" cy="60" r="52" class="ring-track" />
              <circle cx="60" cy="60" r="52" class="ring-value" :stroke="ringColor(report?.score ?? 0)" :stroke-dasharray="326.7" :stroke-dashoffset="ringOffset(report?.score ?? 0)" />
            </svg>
            <div class="ring-label"><b>{{ report?.score ?? '—' }}</b><span>健康分</span></div>
          </div>
          <div class="ring-wrap">
            <svg viewBox="0 0 120 120" class="ring">
              <circle cx="60" cy="60" r="52" class="ring-track" />
              <circle cx="60" cy="60" r="52" class="ring-value blue" :stroke-dasharray="326.7" :stroke-dashoffset="ringOffset(report?.coverage ?? 0)" />
            </svg>
            <div class="ring-label"><b>{{ report?.verified ?? 0 }}/{{ report?.verifiable ?? 0 }}</b><span>已核验/可核验</span></div>
          </div>
        </div>
      </div>
      <div class="hero-actions">
        <button class="btn primary" :disabled="running" @click="runNow">{{ running ? '体检中…' : '立即体检' }}</button>
      </div>
    </div>

    <div v-if="error" class="card error-card">
      <b>体检数据加载失败</b>
      <p>{{ error }}</p>
      <button class="btn primary" @click="load">重新加载</button>
    </div>

    <template v-else>
      <div class="tabs" role="tablist">
        <button :class="{ active: tab === 'report' }" @click="tab = 'report'">体检报告</button>
        <button :class="{ active: tab === 'checks' }" @click="tab = 'checks'">检查项库</button>
        <button :class="{ active: tab === 'orders' }" @click="tab = 'orders'">闭环工单</button>
      </div>

      <section v-if="tab === 'report'" class="report-grid">
        <div class="card summary-card">
          <h2>体检报告</h2>
          <div class="summary-grid">
            <div v-for="item in summaryCards" :key="item.key" class="summary-item" :class="item.tone">
              <span>{{ item.label }}</span><b>{{ item.value }}</b>
            </div>
          </div>
          <div class="coverage-note">
            覆盖率 {{ report?.coverage ?? 0 }}%；边界项 {{ report?.boundary ?? 0 }} 项由飞牛原生入口或当前权限边界承接，不计入可核验分母。
          </div>
        </div>

        <div class="card domains-card">
          <h2>十域概览</h2>
          <div class="domain-grid">
            <button v-for="domain in domains" :key="domain.name" class="domain-item" @click="domainFilter = domain.name; tab = 'checks'">
              <div class="domain-head"><b>{{ domain.name }}</b><span>{{ domain.total }} 项</span></div>
              <div class="domain-bar">
                <i class="ok" :style="{ width: `${domain.total ? domain.ok / domain.total * 100 : 0}%` }"></i>
                <i class="warn" :style="{ width: `${domain.total ? domain.warn / domain.total * 100 : 0}%` }"></i>
                <i class="bad" :style="{ width: `${domain.total ? domain.bad / domain.total * 100 : 0}%` }"></i>
                <i class="info" :style="{ width: `${domain.total ? domain.info / domain.total * 100 : 0}%` }"></i>
              </div>
              <div class="domain-meta">
                <span class="ok">正常 {{ domain.ok }}</span>
                <span class="warn">警告 {{ domain.warn }}</span>
                <span class="bad">异常 {{ domain.bad }}</span>
                <span class="info">边界 {{ domain.info }}</span>
              </div>
            </button>
          </div>
        </div>

        <div class="card issues-card">
          <div class="section-head">
            <div><h2>待处理异常</h2><p class="muted small">优先处理 bad，再处理 warn；点击条目查看证据与建议。</p></div>
            <button class="btn mini" @click="tab = 'checks'">查看全部</button>
          </div>
          <div v-if="!issueChecks.length" class="empty-inline">当前没有 bad / warn 项。</div>
          <button v-for="check in issueChecks.slice(0, 12)" :key="check.id" class="issue-row" @click="openCheck(check)">
            <span class="level-pill" :class="levelClass(check.level)">{{ levelLabel(check.level) }}</span>
            <div><b>{{ check.domain }} · {{ check.title }}</b><p>{{ check.detail }}</p></div>
            <span class="arrow">›</span>
          </button>
        </div>
      </section>

      <section v-else-if="tab === 'checks'" class="card checks-card">
        <div class="filter-bar">
          <input v-model="search" class="search-input" placeholder="搜索检查项、详情、建议或 ID" />
          <select v-model="levelFilter" class="select">
            <option value="all">全部级别</option>
            <option value="bad">异常</option>
            <option value="warn">警告</option>
            <option value="ok">正常</option>
            <option value="info">边界</option>
            <option value="limited">受限</option>
          </select>
          <select v-model="domainFilter" class="select">
            <option value="all">全部领域</option>
            <option v-for="domain in domainOptions" :key="domain" :value="domain">{{ domain }}</option>
          </select>
          <span class="muted small">共 {{ filteredChecks.length }} 项</span>
        </div>

        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>级别</th><th>领域</th><th>检查项</th><th>当前结果</th><th>建议</th><th></th></tr></thead>
            <tbody>
              <tr v-for="check in filteredChecks" :key="check.id">
                <td><span class="level-pill" :class="levelClass(check.level)">{{ levelLabel(check.level) }}</span></td>
                <td>{{ check.domain }}</td>
                <td><b>{{ check.title }}</b><div class="muted small mono">{{ check.id }}</div></td>
                <td class="detail-cell">{{ check.detail }}</td>
                <td class="advice-cell">{{ check.advice || '—' }}</td>
                <td><button class="btn mini" @click="openCheck(check)">详情</button></td>
              </tr>
              <tr v-if="!filteredChecks.length"><td colspan="6" class="empty-row">没有匹配的检查项。</td></tr>
            </tbody>
          </table>
        </div>

        <div class="mobile-cards">
          <article v-for="check in filteredChecks" :key="`m-${check.id}`" class="mobile-item" @click="openCheck(check)">
            <div class="mobile-head">
              <span class="level-pill" :class="levelClass(check.level)">{{ levelLabel(check.level) }}</span>
              <span class="muted small">{{ check.domain }}</span>
            </div>
            <b>{{ check.title }}</b>
            <p>{{ check.detail }}</p>
            <div class="muted small">{{ check.advice || '暂无建议' }}</div>
          </article>
          <div v-if="!filteredChecks.length" class="empty-row">没有匹配的检查项。</div>
        </div>
      </section>

      <section v-else class="card orders-card">
        <div class="section-head">
          <div><h2>闭环工单</h2><p class="muted small">最近 100 条预演/执行计划；写操作均经过风险分级、二次确认与审计。</p></div>
        </div>
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>工单</th><th>动作</th><th>对象</th><th>风险</th><th>状态</th><th>执行人</th><th>时间</th><th></th></tr></thead>
            <tbody>
              <tr v-for="plan in plans" :key="plan.id">
                <td class="mono small">{{ plan.id }}</td>
                <td>{{ plan.kind }}</td>
                <td class="target-cell">{{ plan.target }}</td>
                <td><span class="risk-pill" :class="`risk-${plan.risk}`">{{ planRiskLabel(plan.risk) }}</span></td>
                <td><span class="state-pill" :class="plan.state">{{ planStateLabel(plan.state) }}</span></td>
                <td>{{ plan.actor }}</td>
                <td class="small">{{ formatTime(plan.createdAt) }}</td>
                <td><button class="btn mini" @click="openPlan(plan)">详情</button></td>
              </tr>
              <tr v-if="!plans.length"><td colspan="8" class="empty-row">还没有预演或执行记录。</td></tr>
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          <article v-for="plan in plans" :key="`m-${plan.id}`" class="mobile-item" @click="openPlan(plan)">
            <div class="mobile-head">
              <b class="mono small">{{ plan.id }}</b>
              <span class="state-pill" :class="plan.state">{{ planStateLabel(plan.state) }}</span>
            </div>
            <div class="mobile-meta"><span>{{ plan.kind }}</span><span>{{ plan.target }}</span></div>
            <div class="mobile-meta"><span class="risk-pill" :class="`risk-${plan.risk}`">{{ planRiskLabel(plan.risk) }}</span><span>{{ plan.actor }}</span></div>
            <div class="muted small">{{ formatTime(plan.createdAt) }}</div>
          </article>
          <div v-if="!plans.length" class="empty-row">还没有预演或执行记录。</div>
        </div>
      </section>
    </template>

    <Modal :open="Boolean(selectedCheck)" :title="selectedCheck ? `${selectedCheck.domain} · ${selectedCheck.title}` : '检查项详情'" width="720px" @close="selectedCheck = null">
      <div v-if="selectedCheck" class="detail-stack">
        <div class="detail-badges">
          <span class="level-pill" :class="levelClass(selectedCheck.level)">{{ levelLabel(selectedCheck.level) }}</span>
          <span class="tag">{{ selectedCheck.id }}</span>
          <span class="tag">{{ selectedCheck.domain }}</span>
        </div>
        <div><h3>当前结果</h3><p>{{ selectedCheck.detail }}</p></div>
        <div><h3>为什么检查</h3><p>{{ selectedCheck.why }}</p></div>
        <div><h3>处理建议</h3><p>{{ selectedCheck.advice || '暂无额外建议。' }}</p></div>
        <div v-if="selectedCheck.evidence.length">
          <h3>证据</h3>
          <div v-for="(evidence, index) in selectedCheck.evidence" :key="index" class="evidence-item">
            <div><b>{{ evidence.type }}</b><span class="mono">{{ evidence.ref }}</span></div>
            <p>{{ evidence.excerpt }}</p>
          </div>
        </div>
      </div>
      <div class="modal-actions"><button class="btn primary" @click="selectedCheck = null">关闭</button></div>
    </Modal>

    <Modal :open="Boolean(selectedPlan)" :title="selectedPlan ? `工单 ${selectedPlan.id}` : '工单详情'" width="760px" @close="selectedPlan = null">
      <div v-if="selectedPlan" class="detail-stack">
        <div class="detail-badges">
          <span class="risk-pill" :class="`risk-${selectedPlan.risk}`">{{ planRiskLabel(selectedPlan.risk) }}</span>
          <span class="state-pill" :class="selectedPlan.state">{{ planStateLabel(selectedPlan.state) }}</span>
          <span class="tag">{{ selectedPlan.kind }}</span>
        </div>
        <div class="plan-grid">
          <div><span>对象</span><b>{{ selectedPlan.target }}</b></div>
          <div><span>执行人</span><b>{{ selectedPlan.actor }}</b></div>
          <div><span>创建时间</span><b>{{ formatTime(selectedPlan.createdAt) }}</b></div>
          <div><span>过期时间</span><b>{{ formatTime(selectedPlan.expiresAt) }}</b></div>
        </div>
        <div><h3>摘要</h3><p>{{ selectedPlan.summary }}</p></div>
        <div v-if="selectedPlan.impacts?.length"><h3>影响范围</h3><ul><li v-for="impact in selectedPlan.impacts" :key="impact">{{ impact }}</li></ul></div>
        <div><h3>执行结果</h3><pre class="json-output">{{ planResultText(selectedPlan) }}</pre></div>
      </div>
      <div class="modal-actions"><button class="btn primary" @click="selectedPlan = null">关闭</button></div>
    </Modal>
  </section>
</template>

<style scoped>
.guide-page { display: grid; gap: 16px; }
.hero-card { padding: 22px; display: grid; gap: 18px; }
.hero-main { display: flex; justify-content: space-between; gap: 24px; align-items: center; flex-wrap: wrap; }
.eyebrow { color: var(--accent); font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; margin-bottom: 8px; }
.hero-copy h1 { margin: 0 0 8px; font-size: 30px; letter-spacing: -.03em; }
.hero-copy p { margin: 0; color: var(--muted); max-width: 720px; line-height: 1.7; }
.hero-tags { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.tag { display: inline-flex; align-items: center; border: 1px solid var(--line); border-radius: 999px; padding: 5px 10px; font-size: 12px; font-weight: 750; color: var(--muted); background: var(--panel-soft); }
.tag.ok { color: #15803d; border-color: rgba(34,197,94,.28); background: rgba(34,197,94,.1); }
.hero-rings { display: flex; gap: 18px; }
.ring-wrap { position: relative; width: 132px; height: 132px; }
.ring { width: 132px; height: 132px; transform: rotate(-90deg); }
.ring-track { fill: none; stroke: var(--line); stroke-width: 10; }
.ring-value { fill: none; stroke-width: 10; stroke-linecap: round; transition: stroke-dashoffset .6s ease; }
.ring-value.blue { stroke: #60a5fa; }
.ring-label { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; gap: 2px; }
.ring-label b { font-size: 26px; letter-spacing: -.03em; }
.ring-label span { color: var(--muted); font-size: 11px; }
.hero-actions { display: flex; gap: 10px; justify-content: flex-end; }
.tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--line); }
.tabs button { border: 0; background: transparent; color: var(--muted); padding: 10px 14px; font-weight: 800; cursor: pointer; border-bottom: 2px solid transparent; }
.tabs button.active { color: var(--text); border-bottom-color: var(--accent); }
.report-grid { display: grid; grid-template-columns: 360px minmax(0, 1fr); gap: 16px; align-items: start; }
.summary-card, .domains-card, .issues-card, .checks-card, .orders-card { padding: 18px; }
.summary-card h2, .domains-card h2, .issues-card h2, .checks-card h2, .orders-card h2 { margin: 0 0 14px; font-size: 18px; }
.summary-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.summary-item { border: 1px solid var(--line); border-radius: 14px; padding: 14px; display: grid; gap: 6px; background: var(--panel-soft); }
.summary-item span { color: var(--muted); font-size: 12px; font-weight: 800; }
.summary-item b { font-size: 28px; letter-spacing: -.03em; }
.summary-item.ok b { color: #16a34a; } .summary-item.warn b { color: #d97706; } .summary-item.bad b { color: #dc2626; } .summary-item.info b { color: #60a5fa; } .summary-item.limited b { color: #94a3b8; }
.coverage-note { margin-top: 12px; color: var(--muted); font-size: 12px; line-height: 1.6; }
.domain-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.domain-item { text-align: left; border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); cursor: pointer; display: grid; gap: 9px; transition: transform .18s ease, border-color .18s ease; }
.domain-item:hover { transform: translateY(-2px); border-color: var(--accent); }
.domain-head, .domain-meta { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; }
.domain-head span, .domain-meta span { color: var(--muted); }
.domain-bar { height: 7px; border-radius: 999px; overflow: hidden; display: flex; background: var(--line); }
.domain-bar i { display: block; height: 100%; }
.domain-bar .ok { background: #22c55e; } .domain-bar .warn { background: #f59e0b; } .domain-bar .bad { background: #ef4444; } .domain-bar .info { background: #60a5fa; }
.issues-card { grid-column: 1 / -1; }
.section-head { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; margin-bottom: 12px; }
.section-head p { margin: 4px 0 0; }
.empty-inline { padding: 18px; border: 1px dashed var(--line); border-radius: 14px; color: var(--muted); text-align: center; }
.issue-row { width: 100%; display: grid; grid-template-columns: 72px minmax(0, 1fr) 24px; gap: 12px; align-items: start; text-align: left; border: 0; border-bottom: 1px solid var(--line); background: transparent; padding: 12px 4px; cursor: pointer; color: var(--text); }
.issue-row p { margin: 5px 0 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
.arrow { color: var(--muted); font-size: 22px; }
.filter-bar { display: grid; grid-template-columns: minmax(220px, 1fr) 150px 170px auto; gap: 10px; margin-bottom: 14px; align-items: center; }
.search-input, .select { min-height: 38px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 0 12px; box-sizing: border-box; }
.data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 11px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
.detail-cell, .advice-cell, .target-cell { max-width: 280px; line-height: 1.55; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.small { font-size: 12px; } .muted { color: var(--muted); }
.level-pill, .risk-pill, .state-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 9px; font-size: 12px; font-weight: 800; white-space: nowrap; }
.level-ok { color: #15803d; background: rgba(34,197,94,.13); }
.level-warn { color: #b45309; background: rgba(245,158,11,.14); }
.level-bad { color: #b91c1c; background: rgba(239,68,68,.13); }
.level-info { color: #2563eb; background: rgba(59,130,246,.13); }
.level-limited { color: #64748b; background: rgba(100,116,139,.14); }
.risk-green { color: #15803d; background: rgba(34,197,94,.13); }
.risk-yellow { color: #b45309; background: rgba(245,158,11,.14); }
.risk-red { color: #b91c1c; background: rgba(239,68,68,.13); }
.risk-black { color: #f8fafc; background: #111827; }
.state-pill.applied { color: #15803d; background: rgba(34,197,94,.13); }
.state-pill.planned { color: #2563eb; background: rgba(59,130,246,.13); }
.state-pill.failed { color: #b91c1c; background: rgba(239,68,68,.13); }
.mobile-cards { display: none; }
.detail-stack { display: grid; gap: 14px; }
.detail-badges { display: flex; gap: 8px; flex-wrap: wrap; }
.detail-stack h3 { margin: 0 0 6px; font-size: 14px; }
.detail-stack p { margin: 0; color: var(--muted); line-height: 1.7; }
.detail-stack ul { margin: 0; padding-left: 20px; color: var(--muted); line-height: 1.7; }
.evidence-item { border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; background: var(--panel-soft); }
.evidence-item div { display: flex; justify-content: space-between; gap: 10px; font-size: 12px; }
.evidence-item p { margin-top: 6px; font-size: 12px; word-break: break-word; }
.plan-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px; }
.plan-grid div { display: grid; gap: 4px; padding: 10px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); }
.plan-grid span { color: var(--muted); font-size: 12px; }
.json-output { max-height: 260px; overflow: auto; margin: 0; padding: 12px; border-radius: 12px; background: #0b1220; color: #dbeafe; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.error-card { padding: 22px; display: grid; gap: 10px; justify-items: start; }
@media (max-width: 980px) {
  .report-grid { grid-template-columns: 1fr; }
  .filter-bar { grid-template-columns: 1fr 1fr; }
}
@media (max-width: 760px) {
  .hero-main { align-items: flex-start; }
  .hero-rings { width: 100%; justify-content: space-around; }
  .hero-actions { width: 100%; }
  .hero-actions .btn { flex: 1; }
  .domain-grid, .summary-grid, .plan-grid { grid-template-columns: 1fr; }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; }
  .mobile-item { border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); display: grid; gap: 8px; cursor: pointer; }
  .mobile-head, .mobile-meta { display: flex; justify-content: space-between; gap: 8px; align-items: center; font-size: 12px; }
  .mobile-meta { color: var(--muted); flex-wrap: wrap; }
  .filter-bar { grid-template-columns: 1fr; }
}
</style>
