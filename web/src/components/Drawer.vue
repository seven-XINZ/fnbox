<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { useUiStore } from '../stores/ui';

const ui = useUiStore();
const props = withDefaults(defineProps<{
  open: boolean;
  title: string;
  width?: string;
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
}>(), {
  width: '480px',
  closeOnBackdrop: true,
  closeOnEsc: true,
});

const emit = defineEmits<{ close: [] }>();
const titleId = useId();
const panel = ref<HTMLElement | null>(null);
const closeButton = ref<HTMLButtonElement | null>(null);
let previousFocus: HTMLElement | null = null;
let previousOverflow = '';

function focusableElements(): HTMLElement[] {
  if (!panel.value) return [];
  return Array.from(panel.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )).filter((element) => element.offsetParent !== null || element === document.activeElement);
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return;
  if (event.key === 'Escape' && props.closeOnEsc && !ui.confirm.open) {
    event.preventDefault();
    emit('close');
    return;
  }
  if (event.key !== 'Tab') return;
  const items = focusableElements();
  if (items.length === 0) {
    event.preventDefault();
    closeButton.value?.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

watch(() => props.open, async (open) => {
  if (open) {
    previousFocus = document.activeElement as HTMLElement | null;
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    await nextTick();
    closeButton.value?.focus();
  } else {
    document.body.style.overflow = previousOverflow;
    previousFocus?.focus?.();
    previousFocus = null;
  }
});

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (props.open) document.body.style.overflow = previousOverflow;
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="drawer-backdrop"
      @click.self="closeOnBackdrop && emit('close')"
    >
      <aside
        ref="panel"
        class="drawer-panel"
        :style="{ width }"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
      >
        <header class="drawer-head">
          <h2 :id="titleId">{{ title }}</h2>
          <button ref="closeButton" class="drawer-close" type="button" aria-label="关闭抽屉" @click="emit('close')">×</button>
        </header>
        <div class="drawer-body">
          <slot />
        </div>
        <footer v-if="$slots.footer" class="drawer-foot">
          <slot name="footer" />
        </footer>
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
.drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 105;
  display: flex;
  justify-content: flex-end;
  background: rgba(8, 12, 20, .48);
  backdrop-filter: blur(5px);
  animation: drawer-fade .18s var(--ease-out);
}
.drawer-panel {
  width: 100%;
  max-width: calc(100vw - 32px);
  height: 100dvh;
  max-height: 100dvh;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border-left: 1px solid var(--line);
  box-shadow: var(--shadow-lg);
  animation: drawer-in .22s var(--ease-out);
}
.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 17px 20px;
  border-bottom: 1px solid var(--line);
}
.drawer-head h2 { margin: 0; font-size: 17px; letter-spacing: -.01em; }
.drawer-close {
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  font-size: 22px;
  line-height: 1;
}
.drawer-close:hover { background: var(--panel-soft); color: var(--text); }
.drawer-body { flex: 1; min-height: 0; overflow: auto; padding: 18px 20px; }
.drawer-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 13px 20px;
  border-top: 1px solid var(--line);
  background: var(--panel);
}
@keyframes drawer-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes drawer-in { from { transform: translateX(24px); opacity: .4; } to { transform: translateX(0); opacity: 1; } }
@media (max-width: 560px) {
  .drawer-backdrop { align-items: flex-end; }
  .drawer-panel {
    max-width: 100vw;
    width: 100%;
    height: auto;
    max-height: 92dvh;
    border-left: 0;
    border-radius: 18px 18px 0 0;
    animation-name: drawer-up;
  }
  .drawer-body { padding-bottom: calc(18px + env(safe-area-inset-bottom)); }
  .drawer-foot { padding-bottom: calc(13px + env(safe-area-inset-bottom)); }
}
@keyframes drawer-up { from { transform: translateY(28px); opacity: .5; } to { transform: translateY(0); opacity: 1; } }
</style>
