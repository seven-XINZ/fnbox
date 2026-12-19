<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Modal from '../../components/Modal.vue';
import { addFnosFirewallRule, fetchFnosFirewall, probeFnosSecurityViaSsh, setFnosFirewallEnabled, type FnosFirewallRule, type FnosFirewallSnapshot, type FnosSshProbeResult } from '../../api/fnos-firewall';
import { listSshHosts, type SshHost } from '../../api/ssh';
import { useUiStore } from '../../stores/ui';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const ui = useUiStore();
const snapshot = ref<FnosFirewallSnapshot | null>(null);
const loading = ref(false);
const error = ref('');
const selected = ref<FnosFirewallRule | null>(null);
const busy = ref('');
const sshHosts = ref<SshHost[]>([]);
const sshHostId = ref('');
const probeResult = ref<FnosSshProbeResult | null>(null);
const probing = ref(false);
const writeNotice = ref<{ tone: 'ok' | 'warn' | 'bad'; text: string } | null>(null);
const ruleForm = ref({
  direction: 1 as 0 | 1,
  protocol: 1 as 0 | 1 | 2 | 3 | 4,
  action: true,
  sourceType: 0 as 0 | 1 | 2,
  source: '',
  cidr: '',
  country: 'CN',
  ports: '',
  portFrom: '',
  portTo: '',
  memo: '',
  enable: true
});

const inbound = computed(() => snapshot.value?.rules.filter((r) => r.direction === 'inbound').length ?? 0);
const outbound = computed(() => snapshot.value?.rules.filter((r) => r.direction === 'outbound').length ?? 0);
const enabled = computed(() => snapshot.value?.rules.filter((r) => r.enabled).length ?? 0);

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    snapshot.value = await fetchFnosFirewall(sshHostId.value || undefined);
  } catch (e) {
    snapshot.value = null;
    error.value = e instanceof Error ? e.message : '飞牛原生防火墙读取失败';
  } finally {
    loading.value = false;
  }
}

function directionLabel(rule: FnosFirewallRule): string {
  if (rule.direction === 'inbound') return '入站';
  if (rule.direction === 'outbound') return '出站';
  return '方向未知';
}

