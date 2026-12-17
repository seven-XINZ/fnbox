import type { IncomingMessage } from 'node:http';
import type net from 'node:net';
import { createExec, resizeExec, startExecHijack } from '../adapters/t3.js';
import { AppError } from '../core/errors.js';
import { verifyWebSocketCsrf, type Principal } from '../core/identity.js';
import { audit, securityEvent } from '../core/store.js';
import { acceptWebSocket, parseWsFrames, sendWsClose, sendWsPong, sendWsText } from '../core/ws.js';
import { createTerminalWsGuard, isOversizedWsFrame } from '../core/ws-terminal.js';

interface WsMessage {
  type?: string;
  data?: string;
  cols?: number;
  rows?: number;
}

const ALLOWED_SHELLS = new Set(['/bin/sh', '/bin/bash', '/bin/ash', '/usr/bin/sh', '/usr/bin/bash']);

export function normalizeOnceExec(input: unknown): { command: string; timeoutMs: number } {
  const record = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const command = String(record.command ?? '').trim();
  if (!command) throw new AppError('FNBOX_BAD_REQUEST', '请输入要执行的命令', '命令会在目标容器内通过 /bin/sh -c 执行');
  if (command.length > 4000) throw new AppError('FNBOX_BAD_REQUEST', '命令过长', '单次命令最多 4000 个字符');
  const timeoutSeconds = Number(record.timeout ?? 30);
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 120) {
    throw new AppError('FNBOX_BAD_REQUEST', '执行超时不合法', '允许 1-120 秒');
  }
  return { command, timeoutMs: Math.floor(timeoutSeconds) * 1000 };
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

export function handleDockerExecUpgrade(req: IncomingMessage, socket: net.Socket, p: Principal, url: URL): void {
  if (!p.isAdmin) {
    denyUpgrade(socket, p, url, 403, '仅管理员可建立容器终端会话');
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

  const containerId = String(url.searchParams.get('containerId') ?? '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(containerId)) {
    denyUpgrade(socket, p, url, 400, '缺少合法容器 ID');
    return;
  }
  const shell = String(url.searchParams.get('shell') ?? '/bin/sh').trim();
  if (!ALLOWED_SHELLS.has(shell)) {
    denyUpgrade(socket, p, url, 400, '不支持的容器 Shell');
    return;
  }

  acceptWebSocket(req, socket);
  let cols = clampSize(url.searchParams.get('cols'), 80, 20, 500);
  let rows = clampSize(url.searchParams.get('rows'), 24, 10, 200);
  let restBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let cleaned = false;
  let execId = '';
  let dockerSocket: net.Socket | null = null;

  const send = (type: string, data: Record<string, unknown> = {}): void => {
    sendWsText(socket, JSON.stringify({ type, ...data }));
  };

  const cleanup = (code = 1000, reason = ''): void => {
    if (cleaned) return;
    cleaned = true;
    guard.stop();
    try { dockerSocket?.destroy(); } catch { /* ignore */ }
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
        if (dockerSocket && message.data !== undefined) dockerSocket.write(message.data);
      } else if (message.type === 'resize') {
        cols = clampSize(message.cols, cols, 20, 500);
        rows = clampSize(message.rows, rows, 10, 200);
        if (execId) void resizeExec(execId, cols, rows).catch(() => undefined);
      }
    }
  });
  socket.on('close', () => cleanup(1000, 'socket closed'));
  socket.on('error', () => cleanup(1011, 'socket error'));

  async function connect(): Promise<void> {
    try {
      const exec = await createExec(containerId, { cmd: [shell], tty: true, cols, rows });
      execId = exec.Id;
      audit(p.username, 'docker.exec.connect', containerId, { shell, cols, rows });
      send('ready', { containerId, shell });
      const upstream = await startExecHijack(execId, true);
      dockerSocket = upstream;
      upstream.on('data', (chunk: Buffer) => send('output', { data: chunk.toString('utf8') }));
      upstream.on('close', () => {
        send('closed', { reason: 'container exec closed' });
        cleanup(1000, 'container exec closed');
      });
      upstream.on('error', (error: Error) => {
        send('error', { message: error.message });
        cleanup(4402, 'docker exec error');
      });
      await resizeExec(execId, cols, rows).catch(() => undefined);
    } catch (error) {
      send('error', { message: error instanceof Error ? error.message : '容器终端连接失败' });
      cleanup(4401, 'docker exec failed');
    }
  }

  void connect();
}
