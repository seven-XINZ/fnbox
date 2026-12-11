import { defineStore } from 'pinia';
import { fetchSitesSnapshot, type OpenRestySnapshot, type SiteInfo } from '../api/sites';

interface SitesState {
  snapshot: OpenRestySnapshot | null;
  loading: boolean;
  error: string;
  lastUpdated: string;
}

export const useSitesStore = defineStore('sites', {
  state: (): SitesState => ({
    snapshot: null,
    loading: false,
    error: '',
    lastUpdated: ''
  }),
  getters: {
    sites(state): SiteInfo[] {
      return state.snapshot?.sites ?? [];
    },
    globals(state): SiteInfo[] {
      return state.snapshot?.globals ?? [];
    },
    running(state): boolean {
      return state.snapshot?.container?.state === 'running';
    },
    httpsCount(state): number {
      return [...(state.snapshot?.sites ?? []), ...(state.snapshot?.globals ?? [])].filter((site) => site.tls).length;
    }
  },
  actions: {
    async load(options: { soft?: boolean; refresh?: boolean } = {}): Promise<void> {
      if (!options.soft) this.loading = true;
      this.error = '';
      try {
        this.snapshot = await fetchSitesSnapshot(options.refresh === true);
        this.lastUpdated = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      } catch (error) {
        this.error = error instanceof Error ? error.message : '站点数据加载失败';
      } finally {
        this.loading = false;
      }
    },
    patchSite(file: string, patch: Partial<SiteInfo>): void {
      const apply = (rows: SiteInfo[]) => {
        const target = rows.find((row) => row.file === file);
        if (target) Object.assign(target, patch);
      };
      if (this.snapshot) {
        apply(this.snapshot.sites);
        apply(this.snapshot.globals);
      }
    }
  }
});
