<script setup lang="ts">
import { computed, ref } from 'vue';
import { useUiStore } from '../../stores/ui';
import {
  addFnosAllowIps,
  addFnosDenyIps,
  deleteFnosAllowIps,
  deleteFnosDenyIps,
  fetchFnosIpBlocker,
  saveFnosAutoBlockRule,
  type FnosIpBlockerEntry,
  type FnosIpBlockerSnapshot
} from '../../api/fnos-firewall';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const ui = useUiStore();
const snapshot = ref<FnosIpBlockerSnapshot | null>(null);
const loading = ref(false);
const error = ref('');
const q = ref('');
const denySelected = ref<Set<string>>(new Set());
const allowSelected = ref<Set<string>>(new Set());
const busy = ref('');
const writeNotice = ref<{ tone: 'ok' | 'warn' | 'bad'; text: string } | null>(null);

const denyInput = ref('');
const allowInput = ref('');
const banPeriod = ref(0);
const failedCount = ref(5);
const loginMinutes = ref(5);
const autoBanPeriod = ref(2);

// 飞牛官方 Uo 枚举：0 永久、1 小时、2 天、3 七天、4 三十天。
const durationOptions = [
  { label: '永久', value: 0 },
  { label: '1 小时', value: 1 },
  { label: '1 天', value: 2 },
  { label: '7 天', value: 3 },
  { label: '30 天', value: 4 }
];

const filteredDeny = computed(() => filterEntries(snapshot.value?.deny ?? []));
const filteredAllow = computed(() => filterEntries(snapshot.value?.allow ?? []));
const allDenySelected = computed(() => filteredDeny.value.length > 0 && filteredDeny.value.every((item) => denySelected.value.has(item.ip)));
const allAllowSelected = computed(() => filteredAllow.value.length > 0 && filteredAllow.value.every((item) => allowSelected.value.has(item.ip)));

function filterEntries(entries: FnosIpBlockerEntry[]): FnosIpBlockerEntry[] {
  const keyword = q.value.trim().toLowerCase();
  if (!keyword) return entries;
  return entries.filter((item) => item.ip.toLowerCase().includes(keyword));
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    snapshot.value = await fetchFnosIpBlocker();
    if (snapshot.value.autoRule) {
      failedCount.value = Number(snapshot.value.autoRule.failedCount ?? 5);
      loginMinutes.value = Number(snapshot.value.autoRule.time ?? 5);
      autoBanPeriod.value = Number(snapshot.value.autoRule.banPeriod ?? 2);
    }
  } catch (e) {
    snapshot.value = null;
    error.value = e instanceof Error ? e.message : '飞牛 IP 防护读取失败';
  } finally {
    loading.value = false;
  }
}

function toggleSet(target: typeof denySelected, ip: string): void {
  const next = new Set(target.value);
  if (next.has(ip)) next.delete(ip); else next.add(ip);
  target.value = next;
}

function toggleAll(target: typeof denySelected, entries: FnosIpBlockerEntry[]): void {
  const next = new Set(target.value);
  const all = entries.every((item) => next.has(item.ip));
  if (all) entries.forEach((item) => next.delete(item.ip));
  else entries.forEach((item) => next.add(item.ip));
  target.value = next;
}

function parseIps(text: string): string[] {
  return [...new Set(text.split(/[\s,;，；]+/).map((x) => x.trim()).filter(Boolean))];
}

function formatTime(value: string | number | undefined): string {
  if (value === undefined || value === '') return '—';
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    const ms = numeric > 1e12 ? numeric : numeric * 1000;
    const date = new Date(ms);
    if (!Number.isNaN(date.getTime())) return date.toLocaleString('zh-CN', { hour12: false });
  }
  return String(value);
}

