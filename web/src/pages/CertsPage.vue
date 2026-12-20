<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import Modal from '../components/Modal.vue';
import { useCertsStore } from '../stores/certs';
import { useSitesStore } from '../stores/sites';
import { useUiStore } from '../stores/ui';
import { useSessionStore } from '../stores/session';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import {
  batchApplyCert,
  certDownloadUrl,
  fetchAcmeAccount,
  fetchCertAdoptStatus,
  runCertAction,
  saveAcmeAccount,
  saveDnsAccount,
  type AcmeAccountInfo,
  type DnsAccount,
  type ManagedCert
} from '../api/certs';

const certs = useCertsStore();
const sites = useSitesStore();
const ui = useUiStore();
const session = useSessionStore();

const query = ref('');
const stateFilter = ref<'all' | 'ok' | 'warn' | 'bad'>('all');
const sourceFilter = ref('all');
const pending = ref('');
const adoptStatus = ref<{ state: string; finishedAt?: string; error?: string }>({ state: 'idle' });
let adoptTimer: number | undefined;

const issueOpen = ref(false);
const issueSaving = ref(false);
const issueDomain = ref('');
const issueAlt = ref('');
const issueAccount = ref('');
const issueSite = ref('');

const uploadOpen = ref(false);
const uploadSaving = ref(false);
const uploadDomain = ref('');
const uploadAlt = ref('');
const uploadSite = ref('');
const uploadCert = ref('');
const uploadKey = ref('');

const selfOpen = ref(false);
const selfSaving = ref(false);
const selfDomain = ref('');
const selfAlt = ref('');
const selfDays = ref(365);
const selfSite = ref('');

const acmeOpen = ref(false);
const acmeLoading = ref(false);
const acmeSaving = ref(false);
const acmeInfo = ref<AcmeAccountInfo | null>(null);
const acmeEmail = ref('');
const acmeCa = ref<'letsencrypt' | 'letsencrypt-staging'>('letsencrypt');

const dnsOpen = ref(false);
const dnsSaving = ref(false);
const dnsEditing = ref<DnsAccount | null>(null);
const dnsName = ref('');
const dnsZone = ref('');
const dnsKeyId = ref('');
const dnsSecret = ref('');
const dnsEnabled = ref(true);

const editOpen = ref(false);
const editSaving = ref(false);
const editRow = ref<ManagedCert | null>(null);
const editNote = ref('');
const editAutoRenew = ref(false);

const deleteOpen = ref(false);
const deleteSaving = ref(false);
const deleteRow = ref<ManagedCert | null>(null);
const deleteForce = ref(false);

const applyOpen = ref(false);
const applySaving = ref(false);
const applyRow = ref<ManagedCert | null>(null);
const applyFiles = ref<Set<string>>(new Set());

const menuOpen = ref(false);
const menuRow = ref<ManagedCert | null>(null);

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return certs.groupedCertificates.filter((cert) => {
    if (stateFilter.value !== 'all' && cert.state !== stateFilter.value) return false;
    if (sourceFilter.value !== 'all' && cert.source !== sourceFilter.value) return false;
    if (!keyword) return true;
    return `${cert.domain} ${cert.subject} ${cert.altNames.join(' ')} ${cert.issuer} ${cert.note} ${cert.sites.join(' ')} ${(cert.groupDomains ?? []).join(' ')}`.toLowerCase().includes(keyword);
  });
});

const sourceOptions = computed(() => [...new Set(certs.groupedCertificates.map((cert) => cert.source))]);

function sourceLabel(source: ManagedCert['source']): string {
  return source === 'acme' ? 'ACME 签发' : source === 'upload' ? '上传' : source === 'selfsigned' ? '自签' : '接管';
}

function stateLabel(state: ManagedCert['state']): string {
  return state === 'ok' ? '正常' : state === 'warn' ? '即将到期' : '异常';
}

function formatDate(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false });
}

function validDomain(value: string): boolean {
  return /^[a-z0-9](?:[a-z0-9.-]{0,251})$/.test(value.trim().toLowerCase()) && value.includes('.');
}

async function refresh(): Promise<void> {
  await Promise.all([certs.load({ soft: true }), sites.load({ soft: true, refresh: true })]);
}

function openIssue(row?: ManagedCert): void {
  issueDomain.value = row?.domain ?? '';
  issueAlt.value = row ? row.altNames.join(', ') : '';
  issueAccount.value = row?.accountId ?? certs.dnsAccounts.find((account) => account.enabled)?.id ?? '';
  issueSite.value = '';
  issueOpen.value = true;
}

async function submitIssue(): Promise<void> {
  if (!validDomain(issueDomain.value)) {
    ui.toast('请输入合法主域名', 'bad');
    return;
  }
  if (!issueAccount.value) {
    ui.toast('请先创建并选择 DNS 账户', 'bad');
    return;
  }
  issueSaving.value = true;
  try {
    await runCertAction('issue', {
      domain: issueDomain.value.trim().toLowerCase(),
      altNames: issueAlt.value,
      accountId: issueAccount.value,
      site: issueSite.value || undefined
    });
    ui.toast('证书申请完成', 'ok');
    issueOpen.value = false;
    await refresh();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '证书申请失败', 'bad');
  } finally {
    issueSaving.value = false;
  }
}

