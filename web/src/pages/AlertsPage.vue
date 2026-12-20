<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Modal from '../components/Modal.vue';
import StateView from '../components/StateView.vue';
import { useUiStore } from '../stores/ui';
import { useSessionStore } from '../stores/session';
import { useAsyncState } from '../composables/useAsyncState';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import { createPlan, applyPlan } from '../api/plans';
import { fetchSettings, type PublicSettings } from '../api/settings';
import {
  ackAlert,
  closeAlert,
  createAlertRule,
  deleteAlertRule,
  fetchAlertRules,
  fetchAlerts,
  fetchFnosNotifications,
  testAlertChannel,
  updateAlertRule,
  type AlertChannelTestResult,
  type AlertRow,
  type AlertRule,
  type FnosNotificationSnapshot
} from '../api/alerts';

const ui = useUiStore();
const session = useSessionStore();
const router = useRouter();
const tab = ref<'alerts' | 'notifications' | 'rules' | 'channels'>('alerts');
const overview = useAsyncState<{ alerts: AlertRow[]; rules: AlertRule[] }>({ alerts: [], rules: [] });
const fnosState = useAsyncState<FnosNotificationSnapshot | null>(null);
const channelState = useAsyncState<AlertChannelTestResult | null>(null);
const channelSettingsState = useAsyncState<PublicSettings | null>(null);
const initialNotify = (session.settings?.notify ?? {}) as { enabled?: boolean };
const channelForm = ref({ enabled: Boolean(initialNotify.enabled), url: '' });
const channelSaving = ref(false);
const channelClearing = ref(false);
const fnosQuery = ref({ level: -1, module: -1, page: 1, pageSize: 50 });

const ruleModalOpen = ref(false);
const editingRule = ref<AlertRule | null>(null);
const ruleSaving = ref(false);
const ruleForm = ref({ metric: 'cpu', threshold: 85, level: 'warn', enabled: true });

const alerts = computed<AlertRow[]>(() => overview.data.value?.alerts ?? []);
const rules = computed<AlertRule[]>(() => overview.data.value?.rules ?? []);
const fnos = computed<FnosNotificationSnapshot | null>(() => fnosState.data.value ?? null);
const canWrite = computed(() => session.principal?.isAdmin === true);
const overviewForbidden = computed(() => overview.errorStatus.value === 403);
const fnosForbidden = computed(() => fnosState.errorStatus.value === 403);
const activeAlerts = computed(() => alerts.value.filter((a) => a.status !== 'closed'));
const openAlerts = computed(() => alerts.value.filter((a) => !a.status || a.status === 'open'));
const ackedAlerts = computed(() => alerts.value.filter((a) => a.status === 'ack'));
const enabledRules = computed(() => rules.value.filter((r) => r.enabled !== false));
const fnosWarnCount = computed(() => (fnos.value?.items ?? []).filter((item) => item.level !== 'info').length);
const fnosPageCount = computed(() => Math.max(1, Math.ceil((fnos.value?.total ?? 0) / (fnos.value?.pageSize ?? 50))));
const fnosFiltered = computed(() => fnos.value?.items ?? []);
const channelSettings = computed<PublicSettings | null>(() => channelSettingsState.data.value ?? (session.settings as PublicSettings | null));
const notifySettings = computed(() => channelSettings.value?.notify ?? {});
const webhookConfigured = computed(() => Boolean(notifySettings.value.webhookUrl));
const channelTesting = computed(() => channelState.loading.value);
const channelBusy = computed(() => channelSaving.value || channelClearing.value);

const metricLabels: Record<string, string> = {
  cpu: 'CPU 使用率',
  mem: '内存使用率',
  disk: '根卷容量'
};

