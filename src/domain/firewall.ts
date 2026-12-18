import crypto from 'node:crypto';
import net from 'node:net';
import { Client, type ConnectConfig } from 'ssh2';
import { AppError } from '../core/errors.js';
import { audit } from '../core/store.js';
import { getSshHostForConnect } from './ssh-hosts.js';

export type FirewallBackend = 'ufw' | 'iptables' | 'nft' | 'firewalld';
export type FirewallAction = 'allow' | 'deny';

export interface FirewallRule {
  id: string;
  backend: FirewallBackend;
  raw: string;
  action: FirewallAction | 'unknown';
  source?: string | undefined;
  port?: string | undefined;
  protocol?: string | undefined;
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
  confirm?: 'APPLY' | string;
}

function bad(message: string, hint = ''): never {
  throw new AppError('FNBOX_BAD_REQUEST', message, hint);
}

function connectSsh(hostId: string): Promise<Client> {
  const host = getSshHostForConnect(hostId);
  return new Promise((resolve, reject) => {
    const client = new Client();
    const config: ConnectConfig = {
      host: host.host,
      port: host.port,
      username: host.username,
      readyTimeout: 15_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 3,
      hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
        const fingerprint = `SHA256:${crypto.createHash('sha256').update(key).digest('base64')}`;
        if (host.fingerprint && host.fingerprint === fingerprint) verify(true);
        else verify(false);
      }
    };
    if (host.authType === 'password') {
      if (host.password) config.password = host.password;
    } else {
      if (host.privateKey) config.privateKey = host.privateKey;
      if (host.passphrase) config.passphrase = host.passphrase;
    }
    client.on('ready', () => resolve(client));
    client.on('error', reject);
    client.connect(config);
  });
}

export async function runSshCommand(hostId: string, command: string, timeoutMs = 20_000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const client = await connectSsh(hostId);
  try {
    return await new Promise((resolve, reject) => {
      client.exec(command, { pty: false }, (error, stream) => {
        if (error || !stream) {
          reject(error ?? new AppError('FNBOX_SSH_FAILED', 'SSH 命令执行失败', '检查主机、凭据与指纹'));
          return;
        }
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => {
          stream.signal('KILL');
          reject(new AppError('FNBOX_TIMEOUT', 'SSH 命令超时', '缩小命令范围后重试'));
        }, timeoutMs);
        stream.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
        stream.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
        stream.on('close', (code: number | null) => {
          clearTimeout(timer);
          resolve({ stdout, stderr, exitCode: typeof code === 'number' ? code : -1 });
        });
        stream.on('error', (error: Error) => {
          clearTimeout(timer);
          reject(error);
        });
      });
    });
  } finally {
    client.end();
  }
}

function section(output: string, start: string, end: string): string {
  const startIndex = output.indexOf(start);
  if (startIndex < 0) return '';
  const bodyStart = startIndex + start.length;
  const endIndex = output.indexOf(end, bodyStart);
  return (endIndex >= 0 ? output.slice(bodyStart, endIndex) : output.slice(bodyStart)).trim();
}

export function parseUfw(raw: string): FirewallRule[] {
  const rules: FirewallRule[] = [];
  for (const line of raw.split('\n')) {
    const match = line.match(/^\s*(\d+)(?:\/(tcp|udp))?(?:\s+(.+?))?\s+(ALLOW|DENY|REJECT)\s+IN\s+(.+)$/i);
    if (!match) continue;
    const action = match[4]!.toLowerCase() === 'allow' ? 'allow' : 'deny';
    rules.push({ id: `ufw-${match[1]}`, backend: 'ufw', raw: line.trim(), action, source: match[5]!.trim(), port: match[1], protocol: match[2]?.toLowerCase() });
  }
  return rules;
}

