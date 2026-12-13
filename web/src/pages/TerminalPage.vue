<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { useSshStore } from '../stores/ssh';
import { useSessionStore } from '../stores/session';
import { useUiStore } from '../stores/ui';
import { useAutoRefresh } from '../composables/useAutoRefresh';
import { testSshHost, type SshAuthType, type SshHost, type SshHostInput, type SshPrivilegeMode } from '../api/ssh';
import Modal from '../components/Modal.vue';

type SessionStatus = 'idle' | 'connecting' | 'connected' | 'closed' | 'error';

interface SshSession {
  id: string;
  host: SshHost;
  term: Terminal | null;
  fit: FitAddon | null;
  ws: WebSocket | null;
  observer: ResizeObserver | null;
  screenEl: HTMLDivElement | null;
  status: SessionStatus;
  statusText: string;
  seq: number;
}

const ssh = useSshStore();
const session = useSessionStore();
const ui = useUiStore();

const modalOpen = ref(false);
const saving = ref(false);
const testingId = ref('');
const editingId = ref('');
const activeSessionId = ref('');
const sessions = shallowRef<SshSession[]>([]);
const activeSession = computed(() => sessions.value.find((item) => item.id === activeSessionId.value) ?? null);
const keyword = ref('');
const filteredHosts = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return ssh.hosts;
  return ssh.hosts.filter((host) => [host.name, host.host, host.username, String(host.port)].join(' ').toLowerCase().includes(q));
});

const form = reactive({
  name: '',
  host: '',
  port: 22,
  username: 'root',
  authType: 'password' as SshAuthType,
  privilegeMode: 'direct' as SshPrivilegeMode,
  password: '',
  privateKey: '',
  passphrase: '',
  sudoPassword: ''
});

const terminalCard = ref<HTMLElement | null>(null);

function statusClass(status: SessionStatus): string {
  return ({
    connecting: 'warn',
    connected: 'ok',
    closed: 'muted',
    error: 'bad',
    idle: 'muted'
  } as const)[status];
}