function protocolLabel(rule: FnosFirewallRule): string {
  return rule.protocol === 'all' ? '全部协议' : rule.protocol.toUpperCase();
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

const firewallEnabled = computed(() => {
  const enable = snapshot.value?.profiles[0]?.enable;
  return enable === true || enable === 1 || enable === '1';
});
const readOnly = computed(() => snapshot.value?.readOnly === true && snapshot.value?.writable !== true);
const writeHostId = computed(() => snapshot.value?.writeHostId || sshHostId.value || undefined);
const sshFileChannel = computed(() => snapshot.value?.channel === 'ssh-file');

async function toggleFirewall(): Promise<void> {
  const next = !firewallEnabled.value;
  const confirmed = await ui.confirmAction({
    title: next ? '确认启用飞牛原生防火墙？' : '确认停用飞牛原生防火墙？',
    detail: sshFileChannel.value
      ? '将通过特权 SSH 受控写入 /usr/trim/etc/fw.conf：写前备份、原子替换、重启 security_service 并回读校验。请确认管理通道和允许局域网访问已保留。'
      : next
        ? '将通过飞牛官方接口启用当前 Profile；启用前会自动备份配置。请确认管理通道和允许局域网访问已保留。'
        : '停用后宿主防火墙将不再拦截入站/出站流量；操作前会自动备份配置。',
    tone: next ? 'warn' : 'danger',
    confirmLabel: next ? '确认启用' : '确认停用',
    impact: [
      `目标通道：${sshFileChannel.value ? '特权 SSH 文件通道' : '飞牛官方安全接口'}`,
      `操作：${next ? '启用当前防火墙 Profile' : '停用当前防火墙 Profile'}`,
      '服务端会在写入前校验 APPLY，写前备份，写入后重新读取快照并记录审计。',
      next ? '请确认 SSH、Web 管理和局域网访问来源已被允许。' : '停用后入站/出站拦截可能失效，请确认这是预期操作。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY'
  });
  if (!confirmed) return;
  busy.value = 'enable';
  writeNotice.value = null;
  try {
    const result = await setFnosFirewallEnabled(next, 'APPLY', writeHostId.value);
    if (result.readbackOk === false) {
      writeNotice.value = { tone: 'warn', text: result.readbackError || '写入已执行，但读回未匹配启用状态，请重新读取核对。' };
      ui.toast('防火墙状态已提交，但读回校验未通过', 'warn');
    } else {
      writeNotice.value = { tone: 'ok', text: `${next ? '启用' : '停用'}操作已完成并读回校验，备份：${result.backup || '官方通道备份'}` };
      ui.toast(next ? '飞牛防火墙已启用并读回' : '飞牛防火墙已停用并读回', 'ok');
    }
    await load(true);
  } catch (e) {
    const message = e instanceof Error ? e.message : '防火墙状态更新失败';
    writeNotice.value = { tone: 'bad', text: message };
    ui.toast(message, 'bad');
  } finally {
    busy.value = '';
  }
}

async function submitRule(): Promise<void> {
  const form = ruleForm.value;
  const ports = form.ports.split(/[\s,，;；]+/).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0);
  if (form.sourceType === 1 && !form.cidr.trim()) return ui.toast('请填写 CIDR 来源', 'bad');
  if (form.sourceType === 2 && !form.country.trim()) return ui.toast('请填写国家/地区代码', 'bad');
  const target = `${form.direction === 1 ? '入站' : '出站'} ${form.action ? '放行' : '拒绝'} 协议 ${form.protocol}`;
  const confirmed = await ui.confirmAction({
    title: '确认写入飞牛原生防火墙规则？',
    detail: `方向：${form.direction === 1 ? '入站' : '出站'}；动作：${form.action ? '放行' : '拒绝'}；协议：${form.protocol}。${sshFileChannel.value ? '将通过特权 SSH 写入 fw.conf 并重启 security_service；' : ''}写入前会备份当前 Profile。`,
    tone: form.action ? 'warn' : 'danger',
    confirmLabel: '确认写入',
    impact: [
      `规则：${target}`,
      `来源：${form.sourceType === 1 ? form.cidr.trim() : form.sourceType === 2 ? form.country.trim() : form.source.trim() || '全部来源'}`,
      `通道：${sshFileChannel.value ? '特权 SSH 文件通道，写前备份、原子替换并重启 security_service' : '飞牛官方安全接口，写前备份当前 Profile'}`,
      '服务端会在写入前校验 APPLY，写入后重新读取快照并记录审计。',
      form.action ? '放行规则会开放对应端口，请确认来源范围。' : '拒绝规则可能立即中断匹配流量，请确认管理通道不受影响。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY'
  });
  if (!confirmed) return;
  busy.value = 'rule';
  writeNotice.value = null;
  try {
    const result = await addFnosFirewallRule({
      direction: form.direction,
      protocol: form.protocol,
      action: form.action,
      sourceType: form.sourceType,
      source: form.source.trim(),
      cidr: form.cidr.trim(),
      country: form.country.trim(),
      ports,
      portFrom: form.portFrom === '' ? undefined : Number(form.portFrom),
      portTo: form.portTo === '' ? undefined : Number(form.portTo),
      memo: form.memo.trim(),
      enable: form.enable,
      confirm: 'APPLY'
    }, writeHostId.value);
    if (result.readbackOk === false) {
      writeNotice.value = { tone: 'warn', text: result.readbackError || '规则已提交，但读回未匹配，请重新读取核对。' };
      ui.toast('规则已提交，但读回校验未通过', 'warn');
    } else {
      writeNotice.value = { tone: 'ok', text: `规则写入成功并已读回校验，备份：${result.backup || '官方通道备份'}` };
      ui.toast('防火墙规则已写入并读回', 'ok');
    }
    form.ports = '';
    form.portFrom = '';
    form.portTo = '';
    form.memo = '';
    await load(true);
  } catch (e) {
    const message = e instanceof Error ? e.message : '规则写入失败';
    writeNotice.value = { tone: 'bad', text: message };
    ui.toast(message, 'bad');
  } finally {
    busy.value = '';
  }
}

async function loadSshHosts(): Promise<void> {
  try {
    sshHosts.value = await listSshHosts();
    if (!sshHostId.value && sshHosts.value.length) sshHostId.value = sshHosts.value[0]!.id;
  } catch {
    sshHosts.value = [];
  }
}

async function runSshProbe(): Promise<void> {
  if (!sshHostId.value) return ui.toast('请先选择特权 SSH 主机', 'bad');
  const confirmed = await ui.confirmAction({
    title: '探测特权 SSH 安全通道？',
    detail: '仅执行固定只读探测：身份、套接字权限、本地 CGI GET 路径和 fnos-cli 版本；不会提交黑名单删除或防火墙写入。',
    tone: 'warn',
    confirmLabel: '开始只读探测'
  });
  if (!confirmed) return;
  probing.value = true;
  probeResult.value = null;
  try {
    probeResult.value = await probeFnosSecurityViaSsh(sshHostId.value);
    ui.toast(probeResult.value.ok ? '特权通道探测完成' : '探测已完成，但远端命令退出码非 0', probeResult.value.ok ? 'ok' : 'warn');
  } catch (e) {
    ui.toast(e instanceof Error ? e.message : '特权 SSH 探测失败', 'bad');
  } finally {
    probing.value = false;
  }
}

useAutoRefresh(() => load(true), 15_000, { immediate: true });
onMounted(loadSshHosts);
</script>

<template>
  <div class="fnos-tab">
    <section class="card hero-card">
      <div>
        <h2>飞牛原生防火墙</h2>
        <p v-if="readOnly">当前官方安全接口未授权，且没有可用的 sudo/root SSH 主机；fnbox 仅通过 SSH 只读解析 /usr/trim/etc/fw.conf，不能写入或重启 security_service。</p>
        <p v-else-if="sshFileChannel">官方安全 scope 不可用时，fnbox 已切换到特权 SSH 文件通道：读取 /usr/trim/etc/fw.conf，写前备份、原子替换、重启 security_service 并回读校验；该通道仅使用用户显式配置的 sudo/root SSH 主机。</p>
        <p v-else>通过飞牛官方 fnos-cli / appcgi 接管 security_service；读取官方 Profile，启用停用与新增规则均走 appcgi.security.firewall.setting，写前自动备份，不直接改 /usr/trim/etc/fw.conf，避免 XDP、tc 与 OVS 网络冲突。</p>
      </div>
      <div class="hero-meta">
        <span class="state-pill" :class="readOnly ? 'warn' : sshFileChannel ? 'ok' : snapshot?.available ? 'ok' : 'muted'">{{ readOnly ? 'SSH 只读' : sshFileChannel ? '特权 SSH 可写' : snapshot?.available ? '官方接口' : '等待授权' }}</span>
        <span>{{ snapshot ? formatTime(snapshot.at) : '等待读取' }}</span>
      </div>
    </section>

    <div v-if="writeNotice" class="card write-notice" :class="writeNotice.tone" role="status">
      <b>{{ writeNotice.tone === 'ok' ? '读回校验通过' : writeNotice.tone === 'warn' ? '读回校验需人工核对' : '写操作失败' }}</b>
      <p>{{ writeNotice.text }}</p>
      <button class="btn mini" type="button" @click="writeNotice = null">关闭提示</button>
    </div>

    <div v-if="error" class="card error-card">
      <b>飞牛原生防火墙不可用</b>
      <p>{{ error }}</p>
      <p class="muted small">请确认 fnbox 已完成飞牛 T5 授权，且授权范围包含安全/防火墙接口；不要用手工改配置或重启 security_service 代替官方通道。</p>
    </div>

    <template v-else>
      <div class="stat-grid">
        <div class="card stat-card"><span>配置 Profile</span><b>{{ snapshot?.profiles.length ?? 0 }}</b></div>
        <div class="card stat-card"><span>解析规则</span><b>{{ snapshot?.rules.length ?? 0 }}</b></div>
        <div class="card stat-card"><span>入站 / 出站</span><b>{{ inbound }} / {{ outbound }}</b></div>
        <div class="card stat-card"><span>启用规则</span><b>{{ enabled }}</b></div>
      </div>

      <div v-if="snapshot?.errors.length" class="card warning-card">
        <b>{{ readOnly ? '只读接管说明' : '部分辅助接口读取失败' }}</b>
        <ul><li v-for="item in snapshot.errors" :key="item">{{ item }}</li></ul>
      </div>

      <section class="card ssh-probe-card">
        <div class="write-head">
          <div>
            <h3>特权 SSH 安全通道</h3>
            <p class="muted small">官方安全 scope 未授权时，可使用用户显式配置的 root/sudo SSH 主机做只读通道探测。探测脚本固定、无外部输入，不执行删除或防火墙写入；受控写入由下方特权 SSH 文件通道完成，写前备份并回读。</p>
          </div>
          <div class="ssh-probe-actions">
            <select v-model="sshHostId" class="select" aria-label="选择特权 SSH 主机">
              <option value="">选择 SSH 主机</option>
              <option v-for="host in sshHosts" :key="host.id" :value="host.id">{{ host.name }} · {{ host.username }}@{{ host.host }}:{{ host.port }}{{ host.privilegeMode === 'sudo' ? ' · sudo' : '' }}</option>
            </select>
            <button class="btn primary" :disabled="!sshHostId || probing" @click="runSshProbe">{{ probing ? '探测中…' : '只读探测' }}</button>
          </div>
        </div>
        <p v-if="!sshHosts.length" class="muted small">尚未配置 SSH 主机；可先到“SSH 标准防火墙”页新增 root 或 sudo 主机。</p>
        <pre v-if="probeResult" class="raw-output probe-output">{{ probeResult.stdout || probeResult.stderr || '无输出' }}</pre>
      </section>

      <section class="card write-card" :class="{ 'read-only-card': readOnly }">
        <div class="write-head">
          <div>
            <h3>受控写入</h3>
            <p class="muted small">{{ sshFileChannel ? '特权 SSH 文件通道：写前备份 fw.conf，原子替换后重启 security_service，并回读校验。' : '优先走飞牛官方 appcgi.security.firewall.setting；写入前自动备份当前 Profile。' }}</p>
          </div>
          <button class="btn" :class="firewallEnabled ? 'danger' : 'primary'" :disabled="readOnly || busy === 'enable'" :title="readOnly ? '当前没有可写特权 SSH 主机' : ''" @click="toggleFirewall">
            {{ readOnly ? '只读模式' : busy === 'enable' ? '提交中…' : firewallEnabled ? '停用防火墙' : '启用防火墙' }}
          </button>
        </div>
        <fieldset class="rule-form-grid" :disabled="readOnly">
          <label class="form-field"><span>方向</span>
            <select v-model.number="ruleForm.direction" class="select"><option :value="1">入站 Receive</option><option :value="0">出站 Transmit</option></select>
          </label>
          <label class="form-field"><span>协议</span>
            <select v-model.number="ruleForm.protocol" class="select"><option :value="1">TCP</option><option :value="2">UDP</option><option :value="0">全部</option><option :value="3">ICMP</option><option :value="4">IGMP</option></select>
          </label>
          <label class="form-field"><span>动作</span>
            <select v-model="ruleForm.action" class="select"><option :value="true">放行 allow</option><option :value="false">拒绝 deny</option></select>
          </label>
          <label class="form-field"><span>来源类型</span>
            <select v-model.number="ruleForm.sourceType" class="select"><option :value="0">单 IP / 全部</option><option :value="1">CIDR</option><option :value="2">国家/地区</option></select>
          </label>
          <label v-if="ruleForm.sourceType === 0" class="form-field"><span>来源 IP（留空为全部）</span><input v-model="ruleForm.source" class="input" placeholder="例如 203.0.113.10" /></label>
          <label v-else-if="ruleForm.sourceType === 1" class="form-field"><span>CIDR</span><input v-model="ruleForm.cidr" class="input" placeholder="例如 192.168.3.0/24" /></label>
          <label v-else class="form-field"><span>国家/地区代码</span><input v-model="ruleForm.country" class="input" placeholder="CN 或 !CN" /></label>
          <label class="form-field"><span>端口列表（逗号分隔）</span><input v-model="ruleForm.ports" class="input" placeholder="例如 80,443" /></label>
          <label class="form-field"><span>端口范围起</span><input v-model="ruleForm.portFrom" type="number" min="1" max="65535" class="input" placeholder="可选" /></label>
          <label class="form-field"><span>端口范围止</span><input v-model="ruleForm.portTo" type="number" min="1" max="65535" class="input" placeholder="可选" /></label>
          <label class="form-field span-2"><span>备注</span><input v-model="ruleForm.memo" class="input" maxlength="200" placeholder="可选" /></label>
          <label class="check-field"><input v-model="ruleForm.enable" type="checkbox" /> 写入后立即启用</label>
        </fieldset>
        <div class="write-actions">
          <button class="btn primary" :disabled="readOnly || busy === 'rule'" :title="readOnly ? '当前没有可写特权 SSH 主机' : ''" @click="submitRule">{{ readOnly ? '需要特权 SSH 或官方授权' : busy === 'rule' ? '写入中…' : '二次确认并写入规则' }}</button>
        </div>
      </section>

      <section class="card rules-card">
        <div class="rules-head">
          <div>
            <h3>原生规则</h3>
            <p class="muted small">字段以飞牛官方返回为准；原始 JSON 可在详情中核对。</p>
          </div>
          <span class="muted small">{{ snapshot?.source }}</span>
        </div>

        <div class="table-scroll desktop-table">
          <table class="data-table">
            <thead><tr><th>状态</th><th>方向</th><th>动作</th><th>协议</th><th>端口</th><th>来源</th><th>优先级</th><th>备注</th><th></th></tr></thead>
            <tbody>
              <tr v-for="rule in snapshot?.rules ?? []" :key="rule.id">
                <td><span class="state-pill" :class="rule.enabled ? 'ok' : 'muted'">{{ rule.enabled ? '启用' : '停用' }}</span></td>
                <td>{{ directionLabel(rule) }}</td>
                <td><span class="state-pill" :class="rule.action === 'allow' ? 'ok' : rule.action === 'deny' ? 'danger' : 'muted'">{{ rule.action === 'allow' ? '放行' : rule.action === 'deny' ? '拒绝' : '未知' }}</span></td>
                <td>{{ protocolLabel(rule) }}</td>
                <td class="mono">{{ rule.ports.text }}</td>
                <td>{{ rule.source.text }}</td>
                <td>{{ rule.priority }}</td>
                <td class="memo">{{ rule.memo || '—' }}</td>
                <td><button class="btn mini" @click="selected = rule">详情</button></td>
              </tr>
              <tr v-if="!snapshot?.rules.length"><td colspan="9" class="empty-row">未解析到原生规则；若飞牛页面有规则，请检查 T5 返回结构或授权范围。</td></tr>
            </tbody>
          </table>
        </div>

        <div class="mobile-cards">
          <article v-for="rule in snapshot?.rules ?? []" :key="`m-${rule.id}`" class="mobile-item">
            <div class="mobile-head">
              <span class="state-pill" :class="rule.action === 'allow' ? 'ok' : 'danger'">{{ rule.action === 'allow' ? '放行' : '拒绝' }}</span>
              <button class="btn mini" @click="selected = rule">详情</button>
            </div>
            <div class="mobile-meta">
              <span>{{ directionLabel(rule) }} · {{ protocolLabel(rule) }}</span>
              <span>端口：{{ rule.ports.text }}</span>
              <span>来源：{{ rule.source.text }}</span>
              <span>优先级：{{ rule.priority }}</span>
            </div>
            <p class="small muted">{{ rule.memo || '无备注' }}</p>
          </article>
        </div>
      </section>
    </template>

    <Modal :open="Boolean(selected)" title="飞牛防火墙规则详情" width="760px" @close="selected = null">
      <pre class="raw-output">{{ selected ? JSON.stringify(selected.raw, null, 2) : '' }}</pre>
      <div class="modal-actions"><button class="btn primary" @click="selected = null">关闭</button></div>
    </Modal>
  </div>
</template>

<style scoped>
.fnos-tab { display: grid; gap: 16px; }
.hero-card { padding: 18px; display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.hero-card h2 { margin: 0 0 7px; font-size: 20px; }
.hero-card p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.6; max-width: 780px; }
.hero-meta { display: flex; gap: 10px; align-items: center; color: var(--muted); font-size: 12px; }
.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { padding: 16px; display: grid; gap: 8px; }
.stat-card span { color: var(--muted); font-size: 12px; font-weight: 700; }
.stat-card b { font-size: 22px; }
.error-card, .warning-card { padding: 18px; display: grid; gap: 8px; }
.error-card p, .warning-card p, .warning-card ul { margin: 0; color: var(--muted); font-size: 13px; }
.write-notice { display: grid; gap: 6px; padding: 14px 16px; border-left: 4px solid var(--accent); }
.write-notice.ok { border-left-color: #16a34a; background: rgba(22, 163, 74, .08); }
.write-notice.warn { border-left-color: #d97706; background: rgba(217, 119, 6, .09); }
.write-notice.bad { border-left-color: #dc2626; background: rgba(220, 38, 38, .08); }
.write-notice p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
.write-notice button { justify-self: start; }
.warning-card ul { padding-left: 20px; }
.write-card { padding: 18px; display: grid; gap: 14px; }
.ssh-probe-card { padding: 18px; display: grid; gap: 12px; }
.ssh-probe-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.ssh-probe-actions .select { min-width: 260px; }
.probe-output { max-height: 360px; }
.read-only-card { opacity: .78; }
.write-head { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.write-head h3 { margin: 0 0 5px; font-size: 17px; }
.write-head p { margin: 0; max-width: 760px; line-height: 1.55; }
.rule-form-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 0; padding: 0; border: 0; min-width: 0; }
.rule-form-grid:disabled { opacity: .62; }
.form-field { gap: 6px; font-weight: 700; }
.form-field.span-2 { grid-column: span 2; }
.input, .select { min-height: 38px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 0 12px; box-sizing: border-box; }
.check-field { display: inline-flex; gap: 8px; align-items: center; color: var(--muted); font-size: 12px; }
.write-actions { display: flex; justify-content: flex-end; }
.rules-card { padding: 18px; }
.rules-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
.rules-head h3 { margin: 0 0 4px; font-size: 17px; }

.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
.memo { max-width: 220px; color: var(--muted); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }


.raw-output { max-height: 520px; overflow: auto; margin: 0; padding: 14px; border-radius: 12px; background: #0b1220; color: #dbeafe; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }

@media (max-width: 980px) { .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) { .desktop-table { display: none; } .mobile-cards { display: grid; gap: 10px; } .mobile-item { border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); } .mobile-meta { display: grid; gap: 4px; } }
@media (max-width: 980px) { .rule-form-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .form-field.span-2 { grid-column: span 2; } }
@media (max-width: 520px) { .stat-grid { grid-template-columns: 1fr; } .rule-form-grid { grid-template-columns: 1fr; } .form-field.span-2 { grid-column: span 1; } }
</style>
