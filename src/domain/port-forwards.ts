import { execOnPrivilegedSshHost } from './ssh-exec.js';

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

function matchToken(line: string, pattern: RegExp): string {
  return line.match(pattern)?.[1] ?? '';
}

export function parseNatForwardRules(output: string): PortForwardRule[] {
  const rules: PortForwardRule[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('-A ') || (!line.includes('-j DNAT') && !line.includes('-j REDIRECT'))) continue;
    const tokens = line.split(/\s+/);
    const chain = tokens[1] ?? '';
    const target = matchToken(line, /-j\s+(DNAT|REDIRECT)\b/);
    const destinationTarget = matchToken(line, /--to-destination\s+([^\s]+)/);
    const redirectPorts = matchToken(line, /--to-ports\s+([^\s]+)/);
    rules.push({
      chain,
      protocol: matchToken(line, /-p\s+([^\s]+)/) || 'all',
      source: matchToken(line, /-s\s+([^\s]+)/) || '0.0.0.0/0',
      destination: matchToken(line, /-d\s+([^\s]+)/) || '0.0.0.0/0',
      incomingInterface: matchToken(line, /-i\s+([^\s]+)/),
      outgoingInterface: matchToken(line, /-o\s+([^\s]+)/),
      target: destinationTarget || (redirectPorts ? `REDIRECT:${redirectPorts}` : target),
      raw: line
    });
  }
  return rules;
}

export async function getPortForwardSnapshot(): Promise<PortForwardSnapshot> {
  const generatedAt = new Date().toISOString();
  const exec = await execOnPrivilegedSshHost("iptables -t nat -S 2>/dev/null || true", 12_000);
  if (!exec) {
    return {
      available: false,
      channel: 'unavailable',
      generatedAt,
      rules: [],
      raw: '',
      reason: '未配置具备 sudo 权限的 SSH 主机，无法只读读取宿主 NAT 转发规则。',
      errors: []
    };
  }

  const raw = exec.stdout.slice(0, 20_000);
  if (exec.code !== 0 && !raw.trim()) {
    return {
      available: false,
      channel: 'ssh-privileged-readonly',
      hostId: exec.hostId,
      host: exec.host,
      generatedAt,
      rules: [],
      raw: exec.stderr.slice(0, 4000),
      reason: exec.stderr.trim() || `iptables 读取失败，退出码 ${exec.code}`,
      errors: [exec.stderr.trim()].filter(Boolean)
    };
  }

  return {
    available: true,
    channel: 'ssh-privileged-readonly',
    hostId: exec.hostId,
    host: exec.host,
    generatedAt,
    rules: parseNatForwardRules(raw),
    raw,
    errors: exec.stderr ? [exec.stderr.slice(0, 2000)] : []
  };
}
