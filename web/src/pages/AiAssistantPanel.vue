<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api/client';
import { useSessionStore } from '../stores/session';

interface AiTool {
  name: string;
  title: string;
  risk: 'green' | 'yellow' | 'red';
  role: 'user' | 'admin';
  description: string;
  requires: string[];
}

interface AiEvidence {
  type: string;
  ref: string;
  excerpt: string;
}

interface AiToolCallTrace {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: 'ok' | 'error';
  summary: string;
  evidence?: AiEvidence[];
  at: string;
  durationMs: number;
}

interface AiSession {
  id: string;
  at: string;
  question: string;
  answer: string;
  model?: string;
  provider?: string;
  evidence?: AiEvidence[];
  toolCalls?: AiToolCallTrace[];
}

interface ChatMessage {
  role: 'user' | 'ai';
  content: string;
  evidence?: AiEvidence[];
  toolCalls?: AiToolCallTrace[];
  model?: string;
  provider?: string;
  loading?: boolean;
}

interface PublicAiSettings {
  enabled?: boolean;
  provider?: string;
  name?: string;
  model?: string;
  baseUrl?: string;
  fallback?: { enabled?: boolean; name?: string; model?: string };
}

const sessionStore = useSessionStore();
const tools = ref<AiTool[]>([]);
const sessions = ref<AiSession[]>([]);
const settings = ref<PublicAiSettings | null>(null);
const loading = ref(true);
const sending = ref(false);
const input = ref('');
const messages = ref<ChatMessage[]>([]);
const activeSessionId = ref('');
const error = ref('');

const prompts = [
  '今天有哪些风险需要先处理？',
  '哪些容器反复重启或已停止？',
  '磁盘容量还够用多久？',
  '最近有哪些失败的计划或审计变更？',
  '帮我总结当前站点、证书和 Docker 状态'
];

const providerLabel = computed(() => {
  const ai = settings.value;
  if (!ai?.enabled || ai.provider === 'none') return '规则引擎（未启用外部模型）';
  if (ai.provider === 'local') return `本地模型 · ${ai.model || '未配置'}`;
  return `${ai.name || 'OpenAI 兼容模型'} · ${ai.model || '未配置'}`;
});

const fallbackLabel = computed(() => {
  const fallback = settings.value?.fallback;
  return fallback?.enabled ? `${fallback.name || '备用模型'} / ${fallback.model || '未配置'}` : '未启用';
});

function riskLabel(risk: AiTool['risk']): string {
  return risk === 'green' ? '只读' : risk === 'yellow' ? '需计划' : '高危确认';
}

