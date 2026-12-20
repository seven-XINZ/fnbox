import { api } from './client';

export interface PublicNotifySettings {
  enabled?: boolean;
  webhookUrl?: string;
}

export interface PublicSettings {
  notify?: PublicNotifySettings;
  [key: string]: unknown;
}

export function fetchSettings(signal?: AbortSignal): Promise<PublicSettings> {
  return api<PublicSettings>('/api/v1/settings', { signal });
}
