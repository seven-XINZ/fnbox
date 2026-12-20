import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { docker, execContainer, createContainer, pullImage, removeContainer } from '../adapters/t3.js';
import { AppError } from '../core/errors.js';
import { audit, dataPath, readJson, writeJson } from '../core/store.js';

export type TemplateVar = { name: string; label: string; type: 'text'|'number'|'select'|'textarea'; defaultValue: string; options: string[]; required: boolean };
export type SiteTemplate = { id: string; name: string; type: string; summary: string; config: string; files?: Record<string,string>; vars?: TemplateVar[]; createdAt: string; updatedAt: string };
const TPL_FILE = () => dataPath('site-templates.json');

const BUILTIN_TEMPLATES: SiteTemplate[] = [
  { id: 'builtin-static', name: '静态网站', type: '静态', summary: '纯静态目录，开启 HTTPS 与常见缓存', config: `server {
    listen 8080;
    server_name example.com;
    root /www/sites/example.com/index;
    index index.html index.htm;
    location / { try_files $uri $uri/ /index.html; }
}`, createdAt: '内置', updatedAt: '内置' },
  { id: 'builtin-proxy', name: '反向代理', type: '反向代理', summary: '保留 Host、真实 IP 与 WebSocket', config: `server {
    listen 8080;
    server_name example.com;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}`, createdAt: '内置', updatedAt: '内置' },
  { id: 'builtin-php', name: 'PHP 站点', type: '运行环境', summary: 'PHP-FPM 站点骨架，含伪静态与上传大小', config: `server {
    listen 8080;
    server_name example.com;
    root /www/sites/example.com/index;
    index index.php index.html;
    client_max_body_size 64m;
    location ~ \\.php$ {
        include fastcgi_params;
        fastcgi_pass 127.0.0.1:9000;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
    }
}`, createdAt: '内置', updatedAt: '内置' },
];

export function listSiteTemplates(): SiteTemplate[] {
  const saved = readJson<SiteTemplate[]>(TPL_FILE(), []);
  return [...BUILTIN_TEMPLATES, ...saved.filter((x) => x && x.id && x.name && x.config)];
}

function detectVars(files: Record<string, string>, config: string): TemplateVar[] {
  const names = new Set<string>();
  for (const text of [config, ...Object.values(files)]) for (const m of String(text).matchAll(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g)) if (m[1]) names.add(m[1]);
  return [...names].map((name) => ({ name, label: name, type: 'text', defaultValue: '', options: [], required: false }));
}

function normalizeVars(input: unknown, files: Record<string, string>, config: string): TemplateVar[] {
  if (typeof input === 'string' && input.trim()) { try { return normalizeVars(JSON.parse(input), files, config); } catch { throw new AppError('FNBOX_BAD_REQUEST', '变量定义不是合法 JSON', '按变量定义表格式提交'); } }
  if (Array.isArray(input)) {
    const out: TemplateVar[] = [];
    for (const raw of input as Array<Record<string, unknown>>) {
      const name = String(raw.name ?? '').trim(); if (!/^[A-Za-z0-9_.-]{1,40}$/.test(name)) continue;
      const type = ['text','number','select','textarea'].includes(String(raw.type)) ? String(raw.type) as TemplateVar['type'] : 'text';
      out.push({ name, label: String(raw.label ?? name).slice(0, 40), type, defaultValue: String(raw.defaultValue ?? '').slice(0, 200), options: Array.isArray(raw.options) ? raw.options.map(String).slice(0, 30) : [], required: raw.required === true });
    }
    return out;
  }
  return detectVars(files, config);
}

