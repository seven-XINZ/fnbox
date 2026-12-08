import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sh, which } from './util.js';
import { run as runProc } from './exec.js';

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
  const r = await sh(bin, args, { timeout: opts.timeout || 20000, cwd: opts.cwd, maxBuffer: opts.maxBuffer, literalArgs: opts.literalArgs });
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
        running: /^(up|running|paused)/i.test(String(r.State || '').trim()) || /^up/i.test(String(r.Status || '').trim()),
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
  const managed = labels['fnbox.managed'] === '1';
  const composeProject = managed ? '' : (labels['com.docker.compose.project'] || '');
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
    managed,
    rebuildable: managed,
    rebuildReason: managed ? '' : '仅支持 fnbox 自建容器（带 fnbox.managed=1）',
    labels: managed ? {} : Object.fromEntries(Object.entries(labels).filter(([k]) => k.startsWith('com.docker.compose.'))),
    compose: {
      project: composeProject,
      file: labels['com.docker.compose.project.config_files'] || '',
      workingDir: labels['com.docker.compose.project.working_dir'] || '',
      service: labels['com.docker.compose.service'] || '',
      version: labels['com.docker.compose.version'] || '',
    },
    env: safeEnv(raw?.Config?.Env),
    networks: Object.entries(raw?.NetworkSettings?.Networks || {}).map(([name, n]) => ({ name, ip: n?.IPAddress || '', ipv6: n?.GlobalIPv6Address || '', aliases: n?.Aliases || [] })),
    restartPolicy: {
      name: raw?.HostConfig?.RestartPolicy?.Name || 'no',
      maximumRetryCount: Number(raw?.HostConfig?.RestartPolicy?.MaximumRetryCount || 0),
    },
    resources: {
      nanoCpus: Number(raw?.HostConfig?.NanoCpus || 0),
      memory: Number(raw?.HostConfig?.Memory || 0),
      memorySwap: Number(raw?.HostConfig?.MemorySwap || 0),
      pidsLimit: Number(raw?.HostConfig?.PidsLimit || 0),
    },
    health: raw?.State?.Health ? { status: raw.State.Health.Status || '', failingStreak: raw.State.Health.FailingStreak || 0 } : null,
    exitCode: raw?.State?.ExitCode ?? null,
    restartCount: Number(raw?.RestartCount || 0),
    created: raw?.Created || '',
  };
}

async function inspectRaw(id) {
  if (!/^[a-zA-Z0-9_.:-]+$/.test(String(id || ''))) throw Object.assign(new Error('无效的容器 ID'), { status: 400 });
  const out = await d(['inspect', String(id)], { timeout: 12000 });
  let rows;
  try { rows = JSON.parse(out); } catch { throw Object.assign(new Error('Docker inspect 返回格式错误'), { status: 500 }); }
  const raw = Array.isArray(rows) ? rows[0] : rows;
  if (!raw) throw Object.assign(new Error('容器不存在'), { status: 404 });
  return raw;
}

export async function inspect(id) {
  return containerInfo(await inspectRaw(id));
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

/** 读取最近一段 Docker 事件。用有限时间窗 + until，避免长连接和常驻进程。 */
export async function events(opts = {}) {
  const minutes = Math.min(60, Math.max(1, Number(opts.minutes) || 5));
  const limit = Math.min(500, Math.max(1, Number(opts.limit) || 200));
  const since = Math.floor(Date.now() / 1000) - minutes * 60;
  const until = Math.floor(Date.now() / 1000);
  const args = ['events', '--since', String(since), '--until', String(until), '--format', '{{json .}}'];
  const type = String(opts.type || '').trim();
  if (type && /^(container|image|network|volume|daemon|service|node|secret|config)$/.test(type)) args.push('--filter', 'type=' + type);
  const out = await d(args, { timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
  const rows = out.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean).filter((e) => !/^exec_(create|start|die)/.test(String(e.Action || e.action || '')));
  const events = rows.slice(-limit).map((e) => {
    const a = e.Actor || {};
    const attrs = a.Attributes || {};
    return {
      time: Number(e.time || 0),
      type: String(e.Type || e.type || ''),
      action: String(e.Action || e.action || '').slice(0, 80),
      scope: String(e.scope || ''),
      status: String(e.status || '').slice(0, 80),
      id: String(a.ID || '').slice(0, 12),
      name: String(attrs.name || attrs.image || attrs.container || '').slice(0, 120),
      image: String(attrs.image || '').slice(0, 120),
    };
  });
  return {
    ok: true,
    available: true,
    minutes,
    since,
    until,
    type: type || '',
    count: events.length,
    events,
  };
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
  const allowed = new Set(['start', 'stop', 'restart', 'pause', 'unpause']);
  if (!allowed.has(act)) throw Object.assign(new Error('不支持的操作；删除容器请使用 /remove 接口'), { status: 400, code: 'EINVALID' });
  const args = [act, id];
  const out = await d(args, { timeout: 60000 });
  cache.clear();
  return { ok: true, output: out.trim().slice(0, 400) };
}

export async function logs(id, tail = 200, opts = {}) {
  const args = ['logs', '--tail', String(Math.min(2000, Math.max(10, tail)))];
  if (opts.timestamps) args.push('--timestamps');
  args.push(id);
  const out = await d(args, { timeout: 20000 });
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

/* ------------------------------------------------------------------ */
/* 真实 Docker 根目录、磁盘占用与清理预演                              */
/* ------------------------------------------------------------------ */

export function parseSize(raw) {
  const s = String(raw ?? '').trim();
  if (!s || /^N\/A$/i.test(s)) return 0;
  const m = s.replace(/,/g, '').match(/([0-9]+(?:\.[0-9]+)?)\s*(B|kB|KB|KiB|MB|MiB|GB|GiB|TB|TiB)?/i);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = (m[2] || 'B').toLowerCase();
  const mul = { b: 1, kb: 1000, kib: 1024, mb: 1000 ** 2, mib: 1024 ** 2, gb: 1000 ** 3, gib: 1024 ** 3, tb: 1000 ** 4, tib: 1024 ** 4 }[unit] || 1;
  return Math.round(n * mul);
}

export function parseDfRows(text) {
  const out = { images: [], containers: [], volumes: [], builder: [] };
  let section = '';
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/Images space usage:/i.test(line)) { section = 'images'; continue; }
    if (/Containers space usage:/i.test(line)) { section = 'containers'; continue; }
    if (/Local Volumes space usage:/i.test(line)) { section = 'volumes'; continue; }
    if (/Build cache usage:/i.test(line)) { section = 'builder'; continue; }
    if (!section || !line.trim()) continue;
    if (/^(REPOSITORY|CONTAINER ID|VOLUME NAME|CACHE ID)\b/i.test(line.trim())) continue;
    const cols = line.trim().split(/\s{2,}/).map((x) => x.trim());
    if (section === 'images' && cols.length >= 6) {
      out.images.push({ repo: cols[0], tag: cols[1], id: cols[2], created: cols[3], size: cols[4], sizeBytes: parseSize(cols[4]), containers: Number(cols[7] || 0) });
    } else if (section === 'containers' && cols.length >= 4) {
      out.containers.push({ id: cols[0], image: cols[1], command: cols[2], created: cols[3], size: cols[4], sizeBytes: parseSize(cols[4]) });
    } else if (section === 'volumes' && cols.length >= 3) {
      out.volumes.push({ name: cols[0], links: Number(cols[1] || 0), size: cols[2], sizeBytes: parseSize(cols[2]) });
    } else if (section === 'builder' && cols.length >= 6) {
      out.builder.push({ id: cols[0], type: cols[1], size: cols[2], sizeBytes: parseSize(cols[2]), created: cols[3], lastUsed: cols[4], usage: Number(cols[5] || 0), shared: /true/i.test(cols[6] || '') });
    }
  }
  return out;
}

export async function systemDf() {
  const out = await d(['system', 'df', '--format', '{{json .}}'], { timeout: 20000 });
  const map = {};
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line);
      const key = /image/i.test(j.Type) ? 'images' : /container/i.test(j.Type) ? 'containers' : /volume/i.test(j.Type) ? 'volumes' : /build/i.test(j.Type) ? 'builder' : '';
      if (!key) continue;
      map[key] = {
        count: Number(j.TotalCount || 0),
        active: Number(j.Active || 0),
        size: j.Size || '0B',
        sizeBytes: parseSize(j.Size),
        reclaimable: String(j.Reclaimable || '').replace(/\s*\([^)]*\)\s*/g, '').trim(),
        reclaimBytes: parseSize(String(j.Reclaimable || '').replace(/\s*\([^)]*\)\s*/g, '')),
      };
    } catch {}
  }
  return map;
}

