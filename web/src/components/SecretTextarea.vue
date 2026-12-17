<script setup lang="ts">
import { computed, ref } from 'vue';

const props = withDefaults(defineProps<{
  modelValue: string;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
  name?: string;
  id?: string;
  autocomplete?: string;
}>(), {
  placeholder: '',
  rows: 5,
  disabled: false,
  name: '',
  id: '',
  autocomplete: 'off',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const visible = ref(false);
const maskedDisplay = computed(() => {
  if (!props.modelValue) return '';
  return `••••••••••••（已输入 ${props.modelValue.length} 个字符；点击眼睛查看或编辑）`;
});

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLTextAreaElement).value);
}
</script>

<template>
  <div class="secret-textarea">
    <textarea
      v-if="visible"
      :id="props.id || undefined"
      :name="props.name || undefined"
      :value="props.modelValue"
      :rows="props.rows"
      :placeholder="props.placeholder"
      :autocomplete="props.autocomplete"
      :disabled="props.disabled"
      spellcheck="false"
      class="secret-textarea-control"
      @input="onInput"
    ></textarea>
    <textarea
      v-else
      :id="props.id || undefined"
      :name="props.name || undefined"
      :value="maskedDisplay"
      :rows="props.rows"
      :placeholder="props.placeholder"
      :disabled="props.disabled"
      readonly
      spellcheck="false"
      class="secret-textarea-control secret-textarea-masked"
      aria-readonly="true"
    ></textarea>
    <button
      type="button"
      class="eye-btn"
      :disabled="props.disabled"
      :title="visible ? '隐藏密钥' : '显示密钥'"
      :aria-label="visible ? '隐藏密钥' : '显示密钥'"
      :aria-pressed="visible"
      @click="visible = !visible"
    >
      <svg v-if="!visible" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      <svg v-else viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 3l18 18" />
        <path d="M10.6 5.1A9.7 9.7 0 0 1 12 5c6.5 0 10 7 10 7a17.4 17.4 0 0 1-3.2 4.1M6.2 6.2A17.2 17.2 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 4.2-.9" />
        <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.secret-textarea {
  position: relative;
  width: 100%;
  min-width: 0;
}
.secret-textarea-control {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel-soft);
  color: var(--text);
  padding: 9px 38px 9px 10px;
  font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  outline: none;
  resize: vertical;
  transition: border-color .16s ease, box-shadow .16s ease;
}
.secret-textarea-control:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.secret-textarea-masked {
  color: var(--muted);
  cursor: default;
}
.eye-btn {
  position: absolute;
  right: 6px;
  top: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.eye-btn:hover:not(:disabled) {
  color: var(--accent);
  background: var(--accent-soft);
}
.eye-btn:disabled {
  cursor: wait;
  opacity: .6;
}
</style>
