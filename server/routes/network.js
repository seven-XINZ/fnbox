import fs from 'node:fs';
import os from 'node:os';
import * as proc from '../lib/proc.js';
import * as netview from '../lib/netview.js';
import { sh, which, bytes } from '../lib/util.js';

let prev = { at: 0, map: new Map() };

function rates() {
  const now = Date.now();
  const ifaces = proc.netIfaces();
  const out = [];
  for (const i of ifaces) {
    const p = prev.map.get(i.name);
    const dt = (now - prev.at) / 1000;
    let rxRate = 0;
    let txRate = 0;
    if (p && dt > 0) {
      rxRate = Math.max(0, (i.rxBytes - p.rx) / dt);
      txRate = Math.max(0, (i.txBytes - p.tx) / dt);
    }
    out.push({ ...i, rxRate, txRate, rxTotalText: bytes(i.rxBytes), txTotalText: bytes(i.txBytes) });
  }
  prev = { at: now, map: new Map(ifaces.map((i) => [i.name, { rx: i.rxBytes, tx: i.txBytes }])) };
  return out;
}

function routesTable() {
  const out = [];
  try {
    for (const line of fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 8 || !f[0]) continue;
      const hexToIp = (h) =>
        [3, 2, 1, 0].map((i) => parseInt(h.substr(i * 2, 2), 16)).join('.');
      out.push({
        iface: f[0],
        dest: hexToIp(f[1]),
        gateway: hexToIp(f[2]),
        mask: hexToIp(f[7]),
        metric: Number(f[6]),
        up: true,
      });
    }
  } catch {}
  return out;
}

function dns() {
  const list = [];
  try {
    for (const line of fs.readFileSync('/etc/resolv.conf', 'utf8').split('\n')) {
      const m = line.match(/^nameserver\s+(\S+)/);
      if (m) list.push(m[1]);
    }
  } catch {}
  return list;
}

