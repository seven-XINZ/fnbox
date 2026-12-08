import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sh, which, toAbs, resolveInside } from '../lib/util.js';
import * as dockercli from '../lib/dockercli.js';
import { createPlan, consumePlan, hashInput } from '../lib/procedure.js';

/* 说明：站点/证书/数据库/模板优先管理 fnbox 自己的实例；
 * 可选择“接管 OpenResty”：对已存在的 OpenResty 容器做只加配置、先备份、可回滚的托管，
 * 接管的是 OpenResty 容器本身，不接管 1Panel 面板，也不停止原容器。
 */

const OPENRESTY_NAME = 'fnbox-openresty';
const OPENRESTY_IMAGE = 'openresty/openresty:alpine';

const APP_CATALOG = [
  { id: 'nginx-static', name: 'Nginx 静态站', desc: '官方 Nginx，适合纯 HTML / 静态资源', image: 'nginx:alpine', port: 80, mode: 'static', dataVolume: '/usr/share/nginx/html', official: true },
  { id: 'wordpress', name: 'WordPress', desc: '官方 WordPress + Apache，自带 PHP 运行环境', image: 'wordpress:6-php8.3-apache', port: 80, mode: 'proxy', dataVolume: '/var/www/html', env: ['WORDPRESS_DB_HOST=fnbox-mysql:3306'], official: true },
  { id: 'uptime-kuma', name: 'Uptime Kuma', desc: '站点可用性监控面板', image: 'louislam/uptime-kuma:1', port: 3001, mode: 'proxy', dataVolume: '/app/data', official: true },
  { id: 'homepage', name: 'Homepage', desc: '自托管导航页，适合做 NAS 门户', image: 'ghcr.io/gethomepage/homepage:latest', port: 3000, mode: 'proxy', dataVolume: '/app/config', official: true },
  { id: 'memos', name: 'Memos', desc: '轻量笔记 / 知识库', image: 'neosmemo/memos:stable', port: 5230, mode: 'proxy', dataVolume: '/var/opt/memos', official: true },
  { id: 'it-tools', name: 'IT Tools', desc: '开发者在线工具箱', image: 'corentinth/it-tools:latest', port: 80, mode: 'proxy', official: true },
];

const SITE_PRESETS = [
  { id: 'blank-static', name: '空白静态站', desc: '创建目录 + Nginx 静态站点', mode: 'static', root: 'auto', ports: [80] },
  { id: 'wordpress-app', name: 'WordPress', desc: '新建 WordPress 容器并反向代理', mode: 'new-app', app: 'wordpress', ports: [80] },
  { id: 'kuma-proxy', name: '反向代理 Uptime Kuma', desc: '已有服务按端口接管，或新建监控容器', mode: 'proxy', app: 'uptime-kuma', ports: [80] },
  { id: 'child-site', name: '父站子站', desc: '复用父站目录，生成子域名', mode: 'child', ports: [80] },
  { id: 'tcp-forward', name: 'TCP / UDP 转发', desc: 'Nginx stream 四层转发，支持 UDP', mode: 'forward', ports: [] },
];

const DB_TEMPLATES = {
  mysql: { name: 'MySQL', image: 'mysql:8.4', port: 3306, volume: '/var/lib/mysql', env: (p) => [`MYSQL_ROOT_PASSWORD=${p}`] },
  mariadb: { name: 'MariaDB', image: 'mariadb:11', port: 3306, volume: '/var/lib/mysql', env: (p) => [`MARIADB_ROOT_PASSWORD=${p}`] },
  postgres: { name: 'PostgreSQL', image: 'postgres:16-alpine', port: 5432, volume: '/var/lib/postgresql/data', env: (p) => [`POSTGRES_PASSWORD=${p}`] },
  redis: { name: 'Redis', image: 'redis:7-alpine', port: 6379, volume: '/data', env: () => [], command: (p) => `redis-server --appendonly yes${p ? ` --requirepass ${p}` : ''}` },
  mongo: { name: 'MongoDB', image: 'mongo:7', port: 27017, volume: '/data/db', env: (p) => [`MONGO_INITDB_ROOT_USERNAME=fnbox`, `MONGO_INITDB_ROOT_PASSWORD=${p}`] },
};

function fail(message, status = 400, code = '') {
  return Object.assign(new Error(message), { status, code: code || undefined });
}

function opsDir(ctx) {
  return path.join(ctx.dataDir, 'ops');
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function readList(ctx, key) {
  const v = ctx.store.get(key);
  return Array.isArray(v) ? v : [];
}

function saveList(ctx, key, list) {
  ctx.store.set(key, list);
}

function adoptedOpenresty(ctx) {
  const settings = ctx.store.get('settings') || {};
  return settings.ops && settings.ops.openrestyAdopted ? settings.ops.openrestyAdopted : null;
}

function openrestyTargets(ctx) {
  const a = adoptedOpenresty(ctx);
  if (a) return { adopted: a, confDir: a.confDir, streamDir: a.streamDir || '', root: a.confHost };
  const dir = path.join(opsDir(ctx), 'openresty');
  return { adopted: null, confDir: path.join(dir, 'conf.d'), streamDir: path.join(dir, 'stream.d'), root: dir };
}

function sitePaths(ctx, site) {
  const code = slug(site.code || site.name, 40) || 'site';
  const t = openrestyTargets(ctx);
  return {
    configPath: path.join(t.confDir, `${code}.conf`),
    streamPath: t.streamDir ? path.join(t.streamDir, `${code}.stream.conf`) : '',
  };
}

function openrestyMount(info) {
  const mounts = info.mounts || [];
  const dest = (m) => String(m.destination || '').replace(/\/+$/, '');
  const confd = mounts.find((m) => /\/usr\/local\/openresty\/nginx\/conf\/conf\.d$|\/etc\/nginx\/conf\.d$/.test(dest(m)));
  const stream = mounts.find((m) => /\/usr\/local\/openresty\/nginx\/conf\/stream\.d$|\/etc\/nginx\/stream\.d$/.test(dest(m)));
  const html = mounts.find((m) => /\/usr\/share\/nginx\/html$/.test(dest(m)));
  if (confd) {
    const confDir = confd.source;
    const hostRoot = path.dirname(confDir);
    return { hostRoot, confDir, streamDir: stream ? stream.source : '', root: html ? html.source : '', destination: confd.destination, readOnly: !confd.rw, streamReadOnly: stream ? !stream.rw : true };
  }
  const conf = mounts.find((m) => /\/usr\/local\/openresty\/nginx\/conf$|\/etc\/nginx$|\/usr\/local\/openresty\/nginx$/.test(dest(m)));
  if (!conf) return null;
  const hostRoot = conf.source;
  const confDir = fs.existsSync(path.join(hostRoot, 'conf.d')) ? path.join(hostRoot, 'conf.d') : hostRoot;
  const streamDir = fs.existsSync(path.join(hostRoot, 'stream.d')) ? path.join(hostRoot, 'stream.d') : (stream ? stream.source : '');
  return { hostRoot, confDir, streamDir, root: html ? html.source : '', destination: conf.destination, readOnly: !conf.rw || (!!stream && !stream.rw), streamReadOnly: stream ? !stream.rw : true };
}

function slug(s, max = 40) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max);
}

function safeText(v, max = 200) {
  return String(v === undefined || v === null ? '' : v).replace(/[\r\n\t]/g, ' ').slice(0, max).trim();
}

function relOrAbs(p) {
  try { return toAbs(p); } catch { return ''; }
}

