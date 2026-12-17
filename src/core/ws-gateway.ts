import type { IncomingMessage } from 'node:http';
import type net from 'node:net';
import { verifyWebSocketCsrf, type Principal } from './identity.js';
import { acceptWebSocket, parseWsFrames, sendWsClose, sendWsPing, sendWsPong, sendWsText } from './ws.js';
import { registerWsClient } from './ws-hub.js';
import { audit, securityEvent } from './store.js';

export function rejectWebSocketUpgrade(socket: net.Socket, status = 403, message = 'WebSocket 升级被拒绝'): void {
  const reason = status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Bad Request';
  const body = Buffer.from(message, 'utf8');
  socket.write([
    `HTTP/1.1 ${status} ${reason}`,
    'Content-Type: text/plain; charset=utf-8',
    `Content-Length: ${body.length}`,
    'Connection: close',
    '',
    '',
    body.toString('utf8'),
  ].join('\r\n'));
  socket.end();
}

export function createWsMessageLimiter(maxMessages = 30, windowMs = 10_000): (now?: number) => boolean {
  const hits: number[] = [];
  return (now = Date.now()) => {
    while (hits.length > 0 && now - (hits[0] ?? now) > windowMs) hits.shift();
    if (hits.length >= maxMessages) return false;
    hits.push(now);
    return true;
  };
}

export function handleNotificationWsUpgrade(
  req: IncomingMessage,
  socket: net.Socket,
  principal: Principal,
  url: URL,
): void {
  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    securityEvent(principal.uid, 'ws.cross-origin.denied', 'websocket', {
      path: url.pathname,
      source: fetchSite,
    }, { uid: principal.uid, source: principal.source });
    rejectWebSocketUpgrade(socket, 403, '拒绝跨站 WebSocket 连接');
    return;
  }

  try {
    verifyWebSocketCsrf(req, principal, String(url.searchParams.get('csrf') ?? ''));
  } catch (error) {
    securityEvent(principal.uid, 'ws.authz.denied', 'websocket', {
      path: url.pathname,
      reason: error instanceof Error ? error.message : 'WebSocket 会话校验失败',
    }, { uid: principal.uid, source: principal.source });
    rejectWebSocketUpgrade(socket, 403, error instanceof Error ? error.message : 'WebSocket 会话校验失败');
    return;
  }

  acceptWebSocket(req, socket);
  const unregister = registerWsClient(socket, { uid: principal.uid });
  audit(principal.uid, 'ws.connect', 'websocket', { path: url.pathname }, { uid: principal.uid, source: principal.source });
  sendWsText(socket, JSON.stringify({ type: 'hello', uid: principal.uid, at: new Date().toISOString() }));

  const limiter = createWsMessageLimiter();
  let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let alive = true;
  let closed = false;

  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    unregister();
  };

  const heartbeat = setInterval(() => {
    if (!alive) {
      cleanup();
      sendWsClose(socket, 1001, 'heartbeat timeout');
      return;
    }
    alive = false;
    sendWsPing(socket);
  }, 30_000);
  heartbeat.unref?.();

  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    const { frames, rest } = parseWsFrames(buffer);
    buffer = rest;
    for (const frame of frames) {
      if (frame.opcode === 0x8) {
        sendWsClose(socket, 1000, 'client close');
        cleanup();
        return;
      }
      if (frame.opcode === 0x9) {
        sendWsPong(socket, frame.payload);
        continue;
      }
      if (frame.opcode === 0xa) {
        alive = true;
        continue;
      }
      if (frame.opcode !== 0x1) continue;
      if (!limiter()) {
        sendWsClose(socket, 1008, 'message rate limit exceeded');
        cleanup();
        return;
      }
      try {
        const message = JSON.parse(frame.payload.toString('utf8')) as { type?: string };
        if (message.type === 'ping') {
          sendWsText(socket, JSON.stringify({ type: 'pong', at: new Date().toISOString() }));
        }
      } catch {
        sendWsClose(socket, 1003, 'invalid JSON message');
        cleanup();
      }
    }
  });
  socket.on('close', cleanup);
  socket.on('error', cleanup);
}
