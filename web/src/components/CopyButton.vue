<script setup lang="ts">
import { computed } from 'vue';
import { useClipboard, type CopyTextOptions } from '../composables/useClipboard';
import type { ClipboardScope } from '../api/clipboard';

const props = withDefaults(defineProps<{
  text: string;
  label?: string;
  copiedLabel?: string;
  scope?: ClipboardScope;
  source?: string;
  sensitive?: boolean;
  disabled?: boolean;
  size?: 'mini' | 'sm';
}>(), {
  label: '复制',
  copiedLabel: '已复制',
  scope: 'other',
  source: 'copy-button',
  sensitive: false,
  disabled: false,
  size: 'mini',
});

const emit = defineEmits<{
  copied: [];
  failed: [];
}>();

const { copied, copyText } = useClipboard();
const buttonClass = computed(() => ['btn', props.size === 'mini' ? 'mini' : 'sm', copied.value ? 'copied' : ''].filter(Boolean).join(' '));

async function onClick(): Promise<void> {
  if (props.disabled) return;
  const options: CopyTextOptions = {
    scope: props.scope,
    source: props.source,
    sensitive: props.sensitive,
  };
  const success = await copyText(props.text, options);
  if (success) emit('copied');
  else emit('failed');
}
</script>

<template>
  <button
    type="button"
    :class="buttonClass"
    :disabled="disabled"
    :aria-label="label"
    @click="onClick"
  >
    {{ copied ? copiedLabel : label }}
  </button>
</template>

<style scoped>
.btn.copied {
  border-color: var(--ok, #34d399);
  color: var(--ok, #34d399);
}
</style>