function openUpload(): void {
  uploadDomain.value = '';
  uploadAlt.value = '';
  uploadSite.value = '';
  uploadCert.value = '';
  uploadKey.value = '';
  uploadOpen.value = true;
}

async function submitUpload(): Promise<void> {
  if (!validDomain(uploadDomain.value)) return ui.toast('请输入合法域名', 'bad');
  if (!uploadCert.value.includes('BEGIN CERTIFICATE') || uploadCert.value.length < 300) return ui.toast('证书链 PEM 不完整', 'bad');
  if (!uploadKey.value.includes('PRIVATE KEY') || uploadKey.value.length < 100) return ui.toast('私钥 PEM 不完整', 'bad');
  uploadSaving.value = true;
  try {
    await runCertAction('upload', {
      domain: uploadDomain.value.trim().toLowerCase(),
      altNames: uploadAlt.value,
      site: uploadSite.value || undefined,
      cert: uploadCert.value,
      key: uploadKey.value
    });
    ui.toast('证书已上传并安装', 'ok');
    uploadOpen.value = false;
    await refresh();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '上传失败', 'bad');
  } finally {
    uploadSaving.value = false;
  }
}

function openSelfSign(): void {
  selfDomain.value = '';
  selfAlt.value = '';
  selfDays.value = 365;
  selfSite.value = '';
  selfOpen.value = true;
}

async function submitSelfSign(): Promise<void> {
  if (!validDomain(selfDomain.value)) return ui.toast('请输入合法域名', 'bad');
  selfSaving.value = true;
  try {
    await runCertAction('selfsign', {
      domain: selfDomain.value.trim().toLowerCase(),
      altNames: selfAlt.value,
      days: Number(selfDays.value) || 365,
      site: selfSite.value || undefined
    });
    ui.toast('自签证书已生成', 'ok');
    selfOpen.value = false;
    await refresh();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '自签失败', 'bad');
  } finally {
    selfSaving.value = false;
  }
}

function openDnsCreate(): void {
  dnsEditing.value = null;
  dnsName.value = '';
  dnsZone.value = '';
  dnsKeyId.value = '';
  dnsSecret.value = '';
  dnsEnabled.value = true;
  dnsOpen.value = true;
}

function openDnsEdit(account: DnsAccount): void {
  dnsEditing.value = account;
  dnsName.value = account.name;
  dnsZone.value = account.zone;
  dnsKeyId.value = account.accessKeyId.includes('•') ? '' : account.accessKeyId;
  dnsSecret.value = '';
  dnsEnabled.value = account.enabled;
  dnsOpen.value = true;
}

async function openAcme(): Promise<void> {
  acmeOpen.value = true;
  acmeLoading.value = true;
  acmeInfo.value = null;
  try {
    const info = await fetchAcmeAccount();
    acmeInfo.value = info;
    acmeEmail.value = info.email;
    acmeCa.value = info.ca;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'ACME 账户读取失败', 'bad');
  } finally {
    acmeLoading.value = false;
  }
}

async function submitAcmeCreate(): Promise<void> {
  const exists = Boolean(acmeInfo.value?.exists);
  const ok = await ui.confirmAction({
    title: exists ? '确认覆盖重建 ACME 账户？' : '确认创建 ACME 账户？',
    detail: exists
      ? '会备份并替换本地 ACME 私钥与账户 KID；已签发证书不受影响，但后续续签将使用新账户。'
      : '将在所选 CA 注册 EC P-256 账户；邮箱可选，用于接收证书到期通知。',
    tone: exists ? 'danger' : 'warn',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `ACME CA：${acmeCa.value === 'letsencrypt-staging' ? 'Let’s Encrypt 预发环境' : 'Let’s Encrypt 生产环境'}`,
      `联系邮箱：${acmeEmail.value.trim() || '不设置'}`,
      exists ? '将备份并替换本地 ACME 私钥与账户 KID；已签发证书不受影响，后续续签使用新账户。' : '将在所选 CA 注册 EC P-256 账户，并把账户配置与私钥保存到 FnBox 本地数据目录。',
      '该动作会写入审计；自动模式不会代填确认词或执行真实账户注册。'
    ],
    confirmLabel: exists ? '覆盖重建' : '确认创建'
  });
  if (!ok) return;
  acmeSaving.value = true;
  try {
    const result = await saveAcmeAccount({
      action: 'create',
      email: acmeEmail.value.trim(),
      ca: acmeCa.value,
      force: exists
    }, 'APPLY');
    acmeInfo.value = result as AcmeAccountInfo;
    acmeEmail.value = acmeInfo.value.email;
    acmeCa.value = acmeInfo.value.ca;
    ui.toast(exists ? 'ACME 账户已重建' : 'ACME 账户已创建', 'ok');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'ACME 账户创建失败', 'bad');
  } finally {
    acmeSaving.value = false;
  }
}

