import fs from 'node:fs';
import { sh, which, bytes, pct } from '../lib/util.js';
import * as proc from '../lib/proc.js';

async function lsblk() {
  const bin = which('lsblk');
  if (!bin) return null;
  const r = await sh(bin, ['-J', '-o', 'NAME,SIZE,TYPE,MODEL,SERIAL,MOUNTPOINT,ROTA,TRAN'], { timeout: 10000 });
  if (!r.ok) return null;
  try {
    return JSON.parse(r.stdout).blockdevices || [];
  } catch {
    return null;
  }
}

function flatten(devs, depth = 0, out = []) {
  for (const d of devs || []) {
    out.push({
      name: d.name,
      size: d.size,
      type: d.type,
      model: (d.model || '').trim(),
      serial: (d.serial || '').trim(),
      mount: d.mountpoint || '',
      rot: d.rota === '1' || d.rota === 1,
      tran: d.tran || '',
      depth,
    });
    if (d.children) flatten(d.children, depth + 1, out);
  }
  return out;
}

function sysBlockFallback() {
  const out = [];
  try {
    for (const name of fs.readdirSync('/sys/block')) {
      if (/^(loop|ram|dm-|sr)/.test(name)) continue;
      const dir = `/sys/block/${name}`;
      const size = Number(fs.readFileSync(`${dir}/size`, 'utf8').trim()) * 512;
      const rot = fs.readFileSync(`${dir}/queue/rotational`, 'utf8').trim() === '1';
      let model = '';
      try {
        model = fs.readFileSync(`${dir}/device/model`, 'utf8').trim();
      } catch {}
      out.push({ name, size: bytes(size), type: 'disk', model, serial: '', mount: '', rot, tran: '', depth: 0 });
    }
  } catch {}
  return out;
}

function smartOf(device) {
  const bin = which('smartctl');
  if (!bin) return Promise.resolve({ available: false, reason: '未安装 smartctl（需在 fnOS 应用中心安装 smartmontools）' });
  return sh(bin, ['-a', '-j', device], { timeout: 20000 }).then((r) => {
    if (!r.stdout) return { available: false, reason: r.stderr.trim() || '读取失败' };
    try {
      const j = JSON.parse(r.stdout);
      const ata = j.ata_smart_attributes?.table || [];
      const temp = j.temperature?.current ?? (ata.find((a) => a.id === 194)?.raw?.value ?? null);
      const power = j.power_on_time?.hours ?? null;
      return {
        available: true,
        model: j.model_name || '',
        serial: j.serial_number || '',
        firmware: j.firmware_version || '',
        health: j.smart_status?.passed === true ? 'PASSED' : j.smart_status?.passed === false ? 'FAILED' : 'UNKNOWN',
        temp: temp === null ? null : Math.round(temp * 10) / 10,
        powerOnHours: power,
        reallocated: ata.find((a) => a.id === 5)?.raw?.value ?? null,
        pending: ata.find((a) => a.id === 197)?.raw?.value ?? null,
        crc: ata.find((a) => a.id === 199)?.raw?.value ?? null,
        protocol: j.device?.protocol || '',
        rotation: j.rotation_rate || 0,
      };
    } catch {
      return { available: false, reason: 'SMART 输出解析失败' };
    }
  });
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/storage',
      handler: async (req, res) => {
        const volumes = [];
        for (const m of proc.diskUsage()) {
          const st = proc.statfs(m.mount);
          if (!st) continue;
          volumes.push({ ...m, ...st, usedText: bytes(st.used), totalText: bytes(st.total), pct: pct(st.used, st.total) });
        }
        let devices = await lsblk();
        devices = devices ? flatten(devices) : sysBlockFallback();
        ctx.json(res, {
          ok: true,
          volumes,
          devices,
          totalSize: volumes.reduce((a, v) => a + v.total, 0),
          totalUsed: volumes.reduce((a, v) => a + v.used, 0),
          smartAvailable: !!which('smartctl'),
        });
      },
    },
    {
      method: 'GET',
      path: '/api/storage/smart',
      handler: async (req, res, _p, { qs }) => {
        const device = String(qs.get('device') || '').trim();
        if (!/^\/dev\/[a-zA-Z0-9_\-.]+$/.test(device)) throw Object.assign(new Error('无效的设备路径'), { status: 400 });
        const data = await smartOf(device);
        ctx.json(res, { ok: true, device, ...data });
      },
    },
    {
      method: 'GET',
      path: '/api/storage/pools',
      handler: async (req, res) => {
        const st = ctx.fnos.status();
        if (!st.configured) {
          ctx.json(res, {
            ok: true,
            available: false,
            reason: st.authAvailable ? '飞牛账号验证可用；存储池详情需连接 fnOS 远程接口，当前展示本机挂载卷' : '尚未连接 fnOS 原生接口',
            volumes: proc.diskUsage(),
          });
          return;
        }
        try {
          const data = await ctx.fnos.withClient((c) => c.storBasic());
          ctx.json(res, { ok: true, available: true, data });
        } catch (e) {
          ctx.json(res, { ok: true, available: false, reason: e.message, volumes: proc.diskUsage() });
        }
      },
    },
    {
      method: 'POST',
      path: '/api/storage/trim',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const mount = String(body.mount || '');
        if (!fs.existsSync(mount)) throw Object.assign(new Error('挂载点不存在'), { status: 400 });
        const bin = which('fstrim');
        if (!bin) throw Object.assign(new Error('系统未提供 fstrim'), { status: 503 });
        const r = await sh(bin, ['-v', mount], { timeout: 60000 });
        ctx.audit('TRIM', mount);
        ctx.json(res, { ok: r.ok, output: (r.stdout + r.stderr).trim() });
      },
    },
  ];
}
