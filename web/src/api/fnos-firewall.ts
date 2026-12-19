import { api } from './client';

export interface FnosFirewallRule {
  id: string;
  profile: string;
  direction: 'inbound' | 'outbound' | 'unknown';
  directionRaw: number | string;
  protocol: 'tcp' | 'udp' | 'all' | 'unknown';
  protocolRaw: number | string;
  action: 'allow' | 'deny' | 'unknown';
  enabled: boolean;
  ports: { type: 'list' | 'range' | 'unknown'; text: string; values: number[]; from?: number; to?: number };
  source: { text: string; ip?: string; cidr?: string };
  priority: number;
  memo: string;
  raw: Record<string, unknown>;
}

export interface FnosFirewallSnapshot {
  at: string;
  available: boolean;
  source: string;
  profiles: Array<Record<string, unknown>>;
  rules: FnosFirewallRule[];
  interfaces: unknown;
  services: unknown;
  errors: string[];
  readOnly?: boolean;
  writable?: boolean;
  channel?: string;
  hostId?: string;
  writeHostId?: string;
}

export interface FnosIpBlockerEntry {
  ip: string;
  banBegin?: string | number;
  banEnd?: string | number;
  remaining?: string;
  raw: Record<string, unknown>;
}

export interface FnosIpBlockerSnapshot {
  at: string;
  available: boolean;
  source: string;
  deny: FnosIpBlockerEntry[];
  allow: FnosIpBlockerEntry[];
  autoRule: Record<string, unknown> | null;
  errors: string[];
  readOnly?: boolean;
  writable?: boolean;
  channel?: string;
  hostId?: string;
}

export interface FnosBatchResult {
  endpoint: string;
  requested: number;
  succeeded: number;
  failed: number;
  results: unknown[];
  readbackOk?: boolean;
  readbackError?: string | undefined;
}

export interface FnosFirewallRuleInput {
  profile?: string;
  ifname?: string;
  direction: 0 | 1;
  protocol: 0 | 1 | 2 | 3 | 4;
  action: boolean;
  sourceType?: 0 | 1 | 2;
  source?: string;
  cidr?: string;
  country?: string;
  ports?: number[];
  portFrom?: number;
  portTo?: number;
  memo?: string;
  enable?: boolean;
  confirm?: 'APPLY';
}

export interface FnosFirewallWriteResult {
  backup: string;
  saved: Record<string, unknown>;
  after?: FnosFirewallSnapshot | null;
  readbackOk?: boolean;
  readbackError?: string | undefined;
}

export interface FnosSshProbeResult {
  hostId: string;
  host: string;
  username: string;
  privilegeMode: 'direct' | 'sudo';
  code: number;
  ok: boolean;
  stdout: string;
  stderr: string;
  sections: Record<string, string>;
}

export function fetchFnosFirewall(hostId?: string): Promise<FnosFirewallSnapshot> {
  const query = hostId ? `?hostId=${encodeURIComponent(hostId)}` : '';
  return api<FnosFirewallSnapshot>(`/api/v1/firewall/fnos${query}`);
}

export function probeFnosSecurityViaSsh(hostId: string): Promise<FnosSshProbeResult> {
  return api<FnosSshProbeResult>('/api/v1/firewall/fnos/ssh-probe', { method: 'POST', body: JSON.stringify({ hostId }) });
}

export function setFnosFirewallEnabled(enable: boolean, confirm: 'APPLY', hostId?: string): Promise<FnosFirewallWriteResult> {
  return api('/api/v1/firewall/fnos/enable', { method: 'POST', body: JSON.stringify({ enable, confirm, hostId }) });
}

export function addFnosFirewallRule(input: FnosFirewallRuleInput, hostId?: string): Promise<FnosFirewallWriteResult> {
  return api('/api/v1/firewall/fnos/rules', { method: 'POST', body: JSON.stringify({ ...input, hostId }) });
}

export function fetchFnosIpBlocker(hostId?: string): Promise<FnosIpBlockerSnapshot> {
  const query = hostId ? `?hostId=${encodeURIComponent(hostId)}` : '';
  return api<FnosIpBlockerSnapshot>(`/api/v1/firewall/ipblocker${query}`);
}

export function deleteFnosDenyIps(ips: string[], hostId?: string, confirm: 'APPLY' = 'APPLY'): Promise<FnosBatchResult> {
  return api('/api/v1/firewall/ipblocker/deny/delete', { method: 'POST', body: JSON.stringify({ ips, hostId, confirm }) });
}

export function deleteFnosAllowIps(ips: string[], hostId?: string, confirm: 'APPLY' = 'APPLY'): Promise<FnosBatchResult> {
  return api('/api/v1/firewall/ipblocker/allow/delete', { method: 'POST', body: JSON.stringify({ ips, hostId, confirm }) });
}

export function addFnosDenyIps(ips: string[], banPeriod: number, hostId?: string, confirm: 'APPLY' = 'APPLY'): Promise<FnosBatchResult> {
  return api('/api/v1/firewall/ipblocker/deny/add', { method: 'POST', body: JSON.stringify({ ips, banPeriod, hostId, confirm }) });
}

export function addFnosAllowIps(ips: string[], hostId?: string, confirm: 'APPLY' = 'APPLY'): Promise<FnosBatchResult> {
  return api('/api/v1/firewall/ipblocker/allow/add', { method: 'POST', body: JSON.stringify({ ips, hostId, confirm }) });
}

export function saveFnosAutoBlockRule(input: { enable?: boolean; time?: number; failedCount?: number; banPeriod?: number; confirm?: 'APPLY' }, hostId?: string): Promise<{ result: unknown; readbackOk?: boolean; readbackError?: string }> {
  return api('/api/v1/firewall/ipblocker/auto-rule', { method: 'POST', body: JSON.stringify({ ...input, hostId, confirm: input.confirm ?? 'APPLY' }) });
}