function alertTime(alert: AlertRow): string {
  const value = alert.ts ?? alert.time ?? alert.createdAt;
  if (!value) return '—';
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

function alertMessage(alert: AlertRow): string {
  return String(alert.message ?? alert.title ?? alert.detail ?? '未提供消息');
}

function alertSource(alert: AlertRow): string {
  return String(alert.source ?? alert.metric ?? alert.kind ?? '系统');
}

function statusLabel(status?: string): string {
  if (status === 'closed') return '已关闭';
  if (status === 'ack') return '已认领';
  return '待处理';
}

async function load(silent = false): Promise<void> {
  await overview.run(async (signal) => {
    const [alertRows, ruleRows] = await Promise.all([
      fetchAlerts(signal),
      fetchAlertRules(signal)
    ]);
    return { alerts: alertRows ?? [], rules: ruleRows ?? [] };
  }, { throwOnError: false });
  if (!silent && overview.error.value) {
    ui.toast(overview.error.value, 'bad');
  }
}

async function loadFnos(silent = false): Promise<void> {
  await fnosState.run((signal) => fetchFnosNotifications(fnosQuery.value, signal), { throwOnError: false });
  if (!silent && fnosState.error.value) {
    ui.toast(fnosState.error.value, 'bad');
  }
}

function changeFnosFilter(patch: Partial<typeof fnosQuery.value>): void {
  fnosQuery.value = { ...fnosQuery.value, ...patch, page: 1 };
  void loadFnos(true);
}

function changeFnosPage(delta: number): void {
  const next = Math.min(fnosPageCount.value, Math.max(1, fnosQuery.value.page + delta));
  if (next === fnosQuery.value.page) return;
  fnosQuery.value.page = next;
  void loadFnos(true);
}

function goAccessTokens(): void {
  void router.push('/access');
}

function formatFnosTime(eventtm: number): string {
  if (!eventtm) return '—';
  return new Date(eventtm * 1000).toLocaleString('zh-CN', { hour12: false });
}

function fnosLevelLabel(level: string): string {
  return level === 'bad' ? '严重' : level === 'warn' ? '警告' : '普通';
}

function fnosLevelClass(level: string): string {
  return level === 'bad' ? 'bad' : level === 'warn' ? 'warn' : 'good';
}

function openCreateRule(): void {
  editingRule.value = null;
  ruleForm.value = { metric: 'cpu', threshold: 85, level: 'warn', enabled: true };
  ruleModalOpen.value = true;
}

function openEditRule(rule: AlertRule): void {
  editingRule.value = rule;
  ruleForm.value = {
    metric: String(rule.metric ?? 'cpu'),
    threshold: Number(rule.threshold ?? 85),
    level: String(rule.level ?? 'warn'),
    enabled: rule.enabled !== false
  };
  ruleModalOpen.value = true;
}

async function submitRule(): Promise<void> {
  if (!canWrite.value) {
    ui.toast('仅管理员可创建或修改告警规则', 'bad');
    return;
  }
  if (!Number.isFinite(ruleForm.value.threshold) || ruleForm.value.threshold < 1 || ruleForm.value.threshold > 100) {
    return ui.toast('阈值必须在 1–100 之间', 'bad');
  }
  const metricLabel = metricLabels[ruleForm.value.metric] ?? ruleForm.value.metric;
  const confirmed = await ui.confirmAction({
    title: editingRule.value ? '确认更新告警规则？' : '确认创建告警规则？',
    detail: '规则通过统一计划创建并执行；确认前可核对阈值、级别和启用状态。',
    tone: 'warn',
    confirmLabel: '确认保存',
    requireConfirmWord: true,
    confirmWord: 'YES',
    impact: [
      `监控指标：${metricLabel}`,
      `触发阈值：${ruleForm.value.threshold}%`,
      `告警级别：${ruleForm.value.level}`,
      `启用状态：${ruleForm.value.enabled ? '保存后启用' : '保存后停用'}`,
      '保存后立即参与本地告警评估，并写入 plan.create / plan.apply 审计。'
    ]
  });
  if (!confirmed) return;
  ruleSaving.value = true;
  try {
    if (editingRule.value) {
      await updateAlertRule(editingRule.value.id, { ...ruleForm.value }, 'YES');
      ui.toast('规则已更新', 'ok');
    } else {
      await createAlertRule({ ...ruleForm.value }, 'YES');
      ui.toast('规则已创建', 'ok');
    }
    ruleModalOpen.value = false;
    await load(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '规则保存失败', 'bad');
  } finally {
    ruleSaving.value = false;
  }
}

async function toggleRule(rule: AlertRule): Promise<void> {
  if (!canWrite.value) {
    ui.toast('仅管理员可启用或停用告警规则', 'bad');
    return;
  }
  const nextEnabled = rule.enabled === false;
  const confirmed = await ui.confirmAction({
    title: nextEnabled ? '确认启用告警规则？' : '确认停用告警规则？',
    detail: '状态变更通过统一计划执行，停用后该阈值不再参与本地评估。',
    tone: 'warn',
    confirmLabel: '确认变更',
    requireConfirmWord: true,
    confirmWord: 'YES',
    impact: [
      `规则：${metricLabels[rule.metric] ?? rule.metric}（${rule.id}）`,
      `目标状态：${nextEnabled ? '启用' : '停用'}`,
      '变更后立即影响后续告警评估，并写入审计。'
    ]
  });
  if (!confirmed) return;
  try {
    await updateAlertRule(rule.id, { enabled: nextEnabled }, 'YES');
    ui.toast(nextEnabled ? '规则已启用' : '规则已停用', 'ok');
    await load(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '状态更新失败', 'bad');
  }
}

async function removeRule(rule: AlertRule): Promise<void> {
  if (!canWrite.value) {
    ui.toast('仅管理员可删除告警规则', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: `确认删除规则「${metricLabels[rule.metric] ?? rule.metric}」？`,
    detail: '删除后该阈值规则不再参与本地评估；历史告警保留。',
    tone: 'danger',
    confirmLabel: '确认删除',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    impact: [
      `规则：${metricLabels[rule.metric] ?? rule.metric}（${rule.id}）`,
      '删除后不可在当前界面直接恢复，需重新创建阈值规则。',
      '历史告警记录保留；删除动作写入 plan.create / plan.apply 审计。'
    ]
  });
  if (!confirmed) return;
  try {
    await deleteAlertRule(rule.id);
    ui.toast('规则已删除', 'ok');
    await load(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '删除失败', 'bad');
  }
}

async function acknowledge(alert: AlertRow): Promise<void> {
  if (!canWrite.value) {
    ui.toast('仅管理员可认领告警', 'bad');
    return;
  }
  try {
    await ackAlert(alert.id);
    ui.toast('告警已认领', 'ok');
    await load(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '认领失败', 'bad');
  }
}

async function close(alert: AlertRow): Promise<void> {
  if (!canWrite.value) {
    ui.toast('仅管理员可关闭告警', 'bad');
    return;
  }
  const confirmed = await ui.confirmAction({
    title: '确认关闭这条告警？',
    detail: alertMessage(alert),
    tone: 'danger',
    confirmLabel: '确认关闭'
  });
  if (!confirmed) return;
  try {
    await closeAlert(alert.id);
    ui.toast('告警已关闭', 'ok');
    await load(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '关闭失败', 'bad');
  }
}

async function loadChannelSettings(silent = false): Promise<void> {
  await channelSettingsState.run((signal) => fetchSettings(signal), { throwOnError: false });
  const data = channelSettingsState.data.value;
  if (data) {
    channelForm.value = { enabled: Boolean(data.notify?.enabled), url: '' };
  }
  if (!silent && channelSettingsState.error.value) {
    ui.toast(channelSettingsState.error.value, 'bad');
  }
}

async function saveChannelSettings(): Promise<void> {
  if (!canWrite.value) {
    ui.toast('仅管理员可保存通知渠道', 'bad');
    return;
  }
  if (channelBusy.value) return;
  const rawUrl = channelForm.value.url.trim();
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
    } catch {
      ui.toast('Webhook 地址必须是 http(s):// 完整 URL', 'bad');
      return;
    }
  }
  const params: Record<string, unknown> = { notifyEnabled: channelForm.value.enabled };
  if (rawUrl) params.webhookUrl = rawUrl;
  const confirmed = await ui.confirmAction({
    title: '确认保存 Webhook 通知渠道？',
    detail: '渠道设置通过统一计划写入；Webhook 地址会进入密封凭据存储，列表只显示掩码。',
    tone: 'warn',
    confirmLabel: '确认保存',
    requireConfirmWord: true,
    confirmWord: 'YES',
    impact: [
      `启用状态：${channelForm.value.enabled ? '保存后启用' : '保存后停用'}`,
      rawUrl ? 'Webhook 地址：已填写新地址，保存后密封存储且不回显明文' : 'Webhook 地址：留空表示不修改已保存凭据',
      '保存后可发送固定测试通知；测试请求不携带告警明细、令牌或原始文件路径。',
      '写入 plan.create / plan.apply 与 notify 配置审计。'
    ]
  });
  if (!confirmed) return;
  channelSaving.value = true;
  try {
    const plan = await createPlan({ kind: 'settings.update', target: 'settings', params });
    await applyPlan(plan.id, plan.resourceVersion, 'YES');
    ui.toast('通知渠道已保存', 'ok');
    await loadChannelSettings(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '通知渠道保存失败', 'bad');
  } finally {
    channelSaving.value = false;
  }
}

