<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Modal from '../../components/Modal.vue';
import StateView from '../../components/StateView.vue';
import { fetchComposeFile, saveComposeFile, upgradeComposeProject, type ComposeFileResponse } from '../../api/docker';
import { useUiStore } from '../../stores/ui';

interface ComposeEditorRow {
  name: string;
  file?: string;
  config?: string;
  folder?: string;
}

const props = defineProps<{
  open: boolean;
  row: ComposeEditorRow | null;
}>();

const emit = defineEmits<{
  close: [];
  saved: [];
}>();

const ui = useUiStore();
const loading = ref(false);
const saving = ref(false);
const upgrading = ref(false);
const error = ref('');
const content = ref('');
const original = ref('');
const meta = ref<ComposeFileResponse | null>(null);
const warnings = ref<string[]>([]);

const dirty = computed(() => content.value !== original.value);
const busy = computed(() => saving.value || upgrading.value);
const lineCount = computed(() => content.value ? content.value.split('\n').length : 0);

async function load(): Promise<void> {
  if (!props.open || !props.row) return;
  loading.value = true;
  error.value = '';
  warnings.value = [];
  content.value = '';
  original.value = '';
  meta.value = null;
  try {
    const data = await fetchComposeFile(props.row.name, props.row.file || undefined);
    meta.value = data;
    content.value = data.content;
    original.value = data.content;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取 Compose 文件失败';
  } finally {
    loading.value = false;
  }
}

async function requestClose(): Promise<void> {
  if (busy.value) return;
  if (dirty.value) {
    const ok = await ui.confirmAction({
      title: '放弃未保存的 Compose 修改？',
      detail: '关闭后当前编辑器中的 YAML 修改不会写入磁盘。',
      confirmLabel: '放弃修改',
      tone: 'danger'
    });
    if (!ok) return;
  }
  emit('close');
}

function onTab(event: KeyboardEvent): void {
  const target = event.target as HTMLTextAreaElement;
  const start = target.selectionStart;
  const end = target.selectionEnd;
  const next = `${content.value.slice(0, start)}  ${content.value.slice(end)}`;
  content.value = next;
  requestAnimationFrame(() => {
    target.selectionStart = target.selectionEnd = start + 2;
  });
}