export async function systemDfVerbose() {
  const out = await d(['system', 'df', '-v'], { timeout: 30000, maxBuffer: 12 * 1024 * 1024 });
  return parseDfRows(out);
}

/** 预检自定义/社区镜像：docker manifest inspect；失败返回结构化原因。 */
export async function manifestInspect(image) {
  const ref = String(image || '').trim();
  if (!ref) return { ok: false, code: 'EIMAGEINVALID', reason: '镜像地址为空' };
  try {
    const out = await d(['manifest', 'inspect', ref], { timeout: 25000 });
    let parsed = null;
    try { parsed = JSON.parse(out); } catch {}
    const digest = parsed?.manifests?.[0]?.digest || parsed?.config?.digest || '';
    return { ok: true, image: ref, digest: /^sha256:[a-f0-9]{64}$/i.test(digest) ? digest.slice(0, 19) : (digest || ''), raw: parsed ? 'manifest ok' : out.slice(0, 300) };
  } catch (e) {
    return { ok: false, code: 'EIMAGEINVALID', reason: (e.stderr || e.message || 'manifest inspect 失败').toString().slice(0, 500) };
  }
}

export async function rootInfo() {
  return cached('root-info', 10000, async () => {
    const out = await d(['info', '--format', '{{json .}}']);
    let info = {};
    try { info = JSON.parse(out); } catch {}
    const list = await ps(true);
    const projects = [];
    const byProject = new Map();
    for (const c of list) {
      if (!c.project) continue;
      let p = byProject.get(c.project);
      if (!p) {
        p = { project: c.project, workingDir: c.workingDir || '', composeFile: c.composeFile || '', containers: 0, running: 0, services: [] };
        byProject.set(c.project, p);
        projects.push(p);
      }
      p.containers += 1;
      if (c.running) p.running += 1;
      if (c.service) p.services.push(c.service);
      if (!p.workingDir && c.workingDir) p.workingDir = c.workingDir;
      if (!p.composeFile && c.composeFile) p.composeFile = c.composeFile;
    }
    const dockerRoot = info.DockerRootDir || '';
    return {
      available: true,
      dockerRoot,
      storageDir: dockerRoot ? dockerRoot.replace(/[\\/][^\\/]+$/, '') : '',
      driver: info.Driver || '',
      name: info.Name || '',
      storageDriver: info.Driver || '',
      composeProjects: projects,
      info,
    };
  });
}

function isAnonymousVolume(name, labels) {
  if (labels && Object.prototype.hasOwnProperty.call(labels, 'com.docker.volume.anonymous')) return true;
  return /^[a-f0-9]{64}$/i.test(String(name || ''));
}

function ownerOf({ project, labels, name } = {}) {
  const l = labels || {};
  if (l['com.docker.compose.project']) return `compose:${l['com.docker.compose.project']}`;
  if (/1panel/i.test(String(name || ''))) return '1panel';
  if (l['com.docker.compose.project.working_dir'] && /fnbox/i.test(l['com.docker.compose.project.working_dir'])) return 'fnbox';
  return 'unknown';
}

function validIds(kind, ids) {
  const arr = Array.isArray(ids) ? ids.map(String) : [];
  if (!arr.length) throw Object.assign(new Error('必须提供要删除的 ids，禁止无 ids 全量清理'), { status: 400, code: 'EIDS_REQUIRED' });
  if (arr.length > 500) throw Object.assign(new Error('单次最多清理 500 项'), { status: 400 });
  const re = kind === 'images' ? /^(sha256:)?[a-f0-9]{12,64}$/i
    : kind === 'networks' ? /^[a-f0-9]{12,64}$/i
      : kind === 'volumes' ? /^[a-zA-Z0-9_.-]{1,128}$/
        : /^[a-zA-Z0-9_.-]{1,128}$/;
  for (const id of arr) {
    if (!re.test(id)) throw Object.assign(new Error(`无效的清理 ID：${id}`), { status: 400 });
  }
  return arr;
}

export function pruneIdSetHash(kind, ids = []) {
  const list = [...ids].map(String).sort();
  return crypto.createHash('sha256').update(`${kind}:${list.join(',')}`).digest('hex').slice(0, 20);
}

/**
 * 清理预演。只读：不调用任何 prune / rm。
 */
export async function prunePreview(kind = 'images', opts = {}) {
  if (!['images', 'networks', 'volumes', 'builder'].includes(kind)) {
    throw Object.assign(new Error('不支持的清理类型'), { status: 400 });
  }
  const [df, dfv, containers] = await Promise.all([systemDf(), systemDfVerbose(), ps(true)]);
  const out = { kind, count: 0, reclaimBytes: 0, items: [], df: df[kind === 'builder' ? 'builder' : kind] || null, note: '' };

  if (kind === 'images') {
    const allUnused = opts.allUnused === true || opts.allUnused === '1' || opts.allUnused === 'true';
    const rows = await images();
    const byId = new Map();
    const usedNames = new Map();
    for (const c of containers) {
      if (!c.image) continue;
      const key = c.image;
      const list = usedNames.get(key) || [];
      list.push(c.project || c.name);
      usedNames.set(key, list);
    }
    for (const r of rows) {
      if (!r.id) continue;
      let item = byId.get(r.id);
      if (!item) {
        item = {
          id: r.id,
          name: r.repo === '<none>' || r.tag === '<none>' ? '<none>:<none>' : `${r.repo}:${r.tag}`,
          size: r.size,
          sizeBytes: parseSize(r.size),
          inUse: false,
          lastUsed: r.created || '',
          owner: 'unknown',
          dangling: true,
          tags: [],
        };
        byId.set(r.id, item);
      }
      if (r.repo !== '<none>' && r.tag !== '<none>') {
        item.dangling = false;
        if (item.name === '<none>:<none>') item.name = `${r.repo}:${r.tag}`;
        item.tags.push(`${r.repo}:${r.tag}`);
      }
      const users = usedNames.get(`${r.repo}:${r.tag}`) || [];
      if (users.length || Number(r.containers || 0) > 0) item.inUse = true;
      if (users.length) item.owner = users.map((x) => (/^[a-z0-9_-]+$/i.test(x) ? `compose:${x}` : x)).join(', ');
    }
    out.items = [...byId.values()].filter((x) => (allUnused ? !x.inUse : x.dangling));
    out.note = allUnused ? '包含所有未被引用的镜像（不仅悬空层）' : '默认仅悬空镜像层（dangling）';
  } else if (kind === 'networks') {
    const list = await networks();
    for (const n of list) {
      if (['bridge', 'host', 'none'].includes(n.name)) continue;
      if (n.name === '1panel-network' || /^1panel/i.test(n.name)) {
        // 1Panel 自建网络默认不进入可删候选；确认无用后仍可在终端手工处理。
        continue;
      }
      let detail = null;
      try {
        const raw = await d(['network', 'inspect', '--format', '{{json .}}', n.name], { timeout: 10000 });
        detail = JSON.parse(raw);
      } catch {}
      if (detail && Object.keys(detail.Containers || {}).length) continue;
      const labels = detail?.Labels || {};
      const owner = ownerOf({ labels, name: n.name });
      out.items.push({
        id: n.id,
        name: n.name,
        size: '—',
        sizeBytes: 0,
        inUse: false,
        lastUsed: detail?.Created || '',
        owner,
        driver: n.driver,
        scope: n.scope,
        labels,
      });
    }
  } else if (kind === 'volumes') {
    const list = await volumes();
    const dfvMap = new Map((dfv.volumes || []).map((v) => [v.name, v]));
    for (const v of list) {
      let detail = null;
      try {
        const raw = await d(['volume', 'inspect', v.name], { timeout: 10000 });
        const arr = JSON.parse(raw);
        detail = Array.isArray(arr) ? arr[0] : arr;
      } catch {}
      const labels = detail?.Labels || {};
      const name = detail?.Name || v.name;
      const links = Number(dfvMap.get(name)?.links || 0);
      if (links > 0) continue;
      const anonymous = isAnonymousVolume(name, labels);
      const mount = detail?.Mountpoint || v.mountpoint || '';
      out.items.push({
        id: name,
        name,
        size: dfvMap.get(name)?.size || '0B',
        sizeBytes: dfvMap.get(name)?.sizeBytes || 0,
        inUse: false,
        lastUsed: detail?.CreatedAt || '',
        owner: ownerOf({ labels, name }),
        anonymous,
        mountpoint: mount,
        project: labels['com.docker.compose.project'] || '',
      });
    }
  } else {
    out.items = (dfv.builder || []).map((b) => ({
      id: b.id,
      name: `构建缓存 ${b.id}`,
      size: b.size,
      sizeBytes: b.sizeBytes,
      inUse: false,
      lastUsed: b.lastUsed || b.created || '',
      owner: 'unknown',
      cacheType: b.type,
    }));
    out.note = '构建缓存与镜像互不影响；只清理勾选的缓存 ID。';
  }

  out.count = out.items.length;
  out.reclaimBytes = out.items.reduce((n, x) => n + Number(x.sizeBytes || 0), 0);
  out.note = out.note || '删除前需逐项勾选；不会执行全量 prune。';
  out.idSetHash = pruneIdSetHash(kind, out.items.map((x) => x.id));
  return out;
}

