import type net from 'node:net';
import { sendWsClose, sendWsPing } from './ws.js';

export interface TerminalWsGuardOptions {
  heartbeatIntervalMs?: number;
  idleTimeoutMs?: number;
  onTimeout?: (reason: string) => void;
}

export interface TerminalWsGuard {
  markClientActivity: () => void;
  markPong: () => void;
  stop: () => void;
}

export const DEFAULT_TERMINAL_MAX_FRAME_BYTES = 256 * 1024;

export function isOversizedWsFrame(payloadLength: number, maxBytes = DEFAULT_TERMINAL_MAX_FRAME_BYTES): boolean {
  return Number.isFinite(payloadLength) && payloadLength > maxBytes;
}

export function createTerminalWsGuard(socket: net.Socket, options: TerminalWsGuardOptions = {}): TerminalWsGuard {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 10 * 60_000;
  const idleCheckIntervalMs = Math.min(15_000, Math.max(100, idleTimeoutMs / 4));
  let alive = true;
  let lastActivityAt = Date.now();
  let stopped = false;
  let heartbeatTimer: NodeJS.Timeout;
  let idleTimer: NodeJS.Timeout;

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeatTimer);
    clearInterval(idleTimer);
  };

  const close = (code: number, reason: string): void => {
    if (stopped) return;
    stop();
    sendWsClose(socket, code, reason);
    options.onTimeout?.(reason);
  };

  heartbeatTimer = setInterval(() => {
    if (stopped) return;
    if (!alive) {
      close(1001, 'terminal heartbeat timeout');
      return;
    }
    alive = false;
    sendWsPing(socket);
  }, heartbeatIntervalMs);

  idleTimer = setInterval(() => {
    if (stopped) return;
    if (Date.now() - lastActivityAt > idleTimeoutMs) {
      close(1001, 'terminal idle timeout');
    }
  }, idleCheckIntervalMs);

  heartbeatTimer.unref?.();
  idleTimer.unref?.();

  return {
    markClientActivity() {
      lastActivityAt = Date.now();
    },
    markPong() {
      alive = true;
      lastActivityAt = Date.now();
    },
    stop,
  };
}