function riskClass(risk: AiTool['risk']): string {
  return risk === 'green' ? 'ok' : risk === 'yellow' ? 'warn' : 'bad';
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || '—';
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function evidenceLabel(type: string): string {
  const map: Record<string, string> = {
    metric: '指标',
    event: '能力',
    container: '容器',
    alert: '告警',
    site: '站点',
    task: '任务',
    backup: '备份',
    check: '体检'
  };
  return map[type] ?? type;
}

async function loadAll(): Promise<void> {
  loading.value = true;
  error.value = '';
  const [toolsResult, sessionsResult, settingsResult] = await Promise.allSettled([
    api<AiTool[]>('/ai/tools'),
    api<AiSession[]>('/ai/sessions'),
    api<Record<string, unknown>>('/settings')
  ]);
  if (toolsResult.status === 'fulfilled') tools.value = toolsResult.value;
  if (sessionsResult.status === 'fulfilled') sessions.value = sessionsResult.value;
  if (settingsResult.status === 'fulfilled') {
    const ai = settingsResult.value.ai;
    settings.value = (ai && typeof ai === 'object' ? ai : null) as PublicAiSettings | null;
  }
  if (toolsResult.status === 'rejected' || sessionsResult.status === 'rejected') {
    error.value = 'AI 状态加载失败，请刷新页面或检查 fnbox 服务。';
  }
  loading.value = false;
}

function newChat(): void {
  activeSessionId.value = '';
  messages.value = [];
  input.value = '';
  error.value = '';
}

function loadSession(item: AiSession): void {
  activeSessionId.value = item.id;
  messages.value = [
    { role: 'user', content: item.question },
    { role: 'ai', content: item.answer, evidence: item.evidence ?? [], toolCalls: item.toolCalls ?? [], model: item.model, provider: item.provider }
  ];
  error.value = '';
}

async function send(): Promise<void> {
  const question = input.value.trim();
  if (!question || sending.value) return;
  sending.value = true;
  error.value = '';
  messages.value.push({ role: 'user', content: question });
  const answer: ChatMessage = { role: 'ai', content: '', loading: true, toolCalls: [] };
  messages.value.push(answer);
  input.value = '';

  try {
    const response = await fetch('/app/fnbox/api/v1/ai/ask', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-fnbox-csrf': sessionStore.csrf, accept: 'text/event-stream' },
      body: JSON.stringify({ question })
    });
    if (!response.ok || !response.body) throw new Error(`AI 请求失败：HTTP ${response.status}`);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const lines = block.split('\n');
        const event = lines.find((line) => line.startsWith('event:'))?.slice(6).trim() ?? 'message';
        const data = lines.filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
        if (!data) continue;
        const parsed = JSON.parse(data) as unknown;
        if (event === 'delta') answer.content += String(parsed);
        if (event === 'evidence' && Array.isArray(parsed)) answer.evidence = parsed as AiEvidence[];
        if (event === 'tool' && parsed && typeof parsed === 'object') {
          answer.toolCalls = [...(answer.toolCalls ?? []), parsed as AiToolCallTrace];
        }
        if (event === 'done' && parsed && typeof parsed === 'object') {
          const doneData = parsed as Record<string, unknown>;
          answer.model = String(doneData.model ?? '');
          answer.provider = String(doneData.provider ?? '');
          if (Array.isArray(doneData.toolCalls)) answer.toolCalls = doneData.toolCalls as AiToolCallTrace[];
          activeSessionId.value = String(doneData.id ?? '');
        }
      }
    }
    if (!answer.content) answer.content = '没有返回内容。';
    await loadAll();
  } catch (e) {
    answer.content = e instanceof Error ? e.message : 'AI 请求失败';
    error.value = answer.content;
  } finally {
    answer.loading = false;
    sending.value = false;
  }
}

onMounted(() => void loadAll());
</script>

