import { AppError } from '../core/errors.js';
import { getSettings, saveSettings } from '../core/settings.js';
import { deleteCredential, hasCredential, resolveCredentialSecret, upsertCredential } from './credentials.js';

export const NOTIFY_WEBHOOK_CREDENTIAL_ID = 'notify-webhook';

export function normalizeWebhookUrl(input: unknown): string {
  const value = String(input ?? '').trim().slice(0, 1000);
  if (!value) return '';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new AppError('FNBOX_BAD_REQUEST', 'Webhook 地址不合法', '请输入 http(s):// 开头的完整 URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError('FNBOX_BAD_REQUEST', 'Webhook 协议不支持', '仅允许 http 或 https');
  }
  return value;
}

export function resolveNotifyWebhookUrl(): string {
  return resolveCredentialSecret(NOTIFY_WEBHOOK_CREDENTIAL_ID) ?? getSettings().notify.webhookUrl ?? '';
}

export function saveNotifyWebhook(input: unknown, actor = 'system'): { hasWebhook: boolean; masked: string } {
  const url = normalizeWebhookUrl(input);
  if (!url) throw new AppError('FNBOX_BAD_REQUEST', 'Webhook 地址不能为空', '填写完整 http(s):// URL，或使用清空操作');
  upsertCredential({
    id: NOTIFY_WEBHOOK_CREDENTIAL_ID,
    kind: 'webhook',
    label: '通知 Webhook',
    secret: url,
  }, actor);
  const current = getSettings();
  saveSettings({ notify: { ...current.notify, webhookUrl: '' } });
  return { hasWebhook: true, masked: '••••••' };
}

export function clearNotifyWebhook(actor = 'system'): { hasWebhook: boolean } {
  if (hasCredential(NOTIFY_WEBHOOK_CREDENTIAL_ID)) {
    deleteCredential(NOTIFY_WEBHOOK_CREDENTIAL_ID, actor);
  }
  const current = getSettings();
  if (current.notify.webhookUrl) {
    saveSettings({ notify: { ...current.notify, webhookUrl: '' } });
  }
  return { hasWebhook: false };
}

export function migrateNotifyWebhook(actor = 'system'): { migrated: number; cleared: number; invalid?: boolean } {
  const legacyUrl = getSettings().notify.webhookUrl;
  if (!legacyUrl) return { migrated: 0, cleared: 0 };
  if (resolveCredentialSecret(NOTIFY_WEBHOOK_CREDENTIAL_ID)) {
    const current = getSettings();
    saveSettings({ notify: { ...current.notify, webhookUrl: '' } });
    return { migrated: 0, cleared: 1 };
  }
  const url = normalizeWebhookUrl(legacyUrl);
  if (!url) return { migrated: 0, cleared: 0, invalid: true };
  saveNotifyWebhook(url, actor);
  return { migrated: 1, cleared: 1 };
}

export async function testNotifyWebhook(): Promise<{ status: number; ok: boolean }> {
  const settings = getSettings();
  const url = resolveNotifyWebhookUrl();
  if (!settings.notify.enabled || !url) {
    throw new AppError('FNBOX_BAD_REQUEST', 'Webhook 未启用或地址为空', '先在通知渠道中保存并启用 Webhook');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `fnbox 测试通知 ${new Date().toISOString()}`, source: 'fnbox', version: '1.6.4' }),
      signal: controller.signal,
    });
    return { status: response.status, ok: response.ok };
  } catch {
    throw new AppError('FNBOX_INTERNAL', 'Webhook 发送失败', '检查地址、网络和目标服务状态；详细错误已记录到服务端日志');
  } finally {
    clearTimeout(timer);
  }
}