export function parseIptables(raw: string): FirewallRule[] {
  const rules: FirewallRule[] = [];
  let index = 0;
  for (const line of raw.split('\n')) {
    if (!line.startsWith('-A INPUT') && !line.startsWith('-P INPUT')) continue;
    index += 1;
    const actionMatch = line.match(/\s-j\s+(ACCEPT|DROP|REJECT)\b/i);
    const sourceMatch = line.match(/\s-s\s+([^\s]+)/);
    const portMatch = line.match(/--dport\s+([^\s]+)/);
    const protoMatch = line.match(/\s-p\s+(tcp|udp)\b/i);
    rules.push({
      id: `iptables-${index}`,
      backend: 'iptables',
      raw: line.trim(),
      action: actionMatch?.[1]?.toUpperCase() === 'ACCEPT' ? 'allow' : 'deny',
      source: sourceMatch?.[1],
      port: portMatch?.[1],
      protocol: protoMatch?.[1]?.toLowerCase()
    });
  }
  return rules;
}

export function parseNft(raw: string): FirewallRule[] {
  const rules: FirewallRule[] = [];
  for (const line of raw.split('\n')) {
    const handle = line.match(/handle\s+(\d+)/);
    if (!handle) continue;
    const action = /\baccept\b/i.test(line) ? 'allow' : /\b(drop|reject)\b/i.test(line) ? 'deny' : 'unknown';
    const source = line.match(/ip saddr\s+([^\s]+)/)?.[1];
    const port = line.match(/dport\s+([^\s]+)/)?.[1];
    const protocol = line.match(/\b(tcp|udp)\b/i)?.[1]?.toLowerCase();
    rules.push({ id: `nft-${handle[1]}`, backend: 'nft', raw: line.trim(), action, source, port, protocol });
  }
  return rules;
}

export function parseFirewalld(raw: string): FirewallRule[] {
  const rules: FirewallRule[] = [];
  const ports = raw.match(/ports:\s*(.+)/i)?.[1]?.split(/\s+/) ?? [];
  for (const port of ports.filter(Boolean)) {
    const [value, protocol] = port.split('/');
    rules.push({ id: `firewalld-port-${port}`, backend: 'firewalld', raw: `port ${port}`, action: 'allow', port: value, protocol });
  }
  const sources = raw.match(/sources:\s*(.+)/i)?.[1]?.split(/\s+/) ?? [];
  for (const source of sources.filter(Boolean)) {
    rules.push({ id: `firewalld-source-${source}`, backend: 'firewalld', raw: `source ${source}`, action: 'allow', source });
  }
  return rules;
}

export async function detectFirewall(hostId: string): Promise<FirewallSnapshot> {
  const host = getSshHostForConnect(hostId);
  const script = `set +e
printf '@@META@@\\n'
printf 'UID=%s\\n' "$(id -u)"
printf 'HOST=%s\\n' "$(hostname)"
for c in nft iptables ufw firewall-cmd; do printf 'BIN_%s=%s\\n' "$c" "$(command -v "$c" 2>/dev/null || true)"; done
printf '@@NFT@@\\n'; nft list ruleset 2>&1 | head -c 120000
printf '\\n@@IPTABLES@@\\n'; iptables -S 2>&1 | head -c 80000
printf '\\n@@UFW@@\\n'; ufw status verbose 2>&1 | head -c 40000
printf '\\n@@FIREWALLD@@\\n'; firewall-cmd --list-all 2>&1 | head -c 40000
printf '\\n@@END@@\\n'`;
  const result = await runSshCommand(hostId, script, 25_000);
  if (result.exitCode !== 0 && !result.stdout.includes('@@META@@')) {
    throw new AppError('FNBOX_SSH_FAILED', '无法读取宿主防火墙状态', result.stderr.slice(-800) || '检查 SSH 主机、root 权限与指纹');
  }
  const meta = section(result.stdout, '@@META@@', '@@NFT@@');
  const isRoot = /^UID=0$/m.test(meta);
  const bin = (name: string): boolean => new RegExp(`^BIN_${name}=\\S+`, 'm').test(meta);
  const raw: FirewallSnapshot['raw'] = {
    nft: section(result.stdout, '@@NFT@@', '@@IPTABLES@@'),
    iptables: section(result.stdout, '@@IPTABLES@@', '@@UFW@@'),
    ufw: section(result.stdout, '@@UFW@@', '@@FIREWALLD@@'),
    firewalld: section(result.stdout, '@@FIREWALLD@@', '@@END@@')
  };
  const backends = [
    { id: 'nft' as const, available: bin('nft'), active: Boolean(raw.nft && !/command not found|Operation not permitted|Permission denied/i.test(raw.nft)) },
    { id: 'iptables' as const, available: bin('iptables'), active: Boolean(raw.iptables && !/command not found|Operation not permitted|Permission denied/i.test(raw.iptables)) },
    { id: 'ufw' as const, available: bin('ufw'), active: /Status:\s*active/i.test(raw.ufw) },
    { id: 'firewalld' as const, available: bin('firewall-cmd'), active: Boolean(raw.firewalld && !/not running|Command not found|Authorization failed/i.test(raw.firewalld)) }
  ];
  const rules = [
    ...parseUfw(raw.ufw),
    ...parseIptables(raw.iptables),
    ...parseNft(raw.nft),
    ...parseFirewalld(raw.firewalld)
  ].slice(0, 300);
  return { host: { id: host.id, name: host.name, host: host.host, port: host.port, username: host.username }, isRoot, backends, rules, raw };
}

