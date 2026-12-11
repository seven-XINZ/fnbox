<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Modal from '../components/Modal.vue';
import { useUiStore } from '../stores/ui';
import { listSshHosts, type SshHost } from '../api/ssh';
import { addFirewallRule, deleteFirewallRule, fetchFirewall, type FirewallBackend, type FirewallRule, type FirewallSnapshot } from '../api/firewall';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import FnosFirewallTab from './firewall/FnosFirewallTab.vue';
import IpBlockerTab from './firewall/IpBlockerTab.vue';
import DockerPortsTab from './firewall/DockerPortsTab.vue';
import PortForwardTab from './firewall/PortForwardTab.vue';

type FirewallTab = 'fnos' | 'blocker' | 'docker' | 'forward' | 'ssh';
const tab = ref<FirewallTab>('fnos');

const ui = useUiStore();
const router = useRouter();

const hosts = ref<SshHost[]>([]);
const hostId = ref('');
const snapshot = ref<FirewallSnapshot | null>(null);
const loading = ref(false);
const error = ref('');
const backend = ref<FirewallBackend>('ufw');
const action = ref<'allow' | 'deny'>('allow');
const port = ref<number | string>('');
const protocol = ref<'tcp' | 'udp'>('tcp');
const source = ref('');
const saving = ref(false);
const deletingId = ref('');
const rawModalOpen = ref(false);
const rawBackend = ref<FirewallBackend>('ufw');

const backendLabels: Record<FirewallBackend, string> = {
  ufw: 'UFW',
  iptables: 'iptables',
  nft: 'nftables',
  firewalld: 'firewalld'
};

const activeBackends = computed(() => snapshot.value?.backends.filter((item) => item.available) ?? []);
const visibleRules = computed(() => snapshot.value?.rules.filter((rule) => rule.backend === backend.value) ?? []);
const selectedHost = computed(() => hosts.value.find((host) => host.id === hostId.value));

function backendLabel(id: FirewallBackend): string {
  return backendLabels[id] ?? id;
}

async function loadHosts(): Promise<void> {
  try {
    hosts.value = await listSshHosts();
    if (!hostId.value && hosts.value.length) hostId.value = hosts.value[0]!.id;
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'SSH 主机加载失败';
  }
}

async function loadSnapshot(silent = false): Promise<void> {
  if (!hostId.value) return;
  if (!silent) loading.value = true;
  error.value = '';
  try {
    snapshot.value = await fetchFirewall(hostId.value);
    const preferred = snapshot.value.backends.find((item) => item.active) ?? snapshot.value.backends.find((item) => item.available);
    if (preferred) backend.value = preferred.id;
  } catch (e) {
    snapshot.value = null;
    error.value = e instanceof Error ? e.message : '防火墙状态读取失败';
  } finally {
    loading.value = false;
  }
}

function selectHost(): void {
  snapshot.value = null;
  void loadSnapshot();
}

function selectBackend(id: FirewallBackend): void {
  backend.value = id;
}

function openRaw(id: FirewallBackend): void {
  rawBackend.value = id;
  rawModalOpen.value = true;
}

async function submitRule(): Promise<void> {
  if (!hostId.value) return ui.toast('请先选择 SSH 主机', 'bad');
  const portNumber = Number(port.value);
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) return ui.toast('请输入 1-65535 的端口', 'bad');
  const sourceValue = source.value.trim();
  if (action.value === 'deny' && portNumber === 22 && !sourceValue) {
    return ui.toast('拒绝 22 端口且不限制来源会断开 SSH，请先填写来源 IP', 'bad');
  }
  const confirmed = await ui.confirmAction({
    title: `确认${action.value === 'allow' ? '放行' : '拒绝'} ${portNumber}/${protocol.value}？`,
    detail: `将通过 SSH 在主机「${selectedHost.value?.name ?? hostId.value}」的 ${backendLabel(backend.value)} 中写入规则。${action.value === 'deny' ? '拒绝规则可能立即中断现有连接。' : ''}`,
    tone: action.value === 'deny' ? 'danger' : 'warn',
    confirmLabel: '确认写入'
  });
  if (!confirmed) return;
  saving.value = true;
  try {
    await addFirewallRule({
      hostId: hostId.value,
      backend: backend.value,
      action: action.value,
      port: portNumber,
      protocol: protocol.value,
      source: sourceValue || undefined
    });
    ui.toast('防火墙规则已写入', 'ok');
    port.value = '';
    source.value = '';
    await loadSnapshot();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '规则写入失败', 'bad');
  } finally {
    saving.value = false;
  }
}

