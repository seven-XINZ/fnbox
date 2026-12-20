<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import StateView from '../../components/StateView.vue';
import { ApiError } from '../../api/client';
import { useUiStore } from '../../stores/ui';
import { useAutoRefresh } from '../../composables/useAutoRefresh';
import { useAsyncState } from '../../composables/useAsyncState';
import { fetchDnsAccounts, saveDnsAccount, type DnsAccount } from '../../api/certs';

const ui = useUiStore();
const dnsState = useAsyncState<DnsAccount[]>([]);
const { data: accountsData, loading, error, run } = dnsState;
const accounts = computed<DnsAccount[]>(() => accountsData.value ?? []);
const saving = ref(false);
const modalOpen = ref(false);
const editing = ref<DnsAccount | null>(null);
const name = ref('');
const zone = ref('');
const accessKeyId = ref('');
const accessKeySecret = ref('');
const enabled = ref(true);
const forbidden = ref(false);
const showInitialLoading = computed(() => loading.value && accounts.value.length === 0);
const showInitialError = computed(() => Boolean(error.value) && accounts.value.length === 0 && !forbidden.value);
const showForbidden = computed(() => forbidden.value && accounts.value.length === 0);

async function load(silent = false): Promise<void> {
  forbidden.value = false;
  await run(async (signal) => {
    try {
      return await fetchDnsAccounts(signal);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) forbidden.value = true;
      throw cause;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

function openCreate(): void {
  editing.value = null;
  name.value = '';
  zone.value = '';
  accessKeyId.value = '';
  accessKeySecret.value = '';
  enabled.value = true;
  modalOpen.value = true;
}

function openEdit(account: DnsAccount): void {
  editing.value = account;
  name.value = account.name;
  zone.value = account.zone;
  accessKeyId.value = '';
  accessKeySecret.value = '';
  enabled.value = account.enabled;
  modalOpen.value = true;
}

async function submit(): Promise<void> {
  if (!name.value.trim() || !zone.value.trim()) {
    ui.toast('请填写账户名称和 DNS 区域', 'bad');
    return;
  }
  if (!/^[a-z0-9](?:[a-z0-9.-]{0,251})$/.test(zone.value.trim().toLowerCase()) || !zone.value.includes('.')) {
    ui.toast('DNS 区域需为完整根域名，例如 xinz.fun', 'bad');
    return;
  }
  if (!accessKeyId.value.trim() || !accessKeySecret.value.trim()) {
    ui.toast('编辑时也需要重新填写 AccessKey ID 与 Secret', 'bad');
    return;
  }
  const isUpdate = Boolean(editing.value);
  const confirmed = await ui.confirmAction({
    title: isUpdate ? `确认更新 DNS 账户「${name.value.trim()}」？` : `确认创建 DNS 账户「${name.value.trim()}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `账户名称：${name.value.trim()}`,
      `DNS 区域：${zone.value.trim().toLowerCase()}`,
      isUpdate ? '将替换该账户的 AccessKey ID 与 Secret，并重新密封保存。' : '将把 AccessKey 凭据密封保存到 FnBox 本地凭据库。',
      '该账户可用于 ACME DNS-01 签发；保存动作会写入审计。'
    ],
    confirmLabel: isUpdate ? '保存修改' : '创建账户'
  });
  if (!confirmed) return;
  saving.value = true;
  try {
    await saveDnsAccount({
      action: editing.value ? 'update' : 'create',
      id: editing.value?.id ?? '',
      name: name.value.trim(),
      zone: zone.value.trim().toLowerCase(),
      accessKeyId: accessKeyId.value.trim(),
      accessKeySecret: accessKeySecret.value.trim(),
      enabled: enabled.value
    }, 'APPLY');
    ui.toast('DNS 账户已保存', 'ok');
    modalOpen.value = false;
    await load(true);
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'DNS 账户保存失败', 'bad');
  } finally {
    saving.value = false;
  }
}

async function remove(account: DnsAccount): Promise<void> {
  const ok = await ui.confirmAction({
    title: `确认删除 DNS 账户「${account.name}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `账户名称：${account.name}`,
      `DNS 区域：${account.zone}`,
      '删除后 ACME DNS-01 签发将无法使用该账户；已签发证书不会被删除。',
      '删除动作会写入审计。'
    ],
    confirmLabel: '确认删除'
  });
  if (!ok) return;
  try {
    await saveDnsAccount({ action: 'delete', id: account.id }, 'APPLY');
    ui.toast('DNS 账户已删除', 'ok');
    await load(true);
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'DNS 账户删除失败', 'bad');
  }
}

useAutoRefresh(() => load(true), 20_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="card dns-card">
    <div class="dns-toolbar">
      <div>
        <h2>DNS 管理</h2>
        <p>用于 ACME DNS-01 自动签发泛域名证书；密钥使用 fnbox 本地密封存储。</p>
      </div>
      <div class="dns-toolbar-actions">
        <button class="btn ghost" type="button" :disabled="loading" @click="load()">刷新</button>
        <button class="btn primary" @click="openCreate">新建 DNS 账户</button>
      </div>
    </div>

    <StateView
      v-if="showForbidden"
      variant="forbidden"
      title="无权读取 DNS 账户"
      message="当前账号缺少 DNS 账户读取权限，请联系管理员授权后重试。"
    >
      <template #actions>
        <button class="btn primary" type="button" @click="load()">重新加载</button>
      </template>
    </StateView>
    <StateView
      v-else-if="showInitialError"
      variant="error"
      title="DNS 账户加载失败"
      :message="error"
      retry-label="重试"
      @retry="load()"
    />
    <StateView v-else-if="showInitialLoading" variant="loading" title="正在加载 DNS 账户…" />
    <StateView
      v-else-if="!accounts.length"
      variant="empty"
      title="还没有 DNS 账户"
      message="添加阿里云 RAM AccessKey 后，可在证书页通过 DNS-01 申请 Let’s Encrypt 证书。"
    >
      <template #actions>
        <button class="btn primary" type="button" @click="openCreate">立即添加</button>
      </template>
    </StateView>

    <div v-else class="dns-table-scroll">
      <table class="dns-table">
        <thead>
          <tr>
            <th>账户名称</th>
            <th>DNS 区域</th>
            <th>AccessKey</th>
            <th>状态</th>
            <th>更新时间</th>
            <th class="actions-col">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="account in accounts" :key="account.id">
            <td><b>{{ account.name }}</b></td>
            <td class="mono">{{ account.zone }}</td>
            <td class="mono">{{ account.accessKeyId || '—' }}</td>
            <td><span class="state-pill" :class="account.enabled ? 'ok' : 'warn'">{{ account.enabled ? '启用' : '停用' }}</span></td>
            <td class="muted">{{ new Date(account.updatedAt).toLocaleString('zh-CN', { hour12: false }) }}</td>
            <td>
              <div class="row-actions">
                <button class="btn mini" @click="openEdit(account)">编辑</button>
                <button class="btn mini danger" @click="remove(account)">删除</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Modal :open="modalOpen" :title="editing ? '编辑 DNS 账户' : '新建 DNS 账户'" width="620px" @close="modalOpen = false">
      <div class="form-grid">
        <label class="form-field"><span>账户名称</span><input v-model="name" placeholder="阿里云 DNS" /></label>
        <label class="form-field"><span>DNS 区域</span><input v-model="zone" placeholder="xinz.fun" /></label>
        <label class="form-field"><span>AccessKey ID</span><input v-model="accessKeyId" autocomplete="off" placeholder="LTAI..." /></label>
        <label class="form-field"><span>AccessKey Secret</span><SecretInput v-model="accessKeySecret" placeholder="编辑时需重新填写" /></label>
        <label class="form-field check-field"><input v-model="enabled" type="checkbox" /> 启用该账户</label>
      </div>
      <p class="help-text">RAM 用户仅需 DNS 读写权限；Secret 不会回显，保存后仅显示脱敏 AccessKey ID。</p>
      <div class="modal-actions">
        <button class="btn ghost" type="button" @click="modalOpen = false">取消</button>
        <button class="btn primary" :disabled="saving" @click="submit">{{ saving ? '保存中…' : '保存账户' }}</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.dns-card { padding: 0; overflow: hidden; }
.dns-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; padding: 16px; border-bottom: 1px solid var(--line); }
.dns-toolbar h2 { margin: 0 0 4px; font-size: 17px; }
.dns-toolbar p { margin: 0; color: var(--muted); font-size: 12px; }
.dns-toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dns-card > .state-view { margin: 16px; }
.dns-loading, .dns-empty { padding: 28px 16px; display: grid; gap: 10px; justify-items: start; }
.dns-empty p { margin: 0; color: var(--muted); font-size: 13px; }
.dns-table-scroll { overflow: auto; }
.dns-table { width: 100%; min-width: 760px; border-collapse: collapse; font-size: 13px; }
.dns-table th { text-align: left; padding: 10px 12px; color: var(--muted); background: var(--panel-soft); border-bottom: 1px solid var(--line); white-space: nowrap; }
.dns-table td { padding: 11px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.actions-col { width: 150px; }
.row-actions { gap: 8px; flex-wrap: wrap; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.form-field { gap: 6px; font-size: 13px; }
.form-field input { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); }
.check-field { display: flex; flex-direction: row; align-items: center; gap: 8px; }
.check-field input { width: auto; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; }
@media (max-width: 760px) { .form-grid { grid-template-columns: 1fr; } }
</style>
