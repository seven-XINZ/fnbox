import { onBeforeUnmount, ref } from 'vue';

export interface AsyncRunOptions {
  throwOnError?: boolean;
  resetDataOnRun?: boolean;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'AbortError'
    : typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError';
}

export function useAsyncState<T>(initialData: T | null = null) {
  const data = ref<T | null>(initialData);
  const loading = ref(false);
  const error = ref('');
  const errorStatus = ref<number | undefined>(undefined);
  let sequence = 0;
  let controller: AbortController | null = null;

  function reset(): void {
    sequence += 1;
    controller?.abort();
    controller = null;
    loading.value = false;
    error.value = '';
    errorStatus.value = undefined;
    data.value = initialData;
  }

  async function run(task: (signal: AbortSignal) => Promise<T>, options: AsyncRunOptions = {}): Promise<T | undefined> {
    const requestId = ++sequence;
    controller?.abort();
    const currentController = new AbortController();
    controller = currentController;
    loading.value = true;
    error.value = '';
    if (options.resetDataOnRun) data.value = initialData;

    try {
      const result = await task(currentController.signal);
      if (requestId !== sequence) return undefined;
      data.value = result;
      return result;
    } catch (caught) {
      if (requestId !== sequence || isAbortError(caught)) return undefined;
      const message = caught instanceof Error ? caught.message : '请求失败，请稍后重试';
      error.value = message;
      errorStatus.value = typeof caught === 'object' && caught !== null
        ? (caught as { status?: number }).status
        : undefined;
      if (options.throwOnError !== false) throw caught;
      return undefined;
    } finally {
      if (requestId === sequence) {
        loading.value = false;
        controller = null;
      }
    }
  }

  onBeforeUnmount(reset);

  return { data, loading, error, errorStatus, run, reset };
}
