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
  impact?: string[];
  requireConfirmWord?: boolean;
  confirmWord?: string;
  confirmWordLabel?: string;
  onConfirm?: () => Promise<void>;
}

interface ConfirmState extends ConfirmOptions {
  open: boolean;
  resolve?: (value: boolean) => void;
  wordInput: string;
  error: string;
  busy: boolean;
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
    confirm: { open: false, title: '', tone: 'warn', wordInput: '', error: '', busy: false, impact: [] }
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
    setConfirmWordInput(value: string): void {
      this.confirm.wordInput = value;
      if (this.confirm.error) this.confirm.error = '';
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
          impact: options.impact ?? [],
          requireConfirmWord: options.requireConfirmWord ?? false,
          confirmWord: options.confirmWord ?? '',
          confirmWordLabel: options.confirmWordLabel ?? '确认词',
          onConfirm: options.onConfirm,
          wordInput: '',
          error: '',
          busy: false,
          resolve
        };
      });
    },
    async submitConfirm(): Promise<void> {
      if (!this.confirm.open || this.confirm.busy) return;
      if (this.confirm.requireConfirmWord) {
        const expected = this.confirm.confirmWord ?? '';
        if (this.confirm.wordInput.trim() !== expected) {
          this.confirm.error = `请输入准确的${this.confirm.confirmWordLabel}「${expected}」后再继续`;
          return;
        }
      }
      if (this.confirm.onConfirm) {
        this.confirm.busy = true;
        this.confirm.error = '';
        try {
          await this.confirm.onConfirm();
          this.resolveConfirm(true);
        } catch (error) {
          this.confirm.busy = false;
          this.confirm.error = error instanceof Error ? error.message : '操作失败，请稍后重试';
        }
        return;
      }
      this.resolveConfirm(true);
    },
    resolveConfirm(value: boolean): void {
      if (this.confirm.busy && !value) return;
      this.confirm.resolve?.(value);
      this.confirm.open = false;
      this.confirm.resolve = undefined;
      this.confirm.busy = false;
      this.confirm.wordInput = '';
      this.confirm.error = '';
    },
    toggleSidebar(open?: boolean): void {
      this.sidebarOpen = open ?? !this.sidebarOpen;
    }
  }
});