async function submitAcmeUpdate(): Promise<void> {
  if (!acmeInfo.value?.exists) {
    ui.toast('请先创建 ACME 账户', 'bad');
    return;
  }
  const email = acmeEmail.value.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    ui.toast('请输入合法邮箱，或留空清除', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: '确认更新 ACME 账户邮箱？',
    detail: '会向 ACME CA 提交账户联系信息更新；不会重新生成私钥。',
    tone: 'warn',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `新联系邮箱：${email || '清空联系邮箱'}`,
      '将向 ACME CA 提交账户联系信息更新，不会重新生成私钥或替换账户 KID。',
      '更新成功后会写回本地账户状态并记录审计。'
    ],
    confirmLabel: '确认更新'
  });
  if (!ok) return;
  acmeSaving.value = true;
  try {
    const result = await saveAcmeAccount({ action: 'update', email }, 'APPLY');
    acmeInfo.value = result as AcmeAccountInfo;
    acmeEmail.value = acmeInfo.value.email;
    ui.toast('ACME 账户邮箱已更新', 'ok');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'ACME 邮箱更新失败', 'bad');
  } finally {
    acmeSaving.value = false;
  }
}

async function submitAcmeDelete(): Promise<void> {
  const ok = await ui.confirmAction({
    title: '确认删除本地 ACME 账户？',
    detail: '只会删除 fnbox 保存的 ACME 账户配置和私钥，不会删除已签发证书；后续 ACME 签发会重新注册账户。',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      '将删除 FnBox 本地保存的 ACME 账户配置、KID 和私钥。',
      '不会删除已签发证书或站点配置；后续 ACME 签发会重新注册账户。',
      '删除动作会写入审计；自动模式不会代填确认词或执行真实删除。'
    ],
    confirmLabel: '确认删除'
  });
  if (!ok) return;
  acmeSaving.value = true;
  try {
    await saveAcmeAccount({ action: 'delete' }, 'APPLY');
    acmeInfo.value = await fetchAcmeAccount();
    acmeEmail.value = '';
    ui.toast('本地 ACME 账户已删除', 'ok');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'ACME 账户删除失败', 'bad');
  } finally {
    acmeSaving.value = false;
  }
}

