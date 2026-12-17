import { defineStore } from 'pinia';
import { api, setCsrfToken } from '../api/client';

export interface Principal {
  uid: string;
  username: string;
  isAdmin: boolean;
  source: string;
}

export interface NavPage {
  id: string;
  title: string;
  group: string;
  tabs?: string[];
}

interface SessionResponse {
  principal: Principal;
  csrf: string;
  version: string;
  settings?: Record<string, unknown>;
}

interface NavResponse {
  groups: Array<{ name: string; pages: string[] }>;
  pages: NavPage[];
}

interface SessionState {
  booted: boolean;
  loading: boolean;
  error: string;
  principal: Principal | null;
  csrf: string;
  version: string;
  settings: Record<string, unknown> | null;
  pages: NavPage[];
}

let bootPromise: Promise<void> | null = null;

export const useSessionStore = defineStore('session', {
  state: (): SessionState => ({
    booted: false,
    loading: false,
    error: '',
    principal: null,
    csrf: '',
    version: '',
    settings: null,
    pages: []
  }),
  getters: {
    groups(state): Array<{ name: string; pages: NavPage[] }> {
      const order: string[] = [];
      const map = new Map<string, NavPage[]>();
      for (const page of state.pages) {
        if (!map.has(page.group)) {
          map.set(page.group, []);
          order.push(page.group);
        }
        map.get(page.group)?.push(page);
      }
      return order.map((name) => ({ name, pages: map.get(name) ?? [] }));
    }
  },
  actions: {
    markUnauthorized(message = '登录会话已失效，请重新进入 fnbox 或刷新页面。'): void {
      this.principal = null;
      this.csrf = '';
      this.version = '';
      this.settings = null;
      this.pages = [];
      this.booted = false;
      this.loading = false;
      this.error = message;
      setCsrfToken('');
    },
    async boot(): Promise<void> {
      if (this.booted) return;
      if (bootPromise) return bootPromise;
      this.loading = true;
      this.error = '';
      bootPromise = (async () => {
        try {
          const session = await api<SessionResponse>('/api/v1/session');
          this.principal = session.principal;
          this.csrf = session.csrf;
          this.version = session.version;
          this.settings = session.settings ?? null;
          setCsrfToken(session.csrf);
          const nav = await api<NavResponse>('/api/v1/nav');
          this.pages = nav.pages;
          this.booted = true;
        } catch (error) {
          this.error = error instanceof Error ? error.message : '会话初始化失败';
        } finally {
          this.loading = false;
          bootPromise = null;
        }
      })();
      return bootPromise;
    }
  }
});
