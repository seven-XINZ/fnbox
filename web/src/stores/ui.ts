import { defineStore } from 'pinia';

export type ToastKind = 'ok' | 'bad' | 'info';

export interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

export interface ConfirmOptions {
  title: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warn' | 'normal';
}

interface ConfirmState extends ConfirmOptions {
  open: boolean;
  resolve?: (value: boolean) => void;
}

interface UiState {
  toasts: ToastItem[];
  confirm: ConfirmState;
  sidebarOpen: boolean;
}

let toastId = 0;

export const useUiStore = defineStore('ui', {
  state: (): UiState => ({
    toasts: [],
    sidebarOpen: false,
    confirm: { open: false, title: '', tone: 'warn' }
  }),
  actions: {
    toast(message: string, kind: ToastKind = 'ok'): void {
      const id = ++toastId;
      this.toasts.push({ id, message, kind });
      window.setTimeout(() => this.dismissToast(id), 4200);
    },
    dismissToast(id: number): void {
      this.toasts = this.toasts.filter((item) => item.id !== id);
    },
    confirmAction(options: ConfirmOptions): Promise<boolean> {
      if (this.confirm.open) this.confirm.resolve?.(false);
      return new Promise((resolve) => {
        this.confirm = {
          open: true,
          title: options.title,
          detail: options.detail ?? '此操作会立即生效。请确认目标无误，确认后结果写入审计。',
          confirmLabel: options.confirmLabel ?? '确认',
          cancelLabel: options.cancelLabel ?? '取消',
          tone: options.tone ?? 'warn',
          resolve
        };
      });
    },
    resolveConfirm(value: boolean): void {
      this.confirm.resolve?.(value);
      this.confirm.open = false;
      this.confirm.resolve = undefined;
    },
    toggleSidebar(open?: boolean): void {
      this.sidebarOpen = open ?? !this.sidebarOpen;
    }
  }
});