/**
 * 按 ids 精确执行清理，禁止空 ids。返回逐项结果与 df 前后差值。
 */
export async function pruneExecute(kind = 'images', ids = [], opts = {}) {
  const list = validIds(kind, ids);
  const currentHash = pruneIdSetHash(kind, list);
  if (!opts.idSetHash) {
    throw Object.assign(new Error('缺少预演 idSetHash，请先重新预演'), { status: 409, code: 'EPLANSTALE' });
  }
  if (String(opts.idSetHash) !== currentHash) {
    throw Object.assign(new Error('预演清单已漂移，请重新预演'), { status: 409, code: 'EPLANSTALE', expected: currentHash });
  }
  const before = await systemDf().catch(() => ({}));
  const preview = await prunePreview(kind === 'builder' ? 'builder' : kind, { allUnused: kind === 'images' ? true : undefined }).catch(() => null);
  const map = new Map((preview?.items || []).map((x) => [x.id, x]));
  const results = [];
  let reclaimedEstimate = 0;

  for (const id of list) {
    const item = map.get(id);
    if (!item) {
      results.push({ id, ok: false, reason: '不在当前预演清单中（可能已被引用或已删除）' });
      continue;
    }
    try {
      if (kind === 'images') {
        await d(['image', 'rm', id], { timeout: 30000 });
      } else if (kind === 'networks') {
        await d(['network', 'rm', id], { timeout: 30000 });
      } else if (kind === 'volumes') {
        const raw = await d(['volume', 'inspect', id], { timeout: 10000 });
        const arr = JSON.parse(raw);
        const detail = Array.isArray(arr) ? arr[0] : arr;
        const links = Number((await systemDfVerbose()).volumes.find((v) => v.name === id)?.links || 0);
        if (links > 0) throw new Error('卷仍被容器引用，已跳过');
        await d(['volume', 'rm', id], { timeout: 30000 });
      } else {
        // BuildKit 只支持 filter，不支持按 ID 定位的单条 prune 接口；逐条 filter 可避免全量清理。
        await d(['builder', 'prune', '-f', '--filter', `id=${id}`], { timeout: 60000 });
      }
      reclaimedEstimate += Number(item.sizeBytes || 0);
      results.push({ id, name: item.name, ok: true, size: item.size, sizeBytes: item.sizeBytes || 0 });
    } catch (e) {
      results.push({ id, name: item.name, ok: false, reason: String(e.message || e).slice(0, 300), size: item.size });
    }
  }
  cache.clear();
  const after = await systemDf().catch(() => ({}));
  const key = kind === 'builder' ? 'builder' : kind;
  const beforeBytes = Number(before[key]?.sizeBytes || 0);
  const afterBytes = Number(after[key]?.sizeBytes || 0);
  const dfDeltaBytes = Math.max(0, beforeBytes - afterBytes);
  return {
    ok: true,
    kind,
    requested: list.length,
    succeeded: results.filter((x) => x.ok).length,
    failed: results.filter((x) => !x.ok).length,
    results,
    reclaimedEstimateBytes: reclaimedEstimate,
    dfDeltaBytes,
    before: before[key] || null,
    after: after[key] || null,
  };
}

const DAEMON_FILE = '/etc/docker/daemon.json';
function daemonFile() { return process.env.FNBOX_DOCKER_DAEMON_FILE || DAEMON_FILE; }

function daemonSummary(data = {}) {
  return {
    registryMirrors: data['registry-mirrors'] || [],
    insecureRegistries: data['insecure-registries'] || [],
    ipv6: !!data.ipv6,
    iptables: data.iptables !== false,
    liveRestore: !!data['live-restore'],
    logDriver: data['log-driver'] || 'json-file',
    logMaxSize: data['log-opts']?.['max-size'] || '',
    logMaxFile: data['log-opts']?.['max-file'] || '',
    defaultRuntime: data['default-runtime'] || 'runc',
    nvidia: !!data['default-runtime'] && /nvidia/i.test(data['default-runtime']) || Array.isArray(data.runtimes) && Object.keys(data.runtimes).some((k) => /nvidia/i.test(k)),
  };
}

function latestBackup(file = daemonFile()) {
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) return '';
  try {
    const prefix = path.basename(file) + '.fnbox-bak.';
    return fs.readdirSync(dir)
      .filter((n) => n.startsWith(prefix))
      .sort()
      .reverse()
      .map((n) => path.join(dir, n))[0] || '';
  } catch (e) {
    console.error('[docker] 读取 daemon.json 备份失败', e.message);
    return '';
  }
}

/** 只校验会影响 Docker 启动的常见字段，未知字段原样保留。 */
export function validateDaemonConfig(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Object.assign(new Error('daemon.json 必须是 JSON 对象'), { status: 400, code: 'EJSON' });
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json, 'utf8') > 64 * 1024) throw Object.assign(new Error('配置超过 64KB 上限'), { status: 400, code: 'ETOOLARGE' });
  const arr = (k) => {
    if (data[k] === undefined) return;
    if (!Array.isArray(data[k]) || data[k].some((x) => typeof x !== 'string' || !x.trim())) throw Object.assign(new Error(`${k} 必须是非空字符串数组`), { status: 400, code: 'EINVALID' });
  };
  arr('registry-mirrors'); arr('insecure-registries'); arr('hosts');
  for (const k of ['ipv6', 'iptables', 'ip6tables', 'live-restore', 'userland-proxy', 'experimental', 'debug']) {
    if (data[k] !== undefined && typeof data[k] !== 'boolean') throw Object.assign(new Error(`${k} 必须是布尔值`), { status: 400, code: 'EINVALID' });
  }
  if (data['registry-mirrors']) {
    for (const u of data['registry-mirrors']) {
      if (!/^https?:\/\/[^\s]+$/i.test(u)) throw Object.assign(new Error(`镜像加速地址必须是 http(s) URL：${u}`), { status: 400, code: 'EINVALID' });
    }
  }
  for (const u of data['insecure-registries'] || []) {
    if (!/^[a-z0-9][a-z0-9.-]*(?::\d+)?$/i.test(u)) throw Object.assign(new Error(`私有仓库地址不合法：${u}`), { status: 400, code: 'EINVALID' });
  }
  for (const u of data.hosts || []) {
    if (!/^(unix|fd):\/\//.test(u)) throw Object.assign(new Error(`为避免暴露未认证 Docker API，hosts 只允许 unix:// 或 fd://：${u}`), { status: 400, code: 'EINVALID' });
  }
  if (data['log-driver'] !== undefined && !/^[a-z0-9][a-z0-9_-]{0,40}$/i.test(String(data['log-driver']))) throw Object.assign(new Error('log-driver 名称不合法'), { status: 400, code: 'EINVALID' });
  if (data['log-opts'] !== undefined) {
    if (!data['log-opts'] || typeof data['log-opts'] !== 'object' || Array.isArray(data['log-opts'])) throw Object.assign(new Error('log-opts 必须是对象'), { status: 400, code: 'EINVALID' });
    for (const [k, v] of Object.entries(data['log-opts'])) {
      if (typeof v !== 'string') throw Object.assign(new Error(`log-opts.${k} 必须是字符串`), { status: 400, code: 'EINVALID' });
    }
    if (data['log-opts']['max-size'] && !/^\d+(?:[kKmMgG])?$/.test(data['log-opts']['max-size'])) throw Object.assign(new Error('max-size 需形如 100m 或 1048576'), { status: 400, code: 'EINVALID' });
    if (data['log-opts']['max-file'] && !/^\d+$/.test(data['log-opts']['max-file'])) throw Object.assign(new Error('max-file 必须是整数'), { status: 400, code: 'EINVALID' });
  }
  for (const k of ['data-root', 'exec-root', 'pidfile']) {
    if (data[k] !== undefined && (typeof data[k] !== 'string' || !path.isAbsolute(data[k]))) throw Object.assign(new Error(`${k} 必须是绝对路径`), { status: 400, code: 'EINVALID' });
  }
  if (data.runtimes !== undefined) {
    if (!data.runtimes || typeof data.runtimes !== 'object' || Array.isArray(data.runtimes)) throw Object.assign(new Error('runtimes 必须是对象'), { status: 400, code: 'EINVALID' });
    for (const [k, v] of Object.entries(data.runtimes)) {
      if (!v || typeof v !== 'object' || typeof v.path !== 'string' || !path.isAbsolute(v.path)) throw Object.assign(new Error(`runtimes.${k}.path 必须是绝对路径`), { status: 400, code: 'EINVALID' });
    }
  }
  if (data['default-runtime'] !== undefined && (typeof data['default-runtime'] !== 'string' || !data['default-runtime'].trim())) throw Object.assign(new Error('default-runtime 必须是非空字符串'), { status: 400, code: 'EINVALID' });
  return true;
}

