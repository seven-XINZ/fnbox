import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type net from 'node:net';
import { Client, type ConnectConfig, type ClientChannel } from 'ssh2';
import { verifyWebSocketCsrf, type Principal } from '../core/identity.js';
import { audit, securityEvent } from '../core/store.js';
import { acceptWebSocket, parseWsFrames, sendWsClose, sendWsPong, sendWsText } from '../core/ws.js';
import { createTerminalWsGuard, isOversizedWsFrame } from '../core/ws-terminal.js';
import { getSshHostForConnect, markSshHostConnected, saveSshHostFingerprint } from './ssh-hosts.js';
import { describeSshError } from './ssh-diagnostics.js';

interface WsMessage {
  type?: string;
  data?: string;
  cols?: number;
  rows?: number;
}

function rejectUpgrade(socket: net.Socket, status: number, message: string): void {
  if (socket.destroyed) return;
  const body = JSON.stringify({ ok: false, error: { code: 'FNBOX_FORBIDDEN', message } });
  socket.write([
    `HTTP/1.1 ${status} ${status === 403 ? 'Forbidden' : 'Bad Request'}`,
    'Content-Type: application/json; charset=utf-8',
    `Content-Length: ${Buffer.byteLength(body)}`,
    'Connection: close',
    '',
    body,
  ].join('\r\n'));
  socket.end();
}

function denyUpgrade(socket: net.Socket, principal: Principal, url: URL, status: number, reason: string): void {
  securityEvent(principal.uid, 'ws.terminal.denied', 'websocket', {
    path: url.pathname,
    status,
    reason,
  }, { uid: principal.uid, source: principal.source });
  rejectUpgrade(socket, status, reason);
}

