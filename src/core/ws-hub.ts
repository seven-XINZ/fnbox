import type net from 'node:net';
import { sendWsText } from './ws.js';

export interface WsClientMeta {
  uid?: string;
  connectedAt?: string;
}

interface WsClientEntry {
  socket: net.Socket;
  uid?: string | undefined;
  connectedAt: string;
}

const clients = new Set<WsClientEntry>();

export function registerWsClient(socket: net.Socket, meta: WsClientMeta = {}): () => void {
  const entry: WsClientEntry = {
    socket,
    uid: meta.uid,
    connectedAt: meta.connectedAt ?? new Date().toISOString(),
  };
  clients.add(entry);
  return () => { clients.delete(entry); };
}

export function broadcastWs(type: string, data: unknown, filter: { uid?: string } = {}): void {
  const text = JSON.stringify({ type, data, at: new Date().toISOString() });
  for (const entry of clients) {
    if (filter.uid && entry.uid !== filter.uid) continue;
    sendWsText(entry.socket, text);
  }
}

export function wsClientCount(): number {
  return clients.size;
}

export function wsClientUids(): string[] {
  return [...clients].map((entry) => entry.uid).filter((uid): uid is string => Boolean(uid));
}
