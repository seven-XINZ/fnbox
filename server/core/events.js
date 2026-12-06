/* SSE 事件总线：所有实时数据都从 GET /api/stream 推送，前端不再轮询。 */
const clients = new Set();
let seq = 0;

export function subscribe(sse, meta = {}) {
  const granted = new Set(['dashboard', 'metrics', 'change', 'job', 'hello']);
  for (const t of (meta.topics || [])) if (t) granted.add(String(t));
  const client = { id: ++seq, sse, meta, topics: granted };
  clients.add(client);
  const off = () => clients.delete(client);
  return { id: client.id, off, client };
}

export function publish(topic, data) {
  for (const c of clients) {
    if (!c.topics.has(topic)) continue;
    try { c.sse.send(topic, data); } catch { clients.delete(c); }
  }
}

export function count() { return clients.size; }

export function stats() {
  return { clients: clients.size, seq };
}

export function heartbeat() {
  for (const c of clients) {
    try { c.sse.send('ping', { at: Date.now() }); } catch { clients.delete(c); }
  }
}