/**
 * 原子写 daemon.json。写前备份、写后回读校验；任何一步失败都回滚原文件。
 * file 参数只用于测试；生产路由固定 /etc/docker/daemon.json。
 */
export function writeDaemonConfig(data, file = daemonFile()) {
  validateDaemonConfig(data);
  const text = JSON.stringify(data, null, 2) + '\n';
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  const exists = fs.existsSync(file);
  const st = exists ? fs.lstatSync(file) : null;
  if (st?.isSymbolicLink()) throw Object.assign(new Error('拒绝写入：daemon.json 是符号链接'), { status: 400, code: 'EPERM' });
  const backup = st ? `${file}.fnbox-bak.${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}` : '';
  if (backup) fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
  const tmp = `${file}.fnbox-tmp.${process.pid}.${Date.now()}`;
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, text, 'utf8');
    try { fs.fsyncSync(fd); } catch (e) { console.error('[docker] fsync daemon.json 失败', e.message); }
    fs.closeSync(fd); fd = null;
    fs.renameSync(tmp, file);
    const readback = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(readback);
    if (JSON.stringify(parsed) !== JSON.stringify(data)) throw new Error('回读校验不一致');
    try { fs.chmodSync(file, 0o600); } catch (e) { console.error('[docker] chmod daemon.json 失败', e.message); }
    return { ok: true, file, backup, bytes: Buffer.byteLength(text), savedAt: Date.now() };
  } catch (e) {
    try { if (fd !== null) fs.closeSync(fd); } catch (closeErr) { console.error('[docker] 关闭临时文件失败', closeErr.message); }
    try { fs.unlinkSync(tmp); } catch (unlinkErr) { if (unlinkErr.code !== 'ENOENT') console.error('[docker] 删除临时文件失败', unlinkErr.message); }
    if (backup) {
      try { fs.copyFileSync(backup, file); } catch (restoreErr) { console.error('[docker] daemon.json 回滚失败', restoreErr.message); }
    }
    throw Object.assign(new Error('写入 daemon.json 失败：' + e.message), { status: 500, code: 'EWRITE' });
  } finally {
    // 只保留最近 5 份 fnbox 备份，避免长期堆积。
    const prefix = path.basename(file) + '.fnbox-bak.';
    try {
      const olds = fs.readdirSync(dir).filter((n) => n.startsWith(prefix)).sort().reverse().slice(5);
      for (const n of olds) fs.unlinkSync(path.join(dir, n));
    } catch (e) { console.error('[docker] 清理旧 daemon.json 备份失败', e.message); }
  }
}

export function rollbackDaemonConfig(file = daemonFile()) {
  const backup = latestBackup(file);
  if (!backup) throw Object.assign(new Error('没有可回滚的 fnbox 备份'), { status: 404, code: 'ENOTFOUND' });
  return { ok: true, ...writeDaemonConfig(JSON.parse(fs.readFileSync(backup, 'utf8')), file), restoredFrom: backup };
}

export async function restartDaemon() {
  const started = Date.now();
  const bin = which('systemctl');
  if (!bin) throw Object.assign(new Error('未找到 systemctl，无法重启 Docker'), { status: 503, code: 'ENOTOOL' });
  const r = await sh(bin, ['restart', 'docker.service'], { timeout: 90000 });
  if (!r.ok) throw Object.assign(new Error('Docker 重启失败：' + (r.stderr || r.stdout || `exit ${r.code}`).slice(0, 500)), { status: 500, code: 'ERESTART' });
  invalidate();
  let up = false;
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, i < 5 ? 1000 : 2000));
    if (await dockerBin()) { up = true; break; }
  }
  if (!up) throw Object.assign(new Error('Docker 已发出重启命令，但 30 秒内未恢复响应；请查看 systemctl status docker'), { status: 500, code: 'ENOTUP' });
  return { ok: true, elapsedMs: Date.now() - started };
}

export async function daemonConfig() {
  const file = daemonFile();
  const socket = process.env.DOCKER_HOST || '/var/run/docker.sock';
  const base = { file, socket, backup: latestBackup(file), restartRequired: true };
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    return { ok: true, exists: true, raw, ...base, data, summary: daemonSummary(data) };
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: true, exists: false, raw: '{}\n', error: '文件不存在，Docker 使用默认配置', ...base, data: {}, summary: daemonSummary({}) };
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch (readErr) { console.error('[docker] 读取原始 daemon.json 失败', readErr.message); }
    return { ok: false, exists: true, raw, error: e.message, ...base, data: null, summary: null };
  }
}


function parseJsonRows(out) {
  try {
    const rows = JSON.parse(out);
    return Array.isArray(rows) ? rows : [rows];
  } catch (e) {
    throw Object.assign(new Error('Docker inspect 返回格式错误'), { status: 500, code: 'EINVALID' });
  }
}

function safeName(v, what = '名称') {
  const s = String(v || '').trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,61}$/.test(s)) throw Object.assign(new Error(`${what}不合法：只允许字母、数字、下划线、点和短横线，最长 62 位`), { status: 400, code: 'EINVALID' });
  return s;
}

function safeImageRef(v) {
  const s = String(v || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}$/.test(s) || s.includes('..') || s.includes('//')) throw Object.assign(new Error('镜像引用不合法'), { status: 400, code: 'EINVALID' });
  return s;
}

function safeImageTarget(v) {
  const s = String(v || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}$/.test(s) || !s.includes(':') || s.endsWith(':')) throw Object.assign(new Error('目标镜像必须是 repo:tag 形式'), { status: 400, code: 'EINVALID' });
  return s;
}

export async function imageDetail(ref) {
  const safe = safeImageRef(ref);
  let raw;
  try { raw = parseJsonRows(await d(['image', 'inspect', safe], { timeout: 12000 }))[0]; }
  catch (e) { if (/not found|no such|No such/i.test(e.message)) throw Object.assign(new Error('镜像不存在'), { status: 404, code: 'ENOTFOUND' }); throw e; }
  if (!raw) throw Object.assign(new Error('镜像不存在'), { status: 404, code: 'ENOTFOUND' });
  const id = raw.Id || '';
  let usedBy = [];
  try {
    const lines = await d(['ps', '-a', '--filter', `ancestor=${id}`, '--format', '{{json .}}'], { timeout: 12000 });
    usedBy = lines.split('\n').filter(Boolean).map((l) => { try { const j = JSON.parse(l); return { id: j.ID, name: j.Names, state: j.State }; } catch { return null; } }).filter(Boolean);
  } catch (e) { console.error('[docker] 查询镜像引用容器失败', e.message); }
  return {
    ok: true, id, ref: safe,
    repo: raw.RepoTags?.[0]?.split(':')[0] || '', tags: raw.RepoTags || [],
    digests: raw.RepoDigests || [], size: Number(raw.Size || 0), created: raw.Created || '',
    architecture: raw.Architecture || '', os: raw.Os || '', author: raw.Author || '',
    entrypoint: raw.Config?.Entrypoint || [], cmd: raw.Config?.Cmd || [],
    exposedPorts: Object.keys(raw.Config?.ExposedPorts || {}),
    labels: raw.Config?.Labels || {}, usedBy,
  };
}

export async function imageRemovePreview(ref) {
  const detail = await imageDetail(ref);
  const usedBy = detail.usedBy || [];
  return {
    ok: true,
    ref: detail.ref,
    id: detail.id,
    tags: detail.tags,
    size: detail.size,
    usedBy,
    warnings: usedBy.length ? ['镜像仍被容器引用；普通删除会被拒绝，需先处理引用容器'] : [],
  };
}

