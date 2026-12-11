import { defineStore } from 'pinia';
import { fetchCertBundle, type DnsAccount, type ManagedCert } from '../api/certs';

interface CertsState {
  certificates: ManagedCert[];
  dnsAccounts: DnsAccount[];
  loading: boolean;
  error: string;
  lastUpdated: string;
}

export const useCertsStore = defineStore('certs', {
  state: (): CertsState => ({
    certificates: [],
    dnsAccounts: [],
    loading: false,
    error: '',
    lastUpdated: ''
  }),
  getters: {
    groupedCertificates(state): ManagedCert[] {
      const groups = new Map<string, ManagedCert>();
      for (const cert of state.certificates) {
        const key = cert.fingerprint || cert.subject || cert.domain;
        const existing = groups.get(key);
        if (!existing) {
          groups.set(key, {
            ...cert,
            copies: 1,
            groupDomains: [cert.domain],
            sites: [...cert.sites],
            altNames: [...cert.altNames]
          });
          continue;
        }
        existing.copies = (existing.copies ?? 1) + 1;
        existing.groupDomains = [...new Set([...(existing.groupDomains ?? []), cert.domain])];
        existing.sites = [...new Set([...existing.sites, ...cert.sites])];
        existing.altNames = [...new Set([...existing.altNames, ...cert.altNames])];
        if (!existing.note && cert.note) existing.note = cert.note;
        existing.autoRenew = existing.autoRenew || cert.autoRenew;
      }
      return [...groups.values()].sort((a, b) => (a.subject || a.domain).localeCompare(b.subject || b.domain));
    },
    validCount(): number {
      return this.groupedCertificates.filter((cert) => cert.state === 'ok').length;
    },
    expiringCount(): number {
      return this.groupedCertificates.filter((cert) => cert.state === 'warn').length;
    },
    badCount(): number {
      return this.groupedCertificates.filter((cert) => cert.state === 'bad').length;
    }
  },
  actions: {
    async load(options: { soft?: boolean } = {}): Promise<void> {
      if (!options.soft) this.loading = true;
      this.error = '';
      try {
        const bundle = await fetchCertBundle();
        this.certificates = bundle.certificates;
        this.dnsAccounts = bundle.dnsAccounts;
        this.lastUpdated = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      } catch (error) {
        this.error = error instanceof Error ? error.message : '证书数据加载失败';
      } finally {
        this.loading = false;
      }
    },
    patchCert(domain: string, patch: Partial<ManagedCert>): void {
      const target = this.certificates.find((cert) => cert.domain === domain);
      if (target) Object.assign(target, patch);
    }
  }
});
