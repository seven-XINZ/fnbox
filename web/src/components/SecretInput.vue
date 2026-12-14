<script setup lang="ts">
import { ref } from 'vue';

const props = withDefaults(defineProps<{
  modelValue: string;
  placeholder?: string;
  autocomplete?: string;
  maxlength?: number;
  disabled?: boolean;
  name?: string;
  id?: string;
  mono?: boolean;
}>(), {
  placeholder: '',
  autocomplete: 'new-password',
  maxlength: 500,
  disabled: false,
  name: '',
  id: '',
  mono: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const visible = ref(false);

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value);
}
</script>

<template>
  <div class="secret-input" :class="{ mono: props.mono }">
    <input
      :id="props.id || undefined"
      :name="props.name || undefined"
      :value="props.modelValue"
      :type="visible ? 'text' : 'password'"
      :placeholder="props.placeholder"
      :autocomplete="props.autocomplete"
      :maxlength="props.maxlength"
      :disabled="props.disabled"
      @input="onInput"
    />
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
.secret-input {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
}

.secret-input input {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel-soft);
  color: var(--text);
  padding: 9px 38px 9px 10px;
  font-size: 13px;
  outline: none;
  transition: border-color .16s ease, box-shadow .16s ease;
}

.secret-input input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.secret-input.mono input {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

.eye-btn {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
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