async function saveDns(): Promise<void> {
  if (!dnsName.value.trim() || !dnsZone.value.trim()) return ui.toast('名称和 DNS 区域不能为空', 'bad');
  if (!dnsKeyId.value.trim() || !dnsSecret.value.trim()) return ui.toast('更新 DNS 账户也需要重新填写 AccessKey ID 与 Secret', 'bad');
  const isUpdate = Boolean(dnsEditing.value);
  const confirmed = await ui.confirmAction({
    title: isUpdate ? `确认更新 DNS 账户「${dnsName.value.trim()}」？` : `确认创建 DNS 账户「${dnsName.value.trim()}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `账户名称：${dnsName.value.trim()}`,
      `DNS 区域：${dnsZone.value.trim().toLowerCase()}`,
      isUpdate ? '将替换该账户的 AccessKey ID 与 Secret，并重新密封保存。' : '将把 AccessKey 凭据密封保存到 FnBox 本地凭据库。',
      '该账户可用于 ACME DNS-01 签发；保存动作会写入审计。'
    ],
    confirmLabel: isUpdate ? '保存修改' : '创建账户'
  });
  if (!confirmed) return;
  dnsSaving.value = true;
  try {
    await saveDnsAccount({
      action: dnsEditing.value ? 'update' : 'create',
      id: dnsEditing.value?.id ?? '',
      name: dnsName.value.trim(),
      zone: dnsZone.value.trim(),
      accessKeyId: dnsKeyId.value.trim(),
      accessKeySecret: dnsSecret.value.trim(),
      enabled: dnsEnabled.value
    }, 'APPLY');
    ui.toast('DNS 账户已保存', 'ok');
    dnsOpen.value = false;
    await certs.load({ soft: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : 'DNS 账户保存失败', 'bad');
  } finally {
    dnsSaving.value = false;
  }
}

async function deleteDns(account: DnsAccount): Promise<void> {
  const ok = await ui.confirmAction({
    title: `删除 DNS 账户「${account.name}」？`,
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `账户名称：${account.name}`,
      `DNS 区域：${account.zone}`,
      '删除后，使用该账户的 ACME 自动签发将无法继续；已有证书不受影响。',
      '删除动作会写入审计。'
    ],
    confirmLabel: '确认删除'
  });
  if (!ok) return;
  try {
    await saveDnsAccount({ action: 'delete', id: account.id }, 'APPLY');
    ui.toast('DNS 账户已删除', 'ok');
    await certs.load({ soft: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '删除失败', 'bad');
  }
}

function openEdit(row: ManagedCert): void {
  editRow.value = row;
  editNote.value = row.note;
  editAutoRenew.value = row.autoRenew;
  editOpen.value = true;
}

async function saveEdit(): Promise<void> {
  if (!editRow.value) return;
  editSaving.value = true;
  try {
    const domains = editRow.value.groupDomains?.length ? editRow.value.groupDomains : [editRow.value.domain];
    for (const domain of domains) {
      await runCertAction('update', {
        domain,
        note: editNote.value,
        autoRenew: editAutoRenew.value
      });
    }
    ui.toast(domains.length > 1 ? `已同步更新 ${domains.length} 份证书副本` : '证书备注已更新', 'ok');
    editOpen.value = false;
    await certs.load({ soft: true });
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '保存失败', 'bad');
  } finally {
    editSaving.value = false;
  }
}

function openDelete(row: ManagedCert): void {
  deleteRow.value = row;
  deleteForce.value = false;
  deleteOpen.value = true;
}

async function confirmDelete(): Promise<void> {
  if (!deleteRow.value) return;
  deleteSaving.value = true;
  try {
    const domains = deleteRow.value.groupDomains?.length ? deleteRow.value.groupDomains : [deleteRow.value.domain];
    for (const domain of domains) {
      await runCertAction('delete', {
        domain,
        confirm: 'DELETE',
        force: deleteForce.value
      });
    }
    ui.toast(domains.length > 1 ? `已删除 ${domains.length} 份证书副本并移入回收站` : '证书已删除并移入容器回收站', 'ok');
    deleteOpen.value = false;
    await refresh();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '删除失败', 'bad');
  } finally {
    deleteSaving.value = false;
  }
}

function openApply(row: ManagedCert): void {
  applyRow.value = row;
  applyFiles.value = new Set(row.sites);
  applyOpen.value = true;
}

function openMenu(row: ManagedCert): void {
  menuRow.value = row;
  menuOpen.value = true;
}

function toggleApply(file: string): void {
  const next = new Set(applyFiles.value);
  if (next.has(file)) next.delete(file);
  else next.add(file);
  applyFiles.value = next;
}

async function submitApply(): Promise<void> {
  if (!applyRow.value || !applyFiles.value.size) return ui.toast('请选择至少一个站点', 'bad');
  const confirmed = await ui.confirmAction({
    title: '批量应用证书到所选站点？',
    tone: 'danger',
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
    impact: [
      `证书域名：${applyRow.value.domain}`,
      `目标站点：${[...applyFiles.value].join('、')}`,
      '将替换各站点 ssl_certificate / ssl_certificate_key，并执行配置检查与 reload。',
      '单个站点失败不会中断其他站点；请在结果中核对成功/失败数量和原因。'
    ]
  });
  if (!confirmed) return;
  applySaving.value = true;
  try {
    const result = await batchApplyCert([...applyFiles.value], applyRow.value.domain, 'APPLY');
    ui.toast(`应用完成：成功 ${Number(result.ok ?? 0)} / ${Number(result.total ?? 0)}`, Number(result.failed ?? 0) ? 'bad' : 'ok');
    applyOpen.value = false;
    await refresh();
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '应用证书失败', 'bad');
  } finally {
    applySaving.value = false;
  }
}

async function startAdopt(): Promise<void> {
  const ok = await ui.confirmAction({
    title: '接管现有证书？',
    detail: '会扫描已启用 HTTPS 的站点，读取容器内现有证书与私钥并纳入 fnbox 证书库；不会删除原证书文件。',
    tone: 'warn',
    confirmLabel: '开始接管'
  });
  if (!ok) return;
  pending.value = 'adopt';
  try {
    await runCertAction('adopt', { confirm: 'APPLY' });
    ui.toast('证书接管任务已启动', 'ok');
    adoptStatus.value = { state: 'running' };
    adoptTimer = window.setInterval(() => void pollAdopt(), 2000);
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '接管启动失败', 'bad');
    pending.value = '';
  }
}

async function pollAdopt(): Promise<void> {
  try {
    const status = await fetchCertAdoptStatus();
    adoptStatus.value = status;
    if (status.state === 'done' || status.state === 'failed') {
      if (adoptTimer) window.clearInterval(adoptTimer);
      adoptTimer = undefined;
      pending.value = '';
      await refresh();
      if (status.state === 'done') ui.toast('证书接管完成', 'ok');
      else ui.toast(status.error || '证书接管失败', 'bad');
    }
  } catch {
    // 轮询失败不打断页面，下一次继续。
  }
}

useAutoRefresh(() => Promise.all([certs.load({ soft: true }), sites.load({ soft: true })]), 20_000, { immediate: false });
onMounted(() => void refresh());
onBeforeUnmount(() => { if (adoptTimer) window.clearInterval(adoptTimer); });
</script>

<template>
  <section class="certs-page">
    <div class="card page-toolbar">
      <div>
        <h1>证书中心</h1>
        <p>ACME、上传、自签、DNS 账户与站点绑定均在本页完成；写操作保留审计。</p>
      </div>
      <div class="toolbar-actions">
        <span v-if="certs.lastUpdated" class="muted">更新 {{ certs.lastUpdated }}</span>
        <button class="btn primary" @click="openIssue()">申请证书</button>
        <button class="btn" @click="openUpload">上传证书</button>
        <button class="btn" @click="openSelfSign">自签证书</button>
        <button class="btn" @click="openAcme">ACME 账户</button>
        <button class="btn" @click="dnsOpen = true">DNS 账户</button>
        <button class="btn" :disabled="!!pending" @click="startAdopt">接管现有</button>
      </div>
    </div>

    <div v-if="adoptStatus.state === 'running'" class="card adopt-card">正在扫描并接管现有证书…</div>
    <div v-else-if="adoptStatus.state === 'done'" class="card adopt-card ok">接管任务已完成，证书列表已更新。</div>
    <div v-else-if="adoptStatus.state === 'failed'" class="card adopt-card bad">接管失败：{{ adoptStatus.error }}</div>

    <div v-if="certs.error" class="card error-card">
      <b>证书数据不可用</b>
      <p>{{ certs.error }}</p>
      <button class="btn primary" @click="refresh">重新探测</button>
    </div>

    <template v-else>
      <div class="stat-grid">
        <div class="stat-tile"><span>证书总数</span><b>{{ certs.groupedCertificates.length }}</b></div>
        <div class="stat-tile"><span>正常</span><b class="ok">{{ certs.validCount }}</b></div>
        <div class="stat-tile"><span>30 天内到期</span><b class="warn">{{ certs.expiringCount }}</b></div>
        <div class="stat-tile"><span>异常</span><b class="bad">{{ certs.badCount }}</b></div>
        <div class="stat-tile"><span>DNS 账户</span><b>{{ certs.dnsAccounts.length }}</b></div>
      </div>

      <div class="card filter-bar">
        <input v-model="query" class="search-input" placeholder="搜索域名、SAN、颁发组织、备注或绑定站点" />
        <select v-model="stateFilter">
          <option value="all">全部状态</option>
          <option value="ok">正常</option>
          <option value="warn">即将到期</option>
          <option value="bad">异常</option>
        </select>
        <select v-model="sourceFilter">
          <option value="all">全部来源</option>
          <option v-for="source in sourceOptions" :key="source" :value="source">{{ sourceLabel(source as ManagedCert['source']) }}</option>
        </select>
        <span class="muted">共 {{ filtered.length }} 张</span>
      </div>

      <section class="card table-card">
        <div class="table-scroll desktop-table">
          <table class="cert-table">
            <thead>
              <tr>
                <th>域名 / SAN</th>
                <th>方式</th>
                <th>颁发组织</th>
                <th>状态 / 到期</th>
                <th>自动续签</th>
                <th>绑定站点</th>
                <th>备注</th>
                <th class="actions-col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="cert in filtered" :key="cert.fingerprint || cert.domain">
                <td>
                  <div class="cert-domain">{{ cert.subject || cert.domain }}</div>
                  <div class="cert-san">
                    {{ cert.altNames.join('、') || '无额外 SAN' }}
                    <span v-if="cert.copies && cert.copies > 1" class="copy-badge">{{ cert.copies }} 份站点副本</span>
                  </div>
                </td>
                <td>{{ sourceLabel(cert.source) }}</td>
                <td class="issuer-cell" :title="cert.issuer">{{ cert.issuer || '—' }}</td>
                <td>
                  <span class="state-pill" :class="cert.state">{{ stateLabel(cert.state) }}</span>
                  <div class="expire-cell">{{ formatDate(cert.expiresAt) }}</div>
                </td>
                <td>{{ cert.autoRenew ? '是' : '否' }}</td>
                <td class="sites-cell">{{ cert.sites.length ? cert.sites.join('、') : '—' }}</td>
                <td class="note-cell">{{ cert.note || '—' }}</td>
                <td>
                  <div class="row-actions">
                    <a v-if="session.principal?.isAdmin" class="btn mini" :href="certDownloadUrl(cert.domain)" download>下载</a>
                    <button class="btn mini" @click="openApply(cert)">应用</button>
                    <button class="btn mini" @click="openMenu(cert)">更多</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!filtered.length"><td colspan="8" class="empty-row">还没有证书，可先申请、上传或接管现有证书。</td></tr>
            </tbody>
          </table>
        </div>

        <div class="mobile-cards">
          <article v-for="cert in filtered" :key="cert.fingerprint || cert.domain" class="cert-card">
            <div class="card-top">
              <div>
                <b>{{ cert.subject || cert.domain }}</b>
                <small>{{ cert.altNames.join('、') || '无额外 SAN' }}<span v-if="cert.copies && cert.copies > 1"> · {{ cert.copies }} 份副本</span></small>
              </div>
              <span class="state-pill" :class="cert.state">{{ stateLabel(cert.state) }}</span>
            </div>
            <div class="card-meta">
              <span>方式：{{ sourceLabel(cert.source) }}</span>
              <span>颁发：{{ cert.issuer || '—' }}</span>
              <span>到期：{{ formatDate(cert.expiresAt) }}</span>
              <span>自动续签：{{ cert.autoRenew ? '是' : '否' }}</span>
              <span>站点：{{ cert.sites.join('、') || '—' }}</span>
              <span>备注：{{ cert.note || '—' }}</span>
            </div>
            <div class="row-actions">
              <a v-if="session.principal?.isAdmin" class="btn mini" :href="certDownloadUrl(cert.domain)" download>下载</a>
              <button class="btn mini" @click="openApply(cert)">应用</button>
              <button class="btn mini" @click="openMenu(cert)">更多</button>
            </div>
          </article>
        </div>
      </section>
    </template>

    <Modal :open="menuOpen" :title="`更多操作 · ${menuRow?.subject || menuRow?.domain || ''}`" width="420px" @close="menuOpen = false">
      <div class="menu-list">
        <button class="btn" @click="menuRow && openIssue(menuRow); menuOpen = false">续签 / 重新签发</button>
        <button class="btn" @click="menuRow && openEdit(menuRow); menuOpen = false">编辑备注与续签</button>
        <button class="btn danger" @click="menuRow && openDelete(menuRow); menuOpen = false">删除证书</button>
      </div>
    </Modal>

    <Modal :open="issueOpen" title="申请 ACME 证书" width="620px" @close="issueOpen = false">
      <div class="form-grid">
        <label class="form-field span-2"><span>主域名</span><input v-model="issueDomain" placeholder="app.example.com" /></label>
        <label class="form-field span-2"><span>其他域名（逗号分隔，最多 10 个）</span><input v-model="issueAlt" placeholder="www.example.com, api.example.com" /></label>
        <label class="form-field"><span>DNS 账户</span><select v-model="issueAccount"><option value="">请选择</option><option v-for="account in certs.dnsAccounts" :key="account.id" :value="account.id">{{ account.name }} · {{ account.zone }}</option></select></label>
        <label class="form-field"><span>应用到站点（可选）</span><select v-model="issueSite"><option value="">不自动绑定</option><option v-for="site in sites.sites" :key="site.file" :value="site.file">{{ site.domain }}</option></select></label>
      </div>
      <p class="help-text">使用 DNS-01 验证，支持泛域名；签发后会安装到 OpenResty 证书目录并写入证书库。</p>
      <div class="modal-actions"><button class="btn ghost" @click="issueOpen = false">取消</button><button class="btn primary" :disabled="issueSaving" @click="submitIssue">{{ issueSaving ? '签发中…' : '开始申请' }}</button></div>
    </Modal>

    <Modal :open="uploadOpen" title="上传证书" width="760px" @close="uploadOpen = false">
      <div class="form-grid">
        <label class="form-field"><span>主域名</span><input v-model="uploadDomain" placeholder="app.example.com" /></label>
        <label class="form-field"><span>应用到站点（可选）</span><select v-model="uploadSite"><option value="">不自动绑定</option><option v-for="site in sites.sites" :key="site.file" :value="site.file">{{ site.domain }}</option></select></label>
        <label class="form-field span-2"><span>其他域名</span><input v-model="uploadAlt" placeholder="逗号分隔" /></label>
        <label class="form-field span-2"><span>证书链 PEM</span><textarea v-model="uploadCert" rows="8" placeholder="-----BEGIN CERTIFICATE-----"></textarea></label>
        <label class="form-field span-2"><span>私钥 PEM</span><SecretTextarea v-model="uploadKey" :rows="6" placeholder="-----BEGIN PRIVATE KEY-----" /></label>
      </div>
      <div class="modal-actions"><button class="btn ghost" @click="uploadOpen = false">取消</button><button class="btn primary" :disabled="uploadSaving" @click="submitUpload">{{ uploadSaving ? '校验安装中…' : '上传并安装' }}</button></div>
    </Modal>

    <Modal :open="selfOpen" title="生成自签证书" width="560px" @close="selfOpen = false">
      <div class="form-grid">
        <label class="form-field span-2"><span>域名</span><input v-model="selfDomain" placeholder="internal.example.com" /></label>
        <label class="form-field span-2"><span>其他域名</span><input v-model="selfAlt" /></label>
        <label class="form-field"><span>有效期（30–825 天）</span><input v-model.number="selfDays" type="number" min="30" max="825" /></label>
        <label class="form-field"><span>应用到站点</span><select v-model="selfSite"><option value="">不自动绑定</option><option v-for="site in sites.sites" :key="site.file" :value="site.file">{{ site.domain }}</option></select></label>
      </div>
      <div class="modal-actions"><button class="btn ghost" @click="selfOpen = false">取消</button><button class="btn primary" :disabled="selfSaving" @click="submitSelfSign">{{ selfSaving ? '生成中…' : '生成证书' }}</button></div>
    </Modal>

    <Modal :open="acmeOpen" title="ACME 账户" width="680px" @close="acmeOpen = false">
      <div v-if="acmeLoading" class="muted">正在读取 ACME 账户…</div>
      <template v-else-if="acmeInfo">
        <div class="acme-status">
          <span class="state-pill" :class="acmeInfo.exists ? 'ok' : 'warn'">{{ acmeInfo.exists ? '已配置' : '未创建' }}</span>
          <span>{{ acmeInfo.ca === 'letsencrypt' ? 'Let’s Encrypt 生产' : 'Let’s Encrypt 预发' }}</span>
          <span>{{ acmeInfo.keyType }}</span>
        </div>
        <div class="form-grid">
          <label class="form-field span-2"><span>账户邮箱（可选）</span><input v-model="acmeEmail" placeholder="admin@example.com" autocomplete="off" /></label>
          <label class="form-field"><span>ACME CA</span>
            <select v-model="acmeCa">
              <option value="letsencrypt">Let’s Encrypt 生产</option>
              <option value="letsencrypt-staging">Let’s Encrypt 预发</option>
            </select>
          </label>
          <label class="form-field"><span>创建时间</span><input :value="formatDate(acmeInfo.createdAt)" readonly /></label>
          <label class="form-field span-2"><span>账户 KID</span><input :value="acmeInfo.kid || '—'" readonly /></label>
          <label class="form-field span-2"><span>账户密钥指纹</span><input :value="acmeInfo.thumbprint || '—'" readonly /></label>
        </div>
        <p class="help-text">ACME 账户用于向 CA 证明身份；DNS-01 签发仍需单独配置阿里云 DNS 账户。删除本地账户不会删除已签发证书，后续签发会重新注册。</p>
        <div class="modal-actions">
          <button class="btn ghost" @click="acmeOpen = false">关闭</button>
          <button v-if="acmeInfo.exists" class="btn danger" :disabled="acmeSaving" @click="submitAcmeDelete">删除本地账户</button>
          <button v-if="acmeInfo.exists" class="btn" :disabled="acmeSaving" @click="submitAcmeUpdate">更新邮箱</button>
          <button class="btn primary" :disabled="acmeSaving" @click="submitAcmeCreate">{{ acmeSaving ? '处理中…' : acmeInfo.exists ? '覆盖重建' : '创建账户' }}</button>
        </div>
      </template>
    </Modal>

    <Modal :open="dnsOpen" title="DNS 账户" width="720px" @close="dnsOpen = false">
      <div class="dns-list">
        <div v-for="account in certs.dnsAccounts" :key="account.id" class="dns-row">
          <div><b>{{ account.name }}</b><span>{{ account.zone }} · {{ account.accessKeyId }} · {{ account.enabled ? '启用' : '停用' }}</span></div>
          <div class="button-row">
            <button class="btn mini" @click="openDnsEdit(account)">编辑</button>
            <button class="btn mini danger" @click="deleteDns(account)">删除</button>
          </div>
        </div>
        <p v-if="!certs.dnsAccounts.length" class="muted">还没有 DNS 账户；ACME DNS-01 签发需要阿里云 RAM AccessKey。</p>
      </div>
      <div class="form-grid">
        <label class="form-field"><span>账户名称</span><input v-model="dnsName" placeholder="阿里云主账号" /></label>
        <label class="form-field"><span>DNS 区域</span><input v-model="dnsZone" placeholder="xinz.fun" /></label>
        <label class="form-field"><span>AccessKey ID</span><input v-model="dnsKeyId" autocomplete="off" /></label>
        <label class="form-field"><span>AccessKey Secret</span><SecretInput v-model="dnsSecret" /></label>
        <label class="check-field"><input type="checkbox" v-model="dnsEnabled" /> 启用该账户</label>
      </div>
      <p class="help-text">密钥使用 fnbox 本地密封存储；编辑账户时需要重新填写 Secret。</p>
      <div class="modal-actions">
        <button v-if="dnsEditing" class="btn ghost" @click="openDnsCreate">新建模式</button>
        <button class="btn ghost" @click="dnsOpen = false">关闭</button>
        <button class="btn primary" :disabled="dnsSaving" @click="saveDns">{{ dnsSaving ? '保存中…' : dnsEditing ? '更新账户' : '创建账户' }}</button>
      </div>
    </Modal>

    <Modal :open="editOpen" title="编辑证书备注" width="480px" @close="editOpen = false">
      <label class="form-field"><span>备注</span><textarea v-model="editNote" rows="4"></textarea></label>
      <label class="check-field"><input type="checkbox" v-model="editAutoRenew" :disabled="editRow?.source !== 'acme'" /> 启用 ACME 自动续签</label>
      <p v-if="editRow?.source !== 'acme'" class="help-text">仅 ACME 签发的证书支持自动续签。</p>
      <div class="modal-actions"><button class="btn ghost" @click="editOpen = false">取消</button><button class="btn primary" :disabled="editSaving" @click="saveEdit">保存</button></div>
    </Modal>

    <Modal :open="deleteOpen" title="删除证书" width="520px" @close="deleteOpen = false">
      <p>确认删除「{{ deleteRow?.subject || deleteRow?.domain }}」？<span v-if="deleteRow?.copies && deleteRow.copies > 1">将同步删除 {{ deleteRow.copies }} 份同指纹站点副本。</span>证书会从 fnbox 证书库和容器证书目录移入回收站。</p>
      <label class="check-field"><input type="checkbox" v-model="deleteForce" /> 强制删除仍被站点引用的证书（先确认站点已切换到其他证书）</label>
      <div class="modal-actions"><button class="btn ghost" @click="deleteOpen = false">取消</button><button class="btn danger" :disabled="deleteSaving" @click="confirmDelete">{{ deleteSaving ? '删除中…' : '确认删除' }}</button></div>
    </Modal>

    <Modal :open="applyOpen" :title="`应用证书到站点 · ${applyRow?.domain ?? ''}`" width="680px" @close="applyOpen = false">
      <div class="apply-list">
        <label v-for="site in sites.sites" :key="site.file" class="check-row">
          <input type="checkbox" :checked="applyFiles.has(site.file)" @change="toggleApply(site.file)" />
          <span><b>{{ site.domain }}</b><small>{{ site.file }} · {{ site.listen }}</small></span>
        </label>
        <p v-if="!sites.sites.length" class="muted">当前没有可应用的业务站点。</p>
      </div>
      <p class="help-text">会替换站点配置中的 ssl_certificate / ssl_certificate_key，并执行语法检查与重载。</p>
      <div class="modal-actions"><button class="btn ghost" @click="applyOpen = false">取消</button><button class="btn primary" :disabled="applySaving" @click="submitApply">{{ applySaving ? '应用中…' : '应用到选中站点' }}</button></div>
    </Modal>
  </section>
</template>

<style scoped>
.certs-page { display: grid; gap: 16px; }
.page-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 4px; font-size: 22px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 12px; }
.toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.stat-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; }
.stat-tile { border: 1px solid var(--line); background: var(--panel); border-radius: var(--radius); padding: 14px; display: grid; gap: 5px; box-shadow: var(--shadow); }
.stat-tile span { color: var(--muted); font-size: 12px; }
.stat-tile b { font-size: 23px; font-variant-numeric: tabular-nums; }
.stat-tile b.ok { color: var(--ok); }
.stat-tile b.warn { color: var(--warn); }
.stat-tile b.bad { color: var(--bad); }
.filter-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.search-input { flex: 1; min-width: 240px; border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 8px 11px; }
.filter-bar select { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 8px 10px; }
.adopt-card { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 35%, var(--line)); background: var(--accent-soft); }
.adopt-card.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 35%, var(--line)); background: var(--ok-soft); }
.adopt-card.bad { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.table-card { padding: 0; overflow: hidden; }
.table-scroll { overflow: auto; }
.cert-table { width: 100%; min-width: 1120px; border-collapse: collapse; font-size: 13px; }
.cert-table th { position: sticky; top: 0; z-index: 1; text-align: left; background: var(--panel-soft); color: var(--muted); font-weight: 700; padding: 10px 12px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.cert-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.cert-table tbody tr:hover { background: var(--panel-soft); }
.actions-col { width: 185px; }
.cert-domain { font-weight: 700; white-space: nowrap; }
.cert-san { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 11px; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.copy-badge { flex: 0 0 auto; padding: 1px 6px; border-radius: 999px; background: var(--accent-soft, rgba(59, 130, 246, 0.12)); color: var(--accent, #2563eb); font-size: 10px; font-weight: 700; white-space: nowrap; }
.issuer-cell, .sites-cell, .note-cell { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
.expire-cell { color: var(--muted); font-size: 11px; margin-top: 4px; white-space: nowrap; }




.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.span-2 { grid-column: span 2; }

.form-field input, .form-field select, .form-field textarea { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 9px 11px; color: var(--text); font-weight: 400; }
.check-field { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; }
.acme-status { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; padding: 11px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); font-size: 13px; font-weight: 650; }
.acme-status .state-pill { margin-right: 2px; }

.menu-list { display: grid; gap: 10px; }
.menu-list .btn { width: 100%; justify-content: flex-start; }
.dns-list { display: grid; gap: 9px; margin-bottom: 14px; }
.dns-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); }
.dns-row b, .dns-row span { display: block; }
.dns-row span { color: var(--muted); font-size: 12px; margin-top: 3px; }
.button-row { display: flex; gap: 8px; }
.apply-list { display: grid; gap: 8px; max-height: 360px; overflow: auto; margin-bottom: 12px; }
.check-row { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); cursor: pointer; }
.check-row small { display: block; color: var(--muted); margin-top: 3px; }
@media (max-width: 1200px) { .stat-grid { grid-template-columns: repeat(3, 1fr); } }
@media (max-width: 900px) {
  .stat-grid { grid-template-columns: repeat(2, 1fr); }
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; padding: 12px; }
  .cert-card { border: 1px solid var(--line); border-radius: var(--radius-sm); padding: 13px; background: var(--panel-soft); display: grid; gap: 10px; }
  .card-top { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
  .card-top b { display: block; }
  .card-top small { color: var(--muted); word-break: break-all; }
  .card-meta { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
  .form-grid { grid-template-columns: 1fr; }
  .span-2 { grid-column: span 1; }
  .dns-row { align-items: flex-start; flex-direction: column; }
}
</style>
