/**
 * 增量日志读取：inode + offset，支持轮转、截断和单轮 8MB 上限。
 * 不调用 tail -f，也不阻塞请求线程。
 */
import fs from 'node:fs';
import path from 'node:path';

const PRIVATE = /^(10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/;

export function inCidrs(ip, cidrs = []) {
  const m = String(ip || '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const n = ((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) >>> 0;
  for (const raw of cidrs) {
    const c = String(raw || '').trim();
    const [base, bitsRaw] = c.split('/');
    const b = base.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!b) continue;
    const bits = Number(bitsRaw === undefined ? 32 : bitsRaw);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) continue;
    const bn = ((+b[1] << 24) | (+b[2] << 16) | (+b[3] << 8) | +b[4]) >>> 0;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if (((n & mask) >>> 0) === ((bn & mask) >>> 0)) return true;
  }
  return false;
}

/** 只信任最后一跳可信代理写入的 XFF；未配置则不采信。 */
export function realIp(remote, xff, trusted = []) {
  const r = String(remote || '').trim();
  if (!xff || !trusted.length) return r;
  if (!(inCidrs(r, trusted) || PRIVATE.test(r))) return r;
  const chain = String(xff).split(',').map((s) => s.trim()).filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!PRIVATE.test(chain[i]) && !inCidrs(chain[i], trusted)) return chain[i];
  }
  return r;
}

function filesOf(paths = []) {
  const out = [];
  for (const raw of paths) {
    const p = String(raw || '').trim();
    if (!p) continue;
    try {
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        for (const name of fs.readdirSync(p)) {
          if (!/\.log(?:\.\d+)?$/.test(name) && !/access/i.test(name)) continue;
          const f = path.join(p, name);
          try { if (fs.statSync(f).isFile()) out.push(f); } catch {}
        }
      } else if (st.isFile()) out.push(p);
    } catch {}
  }
  return [...new Set(out)];
}

export function createReader() {
  const state = new Map();
  let lastPoll = 0;

  function readOne(file, onLine, budget) {
    let st;
    try { st = fs.statSync(file); } catch { return 0; }
    if (!st.isFile()) return 0;
    const prev = state.get(file);
    if (!prev || prev.ino !== st.ino || st.size < prev.off) state.set(file, { ino: st.ino, off: 0 });
    const cur = state.get(file);
    if (st.size <= cur.off) return 0;
    const size = Math.min(budget, st.size - cur.off);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size);
    let read = 0;
    try { read = fs.readSync(fd, buf, 0, size, cur.off); } finally { fs.closeSync(fd); }
    const text = buf.subarray(0, read).toString('utf8');
    const lastNl = text.lastIndexOf('\n');
    // 末尾半行回退 offset，下一轮补齐后再解析，避免丢日志
    if (lastNl < 0) return 0;
    const consumed = Buffer.byteLength(text.slice(0, lastNl + 1), 'utf8');
    cur.off += consumed;
    for (const line of text.slice(0, lastNl).split('\n')) if (line.trim()) onLine(line);
    return consumed;
  }

  return {
    poll(paths, onLine, maxBytes = 8 * 1024 * 1024) {
      const now = Date.now();
      if (now - lastPoll < 150) return 0;
      lastPoll = now;
      let budget = maxBytes;
      for (const file of filesOf(paths)) {
        if (budget <= 0) break;
        budget -= readOne(file, onLine, budget);
      }
      return maxBytes - budget;
    },
    files(paths) { return filesOf(paths); },
    reset() { state.clear(); },
    state() { return [...state.entries()].map(([file, v]) => ({ file, ...v })); },
  };
}