function bool(v, d = false) {
  if (v === undefined || v === null || v === '') return d;
  return v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

function parseTarget(input, fallback = {}) {
  if (input && typeof input === 'object') {
    const scheme = ['http', 'https'].includes(String(input.scheme || '').toLowerCase()) ? String(input.scheme).toLowerCase() : (fallback.scheme || 'http');
    const host = safeText(input.host, 200);
    const port = Number(input.port || (scheme === 'https' ? 443 : 80));
    return { scheme, host, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : (scheme === 'https' ? 443 : 80), path: safeText(input.path, 200) || '' };
  }
  const s = safeText(input, 500);
  if (!s) return null;
  const m = s.match(/^(?:(https?)\:\/\/)?([^\/:]+)(?::(\d+))?(\/[^\s]*)?$/i);
  if (!m) return null;
  const scheme = (m[1] || 'http').toLowerCase();
  const port = Number(m[3] || (scheme === 'https' ? 443 : 80));
  if (!m[2] || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { scheme, host: m[2], port, path: m[4] || '' };
}

function upstreamText(t) {
  if (!t) return '';
  return `${t.scheme || 'http'}://${t.host}:${t.port}${t.path || ''}`;
}

function normalizePorts(raw, fallback = [80]) {
  const input = Array.isArray(raw) && raw.length ? raw : fallback;
  const out = [];
  for (const item of input) {
    const p = Number(typeof item === 'object' ? item.port : item);
    if (!Number.isInteger(p) || p < 1 || p > 65535) continue;
    if (out.some((x) => x.port === p)) continue;
    out.push({
      port: p,
      ssl: typeof item === 'object' ? bool(item.ssl, false) : false,
      ipv6: typeof item === 'object' ? bool(item.ipv6, false) : false,
      note: typeof item === 'object' ? safeText(item.note, 60) : '',
    });
  }
  if (out.length) return out;
  return (fallback || []).map((p) => ({ port: Number(p), ssl: false, ipv6: false, note: '' })).filter((p) => Number.isInteger(p.port) && p.port > 0);
}

function normalizeNodes(raw) {
  return (Array.isArray(raw) ? raw : []).map((n, i) => {
    const address = safeText(typeof n === 'object' ? n.address : n, 500);
    const parsed = parseTarget(address, { scheme: 'http' });
    const host = parsed ? `${parsed.host}:${parsed.port}` : '';
    return {
      id: safeText(n?.id, 40) || `n${i + 1}`,
      address: host,
      weight: Math.max(1, Math.min(1000, Number(n?.weight) || 1)),
      maxFails: Math.max(0, Math.min(1000, Number(n?.maxFails) || 0)),
      failTimeout: Math.max(1, Math.min(3600, Number(n?.failTimeout) || 10)),
      maxConns: Math.max(0, Math.min(100000, Number(n?.maxConns) || 0)),
    };
  }).filter((n) => n.address);
}

function normalizeSite(ctx, raw) {
  const old = raw || {};
  const domains = (Array.isArray(old.domains) ? old.domains : String(old.domain || '').split(/[,\s]+/))
    .map((d) => safeText(d, 200)).filter(Boolean);
  const upstreamObj = old.upstream && typeof old.upstream === 'object' ? old.upstream : parseTarget(old.upstream, { scheme: 'http' });
  const nodes = normalizeNodes(old.load?.nodes || old.nodes || []);
  const ports = normalizePorts(old.ports, old.mode === 'forward' ? [] : (old.port ? [{ port: old.port, ssl: !!old.sslId, ipv6: false }] : [80]));
  const streams = (Array.isArray(old.streams) ? old.streams : []).map((s) => ({
    protocol: String(s.protocol || 'tcp').toLowerCase() === 'udp' ? 'udp' : 'tcp',
    listen: Number(s.listen || s.port || 0),
    target: safeText(s.target || s.address, 500),
    note: safeText(s.note, 120),
  })).filter((s) => s.listen > 0 && s.listen < 65536 && s.target);
  const site = {
    id: old.id || '',
    name: safeText(old.name, 60),
    code: slug(old.code || old.name, 40),
    domain: domains.join(','),
    domains,
    root: safeText(old.root, 500),
    group: safeText(old.group, 60),
    note: safeText(old.note, 500),
    mode: safeText(old.mode, 30) || 'static',
    runtime: safeText(old.runtime, 40),
    template: safeText(old.template, 60),
    parentId: safeText(old.parentId, 40),
    reuseParentRoot: bool(old.reuseParentRoot, false),
    ports,
    sslId: safeText(old.sslId, 40),
    sslCertPath: safeText(old.sslCertPath, 500),
    sslKeyPath: safeText(old.sslKeyPath, 500),
    https: bool(old.https, false),
    listenV6: bool(old.listenV6, false),
    upstream: upstreamObj ? upstreamText(upstreamObj) : '',
    upstreamObj,
    proxyPath: safeText(old.proxyPath, 200) || '/',
    proxyWs: bool(old.proxyWs, false),
    load: {
      enabled: bool(old.load?.enabled, nodes.length > 1),
      method: ['round-robin', 'least_conn', 'ip_hash', 'hash', 'random'].includes(old.load?.method) ? old.load.method : 'round-robin',
      nodes,
    },
    streams,
    dirPolicy: safeText(old.dirPolicy, 20) || 'create',
    ftp: old.ftp && typeof old.ftp === 'object' ? {
      enabled: bool(old.ftp.enabled, false),
      username: safeText(old.ftp.username, 60),
      password: String(old.ftp.password || ''),
      dir: safeText(old.ftp.dir, 500),
      status: safeText(old.ftp.status, 30) || 'recorded',
    } : { enabled: false, username: '', password: '', dir: '', status: 'recorded' },
    database: old.database && typeof old.database === 'object' ? {
      enabled: bool(old.database.enabled, false),
      kind: safeText(old.database.kind, 20) || 'mysql',
      name: safeText(old.database.name, 40),
      port: Number(old.database.port || 0) || 0,
      id: safeText(old.database.id, 40),
      status: safeText(old.database.status, 30) || 'none',
    } : { enabled: false, kind: 'mysql', name: '', port: 0, id: '', status: 'none' },
    app: old.app && typeof old.app === 'object' ? {
      enabled: bool(old.app.enabled, false),
      id: safeText(old.app.id, 40),
      container: safeText(old.app.container, 60),
      image: safeText(old.app.image, 200),
      hostPort: Number(old.app.hostPort || 0) || 0,
      status: safeText(old.app.status, 30) || 'none',
      dir: safeText(old.app.dir, 500),
    } : { enabled: false, id: '', container: '', image: '', hostPort: 0, status: 'none', dir: '' },
    enabled: old.enabled !== false,
    createdAt: Number(old.createdAt) || Date.now(),
  };
  if (site.reuseParentRoot && site.parentId) {
    const parent = readList(ctx, 'ops.sites').find((s) => s.id === site.parentId);
    if (parent) site.root = parent.root;
  }
  if (site.https && site.sslId && !site.ports.some((p) => p.ssl)) {
    site.ports = site.ports.map((p) => ({ ...p, ssl: true }));
    if (!site.ports.some((p) => p.port === 443)) site.ports.push({ port: 443, ssl: true, ipv6: site.listenV6, note: 'HTTPS' });
  }
  if (site.listenV6) site.ports = site.ports.map((p) => ({ ...p, ipv6: true }));
  return site;
}

function hostnameLine(site) {
  return site.domains.length ? site.domains.join(' ') : (site.code ? `${site.code}.local` : '$host');
}

function sslPaths(site) {
  return site.sslCertPath && site.sslKeyPath ? { cert: site.sslCertPath, key: site.sslKeyPath } : null;
}

function upstreamBlock(site) {
  const nodes = site.load?.nodes || [];
  if (!nodes.length) return '';
  const name = `fnbox_${slug(site.code || site.name, 30) || 'site'}`;
  const policy = {
    'round-robin': '',
    least_conn: '    least_conn;',
    ip_hash: '    ip_hash;',
    hash: '    hash $request_uri consistent;',
    random: '    random two least_conn;',
  }[site.load?.method || 'round-robin'] || '';
  const lines = [`upstream ${name} {`];
  if (policy) lines.push(policy);
  for (const n of nodes) {
    let s = `    server ${n.address}`;
    if (n.weight !== 1) s += ` weight=${n.weight}`;
    if (n.maxFails > 0) s += ` max_fails=${n.maxFails}`;
    if (n.failTimeout > 0) s += ` fail_timeout=${n.failTimeout}s`;
    if (n.maxConns > 0) s += ` max_conns=${n.maxConns}`;
    lines.push(s + ';');
  }
  lines.push('}', '');
  return lines.join('\n');
}

function proxyLines(site) {
  const t = site.upstreamObj;
  const nodes = site.load?.nodes || [];
  if (!t && !nodes.length) return [];
  if (nodes.length) {
    const name = `fnbox_${slug(site.code || site.name, 30) || 'site'}`;
    return [
      `        proxy_pass http://${name};`,
      '        proxy_http_version 1.1;',
      '        proxy_set_header Host $host;',
      '        proxy_set_header X-Real-IP $remote_addr;',
      '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
      '        proxy_set_header X-Forwarded-Proto $scheme;',
      ...(site.proxyWs ? ['        proxy_set_header Upgrade $http_upgrade;', '        proxy_set_header Connection "upgrade";'] : []),
    ];
  }
  if (!t) return [];
  return [
    `        proxy_pass ${t.scheme}://${t.host}:${t.port}${t.path || ''};`,
    '        proxy_http_version 1.1;',
    '        proxy_set_header Host $host;',
    '        proxy_set_header X-Real-IP $remote_addr;',
    '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
    '        proxy_set_header X-Forwarded-Proto $scheme;',
    ...(site.proxyWs ? ['        proxy_set_header Upgrade $http_upgrade;', '        proxy_set_header Connection "upgrade";'] : []),
  ];
}

function siteConfig(site) {
  if (site.mode === 'forward' || (!site.ports.length && site.streams.length)) {
    return '# 四层转发配置在 stream.d 中；此文件不生成 HTTP server\n';
  }
  const lines = [
    '# 由 fnbox 站点工坊生成；请勿让多个面板同时改写同一文件',
    `# site: ${site.name}${site.code ? ` / ${site.code}` : ''}`,
    `# mode: ${site.mode}${site.parentId ? ` / parent: ${site.parentId}` : ''}`,
    upstreamBlock(site),
  ];
  const cert = sslPaths(site);
  const ports = site.ports.length ? site.ports : [{ port: 80, ssl: false, ipv6: false }];
  const has443 = ports.some((p) => p.ssl && p.port === 443) || (site.https && cert);
  for (const p of ports) {
    const ssl = !!p.ssl && !!cert && p.port !== 80;
    const isRedirect = site.https && cert && p.port === 80 && has443;
    const bind = `    listen ${p.port}${ssl ? ' ssl' : ''};`;
    const bind6 = p.ipv6 ? `    listen [::]:${p.port}${ssl ? ' ssl' : ''};` : '';
    lines.push('server {', bind, ...(bind6 ? [bind6] : []), `    server_name ${hostnameLine(site)};`);
    if (ssl) {
      lines.push(`    ssl_certificate ${JSON.stringify(cert.cert)};`, `    ssl_certificate_key ${JSON.stringify(cert.key)};`, '    ssl_protocols TLSv1.2 TLSv1.3;', '    ssl_session_cache shared:SSL:10m;', '    ssl_session_timeout 10m;');
    }
    if (isRedirect) {
      lines.push('    return 301 https://$host:443$request_uri;', '}', '');
      continue;
    }
    if (site.root) {
      lines.push(`    root ${JSON.stringify(site.root)};`, '    index index.html index.htm index.php;');
    }
    if (site.mode === 'proxy' || site.upstreamObj || (site.load?.nodes || []).length) {
      lines.push('', `    location ${site.proxyPath || '/'} {`);
      lines.push(...proxyLines(site));
      lines.push('    }');
    } else {
      lines.push('', '    location / {', '        try_files $uri $uri/ =404;', '    }');
    }
    if (site.mode === 'runtime' && site.runtime === 'php' && site.upstreamObj) {
      lines.push('', `    # PHP 运行环境建议：${site.runtime}；已选择上游 ${site.upstreamObj.host}:${site.upstreamObj.port}`);
    }
    lines.push('}', '');
  }
  return lines.join('\n');
}

function streamConfig(site) {
  if (!site.streams?.length) return '';
  const lines = ['# 由 fnbox 站点工坊生成的四层转发；只作用于 fnbox 自建 OpenResty', `# site: ${site.name}`];
  for (const s of site.streams) {
    lines.push('server {', `    listen ${s.listen} ${s.protocol === 'udp' ? 'udp' : 'tcp'};`, `    proxy_pass ${s.target};`, '}');
  }
  return lines.join('\n') + '\n';
}

function writeOpenrestyBase(ctx) {
  const dir = ensureDir(path.join(opsDir(ctx), 'openresty'));
  ensureDir(path.join(dir, 'conf.d'));
  ensureDir(path.join(dir, 'stream.d'));
  fs.writeFileSync(path.join(dir, 'nginx.conf'), [
    'worker_processes auto;',
    'events { worker_connections 1024; }',
    'http {',
    '    include mime.types;',
    '    default_type application/octet-stream;',
    '    sendfile on;',
    '    keepalive_timeout 65;',
    '    client_max_body_size 1024m;',
    '    include /etc/nginx/conf.d/*.conf;',
    '}',
    'stream {',
    '    include /etc/nginx/stream.d/*.conf;',
    '}',
    '',
  ].join('\n'));
}

function writeSite(ctx, site) {
  const t = openrestyTargets(ctx);
  if (!t.adopted) writeOpenrestyBase(ctx);
  const dir = ensureDir(t.confDir);
  const file = path.join(dir, `${slug(site.code || site.name, 40) || 'site'}.conf`);
  fs.writeFileSync(file, siteConfig(site));
  const sdir = t.streamDir ? ensureDir(t.streamDir) : '';
  const streamPath = sdir ? path.join(sdir, `${slug(site.code || site.name, 40) || 'site'}.stream.conf`) : '';
  const sc = sdir ? streamConfig(site) : '';
  if (sc && streamPath) fs.writeFileSync(streamPath, sc);
  else if (streamPath) try { fs.rmSync(streamPath, { force: true }); } catch {}
  return { configPath: file, file, streamPath: sc ? streamPath : '' };
}

function readOrNull(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

function restoreOrDelete(file, content) {
  if (!file) return;
  if (content === null) { try { fs.rmSync(file, { force: true }); } catch {} return; }
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, content);
}

async function openrestyRuntime(ctx) {
  const st = await openrestyStatus(ctx).catch(() => null);
  return { available: !!(st && (st.managed || st.adopted)), status: st };
}


async function dockerList() {
  try { return await dockercli.ps(true); } catch { return []; }
}

function managedOpenresty(containers) {
  return (containers || []).find((c) => c.name === OPENRESTY_NAME) || null;
}

function externalOpenresty(containers) {
  return (containers || []).filter((c) => c.name !== OPENRESTY_NAME && /openresty|nginx/i.test(c.image || ''));
}

async function reloadOpenresty(ctx) {
  const bin = which('docker');
  const a = adoptedOpenresty(ctx);
  const name = a?.name || OPENRESTY_NAME;
  if (!bin) return { ok: false, command: `docker exec ${name} openresty -s reload`, output: '未找到 docker' };
  for (const b of ['openresty', 'nginx']) {
    const t = await sh(bin, ['exec', name, b, '-t'], { timeout: 15000 });
    if (!t.ok) continue;
    const r = await sh(bin, ['exec', name, b, '-s', 'reload'], { timeout: 15000 });
    const out = (t.stdout + t.stderr + r.stdout + r.stderr).trim().slice(0, 500);
    return r.ok ? { ok: true, command: `docker exec ${name} ${b} -s reload`, adopted: !!a, output: out } : { ok: false, command: `docker exec ${name} ${b} -s reload`, output: out || 'reload 失败' };
  }
  return { ok: false, command: `docker exec ${name} nginx -t`, output: '配置校验失败或容器未运行' };
}

function certMeta(file) {
  return sh('openssl', ['x509', '-in', file, '-noout', '-subject', '-issuer', '-dates'], { timeout: 8000 }).then((r) => {
    if (!r.ok) return {};
    const text = (r.stdout + r.stderr).trim();
    return {
      text,
      subject: (text.match(/subject=([^\n]+)/) || [])[1]?.trim() || '',
      issuer: (text.match(/issuer=([^\n]+)/) || [])[1]?.trim() || '',
      notBefore: (text.match(/notBefore=([^\n]+)/) || [])[1]?.trim() || '',
      notAfter: (text.match(/notAfter=([^\n]+)/) || [])[1]?.trim() || '',
    };
  });
}

async function certList(ctx) {
  const certs = readList(ctx, 'ops.certs');
  const out = [];
  for (const c of certs) {
    const item = { ...c };
    if (c.certPath && fs.existsSync(c.certPath)) {
      const meta = await certMeta(c.certPath);
      item.subject = meta.subject || '';
      item.issuer = meta.issuer || '';
      item.notAfter = meta.notAfter || '';
    } else {
      item.missing = true;
    }
    out.push(item);
  }
  return out;
}

async function openrestyStatus(ctx) {
  const containers = await dockerList();
  const a = adoptedOpenresty(ctx);
  const managed = a ? null : managedOpenresty(containers);
  const adoptedLive = a ? containers.find((c) => c.name === a.name) : null;
  const t = openrestyTargets(ctx);
  return {
    managed: managed ? { name: managed.name, running: managed.running, state: managed.state, image: managed.image, ports: managed.ports } : null,
    adopted: a ? { ...a, running: !!adoptedLive?.running, state: adoptedLive?.state || 'missing', livePorts: adoptedLive?.ports || [] } : null,
    external: externalOpenresty(containers).filter((c) => !a || c.name !== a.name).map((c) => ({ name: c.name, image: c.image, running: c.running, state: c.state, ports: c.ports, writable: !!(openrestyMount ? true : true) })),
    confDir: t.confDir,
    streamDir: t.streamDir,
    mode: a ? 'adopted' : (managed ? 'managed' : 'none'),
  };
}

function dbKind(image) {
  const s = String(image || '').toLowerCase();
  if (/mariadb/.test(s)) return 'mariadb';
  if (/mysql/.test(s)) return 'mysql';
  if (/postgres/.test(s)) return 'postgres';
  if (/redis/.test(s)) return 'redis';
  if (/mongo/.test(s)) return 'mongo';
  return '';
}

function dbCompose(kind, name, image, port, password) {
  const t = DB_TEMPLATES[kind];
  if (!t) throw fail('不支持的数据库类型');
  const lines = [
    'services:',
    `  ${name}:`,
    `    image: ${image}`,
    `    container_name: ${name}`,
    '    restart: unless-stopped',
    '    ports:',
    `      - "${port}:${t.port}"`,
    '    volumes:',
    `      - "./data:${t.volume}"`,
  ];
  const env = t.env(password);
  if (env.length) {
    lines.push('    environment:');
    for (const e of env) lines.push(`      - ${JSON.stringify(e)}`);
  }
  if (kind === 'redis') lines.push(`    command: ${JSON.stringify(t.command(password))}`);
  return lines.join('\n') + '\n';
}

async function runCompose(dir, timeout = 180000) {
  const bin = which('docker');
  if (!bin) return { ok: false, output: '未找到 docker 命令' };
  const r = await sh(bin, ['compose', '-f', path.join(dir, 'docker-compose.yml'), 'up', '-d'], { timeout, cwd: dir });
  dockercli.invalidate();
  return { ok: r.ok, output: (r.stdout + r.stderr).trim().slice(-3000) };
}

async function createDatabaseRecord(ctx, body) {
  const kind = String(body.kind || '');
  const name = safeText(body.name, 40);
  const image = safeText(body.image, 200) || DB_TEMPLATES[kind]?.image || '';
  const port = Number(body.port || DB_TEMPLATES[kind]?.port || 0);
  const password = String(body.password || '') || crypto.randomBytes(12).toString('base64url');
  if (!DB_TEMPLATES[kind]) throw fail('不支持的数据库类型');
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(name)) throw fail('容器名需为 2-31 位小写字母/数字/短横线');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('端口无效');
  if (readList(ctx, 'ops.databases').some((d) => d.name === name || d.containerName === name)) throw fail('同名数据库已存在', 409);
  const dir = ensureDir(path.join(opsDir(ctx), 'databases', name));
  fs.writeFileSync(path.join(dir, 'docker-compose.yml'), dbCompose(kind, name, image, port, password));
  const record = { id: crypto.randomBytes(4).toString('hex'), name, kind, image, port, containerName: name, dir, password, managed: true, createdAt: Date.now() };
  const r = await runCompose(dir);
  if (!r.ok) throw fail(`数据库启动失败：${r.output}`, 502);
  const list = readList(ctx, 'ops.databases');
  list.unshift(record);
  saveList(ctx, 'ops.databases', list);
  ctx.audit('创建数据库', `${kind} ${name}`);
  return { record, output: r.output };
}

async function deploySiteApp(ctx, app) {
  if (!app?.enabled) return null;
  const image = safeText(app.image, 200);
  const name = safeText(app.container, 60);
  const port = Number(app.port || app.containerPort || 80);
  const hostPort = Number(app.hostPort || 0);
  const dataVolume = safeText(app.dataVolume, 500);
  const env = Array.isArray(app.env) ? app.env.map((e) => safeText(e, 300)).filter(Boolean).slice(0, 30) : [];
  if (!image || !/^[a-z0-9][a-z0-9._/-]*:[a-z0-9._-]+/i.test(image)) throw fail('新应用镜像格式不正确');
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(name)) throw fail('新应用容器名需为 2-31 位小写字母/数字/短横线');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('应用容器端口无效');
  if (!Number.isInteger(hostPort) || hostPort < 1 || hostPort > 65535) throw fail('应用宿主端口无效');
  const dir = ensureDir(path.join(opsDir(ctx), 'apps', name));
  ensureDir(path.join(dir, 'data'));
  const lines = [
    'services:', '  app:', `    image: ${image}`, `    container_name: ${name}`, '    restart: unless-stopped',
    '    ports:', `      - "${hostPort}:${port}"`,
  ];
  if (dataVolume) lines.push('    volumes:', `      - "./data:${dataVolume}"`);
  if (env.length) {
    lines.push('    environment:');
    for (const e of env) lines.push(`      - ${JSON.stringify(e)}`);
  }
  fs.writeFileSync(path.join(dir, 'docker-compose.yml'), lines.join('\n') + '\n');
  const r = await runCompose(dir);
  if (!r.ok) throw fail(`新应用启动失败：${r.output}`, 502);
  ctx.audit('部署站点应用', `${name} ${image}`);
  return { name, image, hostPort, port, dir, output: r.output };
}