function clampSize(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export function handleSshUpgrade(req: IncomingMessage, socket: net.Socket, p: Principal, url: URL): void {
  if (!p.isAdmin) {
    denyUpgrade(socket, p, url, 403, '仅管理员可建立 SSH 终端会话');
    return;
  }
  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    denyUpgrade(socket, p, url, 403, '拒绝跨站 WebSocket 连接');
    return;
  }
  try {
    verifyWebSocketCsrf(req, p, String(url.searchParams.get('csrf') ?? ''));
  } catch (error) {
    denyUpgrade(socket, p, url, 403, error instanceof Error ? error.message : 'WebSocket 会话校验失败');
    return;
  }
  const hostId = String(url.searchParams.get('hostId') ?? '').trim();
  if (!hostId) {
    denyUpgrade(socket, p, url, 400, '缺少 hostId');
    return;
  }
  let host;
  try {
    host = getSshHostForConnect(hostId);
  } catch (error) {
    denyUpgrade(socket, p, url, 400, error instanceof Error ? error.message : 'SSH 主机不存在');
    return;
  }

  acceptWebSocket(req, socket);
  const trust = url.searchParams.get('trust') === 'true';
  const trustFingerprint = String(url.searchParams.get('trustFingerprint') ?? '').trim();
  let pendingCols = clampSize(url.searchParams.get('cols'), 80, 20, 500);
  let pendingRows = clampSize(url.searchParams.get('rows'), 24, 10, 200);
  let restBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let cleaned = false;
  let sshClient: Client | null = null;
  let shell: ClientChannel | null = null;
  let allowedAuthMethods: string[] = [];
  let authMethodIndex = 0;
  const configuredAuthMethods: string[] = ['none'];

  const send = (type: string, data: Record<string, unknown> = {}): void => {
    sendWsText(socket, JSON.stringify({ type, ...data }));
  };

  const cleanup = (code = 1000, reason = ''): void => {
    if (cleaned) return;
    cleaned = true;
    guard.stop();
    try { shell?.end(); } catch { /* ignore */ }
    try { sshClient?.end(); } catch { /* ignore */ }
    sendWsClose(socket, code, reason);
  };
  const guard = createTerminalWsGuard(socket, {
    onTimeout: (reason) => cleanup(1001, reason),
  });

  socket.on('data', (chunk: Buffer) => {
    guard.markClientActivity();
    restBuffer = Buffer.concat([restBuffer, chunk]);
    const { frames, rest } = parseWsFrames(restBuffer);
    restBuffer = rest;
    for (const frame of frames) {
      if (frame.opcode === 0x8) { cleanup(1000, 'client closed'); return; }
      if (frame.opcode === 0x9) { sendWsPong(socket, frame.payload); continue; }
      if (frame.opcode === 0xa) { guard.markPong(); continue; }
      if (frame.opcode !== 0x1) continue;
      if (isOversizedWsFrame(frame.payload.length)) {
        cleanup(1009, 'terminal frame too large');
        return;
      }
      let message: WsMessage;
      try { message = JSON.parse(frame.payload.toString('utf8')) as WsMessage; } catch {
        cleanup(1003, 'invalid terminal message');
        return;
      }
      if (message.type === 'input') {
        if (shell && message.data !== undefined) shell.write(message.data);
      } else if (message.type === 'resize') {
        pendingCols = clampSize(message.cols, pendingCols, 20, 500);
        pendingRows = clampSize(message.rows, pendingRows, 10, 200);
        if (shell) shell.setWindow(pendingRows, pendingCols, pendingRows * 16, pendingCols * 8);
      }
    }
  });
  socket.on('close', () => cleanup(1000, 'socket closed'));
  socket.on('error', () => cleanup(1011, 'socket error'));

  const config: ConnectConfig = {
    host: host.host,
    port: host.port,
    username: host.username,
    readyTimeout: 15_000,
    keepaliveInterval: 15_000,
    keepaliveCountMax: 3,
    hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
      const fingerprint = `SHA256:${crypto.createHash('sha256').update(key).digest('base64')}`;
      const stored = host.fingerprint;
      const acceptedByUser = trust && trustFingerprint === fingerprint;
      if (stored && stored === fingerprint) {
        verify(true);
        return;
      }
      if (acceptedByUser) {
        verify(true);
        try { saveSshHostFingerprint(host.id, fingerprint, p.username); } catch { /* 指纹保存失败不阻断本次连接 */ }
        return;
      }
      send('host_key', {
        fingerprint,
        stored: stored ?? null,
        reason: stored ? 'mismatch' : 'first',
        host: host.host,
        port: host.port,
        username: host.username,
      });
      setImmediate(() => verify(false));
    },
    authHandler: ((authsLeft: unknown, _partial: boolean, next: (method?: string | false) => void) => {
      allowedAuthMethods = Array.isArray(authsLeft) ? authsLeft.map((item) => String(item)) : [];
      if (authMethodIndex >= configuredAuthMethods.length) return false;
      return configuredAuthMethods[authMethodIndex++];
    }) as NonNullable<ConnectConfig['authHandler']>,
  };
  if (host.authType === 'password') {
    if (host.password) {
      config.password = host.password;
      configuredAuthMethods.push('password');
    }
  } else {
    if (host.privateKey) {
      config.privateKey = host.privateKey;
      configuredAuthMethods.push('publickey');
    }
    if (host.passphrase) config.passphrase = host.passphrase;
  }

  const client = new Client();
  sshClient = client;
  client.on('ready', () => {
    try { markSshHostConnected(host.id); } catch { /* ignore */ }
    audit(p.username, 'ssh.session.connect', host.id, { host: host.host, port: host.port, username: host.username, authType: host.authType });
    send('ready', { host: { id: host.id, name: host.name, host: host.host, port: host.port, username: host.username } });
    client.shell({ cols: pendingCols, rows: pendingRows, term: 'xterm-256color' }, (err, stream) => {
      if (err || !stream) {
        send('error', { message: err?.message ?? '无法打开 SSH Shell' });
        cleanup(4401, 'shell failed');
        return;
      }
      shell = stream;
      stream.on('data', (data: Buffer) => send('output', { data: data.toString('utf8') }));
      stream.stderr.on('data', (data: Buffer) => send('output', { data: data.toString('utf8') }));
      stream.on('close', () => { send('closed', { reason: 'shell closed' }); cleanup(1000, 'shell closed'); });
      stream.on('error', (error: Error) => { send('error', { message: error.message }); cleanup(4402, 'shell error'); });
    });
  });
  client.on('error', (error: Error) => {
    const diagnosis = describeSshError(error, host, allowedAuthMethods);
    send('error', { code: diagnosis.code, message: diagnosis.message, hint: diagnosis.hint });
    cleanup(4403, 'ssh error');
  });
  client.on('close', () => {
    send('closed', { reason: 'ssh closed' });
    cleanup(1000, 'ssh closed');
  });
  client.connect(config);
}