export async function pullImage(ref, opts = {}) {
  const safe = safeImageRef(ref);
  const bin = await dockerBin();
  if (!bin) throw Object.assign(new Error('Docker 不可用：未检测到 docker 守护进程'), { status: 503, code: 'ENOTOOL' });
  const r = await runProc(bin, ['pull', safe], { timeout: opts.timeout || 60 * 60 * 1000, signal: opts.signal, onLine: opts.onLine });
  if (r.canceled) throw Object.assign(new Error('镜像拉取已取消'), { code: 'EJOBCANCELED' });
  if (!r.ok) throw Object.assign(new Error((r.stderr || r.stdout || 'docker pull 失败').slice(0, 800), { status: 500, code: 'EPULL' }));
  return { ok: true, ref: safe, output: String(r.stdout || '').slice(-4000) };
}

export async function tagImage(ref, target) {
  await d(['tag', safeImageRef(ref), safeImageTarget(target)]);
  cache.clear();
  return { ok: true, ref, target };
}

export async function removeImage(ref, force = false) {
  const safe = safeImageRef(ref);
  try { await d(['rmi', ...(force ? ['-f'] : []), safe]); }
  catch (e) { if (/being used|used by|in use|referenced/i.test(e.message)) throw Object.assign(new Error('镜像仍被容器使用：' + e.message), { status: 409, code: 'EINUSE' }); throw e; }
  cache.clear();
  return { ok: true, ref };
}

export async function networkDetail(name) {
  const safe = safeName(name, '网络名称');
  let raw;
  try { raw = parseJsonRows(await d(['network', 'inspect', safe], { timeout: 12000 }))[0]; }
  catch (e) { if (/not found|no such|No such/i.test(e.message)) throw Object.assign(new Error('网络不存在'), { status: 404, code: 'ENOTFOUND' }); throw e; }
  if (!raw) throw Object.assign(new Error('网络不存在'), { status: 404, code: 'ENOTFOUND' });
  const containers = Object.entries(raw.Containers || {}).map(([id, c]) => ({ id, name: c.Name || '', ipv4: c.IPv4Address || '', ipv6: c.IPv6Address || '' }));
  return {
    ok: true, id: raw.Id || '', name: raw.Name || safe, driver: raw.Driver || '', scope: raw.Scope || '',
    created: raw.Created || '', internal: !!raw.Internal, attachable: !!raw.Attachable,
    subnet: raw.IPAM?.Config?.[0]?.Subnet || '', gateway: raw.IPAM?.Config?.[0]?.Gateway || '',
    containers,
  };
}

export async function createNetwork(body = {}) {
  const name = safeName(body.name, '网络名称');
  if (['bridge', 'host', 'none'].includes(name)) throw Object.assign(new Error(`内置网络 ${name} 不能手动创建`), { status: 400, code: 'EINVALID' });
  const driver = String(body.driver || 'bridge');
  if (driver !== 'bridge') throw Object.assign(new Error('当前只开放 bridge 网络创建'), { status: 400, code: 'EINVALID' });
  const subnet = String(body.subnet || '').trim();
  const gateway = String(body.gateway || '').trim();
  if (subnet && !/^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(subnet)) throw Object.assign(new Error('子网必须是 CIDR，例如 172.20.0.0/16'), { status: 400, code: 'EINVALID' });
  if (gateway && !/^(\d{1,3}\.){3}\d{1,3}$/.test(gateway)) throw Object.assign(new Error('网关必须是 IPv4 地址'), { status: 400, code: 'EINVALID' });
  if (gateway && !subnet) throw Object.assign(new Error('填写网关时必须同时填写子网'), { status: 400, code: 'EINVALID' });
  const args = ['network', 'create', '--driver', 'bridge'];
  if (body.internal) args.push('--internal');
  if (subnet) args.push('--subnet', subnet);
  if (gateway) args.push('--gateway', gateway);
  args.push(name);
  const out = await d(args, { timeout: 20000 });
  cache.clear();
  return { ok: true, name, id: out.trim() };
}

export async function removeNetwork(name) {
  const safe = safeName(name, '网络名称');
  if (['bridge', 'host', 'none'].includes(safe)) throw Object.assign(new Error(`内置网络 ${safe} 不能删除`), { status: 400, code: 'EPERM' });
  try { await d(['network', 'rm', safe], { timeout: 20000 }); }
  catch (e) { if (/active endpoint|in use|has active/i.test(e.message)) throw Object.assign(new Error('网络仍有容器连接：' + e.message), { status: 409, code: 'EINUSE' }); throw e; }
  cache.clear();
  return { ok: true, name: safe };
}

export async function volumeDetail(name) {
  const safe = safeName(name, '数据卷名称');
  let raw;
  try { raw = parseJsonRows(await d(['volume', 'inspect', safe], { timeout: 12000 }))[0]; }
  catch (e) { if (/not found|no such|No such/i.test(e.message)) throw Object.assign(new Error('数据卷不存在'), { status: 404, code: 'ENOTFOUND' }); throw e; }
  if (!raw) throw Object.assign(new Error('数据卷不存在'), { status: 404, code: 'ENOTFOUND' });
  let containers = [];
  try {
    const lines = await d(['ps', '-a', '--filter', `volume=${safe}`, '--format', '{{json .}}'], { timeout: 12000 });
    containers = lines.split('\n').filter(Boolean).map((l) => { try { const j = JSON.parse(l); return { id: j.ID, name: j.Names, state: j.State }; } catch { return null; } }).filter(Boolean);
  } catch (e) { console.error('[docker] 查询数据卷引用容器失败', e.message); }
  let sizeBytes = null;
  try {
    const df = await systemDfVerbose();
    sizeBytes = (df.volumes || []).find((v) => v.name === safe)?.sizeBytes ?? null;
  } catch (e) { console.error('[docker] 查询数据卷占用失败', e.message); }
  return { ok: true, name: raw.Name || safe, driver: raw.Driver || '', mountpoint: raw.Mountpoint || '', created: raw.CreatedAt || '', labels: raw.Labels || {}, scope: raw.Scope || '', options: raw.Options || {}, containers, sizeBytes };
}

export async function createVolume(body = {}) {
  const name = safeName(body.name, '数据卷名称');
  await d(['volume', 'create', name], { timeout: 20000 });
  cache.clear();
  return { ok: true, name };
}

export async function removeVolume(name) {
  const safe = safeName(name, '数据卷名称');
  try { await d(['volume', 'rm', safe], { timeout: 20000 }); }
  catch (e) { if (/in use|being used|used by/i.test(e.message)) throw Object.assign(new Error('数据卷仍被容器引用：' + e.message), { status: 409, code: 'EINUSE' }); throw e; }
  cache.clear();
  return { ok: true, name: safe };
}

export async function removePreview(id) {
  const info = await inspect(id);
  return {
    ok: true, id: info.id, name: info.name, running: info.running, state: info.state,
    project: info.compose?.project || '', composeFile: info.compose?.file || '',
    mounts: info.mounts, networks: info.networks,
    warnings: [
      ...(info.running ? ['容器仍在运行，普通删除会被拒绝；需要先停止或选择强制删除'] : []),
      ...(info.mounts.some((m) => m.type === 'volume' && m.name) ? ['删除容器默认保留命名数据卷；勾选“同时删除匿名卷”也不会删除命名卷'] : []),
      ...(info.compose?.project ? [`该容器属于 Compose 项目 ${info.compose.project}，建议从应用中心停止整个项目`] : []),
    ],
  };
}

export async function removeContainer(id, opts = {}) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(String(id || ''))) throw Object.assign(new Error('无效的容器 ID'), { status: 400, code: 'EINVALID' });
  const info = await inspect(id);
  if (info.running && !opts.force) throw Object.assign(new Error('容器仍在运行，请先停止，或显式选择强制删除'), { status: 409, code: 'ERUNNING' });
  const args = ['rm', ...(opts.force ? ['-f'] : []), ...(opts.volumes ? ['-v'] : []), id];
  await d(args, { timeout: 60000 });
  cache.clear();
  return { ok: true, id, name: info.name, force: !!opts.force, volumes: !!opts.volumes };
}

function asList(v) {
  if (Array.isArray(v)) return v;
  if (v == null) return [];
  return String(v).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
}

