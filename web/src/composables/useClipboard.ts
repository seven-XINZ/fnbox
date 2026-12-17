import { onBeforeUnmount, ref } from 'vue';
import { useUiStore } from '../stores/ui';
import { reportClipboardCopy, type ClipboardScope } from '../api/clipboard';

export interface CopyTextOptions {
  scope?: ClipboardScope;
  source?: string;
  sensitive?: boolean;
  successMessage?: string;
  failureMessage?: string;
  audit?: boolean;
}

export function useClipboard() {
  const ui = useUiStore();
  const copied = ref(false);
  let resetTimer: number | undefined;

  function clearResetTimer(): void {
    if (resetTimer !== undefined) window.clearTimeout(resetTimer);
    resetTimer = undefined;
  }

  async function legacyCopy(text: string): Promise<boolean> {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    let success = false;
    try {
      success = document.execCommand('copy');
    } catch {
      success = false;
    } finally {
      textarea.remove();
    }
    return success;
  }

  async function copyText(text: string, options: CopyTextOptions = {}): Promise<boolean> {
    const value = String(text ?? '');
    if (!value) {
      ui.toast('没有可复制的内容', 'bad');
      return false;
    }

    let success = false;
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        success = true;
      } else {
        success = await legacyCopy(value);
      }
    } catch {
      try {
        success = await legacyCopy(value);
      } catch {
        success = false;
      }
    }

    if (options.audit !== false) {
      void reportClipboardCopy({
        scope: options.scope ?? 'other',
        source: options.source ?? 'frontend',
        sensitive: options.sensitive === true,
        length: value.length,
        success,
      }).catch(() => {
        // 审计失败不得阻断剪贴板操作；服务端审计链路另有集成测试。
      });
    }

    if (success) {
      copied.value = true;
      clearResetTimer();
      resetTimer = window.setTimeout(() => { copied.value = false; }, 1800);
      ui.toast(options.successMessage ?? '已复制到剪贴板', 'ok');
    } else {
      ui.toast(options.failureMessage ?? '剪贴板访问失败，请手动选择文本复制', 'bad');
    }
    return success;
  }

  onBeforeUnmount(clearResetTimer);

  return { copied, copyText };
}
