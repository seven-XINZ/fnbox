import { defineStore } from 'pinia';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  deleteNotification,
  type AppNotification,
} from '../api/notifications';
import { useSessionStore } from './session';

interface NotificationState {
  items: AppNotification[];
  unread: number;
  loading: boolean;
  open: boolean;
  connected: boolean;
  ws: WebSocket | null;
  reconnectTimer: number | null;
  manualClose: boolean;
}

export const useNotificationsStore = defineStore('notifications', {
  state: (): NotificationState => ({
    items: [],
    unread: 0,
    loading: false,
    open: false,
    connected: false,
    ws: null,
    reconnectTimer: null,
    manualClose: false,
  }),
  actions: {
    async load(): Promise<void> {
      this.loading = true;
      try {
        const data = await listNotifications(50);
        this.items = data.items;
        this.unread = data.unread;
      } finally {
        this.loading = false;
      }
    },
    async toggleOpen(): Promise<void> {
      this.open = !this.open;
      if (this.open) await this.load();
    },
    async markRead(id: string): Promise<void> {
      await markNotificationRead(id);
      await this.load();
    },
    async markAllRead(): Promise<void> {
      await markAllNotificationsRead();
      await this.load();
    },
    async remove(id: string): Promise<void> {
      await deleteNotification(id);
      await this.load();
    },
    connect(): void {
      if (this.ws || this.reconnectTimer !== null) return;
      const session = useSessionStore();
      if (!session.csrf) return;
      this.manualClose = false;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const base = import.meta.env.BASE_URL.replace(/\/$/, '');
      const url = `${protocol}//${window.location.host}${base}/ws?csrf=${encodeURIComponent(session.csrf)}`;
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => { this.connected = true; };
      ws.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data)) as { type?: string };
          if (message.type === 'notification' || message.type === 'notification.read' || message.type === 'notification.read-all' || message.type === 'notification.delete') {
            void this.load();
          }
        } catch { /* 忽略非 JSON 心跳 */ }
      };
      ws.onclose = () => {
        this.connected = false;
        this.ws = null;
        if (!this.manualClose) {
          this.reconnectTimer = window.setTimeout(() => {
            this.reconnectTimer = null;
            this.connect();
          }, 5000);
        }
      };
      ws.onerror = () => { ws.close(); };
    },
    disconnect(): void {
      this.manualClose = true;
      if (this.reconnectTimer !== null) {
        window.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.ws?.close();
      this.ws = null;
      this.connected = false;
    },
  },
});
