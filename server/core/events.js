/**
 * 事件总线 + SSE 订阅。
 *
 * - emit(type, payload) 使用 `域.动作.结果`，如 `media.refresh.ok`。
 * - 内存环形缓冲 500 条，磁盘按天 JSONL 保留 7 天。
 * - 订阅支持 topics 多选、Last-Event-ID 补发、15s 心跳、单连接 20 条/秒合并。
 * - 保留旧的 publish(topic, data)，兼容 dashboard / metrics / change / job 事件。
 */
import fs from 'node:fs';
import path from 'node:path';

const RING = 500;
const RETENTION_DAYS = 7;
const MAX_PER_SEC = 20;
const MAX_CLIENTS = Math.max(8, Number(process.env.SS_STREAM_MAX_CLIENTS) || 64);

let seq = 0;
let dataDir = '';
let ring = [];
const clients = new Set();

export function configure(opts = {}) {
  dataDir = opts.dataDir || dataDir;
  if (!dataDir) return;
  fs.mkdirSync(path.join(dataDir, 'events'), { recursive: true });
  cleanupOld();
}

function eventDir() {
  return path.join(dataDir, 'events');
}

function dayFile(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return path.join(eventDir(), `events-${y}-${m}-${day}.jsonl`);
}

function cleanupOld() {
  try {
    const cut = Date.now() - RETENTION_DAYS * 86400000;
    for (const name of fs.readdirSync(eventDir())) {
      if (!/^events-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) continue;
      const m = name.match(/events-(\d{4})-(\d{2})-(\d{2})/);
      const t = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00+08:00`).getTime();
      if (t < cut) fs.rmSync(path.join(eventDir(), name), { force: true });
    }
  } catch {}
}

function persist(ev) {
  if (!dataDir) return;
  try {
    fs.mkdirSync(eventDir(), { recursive: true });
    fs.appendFileSync(dayFile(new Date(ev.at)), JSON.stringify(ev) + '\n');
  } catch {}
}

function topicsOf(meta = {}) {
  const raw = Array.isArray(meta) ? meta : meta.topics || meta;
  const list = Array.isArray(raw) ? raw : String(raw || '').split(',');
  return new Set(list.map((x) => String(x || '').trim()).filter(Boolean));
}

function matches(client, type) {
  if (!client.topics.size) return true;
  if (client.topics.has('*')) return true;
  if (client.topics.has(type)) return true;
  const domain = String(type).split('.')[0];
  if (client.topics.has(domain)) return true;
  if (client.topics.has(`${domain}.*`)) return true;
  return false;
}

function sendTo(client, ev) {
  if (client.sse === null) return;
  const now = Date.now();
  if (now - client.windowStart >= 1000) {
    client.windowStart = now;
    client.count = 0;
    client.pending.clear();
  }
  if (client.count < MAX_PER_SEC) {
    client.count++;
    try { client.sse.send(ev.type, ev.payload, ev.id); } catch { clients.delete(client); }
    return;
  }
  client.pending.set(ev.type, ev);
  if (!client.flushTimer) {
    client.flushTimer = setTimeout(() => {
      client.flushTimer = null;
      const list = [...client.pending.values()];
      client.pending.clear();
      if (!list.length) return;
      try { client.sse.send('batch', { events: list, merged: list.length }, list[list.length - 1].id); } catch { clients.delete(client); }
    }, 80);
    client.flushTimer.unref?.();
  }
}

export function canSubscribe() { return clients.size < MAX_CLIENTS; }

export function subscribe(sse, meta = {}) {
  const client = {
    id: ++seq,
    sse,
    meta,
    topics: topicsOf(meta),
    windowStart: Date.now(),
    count: 0,
    pending: new Map(),
    flushTimer: null,
  };
  clients.add(client);
  const off = () => {
    if (client.flushTimer) clearTimeout(client.flushTimer);
    clients.delete(client);
  };
  return { id: client.id, off, client };
}

export function emit(type, payload = {}) {
  const ev = { id: String(++seq), type: String(type), at: Date.now(), payload };
  ring.push(ev);
  if (ring.length > RING) ring = ring.slice(-RING);
  persist(ev);
  for (const c of clients) if (matches(c, ev.type)) sendTo(c, ev);
  return ev;
}

/** 兼容旧代码：publish('change', data) 等价 emit('change', data)。 */
export function publish(topic, data) {
  return emit(topic, data);
}

export function since(lastId, topics = []) {
  const id = Number(lastId || 0);
  const filter = topicsOf({ topics });
  return ring.filter((ev) => Number(ev.id) > id && (!filter.size || filter.has('*') || filter.has(ev.type) || filter.has(String(ev.type).split('.')[0])));
}

export function count() { return clients.size; }
export function stats() { return { clients: clients.size, seq, ring: ring.length, maxClients: MAX_CLIENTS, pressure: clients.size >= MAX_CLIENTS }; }

export function heartbeat() {
  for (const c of clients) {
    try { c.sse.send('ping', { at: Date.now() }); } catch { clients.delete(c); }
  }
}

export function recent(limit = 100) {
  return ring.slice(-Math.max(1, limit));
}

export function ringSize() { return ring.length; }