function unzipTemplate(base64: string): Record<string, string> {
  const raw = base64.replace(/^data:[^,]*,/, '');
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length || buf.length > 8_000_000) throw new AppError('FNBOX_BAD_REQUEST', 'zip 为空或超过 8MB', '压缩包控制在 8MB 内');
  const dir = dataPath('template-unzip', `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const zip = path.join(dir, 'template.zip'); fs.writeFileSync(zip, buf);
  try {
    const r = spawnSync('unzip', ['-qq', '-o', zip, '-d', dir], { timeout: 15_000, encoding: 'utf8' });
    if (r.error || r.status !== 0) throw new AppError('FNBOX_CAPABILITY', `解压失败：${String(r.stderr || r.error?.message || '').slice(0, 200)}`, '确认容器/主机已安装 unzip，或改用单文件模板');
    const files: Record<string, string> = {};
    const walk = (base: string, rel: string): void => {
      for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
        const childRel = rel ? `${rel}/${ent.name}` : ent.name;
        if (ent.name === 'template.zip') continue;
        if (childRel.includes('..') || childRel.startsWith('/') || childRel.length > 160) throw new AppError('FNBOX_BAD_REQUEST', '压缩包路径不合法', '使用普通相对路径');
        if (ent.isDirectory()) { walk(path.join(base, ent.name), childRel); continue; }
        if (Object.keys(files).length >= 30) throw new AppError('FNBOX_BAD_REQUEST', '模板文件最多 30 个', '精简压缩包');
        const full = path.join(base, ent.name); const size = fs.statSync(full).size;
        if (size > 200_000) throw new AppError('FNBOX_BAD_REQUEST', `文件过大：${childRel}`, '单文件不超过 200KB');
        files[childRel] = fs.readFileSync(full, 'utf8');
      }
    };
    walk(dir, '');
    if (!Object.keys(files).length) throw new AppError('FNBOX_BAD_REQUEST', '压缩包为空', '加入配置或页面文件');
    return files;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export function saveSiteTemplate(input: { id?: string; name?: string; type?: string; summary?: string; config?: string; files?: Record<string,string>; vars?: unknown; zipBase64?: string }, actor: string, confirm?: string): SiteTemplate {
  if (confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '保存站点模板需要输入 APPLY 确认词', '在模板保存确认框中输入 APPLY 后重试');
  }
  const name = String(input.name ?? '').trim().slice(0, 40);
  if (!name) throw new AppError('FNBOX_BAD_REQUEST', '模板名称不能为空', '填写模板名称');
  let files: Record<string, string> = {};
  if (input.zipBase64) files = unzipTemplate(String(input.zipBase64));
  else if (input.files && typeof input.files === 'object') files = Object.fromEntries(Object.entries(input.files).slice(0, 30).map(([k, v]) => [k, String(v)]));
  let config = String(input.config ?? '').trim();
  if (!config && files) config = Object.entries(files).filter(([k]) => k.endsWith('.conf')).sort(([a], [b]) => a.localeCompare(b))[0]?.[1] ?? Object.values(files)[0] ?? '';
  if (!config || config.length > 200_000) throw new AppError('FNBOX_BAD_REQUEST', '配置不能为空或超过 200KB', '填写完整 server 配置或上传 zip');
  if (Object.values(files).some((v) => v.length > 200_000)) throw new AppError('FNBOX_BAD_REQUEST', '模板文件超过 200KB', '精简文件');
  const vars = normalizeVars(input.vars, files, config);
  const list = readJson<SiteTemplate[]>(TPL_FILE(), []);
  const id = String(input.id ?? '').trim() || `tpl-${Date.now().toString(36)}`;
  const now = new Date().toISOString();
  const idx = list.findIndex((x) => x.id === id);
  const item: SiteTemplate = { id, name, type: String(input.type ?? '自定义').slice(0, 20), summary: String(input.summary ?? '').slice(0, 200), config, files, vars, createdAt: idx >= 0 ? list[idx]!.createdAt : now, updatedAt: now };
  if (idx >= 0) list[idx] = item; else list.push(item);
  writeJson(TPL_FILE(), list.slice(-120));
  audit(actor, 'sites.template.save', name, { id, type: item.type, files: Object.keys(files).length, vars: vars.length });
  return item;
}

export function deleteSiteTemplate(id: string, actor: string, confirm?: string): { id: string; deleted: boolean } {
  if (confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '删除站点模板需要输入 APPLY 确认词', '在模板删除确认框中输入 APPLY 后重试');
  }
  if (String(id).startsWith('builtin-')) throw new AppError('FNBOX_FORBIDDEN', '内置模板不可删除', '可复制后保存为自定义模板');
  const list = readJson<SiteTemplate[]>(TPL_FILE(), []);
  const next = list.filter((x) => x.id !== id);
  writeJson(TPL_FILE(), next);
  audit(actor, 'sites.template.delete', id, {});
  return { id, deleted: next.length !== list.length };
}

const RUNTIMES: Array<{ kind: string; test: RegExp; image: string; cmd?: string[] }> = [
  { kind: 'PHP', test: /php|php-fpm/i, image: 'php:8.3-fpm-alpine' },
  { kind: 'Java', test: /java|jdk|jre|temurin|openjdk/i, image: 'eclipse-temurin:21-jre' },
  { kind: 'Node.js', test: /node|nodejs/i, image: 'node:22-alpine', cmd: ['sh', '-lc', 'sleep infinity'] },
  { kind: 'Go', test: /golang|\\bgo\\b|go[0-9]/i, image: 'golang:1.24-alpine', cmd: ['sh', '-lc', 'sleep infinity'] },
  { kind: 'Python', test: /python/i, image: 'python:3.12-slim', cmd: ['sh', '-lc', 'sleep infinity'] },
  { kind: '.NET', test: /dotnet|aspnet|mcr\\.microsoft/i, image: 'mcr.microsoft.com/dotnet/aspnet:8.0', cmd: ['sh', '-lc', 'sleep infinity'] },
];

export type RuntimeInfo = { id: string; name: string; kind: string; image: string; state: string; status: string; ports: string; created: string; command: string; dir?: string; source?: string; version?: string; note?: string };
export async function listRuntimes(): Promise<RuntimeInfo[]> {
  const cs = await docker.containers();
  return cs.map((c) => {
    const image = String(c.Image ?? '');
    const name = (Array.isArray(c.Names) ? String((c.Names as string[])[0] ?? '') : '').replace(/^\//, '');
    const label = String((c.Labels as Record<string, string> | undefined)?.['fnbox.runtime'] ?? '');
    const hit = RUNTIMES.find((r) => (label && r.kind.toLowerCase() === label.toLowerCase()) || r.test.test(`${image} ${name}`));
    if (!hit) return null;
    const ports = Array.isArray(c.Ports) ? (c.Ports as Array<Record<string, unknown>>).map((p) => `${p.PublicPort ?? '—'}→${p.PrivatePort ?? '—'}/${p.Type ?? 'tcp'}`).join('，') : '—';
    const mounts = Array.isArray(c.Mounts) ? (c.Mounts as Array<Record<string, unknown>>) : [];
    const dir = String(mounts.find((m) => m.Destination)?.Destination ?? '—');
    const labels = (c.Labels as Record<string, string> | undefined) ?? {};
    const source = labels['fnbox.source'] || (RUNTIMES.some((r) => r.image === image) ? '应用商店' : '本地');
    const version = image.includes(':') ? image.split(':').pop()!.replace(/-(fpm|alpine|slim)$/i, '') : 'latest';
    return { id: String(c.Id ?? ''), name, kind: hit.kind, image, state: String(c.State ?? ''), status: String(c.Status ?? ''), ports, created: c.Created ? new Date(Number(c.Created) * 1000).toISOString().slice(0, 16).replace('T', ' ') : '—', command: String(c.Command ?? ''), dir, source, version, note: labels['fnbox.note'] || '—' } as RuntimeInfo;
  }).filter((x): x is RuntimeInfo => Boolean(x));
}

function runtimeById(rows: RuntimeInfo[], id: string): RuntimeInfo {
  const row = rows.find((x) => x.id === id);
  if (!row) throw new AppError('FNBOX_NOT_FOUND', '运行环境不存在', '刷新运行环境列表后重试');
  return row;
}

export async function runtimeAction(action: string, id: string, actor: string, extra: { extension?: string; source?: string; confirm?: string } = {}): Promise<Record<string, unknown>> {
  const writeActions = new Set(['start', 'stop', 'restart', 'delete', 'ext', 'cache']);
  if (writeActions.has(action) && extra.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '运行环境写操作需要输入 APPLY 确认词', '在运行环境确认框中输入 APPLY 后重试');
  }
  const rows = await listRuntimes();
  const row = runtimeById(rows, id);
  if (action === 'start') await docker.start(row.id);
  else if (action === 'stop') await docker.stop(row.id);
  else if (action === 'restart') await docker.restart(row.id);
  else if (action === 'logs') return { action, name: row.name, ...(await docker.logs(row.id, 200)) };
  else if (action === 'delete') await removeContainer(row.id, true);
  else if (action === 'ext') {
    const ext = String(extra.extension ?? '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(ext)) throw new AppError('FNBOX_BAD_REQUEST', '扩展名不合法', '只填写扩展名，例如 redis 或 swoole');
    const src = String(extra.source ?? 'builtin') === 'pecl' ? 'pecl' : 'builtin';
    const probe = await execContainer(row.id, ['sh', '-lc', 'command -v php >/dev/null 2>&1 || { echo FNBOX_NOT_PHP; exit 3; }; php -v | head -1'], 10_000);
    if (probe.exitCode !== 0) throw new AppError('FNBOX_PRECONDITION', '该容器不是 PHP 环境', '仅 PHP 运行环境支持扩展安装');
    const script = src === 'pecl'
      ? `pecl install '${ext}' >/tmp/fnbox-ext-${ext}.log 2>&1 && docker-php-ext-enable '${ext}' >>/tmp/fnbox-ext-${ext}.log 2>&1 || { cat /tmp/fnbox-ext-${ext}.log; exit 4; }`
      : `docker-php-ext-install -j1 '${ext}' >/tmp/fnbox-ext-${ext}.log 2>&1 && docker-php-ext-enable '${ext}' >>/tmp/fnbox-ext-${ext}.log 2>&1 || { cat /tmp/fnbox-ext-${ext}.log; exit 4; }`;
    const r = await execContainer(row.id, ['sh', '-lc', script], 120_000);
    if (r.exitCode !== 0) throw new AppError('FNBOX_CAPABILITY', `扩展 ${ext} 安装失败（exit ${r.exitCode}）：${r.output.trim().slice(-500)}`, '确认镜像含 docker-php-ext-install / pecl 与编译依赖');
    audit(actor, 'sites.runtime.ext', row.name, { ext, source: src });
    return { action, name: row.name, extension: ext, source: src, output: r.output.trim().slice(-500) };
  }
  else if (action === 'cache') {
    const before = await execContainer(row.id, ['sh', '-lc', `du -sk /tmp 2>/dev/null | awk '{print $1}'`], 10_000);
    const clean = await execContainer(row.id, ['sh', '-lc', 'rm -rf /tmp/pear /tmp/pecl* /tmp/*.tgz /tmp/php* 2>/dev/null; true'], 20_000);
    if (clean.exitCode !== 0) throw new AppError('FNBOX_CAPABILITY', '清理构建缓存失败', '检查容器权限');
    const after = await execContainer(row.id, ['sh', '-lc', `du -sk /tmp 2>/dev/null | awk '{print $1}'`], 10_000);
    const freed = Math.max(0, Number(before.output.trim()) - Number(after.output.trim()));
    audit(actor, 'sites.runtime.cache', row.name, { freedKb: freed });
    return { action, name: row.name, freedKb: freed };
  }
  else throw new AppError('FNBOX_BAD_REQUEST', '未知运行环境动作', '使用 start/stop/restart/logs/delete/ext/cache');
  audit(actor, `sites.runtime.${action}`, row.name, { id: row.id.slice(0, 12) });
  return { action, name: row.name, state: action === 'stop' ? 'exited' : action === 'delete' ? 'deleted' : 'running' };
}

export async function createRuntime(input: { kind?: string; name?: string; image?: string; port?: number; containerPort?: number; env?: string; command?: string; memoryMb?: number; cpus?: number }, actor: string, confirm?: string): Promise<Record<string, unknown>> {
  if (confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '创建运行环境需要输入 APPLY 确认词', '在创建确认框中输入 APPLY 后重试');
  }
  const kind = String(input.kind ?? 'PHP');
  const preset = RUNTIMES.find((r) => r.kind.toLowerCase() === kind.toLowerCase());
  if (!preset) throw new AppError('FNBOX_BAD_REQUEST', '不支持的运行环境类型', 'PHP/Java/Node.js/Go/Python/.NET');
  const name = `fnbox-rt-${String(input.name ?? kind).toLowerCase().replace(/[^a-z0-9_.-]/g, '-').slice(0, 30)}-${Date.now().toString(36).slice(-4)}`;
  const image = String(input.image ?? '').trim() || preset.image;
  const tags = (await docker.images()).flatMap((x) => Array.isArray(x.RepoTags) ? x.RepoTags as string[] : []);
  if (!tags.includes(image)) await pullImage(image, 300_000);
  const env = String(input.env ?? '').split(/\n/).map((x) => x.trim()).filter((x) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(x));
  const port = Number(input.port ?? 0); const cp = Number(input.containerPort ?? 0);
  const host = port > 0 && cp > 0 ? { [`${cp}/tcp`]: [{ HostPort: String(port) }] } : undefined;
  const exposed = host ? { [`${cp}/tcp`]: {} } : undefined;
  const cmd = String(input.command ?? '').trim() ? String(input.command).trim().split(/\s+/) : preset.cmd;
  const created = await createContainer({
    Image, ...(cmd ? { Cmd: cmd } : {}), ...(env.length ? { Env: env } : {}),
    ...(exposed ? { ExposedPorts: exposed } : {}),
    Labels: { 'fnbox.runtime': kind, 'fnbox.owner': 'fnbox' },
    HostConfig: {
      ...(host ? { PortBindings: host } : {}), RestartPolicy: { Name: 'unless-stopped' },
      ...(Number(input.memoryMb) > 0 ? { Memory: Number(input.memoryMb) * 1024 * 1024 } : {}),
      ...(Number(input.cpus) > 0 ? { NanoCpus: Math.round(Number(input.cpus) * 1e9) } : {}),
    },
  }, name);
  await docker.start(created.Id);
  audit(actor, 'sites.runtime.create', name, { kind, image, port, cp });
  return { id: created.Id, name, kind, image, port: port || null };
}
