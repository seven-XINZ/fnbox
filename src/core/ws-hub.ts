import type net from 'node:net';
import { sendWsText } from './ws.js';

const clients = new Set<net.Socket>();

export function registerWsClient(socket: net.Socket): () => void {
  clients.add(socket);
  return () => { clients.delete(socket); };
}

export function broadcastWs(type: string, data: unknown): void {
  const text = JSON.stringify({ type, data, at: new Date().toISOString() });
  for (const socket of clients) sendWsText(socket, text);
}

export function wsClientCount(): number {
  return clients.size;
}