function sourcePorts(container) {
  const known = {
    emby: 8096, jellyfin: 8096, plex: 32400, moviepilot: 3000, qbittorrent: 8080, transmission: 9091,
    jackett: 9117, flaresolverr: 8191, navidrome: 4533, audiobookshelf: 13378, calibre: 8080,
    halo: 8090, openlist: 5244, 'sun-panel': 3002, liziair: 8080,
  };
  const image = String(container.image || '').toLowerCase();
  let port = 0;
  const text = String(container.ports || '');
  const m = text.match(/(?:^|,)\s*(?:0\.0\.0\.0|127\.0\.0\.1|\[::\]|::)?:?(\d+)->(\d+)\/(tcp|udp)/);
  if (m) port = Number(m[2]);
  if (!port) {
    for (const [k, v] of Object.entries(known)) if (image.includes(k) || String(container.name || '').toLowerCase().includes(k)) port = v;
  }
  return port || 80;
}

function siteSources(containers) {
  const seen = new Map();
  for (const c of containers) {
    const port = sourcePorts(c);
    const key = `${c.name}:${port}`;
    if (seen.has(key)) continue;
    seen.set(key, {
      id: c.name,
      name: c.name,
      image: c.image,
      state: c.state,
      running: !!c.running,
      port,
      addresses: [`127.0.0.1:${port}`, `${c.name}:${port}`],
      project: c.project || '',
      composeFile: c.composeFile || '',
      app: /emby|jellyfin|moviepilot|qbittorrent|transmission|jackett|flaresolverr|navidrome|audiobookshelf|halo|openlist|sun-panel|liziair/i.test(`${c.image} ${c.name}`),
    });
  }
  return [...seen.values()];
}

