<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { fetchPortForwards, type PortForwardSnapshot } from '../../api/firewall';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const snapshot = ref<PortForwardSnapshot | null>(null);
const loading = ref(false);
const error = ref('');

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    snapshot.value = await fetchPortForwards();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '端口转发读取失败';
  } finally {
    loading.value = false;
  }
}

useAutoRefresh(() => load(true), 20_000, { immediate: false });
onMounted(() => void load());
</script>

<template>
  <section class="port-forward-tab">
    <div class="card hero-card">
      <div>
        <h2>端口转发</h2>
        <p>只读展示宿主 NAT 表中的 DNAT/REDIRECT 规则。新增、删除或持久化转发属于宿主网络变更，当前版本不伪造写操作；可在飞牛网络设置、Docker Compose 端口映射或 SSH 特权终端中执行。</p>
      </div>
      <span class="state-pill" :class="snapshot?.available ? 'ok' : 'warn'">{{ snapshot?.available ? '特权只读' : '未覆盖' }}</span>
    </div>

    <div v-if="loading && !snapshot" class="card muted">正在读取 NAT 端口转发…</div>
    <div v-else-if="error" class="card error-card"><b>端口转发不可用</b><p>{{ error }}</p></div>

    <template v-else-if="snapshot">
      <div v-if="!snapshot.available" class="card unavailable-card">
        <b>当前无法读取宿主 NAT 规则</b>
        <p>{{ snapshot.reason || '未配置可用的特权 SSH 通道。' }}</p>
        <p class="hint">已配置 seven 免密 sudo 后，本页会通过固定只读命令 <code>iptables -t nat -S</code> 采集规则，不执行任何写操作。</p>
      </div>

      <section v-else class="card table-card">
        <div class="table-scroll desktop-table">
          <table class="forward-table">
            <thead>
              <tr><th>链</th><th>协议</th><th>来源</th><th>目标地址</th><th>入接口</th><th>出接口</th><th>转发目标</th></tr>
            </thead>
            <tbody>
              <tr v-for="rule in snapshot.rules" :key="rule.raw">
                <td><span class="chain-badge">{{ rule.chain }}</span></td>
                <td>{{ rule.protocol }}</td>
                <td class="mono">{{ rule.source }}</td>
                <td class="mono">{{ rule.destination }}</td>
                <td>{{ rule.incomingInterface || '—' }}</td>
                <td>{{ rule.outgoingInterface || '—' }}</td>
                <td class="mono target">{{ rule.target }}</td>
              </tr>
              <tr v-if="!snapshot.rules.length"><td colspan="7" class="empty-row">NAT 表中没有 DNAT/REDIRECT 端口转发规则</td></tr>
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          <article v-for="rule in snapshot.rules" :key="`m-${rule.raw}`" class="forward-card">
            <div class="card-top"><span class="chain-badge">{{ rule.chain }}</span><span>{{ rule.protocol }}</span></div>
            <p class="mono">{{ rule.source }} → {{ rule.target }}</p>
            <div class="card-meta"><span>目标 {{ rule.destination }}</span><span>入 {{ rule.incomingInterface || '—' }}</span><span>出 {{ rule.outgoingInterface || '—' }}</span></div>
          </article>
        </div>
      </section>

      <details v-if="snapshot.raw" class="card raw-card">
        <summary>查看 iptables NAT 原始输出</summary>
        <pre>{{ snapshot.raw }}</pre>
      </details>
    </template>
  </section>
</template>

<style scoped>
.port-forward-tab { display: grid; gap: 16px; }
.hero-card { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.hero-card h2 { margin: 0 0 6px; font-size: 18px; }
.hero-card p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.65; max-width: 780px; }
.state-pill { display: inline-flex; border-radius: 999px; padding: 4px 10px; font-size: 12px; font-weight: 800; white-space: nowrap; }
.state-pill.ok { color: #15803d; background: rgba(34,197,94,.13); }
.state-pill.warn { color: #b45309; background: rgba(245,158,11,.14); }
.unavailable-card { display: grid; gap: 8px; }
.unavailable-card p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.65; }
.unavailable-card .hint { font-size: 12px; }
.table-card { padding: 0; overflow: hidden; }
.forward-table { width: 100%; min-width: 900px; border-collapse: collapse; font-size: 13px; }
.forward-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); white-space: nowrap; }
.forward-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.forward-table tbody tr:hover { background: var(--panel-soft); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.target { color: var(--accent); font-weight: 750; }
.chain-badge { display: inline-flex; padding: 2px 8px; border-radius: 999px; background: var(--panel-soft); border: 1px solid var(--line); font-size: 11px; font-weight: 800; }
.empty-row { text-align: center; color: var(--muted); padding: 30px !important; }
.error-card { display: grid; gap: 8px; color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.error-card p { margin: 0; }
.raw-card summary { cursor: pointer; font-weight: 750; }
.raw-card pre { margin: 12px 0 0; padding: 12px; border-radius: 12px; background: var(--panel-soft); color: var(--text); overflow: auto; font-size: 12px; line-height: 1.55; }
.mobile-cards { display: none; }
.forward-card { display: grid; gap: 8px; padding: 13px; border-bottom: 1px solid var(--line); }
.forward-card p { margin: 0; word-break: break-all; }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.card-meta { display: flex; flex-wrap: wrap; gap: 10px; color: var(--muted); font-size: 12px; }
@media (max-width: 760px) { .desktop-table { display: none; } .mobile-cards { display: grid; } .hero-card { flex-direction: column; } }
</style>