function validatePort(value: unknown): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) bad('端口必须是 1-65535 的整数');
  return port;
}

function validateSource(value: unknown): string | undefined {
  const source = String(value ?? '').trim();
  if (!source) return undefined;
  if (source === 'any' || source === '0.0.0.0/0' || source === '::/0') return undefined;
  if (net.isIP(source) > 0) return source;
  if (/^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(source) || /^[0-9a-fA-F:]+\/\d{1,3}$/.test(source)) return source;
  bad('来源地址不合法', '填写 IP、CIDR，或留空表示所有来源');
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildAddCommand(input: FirewallRuleInput): string {
  const port = validatePort(input.port);
  const protocol = input.protocol === 'udp' ? 'udp' : 'tcp';
  const source = validateSource(input.source);
  const action = input.action === 'allow' ? 'allow' : 'deny';
  if (action === 'deny' && port === 22 && !source) bad('拒绝 22 端口且不限制来源会断开 SSH', '请先限制来源 IP，或改用允许规则');
  if (input.backend === 'ufw') {
    const sourcePart = source ? ` from ${shellQuote(source)} to any port ${port} proto ${protocol}` : ` ${port}/${protocol}`;
    return `ufw ${action}${sourcePart}`;
  }
  if (input.backend === 'iptables') {
    const target = action === 'allow' ? 'ACCEPT' : 'DROP';
    const sourcePart = source ? ` -s ${shellQuote(source)}` : '';
    return `iptables -I INPUT 1 -p ${protocol} --dport ${port}${sourcePart} -j ${target}`;
  }
  if (input.backend === 'nft') {
    const sourcePart = source ? ` ip saddr ${shellQuote(source)}` : '';
    const target = action === 'allow' ? 'accept' : 'drop';
    return `nft add table inet fnbox 2>/dev/null || true; nft add chain inet fnbox input { type filter hook input priority 0\\; policy accept\\; } 2>/dev/null || true; nft add rule inet fnbox input${sourcePart} ${protocol} dport ${port} ${target}`;
  }
  if (input.backend === 'firewalld') {
    const family = source?.includes(':') ? 'ipv6' : 'ipv4';
    if (source) {
      const rich = `rule family="${family}" source address="${source}" port port="${port}" protocol="${protocol}" ${action === 'allow' ? 'accept' : 'drop'}`;
      return `firewall-cmd --permanent --add-rich-rule=${shellQuote(rich)} && firewall-cmd --reload`;
    }
    if (action === 'allow') return `firewall-cmd --permanent --add-port=${port}/${protocol} && firewall-cmd --reload`;
    const rich = `rule family="ipv4" port port="${port}" protocol="${protocol}" drop`;
    return `firewall-cmd --permanent --add-rich-rule=${shellQuote(rich)} && firewall-cmd --reload`;
  }
  return bad('不支持的防火墙后端');
}

function sanitizeFirewallError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/(password|token|api[_-]?key|secret)\s*[=:]\s*[^\s&]+/gi, '$1=[redacted]')
    .slice(0, 160);
}

function ruleMatchesInput(rule: FirewallRule, input: FirewallRuleInput): boolean {
  if (rule.backend !== input.backend) return false;
  if (input.action && rule.action !== 'unknown' && rule.action !== input.action) return false;
  if (input.port !== undefined && input.port !== '' && rule.port && String(rule.port) !== String(input.port)) return false;
  if (input.protocol && rule.protocol && rule.protocol !== input.protocol) return false;
  if (input.source && rule.source) {
    const source = validateSource(input.source);
    if (source && rule.source !== source) return false;
  }
  return true;
}

