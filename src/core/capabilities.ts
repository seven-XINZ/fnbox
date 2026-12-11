import fs from 'node:fs';
import { T1_SOCKET, DOCKER_SOCKET } from '../config.js';
import { docker } from '../adapters/t3.js';
import { t4 } from '../adapters/t4.js';
import { status as t5Status } from '../adapters/t5.js';

export type CapLayer = 't5' | 't3' | 't1' | 't2' | 't4' | 't0';
export interface CapState { ok: boolean; reason: string; detail: string; at: string; tier?: number }
export type Capabilities = Record<CapLayer, CapState>;
const cache = new Map<string, { at: number; value: Capabilities }>();

function state(ok: boolean, reason: string, detail = '', tier?: number): CapState {
  const s: CapState = { ok, reason, detail, at: new Date().toISOString() };
  if (tier !== undefined) s.tier = tier;
  return s;
}

export async function probe(uid = ''): Promise<Capabilities> {
  const key = uid || 'anonymous';
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const t5 = uid ? t5Status(uid) : null;
  const t1Ok = Boolean(process.env.TRIM_API_TOKEN) && fs.existsSync(T1_SOCKET);
  let t3Ok = false;
  let t3Reason = 'docker.sock 不存在或不可访问';
  if (fs.existsSync(DOCKER_SOCKET)) {
    try { await docker.ping(); t3Ok = true; t3Reason = 'docker.sock 可读写'; }
    catch (e) { t3Reason = e instanceof Error ? e.message : 'Docker 探测失败'; }
  }
  const legacy = t4.available();
  const value: Capabilities = {
    t5: state(Boolean(t5?.authorized), t5?.authorized ? `飞牛账号授权可用（${t5?.tier ?? 0} 级）` : (t5?.error ?? '未授权飞牛账号'), t5?.endpoint ?? 'OAuth PKCE'),
    t3: state(t3Ok, t3Reason, DOCKER_SOCKET),
    t1: state(t1Ok, t1Ok ? '开放 API 可用' : '缺少 TRIM_API_TOKEN 或 apiscope socket', T1_SOCKET),
    t2: state(fs.existsSync('/proc/stat'), fs.existsSync('/proc/stat') ? '只读系统采集可用' : '/proc 不可读', '/proc,/sys'),
    t4: state(legacy.ok, legacy.reason, '/usr/trim'),
    t0: state(true, '应用自身只读兜底', 'var/, etc/'),
  };
  cache.set(key, { at: Date.now(), value });
  return value;
}

export function clearCapabilityCache(): void { cache.clear(); }

export function requireCap(caps: Capabilities, layer: CapLayer, hint: string): void {
  if (!caps[layer].ok) throw new Error(`CAP:${layer}:${hint}`);
}

export function firstUsable(caps: Capabilities, chain: CapLayer[]): CapLayer | null {
  for (const layer of chain) if (caps[layer].ok) return layer;
  return null;
}