function quoteArg(s) {
  const v = String(s);
  return /[^A-Za-z0-9_./:@=+-]/.test(v) ? `'${v.replace(/'/g, `'\\''`)}'` : v;
}

function validatePort(v) {
  if (v && typeof v === 'object') {
    const host = Number(v.hostPort ?? v.host);
    const container = Number(v.containerPort ?? v.container);
    const protocol = String(v.protocol || 'tcp').toLowerCase();
    if (!Number.isInteger(host) || !Number.isInteger(container) || host < 1 || host > 65535 || container < 1 || container > 65535 || !['tcp', 'udp'].includes(protocol)) {
      throw Object.assign(new Error('端口映射不合法，需为 主机端口:容器端口[/tcp|udp]'), { status: 400, code: 'EINVALID' });
    }
    return { host, container, protocol };
  }
  const m = String(v || '').trim().match(/^(\d{1,5}):(\d{1,5})(?:\/(tcp|udp))?$/);
  if (!m) throw Object.assign(new Error('端口映射不合法，需为 主机端口:容器端口[/tcp|udp]'), { status: 400, code: 'EINVALID' });
  const host = Number(m[1]); const container = Number(m[2]); const protocol = m[3] || 'tcp';
  if (host < 1 || host > 65535 || container < 1 || container > 65535) throw Object.assign(new Error('端口必须在 1–65535'), { status: 400, code: 'EINVALID' });
  return { host, container, protocol };
}

function validateEnv(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const key = String(v.key || '').trim(); const value = String(v.value ?? '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw Object.assign(new Error('环境变量名不合法：' + key), { status: 400, code: 'EINVALID' });
    if (/[\x00\r\n]/.test(value) || value.length > 4096) throw Object.assign(new Error('环境变量值不合法：' + key), { status: 400, code: 'EINVALID' });
    return { key, value };
  }
  const raw = String(v || '');
  const i = raw.indexOf('=');
  if (i < 1) throw Object.assign(new Error('环境变量需为 KEY=value'), { status: 400, code: 'EINVALID' });
  return validateEnv({ key: raw.slice(0, i), value: raw.slice(i + 1) });
}

function validateVolume(v) {
  const raw = String(v || '').trim();
  const parts = raw.split(':');
  if (parts.length < 2 || parts.length > 3) throw Object.assign(new Error('挂载需为 源:目标[:ro]'), { status: 400, code: 'EINVALID' });
  const source = parts[0].trim(); const destination = parts[1].trim(); const mode = parts[2] ? parts[2].trim() : '';
  if (!source || !destination.startsWith('/')) throw Object.assign(new Error('挂载目标必须是绝对路径'), { status: 400, code: 'EINVALID' });
  if (mode && !['ro', 'rw'].includes(mode)) throw Object.assign(new Error('挂载模式只支持 ro / rw'), { status: 400, code: 'EINVALID' });
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(source) && !source.startsWith('/')) throw Object.assign(new Error('挂载源不合法：' + source), { status: 400, code: 'EINVALID' });
  if (/^\/(var\/run\/docker\.sock|run\/docker\.sock)$/.test(source)) throw Object.assign(new Error('不允许挂载 Docker socket，避免容器取得宿主 Docker 控制权'), { status: 400, code: 'EPERM' });
  if (source === '/') throw Object.assign(new Error('不允许把宿主根目录挂载进容器'), { status: 400, code: 'EPERM' });
  if (destination === '/') throw Object.assign(new Error('不允许把容器根目录挂载为宿主目录'), { status: 400, code: 'EPERM' });
  return { source, destination, mode };
}

/** 创建并启动一个 fnbox 自建容器；先做参数校验、镜像/网络预检，再执行 docker run。 */
export async function createContainer(body = {}) {
  const name = safeName(body.name, '容器名称');
  const image = safeImageRef(body.image);
  const ports = asList(body.ports).map(validatePort);
  const env = asList(body.env).map(validateEnv);
  const volumes = asList(body.volumes).map(validateVolume);
  const network = body.network ? safeName(body.network, '网络名称') : '';
  const restartPolicy = ['no', 'on-failure', 'always', 'unless-stopped'].includes(String(body.restartPolicy || 'no')) ? String(body.restartPolicy || 'no') : null;
  if (!restartPolicy) throw Object.assign(new Error('重启策略必须是 no / on-failure / always / unless-stopped'), { status: 400, code: 'EINVALID' });
  const retries = body.maximumRetryCount == null ? 0 : Number(body.maximumRetryCount);
  if (!Number.isInteger(retries) || retries < 0 || retries > 100) throw Object.assign(new Error('on-failure 重试次数需为 0–100'), { status: 400, code: 'EINVALID' });
  const cpus = body.cpus == null || body.cpus === '' ? 0 : Number(body.cpus);
  if (!Number.isFinite(cpus) || cpus < 0 || cpus > 128 || (cpus > 0 && cpus < 0.01)) throw Object.assign(new Error('CPU 核数需为 0 或 0.01–128'), { status: 400, code: 'EINVALID' });
  const memMb = body.memoryMb == null || body.memoryMb === '' ? 0 : Number(body.memoryMb);
  if (!Number.isInteger(memMb) || memMb < 0 || memMb > 1048576 || (memMb > 0 && memMb < 6)) throw Object.assign(new Error('内存 MB 需为 0 或 6–1048576'), { status: 400, code: 'EINVALID' });
  if (ports.length > 32) throw Object.assign(new Error('端口映射最多 32 条'), { status: 400, code: 'EINVALID' });
  if (env.length > 100) throw Object.assign(new Error('环境变量最多 100 条'), { status: 400, code: 'EINVALID' });
  if (volumes.length > 50) throw Object.assign(new Error('挂载最多 50 条'), { status: 400, code: 'EINVALID' });
  // 镜像必须已存在；不要在这里静默拉取，避免创建按钮变成隐式大流量操作。
  try { await d(['image', 'inspect', image], { timeout: 12000 }); }
  catch (e) {
    if (/not found|no such|No such/i.test(e.message)) throw Object.assign(new Error('镜像不存在，请先在镜像页拉取：' + image), { status: 404, code: 'EIMAGE' });
    throw e;
  }
  if (network) {
    const nets = await networks();
    if (!nets.some((n) => n.name === network)) throw Object.assign(new Error('网络不存在：' + network), { status: 404, code: 'ENETWORK' });
  }
  cache.clear();
  const current = await ps(true);
  if (current.some((c) => c.name === name)) throw Object.assign(new Error('容器名称已存在：' + name), { status: 409, code: 'ENAME' });

  const args = ['run', '-d', '--name', name, '--label', 'fnbox.managed=1'];
  for (const p of ports) args.push('--publish', `${p.host}:${p.container}/${p.protocol}`);
  for (const e of env) args.push('--env', `${e.key}=${e.value}`);
  for (const v of volumes) args.push('--volume', `${v.source}:${v.destination}${v.mode ? ':' + v.mode : ''}`);
  if (network) args.push('--network', network);
  if (restartPolicy !== 'no') args.push('--restart', restartPolicy === 'on-failure' ? `on-failure:${retries}` : restartPolicy);
  if (cpus > 0) args.push('--cpus', String(cpus));
  if (memMb > 0) args.push('--memory', `${memMb}m`);
  args.push(image);

  // 预览命令对 env 值打码，避免把密码写进日志/审计。
  const previewArgs = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--env') {
      previewArgs.push('--env', String(args[i + 1] || '').split('=')[0] + '=***');
      i++;
    } else if (args[i] === '--volume') {
      previewArgs.push('--volume', args[i + 1]); i++;
    } else previewArgs.push(args[i]);
  }
  const commandPreview = ['docker', ...previewArgs].map(quoteArg).join(' ');
  if (body.dryRun === true || body.preview === true) return { ok: true, preview: true, name, image, commandPreview, warnings: [] };
  if (body.confirm !== 'CREATE_CONTAINER') throw Object.assign(new Error('创建容器需要确认词 CREATE_CONTAINER'), { status: 400, code: 'EPERM' });
  let out;
  try { out = await d(args, { timeout: 30000, literalArgs: true }); }
  catch (e) {
    const msg = String(e.message || '');
    const portConflict = /port is already allocated|address already in use/i.test(msg);
    // 端口冲突优先处理：Docker 已经建好容器、随后网络绑定失败，必须回收，否则会留下 Created 空壳。
    if (portConflict) {
      try { await d(['rm', '-f', name], { timeout: 12000 }); } catch {}
      cache.clear();
      throw Object.assign(new Error('主机端口已被占用：' + msg), { status: 409, code: 'EPORT' });
    }
    if (/already in use|Conflict/i.test(msg)) throw Object.assign(new Error('容器名称已存在：' + name), { status: 409, code: 'ENAME' });
    // 其他启动失败也可能已创建容器；名称冲突分支不回收，避免误删并发创建的他人容器。
    try { await d(['rm', '-f', name], { timeout: 12000 }); } catch {}
    cache.clear();
    if (/network.*not found|No such network/i.test(msg)) throw Object.assign(new Error('网络不存在：' + network), { status: 404, code: 'ENETWORK' });
    throw e;
  }
  const id = String(out || '').trim().split('\n').pop();
  cache.clear();
  const after = await ps(true);
  const created = after.find((c) => c.name === name || (id && c.id.startsWith(id.slice(0, 12))));
  return { ok: true, id, name, image, commandPreview, container: created || null, warnings: cpus > 0 || memMb > 0 ? ['资源限制已设置；如节点不支持会由 Docker 拒绝'] : [] };
}


/** 重建 fnbox 自建容器：仅支持 fnbox.managed=1 且非 Compose；失败自动回滚旧容器。 */
export async function rebuildContainer(id, body = {}) {
  const raw = await inspectRaw(id);
  const info = containerInfo(raw);
  const labels = raw.Config?.Labels || {};
  if (labels['fnbox.managed'] !== '1') throw Object.assign(new Error('只允许重建 fnbox 自建容器（带 fnbox.managed=1）'), { status: 409, code: 'EFOREIGN' });
  if (labels['com.docker.compose.project'] && !info.managed) throw Object.assign(new Error('Compose 容器请从编排页整体重建'), { status: 409, code: 'ECOMPOSE' });
  if (info.state === 'paused') throw Object.assign(new Error('容器处于暂停状态，请先恢复运行后再重建'), { status: 409, code: 'EPAUSED' });

  const image = body.image ? safeImageRef(body.image) : safeImageRef(info.image);
  try { await d(['image', 'inspect', image], { timeout: 12000 }); }
  catch (e) {
    if (/not found|no such|No such/i.test(e.message)) throw Object.assign(new Error('镜像不存在，请先在镜像页拉取：' + image), { status: 404, code: 'EIMAGE' });
    throw e;
  }

  const currentPolicy = raw.HostConfig?.RestartPolicy || {};
  const policy = body.restartPolicy == null || body.restartPolicy === '' ? (currentPolicy.Name || 'no') : String(body.restartPolicy);
  if (!['no', 'on-failure', 'always', 'unless-stopped'].includes(policy)) throw Object.assign(new Error('重启策略必须是 no / on-failure / always / unless-stopped'), { status: 400, code: 'EINVALID' });
  const retries = body.maximumRetryCount == null ? Number(currentPolicy.MaximumRetryCount || 0) : Number(body.maximumRetryCount);
  if (!Number.isInteger(retries) || retries < 0 || retries > 100) throw Object.assign(new Error('on-failure 重试次数需为 0–100'), { status: 400, code: 'EINVALID' });

  const currentCpus = Number(raw.HostConfig?.NanoCpus || 0) / 1e9;
  const cpus = body.cpus == null || body.cpus === '' ? currentCpus : Number(body.cpus);
  if (!Number.isFinite(cpus) || cpus < 0 || cpus > 128 || (cpus > 0 && cpus < 0.01)) throw Object.assign(new Error('CPU 核数需为 0 或 0.01–128'), { status: 400, code: 'EINVALID' });
  const currentMemMb = Number(raw.HostConfig?.Memory || 0) ? Math.round(Number(raw.HostConfig.Memory) / 1024 / 1024) : 0;
  const memMb = body.memoryMb == null || body.memoryMb === '' ? currentMemMb : Number(body.memoryMb);
  if (!Number.isInteger(memMb) || memMb < 0 || memMb > 1048576 || (memMb > 0 && memMb < 6)) throw Object.assign(new Error('内存 MB 需为 0 或 6–1048576'), { status: 400, code: 'EINVALID' });
  const memoryChanged = memMb !== currentMemMb;
  const imageChanged = info.image !== image;
  const memorySwap = Number(raw.HostConfig?.MemorySwap || 0);

  const blockers = rebuildBlockers(raw);
  if (blockers.length) throw Object.assign(new Error('该容器包含重建暂不支持的高级参数：' + blockers.join('、')), { status: 409, code: 'EADVANCED', blockers });

  const env = (Array.isArray(raw.Config?.Env) ? raw.Config.Env : []).map((x) => validateEnv(String(x)));
  const bindValues = (Array.isArray(raw.HostConfig?.Binds) ? raw.HostConfig.Binds : []).map((x) => validateVolume(String(x)));
  const binds = bindValues.map((v) => `${v.source}:${v.destination}${v.mode ? ':' + v.mode : ''}`);
  const ports = rebuildPorts(raw);
  const exposes = imageChanged ? [] : Object.keys(raw.Config?.ExposedPorts || {}).filter((k) => !Object.keys(raw.HostConfig?.PortBindings || {}).includes(k));
  const network = raw.HostConfig?.NetworkMode && raw.HostConfig.NetworkMode !== 'default' ? String(raw.HostConfig.NetworkMode) : 'bridge';
  const entrypoint = Array.isArray(raw.Config?.Entrypoint) ? raw.Config.Entrypoint : raw.Config?.Entrypoint ? [String(raw.Config.Entrypoint)] : [];
  const cmd = Array.isArray(raw.Config?.Cmd) ? raw.Config.Cmd.map(String) : raw.Config?.Cmd ? [String(raw.Config.Cmd)] : [];
  const labelMap = Object.fromEntries(Object.entries(raw.Config?.Labels || {}).filter(([k, v]) => k && String(v) !== ''));
  const workdir = String(raw.Config?.WorkingDir || '');
  const user = String(raw.Config?.User || '');

  const args = ['create', '--name', info.name];
  for (const [k, v] of Object.entries(labelMap)) args.push('--label', `${k}=${v}`);
  for (const e of env) args.push('--env', `${e.key}=${e.value}`);
  for (const b of binds) args.push('--volume', b);
  for (const p of ports) args.push('--publish', p);
  for (const p of exposes) args.push('--expose', p);
  if (network) args.push('--network', network);
  if (policy !== 'no') args.push('--restart', policy === 'on-failure' && retries ? `on-failure:${retries}` : policy);
  if (cpus > 0) args.push('--cpus', String(cpus));
  if (memMb > 0) args.push('--memory', `${memMb}m`);
  if (memorySwap && !memoryChanged) args.push('--memory-swap', String(memorySwap));
  const logConfig = raw.HostConfig?.LogConfig || {};
  if (logConfig.Type) args.push('--log-driver', String(logConfig.Type));
  for (const [k, v] of Object.entries(logConfig.Config || {})) args.push('--log-opt', `${k}=${v}`);
  const health = raw.Config?.Healthcheck || {};
  if (!imageChanged && Array.isArray(health.Test) && health.Test.length && health.Test[0] !== 'NONE') {
    const hcmd = health.Test.slice(1).join(' ');
    if (hcmd) args.push('--health-cmd', hcmd);
    if (health.Interval) args.push('--health-interval', `${Math.max(1, Math.round(Number(health.Interval) / 1e9))}s`);
    if (health.Timeout) args.push('--health-timeout', `${Math.max(1, Math.round(Number(health.Timeout) / 1e9))}s`);
    if (health.StartPeriod) args.push('--health-start-period', `${Math.max(1, Math.round(Number(health.StartPeriod) / 1e9))}s`);
    if (health.Retries != null) args.push('--health-retries', String(Number(health.Retries)));
  }
  if (!imageChanged && workdir) args.push('--workdir', workdir);
  if (!imageChanged && user) args.push('--user', user);
  if (!imageChanged && entrypoint.length) args.push('--entrypoint', String(entrypoint[0]));
  args.push(image, ...(imageChanged ? [] : entrypoint.slice(1)), ...(imageChanged ? [] : cmd));

  const previewArgs = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--env') { previewArgs.push('--env', String(args[i + 1] || '').split('=')[0] + '=***'); i++; }
    else previewArgs.push(args[i]);
  }
  const commandPreview = ['docker', ...previewArgs].map(quoteArg).join(' ');
  const changes = {
    image: { from: info.image, to: image, changed: imageChanged },
    restartPolicy: { from: currentPolicy.Name || 'no', to: policy, changed: (currentPolicy.Name || 'no') !== policy },
    maximumRetryCount: { from: Number(currentPolicy.MaximumRetryCount || 0), to: retries, changed: Number(currentPolicy.MaximumRetryCount || 0) !== retries },
    cpus: { from: currentCpus, to: cpus, changed: currentCpus !== cpus },
    memoryMb: { from: currentMemMb, to: memMb, changed: currentMemMb !== memMb },
  };
  const preserved = { env: env.length, mounts: binds.length, ports: ports.length, exposed: exposes.length, network, labels: Object.keys(labelMap).length, command: cmd.length };
  const warnings = [
    '重建会停止旧容器、创建新容器；容器 ID 会变化，旧容器在新容器启动成功后删除。',
    ...(info.running && !raw.HostConfig?.RestartPolicy?.Name ? ['旧容器当前运行，重建期间会短暂不可用。'] : []),
    ...(ports.length ? ['端口映射会沿用，重建期间端口会短暂释放。'] : []),
    ...(imageChanged ? ['镜像已更换：入口命令、健康检查、工作目录按新镜像默认，原自定义命令不会沿用。'] : []),
  ];
  if (body.dryRun === true || body.preview === true) {
    return { ok: true, preview: true, id: info.id, name: info.name, image, commandPreview, changes, preserved, warnings, blockers };
  }
  if (body.confirm !== 'REBUILD_CONTAINER') throw Object.assign(new Error('重建容器需要确认词 REBUILD_CONTAINER'), { status: 400, code: 'EPERM' });

  const wasRunning = info.running;
  const current = await ps(true);
  let oldName = `${info.name.slice(0, 40)}-fnbox-old-${Date.now().toString(36)}`;
  for (let i = 0; current.some((c) => c.name === oldName); i++) oldName = `${info.name.slice(0, 40)}-fnbox-old-${Date.now().toString(36)}${i}`;
  let renamed = false;
  let createdId = '';
  try {
    if (wasRunning) await d(['stop', info.name], { timeout: 60000 });
    await d(['rename', info.name, oldName], { timeout: 15000 });
    renamed = true;
    const out = await d(args, { timeout: 30000, literalArgs: true });
    createdId = String(out || '').trim().split('\n').pop();
    if (!createdId) throw new Error('Docker create 未返回容器 ID');
    await d(['start', createdId], { timeout: 60000 });
    cache.clear();
    const after = await ps(true);
    const created = after.find((c) => c.id.startsWith(createdId.slice(0, 12)) || c.name === info.name);
    if (!created || !created.running) throw new Error('新容器未能进入 running 状态');
    let removedOld = false;
    try { await d(['rm', oldName], { timeout: 30000 }); removedOld = true; } catch (e) { warnings.push('旧容器删除失败，已保留为 ' + oldName + '：' + e.message); }
    cache.clear();
    return { ok: true, id: createdId, name: info.name, image, oldId: info.id, oldName: removedOld ? '' : oldName, commandPreview, changes, preserved, warnings, container: created };
  } catch (e) {
    if (createdId) { try { await d(['rm', '-f', createdId], { timeout: 30000 }); } catch {} }
    let rolledBack = false;
    if (renamed) {
      try { await d(['rename', oldName, info.name], { timeout: 15000 }); rolledBack = true; } catch {}
    }
    if (rolledBack && wasRunning) { try { await d(['start', info.name], { timeout: 60000 }); } catch {} }
    cache.clear();
    throw Object.assign(new Error('重建失败' + (rolledBack ? '，已回滚旧容器' : '，旧容器保留为 ' + oldName) + '：' + e.message), { status: e.status || 500, code: 'EREBUILD', rollback: { rolledBack, oldName } });
  }
}

function rebuildBlockers(raw) {
  const h = raw.HostConfig || {};
  const c = raw.Config || {};
  const out = [];
  const add = (name, value) => { if (value) out.push(name); };
  add('Privileged', h.Privileged);
  add('CapAdd', h.CapAdd?.length);
  add('CapDrop', h.CapDrop?.length);
  add('Devices', h.Devices?.length);
  add('DeviceCgroupRules', h.DeviceCgroupRules?.length);
  add('Sysctls', h.Sysctls && Object.keys(h.Sysctls).length);
  add('Ulimits', h.Ulimits?.length);
  add('SecurityOpt', h.SecurityOpt?.length);
  add('Tmpfs', h.Tmpfs && Object.keys(h.Tmpfs).length);
  add('Dns', h.Dns?.length);
  add('DnsOptions', h.DnsOptions?.length);
  add('DnsSearch', h.DnsSearch?.length);
  add('ExtraHosts', h.ExtraHosts?.length);
  add('PidMode', h.PidMode);
  add('IpcMode', h.IpcMode && !['private', 'shareable'].includes(h.IpcMode));
  add('ReadonlyRootfs', h.ReadonlyRootfs);
  add('AutoRemove', h.AutoRemove);
  add('VolumesFrom', h.VolumesFrom?.length);
  add('CgroupParent', h.CgroupParent);
  add('UsernsMode', h.UsernsMode);
  add('UTSMode', h.UTSMode);
  add('Tty', c.Tty);
  add('OpenStdin', c.OpenStdin);
  add('CpuShares', h.CpuShares);
  add('CpuQuota', h.CpuQuota);
  add('CpuPeriod', h.CpuPeriod);
  add('CpuSet', h.CpuSet);
  add('PidsLimit', h.PidsLimit);
  add('多网络', Object.keys(raw.NetworkSettings?.Networks || {}).length > 1);
  add('静态 IP', Object.values(raw.NetworkSettings?.Networks || {}).some((n) => n?.IPAMConfig?.IPv4Address || n?.IPAMConfig?.IPv6Address));
  add('container 网络模式', String(h.NetworkMode || '').startsWith('container:'));
  const bindDests = new Set((h.Binds || []).map((b) => String(b).split(':')[1]).filter(Boolean));
  for (const m of raw.Mounts || []) {
    if (!['bind', 'volume'].includes(String(m.Type || ''))) out.push('挂载类型 ' + (m.Type || '未知'));
    else if (m.Destination && !bindDests.has(m.Destination)) out.push('挂载 ' + m.Destination);
  }
  const ep = Array.isArray(c.Entrypoint) ? c.Entrypoint : c.Entrypoint ? [c.Entrypoint] : [];

  return [...new Set(out)];
}

function rebuildPorts(raw) {
  const bindings = raw.HostConfig?.PortBindings || {};
  const out = [];
  for (const [key, list] of Object.entries(bindings)) {
    const [container, proto = 'tcp'] = key.split('/');
    for (const b of list || []) {
      const hostPort = b.HostPort ? String(b.HostPort) : '';
      if (hostPort) {
        const hostIp = b.HostIp && b.HostIp !== '0.0.0.0' ? b.HostIp + ':' : '';
        out.push(`${hostIp}${hostPort}:${container}/${proto}`);
      } else {
        out.push(`${container}/${proto}`);
      }
    }
  }
  return out;
}

export async function renameContainer(id, name) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(String(id || ''))) throw Object.assign(new Error('无效的容器 ID'), { status: 400, code: 'EINVALID' });
  const next = safeName(name, '容器名称');
  await d(['rename', id, next], { timeout: 15000 });
  cache.clear();
  return { ok: true, id, name: next };
}

export async function updateContainer(id, body = {}) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(String(id || ''))) throw Object.assign(new Error('无效的容器 ID'), { status: 400, code: 'EINVALID' });
  const args = ['update'];
  if (body.restartPolicy !== undefined) {
    const policy = String(body.restartPolicy);
    const allowed = new Set(['no', 'on-failure', 'always', 'unless-stopped']);
    if (!allowed.has(policy)) throw Object.assign(new Error('重启策略不支持'), { status: 400, code: 'EINVALID' });
    const retries = Number(body.maximumRetryCount || 0);
    if (!Number.isInteger(retries) || retries < 0 || retries > 100) throw Object.assign(new Error('最大重试次数需为 0–100 的整数'), { status: 400, code: 'EINVALID' });
    args.push('--restart', policy === 'on-failure' && retries ? `on-failure:${retries}` : policy);
  }
  if (body.cpus !== undefined && body.cpus !== '') {
    const cpus = Number(body.cpus);
    if (!Number.isFinite(cpus) || cpus <= 0 || cpus > 128) throw Object.assign(new Error('CPU 限制需为 0–128 之间的数字'), { status: 400, code: 'EINVALID' });
    args.push('--cpus', String(cpus));
  }
  if (body.memory !== undefined && body.memory !== '') {
    const mem = String(body.memory).trim();
    if (!/^\d+(?:[kKmMgG])?$/.test(mem)) throw Object.assign(new Error('内存限制需形如 512m、2g 或字节数'), { status: 400, code: 'EINVALID' });
    args.push('--memory', mem);
  }
  if (args.length === 1) throw Object.assign(new Error('没有需要修改的字段'), { status: 400, code: 'EINVALID' });
  args.push(id);
  await d(args, { timeout: 20000 });
  cache.clear();
  return { ok: true, id };
}


export function invalidate() {
  cache.clear();
  checkedAt = 0;
}
