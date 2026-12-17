<script setup lang="ts">
import { computed } from 'vue';

type StateVariant = 'loading' | 'empty' | 'error' | 'forbidden' | 'capability';

const props = withDefaults(defineProps<{
  variant: StateVariant;
  title?: string;
  message?: string;
  retryLabel?: string;
  retryDisabled?: boolean;
  compact?: boolean;
}>(), {
  title: '',
  message: '',
  retryLabel: '重新加载',
  retryDisabled: false,
  compact: false,
});

const emit = defineEmits<{ retry: [] }>();

const defaultTitles: Record<StateVariant, string> = {
  loading: '正在加载…',
  empty: '暂无数据',
  error: '加载失败',
  forbidden: '没有访问权限',
  capability: '当前能力不可用',
};

const resolvedTitle = computed(() => props.title || defaultTitles[props.variant]);
const showDefaultRetry = computed(() => props.variant === 'error');
</script>

<template>
  <div
    class="state-view"
    :class="[`state-${variant}`, { compact }]"
    :role="variant === 'loading' ? 'status' : 'alert'"
    :aria-live="variant === 'loading' ? 'polite' : 'assertive'"
  >
    <div class="state-icon" aria-hidden="true">
      <svg v-if="variant === 'loading'" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <path d="M21 12a9 9 0 1 1-6.2-8.56" />
      </svg>
      <svg v-else-if="variant === 'empty'" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2" />
        <path d="M5 7h14l-1 12H6L5 7Z" />
        <path d="M9 11h6" />
      </svg>
      <svg v-else-if="variant === 'forbidden'" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <rect x="5" y="10" width="14" height="10" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
        <path d="M12 14v3" />
      </svg>
      <svg v-else-if="variant === 'capability'" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 3 3 6v6c0 5 3.8 8 9 9 5.2-1 9-4 9-9V6l-9-3Z" />
        <path d="M12 8v5" />
        <path d="M12 16h.01" />
      </svg>
      <svg v-else viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v5" />
        <path d="M12 16h.01" />
      </svg>
    </div>
    <div class="state-copy">
      <b>{{ resolvedTitle }}</b>
      <p v-if="message">{{ message }}</p>
      <slot name="detail" />
    </div>
    <div v-if="$slots.actions || showDefaultRetry" class="state-actions">
      <slot name="actions">
        <button
          v-if="showDefaultRetry"
          class="btn primary"
          type="button"
          :disabled="retryDisabled"
          @click="emit('retry')"
        >
          {{ retryLabel }}
        </button>
      </slot>
    </div>
  </div>
</template>

<style scoped>
.state-view {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 13px;
  padding: 20px 18px;
  border: 1px dashed var(--line);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--panel-soft) 72%, transparent);
  color: var(--muted);
  text-align: left;
}
.state-view.compact {
  padding: 14px 16px;
}
.state-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--panel);
  border: 1px solid var(--line);
  color: var(--accent);
  flex: 0 0 auto;
}
.state-copy {
  min-width: 0;
  display: grid;
  gap: 4px;
}
.state-copy b {
  color: var(--text);
  font-size: 14px;
}
.state-copy p {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.state-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.state-loading .state-icon svg {
  animation: state-spin 1s linear infinite;
}
.state-empty .state-icon {
  color: var(--muted);
}
.state-error {
  border-style: solid;
  border-color: color-mix(in srgb, var(--bad) 35%, var(--line));
  background: var(--bad-soft);
}
.state-error .state-icon {
  color: var(--bad);
  border-color: color-mix(in srgb, var(--bad) 28%, var(--line));
}
.state-forbidden .state-icon {
  color: var(--warn);
}
.state-capability .state-icon {
  color: var(--warn);
}
@keyframes state-spin {
  to { transform: rotate(360deg); }
}
@media (max-width: 640px) {
  .state-view {
    grid-template-columns: auto 1fr;
    align-items: start;
  }
  .state-actions {
    grid-column: 1 / -1;
  }
  .state-actions .btn {
    min-height: 44px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .state-loading .state-icon svg {
    animation: none;
  }
}
</style>
