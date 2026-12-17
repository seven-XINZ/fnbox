import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type net from 'node:net';

export interface WsFrame {
  opcode: number;
  payload: Buffer;
}

export function acceptWebSocket(req: IncomingMessage, socket: net.Socket): void {
  const key = req.headers['sec-websocket-key'];
  if (typeof key !== 'string') throw new Error('缺少 WebSocket Key');
  const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    '',
  ].join('\r\n'));
}

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let head: Buffer;
  if (len < 126) {
    head = Buffer.from([0x80 | opcode, len]);
  } else if (len <= 0xffff) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

export function sendWsText(socket: net.Socket, text: string): void {
  if (socket.destroyed || socket.writableEnded) return;
  try { socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8'))); } catch { /* socket closed */ }
}

export function sendWsClose(socket: net.Socket, code = 1000, reason = ''): void {
  if (socket.destroyed || socket.writableEnded) return;
  const payload = Buffer.alloc(2 + Buffer.byteLength(reason, 'utf8'));
  payload.writeUInt16BE(code, 0);
  payload.write(reason, 2, 'utf8');
  try {
    socket.write(encodeFrame(0x8, payload));
    socket.end();
  } catch { socket.destroy(); }
}

export function sendWsPong(socket: net.Socket, payload: Buffer): void {
  if (socket.destroyed || socket.writableEnded) return;
  try { socket.write(encodeFrame(0xa, payload)); } catch { /* ignore */ }
}

export function sendWsPing(socket: net.Socket, payload: Buffer = Buffer.alloc(0)): void {
  if (socket.destroyed || socket.writableEnded) return;
  try { socket.write(encodeFrame(0x9, payload)); } catch { /* ignore */ }
}

export function parseWsFrames(buffer: Buffer): { frames: WsFrame[]; rest: Buffer } {
  const frames: WsFrame[] = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset] ?? 0;
    const b1 = buffer[offset + 1] ?? 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) === 0x80;
    let length = b1 & 0x7f;
    let headerLength = 2;
    if (length === 126) {
      if (offset + 4 > buffer.length) break;
      length = buffer.readUInt16BE(offset + 2);
      headerLength = 4;
    } else if (length === 127) {
      if (offset + 10 > buffer.length) break;
      length = Number(buffer.readBigUInt64BE(offset + 2));
      headerLength = 10;
    }
    let mask: Buffer | null = null;
    if (masked) {
      if (offset + headerLength + 4 > buffer.length) break;
      mask = buffer.subarray(offset + headerLength, offset + headerLength + 4);
      headerLength += 4;
    }
    if (offset + headerLength + length > buffer.length) break;
    let payload = buffer.subarray(offset + headerLength, offset + headerLength + length);
    if (mask) {
      const decoded = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i += 1) decoded[i] = (payload[i] ?? 0) ^ (mask[i % 4] ?? 0);
      payload = decoded;
    }
    frames.push({ opcode, payload });
    offset += headerLength + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}
