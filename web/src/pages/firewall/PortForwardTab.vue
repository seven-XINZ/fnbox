<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import StateView from '../../components/StateView.vue';
import { ApiError } from '../../api/client';
import { fetchPortForwards, type PortForwardSnapshot } from '../../api/firewall';
import { useAsyncState } from '../../composables/useAsyncState';
import { useAutoRefresh } from '../../composables/useAutoRefresh';

const portForwardState = useAsyncState<PortForwardSnapshot>(null);
const { data, loading, error, run } = portForwardState;
const forbidden = ref(false);

const snapshot = computed(() => data.value);
const showInitialLoading = computed(() => loading.value && !data.value);
const showInitialError = computed(() => Boolean(error.value) && !data.value);
const showForbidden = computed(() => forbidden.value && !data.value);

async function load(silent = false): Promise<void> {
  forbidden.value = false;
  await run(async (signal) => {
    try {
      return await fetchPortForwards(signal);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) forbidden.value = true;
      throw caught;
    }
  }, { resetDataOnRun: !silent, throwOnError: false });
}

useAutoRefresh(() => void load(true), 20_000, { immediate: false });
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

    <div class="card readonly-banner" role="note">
      <b>只读 NAT 边界</b>
      <span>本页仅通过固定只读命令 <code>iptables -t nat -S</code> 采集规则，不提供新增、删除、持久化、服务重启或网络配置写入；真实端口转发写操作必须另走管理员、CSRF、影响说明、确认词、执行、读回和审计链路。</span>
    </div>

    <StateView
      v-if="showForbidden"
      variant="forbidden"
      title="没有读取端口转发的权限"
      message="当前会话未获得宿主防火墙读取权限，请联系管理员确认飞牛网关身份与应用授权。"
      @retry="load()"
    />
    <StateView
      v-else-if="showInitialError"
      variant="error"
      title="端口转发加载失败"
      :message="error"
      @retry="load()"
    />
    <StateView
      v-else-if="showInitialLoading"
      variant="loading"
      title="正在读取 NAT 端口转发…"
      message="正在通过受控 SSH 只读通道采集 iptables NAT 规则。"
    />

    <template v-else-if="snapshot">
      <div v-if="forbidden" class="card inline-error">
        <b>端口转发刷新被拒绝</b>
        <p>当前会话没有读取权限，已保留上一次成功快照。</p>
        <button class="btn primary" :disabled="loading" @click="load()">重新加载</button>
      </div>
      <div v-else-if="error" class="card inline-error">
        <b>端口转发刷新失败</b>
        <p>{{ error }}</p>
        <button class="btn primary" :disabled="loading" @click="load()">重新加载</button>
      </div>

      <div v-if="!snapshot.available" class="card unavailable-card">
        <b>当前无法读取宿主 NAT 规则</b>
        <p>{{ snapshot.reason || '未配置可用的特权 SSH 通道。' }}</p>
        <p class="hint">已配置 seven 免密 sudo 后，本页会通过固定只读命令 <code>iptables -t nat -S</code> 采集规则，不执行任何写操作。</p>
      </div>

      <section v-else class="card table-card">
        <StateView
          v-if="!snapshot.rules.length"
          variant="empty"
          title="NAT 表中没有 DNAT/REDIRECT 端口转发规则"
          message="若 Docker 或飞牛网络使用其他 NAT 实现，请以飞牛网络设置和容器端口映射为准。"
        />
        <template v-else>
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
        </template>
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
.readonly-banner { display: grid; gap: 6px; background: var(--panel-soft); }
.readonly-banner b { font-size: 13px; }
.readonly-banner span { color: var(--muted); font-size: 12px; line-height: 1.65; }
.inline-error { display: grid; gap: 8px; border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); }
.inline-error p { margin: 0; color: var(--muted); font-size: 13px; }
.unavailable-card { display: grid; gap: 8px; }
.unavailable-card p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.65; }
.unavailable-card .hint { font-size: 12px; }
.table-card { padding: 0; overflow: hidden; }
.table-card :deep(.state-view) { border: 0; border-radius: 0; background: transparent; }
.forward-table { width: 100%; min-width: 900px; border-collapse: collapse; font-size: 13px; }
.forward-table th { text-align: left; color: var(--muted); font-size: 12px; padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--panel-soft); white-space: nowrap; }
.forward-table td { padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.forward-table tbody tr:hover { background: var(--panel-soft); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.target { color: var(--accent); font-weight: 750; }
.chain-badge { display: inline-flex; padding: 2px 8px; border-radius: 999px; background: var(--panel-soft); border: 1px solid var(--line); font-size: 11px; font-weight: 800; }
.raw-card summary { cursor: pointer; font-weight: 750; }
.raw-card pre { margin: 12px 0 0; padding: 12px; border-radius: 12px; background: var(--panel-soft); color: var(--text); overflow: auto; font-size: 12px; line-height: 1.55; }

.forward-card { display: grid; gap: 8px; padding: 13px; border-bottom: 1px solid var(--line); }
.forward-card p { margin: 0; word-break: break-all; }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.card-meta { display: flex; flex-wrap: wrap; gap: 10px; color: var(--muted); font-size: 12px; }
@media (max-width: 760px) { .desktop-table { display: none; } .mobile-cards { display: grid; } .hero-card { flex-direction: column; } }
</style>