function loadRuntimes() {
  return [
    ['php', 'PHP', ['-v'], /PHP\s+([\d.]+)/i],
    ['java', 'Java', ['-version'], /version\s+"?([\d._]+)/i],
    ['node', 'Node.js', ['-v'], /v([\d.]+)/],
    ['go', 'Go', ['version'], /go([\d.]+)/i],
    ['python3', 'Python', ['--version'], /Python\s+([\d.]+)/i],
    ['dotnet', '.NET', ['--version'], /([\d.]+)/],
  ].map(([cmd, name, args, re]) => ({
    cmd, name, args, re, installed: !!which(cmd), version: '', path: which(cmd) || '',
  }));
}


function scanTree(root, maxFiles = 3000) {
  const files = {};
  let count = 0;
  const walk = (dir) => {
    if (count >= maxFiles) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      if (count >= maxFiles) return;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === '.git' || ent.name === 'node_modules') continue;
        walk(p);
      } else if (ent.isFile()) {
        try {
          const st = fs.statSync(p);
          if (st.size > 8 * 1024 * 1024) continue;
          files[p] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
          count++;
        } catch {}
      }
    }
  };
  walk(root);
  return files;
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/ops/site-sources',
      handler: async (req, res) => {
        const containers = await dockerList();
        const sources = siteSources(containers);
        const runtimes = loadRuntimes().map((r) => ({ ...r, args: undefined, re: undefined }));
        ctx.json(res, { ok: true, sources, runtimes, apps: APP_CATALOG, presets: SITE_PRESETS, dockerAvailable: !!which('docker') });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/site-presets',
      handler: async (req, res) => ctx.json(res, { ok: true, presets: SITE_PRESETS, apps: APP_CATALOG, templates: readList(ctx, 'ops.templates') }),
    },
    {
      method: 'POST',
      path: '/api/ops/sites/mkdir',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const raw = safeText(body.path, 500);
        if (!raw) throw fail('请填写目录');
        const roots = ctx.roots();
        const ops = opsDir(ctx);
        let abs;
        try {
          abs = roots.length ? resolveInside(raw, roots) : toAbs(raw);
        } catch (e) {
          throw fail(e.message, 403);
        }
        if (!roots.length && abs !== ops && !abs.startsWith(ops + path.sep)) throw fail('尚未授权目录，不能创建该路径', 403);
        if (!abs.startsWith(ops + path.sep) && !roots.some((r) => abs === r || abs.startsWith(r + path.sep))) throw fail('目录不在授权范围', 403);
        ensureDir(abs);
        let writable = false;
        try { fs.accessSync(abs, fs.constants.W_OK); writable = true; } catch {}
        ctx.json(res, { ok: true, path: abs, writable, mode: 'created-or-existing' });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/sites/preview',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const site = normalizeSite(ctx, body);
        const warnings = [];
        if (site.mode === 'proxy' && !site.upstreamObj && !(site.load?.nodes || []).length) warnings.push('反向代理缺少代理目标，创建后不会转发。');
        if (site.mode === 'forward' && !site.streams.length) warnings.push('端口转发缺少监听端口或目标地址。');
        if (site.ports.some((p) => p.ssl) && !site.sslCertPath) warnings.push('端口启用了 SSL，但尚未选择证书。');
        if (site.listenV6) warnings.push('IPv6 监听需要容器也发布 IPv6 端口或使用 host 网络。');
        if (site.streams.length) warnings.push('四层转发需要 OpenResty 实例能绑定对应端口；当前容器端口映射可能未包含该端口。');
        ctx.json(res, { ok: true, site, config: siteConfig(site), streamConfig: streamConfig(site), warnings });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/sites',
      handler: async (req, res) => {
        const sites = readList(ctx, 'ops.sites').map((raw) => {
          const s = normalizeSite(ctx, raw);
          return { ...s, ...sitePaths(ctx, s) };
        });
        const openresty = await openrestyStatus(ctx);
        ctx.json(res, { ok: true, sites, openresty, groups: [...new Set(sites.map((s) => s.group).filter(Boolean))], sources: siteSources(await dockerList()) });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/sites',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const name = safeText(body.name, 60);
        const code = slug(body.code || name, 40);
        if (!name || !code) throw fail('站点名称和代号不能为空');
        if (readList(ctx, 'ops.sites').some((s) => s.name === name || slug(s.code || s.name) === code)) throw fail('同名站点或代号已存在', 409);
        const site = normalizeSite(ctx, { ...body, name, code, id: crypto.randomBytes(4).toString('hex'), createdAt: Date.now() });
        const domains = site.domains;
        if (!domains.length) domains.push(`${code}.local`);
        if (domains.some((d) => !/^[a-zA-Z0-9*._:-]+(,[a-zA-Z0-9*._:-]+)*$/.test(d))) throw fail('域名格式不正确');
        site.domain = domains.join(',');
        site.domains = domains;
        if (site.mode === 'forward' && !site.streams.length) throw fail('端口转发至少需要一个监听端口和目标地址');
        if (site.mode === 'forward' && adoptedOpenresty(ctx) && !adoptedOpenresty(ctx).streamDir) throw fail('当前接管的 OpenResty 未挂载 stream.d，无法写入四层转发；请解除接管或使用独立实例', 400, 'ENOTFOUND');
        if (site.mode === 'proxy' && !site.upstreamObj && !(site.load?.nodes || []).length) throw fail('反向代理需要填写代理地址，或添加负载均衡节点');
        if (site.mode === 'forward') site.ports = [];
        const cert = body.sslId ? readList(ctx, 'ops.certs').find((c) => c.id === String(body.sslId)) : null;
        if (body.sslId && !cert) throw fail('证书不存在', 404);
        if (site.ports.some((p) => p.ssl) && !cert) throw fail('端口启用了 SSL，但未找到证书');
        if (cert) {
          site.sslId = cert.id;
          site.sslCertPath = cert.certPath;
          site.sslKeyPath = cert.keyPath;
        }
        if (site.https && cert) {
          if (!site.ports.some((p) => p.port === 443)) site.ports.push({ port: 443, ssl: true, ipv6: site.listenV6, note: 'HTTPS' });
          site.ports = site.ports.map((p) => ({ ...p, ssl: p.port === 80 ? false : true }));
        }
        if (site.https && !cert) throw fail('一键启用 HTTPS 需要先选择证书');
        let parent = null;
        if (site.parentId) {
          parent = readList(ctx, 'ops.sites').find((s) => s.id === site.parentId);
          if (!parent) throw fail('父站点不存在', 404);
          if (site.reuseParentRoot) site.root = parent.root;
        }
        const rootRaw = safeText(body.root, 500);
        if (!site.root) site.root = path.join(opsDir(ctx), 'www', code);
        const roots = ctx.roots();
        if (rootRaw && roots.length) {
          try { site.root = resolveInside(rootRaw, roots); } catch (e) { throw fail(e.message, 403); }
        }
        if (!site.reuseParentRoot && site.dirPolicy !== 'none') {
          if (roots.length && !site.root.startsWith(opsDir(ctx)) && !roots.some((r) => site.root === r || site.root.startsWith(r + path.sep))) throw fail('网站目录不在授权范围', 403);
          ensureDir(site.root);
          if (site.mode === 'static') {
            const index = path.join(site.root, 'index.html');
            if (!fs.existsSync(index)) fs.writeFileSync(index, `<!doctype html><meta charset="utf-8"><title>${name}</title><h1>${name}</h1><p>由 fnbox 创建于 ${new Date().toISOString()}</p>\n`);
          }
        }
        if (body.app?.enabled) {
          const deployed = await deploySiteApp(ctx, { ...body.app, container: body.app.container || `fnbox-${code}`, hostPort: Number(body.app.hostPort || body.app.port) });
          site.app = { ...site.app, ...deployed, enabled: true, status: 'running' };
          site.upstreamObj = { scheme: 'http', host: '127.0.0.1', port: deployed.hostPort, path: site.proxyPath || '/' };
          site.upstream = upstreamText(site.upstreamObj);
        }
        if (body.ftp?.enabled) {
          const ftp = { ...site.ftp, enabled: true, status: 'recorded' };
          if (!/^[a-zA-Z0-9._-]{2,32}$/.test(ftp.username)) throw fail('FTP 用户名需为 2-32 位字母/数字/点/横线');
          const pwd = String(body.ftp.password || '');
          if (pwd && pwd.length < 6) throw fail('FTP 密码至少 6 位');
          ftp.password = pwd || crypto.randomBytes(8).toString('base64url').slice(0, 12);
          ftp.dir = ftp.dir || site.root;
          ftp.command = `需在已安装的 FTP 容器或主机 FTP 服务中创建账户：${ftp.username}，目录 ${ftp.dir}`;
          ftp.requires = 'fnbox 不自动安装 FTP 服务；如检测到 FTP 容器，可在对应容器中手动执行账户创建。';
          site.ftp = ftp;
        }
        if (body.database?.enabled) {
          try {
            const dbName = safeText(body.database.name, 40) || `fnbox-${code}-db`;
            const dbKind = body.database.kind || 'mysql';
            const db = await createDatabaseRecord(ctx, { kind: dbKind, name: dbName, port: Number(body.database.port || DB_TEMPLATES[dbKind]?.port || 3306), image: body.database.image, password: body.database.password });
            site.database = { enabled: true, kind: db.record.kind, name: db.record.name, port: db.record.port, id: db.record.id, status: 'running', password: db.record.password };
          } catch (e) {
            site.database = { ...site.database, enabled: true, status: 'failed', error: e.message };
          }
        }
        const paths = writeSite(ctx, site);
        const record = { ...site, ...paths };
        const list = readList(ctx, 'ops.sites');
        list.unshift(record);
        saveList(ctx, 'ops.sites', list);
        const reload = await reloadOpenresty(ctx).catch(() => null);
        ctx.audit('创建站点', `${name} ${site.mode} ${site.domain}`);
        ctx.json(res, { ok: true, site: record, reload, warnings: site.database.status === 'failed' ? [site.database.error] : [] });
      },
    },
    {
      method: 'PUT',
      path: '/api/ops/sites/:id',
      handler: async (req, res, p) => {
        const list = readList(ctx, 'ops.sites');
        const old = list.find((s) => s.id === p.id);
        if (!old) throw fail('站点不存在', 404);
        const body = await ctx.readJson(req);
        const site = normalizeSite(ctx, { ...old, ...body, id: old.id, code: old.code || slug(old.name), createdAt: old.createdAt });
        if (!site.name || !site.code) throw fail('站点名称和代号不能为空');
        const cert = body.sslId ? readList(ctx, 'ops.certs').find((c) => c.id === String(body.sslId)) : null;
        if (body.sslId && !cert) throw fail('证书不存在', 404);
        if (cert) { site.sslId = cert.id; site.sslCertPath = cert.certPath; site.sslKeyPath = cert.keyPath; }
        if (site.ports.some((x) => x.ssl) && !site.sslCertPath) throw fail('端口启用了 SSL，但未找到证书');
        if (site.mode === 'proxy' && !site.upstreamObj && !(site.load?.nodes || []).length) throw fail('反向代理需要代理地址');
        const paths = writeSite(ctx, site);
        const updated = { ...site, ...paths };
        const idx = list.findIndex((s) => s.id === old.id);
        list[idx] = updated;
        saveList(ctx, 'ops.sites', list);
        const reload = await reloadOpenresty(ctx).catch(() => null);
        ctx.audit('更新站点', `${site.name} ${site.mode}`);
        ctx.json(res, { ok: true, site: updated, reload });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/sites/health',
      handler: async (req, res) => {
        const raw = readList(ctx, 'ops.sites');
        const items = raw.map((x) => {
          const site = normalizeSite(ctx, x);
          const code = slug(site.code || site.name, 40) || 'site';
          const { configPath, streamPath } = sitePaths(ctx, site);
          const cert = (readList(ctx, 'ops.certs') || []).find((c) => c.id === site.sslId);
          const issues = [];
          if (!fs.existsSync(configPath)) issues.push('缺少 HTTP 配置');
          if (site.streams.length && !fs.existsSync(streamPath)) issues.push('缺少 stream 配置');
          if (site.ports.some((p) => p.ssl) && !cert) issues.push('端口声明 SSL 但没有证书');
          if (site.mode === 'proxy' && !site.upstreamObj && !(site.load?.nodes || []).length) issues.push('反向代理没有目标');
          if (site.mode === 'forward' && !site.streams.length) issues.push('四层转发没有规则');
          if (!site.enabled) issues.push('站点已停用');
          let days = null;
          if (cert?.notAfter) days = Math.floor((new Date(cert.notAfter).getTime() - Date.now()) / 86400000);
          return { id: site.id, name: site.name, code, mode: site.mode, domain: site.domain, enabled: site.enabled, ports: site.ports, cert: cert ? { name: cert.name, days } : null, config: fs.existsSync(configPath), stream: site.streams.length ? fs.existsSync(streamPath) : null, issues };
        });
        const summary = { total: items.length, healthy: items.filter((x) => !x.issues.length).length, warnings: items.filter((x) => x.issues.length).length };
        ctx.json(res, { ok: true, summary, items });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/report',
      handler: async (req, res) => {
        const sites = readList(ctx, 'ops.sites').map((x) => normalizeSite(ctx, x));
        const certs = readList(ctx, 'ops.certs');
        const dbs = readList(ctx, 'ops.databases');
        const groups = [...new Set(sites.map((s) => s.group).filter(Boolean))];
        const certExpiring = certs.filter((c) => c.notAfter && (new Date(c.notAfter).getTime() - Date.now()) < 30 * 86400000).length;
        ctx.json(res, { ok: true, report: {
          generatedAt: new Date().toISOString(),
          counts: { sites: sites.length, proxy: sites.filter((s) => s.mode === 'proxy').length, static: sites.filter((s) => s.mode === 'static').length, forward: sites.filter((s) => s.mode === 'forward').length, certs: certs.length, databases: dbs.length, templates: readList(ctx, 'ops.templates').length },
          certExpiring, groups,
          audit: ctx.auditList(12),
          openresty: await openrestyStatus(ctx),
          note: '报表为本地只读统计；资源同步请使用「备份同步」页的 rsync 任务。',
        } });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/sites/:id/apply/preview',
      handler: async (req, res, p) => {
        const list = readList(ctx, 'ops.sites');
        const raw = list.find((s) => s.id === p.id);
        if (!raw) throw fail('站点不存在', 404);
        const site = normalizeSite(ctx, raw);
        const paths = sitePaths(ctx, site);
        const config = siteConfig(site);
        const stream = paths.streamPath ? streamConfig(site) : '';
        const runtime = await openrestyRuntime(ctx);
        const warnings = [];
        if (!runtime.available) warnings.push('未发现可执行的 OpenResty 容器；当前只能预演，不能应用。');
        if (!paths.streamPath && site.streams.length) warnings.push('当前 OpenResty 未挂载 stream.d，四层转发不会生效。');
        const plan = createPlan({
          kind: 'ops.site.apply', target: site.id,
          hash: hashInput({ config, stream, code: site.code }),
          preview: { code: site.code, configPath: paths.configPath, streamPath: paths.streamPath, runtime: runtime.available, warnings },
          confirm: `APPLY ${slug(site.code || site.name, 40) || 'site'}`,
          label: `应用站点：${site.name}`,
          apply: { path: `/api/ops/sites/${encodeURIComponent(site.id)}/apply`, body: {} },
        });
        ctx.json(res, { ok: true, planId: plan.id, confirm: plan.confirm, runtime: runtime.available, warnings, site: site.name, code: site.code, config, streamConfig: stream, configPath: paths.configPath, streamPath: paths.streamPath, expiresAt: plan.expiresAt });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/sites/:id/apply',
      handler: async (req, res, p) => {
        const body = await ctx.readJson(req);
        const list = readList(ctx, 'ops.sites');
        const raw = list.find((s) => s.id === p.id);
        if (!raw) throw fail('站点不存在', 404);
        const site = normalizeSite(ctx, raw);
        const paths = sitePaths(ctx, site);
        const config = siteConfig(site);
        const stream = paths.streamPath ? streamConfig(site) : '';
        const runtime = await openrestyRuntime(ctx);
        if (!runtime.available) throw Object.assign(fail('未发现可执行的 OpenResty 容器，已拒绝应用；可先创建/接管 OpenResty，或继续使用站点预览。', 409, 'EOPENRESTY'), { planId: body.planId || '', runtime: false });
        consumePlan(String(body.planId || ''), {
          kind: 'ops.site.apply', target: site.id,
          hash: hashInput({ config, stream, code: site.code }),
          confirm: String(body.confirm || ''),
        });
        const oldConfig = readOrNull(paths.configPath);
        const oldStream = paths.streamPath ? readOrNull(paths.streamPath) : null;
        const backupDir = path.join(opsDir(ctx), 'backups', 'openresty', `${slug(site.code || site.name, 40) || 'site'}-${Date.now()}`);
        ensureDir(backupDir);
        const backup = [];
        if (oldConfig !== null) { const f = path.join(backupDir, 'site.conf'); fs.writeFileSync(f, oldConfig); backup.push(f); }
        if (paths.streamPath && oldStream !== null) { const f = path.join(backupDir, 'site.stream.conf'); fs.writeFileSync(f, oldStream); backup.push(f); }
        let written = null;
        let reload = null;
        try {
          written = writeSite(ctx, site);
          reload = await reloadOpenresty(ctx);
          if (!reload.ok) throw Object.assign(fail('OpenResty 校验/重载失败，已回滚配置', 500, 'ERELOAD'), { reload, backup });
        } catch (e) {
          restoreOrDelete(paths.configPath, oldConfig);
          if (paths.streamPath) restoreOrDelete(paths.streamPath, oldStream);
          try { await reloadOpenresty(ctx); } catch {}
          ctx.audit('站点配置应用失败并回滚', `${site.name} · ${e.message}`, { before: { config: oldConfig, stream: oldStream }, danger: true, backup });
          throw Object.assign(e, { rolledBack: true, backup });
        }
        const readback = {
          configPath: written.configPath,
          exists: fs.existsSync(written.configPath),
          bytes: fs.existsSync(written.configPath) ? fs.statSync(written.configPath).size : 0,
          streamPath: written.streamPath,
          streamExists: written.streamPath ? fs.existsSync(written.streamPath) : false,
        };
        ctx.audit('应用站点配置', `${site.name} · ${site.domain}`, { before: oldConfig, after: config, reload, backup, planId: body.planId, danger: true });
        ctx.json(res, { ok: true, applied: true, readback, reload, backup, planId: body.planId });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/sites/:id/:action',
      handler: async (req, res, p) => {
        const list = readList(ctx, 'ops.sites');
        const old = list.find((s) => s.id === p.id);
        if (!old) throw fail('站点不存在', 404);
        const site = normalizeSite(ctx, old);
        const action = p.action;
        if (!['start', 'stop', 'reload'].includes(action)) throw fail('不支持的操作');
        if (action === 'start') site.enabled = true;
        if (action === 'stop') site.enabled = false;
        if (action === 'reload') {
          writeSite(ctx, site);
          const r = await reloadOpenresty(ctx);
          ctx.store.set('ops.sites', list);
          ctx.audit('重载站点', site.name);
          ctx.json(res, { ok: true, site, reload: r });
          return;
        }
        old.enabled = site.enabled;
        ctx.store.set('ops.sites', list);
        ctx.audit('切换站点', `${action} ${site.name}`);
        ctx.json(res, { ok: true, site });
      },
    },
    {
      method: 'DELETE',
      path: '/api/ops/sites/:id',
      handler: async (req, res, p) => {
        const list = readList(ctx, 'ops.sites');
        const site = list.find((s) => s.id === p.id);
        if (!site) throw fail('站点不存在', 404);
        const code = slug(site.code || site.name, 40) || 'site';
        try { const pp = sitePaths(ctx, site); fs.rmSync(pp.configPath, { force: true }); if (pp.streamPath) fs.rmSync(pp.streamPath, { force: true }); } catch (e) { throw fail('删除站点配置失败：' + e.message, 500, 'EPARTIAL'); }
        ctx.store.set('ops.sites', list.filter((s) => s.id !== p.id));
        ctx.audit('删除站点', site.name);
        ctx.json(res, { ok: true, note: '只删除 fnbox 生成的配置；站点目录、应用容器和数据库不会自动删除。' });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/openresty/discover',
      handler: async (req, res) => {
        const containers = await dockerList();
        const out = [];
        for (const c of externalOpenresty(containers)) {
          let info = null;
          try { info = await dockercli.inspect(c.name); } catch {}
          const mount = info ? openrestyMount(info) : null;
          out.push({
            name: c.name, image: c.image, running: c.running, state: c.state, ports: c.ports,
            compose: info?.compose || null,
            mount: mount ? { hostRoot: mount.hostRoot, confDir: mount.confDir, streamDir: mount.streamDir, destination: mount.destination, readOnly: mount.readOnly } : null,
            adoptable: !!(mount && !mount.readOnly && c.running),
            reason: mount ? (mount.readOnly ? '配置目录只读挂载，无法接管写入' : '') : '未找到 conf.d 挂载，无法接管',
          });
        }
        ctx.json(res, { ok: true, data: { candidates: out, adopted: adoptedOpenresty(ctx) } });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/openresty/adopt',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const name = String(body.name || '').trim();
        if (!name) throw fail('必须指定 OpenResty 容器', 400, 'ENOTFOUND');
        if (String(body.confirm || '') !== `ADOPT ${name}`) throw fail('确认词必须是 ADOPT ' + name, 400, 'EPERM');
        if (name === OPENRESTY_NAME) throw fail('fnbox 自建实例无需接管', 400, 'EPERM');
        const current = adoptedOpenresty(ctx);
        if (current) throw fail('已接管 ' + current.name + '，请先解除接管', 409, 'EBUSY');
        const containers = await dockerList();
        const hit = containers.find((c) => c.name === name && /openresty|nginx/i.test(c.image || ''));
        if (!hit) throw fail('未找到可接管的 OpenResty 容器', 404, 'ENOTFOUND');
        if (!hit.running) throw fail('容器未运行，无法安全接管', 409, 'EBUSY');
        const info = await dockercli.inspect(name);
        const mount = openrestyMount(info);
        if (!mount) throw fail('未找到 OpenResty 配置目录挂载', 400, 'ENOTFOUND');
        if (mount.readOnly) throw fail('配置目录是只读挂载，无法接管', 403, 'EPERM');
        for (const dir of [mount.confDir, mount.streamDir].filter(Boolean)) {
          if (!fs.existsSync(dir)) throw fail('配置子目录不存在：' + dir, 404, 'ENOTFOUND');
          try { fs.accessSync(dir, fs.constants.W_OK); } catch { throw fail('配置目录不可写：' + dir, 403, 'EPERM'); }
        }
        const backup = ensureDir(path.join(opsDir(ctx), 'openresty', 'adopted', `${slug(name, 30)}-${Date.now()}`));
        fs.cpSync(mount.hostRoot, backup, { recursive: true, force: true });
        const rec = {
          name, image: hit.image, confHost: mount.hostRoot, confDir: mount.confDir, streamDir: mount.streamDir,
          destination: mount.destination, compose: info.compose || null, backup, adoptedAt: Date.now(),
        };
        const settings = ctx.store.get('settings') || {};
        settings.ops = { ...(settings.ops || {}), openrestyAdopted: rec };
        ctx.store.set('settings', settings);
        ctx.audit('接管 OpenResty', `${name} · ${mount.confDir}`, { before: { adopted: null }, after: { adopted: rec } });
        ctx.json(res, { ok: true, data: { adopted: rec, note: '只接管 OpenResty 容器配置；未停止、未重建、未操作 1Panel 面板。' } });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/openresty/detach',
      handler: async (req, res) => {
        const a = adoptedOpenresty(ctx);
        if (!a) throw fail('当前没有接管的 OpenResty', 404, 'ENOTFOUND');
        const settings = ctx.store.get('settings') || {};
        const next = { ...(settings.ops || {}) };
        delete next.openrestyAdopted;
        settings.ops = next;
        ctx.store.set('settings', settings);
        ctx.audit('解除接管 OpenResty', a.name, { before: { adopted: a }, after: { adopted: null } });
        ctx.json(res, { ok: true, data: { detached: true, name: a.name, note: '容器与配置保持现状，fnbox 不再写入。' } });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/openresty/create',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const port = Number(body.port || 8088);
        const httpsPort = Number(body.httpsPort || 8443);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('HTTP 端口无效');
        if (!Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535) throw fail('HTTPS 端口无效');
        if (httpsPort === port) throw fail('HTTP 与 HTTPS 端口不能相同');
        if (adoptedOpenresty(ctx)) throw fail('已接管外部 OpenResty，不能同时创建独立实例；请先解除接管', 409, 'EBUSY');
        const containers = await dockerList();
        if (managedOpenresty(containers)) throw fail('已存在 fnbox OpenResty 实例', 409, 'EBUSY');
        const dir = ensureDir(path.join(opsDir(ctx), 'openresty'));
        writeOpenrestyBase(ctx);
        ensureDir(path.join(dir, 'logs'));
        const compose = [
          'services:',
          '  openresty:',
          `    image: ${OPENRESTY_IMAGE}`,
          `    container_name: ${OPENRESTY_NAME}`,
          '    restart: unless-stopped',
          '    ports:',
          `      - "${port}:80"`,
          `      - "${httpsPort}:443"`,
          '    volumes:',
          '      - "./nginx.conf:/usr/local/openresty/nginx/conf/nginx.conf:ro"',
          '      - "./conf.d:/etc/nginx/conf.d:ro"',
          '      - "./stream.d:/etc/nginx/stream.d:ro"',
          '      - "./logs:/var/log/nginx"',
          '',
        ].join('\n');
        fs.writeFileSync(path.join(dir, 'docker-compose.yml'), compose);
        const r = await runCompose(dir);
        ctx.audit('创建 OpenResty', `http ${port}, https ${httpsPort}`);
        ctx.json(res, { ok: r.ok, port, httpsPort, note: '站点端口 80/443 分别映射到上述宿主端口；域名反代请指向上面的宿主端口。四层转发需要在 compose 中追加对应端口映射。', ...r });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/openresty/:action',
      handler: async (req, res, p) => {
        const action = p.action;
        if (!['start', 'stop', 'restart', 'reload'].includes(action)) throw fail('不支持的操作');
        const a = adoptedOpenresty(ctx);
        if (a) {
          if (action !== 'reload') throw fail('已接管的外部 OpenResty 不支持由 fnbox 启停，避免影响既有站点', 403, 'EPERM');
          const r = await reloadOpenresty(ctx);
          ctx.audit('重载接管 OpenResty', a.name, { before: null, after: { ok: r.ok } });
          ctx.json(res, { ok: true, adopted: true, ...r });
          return;
        }
        const containers = await dockerList();
        const managed = managedOpenresty(containers);
        if (!managed) throw fail('未找到 fnbox OpenResty；请先创建实例或接管外部 OpenResty', 403, 'ENOTFOUND');
        if (action === 'reload') {
          const r = await reloadOpenresty(ctx);
          ctx.audit('重载 OpenResty', '');
          ctx.json(res, { ok: true, ...r });
          return;
        }
        const r = await dockercli.action(OPENRESTY_NAME, action);
        ctx.audit('OpenResty 操作', action);
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/certs',
      handler: async (req, res) => {
        const certs = await certList(ctx);
        const sites = readList(ctx, 'ops.sites');
        ctx.json(res, { ok: true, certs: certs.map((c) => ({ ...c, usedBy: sites.filter((s) => s.sslId === c.id).map((s) => s.name) })) });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/certs/upload',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const name = safeText(body.name, 60);
        const cert = String(body.cert || '');
        const key = String(body.key || '');
        if (!name) throw fail('请填写证书名称');
        if (!/-----BEGIN CERTIFICATE-----/.test(cert) || !/PRIVATE KEY-----/.test(key)) throw fail('证书或私钥 PEM 格式不正确');
        if (cert.length > 128000 || key.length > 128000) throw fail('证书文件过大');
        const id = crypto.randomBytes(4).toString('hex');
        const dir = ensureDir(path.join(opsDir(ctx), 'certs', id));
        const certPath = path.join(dir, 'cert.pem');
        const keyPath = path.join(dir, 'key.pem');
        fs.writeFileSync(certPath, cert, { mode: 0o600 });
        fs.writeFileSync(keyPath, key, { mode: 0o600 });
        const meta = await certMeta(certPath);
        const item = { id, name, type: 'upload', certPath, keyPath, createdAt: Date.now(), ...meta };
        const list = readList(ctx, 'ops.certs');
        list.unshift(item);
        saveList(ctx, 'ops.certs', list);
        ctx.audit('上传证书', name);
        ctx.json(res, { ok: true, cert: item });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/certs/selfsigned',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const name = safeText(body.name, 60);
        const cn = safeText(body.cn, 120) || name;
        const days = Math.min(3650, Math.max(1, Number(body.days) || 365));
        if (!name || !/^[a-zA-Z0-9._:@-]+$/.test(cn)) throw fail('名称或 CN 格式不正确');
        if (!which('openssl')) throw fail('系统未安装 openssl，无法自签', 503);
        const id = crypto.randomBytes(4).toString('hex');
        const dir = ensureDir(path.join(opsDir(ctx), 'certs', id));
        const certPath = path.join(dir, 'cert.pem');
        const keyPath = path.join(dir, 'key.pem');
        const r = await sh('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', String(days), '-subj', `/CN=${cn}`], { timeout: 30000 });
        if (!r.ok) throw fail(`openssl 生成失败：${(r.stderr || r.stdout).trim()}`, 500);
        try { fs.chmodSync(keyPath, 0o600); } catch {}
        const meta = await certMeta(certPath);
        const item = { id, name, type: 'selfsigned', certPath, keyPath, createdAt: Date.now(), ...meta };
        const list = readList(ctx, 'ops.certs');
        list.unshift(item);
        saveList(ctx, 'ops.certs', list);
        ctx.audit('自签证书', name);
        ctx.json(res, { ok: true, cert: item });
      },
    },
    {
      method: 'DELETE',
      path: '/api/ops/certs/:id',
      handler: async (req, res, p) => {
        const sites = readList(ctx, 'ops.sites');
        if (sites.some((s) => s.sslId === p.id)) throw fail('证书正被站点使用，请先解除绑定', 409);
        const list = readList(ctx, 'ops.certs');
        const item = list.find((c) => c.id === p.id);
        if (!item) throw fail('证书不存在', 404);
        try { fs.rmSync(path.join(opsDir(ctx), 'certs', p.id), { recursive: true, force: true }); } catch {}
        saveList(ctx, 'ops.certs', list.filter((c) => c.id !== p.id));
        ctx.audit('删除证书', item.name);
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/acme',
      handler: async (req, res) => {
        const accounts = readList(ctx, 'ops.acme.accounts');
        const dns = readList(ctx, 'ops.acme.dns');
        const bin = which('acme.sh') || which('acme.sh') || '';
        ctx.json(res, { ok: true, accounts, dns, available: !!bin, bin });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/acme/account',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const type = String(body.type || 'account');
        const name = safeText(body.name, 60);
        if (!name) throw fail('请填写名称');
        const item = { id: crypto.randomBytes(4).toString('hex'), name, email: safeText(body.email, 120), provider: safeText(body.provider, 60), note: safeText(body.note, 300), at: Date.now() };
        const key = type === 'dns' ? 'ops.acme.dns' : 'ops.acme.accounts';
        const list = readList(ctx, key);
        list.unshift(item);
        saveList(ctx, key, list);
        ctx.audit('保存 ACME 账户', name);
        ctx.json(res, { ok: true, item });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/acme/issue',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const domain = safeText(body.domain, 200);
        const webroot = safeText(body.webroot, 500);
        if (!domain || !/^[a-z0-9.-]+$/i.test(domain)) throw fail('域名格式不正确');
        const bin = which('acme.sh');
        if (!bin) {
          ctx.json(res, { ok: false, available: false, command: `acme.sh --issue -d ${domain} --webroot ${webroot || '/path/to/webroot'}`, hint: '未安装 acme.sh；可先安装，或改用上传证书 / 自签证书。' });
          return;
        }
        const args = ['--issue', '-d', domain, '--webroot', webroot || path.join(opsDir(ctx), 'www', slug(domain))];
        const r = await sh(bin, args, { timeout: 120000 });
        ctx.audit('ACME 申请', domain);
        ctx.json(res, { ok: r.ok, output: (r.stdout + r.stderr).trim().slice(-3000), command: `acme.sh ${args.join(' ')}` });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/databases',
      handler: async (req, res) => {
        const containers = await dockerList();
        const detected = containers.filter((c) => dbKind(c.image)).map((c) => ({
          id: c.id, name: c.name, image: c.image, kind: dbKind(c.image), running: c.running, state: c.state, ports: c.ports, managed: false, external: true,
        }));
        const managed = readList(ctx, 'ops.databases').map((d) => {
          const hit = containers.find((c) => c.name === d.containerName);
          return { ...d, running: !!hit?.running, state: hit?.state || d.state || 'unknown', managed: true, external: false };
        });
        const remote = readList(ctx, 'ops.databases.remote');
        ctx.json(res, { ok: true, list: [...managed, ...detected], remote, templates: DB_TEMPLATES });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/databases',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const result = await createDatabaseRecord(ctx, body);
        ctx.json(res, { ok: true, database: result.record, output: result.output });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/databases/remote',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const host = safeText(body.host, 200);
        const port = Number(body.port || 0);
        if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw fail('主机或端口无效');
        const item = { id: crypto.randomBytes(4).toString('hex'), name: safeText(body.name, 60) || host, host, port, kind: safeText(body.kind, 30) || 'mysql', note: safeText(body.note, 300), at: Date.now() };
        const list = readList(ctx, 'ops.databases.remote');
        list.unshift(item);
        saveList(ctx, 'ops.databases.remote', list);
        ctx.audit('添加远程数据库', `${host}:${port}`);
        ctx.json(res, { ok: true, item, command: `docker run --rm -it mysql:8.4 mysql -h ${host} -P ${port} -u root -p` });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/databases/:id/:action',
      handler: async (req, res, p) => {
        const item = readList(ctx, 'ops.databases').find((d) => d.id === p.id);
        if (!item) throw fail('不是 fnbox 管理的数据库；外部数据库只读，避免误操作', 403);
        const action = p.action;
        if (!['start', 'stop', 'restart'].includes(action)) throw fail('不支持的操作');
        const r = await dockercli.action(item.containerName, action);
        ctx.audit('数据库操作', `${action} ${item.name}`);
        ctx.json(res, { ok: true, ...r });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/runtimes',
      handler: async (req, res) => {
        const defs = [
          ['php', 'PHP', ['-v'], /PHP\s+([\d.]+)/i],
          ['java', 'Java', ['-version'], /version\s+"?([\d._]+)/i],
          ['node', 'Node.js', ['-v'], /v([\d.]+)/],
          ['go', 'Go', ['version'], /go([\d.]+)/i],
          ['python3', 'Python', ['--version'], /Python\s+([\d.]+)/i],
          ['dotnet', '.NET', ['--version'], /([\d.]+)/],
        ];
        const out = await Promise.all(defs.map(async ([cmd, name, args, re]) => {
          const bin = which(cmd);
          if (!bin) return { cmd, name, installed: false, version: '', path: '' };
          const r = await sh(bin, args, { timeout: 8000 });
          const text = (r.stdout + r.stderr).trim();
          return { cmd, name, installed: r.ok, version: (text.match(re) || [])[1] || '', path: bin, output: text.slice(0, 200) };
        }));
        ctx.json(res, { ok: true, list: out, extensions: [
          { name: 'PHP 扩展模板', hint: 'pecl / docker-php-ext-install，具体扩展按项目需求选择' },
          { name: 'Node 扩展模板', hint: 'npm / pnpm / yarn 项目依赖，不全局安装运行时' },
          { name: 'Python 扩展模板', hint: 'venv + requirements.txt，避免污染系统 Python' },
          { name: 'Java 扩展模板', hint: 'JDK 版本与 heap 参数在项目级配置' },
        ] });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/templates',
      handler: async (req, res) => ctx.json(res, { ok: true, list: readList(ctx, 'ops.templates') }),
    },
    {
      method: 'POST',
      path: '/api/ops/templates',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const name = safeText(body.name, 60);
        const compose = String(body.compose || '').trim();
        if (!name) throw fail('请填写模板名称');
        if (!/^services:\s*$/m.test(compose)) throw fail('Compose 必须包含顶层 services:');
        if (compose.length > 200000) throw fail('Compose 过大');
        const id = crypto.randomBytes(4).toString('hex');
        const dir = ensureDir(path.join(opsDir(ctx), 'templates', id));
        fs.writeFileSync(path.join(dir, 'docker-compose.yml'), compose + '\n');
        const item = { id, name, desc: safeText(body.desc, 300), compose, dir, createdAt: Date.now() };
        const list = readList(ctx, 'ops.templates');
        list.unshift(item);
        saveList(ctx, 'ops.templates', list);
        ctx.audit('创建编排模板', name);
        ctx.json(res, { ok: true, template: item });
      },
    },
    {
      method: 'DELETE',
      path: '/api/ops/templates/:id',
      handler: async (req, res, p) => {
        const list = readList(ctx, 'ops.templates');
        const item = list.find((t) => t.id === p.id);
        if (!item) throw fail('模板不存在', 404);
        try { fs.rmSync(path.join(opsDir(ctx), 'templates', p.id), { recursive: true, force: true }); } catch {}
        saveList(ctx, 'ops.templates', list.filter((t) => t.id !== p.id));
        ctx.audit('删除编排模板', item.name);
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'GET',
      path: '/api/ops/security',
      handler: async (req, res) => {
        const sites = readList(ctx, 'ops.sites');
        const certs = readList(ctx, 'ops.certs');
        const integrity = ctx.store.get('ops.integrity') || { at: 0, files: {}, roots: [] };
        const waf = ctx.store.get('ops.waf') || { enabled: false, rules: [] };
        ctx.json(res, { ok: true, waf, integrity: { at: integrity.at, files: Object.keys(integrity.files || {}).length, roots: integrity.roots || [] }, audit: ctx.auditList(30), counts: { sites: sites.length, certs: certs.length } });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/security/waf',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const waf = { enabled: !!body.enabled, rules: Array.isArray(body.rules) ? body.rules.slice(0, 100).map((r) => safeText(r, 300)) : [] };
        ctx.store.set('ops.waf', waf);
        ctx.audit('更新 WAF 策略草稿', `${waf.enabled ? '启用' : '停用'} ${waf.rules.length} 条`);
        ctx.json(res, { ok: true, waf });
      },
    },
    {
      method: 'POST',
      path: '/api/ops/security/integrity/scan',
      handler: async (req, res) => {
        const roots = ctx.roots();
        if (!roots.length) throw fail('没有授权目录，无法扫描', 403);
        const files = {};
        let count = 0;
        for (const root of roots.slice(0, 8)) {
          const found = scanTree(root, Math.max(200, Math.floor(3000 / roots.length)));
          Object.assign(files, found);
          count += Object.keys(found).length;
        }
        const prev = ctx.store.get('ops.integrity') || { files: {} };
        const before = prev.files || {};
        const changed = [];
        for (const [file, hash] of Object.entries(files)) if (before[file] && before[file] !== hash) changed.push({ file, type: 'modified' });
        for (const file of Object.keys(before)) if (!files[file]) changed.push({ file, type: 'missing' });
        ctx.store.set('ops.integrity', { at: Date.now(), roots, files });
        ctx.audit('完整性扫描', `${count} files, ${changed.length} changes`);
        ctx.json(res, { ok: true, scanned: count, changed: changed.slice(0, 200), hasBaseline: Object.keys(before).length > 0 });
      },
    },
  ];
}