function deletePayload(rule: FirewallRule): Record<string, unknown> {
  if (rule.backend === 'ufw') return { ruleId: rule.id.replace('ufw-', '') };
  if (rule.backend === 'nft') return { ruleId: rule.id.replace('nft-', '') };
  if (rule.backend === 'iptables') return { spec: rule.raw.replace(/^-A INPUT\s+/, '') };
  return { port: rule.port, protocol: rule.protocol, source: rule.source, action: rule.action === 'allow' ? 'allow' : 'deny' };
}

async function removeRule(rule: FirewallRule): Promise<void> {
  const confirmed = await ui.confirmAction({
    title: '确认删除防火墙规则？',
    detail: rule.raw,
    tone: 'danger',
    confirmLabel: '确认删除'
  });
  if (!confirmed) return;
  deletingId.value = rule.id;
  try {
    await deleteFirewallRule({ hostId: hostId.value, backend: rule.backend, ...deletePayload(rule) });
    ui.toast('规则已删除', 'ok');
    await loadSnapshot();
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '规则删除失败', 'bad');
  } finally {
    deletingId.value = '';
  }
}

function goTerminal(): void {
  void router.push('/terminal');
}

useAutoRefresh(() => loadSnapshot(true), 15_000, { immediate: false, enabled: () => Boolean(hostId.value) });
onMounted(async () => {
  await loadHosts();
  if (hostId.value) await loadSnapshot();
});
</script>

