import fs from 'node:fs';
import { sh, which } from './util.js';
import { probe as probeGuard } from './guard.js';
import { rootEnabled } from './privilege.js';

/**
 * 能力探测：所有功能在缺依赖时优雅降级，不阻塞启动。
 */
const cache = { at: 0, value: null };
const TTL = 15000;

export async function probe() {
  const now = Date.now();
  if (cache.value && now - cache.at < TTL) return cache.value;

  const caps = {
    docker: null,
    dockerCompose: false,
    smartctl: null,
    rsync: null,
    sensors: null,
    ip: !!which('ip'),
    ss: !!which('ss'),
    bash: !!which('bash'),
    systemctl: !!which('systemctl'),
    journalctl: !!which('journalctl'),
    fnos: false,
    guard: null,
    procfs: fs.existsSync('/proc/stat'),
    sysfs: fs.existsSync('/sys/class'),
    unixSocket: true,
    openresty: null,
    fstrim: null,
    appcenter: null,
    root: rootEnabled(),
  };

  const dockerBin = which('docker');
  if (dockerBin) {
    const r = await sh(dockerBin, ['version', '--format', '{{.Server.Version}}'], { timeout: 6000 });
    if (r.ok) {
      caps.docker = { bin: dockerBin, version: r.stdout.trim() };
      const c = await sh(dockerBin, ['compose', 'version', '--format', '{{.Version}}'], { timeout: 6000 });
      caps.dockerCompose = c.ok && !!c.stdout.trim();
    } else {
      caps.docker = { bin: dockerBin, version: null, error: r.stderr.trim().slice(0, 160) };
    }
  }

  const smart = which('smartctl');
  if (smart) {
    const r = await sh(smart, ['--version'], { timeout: 5000 });
    if (r.ok) caps.smartctl = { bin: smart, version: r.stdout.split('\n')[0].trim() };
  }

  const openresty = which('openresty') || (fs.existsSync('/usr/local/openresty/bin/openresty') ? '/usr/local/openresty/bin/openresty' : null);
  caps.openresty = !!openresty;
  // fnOS 上 OpenResty 通常以 Docker 容器运行；只探测宿主机二进制会把“可预览但不可应用”误判成缺能力。
  if (dockerBin && caps.docker) {
    const ps = await sh(dockerBin, ['ps', '--format', '{{.Names}} {{.Image}} {{.State}}'], { timeout: 5000 });
    if (ps.ok && /openresty|nginx/i.test(ps.stdout || '')) caps.openresty = true;
  }

  const fstrim = which('fstrim');
  caps.fstrim = !!fstrim;

  const appcenter = which('appcenter-cli') || (fs.existsSync('/usr/trim/bin/appcenter-cli') ? '/usr/trim/bin/appcenter-cli' : null);
  caps.appcenter = appcenter ? { bin: appcenter } : false;

  const rsync = which('rsync');
  if (rsync) {
    const r = await sh(rsync, ['--version'], { timeout: 5000 });
    if (r.ok) caps.rsync = { bin: rsync, version: r.stdout.split('\n')[0].trim() };
  }

  // fnOS 私有 WebSocket 端口（默认 5666）是否可达 —— 仅本机探测
  caps.fnos = fs.existsSync('/usr/trim') || fs.existsSync('/var/apps') || fs.existsSync('/usr/local/apps');
  try {
    const g = probeGuard();
    caps.guard = { ok: g.ok, status: g.status, code: g.code, fixHint: g.fixHint, deny: g.file?.deny ?? null, source: g.file?.path || '', socket: !!g.socket };
  } catch (e) {
    caps.guard = { ok: false, status: 'degraded', code: 'GUARD_PROBE_FAIL', fixHint: String(e.message || e).slice(0, 160), deny: null };
  }

  cache.at = now;
  cache.value = caps;
  return caps;
}

export function invalidate() {
  cache.at = 0;
  cache.value = null;
}

export function summary(caps) {
  const items = [];
  items.push({ key: 'docker', label: 'Docker', ok: !!caps.docker && !!caps.docker.version, detail: caps.docker?.version || '未检测到' });
  items.push({ key: 'smart', label: 'SMART', ok: !!caps.smartctl, detail: caps.smartctl?.version || '未安装 smartctl' });
  items.push({ key: 'rsync', label: 'rsync', ok: !!caps.rsync, detail: caps.rsync?.version || '未安装' });
  items.push({ key: 'bash', label: 'bash', ok: !!caps.bash, detail: caps.bash ? '可用' : '未安装' });
  items.push({ key: 'ip', label: 'iproute2', ok: !!caps.ip, detail: caps.ip ? '可用' : '未安装' });
  items.push({ key: 'ss', label: 'ss', ok: !!caps.ss, detail: caps.ss ? '可用' : '未安装' });
  items.push({ key: 'smartctl', label: 'SMART（smartctl）', ok: !!caps.smartctl, detail: caps.smartctl?.version || '未安装 smartctl' });
  items.push({ key: 'procfs', label: '/proc', ok: caps.procfs, detail: caps.procfs ? '可用' : '不可用' });
  items.push({ key: 'sysfs', label: '/sys', ok: caps.sysfs, detail: caps.sysfs ? '可用' : '不可用' });
  items.push({ key: 'fnos', label: 'fnOS', ok: caps.fnos, detail: caps.fnos ? '原生环境' : '通用 Linux' });
  items.push({ key: 'guard', label: 'IP 防护', ok: !!caps.guard && caps.guard.ok, detail: caps.guard ? (caps.guard.ok ? `名单 ${caps.guard.deny} 条` : `${caps.guard.status} · ${caps.guard.code}`) : '未探测' });
  items.push({ key: 'compose', label: 'Docker Compose', ok: !!caps.dockerCompose, detail: caps.dockerCompose ? '可用' : '未检测到' });
  items.push({ key: 'root', label: 'root', ok: !!caps.root, detail: caps.root ? 'Root 权限已开启' : 'Root 权限已关闭/非 root' });
  items.push({ key: 'mapGeo', label: '归属地库', ok: null, detail: '按地图页按需探测' });
  items.push({ key: 'openresty', label: 'OpenResty', ok: null, detail: '按站点页按需探测' });
  items.push({ key: 'appcenter', label: '应用中心 CLI', ok: !!caps.appcenter, detail: caps.appcenter?.bin || '未检测到' });
  return items;
}
