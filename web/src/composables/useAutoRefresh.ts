import { onBeforeUnmount, onMounted, ref } from 'vue';

interface AutoRefreshOptions {
  intervalMs?: number;
  immediate?: boolean;
  enabled?: () => boolean;
}

/**
 * 页面级静默自动刷新：
 * - 页面隐藏时不请求；
 * - 上一次请求未结束时不叠加；
 * - 组件卸载时清理定时器。
 */
export function useAutoRefresh(fn: () => unknown | Promise<unknown>, intervalMs?: number, options?: AutoRefreshOptions): void;
export function useAutoRefresh(fn: () => unknown | Promise<unknown>, options?: AutoRefreshOptions): void;
export function useAutoRefresh(
  fn: () => unknown | Promise<unknown>,
  second?: number | AutoRefreshOptions,
  third?: AutoRefreshOptions
): void {
  const options: AutoRefreshOptions = typeof second === 'number'
    ? { ...(third ?? {}), intervalMs: second }
    : (second ?? {});
  const intervalMs = options.intervalMs ?? 15_000;
  const immediate = options.immediate ?? false;
  const enabled = options.enabled ?? (() => true);
  const timer = ref<ReturnType<typeof setInterval> | undefined>(undefined);
  let running = false;

  async function tick(): Promise<void> {
    if (running || document.hidden || !enabled()) return;
    running = true;
    try {
      await fn();
    } catch {
      // 自动刷新失败不打断当前页面，下一个周期继续重试。
    } finally {
      running = false;
    }
  }

  function start(): void {
    stop();
    timer.value = setInterval(() => void tick(), intervalMs);
  }

  function stop(): void {
    if (timer.value) clearInterval(timer.value);
    timer.value = undefined;
  }

  onMounted(() => {
    if (immediate) void tick();
    start();
  });

  onBeforeUnmount(stop);

  return { start, stop, tick };
}