<template>
  <section class="firewall-page">
    <nav class="firewall-tabs" aria-label="防火墙功能切换">
      <button :class="{ active: tab === 'fnos' }" @click="tab = 'fnos'">飞牛原生防火墙</button>
      <button :class="{ active: tab === 'blocker' }" @click="tab = 'blocker'">IP 防护 / 批量删除</button>
      <button :class="{ active: tab === 'docker' }" @click="tab = 'docker'">Docker 防护</button>
      <button :class="{ active: tab === 'forward' }" @click="tab = 'forward'">端口转发</button>
      <button :class="{ active: tab === 'ssh' }" @click="tab = 'ssh'">SSH 标准防火墙</button>
    </nav>

    <FnosFirewallTab v-show="tab === 'fnos'" />
    <IpBlockerTab v-show="tab === 'blocker'" />
    <DockerPortsTab v-show="tab === 'docker'" />
    <PortForwardTab v-show="tab === 'forward'" />

    <div v-show="tab === 'ssh'" class="ssh-firewall-tab">
    <div class="card page-toolbar">
      <div>
        <h1>宿主防火墙</h1>
        <p>通过用户显式配置的 root SSH 主机读取和维护 UFW、iptables、nftables、firewalld；所有写操作均经过管理员校验、CSRF、二次确认与审计。</p>
      </div>
      <div class="toolbar-actions">
        <select v-model="hostId" class="select" @change="selectHost">
          <option value="">选择 SSH 主机</option>
          <option v-for="host in hosts" :key="host.id" :value="host.id">{{ host.name }} · {{ host.username }}@{{ host.host }}:{{ host.port }}</option>
        </select>
        <button class="btn ghost" @click="goTerminal">管理 SSH 主机</button>
      </div>
    </div>

    <div v-if="!hosts.length" class="card empty-card">
      <h2>尚未配置 SSH 主机</h2>
      <p>宿主防火墙不会在 fnbox 本机越权执行。请先在终端页添加目标主机，建议使用 root 或具备 sudo 权限的账号，并完成主机指纹确认。</p>
      <button class="btn primary" @click="goTerminal">前往 SSH 终端</button>
    </div>

    <template v-else>
      <div v-if="error" class="card error-card">
        <b>防火墙状态读取失败</b>
        <p>{{ error }}</p>
        <p class="muted small">若提示指纹未确认，请先在终端页连接一次该主机并保存指纹；若提示权限不足，请使用 root SSH 或具备防火墙管理权限的账号。</p>
        <button class="btn primary" @click="loadSnapshot">重试</button>
      </div>

      <template v-else>
        <div class="stat-grid">
          <div class="card stat-card"><span>当前主机</span><b class="host-name">{{ snapshot?.host.name ?? selectedHost?.name ?? '—' }}</b></div>
          <div class="card stat-card"><span>SSH 身份</span><b>{{ snapshot?.isRoot ? 'root' : selectedHost?.username ?? '—' }}</b></div>
          <div class="card stat-card"><span>可用后端</span><b>{{ activeBackends.length }}</b></div>
          <div class="card stat-card"><span>解析规则</span><b>{{ snapshot?.rules.length ?? 0 }}</b></div>
        </div>

        <div class="backend-grid">
          <button v-for="item in snapshot?.backends ?? []" :key="item.id" class="card backend-card" :class="{ active: backend === item.id, disabled: !item.available }" :disabled="!item.available" @click="selectBackend(item.id)">
            <div class="backend-head"><b>{{ backendLabel(item.id) }}</b><span class="state-pill" :class="item.active ? 'ok' : 'muted'">{{ item.active ? '运行/可用' : item.available ? '已安装' : '未安装' }}</span></div>
            <span class="small muted">点击查看该后端规则</span>
          </button>
        </div>

        <div class="firewall-layout">
          <section class="card form-card">
            <h2>新增规则</h2>
            <div class="form-grid">
              <label class="form-field"><span>动作</span>
                <select v-model="action" class="select"><option value="allow">放行 allow</option><option value="deny">拒绝 deny</option></select>
              </label>
              <label class="form-field"><span>端口</span><input v-model="port" inputmode="numeric" placeholder="例如 80、443、22" /></label>
              <label class="form-field"><span>协议</span>
                <select v-model="protocol" class="select"><option value="tcp">TCP</option><option value="udp">UDP</option></select>
              </label>
              <label class="form-field span-2"><span>来源 IP / CIDR（留空为所有来源）</span><input v-model="source" placeholder="例如 192.168.3.0/24" /></label>
            </div>
            <div class="safety-note">
              <b>防锁死保护：</b>拒绝 22 端口且不限制来源会被后端拒绝；生产环境建议先放行管理来源，再调整 SSH 规则。
            </div>
            <button class="btn primary full" :disabled="saving || !hostId" @click="submitRule">{{ saving ? '写入中…' : '二次确认并写入' }}</button>
          </section>

          <section class="card rules-card">
            <div class="rules-head">
              <div>
                <h2>{{ backendLabel(backend) }} 规则</h2>
                <p class="muted small">仅展示已解析规则；原始规则集可在下方查看。</p>
              </div>
              <button class="btn mini" @click="openRaw(backend)">查看原始输出</button>
            </div>
            <div class="table-scroll desktop-table">
              <table class="data-table">
                <thead><tr><th>动作</th><th>来源</th><th>端口</th><th>协议</th><th>原始规则</th><th></th></tr></thead>
                <tbody>
                  <tr v-for="rule in visibleRules" :key="rule.id">
                    <td><span class="state-pill" :class="rule.action === 'allow' ? 'ok' : 'danger'">{{ rule.action === 'allow' ? '放行' : rule.action === 'deny' ? '拒绝' : '未知' }}</span></td>
                    <td>{{ rule.source || '所有来源' }}</td>
                    <td>{{ rule.port || '—' }}</td>
                    <td>{{ rule.protocol || '—' }}</td>
                    <td class="raw-cell mono">{{ rule.raw }}</td>
                    <td><button class="btn mini danger" :disabled="deletingId === rule.id" @click="removeRule(rule)">删除</button></td>
                  </tr>
                  <tr v-if="!visibleRules.length"><td colspan="6" class="empty-row">当前后端没有解析到规则，或该后端未启用。</td></tr>
                </tbody>
              </table>
            </div>
            <div class="mobile-cards">
              <article v-for="rule in visibleRules" :key="`m-${rule.id}`" class="mobile-item">
                <div class="mobile-head">
                  <span class="state-pill" :class="rule.action === 'allow' ? 'ok' : 'danger'">{{ rule.action === 'allow' ? '放行' : rule.action === 'deny' ? '拒绝' : '未知' }}</span>
                  <button class="btn mini danger" @click="removeRule(rule)">删除</button>
                </div>
                <div class="mobile-meta"><span>来源：{{ rule.source || '所有来源' }}</span><span>端口：{{ rule.port || '—' }}</span><span>协议：{{ rule.protocol || '—' }}</span></div>
                <p class="mono small muted">{{ rule.raw }}</p>
              </article>
              <div v-if="!visibleRules.length" class="empty-row">当前后端没有解析到规则。</div>
            </div>
          </section>
        </div>
      </template>
    </template>

    <Modal :open="rawModalOpen" :title="`${backendLabel(rawBackend)} 原始规则`" width="820px" @close="rawModalOpen = false">
      <pre class="raw-output">{{ snapshot?.raw[rawBackend] || '（无输出）' }}</pre>
      <div class="modal-actions"><button class="btn primary" @click="rawModalOpen = false">关闭</button></div>
    </Modal>
    </div>
  </section>