<template>
  <section class="ai-assistant-panel">
    <div class="ai-hero card">
      <div class="ai-hero-text">
        <h2>fnbox AI 运维助手</h2>
        <p>回答只引用本机指标、容器、告警、站点、任务与审计证据；写操作必须走计划预览和二次确认。</p>
      </div>
      <div class="ai-provider">
        <span class="state-pill" :class="settings?.enabled ? 'ok' : 'warn'">{{ settings?.enabled ? '模型已启用' : '规则引擎' }}</span>
        <b>{{ providerLabel }}</b>
        <small>备用模型：{{ fallbackLabel }}</small>
      </div>
    </div>

    <div v-if="loading" class="card ai-loading">正在加载 AI 状态、工具白名单与会话…</div>
    <div v-else class="ai-layout">
      <div class="card chat-card">
        <div class="chat-toolbar">
          <div>
            <h3>运维对话</h3>
            <small>Ctrl/⌘ + Enter 发送；流式输出并附证据</small>
          </div>
          <button class="btn ghost mini" type="button" @click="newChat">新对话</button>
        </div>

        <div class="prompt-chips">
          <button v-for="prompt in prompts" :key="prompt" type="button" class="chip" @click="input = prompt">{{ prompt }}</button>
        </div>

        <div class="messages" aria-live="polite">
          <div v-if="!messages.length" class="empty-chat">
            <b>从一个具体运维问题开始</b>
            <p>例如：“哪些容器异常？”“今天优先处理什么？”“磁盘还能用多久？”</p>
          </div>
          <article v-for="(message, index) in messages" :key="index" class="chat-message" :class="message.role">
            <header><b>{{ message.role === 'user' ? '你' : 'fnbox AI' }}</b><small v-if="message.model">{{ message.model }} · {{ message.provider }}</small></header>
            <p class="message-content">{{ message.content || (message.loading ? '正在分析本机证据…' : '') }}</p>
            <div v-if="message.toolCalls?.length" class="tool-call-list">
              <div v-for="toolCall in message.toolCalls" :key="toolCall.id" class="tool-call-row" :class="toolCall.status">
                <span class="state-pill" :class="toolCall.status === 'ok' ? 'ok' : 'bad'">{{ toolCall.status === 'ok' ? '只读工具' : '工具失败' }}</span>
                <code>{{ toolCall.name }}</code>
                <small>{{ toolCall.summary }}</small>
                <em>{{ toolCall.durationMs }}ms</em>
              </div>
            </div>
            <div v-if="message.evidence?.length" class="evidence-list">
              <div v-for="(evidence, evidenceIndex) in message.evidence" :key="evidenceIndex" class="evidence-row">
                <span class="evidence-type">{{ evidenceLabel(evidence.type) }}</span>
                <code>{{ evidence.ref }}</code>
                <small>{{ evidence.excerpt }}</small>
              </div>
            </div>
          </article>
        </div>

        <form class="chat-composer" @submit.prevent="send">
          <textarea v-model="input" rows="3" placeholder="输入问题，例如：检查 Docker 异常并给出处理顺序" @keydown.ctrl.enter="send" @keydown.meta.enter="send"></textarea>
          <div class="composer-actions">
            <small v-if="error" class="error-text">{{ error }}</small>
            <button class="btn primary" type="submit" :disabled="sending || !input.trim()">{{ sending ? '分析中…' : '发送' }}</button>
          </div>
        </form>
      </div>

      <aside class="ai-side">
        <div class="card side-card">
          <h3>工具边界</h3>
          <p class="side-desc">AI 可读取证据；计划类工具只生成预演，执行仍需管理员确认。</p>
          <div class="tool-list">
            <div v-for="tool in tools" :key="tool.name" class="tool-item">
              <div><b>{{ tool.title }}</b><code>{{ tool.name }}</code></div>
              <span class="state-pill" :class="riskClass(tool.risk)">{{ riskLabel(tool.risk) }}</span>
            </div>
          </div>
        </div>

        <div class="card side-card">
          <h3>最近会话</h3>
          <button class="btn ghost mini refresh" type="button" @click="loadAll">刷新</button>
          <div v-if="!sessions.length" class="empty-side">还没有 AI 会话。</div>
          <button
            v-for="item in sessions.slice(0, 12)"
            :key="item.id"
            type="button"
            class="session-item"
            :class="{ active: item.id === activeSessionId }"
            @click="loadSession(item)"
          >
            <b>{{ item.question }}</b>
            <small>{{ formatTime(item.at) }} · {{ item.model || item.provider || 'AI' }}</small>
          </button>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.ai-assistant-panel { display: grid; gap: 14px; }
