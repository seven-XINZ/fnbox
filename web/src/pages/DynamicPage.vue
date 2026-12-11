<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import Modal from '../components/Modal.vue';
import { api } from '../api/client';
import { useUiStore } from '../stores/ui';
import { useSessionStore } from '../stores/session';
import { useAutoRefresh } from '../composables/useAutoRefresh';

interface PageSection {
  type: string;
  title: string;
  columns?: string[];
  rows?: Array<Record<string, unknown>>;
  items?: Array<Record<string, unknown>>;
  fields?: Array<Record<string, unknown>>;
  actions?: Array<Record<string, unknown>>;
  series?: Array<Record<string, unknown>>;
  labels?: string[];
  content?: string;
  summary?: Record<string, number>;
  score?: number;
  coverage?: number;
  checks?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}
interface PageView { id: string; title: string; sections: PageSection[] }
interface PageData {
  id: string;
  title: string;
  group: string;
  tabs: string[];
  sections: PageSection[];
  views?: PageView[];
  generatedAt?: string;
}
interface PlanData {
  id: string;
  kind: string;
  target: string;
  risk: string;
  summary: string;
  impacts?: string[];
  rollback?: string;
  resourceVersion: string;
  state: string;
}
interface ChatMessage { role: 'user' | 'ai'; content: string; evidence?: unknown[]; model?: string; provider?: string; loading?: boolean }

const props = defineProps<{ pageId: string }>();
const router = useRouter();
const ui = useUiStore();
const session = useSessionStore();

const loading = ref(true);
const error = ref('');
const data = ref<PageData | null>(null);
const activeView = ref(0);
const tableQuery = ref<Record<number, string>>({});
const formValues = ref<Record<number, Record<string, unknown>>>({});
const detailRow = ref<Record<string, unknown> | null>(null);
const chatMessages = ref<Record<number, ChatMessage[]>>({});
const chatInput = ref<Record<number, string>>({});
const chatLoading = ref<Record<number, boolean>>({});
const searchQuery = ref<Record<number, string>>({});
const searchRows = ref<Record<number, Array<Record<string, unknown>>>>({});
const searchLoading = ref<Record<number, boolean>>({});
const actionLoading = ref('');

const visibleSections = computed<PageSection[]>(() => {
  if (!data.value) return [];
  if (data.value.views?.length) return data.value.views[activeView.value]?.sections ?? [];
  return data.value.sections;
});

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function cellText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? '是' : '否';
  return String(value);
}

function toneClass(value: unknown): string {
  const s = String(value ?? '').toLowerCase();
  if (['ok', 'running', 'healthy', 'success', 'pass', 'enabled', 'active', 'installed'].includes(s)) return 'ok';
  if (['warn', 'limited', 'pending', 'stopped', 'exited', 'unhealthy', 'failed', 'bad', 'danger', 'red'].includes(s)) return 'bad';
  if (['info', 'green', 'yellow'].includes(s)) return 'warn';
  return 'muted';
}

function filteredRows(section: PageSection, index: number): Array<Record<string, unknown>> {
  const rows = asArray<Record<string, unknown>>(section.rows);
  const q = (tableQuery.value[index] ?? '').trim().toLowerCase();
  if (!q) return rows;
  const columns = asArray<string>(section.columns);
  return rows.filter((row) => columns.some((col) => cellText(row[col]).toLowerCase().includes(q)));
}

function initForms(): void {
  const next: Record<number, Record<string, unknown>> = {};
  data.value?.sections.forEach((section, index) => {
    if (section.type !== 'form') return;
    const values: Record<string, unknown> = {};
    for (const field of asArray<Record<string, unknown>>(section.fields)) {
      const key = String(field.key ?? '');
      if (!key) continue;
      values[key] = field.value ?? (field.type === 'checkbox' ? false : '');
    }
    next[index] = values;
  });
  formValues.value = next;
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    data.value = await api<PageData>(`/api/v1/pages/${encodeURIComponent(props.pageId)}`);
    activeView.value = 0;
    tableQuery.value = {};
    initForms();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '页面数据加载失败';
  } finally {
    loading.value = false;
  }
}