function fmtTime(value?: string): string {
  if (!value) return '从未';
  return new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function patchSession(id: string, patch: Partial<SshSession>): void {
  const target = sessions.value.find((item) => item.id === id);
  if (!target) return;
  Object.assign(target, patch);
  sessions.value = [...sessions.value];
}

function ensureSession(host: SshHost): SshSession {
  const existing = sessions.value.find((item) => item.id === host.id);
  if (existing) {
    existing.host = host;
    return existing;
  }
  const created: SshSession = {
    id: host.id,
    host,
    term: null,
    fit: null,
    ws: null,
    observer: null,
    screenEl: null,
    status: 'idle',
    statusText: '已选择主机',
    seq: 0
  };
  sessions.value = [...sessions.value, created];
  return created;
}

function setScreenRef(id: string, element: unknown): void {
  const target = sessions.value.find((item) => item.id === id);
  if (!target) return;
  if (element instanceof HTMLDivElement) {
    target.screenEl = element;
    if (activeSessionId.value === id && !target.term) void initSessionTerminal(target);
  } else {
    target.screenEl = null;
  }
}

function initSessionTerminal(target: SshSession): void {
  if (target.term || !target.screenEl) return;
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
  terminal.open(target.screenEl);
  fit.fit();
  terminal.onData((data) => {
    if (target.ws?.readyState === WebSocket.OPEN) {
      target.ws.send(JSON.stringify({ type: 'input', data }));
    }
  });
  target.term = terminal;
  target.fit = fit;
  target.observer = new ResizeObserver(() => {
    try {
      fit.fit();
      sendResize(target);
    } catch { /* 容器尚未完成布局 */ }
  });
  target.observer.observe(target.screenEl);
  requestAnimationFrame(() => {
    try { fit.fit(); } catch { /* ignore */ }
  });
}

function sendResize(target: SshSession): void {
  if (!target.fit || !target.ws || target.ws.readyState !== WebSocket.OPEN) return;
  const dims = target.fit.proposeDimensions();
  if (dims) target.ws.send(JSON.stringify({ type: 'resize', cols: dims.cols, rows: dims.rows }));
}

function disconnectWs(target: SshSession): void {
  const socket = target.ws;
  target.ws = null;
  if (socket) {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try { socket.close(); } catch { /* ignore */ }
  }
}

function disconnectSession(target: SshSession, writeMessage = true): void {
  disconnectWs(target);
  patchSession(target.id, { status: 'idle', statusText: '会话已断开' });
  if (writeMessage) target.term?.write('\r\n\x1b[33m[fnbox] 会话已断开\x1b[0m\r\n');
}

function closeSession(id: string): void {
  const target = sessions.value.find((item) => item.id === id);
  if (!target) return;
  disconnectSession(target, false);
  target.observer?.disconnect();
  target.term?.dispose();
  sessions.value = sessions.value.filter((item) => item.id !== id);
  if (activeSessionId.value === id) {
    const next = sessions.value[sessions.value.length - 1] ?? null;
    activeSessionId.value = next?.id ?? '';
    if (next) void activateSession(next.id);
  }
}

async function activateSession(id: string): Promise<void> {
  activeSessionId.value = id;
  await nextTick();
  const target = sessions.value.find((item) => item.id === id);
  if (!target) return;
  if (!target.term && target.screenEl) initSessionTerminal(target);
  try {
    target.fit?.fit();
    target.term?.focus();
    sendResize(target);
  } catch { /* 终端尚未完成布局 */ }
}

function resetForm(): void {
  editingId.value = '';
  form.name = '';
  form.host = '';
  form.port = 22;
  form.username = 'root';
  form.authType = 'password';
  form.privilegeMode = 'direct';
  form.password = '';
  form.privateKey = '';
  form.passphrase = '';
  form.sudoPassword = '';
}

function openCreate(): void {
  resetForm();
  modalOpen.value = true;
}

function openEdit(host: SshHost): void {
  editingId.value = host.id;
  form.name = host.name;
  form.host = host.host;
  form.port = host.port;
  form.username = host.username;
  form.authType = host.authType;
  form.privilegeMode = host.privilegeMode ?? 'direct';
  form.password = '';
  form.privateKey = '';
  form.passphrase = '';
  form.sudoPassword = '';
  modalOpen.value = true;
}

async function saveHost(): Promise<void> {
  if (!form.name.trim()) return ui.toast('请填写主机名称', 'bad');
  if (!form.host.trim()) return ui.toast('请填写 SSH 地址', 'bad');
  if (!Number.isInteger(form.port) || form.port < 1 || form.port > 65535) return ui.toast('端口必须是 1-65535', 'bad');
  if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(form.username.trim())) return ui.toast('用户名不合法', 'bad');
  if (form.authType === 'password' && !editingId.value && !form.password) return ui.toast('请填写 SSH 密码', 'bad');
  if (form.authType === 'privateKey' && !editingId.value && !form.privateKey.trim()) return ui.toast('请粘贴 SSH 私钥', 'bad');

  const payload: SshHostInput = {
    name: form.name.trim(),
    host: form.host.trim(),
    port: Number(form.port),
    username: form.username.trim(),
    authType: form.authType,
    privilegeMode: form.privilegeMode
  };
  if (form.password) payload.password = form.password;
  if (form.privateKey.trim()) payload.privateKey = form.privateKey.trim();
  if (form.passphrase) payload.passphrase = form.passphrase;
  if (form.sudoPassword) payload.sudoPassword = form.sudoPassword;

  saving.value = true;
  try {
    const saved = await ssh.save(payload, editingId.value || undefined);
    modalOpen.value = false;
    ui.toast(editingId.value ? 'SSH 主机已更新' : 'SSH 主机已保存');
    const existing = sessions.value.find((item) => item.id === saved.id);
    if (existing) existing.host = saved;
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '保存失败', 'bad');
  } finally {
    saving.value = false;
  }
}

async function removeHost(host: SshHost): Promise<void> {
  const ok = await ui.confirmAction({
    title: `删除 SSH 主机「${host.name}」？`,
    detail: '只会删除 fnbox 中保存的连接配置和加密凭据，不会删除远端主机上的任何数据。',
    confirmLabel: '删除',
    tone: 'danger'
  });
  if (!ok) return;
  try {
    await ssh.remove(host.id);
    closeSession(host.id);
    ui.toast('SSH 主机已删除');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '删除失败', 'bad');
  }
}