async function clearChannelWebhook(): Promise<void> {
  if (!canWrite.value) {
    ui.toast('仅管理员可清空 Webhook 地址', 'bad');
    return;
  }
  if (!webhookConfigured.value || channelBusy.value) return;
  const confirmed = await ui.confirmAction({
    title: '确认清空 Webhook 地址？',
    detail: '清空后会删除 notify-webhook 密封凭据并停用 Webhook；需要重新填写地址才能恢复。',
    tone: 'danger',
    confirmLabel: '确认清空',
    requireConfirmWord: true,
    confirmWord: 'YES',
    impact: [
      '删除已保存的 Webhook 凭据，界面不保留明文或掩码地址。',
      '同时关闭 Webhook 启用开关；后续测试会因未配置而失败。',
      '该动作通过统一计划执行并写入审计。'
    ]
  });
  if (!confirmed) return;
  channelClearing.value = true;
  try {
    const plan = await createPlan({
      kind: 'settings.update',
      target: 'settings',
      params: { notifyEnabled: false, webhookUrl: '' }
    });
    await applyPlan(plan.id, plan.resourceVersion, 'YES');
    ui.toast('Webhook 地址已清空', 'ok');
    await loadChannelSettings(true);
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : 'Webhook 清空失败', 'bad');
  } finally {
    channelClearing.value = false;
  }
}

