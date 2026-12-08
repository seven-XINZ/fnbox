import fs from 'node:fs';
import path from 'node:path';
import { tailFile, bytes } from '../lib/util.js';

const CANDIDATES = [
  { id: 'syslog', name: '系统日志', path: '/var/log/syslog' },
  { id: 'messages', name: '系统消息', path: '/var/log/messages' },
  { id: 'kern', name: '内核日志', path: '/var/log/kern.log' },
  { id: 'auth', name: '认证日志', path: '/var/log/auth.log' },
  { id: 'daemon', name: '守护进程', path: '/var/log/daemon.log' },
  { id: 'fnos', name: 'fnOS 日志', path: '/var/log/fnos/fnos.log' },
];

function sources(ctx) {
  const list = [{ id: 'app', name: '应用日志', path: path.join(ctx.dataDir, 'app.log') }];
  for (const c of CANDIDATES) {
    try {
      fs.accessSync(c.path, fs.constants.R_OK);
      const st = fs.statSync(c.path);
      list.push({ ...c, size: st.size, sizeText: bytes(st.size) });
    } catch {}
  }
  return list;
}

function resolveSource(ctx, id) {
  const list = sources(ctx);
  return list.find((s) => s.id === id) || list[0];
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/logs/sources',
      handler: async (req, res) => ctx.json(res, { ok: true, sources: sources(ctx) }),
    },
    {
      method: 'GET',
      path: '/api/logs',
      handler: async (req, res, _p, { qs }) => {
        const src = resolveSource(ctx, qs.get('source') || 'app');
        const lines = Math.min(2000, Number(qs.get('lines') || 200));
        const text = tailFile(src.path, lines);
        ctx.json(res, { ok: true, source: src.id, name: src.name, path: src.path, lines: text ? text.split('\n') : [], count: text ? text.split('\n').length : 0 });
      },
    },
    {
      method: 'GET',
      path: '/api/logs/stream',
      handler: async (req, res, _p, { qs }) => {
        const src = resolveSource(ctx, qs.get('source') || 'app');
        const sse = ctx.sse(res);
        let offset = 0;
        try {
          const st = fs.statSync(src.path);
          offset = Math.max(0, st.size - 4096);
          if (!offset) offset = 0;
          const fd = fs.openSync(src.path, 'r');
          const buf = Buffer.alloc(st.size - offset);
          fs.readSync(fd, buf, 0, buf.length, offset);
          fs.closeSync(fd);
          sse.send('chunk', { text: buf.toString('utf8') });
        } catch {}

        const timer = setInterval(() => {
          try {
            const st = fs.statSync(src.path);
            if (st.size < offset) offset = 0;
            if (st.size === offset) return;
            const fd = fs.openSync(src.path, 'r');
            const len = st.size - offset;
            const buf = Buffer.alloc(len);
            fs.readSync(fd, buf, 0, len, offset);
            fs.closeSync(fd);
            offset = st.size;
            sse.send('chunk', { text: buf.toString('utf8') });
          } catch {}
        }, 1500);
        timer.unref?.();
        req.on('close', () => {
          clearInterval(timer);
          sse.end();
        });
      },
    },
    {
      method: 'POST',
      path: '/api/logs/clear',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        if (body.source !== 'app') throw Object.assign(new Error('仅支持清空本应用日志'), { status: 400 });
        if (String(body.confirm || '') !== 'CLEAR_LOGS') throw Object.assign(new Error('清空日志需要确认词 CLEAR_LOGS'), { status: 400, code: 'EPERM' });
        fs.writeFileSync(path.join(ctx.dataDir, 'app.log'), '');
        ctx.audit('清空应用日志', '');
        ctx.json(res, { ok: true });
      },
    },
  ];
}