function openDetail(row: Record<string, unknown>): void {
  detailRow.value = row;
}

function chartPath(series: Record<string, unknown>, pointIndex: number): string {
  const points = asArray<number>(series.points);
  const max = Math.max(10, ...points.map((v) => Number(v) || 0));
  const n = Math.max(2, points.length);
  return points.map((value, i) => {
    const x = 36 + (n === 1 ? 0 : i * 672 / (n - 1));
    const y = 16 + 116 * (1 - Math.max(0, Math.min(1, Number(value) / max)));
    return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
}

function barWidth(item: Record<string, unknown>): number {
  const value = Number(item.value ?? 0);
  const max = Number(item.max ?? 0);
  return max > 0 ? Math.max(0, Math.min(100, value / max * 100)) : 0;
}

async function makePlan(kind: string, target: string, params: Record<string, unknown>, label: string): Promise<void> {
  actionLoading.value = label || kind;
  try {
    const plan = await api<PlanData>('/api/v1/plans', {
      method: 'POST',
      body: JSON.stringify({ kind, target, params })
    });
    if (plan.state === 'applied') {
      ui.toast('该计划已执行', 'info');
      await load();
      return;
    }
    const risky = plan.risk === 'red' || plan.risk === 'black';
    const confirmed = await ui.confirmAction({
      title: `确认执行：${plan.summary || label || kind}`,
      detail: `风险等级：${plan.risk}。影响：${(plan.impacts ?? []).join('；') || '按当前目标执行'}。回滚：${plan.rollback || '无自动回滚点'}。`,
      tone: risky ? 'danger' : 'warn',
      confirmLabel: risky ? '确认 APPLY' : '确认执行'
    });
    if (!confirmed) return;
    await api(`/api/v1/plans/${encodeURIComponent(plan.id)}/apply`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion: plan.resourceVersion, confirm: risky ? 'APPLY' : 'YES' })
    });
    ui.toast('已执行并写入审计', 'ok');
    await load();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '执行失败', 'bad');
  } finally {
    actionLoading.value = '';
  }
}

async function runNative(action: Record<string, unknown>): Promise<void> {
  const id = String(action.nativeAction ?? '');
  const params = (action.nativeParams ?? {}) as Record<string, unknown>;
  const risk = String(action.nativeRisk ?? 'yellow');
  const risky = risk === 'red' || risk === 'black';
  const confirmed = await ui.confirmAction({
    title: `确认执行原生动作：${String(action.label ?? id)}`,
    detail: `动作 ${id}，风险 ${risk}。参数：${JSON.stringify(params)}`,
    tone: risky ? 'danger' : 'warn',
    confirmLabel: risky ? '确认 APPLY' : '确认执行'
  });
  if (!confirmed) return;
  actionLoading.value = id;
  try {
    await api('/api/v1/native/action', {
      method: 'POST',
      body: JSON.stringify({ action: id, params, confirm: risky ? 'APPLY' : 'YES' })
    });
    ui.toast('原生动作已完成', 'ok');
    await load();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '原生动作执行失败', 'bad');
  } finally {
    actionLoading.value = '';
  }
}