async function testChannel(): Promise<void> {
  if (!canWrite.value) {
    ui.toast('仅管理员可发送渠道测试通知', 'bad');
    return;
  }
  if (channelTesting.value) return;
  await channelState.run((signal) => testAlertChannel(signal), { throwOnError: false });
  if (channelState.error.value) {
    ui.toast(channelState.error.value, 'bad');
    return;
  }
  const result = channelState.data.value;
  if (result?.ok) ui.toast(`测试通知已被目标接受（HTTP ${result.status}）`, 'ok');
  else if (result) ui.toast(`目标返回 HTTP ${result.status}，请检查渠道配置`, 'bad');
}

function selectTab(next: 'alerts' | 'notifications' | 'rules' | 'channels'): void {
  tab.value = next;
  if (next === 'notifications' && !fnos.value) void loadFnos();
  if (next === 'channels' && !channelSettingsState.data.value) void loadChannelSettings();
}

useAutoRefresh(() => load(true), 10_000, { immediate: false });
useAutoRefresh(() => loadFnos(true), 15_000, { immediate: false, enabled: () => tab.value === 'notifications' });
onMounted(() => void load());
</script>

<template>
  <section class="alerts-page">
    <div class="card page-toolbar">
      <div>
        <h1>告警中心</h1>
        <p>聚合本地活动告警、飞牛系统通知与阈值规则；本地写操作保留计划、审计与二次确认。</p>
      </div>
      <div class="toolbar-actions">
        <button v-if="tab === 'rules'" class="btn primary" :disabled="!canWrite" :title="canWrite ? '' : '仅管理员可新建规则'" @click="openCreateRule">新建规则</button>
      </div>
    </div>

    <div class="card view-switch">
      <button class="switch-btn" :class="{ active: tab === 'alerts' }" @click="selectTab('alerts')">活动告警</button>
      <button class="switch-btn" :class="{ active: tab === 'notifications' }" @click="selectTab('notifications')">飞牛通知</button>
      <button class="switch-btn" :class="{ active: tab === 'rules' }" @click="selectTab('rules')">阈值规则</button>
      <button class="switch-btn" :class="{ active: tab === 'channels' }" @click="selectTab('channels')">通知渠道</button>
    </div>

    <StateView
      v-if="overview.loading && !alerts.length && !rules.length"
      variant="loading"
      title="正在加载告警与规则…"
    />
    <StateView
      v-else-if="overview.error && !alerts.length && !rules.length"
      :variant="overviewForbidden ? 'forbidden' : 'error'"
      title="告警数据加载失败"
      :message="overview.error"
      @retry="load()"
    />

    <template v-else-if="tab === 'notifications'">
      <div class="stat-grid">
        <div class="card stat-card"><span>飞牛通知总数</span><b>{{ fnos?.total ?? 0 }}</b></div>
        <div class="card stat-card"><span>当前页警告 / 严重</span><b>{{ fnosWarnCount }}</b></div>
        <div class="card stat-card"><span>当前页</span><b>{{ fnosQuery.page }} / {{ fnosPageCount }}</b></div>
        <div class="card stat-card"><span>数据源</span><b class="source-badge">T5 事件日志</b></div>
      </div>

      <div class="card notification-toolbar">
        <label class="filter-field">模块
          <select :value="fnosQuery.module" @change="changeFnosFilter({ module: Number(($event.target as HTMLSelectElement).value) })">
            <option v-for="module in fnos?.modules ?? []" :key="module.id" :value="module.id">{{ module.label }}</option>
          </select>
        </label>
        <label class="filter-field">级别
          <select :value="fnosQuery.level" @change="changeFnosFilter({ level: Number(($event.target as HTMLSelectElement).value) })">
            <option :value="-1">全部级别</option>
            <option :value="0">普通</option>
            <option :value="1">警告</option>
            <option :value="2">严重</option>
            <option :value="3">存储错误</option>
          </select>
        </label>
        <span class="muted notification-readonly">只读聚合；认领、清除或推送配置请在飞牛日志中心 / 通知设置中操作。</span>
      </div>

      <StateView
        v-if="fnosState.loading && !fnos"
        variant="loading"
        title="正在读取飞牛通知…"
      />
      <StateView
        v-else-if="fnosState.error"
        :variant="fnosForbidden ? 'forbidden' : 'error'"
        title="飞牛通知读取失败"
        :message="fnosState.error"
        @retry="loadFnos()"
      />
      <StateView
        v-else-if="fnos && !fnos.available"
        variant="capability"
        title="飞牛通知暂不可用"
        :message="fnos.error || '当前 T5 事件日志能力不可用'"
      >
        <template #actions>
          <button v-if="!fnos.authorized" class="btn primary" @click="goAccessTokens">前往接入与令牌授权</button>
          <button v-else class="btn primary" @click="loadFnos()">重新读取</button>
        </template>
      </StateView>
      <template v-else>
        <section class="card table-card notification-table-card">
          <div class="table-scroll desktop-table">
            <table class="data-table">
              <thead>
                <tr><th>时间</th><th>级别</th><th>模块</th><th>来源用户</th><th>通知内容</th></tr>
              </thead>
              <tbody>
                <tr v-for="item in fnosFiltered" :key="item.id">
                  <td class="nowrap">{{ formatFnosTime(item.eventtm) }}</td>
                  <td><span class="level-pill" :class="fnosLevelClass(item.level)">{{ fnosLevelLabel(item.level) }}</span></td>
                  <td>{{ item.moduleLabel }}</td>
                  <td>{{ item.username }}</td>
                  <td class="message-cell">{{ item.content }}</td>
                </tr>
              </tbody>
            </table>
            <div v-if="!fnosFiltered.length" class="empty-state">当前筛选条件下没有飞牛通知</div>
          </div>
          <div class="mobile-cards">
            <article v-for="item in fnosFiltered" :key="`m-${item.id}`" class="mobile-item">
              <div class="mobile-head">
                <b>{{ item.moduleLabel }}</b>
                <span class="level-pill" :class="fnosLevelClass(item.level)">{{ fnosLevelLabel(item.level) }}</span>
              </div>
              <p>{{ item.content }}</p>
              <div class="mobile-meta">
                <span>{{ formatFnosTime(item.eventtm) }}</span>
                <span>{{ item.username }}</span>
              </div>
            </article>
            <div v-if="!fnosFiltered.length" class="empty-row">当前筛选条件下没有飞牛通知</div>
          </div>
        </section>
        <div class="pagination-bar">
          <button class="btn" :disabled="fnosQuery.page <= 1" @click="changeFnosPage(-1)">上一页</button>
          <span>{{ fnosQuery.page }} / {{ fnosPageCount }} · 共 {{ fnos?.total ?? 0 }} 条</span>
          <button class="btn" :disabled="fnosQuery.page >= fnosPageCount" @click="changeFnosPage(1)">下一页</button>
        </div>
      </template>
    </template>

    <template v-else-if="tab === 'channels'">
      <div v-if="!canWrite" class="card read-only-banner">当前账号为只读视角；Webhook 保存、清空和测试仅管理员可执行，后端仍会独立校验权限。</div>
      <section class="card channel-card">
        <div class="channel-head">
          <div>
            <h2>Webhook 通知渠道</h2>
            <p>保存已密封的 Webhook 地址并发送固定测试通知；测试请求不包含告警明细、密钥或原始文件路径。</p>
          </div>
          <button class="btn primary" :disabled="!canWrite || channelTesting || channelBusy" @click="testChannel">
            {{ channelTesting ? '发送中…' : '发送测试通知' }}
          </button>
        </div>

        <div class="channel-meta">
          <span class="meta-pill" :class="notifySettings.enabled ? 'ok' : 'muted'">
            启用状态：{{ notifySettings.enabled ? '已启用' : '未启用' }}
          </span>
          <span class="meta-pill" :class="webhookConfigured ? 'ok' : 'muted'">
            地址状态：{{ webhookConfigured ? '已保存（掩码）' : '未配置' }}
          </span>
          <span class="meta-pill muted">凭据密封存储</span>
        </div>

        <StateView
          v-if="channelSettingsState.error"
          variant="error"
          title="渠道设置读取失败"
          :message="channelSettingsState.error"
          @retry="loadChannelSettings()"
        />
        <div v-else class="channel-form">
          <label class="check-field">
            <input v-model="channelForm.enabled" type="checkbox" :disabled="!canWrite || channelBusy" />
            启用 Webhook 通知
          </label>
          <label class="form-field channel-url-field">
            <span>Webhook 地址</span>
            <input
              v-model="channelForm.url"
              type="url"
              autocomplete="off"
              placeholder="已保存：••••••；留空表示不修改"
              :disabled="!canWrite || channelBusy"
            />
          </label>
          <div class="channel-actions">
            <button class="btn primary" :disabled="!canWrite || channelBusy" @click="saveChannelSettings">
              {{ channelSaving ? '保存中…' : '保存渠道' }}
            </button>
            <button class="btn danger" :disabled="!canWrite || channelBusy || !webhookConfigured" @click="clearChannelWebhook">
              {{ channelClearing ? '清空中…' : '清空地址' }}
            </button>
          </div>
        </div>

        <StateView
          v-if="channelState.error"
          variant="error"
          title="测试通知发送失败"
          :message="channelState.error"
          @retry="testChannel"
        />
        <div v-else-if="channelState.data" class="channel-result" :class="channelState.data.ok ? 'ok' : 'bad'">
          测试请求完成：HTTP {{ channelState.data.status }}，{{ channelState.data.ok ? '目标已接受请求' : '目标返回错误状态' }}
        </div>
        <p class="help-text">保存和清空均走统一计划、确认词、审计与写后读回；测试动作由后端管理员/CSRF 守卫并写入 `notify.test` 审计。</p>
      </section>
    </template>

    <template v-else-if="tab === 'alerts'">
      <div v-if="!canWrite" class="card read-only-banner">当前账号为只读视角；认领、关闭和规则写操作仅管理员可执行，后端仍会独立校验权限。</div>
      <div class="stat-grid">
        <div class="card stat-card"><span>待处理</span><b>{{ openAlerts.length }}</b></div>
        <div class="card stat-card"><span>已认领</span><b>{{ ackedAlerts.length }}</b></div>
        <div class="card stat-card"><span>未关闭</span><b>{{ activeAlerts.length }}</b></div>
        <div class="card stat-card"><span>规则启用</span><b>{{ enabledRules.length }}/{{ rules.length }}</b></div>
      </div>

      <section class="card table-card">
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>时间</th><th>级别</th><th>来源</th><th>消息</th><th>状态</th><th class="actions-col">操作</th></tr></thead>
            <tbody>
              <tr v-for="alert in alerts" :key="alert.id">
                <td class="nowrap">{{ alertTime(alert) }}</td>
                <td><span class="level-pill" :class="String(alert.level ?? 'warn')">{{ String(alert.level ?? 'warn') }}</span></td>
                <td>{{ alertSource(alert) }}</td>
                <td class="message-cell">{{ alertMessage(alert) }}</td>
                <td><span class="state-pill" :class="alert.status === 'closed' ? 'muted' : alert.status === 'ack' ? 'ok' : 'bad'">{{ statusLabel(alert.status) }}</span></td>
                <td>
                  <div class="row-actions">
                    <button v-if="alert.status !== 'ack' && alert.status !== 'closed'" class="btn mini" :disabled="!canWrite" @click="acknowledge(alert)">认领</button>
                    <button v-if="alert.status !== 'closed'" class="btn mini danger" :disabled="!canWrite" @click="close(alert)">关闭</button>
                    <span v-else class="muted small">已结束</span>
                  </div>
                </td>
              </tr>
              <tr v-if="!alerts.length"><td colspan="6" class="empty-row">暂无告警；创建阈值规则后，本地评估器会写入活动告警。</td></tr>
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          <article v-for="alert in alerts" :key="`m-${alert.id}`" class="mobile-item">
            <div class="mobile-head"><b>{{ alertSource(alert) }}</b><span class="state-pill" :class="alert.status === 'closed' ? 'muted' : alert.status === 'ack' ? 'ok' : 'bad'">{{ statusLabel(alert.status) }}</span></div>
            <p>{{ alertMessage(alert) }}</p>
            <div class="mobile-meta"><span>{{ alertTime(alert) }}</span><span>{{ String(alert.level ?? 'warn') }}</span></div>
            <div class="row-actions">
              <button v-if="alert.status !== 'ack' && alert.status !== 'closed'" class="btn mini" :disabled="!canWrite" @click="acknowledge(alert)">认领</button>
              <button v-if="alert.status !== 'closed'" class="btn mini danger" :disabled="!canWrite" @click="close(alert)">关闭</button>
            </div>
          </article>
          <div v-if="!alerts.length" class="empty-row">暂无告警。</div>
        </div>
      </section>
    </template>

    <template v-else>
      <div v-if="!canWrite" class="card read-only-banner">当前账号为只读视角；规则新建、编辑、启停和删除仅管理员可执行。</div>
      <section class="card table-card">
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>指标</th><th>阈值</th><th>级别</th><th>状态</th><th>更新时间</th><th class="actions-col">操作</th></tr></thead>
            <tbody>
              <tr v-for="rule in rules" :key="rule.id">
                <td><b>{{ metricLabels[rule.metric] ?? rule.metric }}</b><div class="muted small">{{ rule.id }}</div></td>
                <td>{{ rule.threshold }}%</td>
                <td><span class="level-pill" :class="rule.level">{{ rule.level }}</span></td>
                <td><span class="state-pill" :class="rule.enabled === false ? 'muted' : 'ok'">{{ rule.enabled === false ? '已停用' : '启用中' }}</span></td>
                <td>{{ rule.updatedAt ? new Date(rule.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '—' }}</td>
                <td>
                  <div class="row-actions">
                    <button class="btn mini" :disabled="!canWrite" @click="toggleRule(rule)">{{ rule.enabled === false ? '启用' : '停用' }}</button>
                    <button class="btn mini" :disabled="!canWrite" @click="openEditRule(rule)">编辑</button>
                    <button class="btn mini danger" :disabled="!canWrite" @click="removeRule(rule)">删除</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!rules.length"><td colspan="6" class="empty-row">还没有阈值规则。</td></tr>
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          <article v-for="rule in rules" :key="`m-${rule.id}`" class="mobile-item">
            <div class="mobile-head"><b>{{ metricLabels[rule.metric] ?? rule.metric }}</b><span class="state-pill" :class="rule.enabled === false ? 'muted' : 'ok'">{{ rule.enabled === false ? '停用' : '启用' }}</span></div>
            <div class="mobile-meta"><span>阈值 {{ rule.threshold }}%</span><span>{{ rule.level }}</span></div>
            <div class="row-actions">
              <button class="btn mini" :disabled="!canWrite" @click="toggleRule(rule)">{{ rule.enabled === false ? '启用' : '停用' }}</button>
              <button class="btn mini" :disabled="!canWrite" @click="openEditRule(rule)">编辑</button>
              <button class="btn mini danger" :disabled="!canWrite" @click="removeRule(rule)">删除</button>
            </div>
          </article>
          <div v-if="!rules.length" class="empty-row">还没有阈值规则。</div>
        </div>
      </section>
    </template>

    <Modal :open="ruleModalOpen" :title="editingRule ? '编辑告警规则' : '新建告警规则'" width="520px" @close="ruleModalOpen = false">
      <label class="form-field"><span>监控指标</span>
        <select v-model="ruleForm.metric">
          <option value="cpu">CPU 使用率</option>
          <option value="mem">内存使用率</option>
          <option value="disk">根卷容量</option>
        </select>
      </label>
      <label class="form-field"><span>阈值（1–100%）</span><input v-model.number="ruleForm.threshold" type="number" min="1" max="100" /></label>
      <label class="form-field"><span>告警级别</span>
        <select v-model="ruleForm.level">
          <option value="warn">warn</option>
          <option value="bad">bad</option>
        </select>
      </label>
      <label class="check-field"><input v-model="ruleForm.enabled" type="checkbox" /> 创建后立即启用</label>
      <div class="modal-actions">
        <button class="btn ghost" @click="ruleModalOpen = false">取消</button>
        <button class="btn primary" :disabled="ruleSaving || !canWrite" @click="submitRule">{{ ruleSaving ? '保存中…' : '保存规则' }}</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.alerts-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.read-only-banner { padding: 12px 16px; color: var(--warn); font-size: 13px; font-weight: 650; background: var(--warn-soft); border: 1px solid color-mix(in srgb, var(--warn) 28%, var(--line)); }
.toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.view-switch { display: flex; gap: 8px; flex-wrap: wrap; }
.switch-btn { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 750; cursor: pointer; }
.switch-btn.active { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 8px; padding: 16px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; letter-spacing: -.02em; }
.table-card { padding: 0; overflow: hidden; }

.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 12px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 11px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.actions-col { width: 210px; }
.row-actions { flex-wrap: nowrap; }
.nowrap { white-space: nowrap; }
.message-cell { max-width: 460px; line-height: 1.55; }
.small { font-size: 11px; margin-top: 3px; }
.level-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 800; background: var(--panel-soft); color: var(--muted); }
.state-pill { font-size: 11px; }
.level-pill.bad { color: var(--bad); background: var(--bad-soft); }
.level-pill.warn { color: var(--warn); background: color-mix(in srgb, var(--warn) 14%, var(--panel)); }
.form-field { margin-bottom: 12px; }
.form-field input, .form-field select { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); font-weight: 400; }
.check-field { display: flex; gap: 8px; align-items: center; font-size: 13px; color: var(--text); margin-bottom: 12px; }

