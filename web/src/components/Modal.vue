<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useUiStore } from '../stores/ui';

const ui = useUiStore();
const props = withDefaults(defineProps<{
  open: boolean;
  title: string;
  width?: string;
}>(), { width: '560px' });

const emit = defineEmits<{ close: [] }>();
const closeButton = ref<HTMLButtonElement | null>(null);
let previousFocus: HTMLElement | null = null;

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open && !ui.confirm.open) emit('close');
}

watch(() => props.open, async (open) => {
  if (open) {
    previousFocus = document.activeElement as HTMLElement | null;
    await nextTick();
    closeButton.value?.focus();
  } else {
    previousFocus?.focus?.();
    previousFocus = null;
  }
});

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal-backdrop" @click.self="emit('close')">
      <section class="modal-panel" :style="{ maxWidth: width }" role="dialog" aria-modal="true">
        <header class="modal-head">
          <h2>{{ title }}</h2>
          <button ref="closeButton" class="modal-close" type="button" aria-label="关闭" @click="emit('close')">×</button>
        </header>
        <div class="modal-body">
          <slot />
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(8, 12, 20, .48);
  backdrop-filter: blur(5px);
  animation: modal-fade .18s var(--ease-out);
}
.modal-panel {
  width: 100%;
  min-width: 0;
  max-width: calc(100vw - 40px);
  max-height: min(86vh, 760px);
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow-lg);
  animation: modal-in .2s var(--ease-out);
}
.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 17px 19px;
  border-bottom: 1px solid var(--line);
}
.modal-head h2 { margin: 0; font-size: 17px; letter-spacing: -.01em; }
.modal-close {
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--muted);
  font-size: 22px;
  line-height: 1;
}
.modal-close:hover { background: var(--panel-soft); color: var(--text); }
.modal-body { padding: 18px 19px; min-width: 0; overflow: auto; }
@keyframes modal-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes modal-in { from { opacity: 0; transform: translateY(10px) scale(.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
@media (max-width: 560px) {
  .modal-backdrop { padding: 0; align-items: end; }
  .modal-panel { max-width: 100vw; max-height: 92vh; border-radius: 18px 18px 0 0; }
  .modal-body { padding-bottom: calc(18px + env(safe-area-inset-bottom)); }
}
</style>