async function runAction(action: Record<string, unknown>): Promise<void> {
  const label = String(action.label ?? '动作');
  if (action.nativeAction) return runNative(action);
  if (action.ui) {
    const routeMap: Record<string, string> = {
      siteNew: '/sites', siteAdvanced: '/sites', templateZip: '/sites',
      certUpload: '/certs', certSelfSign: '/certs', certIssue: '/certs',
      dnsAccounts: '/certs', acmeInfo: '/certs', containerNew: '/docker'
    };
    await router.push(routeMap[String(action.ui)] ?? '/dashboard');
    return;
  }
  if (action.kind) {
    const params = (action.params && typeof action.params === 'object' ? action.params : {}) as Record<string, unknown>;
    return makePlan(String(action.kind), String(action.target ?? ''), params, label);
  }
  if (action.page) {
    await router.push(`/${String(action.page).replace(/^\//, '')}`);
    return;
  }
  if (action.href) {
    window.open(String(action.href), '_blank', 'noopener,noreferrer');
    return;
  }
  if (action.api) {
    const payload: Record<string, unknown> = { ...(action.apiBody as Record<string, unknown> ?? {}) };
    if (action.confirm) payload.confirm = action.confirm === 'YES' ? 'YES' : 'APPLY';
    const needConfirm = Boolean(action.confirm);
    if (needConfirm) {
      const ok = await ui.confirmAction({ title: `确认${label}？`, detail: String(action.detail ?? '此操作会立即改变运行状态，确认后写入审计。'), tone: action.tone === 'danger' ? 'danger' : 'warn' });
      if (!ok) return;
    }
    actionLoading.value = label;
    try {
      await api(String(action.api), { method: String(action.method ?? 'POST'), body: JSON.stringify(payload) });
      ui.toast('已完成', 'ok');
      await load();
    } catch (e) {
      ui.toast(e instanceof Error ? e.message : '执行失败', 'bad');
    } finally {
      actionLoading.value = '';
    }
  }
}

async function submitForm(section: PageSection, index: number): Promise<void> {
  const values = formValues.value[index] ?? {};
  if (section.nativeAction) {
    await runNative({ nativeAction: String(section.nativeAction), nativeParams: values, nativeRisk: section.nativeRisk, label: section.title });
    return;
  }
  if (section.api) {
    actionLoading.value = String(section.submitLabel ?? '提交');
    try {
      await api(String(section.api), { method: 'POST', body: JSON.stringify({ ...(section.apiBody as Record<string, unknown> ?? {}), ...values }) });
      ui.toast('已提交', 'ok');
      await load();
    } catch (e) {
      ui.toast(e instanceof Error ? e.message : '提交失败', 'bad');
    } finally {
      actionLoading.value = '';
    }
    return;
  }
  const target = String(values[String(section.targetField ?? '')] ?? section.target ?? '');
  if (!target) {
    ui.toast('请先填写目标值', 'bad');
    return;
  }
  await makePlan(String(section.planKind ?? ''), target, values, String(section.title));
}

async function testApi(section: PageSection): Promise<void> {
  if (!section.testApi) return;
  try {
    const result = await api<{ status?: number }>(String(section.testApi), { method: 'POST', body: '{}' });
    ui.toast(`测试请求已发送${result.status ? `，HTTP ${result.status}` : ''}`, 'ok');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '测试失败', 'bad');
  }
}

async function runSearch(index: number, section: PageSection): Promise<void> {
  const q = (searchQuery.value[index] ?? '').trim();
  if (!q) return ui.toast('输入搜索关键词', 'bad');
  searchLoading.value[index] = true;
  try {
    const result = await api<{ items?: Array<Record<string, unknown>> }>(`${String(section.action)}?q=${encodeURIComponent(q)}`);
    searchRows.value[index] = result.items ?? [];
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '搜索失败', 'bad');
  } finally {
    searchLoading.value[index] = false;
  }
}

async function sendChat(index: number, section: PageSection): Promise<void> {
  const question = (chatInput.value[index] ?? '').trim();
  if (!question || chatLoading.value[index]) return;
  const messages = chatMessages.value[index] ?? [];
  chatMessages.value[index] = messages;
  messages.push({ role: 'user', content: question });
  const answer: ChatMessage = { role: 'ai', content: '', loading: true };
  messages.push(answer);
  chatInput.value[index] = '';
  chatLoading.value[index] = true;
  try {
    const response = await fetch('/app/fnbox/api/v1/ai/ask', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-fnbox-csrf': session.csrf, accept: 'text/event-stream' },
      body: JSON.stringify({ question })
    });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const lines = block.split('\n');
        const event = lines.find((line) => line.startsWith('event:'))?.slice(6).trim() ?? 'message';
        const data = lines.filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
        if (!data) continue;
        const parsed = JSON.parse(data) as unknown;
        if (event === 'delta') answer.content += String(parsed);
        if (event === 'evidence' && Array.isArray(parsed)) answer.evidence = parsed;
        if (event === 'done' && typeof parsed === 'object' && parsed) {
          answer.model = String((parsed as Record<string, unknown>).model ?? '');
          answer.provider = String((parsed as Record<string, unknown>).provider ?? '');
        }
      }
    }
    if (!answer.content) answer.content = '没有返回内容。';
  } catch (e) {
    answer.content = e instanceof Error ? e.message : 'AI 请求失败';
  } finally {
    answer.loading = false;
    chatLoading.value[index] = false;
  }
}