</template>

<style scoped>
.firewall-page { display: grid; gap: 16px; }
.firewall-tabs { display: flex; gap: 8px; padding: 6px; border: 1px solid var(--line); border-radius: 15px; background: var(--panel); overflow-x: auto; }
.firewall-tabs button { border: 0; background: transparent; color: var(--muted); font-weight: 800; font-size: 13px; padding: 10px 14px; border-radius: 11px; white-space: nowrap; cursor: pointer; transition: background .18s ease, color .18s ease, box-shadow .18s ease; }
.firewall-tabs button:hover { color: var(--text); background: var(--panel-soft); }
.firewall-tabs button.active { color: #fff; background: var(--accent); box-shadow: 0 8px 22px var(--accent-soft); }
.ssh-firewall-tab { display: grid; gap: 16px; }
.page-toolbar { display: flex; justify-content: space-between; gap: 16px; align-items: center; flex-wrap: wrap; }
.page-toolbar h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -.02em; }
.page-toolbar p { margin: 0; color: var(--muted); font-size: 13px; max-width: 760px; }
.toolbar-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.select { min-height: 38px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 0 12px; }
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: grid; gap: 8px; padding: 16px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 22px; letter-spacing: -.02em; }
.host-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.backend-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.backend-card { text-align: left; cursor: pointer; padding: 14px; display: grid; gap: 8px; border: 1px solid var(--line); transition: transform .18s ease, border-color .18s ease; }
.backend-card:hover:not(:disabled) { transform: translateY(-2px); border-color: var(--accent); }
.backend-card.active { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.backend-card.disabled { opacity: .55; cursor: not-allowed; }
.backend-head { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
.firewall-layout { display: grid; grid-template-columns: 360px minmax(0, 1fr); gap: 16px; align-items: start; }
.form-card, .rules-card { padding: 18px; }
.form-card h2, .rules-head h2 { margin: 0 0 12px; font-size: 17px; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.span-2 { grid-column: span 2; }
.form-field { display: grid; gap: 6px; font-size: 12px; font-weight: 750; color: var(--muted); }
.form-field input, .form-field select { width: 100%; min-height: 38px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 0 12px; box-sizing: border-box; }
.safety-note { margin: 12px 0; padding: 10px 12px; border-radius: 12px; background: rgba(245, 158, 11, .1); color: #b45309; font-size: 12px; line-height: 1.55; }
.full { width: 100%; }
.rules-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
.rules-head p { margin: 4px 0 0; }
.data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
.raw-cell { max-width: 420px; font-size: 12px; word-break: break-all; }
.state-pill { display: inline-flex; border-radius: 999px; padding: 3px 9px; font-size: 12px; font-weight: 750; white-space: nowrap; }
.state-pill.ok { color: #15803d; background: rgba(34, 197, 94, .13); }
.state-pill.danger { color: #b91c1c; background: rgba(239, 68, 68, .13); }
.state-pill.muted { color: var(--muted); background: var(--panel-soft); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.small { font-size: 12px; }
.muted { color: var(--muted); }
.empty-card, .error-card { padding: 24px; display: grid; gap: 10px; justify-items: start; }
.error-card p { margin: 0; color: var(--muted); }
.mobile-cards { display: none; }
.raw-output { max-height: 520px; overflow: auto; margin: 0; padding: 14px; border-radius: 12px; background: #0b1220; color: #dbeafe; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
@media (max-width: 980px) {
  .stat-grid, .backend-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .firewall-layout { grid-template-columns: 1fr; }
}
@media (max-width: 760px) {
  .desktop-table { display: none; }
  .mobile-cards { display: grid; gap: 10px; }
  .mobile-item { border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); display: grid; gap: 8px; }
  .mobile-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .mobile-meta { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
}
@media (max-width: 520px) {
  .stat-grid, .backend-grid, .form-grid { grid-template-columns: 1fr; }
  .span-2 { grid-column: span 1; }
}
</style>
