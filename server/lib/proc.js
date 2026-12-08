import fs from 'node:fs';
import os from 'node:os';

const TICK = 100; // USER_HZ 常规值

/* ---------------- 状态容器 ---------------- */
const state = {
  prevCpu: null,
  prevNet: null,
  prevProc: new Map(),
  prevProcAt: 0,
  lastCpu: { total: 0, idle: 0, used: 0, pct: 0, iowait: 0, sys: 0, user: 0, nice: 0, irq: 0 },
  lastNet: [],
  history: [],
};

function readFile(p, def = '') {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return def;
  }
}

/* ---------------- CPU ---------------- */
export function cpuTimes() {
  const line = readFile('/proc/stat').split('\n')[0] || '';
  const f = line.trim().split(/\s+/);
  const nums = f.slice(1).map(Number);
  const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] = nums;
  const total = user + nice + system + idle + iowait + irq + softirq + steal;
  return { user, nice, system, idle, iowait, irq, softirq, steal, total };
}

export function sampleCpu() {
  const cur = cpuTimes();
  const prev = state.prevCpu;
  state.prevCpu = cur;
  if (!prev) {
    // 首次采样没有基线，按进程生命周期均值算会严重偏高，直接给 0，等下一个间隔再算
    return { ...cur, used: cur.total - cur.idle, pct: 0, iowaitPct: 0 };
  }
  const dt = Math.max(1, cur.total - prev.total);
  const dIdle = cur.idle - prev.idle;
  const dIowait = cur.iowait - prev.iowait;
  const used = dt - dIdle - dIowait;
  const pct = Math.round((used / dt) * 1000) / 10;
  const iowaitPct = Math.round((dIowait / dt) * 1000) / 10;
  const dUser = cur.user + cur.nice - prev.user - prev.nice;
  const dSys = cur.system + cur.irq + cur.softirq - prev.system - prev.irq - prev.softirq;
  return {
    pct: Math.max(0, Math.min(100, pct)),
    iowaitPct: Math.max(0, Math.min(100, iowaitPct)),
    userPct: Math.round((dUser / dt) * 1000) / 10,
    sysPct: Math.round((dSys / dt) * 1000) / 10,
    total: dt,
    used,
  };
}

/* ---------------- 内存 ---------------- */
export function memInfo() {
  const txt = readFile('/proc/meminfo');
  const map = {};
  for (const line of txt.split('\n')) {
    const m = line.match(/^(\w+):\s+(\d+)\s*(kB)?/);
    if (m) map[m[1]] = Number(m[2]) * (m[3] ? 1024 : 1);
  }
  const total = map.MemTotal || 0;
  const available = map.MemAvailable || map.MemFree || 0;
  const used = total - available;
  return {
    total,
    used,
    free: map.MemFree || 0,
    available,
    buffers: map.Buffers || 0,
    cached: map.Cached || 0,
    swapTotal: map.SwapTotal || 0,
    swapUsed: (map.SwapTotal || 0) - (map.SwapFree || 0),
    pct: total ? Math.round((used / total) * 1000) / 10 : 0,
    swapPct: map.SwapTotal ? Math.round(((map.SwapTotal - (map.SwapFree || 0)) / map.SwapTotal) * 1000) / 10 : 0,
  };
}

/* ---------------- 负载 / 温度 ---------------- */
export function loadAvg() {
  const f = readFile('/proc/loadavg', '0 0 0 0 0').trim().split(/\s+/);
  return { one: +f[0] || 0, five: +f[1] || 0, fifteen: +f[2] || 0, procs: f[3] || '' };
}