watch(() => props.pageId, () => void load());
useAutoRefresh(() => load(true), 20_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="dynamic-page">
    <div class="card page-toolbar">
      <div>
        <h1>{{ data?.title ?? '页面加载中' }}</h1>
        <p>{{ data?.group ?? '本地应用层' }}</p>
      </div>
    </div>

    <div v-if="loading" class="card loading-card">
      <div class="skeleton-line short"></div>
      <div class="skeleton-line title"></div>
      <div class="skeleton-line"></div>
      <div class="skeleton-line"></div>
    </div>

    <div v-else-if="error" class="card error-card">
      <b>页面加载失败</b>
      <p>{{ error }}</p>
      <button class="btn primary" @click="load">重新加载</button>
    </div>

    <template v-else-if="data">
      <div v-if="data.views?.length" class="view-tabs" role="tablist">
        <button
          v-for="(view, index) in data.views"
          :key="view.id"
          type="button"
          class="view-tab"
          :class="{ active: activeView === index }"
          @click="activeView = index"
        >{{ view.title }}</button>
      </div>

      <section v-for="(section, index) in visibleSections" :key="`${activeView}-${index}`" class="card section-card">
        <div class="section-head">
          <h2>{{ section.title }}</h2>
          <span class="section-index">#{{ index + 1 }}</span>
        </div>

        <div v-if="section.type === 'stats'" class="stat-grid">
          <div v-for="item in asArray<Record<string, unknown>>(section.items)" :key="String(item.label)" class="stat-card">
            <span>{{ item.label }}</span>
            <b :class="`tone-${toneClass(item.state)}`">{{ cellText(item.value) }}</b>
            <small v-if="item.hint">{{ item.hint }}</small>
          </div>
        </div>

        <div v-else-if="section.type === 'text'" class="prose">
          <p v-for="(part, pi) in String(section.content ?? '').split(/\n{2,}/)" :key="pi">{{ part }}</p>
        </div>

        <div v-else-if="section.type === 'list'" class="dynamic-list">
          <article v-for="(item, ii) in asArray<Record<string, unknown>>(section.items)" :key="ii" class="list-item">
            <div><b>{{ item.title }}</b><p>{{ item.detail }}</p></div>
            <span v-if="item.state" class="state-pill" :class="toneClass(item.state)">{{ item.state }}</span>
          </article>
          <div v-if="!asArray(section.items).length" class="empty-row">暂无条目。</div>
        </div>

        <div v-else-if="section.type === 'actions'" class="action-grid">
          <button
            v-for="action in asArray<Record<string, unknown>>(section.items)"
            :key="String(action.label)"
            type="button"
            class="action-card"
            :class="action.tone"
            :disabled="Boolean(actionLoading)"
            @click="runAction(action)"
          >
            <b>{{ action.label }}</b>
            <small v-if="action.detail">{{ action.detail }}</small>
          </button>
        </div>

        <div v-else-if="section.type === 'table'" class="table-block">
          <div class="table-toolbar">
            <input v-model="tableQuery[index]" class="table-search" type="search" placeholder="搜索当前表格" aria-label="搜索当前表格" />
            <span class="table-count">{{ filteredRows(section, index).length }}/{{ asArray(section.rows).length }} 条</span>
          </div>
          <div class="table-scroll desktop-table">
            <table class="data-table">
              <thead>
                <tr><th v-for="col in asArray<string>(section.columns)" :key="col">{{ col }}</th></tr>
              </thead>
              <tbody>
                <tr v-for="(row, ri) in filteredRows(section, index)" :key="ri" class="clickable-row" @click="openDetail(row)">
                  <td v-for="col in asArray<string>(section.columns)" :key="col">
                    <span v-if="['状态', 'level', 'state'].includes(col) || /^(ok|warn|bad|limited|info|running|stopped|exited|healthy|unhealthy)$/i.test(cellText(row[col]))" class="state-pill" :class="toneClass(row[col])">{{ cellText(row[col]) }}</span>
                    <code v-else-if="typeof row[col] === 'object'" class="mono-cell">{{ cellText(row[col]) }}</code>
                    <span v-else>{{ cellText(row[col]) }}</span>
                  </td>
                </tr>
                <tr v-if="!filteredRows(section, index).length"><td :colspan="asArray(section.columns).length" class="empty-row">{{ section.empty || '没有匹配记录。' }}</td></tr>
              </tbody>
            </table>
          </div>
          <div class="mobile-cards">
            <article v-for="(row, ri) in filteredRows(section, index)" :key="`m-${ri}`" class="mobile-item" @click="openDetail(row)">
              <div class="mobile-head"><b>{{ cellText(row[asArray<string>(section.columns)[0]]) }}</b><span class="state-pill" :class="toneClass(row['状态'] ?? row.state)">{{ cellText(row['状态'] ?? row.state) }}</span></div>
              <p v-for="col in asArray<string>(section.columns).slice(1, 4)" :key="col"><span>{{ col }}：</span>{{ cellText(row[col]) }}</p>
            </article>
          </div>
        </div>

        <div v-else-if="section.type === 'form'" class="dynamic-form">
          <p v-if="section.description" class="form-desc">{{ section.description }}</p>
          <div class="form-grid">
            <label v-for="field in asArray<Record<string, unknown>>(section.fields)" :key="String(field.key)" class="form-field" :class="{ inline: field.type === 'checkbox' }">
              <span>{{ field.label }}</span>
              <select v-if="field.type === 'select'" v-model="formValues[index][String(field.key)]">
                <option v-for="option in asArray<Record<string, unknown>>(field.options)" :key="String(option.value)" :value="option.value">{{ option.label }}</option>
              </select>
              <textarea v-else-if="field.type === 'textarea' || field.type === 'json'" v-model="formValues[index][String(field.key)]" rows="4"></textarea>
              <input v-else :type="field.type === 'number' ? 'number' : field.type === 'password' ? 'password' : field.type === 'checkbox' ? 'checkbox' : 'text'" v-model="formValues[index][String(field.key)]" :min="field.min" :max="field.max" :placeholder="field.placeholder" />
              <small v-if="field.help">{{ field.help }}</small>
            </label>
          </div>
          <div class="form-foot">
            <button class="btn primary" :disabled="Boolean(actionLoading)" @click="submitForm(section, index)">{{ actionLoading || section.submitLabel || '提交' }}</button>
            <button v-if="section.testApi" class="btn ghost" @click="testApi(section)">发送测试</button>
          </div>
        </div>

        <div v-else-if="section.type === 'chart'" class="chart-block">
          <svg viewBox="0 0 720 180" class="chart-svg" role="img" aria-label="趋势图">
            <line v-for="y in [16, 52, 88, 124, 160]" :key="y" x1="36" x2="708" :y1="y" :y2="y" class="grid-line" />
            <path v-for="(series, si) in asArray<Record<string, unknown>>(section.series)" :key="si" :d="chartPath(series, si)" class="chart-line" :class="`chart-${si % 4}`" fill="none" />
          </svg>
          <div class="chart-legend">
            <span v-for="(series, si) in asArray<Record<string, unknown>>(section.series)" :key="si"><i :class="`legend-${si % 4}`"></i>{{ series.name }}</span>
          </div>
        </div>

        <div v-else-if="section.type === 'bars'" class="bars-block">
          <div v-for="item in asArray<Record<string, unknown>>(section.items)" :key="String(item.label)" class="bar-row">
            <div class="bar-top"><b>{{ item.label }}</b><span>{{ item.detail ?? `${item.value} / ${item.max}` }}</span></div>
            <div class="bar-track"><div class="bar-fill" :class="toneClass(item.state)" :style="{ width: `${barWidth(item)}%` }"></div></div>
          </div>
        </div>

        <div v-else-if="section.type === 'chat'" class="chat-block">
          <p class="form-desc">{{ section.content }}</p>
          <div class="prompt-chips">
            <button v-for="prompt in ['为什么容器反复重启？', '今天有哪些风险需要先处理？', '磁盘容量还够用多久？']" :key="prompt" type="button" class="chip" @click="chatInput[index] = prompt">{{ prompt }}</button>
          </div>
          <textarea v-model="chatInput[index]" rows="3" placeholder="输入问题，回答附本机证据" @keydown.ctrl.enter="sendChat(index, section)" @keydown.meta.enter="sendChat(index, section)"></textarea>
          <small class="chat-hint">Ctrl/⌘ + Enter 发送；AI 结论会标注证据来源。</small>
          <div class="chat-actions"><button class="btn primary" :disabled="chatLoading[index]" @click="sendChat(index, section)">{{ chatLoading[index] ? '分析中…' : '发送' }}</button></div>
          <div class="chat-output">
            <article v-for="(message, mi) in chatMessages[index] ?? []" :key="mi" class="chat-message" :class="message.role">
              <b>{{ message.role === 'user' ? '你' : 'fnbox AI' }}</b>
              <p>{{ message.content || (message.loading ? '分析中…' : '') }}</p>
              <div v-if="message.evidence?.length" class="evidence-list">
                <div v-for="(evidence, ei) in message.evidence" :key="ei" class="evidence-row">
                  <span>{{ (evidence as Record<string, unknown>).type }}</span>
                  <code>{{ (evidence as Record<string, unknown>).ref }}</code>
                  <small>{{ (evidence as Record<string, unknown>).excerpt }}</small>
                </div>
              </div>
              <small v-if="message.model">模型 {{ message.model }} · {{ message.provider }}</small>
            </article>
          </div>
        </div>

        <div v-else-if="section.type === 'search'" class="search-block">
          <div class="table-toolbar">
            <input v-model="searchQuery[index]" class="table-search" type="search" :placeholder="section.placeholder || '输入关键词'" @keydown.enter="runSearch(index, section)" />
            <button class="btn primary" :disabled="searchLoading[index]" @click="runSearch(index, section)">{{ searchLoading[index] ? '搜索中…' : '搜索' }}</button>
          </div>
          <div class="table-scroll desktop-table">
            <table class="data-table">
              <thead><tr><th v-for="col in asArray<string>(section.columns)" :key="col">{{ col }}</th></tr></thead>
              <tbody>
                <tr v-for="(row, ri) in searchRows[index] ?? []" :key="ri">
                  <td v-for="col in asArray<string>(section.columns)" :key="col">{{ cellText(row[col]) }}</td>
                </tr>
                <tr v-if="!(searchRows[index] ?? []).length"><td :colspan="asArray(section.columns).length" class="empty-row">{{ section.empty || '输入关键词后搜索。' }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else-if="section.type === 'checks'" class="checks-block">
          <div class="checks-summary">
            <div class="score-ring"><b>{{ section.score }}</b><span>健康分</span></div>
            <div class="score-ring"><b>{{ section.coverage }}%</b><span>覆盖率</span></div>
          </div>
          <div class="table-scroll desktop-table">
            <table class="data-table">
              <thead><tr><th>等级</th><th>域</th><th>检查项</th><th>结论</th><th>建议</th></tr></thead>
              <tbody>
                <tr v-for="(check, ci) in asArray<Record<string, unknown>>(section.checks)" :key="ci">
                  <td><span class="state-pill" :class="toneClass(check.level)">{{ check.level }}</span></td>
                  <td>{{ check.domain }}</td><td>{{ check.title }}</td><td>{{ check.detail }}</td><td>{{ check.advice }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else class="unknown-block">当前版本已原生承接该区块：{{ section.type }}。</div>
      </section>
    </template>

    <Modal :open="Boolean(detailRow)" title="对象详情" width="680px" @close="detailRow = null">
      <pre class="json-detail">{{ JSON.stringify(detailRow, null, 2) }}</pre>
      <div class="modal-actions"><button class="btn primary" @click="detailRow = null">关闭</button></div>
    </Modal>
  </section>
</template>

<style scoped>
.dynamic-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.loading-card, .error-card { padding: 22px; }
.error-card b { display: block; margin-bottom: 8px; }
.error-card p { color: var(--muted); margin: 0 0 14px; }
.skeleton-line { height: 14px; border-radius: 8px; margin: 12px 0; background: linear-gradient(90deg, var(--panel-soft), var(--line), var(--panel-soft)); background-size: 200% 100%; animation: shimmer 1.4s infinite; }
.skeleton-line.short { width: 180px; }
.skeleton-line.title { width: 42%; height: 24px; }
@keyframes shimmer { to { background-position: -200% 0; } }
.view-tabs { display: flex; gap: 8px; overflow-x: auto; padding: 4px 2px; }
.view-tab { border: 1px solid var(--line); background: var(--panel); color: var(--muted); border-radius: 999px; padding: 8px 14px; font-size: 13px; white-space: nowrap; cursor: pointer; transition: .18s var(--ease-out); }
.view-tab.active { color: var(--accent-contrast); background: var(--accent); border-color: var(--accent); box-shadow: 0 8px 22px color-mix(in srgb, var(--accent) 28%, transparent); }
.section-card { padding: 18px; animation: section-in .24s var(--ease-out); }
@keyframes section-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
.section-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.section-head h2 { margin: 0; font-size: 16px; letter-spacing: -.01em; }
.section-index { color: var(--muted); font-size: 12px; }
.stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 7px; padding: 15px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; letter-spacing: -.02em; }
.stat-card small { color: var(--muted); font-size: 11px; }
.tone-ok { color: var(--ok); } .tone-bad { color: var(--bad); } .tone-warn { color: var(--warn); } .tone-muted { color: var(--text); }
.prose p { margin: 0 0 10px; line-height: 1.75; color: var(--text-soft); white-space: pre-wrap; }
.dynamic-list { display: grid; gap: 10px; }
.list-item { display: flex; justify-content: space-between; gap: 14px; padding: 13px; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); }
.list-item b { display: block; margin-bottom: 4px; }
.list-item p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
.action-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.action-card { text-align: left; border: 1px solid var(--line); border-radius: 15px; padding: 15px; background: linear-gradient(135deg, var(--panel-soft), var(--panel)); color: var(--text); cursor: pointer; transition: transform .18s var(--ease-out), border-color .18s, box-shadow .18s; }
.action-card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 42%, var(--line)); box-shadow: var(--shadow); }
.action-card b { display: block; margin-bottom: 6px; }
.action-card small { color: var(--muted); line-height: 1.5; }
.action-card.primary { border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); background: linear-gradient(135deg, var(--accent-soft), var(--panel)); }
.table-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.table-search { flex: 1; max-width: 320px; border: 1px solid var(--line); background: var(--panel-soft); color: var(--text); border-radius: 10px; padding: 9px 12px; }
.table-count { color: var(--muted); font-size: 12px; white-space: nowrap; }
.table-scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 13px; }
.data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 11px 13px; background: var(--panel-soft); border-bottom: 1px solid var(--line); white-space: nowrap; }
.data-table td { padding: 11px 13px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.clickable-row { cursor: pointer; }
.clickable-row:hover td { background: var(--accent-soft); }
.mono-cell { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.empty-row { text-align: center; color: var(--muted); padding: 24px !important; }
.mobile-cards { display: none; }
.dynamic-form .form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 13px; }
.form-field { display: grid; gap: 7px; font-size: 13px; }
.form-field.inline { grid-template-columns: auto 1fr; align-items: center; }
.form-field span { color: var(--text-soft); font-weight: 650; }
.form-field input, .form-field select, .form-field textarea { width: 100%; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 10px 11px; font: inherit; }
.form-field small { color: var(--muted); font-size: 11px; line-height: 1.45; }
.form-desc { color: var(--muted); font-size: 13px; line-height: 1.6; margin: 0 0 13px; }
.form-foot { display: flex; gap: 9px; margin-top: 15px; flex-wrap: wrap; }
.chart-svg { width: 100%; height: auto; }
.grid-line { stroke: var(--line); stroke-width: 1; }
.chart-line { stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.chart-0 { stroke: var(--accent); } .chart-1 { stroke: var(--ok); } .chart-2 { stroke: var(--warn); } .chart-3 { stroke: var(--bad); }
.chart-legend { display: flex; gap: 14px; flex-wrap: wrap; color: var(--muted); font-size: 12px; margin-top: 8px; }
.chart-legend i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; }
.legend-0 { background: var(--accent); } .legend-1 { background: var(--ok); } .legend-2 { background: var(--warn); } .legend-3 { background: var(--bad); }
.bars-block { display: grid; gap: 13px; }
.bar-row { display: grid; gap: 7px; }
.bar-top { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; }
.bar-top span { color: var(--muted); }
.bar-track { height: 9px; border-radius: 999px; background: var(--panel-soft); overflow: hidden; }
.bar-fill { height: 100%; border-radius: inherit; background: var(--accent); transition: width .35s var(--ease-out); }
.bar-fill.ok { background: var(--ok); } .bar-fill.warn { background: var(--warn); } .bar-fill.bad { background: var(--bad); }
.chat-block textarea { width: 100%; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); color: var(--text); padding: 12px; font: inherit; resize: vertical; }
.prompt-chips { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0; }
.chip { border: 1px solid var(--line); background: var(--panel-soft); color: var(--text-soft); border-radius: 999px; padding: 7px 11px; font-size: 12px; cursor: pointer; }
.chip:hover { border-color: var(--accent); color: var(--accent); }
.chat-hint { display: block; color: var(--muted); font-size: 11px; margin: 7px 2px 0; }
.chat-actions { display: flex; justify-content: flex-end; margin: 10px 0; }
.chat-output { display: grid; gap: 12px; }
.chat-message { border: 1px solid var(--line); border-radius: 14px; padding: 13px; background: var(--panel-soft); }
.chat-message.user { border-color: color-mix(in srgb, var(--accent) 30%, var(--line)); }
.chat-message p { margin: 7px 0 0; line-height: 1.7; white-space: pre-wrap; }
.evidence-list { display: grid; gap: 7px; margin-top: 10px; }
.evidence-row { display: grid; grid-template-columns: 70px 1fr; gap: 4px 10px; padding: 9px; border-radius: 10px; background: var(--panel); border: 1px solid var(--line); font-size: 12px; }
.evidence-row span { color: var(--accent); font-weight: 700; }
.evidence-row code { grid-column: 2; color: var(--text-soft); }
.evidence-row small { grid-column: 2; color: var(--muted); line-height: 1.5; }
.checks-summary { display: flex; gap: 18px; margin-bottom: 14px; }
.score-ring { width: 104px; height: 104px; border-radius: 50%; display: grid; place-content: center; text-align: center; border: 8px solid var(--accent); background: var(--panel-soft); }
.score-ring b { font-size: 24px; } .score-ring span { color: var(--muted); font-size: 11px; }
.json-detail { max-height: 58vh; overflow: auto; background: var(--panel-soft); border: 1px solid var(--line); border-radius: 12px; padding: 14px; font-size: 12px; line-height: 1.55; }
.modal-actions { display: flex; justify-content: flex-end; gap: 9px; margin-top: 14px; }
.unknown-block { color: var(--muted); padding: 18px; text-align: center; }
@media (max-width: 760px) {
  .section-card { padding: 15px; }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; }
  .mobile-item { border: 1px solid var(--line); border-radius: 13px; padding: 12px; background: var(--panel-soft); }
  .mobile-head { display: flex; justify-content: space-between; gap: 10px; align-items: center; margin-bottom: 8px; }
  .mobile-item p { margin: 5px 0; font-size: 12px; color: var(--text-soft); }
  .checks-summary { flex-wrap: wrap; }
  .evidence-row { grid-template-columns: 1fr; }
  .evidence-row code, .evidence-row small { grid-column: 1; }
}
</style>
