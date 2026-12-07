#!/usr/bin/env node
/**
 * Docker 管理 CRUD 验收：用临时 fake docker CLI 跑真实 HTTP 路由，不接触本机 Docker。
 * 验证：容器安全删除、暂停/恢复、重命名、资源限制、镜像详情/标签/拉取任务、网络/卷 CRUD、Compose 新建/部署/停止/删除。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync('/tmp/fnbox-docker-accept-');
const stateFile = path.join(tmp, 'state.json');
const fake = path.join(tmp, 'docker');
const dataDir = path.join(tmp, 'data');
const etcDir = path.join(tmp, 'etc');
const filesDir = path.join(tmp, 'files');
fs.mkdirSync(filesDir, { recursive: true });

const state = {
  containers: [
    { id: 'c1', name: 'web', image: 'nginx:1.27', state: 'running', status: 'Up 2 hours', ports: '8080->80/tcp', labels: '' },
    { id: 'c2', name: 'db', image: 'postgres:16', state: 'exited', status: 'Exited (0) 1 hour ago', ports: '', labels: '' },
    { id: 'c3', name: 'worker', image: 'alpine:3.20', state: 'paused', status: 'Up 1 hour (Paused)', ports: '', labels: '' },
  ],
  images: [
    { id: 'sha256:imgnginx', repo: 'nginx', tag: '1.27', size: '142MB', created: '2 weeks ago', tags: ['nginx:1.27'] },
    { id: 'sha256:imgpg', repo: 'postgres', tag: '16', size: '430MB', created: '3 weeks ago', tags: ['postgres:16'] },
    { id: 'sha256:imgAlpine', repo: 'alpine', tag: '3.20', size: '7MB', created: '1 week ago', tags: ['alpine:3.20'] },
    { id: 'sha256:imgBusy', repo: 'busybox', tag: '1.36', size: '4MB', created: '2 weeks ago', tags: ['busybox:1.36'] },
  ],
  networks: [
    { id: 'nbridge', name: 'bridge', driver: 'bridge', scope: 'local', created: '2026-01-01T00:00:00Z', subnet: '172.17.0.0/16', gateway: '172.17.0.1', internal: false, containers: [] },
    { id: 'napp', name: 'app-net', driver: 'bridge', scope: 'local', created: '2026-01-02T00:00:00Z', subnet: '172.20.0.0/16', gateway: '172.20.0.1', internal: false, containers: [{ id: 'c1', name: 'web', ipv4: '172.20.0.2/16' }, { id: 'c2', name: 'db', ipv4: '172.20.0.3/16' }] },
  ],
  volumes: [
    { name: 'app-data', driver: 'local', mountpoint: '/var/lib/docker/volumes/app-data/_data', created: '2026-01-02T00:00:00Z', labels: {}, containers: [{ id: 'c1', name: 'web', state: 'running' }], sizeBytes: 1200 },
    { name: 'scratch', driver: 'local', mountpoint: '/var/lib/docker/volumes/scratch/_data', created: '2026-01-03T00:00:00Z', labels: {}, containers: [], sizeBytes: 0 },
  ],
  hostConfig: { c1: { restart: 'unless-stopped', nanoCpus: 500000000, memory: 536870912 }, c2: { restart: 'no', nanoCpus: 0, memory: 0 }, c3: { restart: 'no', nanoCpus: 0, memory: 0 } },
  busyHostPorts: ['3003'],
};
fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));

fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const file = process.env.FAKE_DOCKER_STATE;
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const save = () => fs.writeFileSync(file, JSON.stringify(s, null, 2));
const args = process.argv.slice(2);
const err = (m) => { console.error(m); process.exit(1); };
const out = (m) => { process.stdout.write(String(m)); process.exit(0); };
const flag = (f) => args.includes(f);
const valAfter = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : ''; };
const findC = (id) => s.containers.find((c) => c.id === id || c.name === id || id.startsWith(c.id));
const portBindings = (text) => {
  const out = {};
  for (const part of String(text || '').split(',')) {
    const parts = part.trim().split('/');
    const core = parts[0];
    const proto = parts[1] || 'tcp';
    const m = core.match(/(?:([0-9.]+):)?([0-9]+)->([0-9]+)/);
    if (m) out[m[3] + '/' + proto] = [{ HostIp: m[1] || '', HostPort: String(m[2]) }];
  }
  return out;
};
const rawC = (c) => {
  const pb = portBindings(c.ports);
  const links = (c.mounts || []).map((v) => { const q = v.split(':'); return { Type: q[0].startsWith('/') ? 'bind' : 'volume', Source: q[0], Destination: q[1], RW: (q[2] || 'rw') !== 'ro', Name: q[0].startsWith('/') ? '' : q[0] }; });
  const nn = c.network || 'bridge';
  return {
    Id: c.id, Name: '/' + c.name,
    State: { Status: c.state, Running: c.state === 'running' || c.state === 'paused', Paused: c.state === 'paused', ExitCode: 0, RestartCount: 0 },
    Config: { Image: c.image, Labels: c.labelsObj || {}, Env: c.envs || ['TZ=Asia/Shanghai'], ExposedPorts: { '80/tcp': {} }, Entrypoint: [], Cmd: [], WorkingDir: '', User: '' },
    HostConfig: { RestartPolicy: { Name: s.hostConfig[c.id]?.restart || 'no', MaximumRetryCount: c.id === 'c2' ? 3 : 0 }, NanoCpus: s.hostConfig[c.id]?.nanoCpus || 0, Memory: s.hostConfig[c.id]?.memory || 0, NetworkMode: nn, PortBindings: pb, Binds: c.mounts || [], LogConfig: { Type: 'json-file', Config: {} }, IpcMode: 'private' },
    NetworkSettings: { Ports: pb, Networks: { [nn]: { IPAddress: '172.17.0.2', Aliases: [] } } },
    Mounts: links,
    Created: '2026-01-01T00:00:00Z',
  };
};
if (args[0] === 'compose') {
  const file = valAfter('-f');
  if (args.includes('version')) out('fake-compose 2.0');
  if (!file) err('missing compose file');
  if (args.includes('config')) {
    const text = fs.readFileSync(file, 'utf8');
    if (!/^services:\s*$/m.test(text)) err('compose invalid: services missing');
    out('');
  }
  const project = path.basename(path.dirname(file));
  if (args.includes('up')) {
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split('\\n');
    let service = '';
    let image = '';
    let cname = '';
    const add = () => {
      if (!service) return;
      const id = 'cmp' + s.containers.length + '_' + service;
      s.containers.push({ id, name: cname || (project + '-' + service + '-1'), image: image || 'nginx:latest', state: 'running', status: 'Up 1 second', ports: '', labels: 'com.docker.compose.project=' + project + ',com.docker.compose.service=' + service + ',com.docker.compose.project.config_files=' + file, labelsObj: { 'com.docker.compose.project': project, 'com.docker.compose.service': service, 'com.docker.compose.project.config_files': file } });
    };
    for (const line of lines) {
      const sm = line.match(/^  ([a-zA-Z0-9_.-]+):\s*$/);
      if (sm) { add(); service = sm[1]; image = ''; cname = ''; continue; }
      const im = line.match(/^    image:\s*(.+)$/); if (im) image = im[1].trim();
      const cm = line.match(/^    container_name:\s*(.+)$/); if (cm) cname = cm[1].trim();
    }
    add(); save(); out('compose up ok');
  }
  if (args.includes('down')) {
    s.containers = s.containers.filter((c) => (c.labelsObj || {})['com.docker.compose.project'] !== project);
    save(); out('compose down ok');
  }
  if (args.includes('restart')) { for (const c of s.containers) if ((c.labelsObj || {})['com.docker.compose.project'] === project) { c.state = 'running'; c.status = 'Up 1 second'; } save(); out('compose restart ok'); }
  if (args.includes('ps')) out(s.containers.filter((c) => (c.labelsObj || {})['com.docker.compose.project'] === project).map((c) => JSON.stringify({ Name: c.name, State: c.state, Service: c.labelsObj?.['com.docker.compose.service'] })).join('\\n') + '\\n');
  if (args.includes('logs')) {
    const svc = args[args.length - 1] && !args[args.length - 1].startsWith('-') && !args[args.length - 1].includes('.yml') ? args[args.length - 1] : '';
    out((svc || 'app') + '  | 2026-01-01T00:00:00Z fake compose log\\n');
  }
}
if (args[0] === 'info') out(JSON.stringify({ Images: s.images.length, ServerVersion: 'fake-1.0', Driver: 'overlay2', MemTotal: 1024 }));
if (args[0] === 'events') {
  const rows = [
    { Type: 'container', Action: 'start', Actor: { ID: 'c1', Attributes: { name: 'web', image: 'nginx:1.27' } }, scope: 'local', time: 1700000000, timeNano: 1700000000000000000 },
    { Type: 'image', Action: 'pull', Actor: { ID: 'imgnginx', Attributes: { name: 'nginx:1.27' } }, scope: 'local', time: 1700000001, timeNano: 1700000001000000000 },
    { Type: 'network', Action: 'connect', Actor: { ID: 'napp', Attributes: { name: 'app-net' } }, scope: 'local', time: 1700000002, timeNano: 1700000002000000000 },
  ];
  out(rows.map((x) => JSON.stringify(x)).join('\\n') + '\\n');
}
if (args[0] === 'ps') {
  const ancestor = args.find((x) => x.startsWith('ancestor='));
  const volume = args.find((x) => x.startsWith('volume='));
  let list = s.containers;
  if (ancestor) { const ref = ancestor.slice(9); list = list.filter((c) => c.image === ref || c.id === ref || ('sha256:img' + c.image.split(':')[0]) === ref); }
  if (volume) list = list.filter((c) => c.id === 'c1' || c.id === 'c2');
  out(list.map((c) => JSON.stringify({ ID: c.id, Names: c.name, Image: c.image, State: c.state, Status: c.status, Ports: c.ports, CreatedAt: '2026-01-01', Labels: c.labels })).join('\\n') + '\\n');
}
if (args[0] === 'images') out(s.images.map((i) => JSON.stringify({ ID: i.id, Repository: i.repo, Tag: i.tag, Size: i.size, CreatedSince: i.created })).join('\\n') + '\\n');
if (args[0] === 'network' && args[1] === 'ls') out(s.networks.map((n) => JSON.stringify({ ID: n.id, Name: n.name, Driver: n.driver, Scope: n.scope })).join('\\n') + '\\n');
if (args[0] === 'volume' && args[1] === 'ls') out(s.volumes.map((v) => JSON.stringify({ Name: v.name, Driver: v.driver, Mountpoint: v.mountpoint })).join('\\n') + '\\n');
if (args[0] === 'network' && args[1] === 'inspect') { const n = s.networks.find((x) => x.name === args[2] || x.id === args[2]); if (!n) err('network not found'); out(JSON.stringify([{ Id: n.id, Name: n.name, Driver: n.driver, Scope: n.scope, Created: n.created, Internal: n.internal, IPAM: { Config: [{ Subnet: n.subnet, Gateway: n.gateway }] }, Containers: Object.fromEntries((n.containers || []).map((c) => [c.id, { Name: c.name, IPv4Address: c.ipv4 }])) }])); }
if (args[0] === 'volume' && args[1] === 'inspect') { const v = s.volumes.find((x) => x.name === args[2]); if (!v) err('volume not found'); out(JSON.stringify([{ Name: v.name, Driver: v.driver, Mountpoint: v.mountpoint, CreatedAt: v.created, Labels: v.labels, Scope: 'local', Options: {} }])); }
if (args[0] === 'image' && args[1] === 'inspect') { const ref = args[2]; const i = s.images.find((x) => x.id === ref || x.tags.includes(ref) || (x.repo + ':' + x.tag) === ref); if (!i) err('image not found'); out(JSON.stringify([{ Id: i.id, RepoTags: i.tags, RepoDigests: [i.repo + '@sha256:abc'], Size: 1000, Created: '2026-01-01T00:00:00Z', Architecture: 'amd64', Os: 'linux', Author: 'fake', Config: { Entrypoint: [], Cmd: ['run'], ExposedPorts: { '80/tcp': {} }, Labels: {} } }])); }
if (args[0] === 'inspect') { const c = findC(args[1]); if (!c) err('container not found'); out(JSON.stringify([rawC(c)])); }
if (args[0] === 'logs') out('2026-01-01T00:00:00Z log line 1\\n2026-01-01T00:00:01Z log line 2\\n');
if (args[0] === 'stats') out(JSON.stringify({ CPUPerc: '1.2%', MemUsage: '10MiB / 512MiB', NetIO: '0B / 0B' }) + '\\n');
if (args[0] === 'rename') { const c = findC(args[1]); if (!c) err('container not found'); c.name = args[2]; save(); out(''); }
if (args[0] === 'update') {
  const id = args[args.length - 1]; const c = findC(id); if (!c) err('container not found');
  const h = s.hostConfig[c.id] || (s.hostConfig[c.id] = {}); const r = valAfter('--restart'); if (r) h.restart = r.split(':')[0];
  const cpu = valAfter('--cpus'); if (cpu) h.nanoCpus = Number(cpu) * 1e9;
  const mem = valAfter('--memory'); if (mem) h.memory = /[mM]/.test(mem) ? parseInt(mem) * 1024 * 1024 : /[gG]/.test(mem) ? parseInt(mem) * 1024 * 1024 * 1024 : parseInt(mem);
  save(); out('');
}
if (args[0] === 'system' && args[1] === 'df') {
  const nl = String.fromCharCode(10);
  if (args.includes('-v')) out('');
  else out(['{"Type":"Images","TotalCount":"4","Active":"1","Size":"583MB","Reclaimable":"100MB (10%)"}','{"Type":"Containers","TotalCount":"3","Active":"1","Size":"0B","Reclaimable":"0B"}','{"Type":"Local Volumes","TotalCount":"2","Active":"1","Size":"1.2kB","Reclaimable":"0B"}','{"Type":"Build Cache","TotalCount":"0","Active":"0","Size":"0B","Reclaimable":"0B"}'].join(nl));
}
if (args[0] === 'create') {
  let name = '', image = '', network = '', restart = '', cpus = '', memory = '', workdir = '', user = '';
  const ports = [], envs = [], vols = [], labels = {};
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (['--name', '--network', '--restart', '--cpus', '--memory', '--label', '--env', '--publish', '--volume', '--workdir', '--user', '--entrypoint', '--expose'].includes(a)) {
      const v = args[++i] || '';
      if (a === '--name') name = v;
      else if (a === '--network') network = v;
      else if (a === '--restart') restart = v;
      else if (a === '--cpus') cpus = v;
      else if (a === '--memory') memory = v;
      else if (a === '--label') { const j = v.indexOf('='); if (j > 0) labels[v.slice(0, j)] = v.slice(j + 1); }
      else if (a === '--env') envs.push(v);
      else if (a === '--publish') ports.push(v);
      else if (a === '--volume') vols.push(v);
      else if (a === '--workdir') workdir = v;
      else if (a === '--user') user = v;
      continue;
    }
    if (!a.startsWith('-')) image = a;
  }
  if (!name) err('container name is required');
  if (s.containers.some((c) => c.name === name)) err('Conflict: container name is already in use');
  const im = s.images.find((x) => x.id === image || x.tags.includes(image) || (x.repo + ':' + x.tag) === image);
  if (!im) err('No such image: ' + image);
  if (network && !s.networks.some((n) => n.name === network)) err('network not found: ' + network);
  const id = 'cr' + s.containers.length + '_' + Date.now().toString(36);
  const portText = ports.map((p) => { const x = p.split('/'); const y = x[0].split(':'); return y.slice(-2).join('->') + '/' + (x[1] || 'tcp'); }).join(',');
  s.containers.push({ id, name, image, state: 'created', status: 'Created', ports: portText, labels: Object.entries(labels).map(([k, v]) => k + '=' + v).join(','), labelsObj: labels, mounts: vols, envs, network });
  s.hostConfig[id] = { restart: String(restart).split(':')[0] || 'no', nanoCpus: cpus ? Number(cpus) * 1e9 : 0, memory: memory ? parseInt(memory) * 1024 * 1024 : 0 };
  save(); out(id + '\\n');
}
if (args[0] === 'run') {
  let name = '', image = '', network = '', restart = '', cpus = '', memory = '';
  const ports = [], envs = [], vols = [];
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '-d' || a === '--detach') continue;
    if (['--name', '--network', '--restart', '--cpus', '--memory', '--label', '--env', '--publish', '--volume'].includes(a)) {
      const v = args[++i] || '';
      if (a === '--name') name = v;
      else if (a === '--network') network = v;
      else if (a === '--restart') restart = v;
      else if (a === '--cpus') cpus = v;
      else if (a === '--memory') memory = v;
      else if (a === '--env') envs.push(v);
      else if (a === '--publish') ports.push(v);
      else if (a === '--volume') vols.push(v);
      continue;
    }
    if (!a.startsWith('-')) image = a;
  }
  if (!name) err('container name is required');
  if (s.containers.some((c) => c.name === name)) err('Conflict: container name is already in use');
  const im = s.images.find((x) => x.id === image || x.tags.includes(image) || (x.repo + ':' + x.tag) === image);
  if (!im) err('No such image: ' + image);
  if (network && !s.networks.some((n) => n.name === network)) err('network not found: ' + network);
  const id = 'ct' + s.containers.length + '_' + Date.now().toString(36);
  const hostPort = ports[0] ? ports[0].split('/')[0].split(':')[0] : '';
  if (s.busyHostPorts && s.busyHostPorts.includes(hostPort)) {
    const portText0 = ports.map((p) => { const x = p.split('/'); const y = x[0].split(':'); return y[0] + '->' + y[1] + '/' + (x[1] || 'tcp'); }).join(',');
    s.containers.push({ id, name, image, state: 'created', status: 'Created', ports: portText0, labels: 'fnbox.managed=1', labelsObj: { 'fnbox.managed': '1' }, mounts: vols, envs });
    save();
    err('docker: Error response from daemon: failed to set up container networking: Bind for 0.0.0.0:' + hostPort + ' failed: port is already allocated');
  }
  const portText = ports.map((p) => { const x = p.split('/'); const y = x[0].split(':'); return y[0] + '->' + y[1] + '/' + (x[1] || 'tcp'); }).join(',');
  const labelsObj = { 'fnbox.managed': '1' };
  s.containers.push({ id, name, image, state: 'running', status: 'Up 1 second', ports: portText, labels: 'fnbox.managed=1', labelsObj, mounts: vols, envs, network });
  s.hostConfig[id] = { restart: restart.split(':')[0] || 'no', nanoCpus: cpus ? Number(cpus) * 1e9 : 0, memory: memory ? parseInt(memory) * 1024 * 1024 : 0 };
  save();
  out(id + '\\n');
}
if (args[0] === 'start' || args[0] === 'stop' || args[0] === 'restart' || args[0] === 'pause' || args[0] === 'unpause') {
  const c = findC(args[1]); if (!c) err('container not found');
  if (args[0] === 'start' && c.name === 'accept-rollback' && c.image === 'alpine:3.20') { c.state = 'exited'; c.status = 'Exited (1)'; save(); err('fake start failure'); }
  if (args[0] === 'stop') c.state = 'exited'; else if (args[0] === 'start') c.state = 'running'; else if (args[0] === 'restart') c.state = 'running'; else if (args[0] === 'pause') c.state = 'paused'; else c.state = 'running';
  c.status = c.state; save(); out('');
}
if (args[0] === 'rm') { const id = args[args.length - 1]; const c = findC(id); if (!c) err('container not found'); s.containers = s.containers.filter((x) => x.id !== c.id); save(); out(c.id); }
if (args[0] === 'rmi') { const ref = args[args.length - 1]; const i = s.images.find((x) => x.id === ref || x.tags.includes(ref) || (x.repo + ':' + x.tag) === ref); if (!i) err('image not found'); if (!flag('-f') && s.containers.some((c) => c.image === i.repo + ':' + i.tag)) err('image is being used by running container'); s.images = s.images.filter((x) => x.id !== i.id); save(); out(''); }
if (args[0] === 'tag') { const i = s.images.find((x) => x.id === args[1] || x.tags.includes(args[1])); if (!i) err('image not found'); i.tags.push(args[2]); save(); out(''); }
if (args[0] === 'pull') { const ref = args[1]; const [repo, tag] = ref.split(':'); if (!s.images.some((x) => x.repo === repo && x.tag === tag)) s.images.push({ id: 'sha256:pull' + s.images.length, repo, tag: tag || 'latest', size: '10MB', created: 'now', tags: [ref] }); save(); out('Pulling from ' + ref + '\\nPull complete\\n'); }
if (args[0] === 'network' && args[1] === 'create') { const name = args[args.length - 1]; if (s.networks.some((n) => n.name === name)) err('network exists'); s.networks.push({ id: 'n' + s.networks.length, name, driver: 'bridge', scope: 'local', created: 'now', subnet: valAfter('--subnet') || '', gateway: valAfter('--gateway') || '', internal: flag('--internal'), containers: [] }); save(); out('n' + s.networks.length + '\\n'); }
if (args[0] === 'network' && args[1] === 'rm') { const n = s.networks.find((x) => x.name === args[2]); if (!n) err('network not found'); if ((n.containers || []).length && !flag('-f')) err('network has active endpoints'); s.networks = s.networks.filter((x) => x.id !== n.id); save(); out(''); }
if (args[0] === 'volume' && args[1] === 'create') { const name = args[args.length - 1]; if (s.volumes.some((v) => v.name === name)) err('volume exists'); s.volumes.push({ name, driver: 'local', mountpoint: '/var/lib/docker/volumes/' + name + '/_data', created: 'now', labels: {}, containers: [], sizeBytes: 0 }); save(); out(name + '\\n'); }
if (args[0] === 'volume' && args[1] === 'rm') { const v = s.volumes.find((x) => x.name === args[2]); if (!v) err('volume not found'); if ((v.containers || []).length) err('volume is in use'); s.volumes = s.volumes.filter((x) => x.name !== v.name); save(); out(''); }
err('fake docker: unsupported ' + args.join(' '));
`, { mode: 0o755 });

const port = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
  env: { ...process.env, PATH: tmp + ':' + (process.env.PATH || ''), FAKE_DOCKER_STATE: stateFile, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: '/app/fnbox', SS_DATA_DIR: dataDir, SS_ETC_DIR: etcDir, SS_AUTH_FILE: path.join(etcDir, 'auth.env'), SS_PATHS_FILE: path.join(etcDir, 'paths.env'), SS_ROOTS: filesDir, SS_SOCKETS: '', FNBOX_DOCKER_DAEMON_FILE: path.join(tmp, 'docker/daemon.json') },
  stdio: 'ignore',
});
const B = `http://127.0.0.1:${port}/app/fnbox`;
for (let i = 0; i < 80; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 150)); }
let pass = 0, fail = 0;
const ok = (n, d = '') => { pass++; console.log('✓', n, d); };
const bad = (n, d = '') => { fail++; console.log('✗', n, d); };
async function call(method, p, body) {
  const r = await fetch(B + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  return { status: r.status, body: j, data: j.data ?? j };
}
try {
  let c = await call('GET', '/api/docker');
  (c.body.list?.length === 3 ? ok : bad)('容器列表读取', 'count=' + (c.body.list || []).length);
  const ctBody = { name: 'accept-new', image: 'nginx:1.27', ports: '8099:80', env: 'TZ=Asia/Shanghai\nSECRET=abc', volumes: '/tmp:/data:ro', network: 'app-net', restartPolicy: 'unless-stopped', cpus: 1, memoryMb: 128 };
  const cp = await call('POST', '/api/docker/containers', { ...ctBody, dryRun: true });
  (cp.status === 200 && cp.data.commandPreview?.includes('SECRET=***') && !cp.data.commandPreview?.includes('SECRET=abc') ? ok : bad)('容器创建命令预览与敏感值打码', cp.data.commandPreview || '');
  const cn = await call('POST', '/api/docker/containers', ctBody);
  (cn.status === 400 && cn.body.code === 'EPERM' ? ok : bad)('容器创建缺少确认词被拒', cn.body.code || 'status=' + cn.status);
  const cc = await call('POST', '/api/docker/containers', { ...ctBody, confirm: 'CREATE_CONTAINER' });
  (cc.status === 200 && cc.data.id && cc.data.name === 'accept-new' && cc.data.container?.state === 'running' ? ok : bad)('容器创建并启动', cc.data.id || '');
  c = await call('GET', '/api/docker');
  (c.body.list?.some((x) => x.name === 'accept-new' && x.running) ? ok : bad)('创建后容器列表读回', 'name=accept-new');
  const cm = await call('POST', '/api/docker/containers', { name: 'accept-meta', image: 'nginx:1.27', ports: '', env: 'TOKEN=a&b<c', volumes: '/tmp:/data:ro', network: '', restartPolicy: 'no', cpus: 0.5, memoryMb: 64, confirm: 'CREATE_CONTAINER' });
  (cm.status === 200 && cm.data.id ? ok : bad)('容器创建按字面传递含元字符的环境值', cm.body.error || '');
  const dup = await call('POST', '/api/docker/containers', { ...ctBody, confirm: 'CREATE_CONTAINER' });
  (dup.status === 409 && dup.body.code === 'ENAME' ? ok : bad)('容器重名被拒', dup.body.code || 'status=' + dup.status);
  const rp = await call('POST', '/api/docker/accept-new/rebuild/preview', { image: 'nginx:1.27', cpus: 0.5, memoryMb: 64, restartPolicy: 'no', dryRun: true });
  (rp.status === 200 && rp.data.planId && rp.data.confirm === 'REBUILD_CONTAINER' && rp.data.commandPreview?.includes('SECRET=***') && !rp.data.commandPreview?.includes('SECRET=abc') ? ok : bad)('重建预检生成 Procedure 计划且敏感值打码', rp.data.planId || '');
  const rbNo = await call('POST', '/api/docker/accept-new/rebuild', { planId: rp.data.planId });
  (rbNo.status === 400 && rbNo.body.code === 'EPERM' ? ok : bad)('重建跳过确认词被拒', rbNo.body.code || 'status=' + rbNo.status);
  const rb = await call('POST', '/api/docker/accept-new/rebuild', { planId: rp.data.planId, confirm: rp.data.confirm });
  (rb.status === 200 && rb.data.id && rb.data.id !== cc.data.id && rb.data.oldName === '' ? ok : bad)('容器重建并删除旧容器', rb.data.id || '');
  const rbList = await call('GET', '/api/docker');
  (rbList.body.list?.some((x) => x.name === 'accept-new' && x.id === rb.data.id && x.running) ? ok : bad)('重建后列表读回新 ID', rb.data.id || '');
  const rbDetail = await call('GET', '/api/docker/accept-new/detail');
  (rbDetail.body.detail?.resources?.nanoCpus === 500000000 && rbDetail.body.detail?.resources?.memory === 67108864 ? ok : bad)('重建后资源限制读回');
  const rc = await call('POST', '/api/docker/containers', { name: 'accept-rollback', image: 'nginx:1.27', ports: '', env: '', volumes: '', network: '', restartPolicy: 'no', cpus: 0.5, memoryMb: 64, confirm: 'CREATE_CONTAINER' });
  const rfp = await call('POST', '/api/docker/accept-rollback/rebuild/preview', { image: 'alpine:3.20', restartPolicy: 'no', cpus: 0.5, memoryMb: 64 });
  const rf = await call('POST', '/api/docker/accept-rollback/rebuild', { planId: rfp.data.planId, confirm: rfp.data.confirm });
  (rf.status === 500 && rf.body.code === 'EREBUILD' && rf.body.rollback ? ok : bad)('重建启动失败返回 EREBUILD + 回滚快照', rf.body.code || 'status=' + rf.status);
  const rfl = await call('GET', '/api/docker');
  (rfl.body.list?.some((x) => x.name === 'accept-rollback' && x.id === rc.data.id && x.running) ? ok : bad)('重建失败回滚旧容器');
  const mi = await call('POST', '/api/docker/containers', { ...ctBody, name: 'accept-missing', image: 'nope:1', confirm: 'CREATE_CONTAINER' });
  (mi.status === 404 && mi.body.code === 'EIMAGE' ? ok : bad)('缺失镜像被拒', mi.body.code || 'status=' + mi.status);
  const mp = await call('POST', '/api/docker/containers', { ...ctBody, name: 'accept-port', ports: 'bad', confirm: 'CREATE_CONTAINER' });
  (mp.status === 400 && mp.body.code === 'EINVALID' ? ok : bad)('非法端口映射被拒', mp.body.code || 'status=' + mp.status);
  const pc = await call('POST', '/api/docker/containers', { ...ctBody, name: 'accept-conflict', ports: '3003:80', confirm: 'CREATE_CONTAINER' });
  (pc.status === 409 && pc.body.code === 'EPORT' ? ok : bad)('端口冲突返回 EPORT', pc.body.code || 'status=' + pc.status);
  c = await call('GET', '/api/docker');
  (c.body.list?.some((x) => x.name === 'accept-conflict') === false ? ok : bad)('端口冲突失败后无残留容器', 'count=' + (c.body.list || []).length);
  const mv = await call('POST', '/api/docker/containers', { ...ctBody, name: 'accept-sock', volumes: '/var/run/docker.sock:/var/run/docker.sock', confirm: 'CREATE_CONTAINER' });
  (mv.status === 400 && mv.body.code === 'EPERM' ? ok : bad)('Docker socket 挂载被拒', mv.body.code || 'status=' + mv.status);
  const mr = await call('POST', '/api/docker/containers', { ...ctBody, name: 'accept-root', volumes: '/:/data', confirm: 'CREATE_CONTAINER' });
  (mr.status === 400 && mr.body.code === 'EPERM' ? ok : bad)('宿主根目录挂载被拒', mr.body.code || 'status=' + mr.status);
  let pv = await call('GET', '/api/docker/c1/remove-preview');
  (pv.status === 200 && pv.data.running === true && pv.data.warnings.length >= 1 ? ok : bad)('运行容器删除预检', pv.data.warnings?.join(' | ') || '');
  let rm = await call('POST', '/api/docker/c1/remove', { confirm: 'REMOVE_CONTAINER', force: false });
  (rm.status === 409 ? ok : bad)('运行容器普通删除拒绝', 'status=' + rm.status);
  rm = await call('POST', '/api/docker/c1/remove', { confirm: 'REMOVE_CONTAINER', force: true, volumes: true });
  (rm.status === 200 ? ok : bad)('强制删除容器', 'name=' + rm.body.name);
  c = await call('GET', '/api/docker'); (c.body.list?.some((x) => x.id === 'c1') === false ? ok : bad)('删除后列表读回', 'count=' + (c.body.list || []).length);

  const pa = await call('POST', '/api/docker/c3/unpause'); (pa.status === 200 ? ok : bad)('暂停容器恢复', 'status=' + pa.status);
  const rn = await call('POST', '/api/docker/c2/rename', { name: 'db2' }); (rn.status === 200 ? ok : bad)('容器重命名', rn.body.name);
  let d = await call('GET', '/api/docker/c2/detail'); (d.body.detail?.name === 'db2' ? ok : bad)('重命名读回', d.body.detail?.name);
  const up = await call('POST', '/api/docker/c2/update', { restartPolicy: 'on-failure', maximumRetryCount: 3, cpus: 1.5, memory: '1g' }); (up.status === 200 ? ok : bad)('容器资源与重启策略更新', 'status=' + up.status);
  d = await call('GET', '/api/docker/c2/detail'); (d.body.detail?.restartPolicy?.name === 'on-failure' && d.body.detail?.resources?.nanoCpus === 1500000000 ? ok : bad)('资源限制读回', JSON.stringify(d.body.detail?.resources || {}));

  let im = await call('GET', '/api/docker/images'); (im.body.list?.length === 4 ? ok : bad)('镜像列表读取', 'count=' + (im.body.list || []).length);
  let idet = await call('GET', '/api/docker/images/nginx%3A1.27/detail'); (idet.status === 200 && idet.data.usedBy?.some((x) => x.name === 'accept-new') ? ok : bad)('镜像详情', idet.data.tags?.join(',') || '');
  let tag = await call('POST', '/api/docker/images/nginx%3A1.27/tag', { target: 'local/nginx:test' }); (tag.status === 200 ? ok : bad)('镜像打标签', tag.body.target);
  let rmi = await call('POST', '/api/docker/images/busybox%3A1.36/remove', { confirm: 'REMOVE_IMAGE' }); (rmi.status === 200 ? ok : bad)('删除未使用镜像', 'status=' + rmi.status);
  im = await call('GET', '/api/docker/images'); (im.body.list?.some((x) => x.repo === 'busybox') === false ? ok : bad)('镜像删除读回', 'count=' + (im.body.list || []).length);
  let pull = await call('POST', '/api/docker/images/pull', { ref: 'redis:7' }); (pull.status === 200 && pull.data.job?.id ? ok : bad)('镜像拉取任务创建', pull.data.job?.id || '');
  let job = null;
  for (let i = 0; i < 20; i++) { const jr = await call('GET', '/api/jobs/' + encodeURIComponent(pull.data.job.id)); job = jr.data.job; if (['succeeded', 'failed', 'canceled'].includes(job?.state || job?.status)) break; await new Promise((r) => setTimeout(r, 150)); }
  (job?.state === 'succeeded' || job?.status === 'succeeded' ? ok : bad)('镜像拉取任务完成', job?.state || job?.status || '');
  im = await call('GET', '/api/docker/images'); (im.body.list?.some((x) => x.repo === 'redis') ? ok : bad)('拉取后镜像读回', 'redis=' + !!im.body.list?.find((x) => x.repo === 'redis'));

  let nw = await call('GET', '/api/docker/networks'); (nw.body.list?.length === 2 ? ok : bad)('网络列表读取', 'count=' + (nw.body.list || []).length);
  let nd = await call('GET', '/api/docker/networks/app-net/detail'); (nd.data.containers?.length === 2 ? ok : bad)('网络详情与连接容器', nd.data.containers?.map((x) => x.name).join(',') || '');
  let nrm = await call('DELETE', '/api/docker/networks/app-net'); (nrm.status === 409 ? ok : bad)('使用中的网络删除拒绝', 'status=' + nrm.status);
  let nc = await call('POST', '/api/docker/networks', { name: 'test-net', subnet: '172.21.0.0/16', gateway: '172.21.0.1' }); (nc.status === 200 ? ok : bad)('创建网络', nc.body.name);
  nd = await call('GET', '/api/docker/networks/test-net/detail'); (nd.data.subnet === '172.21.0.0/16' ? ok : bad)('网络详情读回', nd.data.subnet);
  nrm = await call('DELETE', '/api/docker/networks/test-net'); (nrm.status === 200 ? ok : bad)('删除网络', 'status=' + nrm.status);
  nd = await call('GET', '/api/docker/networks/test-net/detail'); (nd.status === 404 ? ok : bad)('网络删除后读回 404', 'status=' + nd.status);
  const nbad = await call('POST', '/api/docker/networks', { name: 'bridge' }); (nbad.status === 400 ? ok : bad)('内置网络禁止创建', 'status=' + nbad.status);

  const ev = await call('GET', '/api/docker/events?minutes=5&limit=50');
  (ev.status === 200 && ev.data.available === true && ev.data.events?.length === 3 ? ok : bad)('Docker 最近事件读取', 'count=' + (ev.data.events?.length || 0));
  const evt = await call('GET', '/api/docker/events?minutes=5&limit=50&type=container');
  (evt.status === 200 && evt.data.events?.some((x) => x.type === 'container' && x.action === 'start') ? ok : bad)('Docker 事件类型过滤', evt.data.type || '');
  const evbad = await call('GET', '/api/docker/events?minutes=999');
  (evbad.status === 200 && evbad.data.minutes === 60 ? ok : bad)('Docker 事件时间窗封顶', String(evbad.data.minutes));

  let vl = await call('GET', '/api/docker/volumes'); (vl.body.list?.length === 2 ? ok : bad)('数据卷列表读取', 'count=' + (vl.body.list || []).length);
  let vd = await call('GET', '/api/docker/volumes/app-data/detail'); (vd.data.containers?.length === 1 ? ok : bad)('数据卷详情与引用容器', vd.data.containers?.[0]?.name || '');
  const vrm = await call('DELETE', '/api/docker/volumes/app-data'); (vrm.status === 409 ? ok : bad)('使用中的数据卷删除拒绝', 'status=' + vrm.status);
  const vc = await call('POST', '/api/docker/volumes', { name: 'test-vol' }); (vc.status === 200 ? ok : bad)('创建数据卷', vc.body.name);
  vd = await call('GET', '/api/docker/volumes/test-vol/detail'); (vd.status === 200 ? ok : bad)('数据卷详情读回', vd.data.name);
  const vr = await call('DELETE', '/api/docker/volumes/test-vol'); (vr.status === 200 ? ok : bad)('删除数据卷', 'status=' + vr.status);
  vd = await call('GET', '/api/docker/volumes/test-vol/detail'); (vd.status === 404 ? ok : bad)('数据卷删除后读回 404', 'status=' + vd.status);
  // Compose 编排：新建 → 校验 → 部署 → 状态 → 停止；只操作临时 data/stacks。
  let stacks = await call('GET', '/api/orch/stacks'); (stacks.data.stacks?.length === 0 ? ok : bad)('初始编排列表为空', 'count=' + (stacks.data.stacks || []).length);
  const stackCompose = 'services:\n  app:\n    image: nginx:1.27\n    container_name: accept-app\n    restart: unless-stopped\n';
  const sc = await call('POST', '/api/orch/stacks', { name: 'accept-stack', compose: stackCompose });
  (sc.status === 200 && sc.data.verified === true ? ok : bad)('新建编排并校验', sc.data.file || sc.body.error || '');
  stacks = await call('GET', '/api/orch/stacks'); (stacks.data.stacks?.some((x) => x.id === 'accept-stack' && x.source === 'manual') ? ok : bad)('新建编排读回', 'count=' + (stacks.data.stacks || []).length);
  const sget = await call('GET', '/api/orch/stacks/accept-stack/compose'); (sget.status === 200 && sget.data.compose.includes('nginx:1.27') ? ok : bad)('编排文件读取', sget.data.file || '');
  const sbad = await call('POST', '/api/orch/stacks', { name: 'bad-stack', compose: 'image: nginx\n' });
  (sbad.status === 400 && sbad.data.code === 'ECOMPOSEINVALID' ? ok : bad)('非法 Compose 拒绝落盘', sbad.data.code || sbad.status);
  const sup = await call('POST', '/api/orch/stacks/accept-stack/action', { action: 'up' });
  (sup.status === 200 && sup.data.job?.id ? ok : bad)('编排部署任务创建', sup.data.job?.id || '');
  let sj = null;
  for (let i = 0; i < 30; i++) { const jr = await call('GET', '/api/jobs/' + encodeURIComponent(sup.data.job.id)); sj = jr.data.job; if (['succeeded', 'failed', 'canceled'].includes(sj?.state || sj?.status)) break; await new Promise((r) => setTimeout(r, 100)); }
  (sj?.state === 'succeeded' || sj?.status === 'succeeded' ? ok : bad)('编排部署任务完成', sj?.state || sj?.status || '');
  let afterUp = await call('GET', '/api/docker'); (afterUp.body.list?.some((x) => x.name === 'accept-app' && x.project === 'accept-stack') ? ok : bad)('编排部署后容器读回', afterUp.body.list?.map((x) => x.name).join(',') || '');
  const clog = await call('GET', '/api/orch/stacks/accept-stack/logs?tail=100');
  (clog.status === 200 && clog.data.services?.includes('app') && /fake compose log/.test(clog.data.logs || '') ? ok : bad)('编排项目日志读取', 'services=' + (clog.data.services || []).join(','));
  const clogSvc = await call('GET', '/api/orch/stacks/accept-stack/logs?tail=50&service=app');
  (clogSvc.status === 200 && clogSvc.data.service === 'app' ? ok : bad)('编排日志服务过滤', clogSvc.data.service || '');
  const clogBad = await call('GET', '/api/orch/stacks/accept-stack/logs?service=nope');
  (clogBad.status === 404 ? ok : bad)('编排日志未知服务拒绝', 'status=' + clogBad.status);
  let delRun = await call('DELETE', '/api/orch/stacks/accept-stack', { confirm: 'REMOVE_STACK' }); (delRun.status === 409 && delRun.data.code === 'EBUSY' ? ok : bad)('运行编排删除拒绝', delRun.status + ' ' + (delRun.data.code || ''));
  const root = await call('GET', '/api/docker/root'); (root.data.composeProjects?.some((x) => x.project === 'accept-stack' && x.containers === 1) ? ok : bad)('Docker 发现编排项目', root.data.composeProjects?.map((x) => x.project).join(',') || '');
  const downNo = await call('POST', '/api/orch/stacks/accept-stack/action', { action: 'down' }); (downNo.status === 400 ? ok : bad)('停止编排需确认词', 'status=' + downNo.status);
  const down = await call('POST', '/api/orch/stacks/accept-stack/action', { action: 'down', confirm: 'COMPOSE_DOWN' });
  (down.status === 200 && down.data.job?.id ? ok : bad)('编排停止任务创建', down.data.job?.id || '');
  for (let i = 0; i < 30; i++) { const jr = await call('GET', '/api/jobs/' + encodeURIComponent(down.data.job.id)); sj = jr.data.job; if (['succeeded', 'failed', 'canceled'].includes(sj?.state || sj?.status)) break; await new Promise((r) => setTimeout(r, 100)); }
  (sj?.state === 'succeeded' || sj?.status === 'succeeded' ? ok : bad)('编排停止任务完成', sj?.state || sj?.status || '');
  afterUp = await call('GET', '/api/docker'); (afterUp.body.list?.some((x) => x.name === 'accept-app') === false ? ok : bad)('编排停止后容器移除', 'count=' + (afterUp.body.list || []).length);
  const rj = await call('POST', '/api/orch/stacks/accept-stack/action', { action: 'restart' }); (rj.status === 200 ? ok : bad)('编排重启任务创建', 'status=' + rj.status);
  for (let i = 0; i < 30; i++) { const jr = await call('GET', '/api/jobs/' + encodeURIComponent(rj.data.job.id)); sj = jr.data.job; if (['succeeded', 'failed', 'canceled'].includes(sj?.state || sj?.status)) break; await new Promise((r) => setTimeout(r, 100)); }
  (sj?.state === 'succeeded' || sj?.status === 'succeeded' ? ok : bad)('编排重启任务完成', sj?.state || sj?.status || '');
  let delNo = await call('DELETE', '/api/orch/stacks/accept-stack', {}); (delNo.status === 400 && delNo.data.code === 'EPERM' ? ok : bad)('删除编排需确认词', delNo.data.code || delNo.status);
  const dc = await call('POST', '/api/orch/stacks', { name: 'delete-stack', compose: 'services:\n  app:\n    image: nginx:1.27\n    container_name: delete-app\n' });
  (dc.status === 200 ? ok : bad)('创建待删除编排', dc.data.file || '');
  const del = await call('DELETE', '/api/orch/stacks/delete-stack', { confirm: 'REMOVE_STACK' }); (del.status === 200 && del.data.trash ? ok : bad)('删除编排并移入回收站', del.data.trash || '');
  stacks = await call('GET', '/api/orch/stacks'); (stacks.data.stacks?.some((x) => x.id === 'delete-stack') === false ? ok : bad)('删除编排列表读回', 'count=' + (stacks.data.stacks || []).length);
  const delGet = await call('GET', '/api/orch/stacks/delete-stack/compose'); (delGet.status === 404 ? ok : bad)('删除编排后读取 404', 'status=' + delGet.status);

  console.log(`\nDocker 管理验收：${pass} 通过，${fail} 失败`);
} catch (e) { console.error(e); fail++; }
child.kill('SIGTERM');
setTimeout(() => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(fail ? 1 : 0); }, 400);
