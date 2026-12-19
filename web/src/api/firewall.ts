import { api } from './client';

export type FirewallBackend = 'ufw' | 'iptables' | 'nft' | 'firewalld';
export type FirewallAction = 'allow' | 'deny';

export interface FirewallRule {
  id: string;
  backend: FirewallBackend;
  raw: string;
  action: FirewallAction | 'unknown';
  source?: string;
  port?: string;
  protocol?: string;
}

export interface FirewallSnapshot {
  host: { id: string; name: string; host: string; port: number; username: string };
  isRoot: boolean;
  backends: Array<{ id: FirewallBackend; available: boolean; active: boolean }>;
  rules: FirewallRule[];
  raw: Record<FirewallBackend, string>;
}

export interface FirewallRuleInput {
  hostId: string;
  backend: FirewallBackend;
  action: FirewallAction;
  port?: number | string;
  protocol?: 'tcp' | 'udp';
  source?: string;
  ruleId?: string;
  spec?: string;
  raw?: string;
  confirm?: 'APPLY';
}

export interface FirewallWriteResult {
  command: string;
  output: string;
  readbackOk?: boolean;
  readbackRuleId?: string;
  readbackError?: string;
  ruleCount?: number;
}

export function fetchFirewall(hostId: string, signal?: AbortSignal): Promise<FirewallSnapshot> {
  return api<FirewallSnapshot>(`/api/v1/firewall?hostId=${encodeURIComponent(hostId)}`, { signal });
}

export function addFirewallRule(input: FirewallRuleInput): Promise<FirewallWriteResult> {
  return api<FirewallWriteResult>('/api/v1/firewall/rules', { method: 'POST', body: JSON.stringify(input) });
}

export function deleteFirewallRule(input: FirewallRuleInput): Promise<FirewallWriteResult> {
  return api<FirewallWriteResult>('/api/v1/firewall/rules/delete', { method: 'POST', body: JSON.stringify(input) });
}

export interface PortForwardRule {
  chain: string;
  protocol: string;
  source: string;
  destination: string;
  incomingInterface: string;
  outgoingInterface: string;
  target: string;
  raw: string;
}

export interface PortForwardSnapshot {
  available: boolean;
  channel: 'ssh-privileged-readonly' | 'unavailable';
  hostId?: string;
  host?: string;
  generatedAt: string;
  rules: PortForwardRule[];
  raw: string;
  reason?: string;
  errors: string[];
}

export function fetchPortForwards(signal?: AbortSignal): Promise<PortForwardSnapshot> {
  return api<PortForwardSnapshot>('/api/v1/firewall/port-forwards', { signal });
}
