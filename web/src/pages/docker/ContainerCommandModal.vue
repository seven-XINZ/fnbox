<script setup lang="ts">
import { ref, watch } from 'vue';
import Modal from '../../components/Modal.vue';
import { execContainerOnce, type ContainerExecOnceResponse } from '../../api/docker';
import type { DockerContainerRow } from '../../stores/docker';
import { useUiStore } from '../../stores/ui';

const props = defineProps<{
  open: boolean;
  container: DockerContainerRow | null;
}>();
const emit = defineEmits<{ close: [] }>();

const ui = useUiStore();
const command = ref('ps aux');
const timeoutSeconds = ref(30);
const running = ref(false);
const result = ref<ContainerExecOnceResponse | null>(null);
const error = ref('');

const quickCommands = [
  { label: '进程', command: 'ps aux' },
  { label: '磁盘', command: 'df -h' },
  { label: '内存', command: 'free -h' },
  { label: '监听端口', command: 'netstat -tlnp 2>/dev/null || ss -tlnp' },
  { label: '容器内网络', command: 'ip addr 2>/dev/null || ifconfig' },
  { label: '最近日志', command: 'tail -n 50 /var/log/syslog 2>/dev/null || true' }
];

function reset(): void {
  command.value = 'ps aux';
  timeoutSeconds.value = 30;
  running.value = false;
  result.value = null;
  error.value = '';
}

async function run(): Promise<void> {
  if (!props.container || running.value) return;
  const trimmed = command.value.trim();
  if (!trimmed) {
    ui.toast('请输入命令', 'bad');
    return;
  }
  const ok = await ui.confirmAction({
    title: `在「${props.container.name}」中执行命令？`,
    detail: '命令将通过容器内 /bin/sh -c 直接执行，可能修改容器文件系统或服务状态；fnbox 审计容器、超时、退出码和输出字节数，不记录命令正文。',
    tone: 'danger',
    confirmLabel: '确认执行'
  });
  if (!ok) return;

  running.value = true;
  error.value = '';
  result.value = null;
  try {
    result.value = await execContainerOnce(props.container.fullId, trimmed, timeoutSeconds.value);
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '命令执行失败';
  } finally {
    running.value = false;
  }
}

watch(() => props.open, (open) => {
  if (open) reset();
});
</script>

<template>
  <Modal :open="open" :title="`一次性命令 · ${container?.name ?? ''}`" width="880px" @close="emit('close')">
    <div class="command-toolbar">
      <select v-model.number="timeoutSeconds" :disabled="running">
        <option :value="15">15 秒超时</option>
        <option :value="30">30 秒超时</option>
        <option :value="60">60 秒超时</option>
        <option :value="120">120 秒超时</option>
      </select>
      <button class="btn primary" type="button" :disabled="running" @click="run">
        {{ running ? '执行中…' : '执行命令' }}
      </button>
    </div>

    <div class="quick-row">
      <button v-for="item in quickCommands" :key="item.label" class="chip" type="button" :disabled="running" @click="command = item.command">
        {{ item.label }}
      </button>
    </div>

    <label class="command-field">
      <span>命令</span>
      <textarea v-model="command" class="command-input" rows="4" spellcheck="false" autocomplete="off" placeholder="例如：ps aux && df -h" @keydown.ctrl.enter="run"></textarea>
    </label>

    <div v-if="running" class="command-running">正在容器内执行，请稍候…</div>
    <div v-if="error" class="inline-error">{{ error }}</div>

    <section v-if="result" class="command-result">
      <div class="result-head">
        <span class="exit-pill" :class="result.exitCode === 0 ? 'ok' : 'bad'">退出码 {{ result.exitCode }}</span>
        <span class="muted">{{ result.durationMs }} ms · {{ result.bytes }} bytes<template v-if="result.truncated"> · 输出已截断</template></span>
      </div>
      <pre class="command-output">{{ result.output || '(命令没有标准输出)' }}</pre>
    </section>

    <p class="help-text">适合临时排查，不建立交互式 Shell；需要持续输入请使用“终端”。Ctrl/⌘ + Enter 可快速执行。</p>
  </Modal>
</template>

<style scoped>
.command-toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
.command-toolbar select { border: 1px solid var(--line); background: var(--panel); border-radius: 9px; padding: 8px 10px; }
.command-toolbar .btn { margin-left: auto; }
.quick-row { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.chip { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 999px; padding: 5px 11px; font-size: 12px; cursor: pointer; }
.chip:hover { color: var(--accent); border-color: var(--accent); }
.command-field { display: grid; gap: 7px; font-size: 12px; color: var(--muted); font-weight: 700; }
.command-input { width: 100%; resize: vertical; border: 1px solid var(--line); border-radius: 11px; background: #0b1020; color: #e6edf7; padding: 12px; font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.command-running { margin-top: 12px; color: var(--accent); font-size: 13px; }
.inline-error { margin-top: 12px; padding: 10px 12px; border-radius: 10px; background: var(--bad-soft); color: var(--bad); font-size: 13px; }
.command-result { margin-top: 14px; display: grid; gap: 8px; }
.result-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.exit-pill { border-radius: 999px; padding: 3px 10px; font-size: 12px; font-weight: 800; border: 1px solid var(--line); }
.exit-pill.ok { color: var(--ok); background: var(--ok-soft); border-color: color-mix(in srgb, var(--ok) 25%, var(--line)); }
.exit-pill.bad { color: var(--bad); background: var(--bad-soft); border-color: color-mix(in srgb, var(--bad) 25%, var(--line)); }
.command-output { margin: 0; max-height: 360px; overflow: auto; padding: 13px; border: 1px solid var(--line); border-radius: 11px; background: var(--panel-soft); font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; margin: 12px 0 0; }
@media (max-width: 760px) { .command-toolbar .btn { margin-left: 0; width: 100%; } .command-toolbar { flex-wrap: wrap; } }
</style>