function selectHost(host: SshHost): void {
  const target = ensureSession(host);
  activeSessionId.value = target.id;
  void activateSession(target.id);
  if (window.innerWidth <= 900) {
    void nextTick(() => terminalCard.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
}

async function connect(host: SshHost, trust = false, trustFingerprint = ''): Promise<void> {
  const target = ensureSession(host);
  activeSessionId.value = target.id;
  await nextTick();
  if (!target.term) initSessionTerminal(target);
  await session.boot();
  disconnectWs(target);
  target.seq += 1;
  const seq = target.seq;
  patchSession(target.id, { status: 'connecting', statusText: `正在连接 ${host.username}@${host.host}:${host.port}` });
  target.term?.clear();
  target.term?.write(`\x1b[36m[fnbox] 正在连接 ${host.username}@${host.host}:${host.port} ...\x1b[0m\r\n`);

  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const dims = target.fit?.proposeDimensions();
  const params = new URLSearchParams({
    hostId: host.id,
    cols: String(dims?.cols ?? 80),
    rows: String(dims?.rows ?? 24),
    csrf: session.csrf
  });
  if (trust && trustFingerprint) {
    params.set('trust', 'true');
    params.set('trustFingerprint', trustFingerprint);
  }
  const socket = new WebSocket(`${proto}://${window.location.host}${import.meta.env.BASE_URL}ws/ssh?${params.toString()}`);
  target.ws = socket;

  socket.onopen = () => {
    if (seq !== target.seq || target.ws !== socket) return;
    patchSession(target.id, { status: 'connected', statusText: `已连接 ${host.name}` });
    try { target.fit?.fit(); } catch { /* ignore */ }
    sendResize(target);
    target.term?.focus();
  };

  socket.onmessage = async (event: MessageEvent<string>) => {
    if (seq !== target.seq || target.ws !== socket) return;
    let message: { type?: string; data?: string; fingerprint?: string; stored?: string | null; reason?: string; message?: string; hint?: string; code?: string };
    try { message = JSON.parse(event.data) as typeof message; } catch { return; }
    if (message.type === 'output' && message.data) {
      target.term?.write(message.data);
    } else if (message.type === 'ready') {
      patchSession(target.id, { status: 'connected', statusText: `已连接 ${host.name}` });
      ssh.patchConnected(host.id, new Date().toISOString());
    } else if (message.type === 'host_key') {
      const changed = message.reason === 'mismatch';
      const confirmed = await ui.confirmAction({
        title: changed ? 'SSH 主机指纹已变化，请确认' : '首次连接 SSH 主机，请确认指纹',
        detail: `${host.username}@${host.host}:${host.port}\n指纹：${message.fingerprint}\n${changed ? `已保存指纹：${message.stored ?? '无'}\n指纹变化可能意味着主机重装、密钥轮换或中间人风险。` : '请通过可信渠道核对指纹后再信任。'}`,
        confirmLabel: changed ? '仍信任并连接' : '信任并连接',
        tone: 'danger'
      });
      if (seq !== target.seq) return;
      if (confirmed && message.fingerprint) {
        await connect(host, true, message.fingerprint);
      } else {
        patchSession(target.id, { status: 'idle', statusText: '已取消指纹确认' });
        target.term?.write('\r\n\x1b[33m[fnbox] 已取消主机指纹确认\x1b[0m\r\n');
      }
    } else if (message.type === 'error') {
      patchSession(target.id, { status: 'error', statusText: message.message ?? 'SSH 连接失败' });
      target.term?.write(`\r\n\x1b[31m[fnbox] ${message.message ?? 'SSH 连接失败'}\x1b[0m\r\n`);
      if (message.hint) target.term?.write(`\x1b[33m[fnbox] ${message.hint}\x1b[0m\r\n`);
    } else if (message.type === 'closed') {
      if (target.status === 'connecting') patchSession(target.id, { status: 'closed', statusText: '会话已关闭' });
      else patchSession(target.id, { status: 'closed', statusText: '会话已关闭' });
    }
  };

  socket.onerror = () => {
    if (seq !== target.seq || target.ws !== socket) return;
    patchSession(target.id, { status: 'error', statusText: 'WebSocket 连接错误' });
    target.term?.write('\r\n\x1b[31m[fnbox] WebSocket 连接错误，请检查应用网关与网络\x1b[0m\r\n');
  };

  socket.onclose = () => {
    if (seq !== target.seq || target.ws !== socket) return;
    target.ws = null;
    if (target.status === 'connecting') {
      patchSession(target.id, { status: 'error', statusText: '连接被关闭' });
    } else if (target.status !== 'error') {
      patchSession(target.id, { status: 'closed', statusText: '会话已断开' });
    }
  };
}

async function testHost(host: SshHost): Promise<void> {
  if (testingId.value) return;
  testingId.value = host.id;
  const target = ensureSession(host);
  activeSessionId.value = host.id;
  await nextTick();
  if (!target.term) initSessionTerminal(target);
  try {
    const result = await testSshHost(host.id);
    patchSession(target.id, {
      status: result.ok ? 'idle' : 'error',
      statusText: result.message
    });
    target.term?.write(`\r\n\x1b[36m[fnbox] 连接测试：${result.message}\x1b[0m\r\n`);
    if (result.hint) target.term?.write(`\x1b[33m[fnbox] ${result.hint}\x1b[0m\r\n`);
    if (result.fingerprint) target.term?.write(`\x1b[90m[fnbox] 主机指纹：${result.fingerprint}\x1b[0m\r\n`);
    if (result.allowedMethods?.length) {
      target.term?.write(`\x1b[90m[fnbox] 服务端允许：${result.allowedMethods.join(', ')}\x1b[0m\r\n`);
    }
    ui.toast(result.message, result.ok ? 'ok' : 'bad');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'SSH 测试失败';
    patchSession(target.id, { status: 'error', statusText: message });
    target.term?.write(`\r\n\x1b[31m[fnbox] ${message}\x1b[0m\r\n`);
    ui.toast(message, 'bad');
  } finally {
    testingId.value = '';
  }
}

function clearActiveTerminal(): void {
  activeSession.value?.term?.clear();
}

interface QuickCommand {
  id: string;
  name: string;
  command: string;
  group: string;
  createdAt: string;
  updatedAt: string;
}

const QUICK_COMMAND_STORAGE_KEY = 'fnbox.terminal.quick-commands.v1';
const quickCommands = ref<QuickCommand[]>([]);
const selectedQuickCommandId = ref('');
const editingQuickCommandId = ref('');
const quickCommandModalOpen = ref(false);
const quickCommandSaving = ref(false);
const batchInputEnabled = ref(false);
const batchCommand = ref('');
const isFullscreen = ref(false);
const quickForm = reactive({ name: '', command: '', group: '常用' });

const quickGroups = computed(() => [
  ...new Set(quickCommands.value.map((item) => item.group.trim()).filter(Boolean))
].sort((a, b) => a.localeCompare(b, 'zh-CN')));

const groupedQuickCommands = computed(() => quickGroups.value.map((group) => ({
  group,
  items: quickCommands.value
    .filter((item) => item.group === group)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
})));

function createQuickCommandId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `cmd-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeQuickCommand(value: unknown): QuickCommand | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const name = String(item.name ?? '').trim();
  const command = String(item.command ?? '').trim();
  if (!name || !command) return null;
  const now = new Date().toISOString();
  return {
    id: String(item.id ?? createQuickCommandId()),
    name,
    command,
    group: String(item.group ?? '常用').trim() || '常用',
    createdAt: String(item.createdAt ?? now),
    updatedAt: String(item.updatedAt ?? now)
  };
}

function loadQuickCommands(): void {
  try {
    const raw = window.localStorage.getItem(QUICK_COMMAND_STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    quickCommands.value = parsed
      .map(normalizeQuickCommand)
      .filter((item): item is QuickCommand => item !== null);
  } catch {
    quickCommands.value = [];
  }
}

function persistQuickCommands(): void {
  try {
    window.localStorage.setItem(QUICK_COMMAND_STORAGE_KEY, JSON.stringify(quickCommands.value));
  } catch {
    ui.toast('快捷命令保存在浏览器本地失败', 'bad');
  }
}

function resetQuickForm(): void {
  editingQuickCommandId.value = '';
  quickForm.name = '';
  quickForm.command = '';
  quickForm.group = '常用';
}

function openQuickCreate(): void {
  resetQuickForm();
  quickCommandModalOpen.value = true;
}

function openQuickEdit(command: QuickCommand): void {
  editingQuickCommandId.value = command.id;
  quickForm.name = command.name;
  quickForm.command = command.command;
  quickForm.group = command.group;
  quickCommandModalOpen.value = true;
}

async function saveQuickCommand(): Promise<void> {
  const name = quickForm.name.trim();
  const command = quickForm.command.trim();
  const group = quickForm.group.trim() || '常用';
  if (!name || !command) {
    ui.toast('请填写命令名称和命令内容', 'bad');
    return;
  }
  quickCommandSaving.value = true;
  try {
    const now = new Date().toISOString();
    if (editingQuickCommandId.value) {
      const target = quickCommands.value.find((item) => item.id === editingQuickCommandId.value);
      if (target) Object.assign(target, { name, command, group, updatedAt: now });
    } else {
      quickCommands.value.push({
        id: createQuickCommandId(),
        name,
        command,
        group,
        createdAt: now,
        updatedAt: now
      });
    }
    persistQuickCommands();
    quickCommandModalOpen.value = false;
    ui.toast('快捷命令已保存', 'ok');
  } finally {
    quickCommandSaving.value = false;
  }
}

async function removeQuickCommand(command: QuickCommand): Promise<void> {
  const ok = await ui.confirmAction({
    title: `删除快捷命令「${command.name}」？`,
    detail: '只会删除当前浏览器中保存的快捷命令，不会在远端主机执行任何操作。',
    confirmLabel: '删除',
    tone: 'danger'
  });
  if (!ok) return;
  quickCommands.value = quickCommands.value.filter((item) => item.id !== command.id);
  persistQuickCommands();
  ui.toast('快捷命令已删除');
}

function sendToSession(target: SshSession, command: string): boolean {
  if (target.ws?.readyState !== WebSocket.OPEN) return false;
  target.ws.send(JSON.stringify({ type: 'input', data: `${command}\r` }));
  return true;
}

function sendCommand(command: string, allSessions = batchInputEnabled.value): void {
  const text = command.trim();
  if (!text) return;
  const targets = allSessions
    ? sessions.value.filter((item) => item.status === 'connected')
    : activeSession.value ? [activeSession.value] : [];
  if (!targets.length) {
    ui.toast(allSessions ? '没有已连接的终端标签' : '请先选择并连接终端', 'bad');
    return;
  }
  const sent = targets.filter((target) => sendToSession(target, text)).length;
  if (!sent) {
    ui.toast('终端尚未连接，命令未发送', 'bad');
    return;
  }
  ui.toast(allSessions ? `已发送到 ${sent} 个终端标签` : '命令已发送', 'ok');
}

function onQuickCommandChange(event: Event): void {
  const select = event.target as HTMLSelectElement;
  const id = select.value;
  select.value = '';
  selectedQuickCommandId.value = '';
  if (!id) return;
  const command = quickCommands.value.find((item) => item.id === id);
  if (command) sendCommand(command.command);
}

function submitBatchCommand(): void {
  const text = batchCommand.value.trim();
  if (!text) return;
  sendCommand(text, true);
  batchCommand.value = '';
}

async function toggleTerminalFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await terminalCard.value?.requestFullscreen();
    }
  } catch {
    ui.toast('当前浏览器不允许全屏', 'bad');
  }
}

function onFullscreenChange(): void {
  isFullscreen.value = Boolean(document.fullscreenElement);
  requestAnimationFrame(() => {
    for (const target of sessions.value) {
      try {
        target.fit?.fit();
        sendResize(target);
      } catch { /* 全屏切换后终端布局尚未完成 */ }
    }
  });
}

useAutoRefresh(() => ssh.load(true), 15_000, { immediate: false });
onMounted(async () => {
  loadQuickCommands();
  document.addEventListener('fullscreenchange', onFullscreenChange);
  await ssh.load();
});

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  for (const target of sessions.value) {
    disconnectWs(target);
    target.observer?.disconnect();
    target.term?.dispose();
  }
});
</script>

<template>
  <div class="ssh-page">
    <section class="card ssh-hero">
      <div>
        <p class="eyebrow">系统与设置 / 终端</p>
        <h1>SSH 多主机终端</h1>
        <p>主动添加并连接你信任的 SSH 地址；支持 root 用户名、密码或私钥、多主机保存、多标签并行会话、首次指纹确认和审计。</p>
      </div>
      <div class="button-row">
        <button class="btn primary" type="button" @click="openCreate">新增 SSH 主机</button>
      </div>
    </section>

    <div v-if="ssh.error" class="card error-card">{{ ssh.error }}</div>

    <div class="ssh-layout">
      <section class="card host-card">
        <div class="card-head">
          <h2>主机列表</h2>
          <span class="muted">{{ ssh.hosts.length }} 台</span>
        </div>
        <input v-model="keyword" class="search-input" placeholder="搜索名称、地址、用户" />
        <div v-if="ssh.loading && !ssh.hosts.length" class="empty">正在加载主机…</div>
        <div v-else-if="!filteredHosts.length" class="empty">
          还没有 SSH 主机。<br />点击右上角“新增 SSH 主机”添加第一台。
        </div>
        <div class="host-list">
          <button
            v-for="host in filteredHosts"
            :key="host.id"
            type="button"
            class="host-item"
            :class="{ active: activeSessionId === host.id }"
            @click="selectHost(host)"
          >
            <span class="host-main">
              <b>{{ host.name }}</b>
              <small>{{ host.username }}@{{ host.host }}:{{ host.port }}</small>
            </span>
            <span class="host-meta">
              <span class="auth-badge">{{ host.authType === 'password' ? '密码' : '私钥' }}</span>
              <span v-if="host.username === 'root' || host.privilegeMode === 'sudo'" class="auth-badge privilege">特权</span>
              <span class="fp-dot" :class="{ ok: Boolean(host.fingerprint) }" :title="host.fingerprint ? '已保存指纹' : '首次连接需确认指纹'"></span>
            </span>
            <span class="host-foot">最近连接：{{ fmtTime(host.lastConnectedAt) }}</span>
          </button>
        </div>
      </section>

      <section ref="terminalCard" class="card terminal-card">
        <div class="terminal-toolbar">
          <div class="terminal-title">
            <b>{{ activeSession ? activeSession.host.name : '终端工作台' }}</b>
            <span class="muted">{{ activeSession ? `${activeSession.host.username}@${activeSession.host.host}:${activeSession.host.port}` : '从左侧选择主机' }}</span>
          </div>
          <div class="terminal-actions">
            <span v-if="activeSession" class="status-pill" :class="statusClass(activeSession.status)">{{ activeSession.statusText }}</span>
            <button class="btn mini" type="button" :disabled="!activeSession || testingId === activeSession?.id" @click="activeSession ? testHost(activeSession.host) : undefined">{{ testingId === activeSession?.id ? '测试中…' : '测试连接' }}</button>
            <button class="btn mini" type="button" :disabled="!activeSession || activeSession.status === 'connecting' || activeSession.status === 'connected'" @click="activeSession && connect(activeSession.host)">连接</button>
            <button class="btn mini" type="button" :disabled="!activeSession || (activeSession.status !== 'connected' && activeSession.status !== 'connecting')" @click="activeSession && disconnectSession(activeSession)">断开</button>
            <button class="btn mini" type="button" @click="clearActiveTerminal">清屏</button>
            <button class="btn mini" type="button" @click="quickCommandModalOpen = true">快捷命令</button>
            <button class="btn mini" type="button" @click="toggleTerminalFullscreen">{{ isFullscreen ? '退出全屏' : '全屏' }}</button>
            <button v-if="activeSession" class="btn mini" type="button" @click="openEdit(activeSession.host)">编辑</button>
            <button v-if="activeSession" class="btn mini danger" type="button" @click="removeHost(activeSession.host)">删除</button>
          </div>
        </div>

        <div v-if="sessions.length" class="terminal-tabs" role="tablist" aria-label="SSH 会话标签">
          <button
            v-for="tab in sessions"
            :key="tab.id"
            type="button"
            class="terminal-tab"
            :class="{ active: tab.id === activeSessionId }"
            role="tab"
            :aria-selected="tab.id === activeSessionId"
            @click="activateSession(tab.id)"
          >
            <span class="tab-dot" :class="statusClass(tab.status)"></span>
            <span class="tab-name">{{ tab.host.name }}</span>
            <span class="tab-close" role="button" aria-label="关闭会话" @click.stop="closeSession(tab.id)">×</span>
          </button>
        </div>

        <div class="command-bar">
          <select
            class="quick-select"
            :value="selectedQuickCommandId"
            aria-label="选择快捷命令"
            @change="onQuickCommandChange"
          >
            <option value="">快捷命令…</option>
            <optgroup v-for="group in groupedQuickCommands" :key="group.group" :label="group.group">
              <option v-for="command in group.items" :key="command.id" :value="command.id">{{ command.name }}</option>
            </optgroup>
          </select>
          <label class="batch-check">
            <input v-model="batchInputEnabled" type="checkbox" />
            批量发送
          </label>
          <input
            v-model="batchCommand"
            class="batch-input"
            type="text"
            placeholder="输入命令后回车；勾选批量发送到全部已连接标签"
            @keydown.enter.prevent="submitBatchCommand"
          />
          <button class="btn mini primary" type="button" @click="submitBatchCommand">发送</button>
          <button class="btn mini" type="button" @click="quickCommandModalOpen = true">管理</button>
        </div>

        <div class="terminal-shell">
          <div
            v-for="tab in sessions"
            :key="tab.id"
            v-show="tab.id === activeSessionId"
            class="terminal-screen"
            :ref="(element) => setScreenRef(tab.id, element)"
          ></div>
          <div v-if="!activeSession" class="terminal-empty">
            <div class="terminal-empty-mark">SSH</div>
            <h3>选择一台主机开始</h3>
            <p>首次连接会展示主机指纹，确认后才会建立会话；密码和私钥仅以加密形式保存在 fnbox 数据目录。多个主机可同时保留为标签页。</p>
          </div>
        </div>

        <p class="help-text">
          安全边界：SSH 是用户主动配置的独立 opt-in 通道，fnbox 不会自动开启宿主 root 访问；所有连接、指纹信任和主机配置变更均写入审计。
        </p>
      </section>
    </div>

    <Modal :open="modalOpen" :title="editingId ? '编辑 SSH 主机' : '新增 SSH 主机'" width="640px" @close="modalOpen = false">
      <div class="form-grid">
        <label class="field">主机名称
          <input v-model="form.name" type="text" placeholder="例如：飞牛 NAS" />
        </label>
        <label class="field">SSH 地址
          <input v-model="form.host" type="text" placeholder="192.168.3.20 或 nas.example.com" />
        </label>
        <label class="field">端口
          <input v-model.number="form.port" type="number" min="1" max="65535" />
        </label>
        <label class="field">用户名
          <input v-model="form.username" type="text" placeholder="root" />
        </label>
        <label class="field">认证方式
          <select v-model="form.authType">
            <option value="password">密码</option>
            <option value="privateKey">私钥</option>
          </select>
        </label>
        <label class="field">执行权限
          <select v-model="form.privilegeMode">
            <option value="direct">直接登录（root 或普通用户）</option>
            <option value="sudo">sudo 提权（普通用户）</option>
          </select>
        </label>
        <label v-if="form.privilegeMode === 'sudo'" class="field wide">sudo 密码（可选）
          <input v-model="form.sudoPassword" type="password" autocomplete="new-password" :placeholder="editingId ? '留空表示不修改；免密 sudo 可留空' : '需要 sudo 密码时填写；免密 sudo 可留空'" />
        </label>
        <label v-if="form.authType === 'password'" class="field">SSH 密码
          <input v-model="form.password" type="password" autocomplete="new-password" :placeholder="editingId ? '留空表示不修改原密码' : '输入 SSH 密码'" />
        </label>
        <label v-else class="field wide">SSH 私钥
          <textarea v-model="form.privateKey" class="json-editor key-editor" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;...&#10;-----END OPENSSH PRIVATE KEY-----"></textarea>
        </label>
        <label v-if="form.authType === 'privateKey'" class="field wide">私钥口令（可选）
          <input v-model="form.passphrase" type="password" autocomplete="new-password" placeholder="私钥有口令时填写；留空表示不修改" />
        </label>
        <p v-if="form.authType === 'password'" class="field wide help-text" style="margin:0">
          若远端 SSH 已关闭密码登录，保存后可点“测试连接”查看服务端允许的认证方式；飞牛 NAS 默认可能仅允许公钥。
        </p>
      </div>
      <p class="help-text">保存后凭据使用 AES-256-GCM 加密；首次连接时仍需核对并确认远端主机指纹。</p>
      <div class="modal-actions">
        <button class="btn" type="button" @click="modalOpen = false">取消</button>
        <button class="btn primary" type="button" :disabled="saving" @click="saveHost">{{ saving ? '保存中…' : '保存主机' }}</button>
      </div>
    </Modal>

    <Modal :open="quickCommandModalOpen" title="快捷命令" width="760px" @close="quickCommandModalOpen = false">
      <div class="quick-manager">
        <div class="quick-form-grid">
          <label class="field">命令名称
            <input v-model="quickForm.name" type="text" placeholder="例如：查看运行中容器" />
          </label>
          <label class="field">分组
            <input v-model="quickForm.group" type="text" list="quick-command-groups" placeholder="常用" />
            <datalist id="quick-command-groups">
              <option v-for="group in quickGroups" :key="group" :value="group"></option>
            </datalist>
          </label>
          <label class="field wide">命令内容
            <textarea v-model="quickForm.command" class="json-editor quick-command-editor" placeholder="docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'"></textarea>
          </label>
        </div>
        <div class="modal-actions quick-form-actions">
          <button class="btn" type="button" @click="resetQuickForm">清空表单</button>
          <button class="btn primary" type="button" :disabled="quickCommandSaving" @click="saveQuickCommand">
            {{ quickCommandSaving ? '保存中…' : editingQuickCommandId ? '保存修改' : '新增命令' }}
          </button>
        </div>

        <div class="quick-list">
          <div v-for="command in quickCommands" :key="command.id" class="quick-item">
            <div class="quick-item-main">
              <div class="quick-item-title">
                <b>{{ command.name }}</b>
                <span class="quick-group-tag">{{ command.group }}</span>
              </div>
              <code>{{ command.command }}</code>
            </div>
            <div class="quick-item-actions">
              <button class="btn mini" type="button" @click="openQuickEdit(command)">编辑</button>
              <button class="btn mini danger" type="button" @click="removeQuickCommand(command)">删除</button>
            </div>
          </div>
          <div v-if="!quickCommands.length" class="empty">
            还没有快捷命令。可先新增常用的 docker、磁盘、日志或巡检命令；命令只保存在当前浏览器。
          </div>
        </div>
      </div>
    </Modal>
  </div>
</template>

<style scoped>
.ssh-page { display: grid; gap: 16px; }
.ssh-hero { display: flex; justify-content: space-between; gap: 22px; align-items: center; background: linear-gradient(120deg, color-mix(in srgb, var(--accent) 9%, var(--panel)), var(--panel) 54%); }
.ssh-hero h1 { margin: 0 0 8px; font-size: clamp(22px, 2.4vw, 30px); letter-spacing: -.03em; }
.ssh-hero p { margin: 0; color: var(--muted); max-width: 76ch; }
.ssh-layout { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: 16px; align-items: start; }
.host-card { position: sticky; top: 74px; }
.search-input { width: 100%; border: 1px solid var(--line); background: var(--panel-soft); color: var(--text); border-radius: 10px; padding: 9px 11px; margin-bottom: 12px; }
.host-list { display: grid; gap: 9px; max-height: 560px; overflow: auto; padding-right: 2px; }
.host-item { width: 100%; text-align: left; border: 1px solid var(--line); background: var(--panel-soft); border-radius: 12px; padding: 11px 12px; display: grid; gap: 7px; transition: border-color var(--dur-fast), transform var(--dur-fast), background var(--dur-fast); }
.host-item:hover { border-color: var(--accent); transform: translateY(-1px); }
.host-item.active { border-color: var(--accent); background: var(--accent-soft); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 12%, transparent); }
.host-main { display: grid; gap: 2px; min-width: 0; }
.host-main b { font-size: 13px; }
.host-main small { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.host-meta { display: flex; align-items: center; gap: 8px; }
.auth-badge { font-size: 11px; font-weight: 700; color: var(--accent); background: var(--panel); border: 1px solid var(--line); border-radius: 999px; padding: 2px 8px; }
.auth-badge.privilege { color: #fbbf24; border-color: color-mix(in srgb, #fbbf24 42%, var(--line)); background: color-mix(in srgb, #fbbf24 10%, var(--panel)); }
.fp-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--warn); }
.fp-dot.ok { background: var(--ok); box-shadow: 0 0 0 4px var(--ok-soft); }
.host-foot { color: var(--muted); font-size: 11px; }
.empty { padding: 24px 12px; text-align: center; color: var(--muted); font-size: 13px; line-height: 1.7; }
.terminal-card { min-width: 0; }
.terminal-toolbar { display: flex; justify-content: space-between; gap: 12px; align-items: center; margin-bottom: 12px; flex-wrap: wrap; }
.terminal-title { display: grid; gap: 2px; min-width: 0; }
.terminal-title b { font-size: 15px; }
.terminal-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.status-pill { padding: 5px 10px; font-weight: 700; max-width: 280px; overflow: hidden; text-overflow: ellipsis; }
.terminal-tabs { display: flex; gap: 8px; overflow-x: auto; padding: 2px 2px 10px; }
.terminal-tab { display: inline-flex; align-items: center; gap: 8px; border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 10px 10px 0 0; padding: 7px 10px; font-size: 12px; white-space: nowrap; cursor: pointer; transition: border-color var(--dur-fast), background var(--dur-fast), color var(--dur-fast); }
.terminal-tab.active { color: var(--text); border-color: var(--accent); background: var(--accent-soft); }
.tab-name { max-width: 160px; overflow: hidden; text-overflow: ellipsis; }
.tab-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); flex: 0 0 auto; }
.tab-dot.ok { background: var(--ok); }
.tab-dot.warn { background: var(--warn); }
.tab-dot.bad { background: var(--bad); }
.tab-close { border: 0; background: transparent; color: inherit; font-size: 16px; line-height: 1; padding: 0 2px; cursor: pointer; border-radius: 4px; }
.tab-close:hover { color: var(--bad); background: color-mix(in srgb, var(--bad) 12%, transparent); }
.terminal-shell { position: relative; border: 1px solid #1e293b; border-radius: 12px; overflow: hidden; background: #0b1020; }
.terminal-screen { height: 480px; padding: 10px; }
.terminal-screen :deep(.xterm) { height: 100%; }
.terminal-empty { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; text-align: center; gap: 10px; padding: 28px; background: radial-gradient(700px 360px at 50% 0%, rgba(122,162,255,.16), transparent 62%), #0b1020; color: #e6edf7; }
.terminal-empty-mark { width: 58px; height: 58px; border-radius: 18px; display: grid; place-items: center; font-weight: 900; color: #0b1020; background: linear-gradient(135deg, #7aa2ff, #22d3ee); }
.terminal-empty h3 { margin: 0; font-size: 18px; }
.terminal-empty p { margin: 0; max-width: 560px; color: #96a2b5; font-size: 13px; line-height: 1.7; }
.key-editor { min-height: 150px; }
.command-bar { display: grid; grid-template-columns: 190px auto minmax(0, 1fr) auto auto; gap: 8px; align-items: center; margin: 0 0 10px; }
.quick-select, .batch-input { width: 100%; min-width: 0; border: 1px solid var(--line); background: var(--panel-soft); color: var(--text); border-radius: 9px; padding: 8px 10px; font-size: 13px; }
.batch-check { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; white-space: nowrap; }
.batch-check input { width: 16px; height: 16px; }
.quick-manager { display: grid; gap: 14px; }
.quick-form-grid { display: grid; grid-template-columns: 1fr 180px; gap: 12px; }
.quick-form-grid .wide { grid-column: 1 / -1; }
.quick-command-editor { min-height: 96px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.quick-form-actions { margin-top: 0; }
.quick-list { display: grid; gap: 8px; max-height: 320px; overflow: auto; padding-right: 2px; }
.quick-item { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; border: 1px solid var(--line); background: var(--panel-soft); border-radius: 11px; padding: 10px 12px; }
.quick-item-main { min-width: 0; display: grid; gap: 5px; }
.quick-item-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.quick-group-tag { font-size: 11px; color: var(--accent); border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--line)); background: var(--accent-soft); border-radius: 999px; padding: 2px 8px; }
.quick-item code { display: block; color: var(--muted); font-size: 12px; white-space: pre-wrap; word-break: break-all; line-height: 1.5; }
.quick-item-actions { display: flex; gap: 6px; flex: 0 0 auto; }
.terminal-card:fullscreen { overflow: auto; padding: 18px; background: var(--bg); }
.terminal-card:fullscreen .terminal-shell { height: calc(100vh - 230px); }
.terminal-card:fullscreen .terminal-screen { height: 100%; }

@media (max-width: 980px) {
  .ssh-layout { grid-template-columns: 1fr; }
  .host-card { position: static; }
  .host-list { max-height: 280px; }
  .ssh-hero { align-items: flex-start; flex-direction: column; }
}
@media (max-width: 640px) {
  .terminal-screen { height: 58vh; min-height: 360px; }
  .terminal-actions { width: 100%; }
  .status-pill { max-width: 100%; flex: 1 1 100%; }
  .tab-name { max-width: 110px; }
  .command-bar { grid-template-columns: 1fr auto; }
  .quick-select { grid-column: 1; }
  .batch-check { grid-column: 2; justify-self: end; }
  .batch-input { grid-column: 1 / -1; }
  .command-bar .btn { grid-column: auto; }
  .quick-form-grid { grid-template-columns: 1fr; }
  .quick-item { flex-direction: column; }
  .quick-item-actions { align-self: flex-end; }
}
</style>