async function batchDeleteDeny(): Promise<void> {
  const ips = [...denySelected.value];
  if (!ips.length) return ui.toast('请先勾选要删除的黑名单 IP', 'bad');
  const confirmed = await ui.confirmAction({
    title: `确认批量删除 ${ips.length} 个黑名单 IP？`,
    detail: `${ips.slice(0, 10).join('、')}${ips.length > 10 ? ` 等 ${ips.length} 个` : ''}。删除后飞牛防护将立即放行这些来源。`,
    tone: 'danger',
    confirmLabel: '确认批量删除',
    impact: [
      `目标：删除 ${ips.length} 个黑名单 IP`,
      `示例：${ips.slice(0, 5).join('、')}${ips.length > 5 ? ' 等' : ''}`,
      '服务端会校验 APPLY，写入后重新读取 IP 防护快照并记录审计。',
      '删除后这些来源将不再被该黑名单拦截，请确认不会误放管理来源。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY'
  });
  if (!confirmed) return;
  busy.value = 'deny-delete';
  writeNotice.value = null;
  try {
    const result = await deleteFnosDenyIps(ips, undefined, 'APPLY');
    const message = `批量删除完成：成功 ${result.succeeded}，失败 ${result.failed}`;
    if (result.readbackOk === false) {
      writeNotice.value = { tone: 'warn', text: `${message}；读回未完全匹配：${result.readbackError || '请重新读取核对。'}` };
      ui.toast('批量删除已提交，但读回校验未通过', 'warn');
    } else {
      writeNotice.value = { tone: 'ok', text: `${message}，并已读回校验。` };
      ui.toast(message, result.failed ? 'warn' : 'ok');
    }
    denySelected.value = new Set();
    await load(true);
  } catch (e) {
    const message = e instanceof Error ? e.message : '批量删除失败';
    writeNotice.value = { tone: 'bad', text: message };
    ui.toast(message, 'bad');
  } finally {
    busy.value = '';
  }
}

async function batchDeleteAllow(): Promise<void> {
  const ips = [...allowSelected.value];
  if (!ips.length) return ui.toast('请先勾选要删除的白名单 IP', 'bad');
  const confirmed = await ui.confirmAction({
    title: `确认批量删除 ${ips.length} 个白名单 IP？`,
    detail: `${ips.slice(0, 10).join('、')}${ips.length > 10 ? ` 等 ${ips.length} 个` : ''}。`,
    tone: 'danger',
    confirmLabel: '确认删除',
    impact: [
      `目标：删除 ${ips.length} 个白名单 IP`,
      `示例：${ips.slice(0, 5).join('、')}${ips.length > 5 ? ' 等' : ''}`,
      '服务端会校验 APPLY，写入后重新读取 IP 防护快照并记录审计。',
      '删除后这些来源可能重新进入自动封禁范围，请确认仍需保留访问。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY'
  });
  if (!confirmed) return;
  busy.value = 'allow-delete';
  writeNotice.value = null;
  try {
    const result = await deleteFnosAllowIps(ips, undefined, 'APPLY');
    const message = `白名单删除完成：成功 ${result.succeeded}，失败 ${result.failed}`;
    if (result.readbackOk === false) {
      writeNotice.value = { tone: 'warn', text: `${message}；读回未完全匹配：${result.readbackError || '请重新读取核对。'}` };
      ui.toast('白名单删除已提交，但读回校验未通过', 'warn');
    } else {
      writeNotice.value = { tone: 'ok', text: `${message}，并已读回校验。` };
      ui.toast(message, result.failed ? 'warn' : 'ok');
    }
    allowSelected.value = new Set();
    await load(true);
  } catch (e) {
    const message = e instanceof Error ? e.message : '白名单删除失败';
    writeNotice.value = { tone: 'bad', text: message };
    ui.toast(message, 'bad');
  } finally {
    busy.value = '';
  }
}

async function addDeny(): Promise<void> {
  const ips = parseIps(denyInput.value);
  if (!ips.length) return ui.toast('请输入至少一个 IP', 'bad');
  if (ips.length > 100) return ui.toast('飞牛官方单次最多 100 个 IP', 'bad');
  const durationLabel = durationOptions.find((x) => x.value === banPeriod.value)?.label ?? String(banPeriod.value);
  const confirmed = await ui.confirmAction({
    title: `确认封禁 ${ips.length} 个 IP？`,
    detail: `封禁时长：${durationLabel}。`,
    tone: 'warn',
    confirmLabel: '确认封禁',
    impact: [
      `目标：封禁 ${ips.length} 个 IP/CIDR`,
      `时长：${durationLabel}`,
      `示例：${ips.slice(0, 5).join('、')}${ips.length > 5 ? ' 等' : ''}`,
      '服务端会校验 APPLY，写入后重新读取黑名单快照并记录审计。',
      '封禁可能立即中断这些来源的访问，请确认未包含当前管理地址。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY'
  });
  if (!confirmed) return;
  busy.value = 'deny-add';
  writeNotice.value = null;
  try {
    const result = await addFnosDenyIps(ips, banPeriod.value, undefined, 'APPLY');
    const message = `封禁提交完成：成功 ${result.succeeded}，失败 ${result.failed}`;
    if (result.readbackOk === false) {
      writeNotice.value = { tone: 'warn', text: `${message}；读回未完全匹配：${result.readbackError || '请重新读取核对。'}` };
      ui.toast('封禁已提交，但读回校验未通过', 'warn');
    } else {
      writeNotice.value = { tone: 'ok', text: `${message}，并已读回校验。` };
      ui.toast(message, result.failed ? 'warn' : 'ok');
    }
    denyInput.value = '';
    await load(true);
  } catch (e) {
    const message = e instanceof Error ? e.message : '封禁失败';
    writeNotice.value = { tone: 'bad', text: message };
    ui.toast(message, 'bad');
  } finally {
    busy.value = '';
  }
}

async function addAllow(): Promise<void> {
  const ips = parseIps(allowInput.value);
  if (!ips.length) return ui.toast('请输入至少一个 IP', 'bad');
  if (ips.length > 100) return ui.toast('飞牛官方单次最多 100 个 IP', 'bad');
  const confirmed = await ui.confirmAction({
    title: `确认加入 ${ips.length} 个白名单 IP？`,
    detail: '白名单来源将跳过自动封禁。',
    tone: 'warn',
    confirmLabel: '确认加入',
    impact: [
      `目标：加入 ${ips.length} 个白名单 IP/CIDR`,
      `示例：${ips.slice(0, 5).join('、')}${ips.length > 5 ? ' 等' : ''}`,
      '服务端会校验 APPLY，写入后重新读取白名单快照并记录审计。',
      '白名单来源会跳过自动封禁，请确认来源可信。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY'
  });
  if (!confirmed) return;
  busy.value = 'allow-add';
  writeNotice.value = null;
  try {
    const result = await addFnosAllowIps(ips, undefined, 'APPLY');
    const message = `白名单提交完成：成功 ${result.succeeded}，失败 ${result.failed}`;
    if (result.readbackOk === false) {
      writeNotice.value = { tone: 'warn', text: `${message}；读回未完全匹配：${result.readbackError || '请重新读取核对。'}` };
      ui.toast('白名单已提交，但读回校验未通过', 'warn');
    } else {
      writeNotice.value = { tone: 'ok', text: `${message}，并已读回校验。` };
      ui.toast(message, result.failed ? 'warn' : 'ok');
    }
    allowInput.value = '';
    await load(true);
  } catch (e) {
    const message = e instanceof Error ? e.message : '白名单添加失败';
    writeNotice.value = { tone: 'bad', text: message };
    ui.toast(message, 'bad');
  } finally {
    busy.value = '';
  }
}

const autoEnabled = computed(() => {
  const value = snapshot.value?.autoRule?.enable;
  return value === true || value === 1 || value === '1';
});

async function saveAutoRule(): Promise<void> {
  if (failedCount.value < 1 || failedCount.value > 99) return ui.toast('失败次数需在 1-99 之间', 'bad');
  if (loginMinutes.value < 1 || loginMinutes.value > 99) return ui.toast('统计时间需在 1-99 分钟之间', 'bad');
  const durationLabel = durationOptions.find((x) => x.value === autoBanPeriod.value)?.label ?? String(autoBanPeriod.value);
  const confirmed = await ui.confirmAction({
    title: '确认保存自动封禁规则？',
    detail: `统计 ${loginMinutes.value} 分钟内失败 ${failedCount.value} 次后封禁，时长：${durationLabel}。`,
    tone: 'warn',
    confirmLabel: '确认保存',
    impact: [
      `统计窗口：${loginMinutes.value} 分钟`,
      `失败阈值：${failedCount.value} 次`,
      `封禁时长：${durationLabel}`,
      '服务端会校验 APPLY，保存后重新读取自动规则并记录审计。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY'
  });
  if (!confirmed) return;
  busy.value = 'auto-rule';
  writeNotice.value = null;
  try {
    const result = await saveFnosAutoBlockRule({
      time: loginMinutes.value,
      failedCount: failedCount.value,
      banPeriod: autoBanPeriod.value,
      confirm: 'APPLY'
    });
    if (result.readbackOk === false) {
      writeNotice.value = { tone: 'warn', text: result.readbackError || '规则已保存，但读回未匹配，请重新读取核对。' };
      ui.toast('自动封禁规则已提交，但读回校验未通过', 'warn');
    } else {
      writeNotice.value = { tone: 'ok', text: '自动封禁规则已保存并读回校验。' };
      ui.toast('自动封禁规则已保存并读回', 'ok');
    }
    await load(true);
  } catch (e) {
    const message = e instanceof Error ? e.message : '自动封禁规则保存失败';
    writeNotice.value = { tone: 'bad', text: message };
    ui.toast(message, 'bad');
  } finally {
    busy.value = '';
  }
}

async function toggleAutoRule(): Promise<void> {
  const next = !autoEnabled.value;
  const confirmed = await ui.confirmAction({
    title: next ? '确认启用自动封禁？' : '确认停用自动封禁？',
    detail: next ? '连续登录失败达到阈值后，飞牛将按规则自动封禁来源 IP。' : '停用后飞牛不会再按失败次数自动封禁 IP，已有黑名单不会被删除。',
    tone: next ? 'warn' : 'danger',
    confirmLabel: next ? '确认启用' : '确认停用',
    impact: [
      `操作：${next ? '启用自动封禁' : '停用自动封禁'}`,
      next ? '达到失败阈值后，飞牛将自动封禁来源 IP。' : '已有黑名单不会被删除，仅停止后续自动封禁。',
      '服务端会校验 APPLY，写入后重新读取自动规则并记录审计。'
    ],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY'
  });
  if (!confirmed) return;
  busy.value = 'auto-enable';
  writeNotice.value = null;
  try {
    const result = await saveFnosAutoBlockRule({ enable: next, confirm: 'APPLY' });
    if (result.readbackOk === false) {
      writeNotice.value = { tone: 'warn', text: result.readbackError || '开关已提交，但读回未匹配，请重新读取核对。' };
      ui.toast('自动封禁开关已提交，但读回校验未通过', 'warn');
    } else {
      writeNotice.value = { tone: 'ok', text: `自动封禁已${next ? '启用' : '停用'}并读回校验。` };
      ui.toast(next ? '自动封禁已启用并读回' : '自动封禁已停用并读回', 'ok');
    }
    await load(true);
  } catch (e) {
    const message = e instanceof Error ? e.message : '自动封禁开关更新失败';
    writeNotice.value = { tone: 'bad', text: message };
    ui.toast(message, 'bad');
  } finally {
    busy.value = '';
  }
}

useAutoRefresh(() => load(true), 15_000, { immediate: true });
</script>

<template>
  <div class="blocker-tab">
    <section class="card hero-card">
      <div>
        <h2>飞牛 IP 防护</h2>
        <p>优先对接飞牛 appcgi.ipblocker；官方安全接口不可用时，自动切换到已授权的特权 SSH 文件通道。批量删除只处理勾选 IP，未选择时不会提交空数组，避免误删全部黑名单。</p>
      </div>
      <div class="hero-stats">
        <span class="stat-pill danger">黑名单 {{ snapshot?.deny.length ?? 0 }}</span>
        <span class="stat-pill ok">白名单 {{ snapshot?.allow.length ?? 0 }}</span>
      </div>
    </section>

    <div v-if="writeNotice" class="card write-notice" :class="writeNotice.tone" role="status">
      <b>{{ writeNotice.tone === 'ok' ? '读回校验通过' : writeNotice.tone === 'warn' ? '读回校验需人工核对' : '写操作失败' }}</b>
      <p>{{ writeNotice.text }}</p>
      <button class="btn mini" type="button" @click="writeNotice = null">关闭提示</button>
    </div>

    <section v-if="snapshot" class="card source-card">
      <span class="state-pill" :class="snapshot.writable ? 'ok' : 'danger'">{{ snapshot.writable ? '可写接管' : '只读快照' }}</span>
      <div>
        <b>{{ snapshot.source }}</b>
        <p class="muted small">写入前自动备份到 NAS 的 fnbox/firewall-backups/ipblocker，写入后重启 ipblocker 并回读校验；特权 SSH 仅使用已配置的 sudo/root 主机。</p>
      </div>
    </section>

    <div v-if="snapshot?.errors?.length" class="card warning-card">
      <b>通道提示</b>
      <p v-for="(item, index) in snapshot.errors" :key="index">{{ item }}</p>
    </div>

    <div v-if="error" class="card error-card"><b>IP 防护读取失败</b><p>{{ error }}</p></div>

    <div class="action-grid">
      <section class="card form-card">
        <h3>加入黑名单</h3>
        <textarea v-model="denyInput" rows="4" placeholder="多个 IP 用空格、逗号或换行分隔，例如 203.0.113.10 198.51.100.2"></textarea>
        <label class="form-field"><span>封禁时长</span>
          <select v-model.number="banPeriod" class="select"><option v-for="item in durationOptions" :key="item.value" :value="item.value">{{ item.label }}</option></select>
        </label>
        <button class="btn primary full" :disabled="busy === 'deny-add'" @click="addDeny">{{ busy === 'deny-add' ? '提交中…' : '二次确认并封禁' }}</button>
      </section>

      <section class="card form-card">
        <h3>加入白名单</h3>
        <textarea v-model="allowInput" rows="4" placeholder="多个可信 IP 用空格、逗号或换行分隔"></textarea>
        <p class="muted small">白名单用于管理地址、内网运维和已知可信来源，加入前请确认来源。</p>
        <button class="btn primary full" :disabled="busy === 'allow-add'" @click="addAllow">{{ busy === 'allow-add' ? '提交中…' : '二次确认并加入' }}</button>
      </section>

      <section class="card form-card">
        <div class="auto-head">
          <h3>自动封禁规则</h3>
          <button class="btn" :class="autoEnabled ? 'danger' : 'primary'" :disabled="busy === 'auto-enable'" @click="toggleAutoRule">
            {{ busy === 'auto-enable' ? '提交中…' : autoEnabled ? '停用自动封禁' : '启用自动封禁' }}
          </button>
        </div>
        <div class="form-grid">
          <label class="form-field"><span>统计分钟</span><input v-model.number="loginMinutes" type="number" min="1" max="99" /></label>
          <label class="form-field"><span>失败次数</span><input v-model.number="failedCount" type="number" min="1" max="99" /></label>
          <label class="form-field span-2"><span>自动封禁时长</span>
            <select v-model.number="autoBanPeriod" class="select"><option v-for="item in durationOptions" :key="item.value" :value="item.value">{{ item.label }}</option></select>
          </label>
        </div>
        <button class="btn primary full" :disabled="busy === 'auto-rule'" @click="saveAutoRule">{{ busy === 'auto-rule' ? '保存中…' : '保存自动封禁规则' }}</button>
      </section>
    </div>

    <section class="card list-card">
      <div class="list-head">
        <div>
          <h3>黑名单 IP</h3>
          <p class="muted small">勾选后可批量删除；官方接口按每批最多 100 个提交。</p>
        </div>
        <div class="list-actions">
          <input v-model="q" class="input" placeholder="搜索 IP" />
          <button class="btn danger" :disabled="!denySelected.size || busy === 'deny-delete'" @click="batchDeleteDeny">批量删除（{{ denySelected.size }}）</button>
        </div>
      </div>
      <div class="table-scroll desktop-table">
        <table class="data-table">
          <thead><tr><th class="check-col"><input type="checkbox" :checked="allDenySelected" @change="toggleAll(denySelected, filteredDeny)" /></th><th>IP</th><th>封禁开始</th><th>到期时间</th><th>状态</th></tr></thead>
          <tbody>
            <tr v-for="entry in filteredDeny" :key="entry.ip" :class="{ selected: denySelected.has(entry.ip) }">
              <td><input type="checkbox" :checked="denySelected.has(entry.ip)" @change="toggleSet(denySelected, entry.ip)" /></td>
              <td class="mono"><b>{{ entry.ip }}</b></td>
              <td>{{ formatTime(entry.banBegin) }}</td>
              <td>{{ formatTime(entry.banEnd) }}</td>
              <td><span class="state-pill danger">封禁中</span></td>
            </tr>
            <tr v-if="!filteredDeny.length"><td colspan="5" class="empty-row">没有黑名单记录</td></tr>
          </tbody>
        </table>
      </div>
      <div class="mobile-cards">
        <article v-for="entry in filteredDeny" :key="`m-${entry.ip}`" class="mobile-item" :class="{ selected: denySelected.has(entry.ip) }">
          <label class="mobile-check"><input type="checkbox" :checked="denySelected.has(entry.ip)" @change="toggleSet(denySelected, entry.ip)" /><b class="mono">{{ entry.ip }}</b></label>
          <div class="mobile-meta"><span>开始：{{ formatTime(entry.banBegin) }}</span><span>到期：{{ formatTime(entry.banEnd) }}</span></div>
        </article>
      </div>
    </section>

    <section class="card list-card">
      <div class="list-head">
        <div>
          <h3>白名单 IP</h3>
          <p class="muted small">白名单不会被自动封禁；批量删除同样需要勾选。</p>
        </div>
        <div class="list-actions">
          <button class="btn danger" :disabled="!allowSelected.size || busy === 'allow-delete'" @click="batchDeleteAllow">批量删除（{{ allowSelected.size }}）</button>
        </div>
      </div>
      <div class="table-scroll desktop-table">
        <table class="data-table">
          <thead><tr><th class="check-col"><input type="checkbox" :checked="allAllowSelected" @change="toggleAll(allowSelected, filteredAllow)" /></th><th>IP</th><th>状态</th></tr></thead>
          <tbody>
            <tr v-for="entry in filteredAllow" :key="entry.ip" :class="{ selected: allowSelected.has(entry.ip) }">
              <td><input type="checkbox" :checked="allowSelected.has(entry.ip)" @change="toggleSet(allowSelected, entry.ip)" /></td>
              <td class="mono"><b>{{ entry.ip }}</b></td>
              <td><span class="state-pill ok">可信来源</span></td>
            </tr>
            <tr v-if="!filteredAllow.length"><td colspan="3" class="empty-row">没有白名单记录</td></tr>
          </tbody>
        </table>
      </div>
      <div class="mobile-cards">
        <article v-for="entry in filteredAllow" :key="`m-${entry.ip}`" class="mobile-item" :class="{ selected: allowSelected.has(entry.ip) }">
          <label class="mobile-check"><input type="checkbox" :checked="allowSelected.has(entry.ip)" @change="toggleSet(allowSelected, entry.ip)" /><b class="mono">{{ entry.ip }}</b></label>
          <span class="state-pill ok">可信来源</span>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.blocker-tab { display: grid; gap: 16px; }
.hero-card { padding: 18px; display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.hero-card h2 { margin: 0 0 7px; font-size: 20px; }
.hero-card p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.6; max-width: 820px; }
.hero-stats { display: flex; gap: 8px; flex-wrap: wrap; }
.stat-pill { border-radius: 999px; padding: 7px 12px; font-size: 12px; font-weight: 800; }
.stat-pill.danger { color: #fecaca; background: rgba(239,68,68,.14); border: 1px solid rgba(239,68,68,.3); }
.stat-pill.ok { color: #bbf7d0; background: rgba(34,197,94,.14); border: 1px solid rgba(34,197,94,.3); }
.source-card { padding: 14px 16px; display: flex; gap: 12px; align-items: flex-start; }
.source-card b { font-size: 13px; }
.source-card p { margin: 4px 0 0; }
.write-notice { display: grid; gap: 6px; padding: 14px 16px; border-left: 4px solid var(--accent); }
.write-notice.ok { border-left-color: #16a34a; background: rgba(22, 163, 74, .08); }
.write-notice.warn { border-left-color: #d97706; background: rgba(217, 119, 6, .09); }
.write-notice.bad { border-left-color: #dc2626; background: rgba(220, 38, 38, .08); }
.write-notice p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
.write-notice button { justify-self: start; }
.warning-card { padding: 14px 16px; display: grid; gap: 6px; border-color: rgba(245,158,11,.35); }
.warning-card p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
.action-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.form-card, .list-card { padding: 18px; display: grid; gap: 12px; }
.form-card h3, .list-head h3 { margin: 0; font-size: 16px; }
.auto-head { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; }
textarea { width: 100%; min-height: 92px; resize: vertical; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--text); padding: 11px; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.span-2 { grid-column: span 2; }
.form-field { gap: 6px; font-weight: 750; }
.select, .input { min-height: 38px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); color: var(--text); padding: 0 12px; box-sizing: border-box; }
.full { width: 100%; }
.list-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; flex-wrap: wrap; }
.list-head p { margin: 4px 0 0; }
.list-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }

.data-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); }
.data-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
.data-table tr.selected { background: var(--accent-soft); }
.check-col { width: 42px; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }


.mobile-item { border: 1px solid var(--line); border-radius: 14px; padding: 12px; background: var(--panel-soft); }
.mobile-item.selected { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.mobile-check { display: flex; gap: 9px; align-items: center; }
.mobile-meta { display: grid; gap: 4px; }
@media (max-width: 1100px) { .action-grid { grid-template-columns: 1fr; } }
@media (max-width: 760px) { .desktop-table { display: none; } .mobile-cards { display: grid; gap: 10px; } .list-actions { width: 100%; } .list-actions .input { flex: 1; min-width: 160px; } }
@media (max-width: 520px) { .form-grid { grid-template-columns: 1fr; } .span-2 { grid-column: span 1; } }
</style>