async function save(andUpgrade: boolean): Promise<void> {
  if (!props.row || busy.value) return;
  if (!content.value.trim()) {
    ui.toast('Compose 内容不能为空', 'bad');
    return;
  }
  const impact = andUpgrade
    ? [
      `目标项目：${props.row.name}；文件：${props.row.file || meta.value?.file || props.row.config || '由项目解析'}`,
      '将先写入 YAML 并回读校验，再执行构建、重启/启动；服务可能短暂中断，配置错误会导致项目启动失败。',
      '保存前在 fnbox 数据目录保留备份；后端独立校验管理员、CSRF、APPLY 确认词、文件路径和审计。',
      '升级结果按步骤返回；部分步骤失败不会自动回滚已写入文件或已完成的容器动作。',
    ]
    : [
      `目标项目：${props.row.name}；文件：${props.row.file || meta.value?.file || props.row.config || '由项目解析'}`,
      '仅写入 Compose 文件，不会自动重启项目；保存前在 fnbox 数据目录保留备份。',
      '后端独立校验管理员、CSRF、APPLY 确认词、YAML 语法、/vol 路径和写后回读一致性。',
    ];
  const ok = await ui.confirmAction({
    title: andUpgrade ? `保存并升级重建「${props.row.name}」？` : `保存 Compose「${props.row.name}」？`,
    detail: andUpgrade
      ? '将先写入 YAML，再执行构建并重启/启动项目；服务可能短暂中断，配置错误会导致项目启动失败。'
      : '仅写入 Compose 文件，不会自动重启项目。保存前会在 fnbox 数据目录保留备份。',
    confirmLabel: andUpgrade ? '保存并升级' : '确认保存',
    tone: andUpgrade ? 'danger' : 'warn',
    impact,
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: 'APPLY',
  });
  if (!ok) return;

  saving.value = true;
  error.value = '';
  try {
    const saved = await saveComposeFile(props.row.name, content.value, props.row.file || undefined);
    meta.value = saved;
    original.value = saved.content;
    warnings.value = saved.warnings ?? [];
    ui.toast('Compose 文件已保存', 'ok');
    emit('saved');

    if (andUpgrade) {
      upgrading.value = true;
      const result = await upgradeComposeProject(props.row.name, saved.file, { build: true, restart: true });
      ui.toast(`升级重建已执行：${result.steps.map((step) => step.action).join(' → ')}`, 'ok');
      emit('saved');
      emit('close');
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存或升级失败';
    ui.toast(error.value, 'bad');
  } finally {
    saving.value = false;
    upgrading.value = false;
  }
}

watch(() => props.open, (open) => {
  if (open) void load();
});
</script>

<template>
  <Modal :open="open" :title="`编辑 Compose · ${row?.name ?? ''}`" width="1040px" @close="requestClose">
    <div class="compose-editor">
      <div class="editor-meta">
        <div class="meta-path mono" :title="meta?.file || row?.config">{{ meta?.file || row?.config || '—' }}</div>
        <div class="meta-tags">
          <span class="meta-pill">{{ meta?.source === 'native' ? '官方文件桥' : '本地文件' }}</span>
          <span class="meta-pill">{{ meta?.bytes ?? 0 }} B</span>
          <span class="meta-pill">{{ lineCount }} 行</span>
        </div>
      </div>

      <StateView
        v-if="loading"
        variant="loading"
        title="正在读取 Compose YAML"
        message="正在解析项目路径、文件内容和可编辑来源。"
      />
      <StateView
        v-else-if="error"
        variant="error"
        title="无法编辑该 Compose 文件"
        :message="error"
        retry-label="重新读取"
        @retry="load"
      />
      <template v-else>
        <textarea
          v-model="content"
          class="yaml-editor"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          @keydown.tab.prevent="onTab"
        ></textarea>
        <div v-if="warnings.length" class="editor-warnings">
          <div v-for="warning in warnings" :key="warning" class="editor-warning">
            <svg class="warning-icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path d="M12 3 2.8 20h18.4L12 3Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
              <path d="M12 10v4M12 17.2v.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
            <span>{{ warning }}</span>
          </div>
        </div>
      </template>

      <div class="editor-actions">
        <span class="help-text">保存仅写文件；“保存并升级”会构建并重启项目。修改前会自动备份到 fnbox 数据目录。</span>
        <div class="button-row">
          <button class="btn ghost" :disabled="busy" @click="requestClose">取消</button>
          <button class="btn" :disabled="busy || loading || !!error" @click="save(false)">
            {{ saving ? '保存中…' : '保存' }}
          </button>
          <button class="btn primary danger-btn" :disabled="busy || loading || !!error" @click="save(true)">
            {{ upgrading ? '升级重建中…' : '保存并升级重建' }}
          </button>
        </div>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.compose-editor { display: grid; gap: 12px; }
.editor-meta { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.meta-path { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 12px; }
.meta-tags { display: flex; gap: 6px; flex-wrap: wrap; }
.meta-pill { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 999px; padding: 2px 9px; font-size: 12px; white-space: nowrap; }
.editor-state, .editor-error { border: 1px solid var(--line); border-radius: var(--radius-sm); padding: 18px; background: var(--panel-soft); color: var(--muted); }
.editor-error { border-color: color-mix(in srgb, var(--bad) 35%, var(--line)); background: var(--bad-soft); color: var(--bad); display: grid; gap: 8px; }
.editor-error p { margin: 0; }
.yaml-editor {
  width: 100%;
  min-height: 56vh;
  resize: vertical;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: #0b1220;
  color: #d7e3f4;
  padding: 14px 16px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  font-size: 13px;
  line-height: 1.65;
  tab-size: 2;
  outline: none;
}
.yaml-editor:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); }
.editor-warnings { display: grid; gap: 5px; color: var(--warn); font-size: 12px; }
.editor-warning { display: flex; align-items: flex-start; gap: 7px; }
.warning-icon { flex: 0 0 auto; margin-top: 2px; }
.editor-actions { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.editor-actions .help-text { flex: 1; min-width: 240px; }
.danger-btn { background: var(--bad); border-color: var(--bad); color: #fff; }
.danger-btn:hover { filter: brightness(1.05); }
@media (max-width: 640px) {
  .yaml-editor { min-height: 48vh; font-size: 12px; }
  .editor-actions { align-items: stretch; }
  .editor-actions .button-row { width: 100%; display: grid; grid-template-columns: 1fr 1fr; }
  .editor-actions .button-row .btn:last-child { grid-column: 1 / -1; }
}
</style>