function listeners() {
  const out = [];
  const decode = (hex) => {
    const [ipHex, portHex] = hex.split(':');
    const ip = [3, 2, 1, 0].map((i) => parseInt(ipHex.substr(i * 2, 2), 16)).join('.');
    return { ip, port: parseInt(portHex, 16) };
  };
  const files = [
    ['tcp', '/proc/net/tcp'],
    ['tcp6', '/proc/net/tcp6'],
    ['udp', '/proc/net/udp'],
  ];
  for (const [proto, file] of files) {
    try {
      for (const line of fs.readFileSync(file, 'utf8').split('\n').slice(1)) {
        const f = line.trim().split(/\s+/);
        if (f.length < 4) continue;
        const st = f[3];
        if (proto.startsWith('tcp') && st !== '0A') continue; // LISTEN
        if (proto === 'udp' && st !== '07') continue; // UNCONN
        const local = decode(f[1]);
        if (!local.port) continue;
        out.push({ proto, address: local.ip, port: local.port });
      }
    } catch {}
  }
  // 去重
  const seen = new Set();
  return out
    .filter((l) => {
      const k = `${l.proto}:${l.port}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.port - b.port)
    .slice(0, 300);
}


function osInfo() {
  try {
    const txt = fs.readFileSync('/etc/os-release', 'utf8');
    const get = (k) => (txt.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1]?.replace(/^"|"$/g, '') || '';
    return { id: (get('ID') || '').toLowerCase(), name: get('PRETTY_NAME') || get('NAME'), version: get('VERSION_ID'), like: (get('ID_LIKE') || '').toLowerCase() };
  } catch { return { id: '', name: 'Linux', version: '', like: '' }; }
}

async function firewallOptions() {
  const distro = osInfo();
  const native = fs.existsSync('/usr/trim/bin/security_service') || fs.existsSync('/usr/trim/bin/network_service');
  const has = (bin) => !!which(bin);
  const run = async (bin, args) => {
    if (!bin) return { ok: false, text: '未安装', code: -1 };
    const r = await sh(bin, args, { timeout: 4000 });
    return { ok: r.ok, text: (r.stdout + r.stderr).trim().replace(/\s+/g, ' ').slice(0, 240), code: r.code };
  };
  const ufwBin = which('ufw');
  const fwdBin = which('firewall-cmd');
  const nftBin = which('nft');
  const iptBin = which('iptables');
  const [ufw, fwd, nft, ipt] = await Promise.all([
    ufwBin ? run(ufwBin, ['status']) : Promise.resolve({ ok: false, text: '未安装', code: -1 }),
    fwdBin ? run(fwdBin, ['--state']) : Promise.resolve({ ok: false, text: '未安装', code: -1 }),
    nftBin ? run(nftBin, ['list', 'ruleset']) : Promise.resolve({ ok: false, text: '未安装', code: -1 }),
    iptBin ? run(iptBin, ['-S']) : Promise.resolve({ ok: false, text: '未安装', code: -1 }),
  ]);
  const isDeb = /debian|ubuntu/.test(distro.id + ' ' + distro.like);
  const isRhel = /rhel|fedora|centos|rocky|alma/.test(distro.id + ' ' + distro.like);
  const options = [
    {
      id: 'fnos', name: '飞牛原生安全中心', available: native, active: native ? true : null,
      desc: '优先使用 fnOS 自带的安全/网络入口，权限、日志和系统升级保持一致；fnbox 只读取状态并给出入口提示。',
      status: native ? '已识别（由 fnOS 管理）' : '未识别到 fnOS 安全服务',
      pros: ['与飞牛系统同源', '不引入额外守护进程', '升级/备份由系统负责'],
      cons: ['不同 fnOS 版本入口名称可能不同', 'fnbox 不直接改写原生规则'],
      usage: ['打开 fnOS 桌面 → 安全中心 / 网络设置 → 防火墙', '在原生界面放行或封禁端口', 'fnbox 的端口列表可用于对照检查'],
      command: '# 飞牛原生：建议在 fnOS 桌面安全中心操作\n# fnbox 只读识别，不会改动原生规则',
    },
    {
      id: 'ufw', name: 'UFW（Uncomplicated Firewall）', available: has('ufw'), active: /active|Status: active/i.test(ufw.text),
      desc: 'Debian / Ubuntu 系最省心的前端，规则简单、日志清晰；适合大多数 fnOS 用户。',
      status: ufw.text || '未安装', pros: ['命令直观、上手快', '与 Debian 生态一致', '适合单机 NAS'],
      cons: ['复杂 NAT/分流能力弱', '规则多时排查不如 nftables'],
      usage: ['sudo apt install ufw', 'sudo ufw default deny incoming', 'sudo ufw allow 22/tcp', 'sudo ufw allow 8621/tcp', 'sudo ufw enable', 'sudo ufw status verbose'],
      command: 'sudo ufw status verbose',
      install: 'sudo apt install -y ufw',
    },
    {
      id: 'firewalld', name: 'firewalld', available: has('firewall-cmd'), active: fwd.ok && /running/i.test(fwd.text),
      desc: '区域（zone）模型清晰，适合多网卡、多网段和需要动态重载的场景；RHEL 系默认。',
      status: fwd.text || '未安装', pros: ['zone 管理多网段', '支持热重载', '服务/端口抽象好'],
      cons: ['概念比 UFW 多', 'Debian 上不是默认组件'],
      usage: ['sudo apt install firewalld', 'sudo systemctl enable --now firewalld', 'sudo firewall-cmd --permanent --add-service=ssh', 'sudo firewall-cmd --permanent --add-port=8621/tcp', 'sudo firewall-cmd --reload', 'sudo firewall-cmd --list-all'],
      command: 'sudo firewall-cmd --state',
      install: 'sudo apt install -y firewalld',
    },
    {
      id: 'nftables', name: 'nftables', available: has('nft'), active: nft.ok,
      desc: '现代内核包过滤框架，性能好、规则表达强；适合需要精细控制和审计的高级用户。',
      status: nft.ok ? '规则集可读' : nft.text || '未安装', pros: ['内核原生、性能好', '规则可版本化', '适合复杂 NAT/转发'],
      cons: ['语法门槛高', '误配可能断网', '需要自己维护规则文件'],
      usage: ['sudo apt install nftables', 'sudo systemctl enable --now nftables', 'sudo nft list ruleset', '编辑 /etc/nftables.conf 后 sudo nft -f /etc/nftables.conf'],
      command: 'sudo nft list ruleset',
      install: 'sudo apt install -y nftables',
    },
    {
      id: 'iptables', name: 'iptables（兼容层）', available: has('iptables'), active: ipt.ok,
      desc: '老牌兼容方案，几乎所有 Linux 都可用；只建议在旧脚本/旧设备上继续使用。',
      status: ipt.text || '未安装', pros: ['兼容性最好', '资料最多', '适合旧脚本迁移'],
      cons: ['规则维护繁琐', '新系统多由 nftables 后端承接', '复杂规则易冲突'],
      usage: ['sudo iptables -S', 'sudo iptables -A INPUT -p tcp --dport 8621 -j ACCEPT', 'sudo iptables-save > /etc/iptables/rules.v4', '重启后需持久化规则'],
      command: 'sudo iptables -S',
      install: 'sudo apt install -y iptables',
    },
  ];
  const recommended = native ? 'fnos' : isRhel ? 'firewalld' : isDeb ? 'ufw' : 'nftables';
  let preferred = '';
  try { preferred = String((ctx.store.get('settings') || {}).preferredFirewall || ''); } catch {}
  if (!options.some((o) => o.id === preferred)) preferred = recommended;
  return { distro, native, recommended, preferred, options };
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/network',
      handler: async (req, res, _p, { qs }) => {
        const addr = proc.ifaceAddresses();
        const all = rates().map((i) => ({ ...i, addresses: addr[i.name] || [] }));
        const ifaces = netview.visible(all, qs.get('all') === '1');
        ctx.json(res, {
          ok: true,
          hostname: os.hostname(),
          ifaces,
          summary: netview.summarize(all, ifaces),
          routes: routesTable(),
          dns: dns(),
          listeners: listeners(),
        });
      },
    },
    {
      method: 'GET',
      path: '/api/network/traffic',
      handler: async (req, res, _p, { qs }) => {
        const all = rates();
        const ifaces = netview.visible(all, qs.get('all') === '1');
        ctx.json(res, { ok: true, ifaces, summary: netview.summarize(all, ifaces) });
      },
    },
    {
      method: 'POST',
      path: '/api/network/ping',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const host = String(body.host || '').trim();
        if (!/^[a-zA-Z0-9._\-:]+$/.test(host) || host.length > 200) throw Object.assign(new Error('目标地址无效'), { status: 400 });
        const bin = which('ping');
        if (!bin) throw Object.assign(new Error('系统未提供 ping 命令'), { status: 503 });
        const r = await sh(bin, ['-c', '4', '-W', '2', host], { timeout: 15000 });
        ctx.json(res, { ok: true, target: host, reachable: r.ok, output: (r.stdout + r.stderr).trim().slice(0, 2000) });
      },
    },
    {
      method: 'GET',
      path: '/api/network/speedtest',
      handler: async (req, res, _p, { qs }) => {
        const url = String(qs.get('url') || 'https://speed.cloudflare.com/__down?bytes=10485760');
        if (!/^https?:\/\//.test(url)) throw Object.assign(new Error('仅支持 http(s) 地址'), { status: 400 });
        const started = Date.now();
        try {
          const resp = await fetch(url, { signal: AbortSignal.timeout(20000) });
          let n = 0;
          const reader = resp.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            n += value.length;
          }
          const sec = Math.max(0.001, (Date.now() - started) / 1000);
          ctx.json(res, { ok: true, bytes: n, seconds: sec, mbps: Math.round((n * 8) / sec / 1e6 * 10) / 10 });
        } catch (e) {
          throw Object.assign(new Error(`测速失败：${e.message}`), { status: 502 });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/network/firewall',
      handler: async (req, res) => {
        try { ctx.json(res, { ok: true, ...(await firewallOptions()) }); }
        catch (e) { ctx.json(res, { ok: false, error: e.message }); }
      },
    },
    {
      method: 'POST',
      path: '/api/network/firewall/prefer',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const id = String(body.id || '').trim();
        const data = await firewallOptions();
        if (!data.options.some((o) => o.id === id)) throw Object.assign(new Error('不支持的防火墙方案'), { status: 400 });
        const settings = ctx.store.get('settings') || {};
        settings.preferredFirewall = id;
        ctx.store.set('settings', settings);
        ctx.audit('选择防火墙方案', id);
        ctx.json(res, { ok: true, preferred: id, recommended: data.recommended });
      },
    },
  ];
}