.notification-toolbar { display: flex; align-items: end; gap: 12px; flex-wrap: wrap; padding: 14px 16px; }
.filter-field { display: grid; gap: 6px; color: var(--muted); font-size: 12px; font-weight: 700; }
.filter-field select { min-width: 148px; border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); font-weight: 500; }
.notification-readonly { font-size: 12px; line-height: 1.5; padding-bottom: 9px; }
.source-badge { color: var(--accent); font-size: 13px !important; }
.notification-table-card { padding: 0; }
.pagination-bar { display: flex; align-items: center; justify-content: center; gap: 14px; color: var(--muted); font-size: 12px; flex-wrap: wrap; }
.empty-state { display: grid; gap: 10px; justify-items: start; padding: 28px 18px; color: var(--muted); }
.empty-state h3 { margin: 0; color: var(--text); font-size: 16px; }
.empty-state p { margin: 0; line-height: 1.6; }

.mobile-item { gap: 9px; padding: 13px 14px; border-bottom: 1px solid var(--line); }
.mobile-head, .mobile-meta { display: flex; justify-content: space-between; gap: 10px; align-items: center; }
.mobile-head b { font-size: 14px; word-break: break-all; }
.mobile-item p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
.mobile-meta { flex-wrap: wrap; }
.channel-card { display: grid; gap: 16px; padding: 18px; }
.channel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.channel-head h2 { margin: 0 0 6px; font-size: 17px; }
.channel-head p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.6; }
.channel-meta { display: flex; flex-wrap: wrap; gap: 8px; }
.meta-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 4px 10px; font-size: 12px; font-weight: 800; background: var(--panel-soft); color: var(--muted); }
.meta-pill.ok { color: var(--good); background: var(--good-soft); }
.channel-form { display: grid; gap: 12px; max-width: 720px; }
.channel-url-field { display: grid; gap: 7px; color: var(--muted); font-size: 12px; font-weight: 700; }
.channel-url-field input { width: 100%; border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 10px 12px; color: var(--text); font-weight: 400; }
.channel-actions { display: flex; flex-wrap: wrap; gap: 10px; }
.channel-result { border-radius: 12px; padding: 12px 14px; font-size: 13px; font-weight: 700; }
.channel-result.ok { color: var(--good); background: var(--good-soft); }
.channel-result.bad { color: var(--bad); background: var(--bad-soft); }
.channel-card .help-text { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
@media (max-width: 900px) {
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; }
  .row-actions { flex-wrap: wrap; }
  .notification-toolbar { align-items: stretch; }
  .filter-field { flex: 1 1 140px; }
  .notification-readonly { padding-bottom: 0; }
  .pagination-bar { justify-content: space-between; }
}
</style>