function normalizeRuleText(value: string): string {
  return value.toLowerCase().replace(/^-a input\s+/, '').replace(/\s+/g, ' ').trim();
}

function ruleRawMatches(rule: FirewallRule, input: FirewallRuleInput): boolean {
  if (!input.raw) return false;
  const expected = normalizeRuleText(input.raw);
  const actual = normalizeRuleText(rule.raw);
  return actual === expected || actual.endsWith(expected) || expected.endsWith(actual);
}

async function readbackFirewallWrite(
  hostId: string,
  input: FirewallRuleInput,
  mode: 'add' | 'delete',
): Promise<{ ok: boolean; ruleId?: string | undefined; ruleCount: number; error?: string | undefined }> {
  try {
    const snapshot = await detectFirewall(hostId);
    if (mode === 'delete' && input.backend === 'nft' && input.ruleId) {
      const handle = Number(input.ruleId.replace(/^nft-/, ''));
      const ruleId = `nft-${handle}`;
      const stillPresent = Number.isInteger(handle) && snapshot.rules.some((rule) => rule.id === ruleId);
      return { ok: !stillPresent, ruleId, ruleCount: snapshot.rules.length };
    }
    const match = snapshot.rules.find((rule) => ruleRawMatches(rule, input) || ruleMatchesInput(rule, input));
    const ok = mode === 'add' ? Boolean(match) : !match;
    return { ok, ruleId: match?.id, ruleCount: snapshot.rules.length };
  } catch (error) {
    return { ok: false, ruleCount: 0, error: sanitizeFirewallError(error) };
  }
}

export async function addFirewallRule(rawInput: unknown, actor: string): Promise<{
  command: string;
  output: string;
  readbackOk: boolean;
  readbackRuleId?: string | undefined;
  readbackError?: string | undefined;
  ruleCount: number;
}> {
  const input = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput as FirewallRuleInput : bad('请求体不合法');
  if (!input.hostId) bad('缺少 SSH 主机', '先在终端页添加 root SSH 主机');
  if (!['ufw', 'iptables', 'nft', 'firewalld'].includes(input.backend)) bad('防火墙后端不合法');
  if (!['allow', 'deny'].includes(input.action)) bad('动作不合法');
  if (input.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '防火墙写操作需要 APPLY 确认', '前端必须要求输入 APPLY，服务端在 SSH 执行前校验');
  }
  const command = buildAddCommand(input);
  let result: { stdout: string; stderr: string; exitCode: number };
  try {
    result = await runSshCommand(input.hostId, command, 25_000);
  } catch (error) {
    audit(actor, 'firewall.rule.add', input.hostId, {
      backend: input.backend,
      action: input.action,
      port: input.port,
      protocol: input.protocol,
      source: input.source ?? '',
      ok: false,
      error: sanitizeFirewallError(error),
    });
    throw error;
  }
  if (result.exitCode !== 0) {
    audit(actor, 'firewall.rule.add', input.hostId, {
      backend: input.backend,
      action: input.action,
      port: input.port,
      protocol: input.protocol,
      source: input.source ?? '',
      ok: false,
      exitCode: result.exitCode,
    });
    throw new AppError('FNBOX_SSH_FAILED', '防火墙规则写入失败', (result.stderr || result.stdout).slice(-1000));
  }
  const readback = await readbackFirewallWrite(input.hostId, input, 'add');
  audit(actor, 'firewall.rule.add', input.hostId, {
    backend: input.backend,
    action: input.action,
    port: input.port,
    protocol: input.protocol,
    source: input.source ?? '',
    ok: true,
    readbackOk: readback.ok,
    readbackRuleId: readback.ruleId,
    readbackError: readback.error,
    ruleCount: readback.ruleCount,
  });
  return {
    command,
    output: result.stdout || result.stderr,
    readbackOk: readback.ok,
    readbackRuleId: readback.ruleId,
    readbackError: readback.error,
    ruleCount: readback.ruleCount,
  };
}

