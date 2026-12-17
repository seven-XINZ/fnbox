import { onBeforeUnmount, ref } from 'vue';

export interface SecretRevealOptions {
  ttlSec?: number;
  onExpire?: (id: string) => void;
}

export const DEFAULT_SECRET_REVEAL_TTL_SEC = 30;
export const MAX_SECRET_REVEAL_TTL_SEC = 300;

export function useSecretReveal(options: SecretRevealOptions = {}) {
  const activeId = ref('');
  const remaining = ref(0);
  let timer: number | undefined;
  let deadline = 0;
  let ttlSec = DEFAULT_SECRET_REVEAL_TTL_SEC;

  function clearTimer(): void {
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
  }

  function removeVisibilityListeners(): void {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('blur', handleWindowBlur);
  }

  function stop(): void {
    clearTimer();
    removeVisibilityListeners();
    activeId.value = '';
    remaining.value = 0;
    deadline = 0;
  }

  function expire(): void {
    const id = activeId.value;
    stop();
    if (id) options.onExpire?.(id);
  }

  function handleVisibilityChange(): void {
    if (document.hidden) expire();
  }

  function handleWindowBlur(): void {
    expire();
  }

  function start(id: string, requestedTtlSec?: number): void {
    stop();
    if (!id) return;
    ttlSec = Math.max(1, Math.min(MAX_SECRET_REVEAL_TTL_SEC, requestedTtlSec ?? options.ttlSec ?? DEFAULT_SECRET_REVEAL_TTL_SEC));
    activeId.value = id;
    remaining.value = ttlSec;
    deadline = Date.now() + ttlSec * 1000;
    timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      remaining.value = left;
      if (left <= 0) expire();
    }, 250);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
  }

  onBeforeUnmount(stop);

  return {
    activeId,
    remaining,
    start,
    stop,
  };
}
