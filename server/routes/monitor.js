import fs from 'node:fs';
import * as proc from '../lib/proc.js';

function disksIo() {
  const out = [];
  try {
    const prevPath = '/tmp/.fnbox-diskstat';
    const lines = fs.readFileSync('/proc/diskstats', 'utf8').split('\n');
    let prev = {};
    try { prev = JSON.parse(fs.readFileSync(prevPath, 'utf8') || '{}'); } catch {}
    const now = Date.now();
    const cur = {};
    for (const line of lines) {
      const f = line.trim().split(/\s+/);
      if (f.length < 14) continue;
      const name = f[2];
      if (/^(loop|ram|dm-|sr)/.test(name)) continue;
      if (!/^(sd|nvme|vd|mmcblk|md)/.test(name)) continue;
      // 只统计整盘/阵列，跳过 sda1、nvme0n1p1 之类分区，避免重复计数
      if (!fs.existsSync(`/sys/block/${name}`)) continue;
      const readSectors = Number(f[5]) || 0;
      const writeSectors = Number(f[9]) || 0;
      cur[name] = { readSectors, writeSectors };
      const p = prev[name];
      let rRate = 0;
      let wRate = 0;
      if (p && prev._ts) {
        const dt = (now - prev._ts) / 1000;
        if (dt > 0) {
          rRate = ((readSectors - p.readSectors) * 512) / dt;
          wRate = ((writeSectors - p.writeSectors) * 512) / dt;
        }
      }
      out.push({ name, readRate: Math.max(0, Math.round(rRate)), writeRate: Math.max(0, Math.round(wRate)) });
    }
    cur._ts = now;
    fs.writeFileSync(prevPath, JSON.stringify(cur));
  } catch {}
  return out;
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/metrics',
      handler: async (req, res) => {
        const s = proc.sample();
        ctx.json(res, { ok: true, ...s, history: proc.history() });
      },
    },
    {
      method: 'GET',
      path: '/api/processes',
      handler: async (req, res, _p, { qs }) => {
        const limit = Math.min(200, Number(qs.get('limit') || 40));
        const sort = qs.get('sort') === 'mem' ? 'mem' : 'cpu';
        const data = proc.processes(limit, sort);
        ctx.json(res, { ok: true, ...data });
      },
    },
    {
      method: 'POST',
      path: '/api/processes/kill',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const pid = Number(body.pid);
        if (!pid || pid === process.pid) throw Object.assign(new Error('无效的进程号'), { status: 400 });
        try {
          process.kill(pid, body.force ? 'SIGKILL' : 'SIGTERM');
        } catch (e) {
          throw Object.assign(new Error(`结束进程失败：${e.code === 'EPERM' ? '权限不足（非 root）' : e.message}`), { status: 403 });
        }
        ctx.audit('结束进程', `pid=${pid}`);
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'GET',
      path: '/api/monitor/io',
      handler: async (req, res) => ctx.json(res, { ok: true, disks: disksIo() }),
    },
    {
      method: 'GET',
      path: '/api/monitor/uptime',
      handler: async (req, res) => ctx.json(res, { ok: true, uptime: proc.uptimeSec(), load: proc.loadAvg() }),
    },
  ];
}