export function temps() {
  const out = [];
  try {
    for (const zone of fs.readdirSync('/sys/class/thermal')) {
      if (!zone.startsWith('thermal_zone')) continue;
      const t = Number(readFile(`/sys/class/thermal/${zone}/temp`, '').trim());
      const type = readFile(`/sys/class/thermal/${zone}/type`, '').trim();
      if (Number.isFinite(t) && t !== 0) out.push({ name: type || zone, celsius: Math.round(t / 100) / 10 });
    }
  } catch {}
  try {
    for (const hw of fs.readdirSync('/sys/class/hwmon')) {
      const dir = `/sys/class/hwmon/${hw}`;
      const name = readFile(`${dir}/name`, '').trim() || hw;
      for (const f of fs.readdirSync(dir)) {
        if (!/temp\d+_input/.test(f)) continue;
        const t = Number(readFile(`${dir}/${f}`, '').trim());
        if (Number.isFinite(t) && t !== 0) out.push({ name, celsius: Math.round(t / 100) / 10 });
      }
    }
  } catch {}
  // 去重 + 取最高
  const seen = new Set();
  return out.filter((t) => {
    const k = t.name;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => b.celsius - a.celsius);
}

/* ---------------- 网络 ---------------- */
export function netIfaces() {
  const txt = readFile('/proc/net/dev');
  const rows = [];
  const prevMap = new Map((state.prevNet || []).map((n) => [n.name, n]));
  for (const line of txt.split('\n').slice(2)) {
    const m = line.match(/^\s*(\S+):\s+(.*)$/);
    if (!m) continue;
    const name = m[1];
    if (name === 'lo') continue;
    const nums = m[2].trim().split(/\s+/).map(Number);
    const rx = nums[0] || 0;
    const tx = nums[8] || 0;
    const prev = prevMap.get(name);
    rows.push({
      name,
      rxBytes: rx,
      txBytes: tx,
      rxRate: 0,
      txRate: 0,
      rxPackets: nums[1] || 0,
      txPackets: nums[9] || 0,
      errors: (nums[2] || 0) + (nums[10] || 0),
      drops: (nums[3] || 0) + (nums[11] || 0),
      prevRx: rx,
      prevTx: tx,
      _prev: prev,
    });
  }
  state.prevNet = rows.map((r) => ({ name: r.name, rx: r.rxBytes, tx: r.txBytes }));
  return rows.map(({ _prev, prevRx, prevTx, ...r }) => r);
}

export function ifaceAddresses() {
  const ifaces = os.networkInterfaces();
  const out = {};
  for (const [name, addrs] of Object.entries(ifaces)) {
    out[name] = (addrs || []).map((a) => ({ address: a.address, family: a.family, mac: a.mac, internal: a.internal }));
  }
  return out;
}

/* ---------------- 进程 ---------------- */
export function processes(limit = 40, sort = 'cpu') {
  const now = Date.now();
  const dtJiffies = Math.max(1, (now - (state.prevProcAt || now)) / 1000 * TICK);
  const list = [];
  let pids = [];
  try {
    pids = fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p));
  } catch {}

  for (const pid of pids) {
    let stat = '';
    let status = '';
    try {
      stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    } catch {
      continue;
    }
    const rp = stat.lastIndexOf(')');
    const name = stat.slice(stat.indexOf('(') + 1, rp);
    const rest = stat.slice(rp + 2).split(' ');
    const utime = Number(rest[11]) || 0;
    const stime = Number(rest[12]) || 0;
    const stateChar = rest[0] || '?';
    const threads = Number(rest[17]) || 1;
    const rssMatch = status.match(/VmRSS:\s+(\d+)/);
    const rss = rssMatch ? Number(rssMatch[1]) * 1024 : 0;
    const uidMatch = status.match(/Uid:\s+(\d+)/);
    const uidv = uidMatch ? Number(uidMatch[1]) : 0;
    const cpuTicks = utime + stime;
    const prev = state.prevProc.get(pid);
    let cpuPct = 0;
    if (prev) cpuPct = Math.max(0, ((cpuTicks - prev) / dtJiffies) * 100);
    state.prevProc.set(pid, cpuTicks);
    list.push({
      pid: +pid,
      name,
      cpu: Math.round(cpuPct * 10) / 10,
      mem: rss,
      state: stateChar,
      threads,
      uid: uidv,
    });
  }
  if (sort === 'mem') list.sort((a, b) => b.mem - a.mem);
  else list.sort((a, b) => b.cpu - a.cpu || b.mem - a.mem);
  state.prevProcAt = now;
  // 清理已退出进程
  const alive = new Set(list.map((p) => String(p.pid)));
  if (state.prevProc.size > 4000) {
    for (const k of state.prevProc.keys()) if (!alive.has(k)) state.prevProc.delete(k);
  }
  return { list: list.slice(0, limit), total: list.length, sampledAt: now };
}

/* ---------------- 磁盘 IO / 容量 ---------------- */
export function diskUsage() {
  const mounts = [];
  let df = '';
  try {
    df = fs.readFileSync('/proc/mounts', 'utf8');
  } catch {}
  const seen = new Set();
  for (const line of df.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 3) continue;
    const [dev, mount, fsType] = f;
    if (seen.has(mount)) continue;
    if (fsType === 'overlay' || mount.includes('/docker/overlay2/')) continue;
    if (!/^(ext4|xfs|btrfs|f2fs|zfs|vfat|ntfs|exfat|tmpfs)$/.test(fsType) && !mount.startsWith('/vol')) continue;
    if (mount === '/' || mount.startsWith('/vol') || mount.startsWith('/mnt') || mount.startsWith('/media')) {
      seen.add(mount);
      mounts.push({ dev, mount, fsType });
    }
  }
  // 同一个设备可能被 btrfs 子卷 / bind mount 重复映射到多个目录。
  // 只保留最短的挂载点作为该设备的代表，避免把 15 个 Docker 子卷显示成 15 个存储卷。
  const byDevice = new Map();
  for (const m of mounts) {
    const key = `${m.dev}|${m.fsType}`;
    const prev = byDevice.get(key);
    if (!prev) { byDevice.set(key, m); continue; }
    if (m.mount.length < prev.mount.length) byDevice.set(key, m);
  }
  return [...byDevice.values()];
}

export function statfs(mount) {
  try {
    const st = fs.statfsSync(mount);
    const total = st.blocks * st.bsize;
    const free = st.bavail * st.bsize;
    const used = total - free;
    return { total, free, used, pct: total ? Math.round((used / total) * 1000) / 10 : 0 };
  } catch {
    return null;
  }
}

/* ---------------- 汇总采样 ---------------- */
export function sample() {
  const cpu = sampleCpu();
  const mem = memInfo();
  const load = loadAvg();
  const net = netIfaces();
  const ts = Date.now();
  const item = {
    ts,
    cpuPct: cpu.pct,
    iowait: cpu.iowaitPct,
    memPct: mem.pct,
    memUsed: mem.used,
    memTotal: mem.total,
    load1: load.one,
  };
  state.history.push(item);
  if (state.history.length > 240) state.history.shift();
  return { ts, cpu, mem, load, net, temps: temps().slice(0, 3) };
}

export function history() {
  return state.history.slice(-120);
}

export function historyLimits() {
  return { points: 240, returned: 120 };
}

export function cpuModel() {
  const txt = readFile('/proc/cpuinfo');
  const m = txt.match(/model name\s*:\s*(.+)/);
  return m ? m[1].trim() : os.cpus()[0]?.model || '未知';
}

export function uptimeSec() {
  const t = Number(readFile('/proc/uptime', '0').split(' ')[0]);
  return Number.isFinite(t) ? t : os.uptime();
}

export function resetPrev() {
  state.prevCpu = null;
  state.prevNet = null;
  state.prevProc.clear();
  state.prevProcAt = 0;
}
