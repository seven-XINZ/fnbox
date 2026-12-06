import { sh, which } from './util.js';

let binCache = null;
let checkedAt = 0;

export async function dockerBin() {
  if (binCache && Date.now() - checkedAt < 30000) return binCache;
  const b = which('docker');
  if (!b) {
    binCache = null;
    checkedAt = Date.now();
    return null;
  }
  const r = await sh(b, ['info', '--format', '{{.ServerVersion}}'], { timeout: 6000 });
  binCache = r.ok ? b : null;
  checkedAt = Date.now();
  return binCache;
}

async function d(args, opts = {}) {
  const bin = await dockerBin();
  if (!bin) throw Object.assign(new Error('Docker 不可用：未检测到 docker 守护进程'), { status: 503 });
  const r = await sh(bin, args, { timeout: opts.timeout || 20000, cwd: opts.cwd });
  if (!r.ok) throw Object.assign(new Error(r.stderr.trim() || r.stdout.trim() || 'docker 命令失败'), { status: 500 });
  return r.stdout;
}

const cache = new Map();
function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.value);
  return fn().then((v) => {
    cache.set(key, { at: Date.now(), value: v });
    return v;
  });
}

function parseLabels(raw) {
  const out = {};
  for (const part of String(raw || '').split(',')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export async function ps(all = true) {
  return cached(`ps:${all}`, 3000, async () => {
    const out = await d(['ps', all ? '-a' : '', '--format', '{{json .}}'].filter(Boolean));
    const rows = out
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    return rows.map((r) => {
      const labels = parseLabels(r.Labels);
      return {
        id: r.ID,
        name: r.Names,
        image: r.Image,
        state: r.State,
        status: r.Status,
        ports: r.Ports,
        created: r.CreatedAt,
        running: /^(up|running)/i.test(String(r.State || '').trim()) || /^up/i.test(String(r.Status || '').trim()),
        project: labels['com.docker.compose.project'] || '',
        composeFile: labels['com.docker.compose.project.config_files'] || '',
        workingDir: labels['com.docker.compose.project.working_dir'] || '',
        service: labels['com.docker.compose.service'] || '',
        labels,
      };
    });
  });
}

function safeEnv(env) {
  const keep = new Set(['TZ', 'PUID', 'PGID', 'UID', 'GID', 'PORT', 'NGINX_PORT', 'WEBUI_PORT', 'LOG_LEVEL']);
  return (Array.isArray(env) ? env : [])
    .filter((x) => keep.has(String(x || '').split('=')[0]))
    .map((x) => String(x).slice(0, 200));
}

function containerInfo(raw) {
  const ports = [];
  for (const [key, binds] of Object.entries(raw?.NetworkSettings?.Ports || {})) {
    const [port, proto] = key.split('/');
    if (!binds || !binds.length) ports.push({ container: Number(port), protocol: proto || 'tcp', host: '' });
    for (const b of binds || []) ports.push({ container: Number(port), protocol: proto || 'tcp', host: b.HostPort || '', ip: b.HostIp || '' });
  }
  const labels = raw?.Config?.Labels || {};
  return {
    id: raw?.Id || '',
    name: String(raw?.Name || '').replace(/^\//, ''),
    image: raw?.Config?.Image || '',
    state: raw?.State?.Status || '',
    running: !!raw?.State?.Running,
    status: raw?.State?.Status || '',
    restart: raw?.HostConfig?.RestartPolicy?.Name || '',
    networkMode: raw?.HostConfig?.NetworkMode || '',
    ports,
    mounts: (raw?.Mounts || []).map((m) => ({ type: m.Type || '', source: m.Source || '', destination: m.Destination || '', rw: !!m.RW, name: m.Name || '' })),
    labels: Object.fromEntries(Object.entries(labels).filter(([k]) => k.startsWith('com.docker.compose.'))),
    compose: {
      project: labels['com.docker.compose.project'] || '',
      file: labels['com.docker.compose.project.config_files'] || '',
      workingDir: labels['com.docker.compose.project.working_dir'] || '',
      service: labels['com.docker.compose.service'] || '',
      version: labels['com.docker.compose.version'] || '',
    },
    env: safeEnv(raw?.Config?.Env),
    created: raw?.Created || '',
  };
}

export async function inspect(id) {
  if (!/^[a-zA-Z0-9_.:-]+$/.test(String(id || ''))) throw Object.assign(new Error('无效的容器 ID'), { status: 400 });
  const out = await d(['inspect', String(id)], { timeout: 12000 });
  let rows;
  try { rows = JSON.parse(out); } catch { throw Object.assign(new Error('Docker inspect 返回格式错误'), { status: 500 }); }
  const raw = Array.isArray(rows) ? rows[0] : rows;
  if (!raw) throw Object.assign(new Error('容器不存在'), { status: 404 });
  return containerInfo(raw);
}

export async function summary() {
  return cached('summary', 5000, async () => {
    const bin = await dockerBin();
    if (!bin) return { available: false };
    const r = await sh(bin, ['info', '--format', '{{json .}}'], { timeout: 8000 });
    let info = {};
    if (r.ok) {
      try {
        info = JSON.parse(r.stdout);
      } catch {}
    }
    const list = await ps(true);
    return {
      available: true,
      containers: list.length,
      running: list.filter((c) => c.running).length,
      stopped: list.filter((c) => !c.running).length,
      images: info.Images || 0,
      version: info.ServerVersion || '',
      driver: info.Driver || '',
      memTotal: info.MemTotal || 0,
    };
  });
}

export async function images() {
  return cached('images', 8000, async () => {
    const out = await d(['images', '--format', '{{json .}}']);
    return out
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        try {
          const j = JSON.parse(l);
          return { id: j.ID, repo: j.Repository, tag: j.Tag, size: j.Size, created: j.CreatedSince || j.CreatedAt };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  });
}

export async function networks() {
  return cached('networks', 15000, async () => {
    const out = await d(['network', 'ls', '--format', '{{json .}}']);
    return out
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        try {
          const j = JSON.parse(l);
          return { id: j.ID, name: j.Name, driver: j.Driver, scope: j.Scope };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  });
}

export async function volumes() {
  return cached('volumes', 15000, async () => {
    const out = await d(['volume', 'ls', '--format', '{{json .}}']);
    return out
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        try {
          const j = JSON.parse(l);
          return { name: j.Name, driver: j.Driver, mountpoint: j.Mountpoint };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  });
}

export async function action(id, act) {
  const allowed = new Set(['start', 'stop', 'restart', 'pause', 'unpause', 'remove']);
  if (!allowed.has(act)) throw Object.assign(new Error('不支持的操作'), { status: 400 });
  const args = act === 'remove' ? ['rm', '-f', id] : [act, id];
  const out = await d(args, { timeout: 60000 });
  cache.clear();
  return { ok: true, output: out.trim().slice(0, 400) };
}

export async function logs(id, tail = 200) {
  const out = await d(['logs', '--tail', String(Math.min(2000, Math.max(10, tail))), id], { timeout: 20000 });
  return out;
}

export async function stats(id) {
  const out = await d(['stats', '--no-stream', '--format', '{{json .}}', id], { timeout: 15000 });
  try {
    return JSON.parse(out.trim());
  } catch {
    return null;
  }
}

export async function prune(kind = 'images') {
  const map = { images: ['image', 'prune', '-f'], builder: ['builder', 'prune', '-f'], volumes: ['volume', 'prune', '-f'], networks: ['network', 'prune', '-f'] };
  if (!map[kind]) throw Object.assign(new Error('不支持的清理类型'), { status: 400 });
  const out = await d(map[kind], { timeout: 120000 });
  cache.clear();
  return { ok: true, output: out.trim() };
}

export function invalidate() {
  cache.clear();
  checkedAt = 0;
}