export function buildDeleteCommand(input: FirewallRuleInput): string {
  if (input.backend === 'ufw') {
    const ruleId = Number(input.ruleId);
    if (!Number.isInteger(ruleId) || ruleId < 1) bad('缺少 UFW 规则编号', '从规则列表选择要删除的规则');
    return `ufw --force delete ${ruleId}`;
  }
  if (input.backend === 'nft') {
    const handle = Number(input.ruleId?.replace(/^nft-/, ''));
    if (!Number.isInteger(handle) || handle < 1) bad('缺少 nft handle', '从规则列表选择要删除的规则');
    return `nft delete rule inet fnbox input handle ${handle}`;
  }
  if (input.backend === 'iptables') {
    const spec = String(input.spec ?? '').trim();
    if (!/^[A-Za-z0-9\-_.:/ =]+$/.test(spec) || spec.length > 500) bad('iptables 规则规格不合法', '从规则列表删除，不要手工输入');
    return `iptables -D INPUT ${spec}`;
  }
  if (input.backend === 'firewalld') {
    const port = validatePort(input.port);
    const protocol = input.protocol === 'udp' ? 'udp' : 'tcp';
    const source = validateSource(input.source);
    if (source) {
      const family = source.includes(':') ? 'ipv6' : 'ipv4';
      const action = input.action === 'allow' ? 'accept' : 'drop';
      const rich = `rule family="${family}" source address="${source}" port port="${port}" protocol="${protocol}" ${action}`;
      return `firewall-cmd --permanent --remove-rich-rule=${shellQuote(rich)} && firewall-cmd --reload`;
    }
    if (input.action === 'allow') return `firewall-cmd --permanent --remove-port=${port}/${protocol} && firewall-cmd --reload`;
    const rich = `rule family="ipv4" port port="${port}" protocol="${protocol}" drop`;
    return `firewall-cmd --permanent --remove-rich-rule=${shellQuote(rich)} && firewall-cmd --reload`;
  }
  return bad('不支持的防火墙后端');
}

export async function deleteFirewallRule(rawInput: unknown, actor: string): Promise<{
  command: string;
  output: string;
  readbackOk: boolean;
  readbackRuleId?: string | undefined;
  readbackError?: string | undefined;
  ruleCount: number;
}> {
  const input = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput as FirewallRuleInput : bad('请求体不合法');
  if (!input.hostId) bad('缺少 SSH 主机', '先选择 SSH 主机');
  if (!['ufw', 'iptables', 'nft', 'firewalld'].includes(input.backend)) bad('防火墙后端不合法');
  if (input.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '防火墙删除操作需要 APPLY 确认', '前端必须要求输入 APPLY，服务端在 SSH 执行前校验');
  }
  const command = buildDeleteCommand(input);
  let result: { stdout: string; stderr: string; exitCode: number };
  try {
    result = await runSshCommand(input.hostId, command, 25_000);
  } catch (error) {
    audit(actor, 'firewall.rule.delete', input.hostId, {
      backend: input.backend,
      ruleId: input.ruleId ?? '',
      port: input.port,
      protocol: input.protocol,
      source: input.source ?? '',
      ok: false,
      error: sanitizeFirewallError(error),
    });
    throw error;
  }
  if (result.exitCode !== 0) {
    audit(actor, 'firewall.rule.delete', input.hostId, {
      backend: input.backend,
      ruleId: input.ruleId ?? '',
      port: input.port,
      protocol: input.protocol,
      source: input.source ?? '',
      ok: false,
      exitCode: result.exitCode,
    });
    throw new AppError('FNBOX_SSH_FAILED', '防火墙规则删除失败', (result.stderr || result.stdout).slice(-1000));
  }
  const readback = await readbackFirewallWrite(input.hostId, input, 'delete');
  audit(actor, 'firewall.rule.delete', input.hostId, {
    backend: input.backend,
    ruleId: input.ruleId ?? '',
    port: input.port,
    protocol: input.protocol,
    source: input.source ?? '',
    ok: true,
    readbackOk: readback.ok,
    readbackRuleId: readback.ruleId,
    readbackError: readback.error,
    ruleCount: readback.ruleCount,
  });
  return {
    command,
    output: result.stdout || result.stderr,
    readbackOk: readback.ok,
    readbackRuleId: readback.ruleId,
    readbackError: readback.error,
    ruleCount: readback.ruleCount,
  };
}