.ai-hero { display: flex; align-items: center; justify-content: space-between; gap: 18px; flex-wrap: wrap; }
.ai-hero-text h2 { margin: 0 0 6px; font-size: 20px; }
.ai-hero-text p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.6; max-width: 760px; }
.ai-provider { display: grid; gap: 6px; min-width: 260px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); }
.ai-provider b { font-size: 13px; }
.ai-provider small { color: var(--muted); font-size: 12px; }
.ai-layout { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 14px; align-items: start; }
.ai-loading { color: var(--muted); }
.chat-card { display: grid; gap: 12px; }
.chat-toolbar { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.chat-toolbar h3, .side-card h3 { margin: 0; font-size: 15px; }
.chat-toolbar small { color: var(--muted); font-size: 12px; }
.prompt-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip { border: 1px solid var(--line); background: var(--panel-soft); color: var(--text-soft); border-radius: 999px; padding: 7px 11px; font-size: 12px; cursor: pointer; }
.chip:hover { border-color: var(--accent); color: var(--accent); }
.messages { min-height: 320px; max-height: 56vh; overflow: auto; display: grid; gap: 12px; padding: 4px 2px; }
.empty-chat { margin: auto; text-align: center; color: var(--muted); display: grid; gap: 6px; padding: 30px 12px; }
.empty-chat p { margin: 0; font-size: 13px; }
.chat-message { border: 1px solid var(--line); border-radius: 14px; padding: 12px 14px; background: var(--panel-soft); }
.chat-message.user { border-color: color-mix(in srgb, var(--accent) 35%, var(--line)); background: color-mix(in srgb, var(--accent) 8%, var(--panel-soft)); }
.chat-message header { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
.chat-message header small { color: var(--muted); font-size: 11px; }
.message-content { margin: 0; white-space: pre-wrap; line-height: 1.7; font-size: 13px; }
.tool-call-list { display: grid; gap: 7px; margin-top: 10px; }
.tool-call-row { display: grid; grid-template-columns: 72px minmax(130px, auto) 1fr auto; gap: 8px; align-items: start; padding: 8px; border-radius: 10px; background: var(--panel); border: 1px solid var(--line); }
.tool-call-row.error { border-color: color-mix(in srgb, var(--bad) 45%, var(--line)); }
.tool-call-row code { font-size: 11px; color: var(--accent); word-break: break-all; }
.tool-call-row small { color: var(--text-soft); font-size: 12px; line-height: 1.5; }
.tool-call-row em { color: var(--muted); font-size: 11px; font-style: normal; white-space: nowrap; }
.evidence-list { display: grid; gap: 7px; margin-top: 10px; }
.evidence-row { display: grid; grid-template-columns: 52px minmax(120px, auto) 1fr; gap: 8px; align-items: start; padding: 8px; border-radius: 10px; background: var(--panel); border: 1px solid var(--line); }
.evidence-type { font-size: 11px; color: var(--accent); font-weight: 700; }
.evidence-row code { font-size: 11px; color: var(--text-soft); word-break: break-all; }
.evidence-row small { color: var(--muted); font-size: 12px; line-height: 1.5; }
.chat-composer { display: grid; gap: 8px; }
.chat-composer textarea { width: 100%; border: 1px solid var(--line); border-radius: 13px; background: var(--panel-soft); color: var(--text); padding: 12px; font: inherit; resize: vertical; }
.composer-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.error-text { color: var(--bad); font-size: 12px; }
.ai-side { display: grid; gap: 14px; }
.side-card { display: grid; gap: 10px; }
.side-card .refresh { justify-self: start; }
.side-desc { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
.tool-list { display: grid; gap: 8px; }
.tool-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 10px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); }
.tool-item div { display: grid; gap: 3px; min-width: 0; }
.tool-item b { font-size: 13px; }
.tool-item code { color: var(--muted); font-size: 11px; word-break: break-all; }
.session-item { width: 100%; text-align: left; display: grid; gap: 5px; padding: 10px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--text); cursor: pointer; }
.session-item:hover, .session-item.active { border-color: var(--accent); }
.session-item b { font-size: 12px; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.session-item small { color: var(--muted); font-size: 11px; }
.empty-side { color: var(--muted); font-size: 12px; }
@media (max-width: 980px) {
  .ai-layout { grid-template-columns: 1fr; }
  .messages { max-height: 48vh; }
  .evidence-row, .tool-call-row { grid-template-columns: 1fr; gap: 4px; }
  .tool-call-row em { justify-self: start; }
}
</style>
