import crypto from 'node:crypto';
import { Client, type ConnectConfig } from 'ssh2';
import { getSshHostForConnect, type SshConnectHost } from './ssh-hosts.js';
import { describeSshError } from './ssh-diagnostics.js';

export interface SshTestResult {
  ok: boolean;
  authType: SshConnectHost['authType'];
  message: string;
  hint?: string | undefined;
  code?: string | undefined;
  allowedMethods?: string[] | undefined;
  fingerprint?: string | undefined;
}

export async function testSshHost(hostId: string): Promise<SshTestResult> {
  const host = getSshHostForConnect(hostId);
  return await new Promise<SshTestResult>((resolve) => {
    const client = new Client();
    let settled = false;
    let allowedMethods: string[] = [];
    let fingerprint = '';
    let authMethodIndex = 0;
    const configuredMethods: string[] = ['none'];
    if (host.authType === 'password' && host.password) configuredMethods.push('password');
    if (host.authType === 'privateKey' && host.privateKey) configuredMethods.push('publickey');

    const finish = (result: SshTestResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { client.end(); } catch { /* ignore */ }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        authType: host.authType,
        code: 'FNBOX_SSH_TIMEOUT',
        message: 'SSH 连接超时',
        hint: '请检查网络、端口、防火墙和 SSH 服务状态。',
        allowedMethods,
        fingerprint: fingerprint || undefined,
      });
    }, 15_000);

    const config: ConnectConfig = {
      host: host.host,
      port: host.port,
      username: host.username,
      readyTimeout: 15_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 3,
      hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
        fingerprint = `SHA256:${crypto.createHash('sha256').update(key).digest('base64')}`;
        verify(true);
      },
      authHandler: ((authsLeft: unknown, _partial: boolean, next: (method?: string | false) => void) => {
        allowedMethods = Array.isArray(authsLeft) ? authsLeft.map((item) => String(item)) : [];
        if (authMethodIndex >= configuredMethods.length) return false;
        return configuredMethods[authMethodIndex++];
      }) as NonNullable<ConnectConfig['authHandler']>,
    };

    if (host.authType === 'password') {
      if (host.password) config.password = host.password;
    } else {
      if (host.privateKey) config.privateKey = host.privateKey;
      if (host.passphrase) config.passphrase = host.passphrase;
    }

    client.on('ready', () => {
      finish({
        ok: true,
        authType: host.authType,
        code: 'OK',
        message: `连接成功：${host.username}@${host.host}:${host.port}`,
        allowedMethods,
        fingerprint: fingerprint || undefined,
      });
    });

    client.on('error', (error: Error) => {
      const diagnosis = describeSshError(error, host, allowedMethods);
      finish({
        ok: false,
        authType: host.authType,
        code: diagnosis.code,
        message: diagnosis.message,
        hint: diagnosis.hint,
        allowedMethods,
        fingerprint: fingerprint || undefined,
      });
    });

    client.on('close', () => {
      if (!settled) {
        finish({
          ok: false,
          authType: host.authType,
          code: 'FNBOX_SSH_CLOSED',
          message: 'SSH 连接被关闭',
          hint: '请检查远端 SSH 服务、认证配置和主机指纹。',
          allowedMethods,
          fingerprint: fingerprint || undefined,
        });
      }
    });

    client.connect(config);
  });
}
