import crypto from 'node:crypto';
import { Client, type ConnectConfig } from 'ssh2';
import { getSshHostForConnect, listSshHosts, type SshConnectHost } from './ssh-hosts.js';

export interface SshExecResult {
  hostId: string;
  host: string;
  username: string;
  privilegeMode: 'direct' | 'sudo';
  code: number;
  stdout: string;
  stderr: string;
}

export interface SshExecOptions {
  timeoutMs?: number;
  stdin?: string;
}

function connectConfig(host: SshConnectHost): ConnectConfig {
  const config: ConnectConfig = {
    host: host.host,
    port: host.port,
    username: host.username,
    readyTimeout: 12_000,
    keepaliveInterval: 15_000,
    keepaliveCountMax: 2,
    hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
      const fingerprint = `SHA256:${crypto.createHash('sha256').update(key).digest('base64')}`;
      if (host.fingerprint && host.fingerprint !== fingerprint) verify(false);
      else verify(true);
    },
  };
  if (host.authType === 'password') {
    if (host.password) config.password = host.password;
  } else if (host.privateKey) {
    config.privateKey = host.privateKey;
    if (host.passphrase) config.passphrase = host.passphrase;
  }
  return config;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildPrivilegedCommand(host: SshConnectHost, command: string): { command: string; stdin?: string } {
  if (host.privilegeMode !== 'sudo' || host.username === 'root') return { command };
  const wrapped = `bash -c ${shellQuote(command)}`;
  if (host.sudoPassword) {
    return { command: `sudo -S -p '' ${wrapped}`, stdin: `${host.sudoPassword}\n` };
  }
  return { command: `sudo -n -p '' ${wrapped}` };
}

export async function execSshCommand(
  hostId: string,
  command: string,
  optionsOrTimeout: number | SshExecOptions = 15_000
): Promise<SshExecResult> {
  const host = getSshHostForConnect(hostId);
  const options: SshExecOptions = typeof optionsOrTimeout === 'number' ? { timeoutMs: optionsOrTimeout } : optionsOrTimeout;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const privileged = buildPrivilegedCommand(host, command);
  const stdin = options.stdin ?? privileged.stdin;
  return await new Promise<SshExecResult>((resolve, reject) => {
    const client = new Client();
    let settled = false;
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      finish(new Error('SSH 命令超时'));
    }, timeoutMs);

    const finish = (error?: Error, result?: SshExecResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { client.end(); } catch { /* ignore */ }
      if (error) reject(error);
      else if (result) resolve(result);
      else reject(new Error('SSH 命令未返回结果'));
    };

    client.on('ready', () => {
      client.exec(privileged.command, (error, stream) => {
        if (error) return finish(error);
        stream.on('close', (code: number | null) => {
          finish(undefined, {
            hostId: host.id,
            host: host.host,
            username: host.username,
            privilegeMode: host.privilegeMode ?? 'direct',
            code: code ?? 1,
            stdout,
            stderr,
          });
        });
        stream.on('data', (chunk: Buffer | string) => { stdout += String(chunk); });
        stream.stderr.on('data', (chunk: Buffer | string) => { stderr += String(chunk); });
        if (stdin) {
          stream.stdin.write(stdin);
          stream.stdin.end();
        }
      });
    });
    client.on('error', (error: Error) => finish(error));
    client.connect(connectConfig(host));
  });
}

export async function execOnPreferredSshHost(command: string, timeoutMs = 15_000): Promise<SshExecResult | null> {
  const hosts = listSshHosts();
  if (!hosts.length) return null;
  const preferred = hosts.find((h) => h.lastConnectedAt) ?? hosts[0]!;
  return await execSshCommand(preferred.id, command, timeoutMs);
}

export async function execOnPrivilegedSshHost(command: string, timeoutMs = 20_000): Promise<SshExecResult | null> {
  const hosts = listSshHosts();
  const privileged = hosts.filter((h) => h.privilegeMode === 'sudo' || h.username === 'root');
  if (!privileged.length) return null;
  const preferred = privileged.find((h) => h.lastConnectedAt) ?? privileged[0]!;
  return await execSshCommand(preferred.id, command, timeoutMs);
}
