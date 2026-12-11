<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../components/Modal.vue';
import { useUiStore } from '../stores/ui';
import { addGuardEntry, fetchGuard, removeGuardEntry, type GuardEntry, type GuardRecord } from '../api/guard';
import { useAutoRefresh } from '../composables/useAutoRefresh';

const ui = useUiStore();
const loading = ref(false);
const error = ref('');
const entries = ref<GuardEntry[]>([]);
const records = ref<GuardRecord[]>([]);
const modalOpen = ref(false);
const saving = ref(false);
const form = ref({ type: 'IP' as 'IP' | 'UA', value: '', reason: '', expiresAt: '' });

const ipCount = computed(() => entries.value.filter((item) => String(item.type ?? 'IP') === 'IP').length);
const uaCount = computed(() => entries.value.filter((item) => String(item.type ?? 'IP') === 'UA').length);
const expiredCount = computed(() => entries.value.filter((item) => isExpired(item)).length);
const activeCount = computed(() => entries.value.length - expiredCount.value);
const recentRecords = computed(() => records.value.slice().reverse());

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

function isExpired(entry: GuardEntry): boolean {
  if (!entry.expiresAt) return false;
  const date = new Date(String(entry.expiresAt));
  return !Number.isNaN(date.getTime()) && date.getTime() < Date.now();
}

function entryState(entry: GuardEntry): { label: string; tone: string } {
  if (isExpired(entry)) return { label: '已过期', tone: 'muted' };
  if (entry.expiresAt) return { label: '限时有效', tone: 'ok' };
  return { label: '长期有效', tone: 'ok' };
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    const snapshot = await fetchGuard();
    entries.value = snapshot.entries ?? [];
    records.value = snapshot.records ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '防护名单加载失败';
  } finally {
    loading.value = false;
  }
}

function openCreate(): void {
  form.value = { type: 'IP', value: '', reason: '', expiresAt: '' };
  modalOpen.value = true;
}

async function submit(): Promise<void> {
  const value = form.value.value.trim();
  if (!value) return ui.toast('请输入 IP、CIDR 或 UA 关键字', 'bad');
  if (form.value.type === 'IP' && !/^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?$|^[0-9a-fA-F:]+(?:\/\d{1,3})?$/.test(value)) {
    return ui.toast('IP 或 CIDR 格式不正确', 'bad');
  }
  if (form.value.type === 'UA' && value.length < 2) return ui.toast('UA 关键字至少 2 个字符', 'bad');
  let expiresAt = '';
  if (form.value.expiresAt) {
    const date = new Date(form.value.expiresAt);
    if (Number.isNaN(date.getTime())) return ui.toast('到期时间格式不正确', 'bad');
    expiresAt = date.toISOString();
  }
  saving.value = true;
  try {
    await addGuardEntry({ value, type: form.value.type, reason: form.value.reason.trim(), expiresAt });
    ui.toast('已加入应用层防护名单', 'ok');
    modalOpen.value = false;
    await load();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '加入名单失败', 'bad');
  } finally {
    saving.value = false;
  }
}

async function remove(entry: GuardEntry): Promise<void> {
  const confirmed = await ui.confirmAction({
    title: `确认移出防护名单「${entry.value}」？`,
    detail: '该操作只更新 fnbox 应用层名单与审计记录，不会修改宿主防火墙。',
    tone: 'danger',
    confirmLabel: '确认移出'
  });
  if (!confirmed) return;
  try {
    await removeGuardEntry(String(entry.value));
    ui.toast('已移出防护名单', 'ok');
    await load();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '移出名单失败', 'bad');
  }
}

