import { defineStore } from 'pinia';
import { createSshHost, deleteSshHost, listSshHosts, updateSshHost, type SshHost, type SshHostInput } from '../api/ssh';

interface SshState {
  hosts: SshHost[];
  loading: boolean;
  error: string;
}

export const useSshStore = defineStore('ssh', {
  state: (): SshState => ({ hosts: [], loading: false, error: '' }),
  actions: {
    async load(silent = false): Promise<void> {
      if (!silent) this.loading = true;
      this.error = '';
      try {
        this.hosts = await listSshHosts();
      } catch (error) {
        this.error = error instanceof Error ? error.message : 'SSH 主机列表加载失败';
      } finally {
        this.loading = false;
      }
    },
    async save(input: SshHostInput, id?: string): Promise<SshHost> {
      const saved = id ? await updateSshHost(id, input) : await createSshHost(input);
      const index = this.hosts.findIndex((host) => host.id === saved.id);
      if (index >= 0) this.hosts[index] = saved;
      else this.hosts.unshift(saved);
      this.hosts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return saved;
    },
    async remove(id: string): Promise<void> {
      await deleteSshHost(id);
      this.hosts = this.hosts.filter((host) => host.id !== id);
    },
    patchConnected(id: string, at: string): void {
      const host = this.hosts.find((item) => item.id === id);
      if (host) host.lastConnectedAt = at;
    }
  }
});
