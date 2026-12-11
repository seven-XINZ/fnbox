<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import Modal from '../../components/Modal.vue';
import { dockerExecWsUrl } from '../../api/docker';
import type { DockerContainerRow } from '../../stores/docker';
import { useSessionStore } from '../../stores/session';

const props = defineProps<{
  open: boolean;
  container: DockerContainerRow | null;
}>();
const emit = defineEmits<{ close: [] }>();

const session = useSessionStore();
const termHost = ref<HTMLDivElement | null>(null);
const term = ref<Terminal | null>(null);
const fitAddon = ref<FitAddon | null>(null);
const ws = shallowRef<WebSocket | null>(null);
const shell = ref('/bin/sh');
const status = ref<'idle' | 'connecting' | 'connected' | 'closed' | 'error'>('idle');
const statusText = ref('等待连接');
let sessionSeq = 0;
let resizeObserver: ResizeObserver | null = null;

const statusClass = () => ({
  connecting: 'warn',
  connected: 'ok',
  closed: 'muted',
  error: 'bad',
  idle: 'muted'
}[status.value]);

function initTerminal(): void {
  if (!termHost.value || term.value) return;
  const terminal = new Terminal({
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.35,
    cursorBlink: true,
    scrollback: 5000,
    theme: {
      background: '#0b1020',
      foreground: '#e6edf7',
      cursor: '#7aa2ff',
      cursorAccent: '#0b1020',
      selectionBackground: '#2b3a55',
      black: '#0b1020',
      red: '#f87171',
      green: '#4ade80',
      yellow: '#fbbf24',
      blue: '#7aa2ff',
      magenta: '#c084fc',
      cyan: '#22d3ee',
      white: '#e6edf7'
    }
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(new WebLinksAddon());
  terminal.open(termHost.value);
  fit.fit();
  terminal.onData((data) => {
    if (ws.value?.readyState === WebSocket.OPEN) {
      ws.value.send(JSON.stringify({ type: 'input', data }));
    }
  });
  term.value = terminal;
  fitAddon.value = fit;
  resizeObserver = new ResizeObserver(() => {
    try {
      fit.fit();
      sendResize();
    } catch { /* 弹窗布局尚未完成 */ }
  });
  resizeObserver.observe(termHost.value);
  requestAnimationFrame(() => { try { fit.fit(); } catch { /* ignore */ } });
}

function sendResize(): void {
  if (!fitAddon.value || !ws.value || ws.value.readyState !== WebSocket.OPEN) return;
  const dims = fitAddon.value.proposeDimensions();
  if (dims) ws.value.send(JSON.stringify({ type: 'resize', cols: dims.cols, rows: dims.rows }));
}

function disconnectWs(): void {
  const socket = ws.value;
  ws.value = null;
  if (socket) {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try { socket.close(); } catch { /* ignore */ }
  }
}

function disposeTerminal(): void {
  sessionSeq += 1;
  disconnectWs();
  resizeObserver?.disconnect();
  resizeObserver = null;
  try { term.value?.dispose(); } catch { /* ignore */ }
  term.value = null;
  fitAddon.value = null;
}

async function connect(): Promise<void> {
  if (!props.container) return;
  await session.boot();
  await nextTick();
  initTerminal();
  disconnectWs();
  const seq = ++sessionSeq;
  status.value = 'connecting';
  statusText.value = `正在连接 ${props.container.name} · ${shell.value}`;
  term.value?.clear();
  term.value?.write(`\x1b[36m[fnbox] 正在进入 ${props.container.name}（${shell.value}）...\x1b[0m\r\n`);

  const dims = fitAddon.value?.proposeDimensions();
  const url = dockerExecWsUrl(
    props.container.fullId,
    session.csrf,
    dims?.cols ?? 80,
    dims?.rows ?? 24,
    shell.value
  );
  const socket = new WebSocket(url);
  ws.value = socket;

  socket.onopen = () => {
    if (seq !== sessionSeq || ws.value !== socket) return;
    status.value = 'connected';
    statusText.value = `已连接 ${props.container.name}`;
    try { fitAddon.value?.fit(); } catch { /* ignore */ }
    sendResize();
    term.value?.focus();
  };
  socket.onmessage = (event: MessageEvent<string>) => {
    if (seq !== sessionSeq || ws.value !== socket) return;
    let message: { type?: string; data?: string; message?: string };
    try { message = JSON.parse(event.data) as typeof message; } catch { return; }
    if (message.type === 'output' && message.data) term.value?.write(message.data);
    else if (message.type === 'ready') {
      status.value = 'connected';
      statusText.value = `已连接 ${props.container.name}`;
    } else if (message.type === 'error') {
      status.value = 'error';
      statusText.value = message.message ?? '容器终端连接失败';
      term.value?.write(`\r\n\x1b[31m[fnbox] ${message.message ?? '容器终端连接失败'}\x1b[0m\r\n`);
    } else if (message.type === 'closed') {
      if (status.value === 'connecting') status.value = 'closed';
      statusText.value = '会话已关闭';
    }
  };
  socket.onerror = () => {
    if (seq !== sessionSeq || ws.value !== socket) return;
    status.value = 'error';
    statusText.value = 'WebSocket 连接错误';
    term.value?.write('\r\n\x1b[31m[fnbox] WebSocket 连接错误，请检查网关与容器状态\x1b[0m\r\n');
  };
  socket.onclose = () => {
    if (seq !== sessionSeq || ws.value !== socket) return;
    ws.value = null;
    if (status.value === 'connecting') {
      status.value = 'error';
      statusText.value = '连接被关闭';
    } else if (status.value !== 'error') {
      status.value = 'closed';
      statusText.value = '会话已断开';
    }
  };
}

function disconnect(): void {
  disconnectWs();
  status.value = 'closed';
  statusText.value = '会话已断开';
  term.value?.write('\r\n\x1b[33m[fnbox] 会话已断开\x1b[0m\r\n');
}

watch(() => props.open, async (open) => {
  if (open) {
    shell.value = '/bin/sh';
    status.value = 'idle';
    statusText.value = '等待连接';
    await nextTick();
    void connect();
  } else {
    disposeTerminal();
  }
});

onBeforeUnmount(() => disposeTerminal());
</script>

<template>
  <Modal :open="open" :title="`容器终端 · ${container?.name ?? ''}`" width="980px" @close="emit('close')">
    <div class="exec-toolbar">
      <select v-model="shell" :disabled="status === 'connecting' || status === 'connected'">
        <option value="/bin/sh">/bin/sh</option>
        <option value="/bin/bash">/bin/bash</option>
        <option value="/bin/ash">/bin/ash</option>
        <option value="/usr/bin/sh">/usr/bin/sh</option>
      </select>
      <span class="status-pill" :class="statusClass()">{{ statusText }}</span>
      <div class="exec-actions">
        <button class="btn mini" type="button" :disabled="status === 'connecting' || status === 'connected'" @click="connect">重连</button>
        <button class="btn mini" type="button" :disabled="status !== 'connected' && status !== 'connecting'" @click="disconnect">断开</button>
      </div>
    </div>
    <div ref="termHost" class="exec-screen"></div>
    <p class="help-text">终端直接在容器内执行命令；仅管理员可建立会话，连接与命令元数据会写入审计。关闭弹窗会断开 WebSocket，不会停止容器。</p>
  </Modal>
</template>

<style scoped>
.exec-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.exec-toolbar select { border: 1px solid var(--line); background: var(--panel); border-radius: 9px; padding: 7px 9px; }
.exec-actions { display: flex; gap: 8px; margin-left: auto; }
.status-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 10px; font-size: 12px; border: 1px solid var(--line); background: var(--panel-soft); }
.status-pill.ok { color: var(--ok); background: var(--ok-soft); border-color: color-mix(in srgb, var(--ok) 25%, var(--line)); }
.status-pill.warn { color: var(--warn); background: var(--warn-soft); border-color: color-mix(in srgb, var(--warn) 25%, var(--line)); }
.status-pill.bad { color: var(--bad); background: var(--bad-soft); border-color: color-mix(in srgb, var(--bad) 25%, var(--line)); }
.status-pill.muted { color: var(--muted); }
.exec-screen { height: 460px; min-height: 320px; padding: 10px; border: 1px solid var(--line); border-radius: 12px; background: #0b1020; overflow: hidden; }
.help-text { color: var(--muted); font-size: 12px; line-height: 1.6; margin: 10px 0 0; }
@media (max-width: 760px) {
  .exec-screen { height: 58vh; min-height: 300px; }
  .exec-actions { margin-left: 0; width: 100%; justify-content: flex-end; }
}
</style>