useAutoRefresh(() => load(true), 15_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="guard-page">
    <div class="card page-toolbar">
      <div>
        <h1>防护名单</h1>
        <p>管理 fnbox 应用层 IP / User-Agent 名单、到期时间与变更记录；写操作保留计划与审计。</p>
      </div>
      <div class="toolbar-actions">
        <button class="btn primary" @click="openCreate">加入名单</button>
      </div>
    </div>

    <div class="card notice-card">
      <span class="notice-dot"></span>
      <div>
        <b>能力边界</b>
        <p>当前名单仅用于 fnbox 应用入口的策略记录与后续网关/反向代理联动，<strong>不会自动写入宿主 iptables、nftables 或飞牛防火墙</strong>。系统级封禁请在飞牛网络/防火墙入口执行。</p>
      </div>
    </div>

    <div v-if="error" class="card error-card">
      <b>数据加载失败</b>
      <p>{{ error }}</p>
      <button class="btn primary" @click="load">重新加载</button>
    </div>

    <template v-else>
      <div class="stat-grid">
        <div class="card stat-card"><span>名单总数</span><b>{{ entries.length }}</b></div>
        <div class="card stat-card"><span>IP / CIDR</span><b>{{ ipCount }}</b></div>
        <div class="card stat-card"><span>User-Agent</span><b>{{ uaCount }}</b></div>
        <div class="card stat-card"><span>有效 / 过期</span><b>{{ activeCount }} / {{ expiredCount }}</b></div>
      </div>

      <section class="card table-card">
        <div class="table-head">
          <div><h2>应用层名单</h2><p>重复值会更新原因、类型与到期时间，不会产生重复记录。</p></div>
        </div>
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead>
              <tr><th>类型</th><th>值</th><th>原因</th><th>到期时间</th><th>加入时间</th><th>状态</th><th class="actions-col">操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="entry in entries" :key="String(entry.value)">
                <td><span class="type-pill">{{ String(entry.type ?? 'IP') }}</span></td>
                <td><code class="mono-cell">{{ entry.value }}</code></td>
                <td class="reason-cell">{{ entry.reason || '—' }}</td>
                <td class="nowrap">{{ formatTime(entry.expiresAt) }}</td>
                <td class="nowrap">{{ formatTime(entry.ts) }}</td>
                <td><span class="state-pill" :class="entryState(entry).tone">{{ entryState(entry).label }}</span></td>
                <td>
                  <div class="row-actions">
                    <button class="btn mini danger" @click="remove(entry)">移出</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!entries.length"><td colspan="7" class="empty-row">名单为空；点击右上角“加入名单”添加 IP、CIDR 或 UA 关键字。</td></tr>
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          <article v-for="entry in entries" :key="`m-${entry.value}`" class="mobile-item">
            <div class="mobile-head">
              <b><span class="type-pill">{{ String(entry.type ?? 'IP') }}</span> <code>{{ entry.value }}</code></b>
              <span class="state-pill" :class="entryState(entry).tone">{{ entryState(entry).label }}</span>
            </div>
            <p>{{ entry.reason || '未填写原因' }}</p>
            <div class="mobile-meta"><span>到期：{{ formatTime(entry.expiresAt) }}</span><span>加入：{{ formatTime(entry.ts) }}</span></div>
            <div class="row-actions"><button class="btn mini danger" @click="remove(entry)">移出名单</button></div>
          </article>
          <div v-if="!entries.length" class="empty-row">名单为空。</div>
        </div>
      </section>

      <section class="card table-card records-card">
        <div class="table-head">
          <div><h2>变更记录</h2><p>记录加入与移出操作，最多保留最近 200 条。</p></div>
        </div>
        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>时间</th><th>动作</th><th>类型</th><th>值</th><th>操作人</th><th>原因</th></tr></thead>
            <tbody>
              <tr v-for="record in recentRecords" :key="`${record.at}-${record.value}-${record.actor}`">
                <td class="nowrap">{{ formatTime(record.at) }}</td>
                <td><span class="action-pill" :class="String(record.action).includes('add') ? 'ok' : 'muted'">{{ record.action === 'guard.add' ? '加入' : '移出' }}</span></td>
                <td>{{ record.type || 'IP' }}</td>
                <td><code class="mono-cell">{{ record.value }}</code></td>
                <td>{{ record.actor || '—' }}</td>
                <td class="reason-cell">{{ record.reason || '—' }}</td>
              </tr>
              <tr v-if="!records.length"><td colspan="6" class="empty-row">暂无名单变更记录。</td></tr>
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          <article v-for="record in recentRecords" :key="`m-${record.at}-${record.value}`" class="mobile-item">
            <div class="mobile-head"><b>{{ record.action === 'guard.add' ? '加入' : '移出' }} · {{ record.type || 'IP' }}</b><span>{{ formatTime(record.at) }}</span></div>
            <p><code>{{ record.value }}</code></p>
            <div class="mobile-meta"><span>操作人：{{ record.actor || '—' }}</span><span>{{ record.reason || '无原因' }}</span></div>
          </article>
          <div v-if="!records.length" class="empty-row">暂无变更记录。</div>
        </div>
      </section>
    </template>

    <Modal :open="modalOpen" title="加入防护名单" width="520px" @close="modalOpen = false">
      <label class="form-field"><span>名单类型</span>
        <select v-model="form.type">
          <option value="IP">IP / CIDR</option>
          <option value="UA">User-Agent 关键字</option>
        </select>
      </label>
      <label class="form-field"><span>{{ form.type === 'IP' ? 'IP 或 CIDR' : 'UA 关键字' }}</span>
        <input v-model="form.value" :placeholder="form.type === 'IP' ? '例如 192.168.1.10 或 10.0.0.0/24' : '例如 scanner、curl、bot'" />
      </label>
      <label class="form-field"><span>原因（可选）</span>
        <input v-model="form.reason" maxlength="200" placeholder="例如 异常扫描、恶意 UA" />
      </label>
      <label class="form-field"><span>到期时间（可选）</span>
        <input v-model="form.expiresAt" type="datetime-local" />
      </label>
      <p class="form-help">留空表示长期有效；到期后仅在界面标记为过期，不会自动删除记录。</p>
      <div class="modal-actions">
        <button class="btn ghost" @click="modalOpen = false">取消</button>
        <button class="btn primary" :disabled="saving" @click="submit">{{ saving ? '保存中…' : '加入名单' }}</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.guard-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; }
.toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.notice-card { display: flex; gap: 12px; align-items: flex-start; border-color: color-mix(in srgb, var(--accent) 24%, var(--line)); background: linear-gradient(135deg, var(--accent-soft), var(--panel)); }
.notice-dot { width: 10px; height: 10px; border-radius: 50%; margin-top: 7px; background: var(--accent); box-shadow: 0 0 0 5px var(--accent-soft); flex: 0 0 auto; }
.notice-card b { display: block; margin-bottom: 4px; }
.notice-card p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.6; }
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 8px; padding: 16px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 24px; letter-spacing: -.02em; }
.table-card { padding: 0; overflow: hidden; }
.records-card { margin-top: 0; }
.table-head { display: flex; justify-content: space-between; gap: 12px; padding: 16px 18px 12px; }
.table-head h2 { margin: 0 0 4px; font-size: 16px; }
.table-head p { margin: 0; color: var(--muted); font-size: 12px; }
.data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 12px 14px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 11px 14px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.actions-col { width: 110px; }
.row-actions { display: flex; gap: 6px; flex-wrap: nowrap; }
.nowrap { white-space: nowrap; }
.mono-cell { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; word-break: break-all; }
.reason-cell { max-width: 260px; line-height: 1.5; }
.type-pill, .action-pill, .state-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 9px; font-size: 12px; font-weight: 750; white-space: nowrap; }
.type-pill { color: var(--accent); background: var(--accent-soft); }
.action-pill.ok, .state-pill.ok { color: #15803d; background: rgba(34, 197, 94, .13); }
.action-pill.muted, .state-pill.muted { color: var(--muted); background: var(--panel-soft); }
.state-pill.bad { color: #b91c1c; background: rgba(239, 68, 68, .13); }
.form-help { margin: -4px 0 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.mobile-cards { display: none; }
@media (max-width: 860px) {
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; padding: 12px; }
  .mobile-item { border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); display: grid; gap: 8px; }
  .mobile-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
  .mobile-head b { min-width: 0; word-break: break-all; }
  .mobile-item p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.5; }
  .mobile-meta { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
}
@media (max-width: 520px) {
  .stat-grid { grid-template-columns: 1fr; }
  .page-toolbar { align-items: stretch; }
  .toolbar-actions .btn { flex: 1; }
}
</style>
