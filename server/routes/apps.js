import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sh } from '../lib/util.js';
import * as dockercli from '../lib/dockercli.js';
import { validateImageRef } from '../lib/media.js';
import { runComposeJob } from '../lib/compose-job.js';
import { createPlan, consumePlan, hashInput } from '../lib/procedure.js';

const CATALOG_CACHE = { at: 0, data: [] };

function catalog(ctx) {
  if (Date.now() - CATALOG_CACHE.at > 60000 || !CATALOG_CACHE.data.length) {
    CATALOG_CACHE.data = ctx.catalog();
    CATALOG_CACHE.at = Date.now();
  }
  return CATALOG_CACHE.data;
}

function safeText(v, max = 500) {
  const s = String(v ?? '').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function normalizePorts(raw) {
  const out = [];
  for (const part of String(raw || '').split(',')) {
    const m = part.trim().match(/(?:([0-9.]+):)?([0-9]+)->([0-9]+)\/(tcp|udp)|(?:([0-9.]+):)?([0-9]+)\/(tcp|udp)/);
    if (!m) continue;
    const hostPort = Number(m[2] || m[6] || 0);
    const containerPort = Number(m[3] || m[6] || 0);
    const proto = m[4] || m[7] || 'tcp';
    if (hostPort) out.push({ hostPort, containerPort, proto });
  }
  return out;
}

export function composeFor(app, cfg, stackDir) {
  const name = cfg.containerName;
  const image = cfg.image;
  const port = cfg.port;
  const tz = cfg.timezone;
  const puid = cfg.puid;
  const pgid = cfg.pgid;
  const dataDir = cfg.dataDir || `${stackDir}/data`;
  const env = [...(app.env || []), `TZ=${tz}`, `PUID=${puid}`, `PGID=${pgid}`];
  for (const line of String(cfg.envText || '').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*=.*$/.test(t)) throw Object.assign(new Error(`环境变量格式不正确：${t.slice(0, 80)}`), { status: 400 });
    env.push(t);
  }
  const lines = [
    'services:',
    `  ${app.id}:`,
    `    image: ${image}`,
    `    container_name: ${name}`,
    '    restart: unless-stopped',
  ];
  if (cfg.networkMode === 'host') {
    lines.push('    network_mode: host');
  } else {
    lines.push('    ports:', `      - "${port}:${app.port}"`);
  }
  lines.push('    volumes:', `      - "${dataDir}:/config"`);
  lines.push('    environment:');
  for (const e of env) lines.push(`      - ${JSON.stringify(String(e))}`);
  if (app.extra && app.extra.length) {
    lines.push('    # 硬件直通（按需启用）');
    lines.push('    devices:');
    for (const e of app.extra) lines.push(`      - ${JSON.stringify(String(e).replace(/^- /, ''))}`);
  }
  return lines.join('\n') + '\n';
}

function discoveredFromDocker(list, host, localApps) {
  const groups = new Map();
  for (const c of list || []) {
    const key = c.project || c.name;
    if (!groups.has(key)) {
      groups.set(key, {
        id: 'docker:' + key,
        kind: c.project ? 'compose' : 'container',
        name: c.project || c.name,
        source: 'docker',
        running: false,
        status: '',
        containers: 0,
        ports: [],
        urls: [],
        composeFile: c.composeFile || '',
        workingDir: c.workingDir || '',
        appName: c.project || c.name,
        readOnly: false,
      });
    }
    const g = groups.get(key);
    g.containers += 1;
    g.running = g.running || !!c.running;
    g.status = g.status || c.status || c.state;
    const ports = normalizePorts(c.ports);
    for (const p of ports) {
      if (!g.ports.some((x) => x.hostPort === p.hostPort && x.containerPort === p.containerPort && x.proto === p.proto)) g.ports.push(p);
      if (p.hostPort && !g.urls.some((x) => x.port === p.hostPort)) {
        const proto = [443, 8443, 9443].includes(p.hostPort) ? 'https' : 'http';
        g.urls.push({ port: p.hostPort, url: `${proto}://${host}:${p.hostPort}/`, label: `${p.hostPort} → ${p.containerPort}/${p.proto}` });
      }
    }
  }
  const out = [...groups.values()].sort((a, b) => Number(b.running) - Number(a.running) || a.name.localeCompare(b.name));
  for (const a of localApps || []) {
    const port = Number(a.port || 0);
    const proto = String(a.protocol || '').toLowerCase() === 'https' || [443, 8443, 9443].includes(port) ? 'https' : 'http';
    const urlHost = a.host || host;
    out.push({
      id: 'fnos:' + (a.appName || a.name),
      kind: 'fnos',
      name: a.name,
      source: 'fnOS 应用',
      running: a.status === 'running' || a.status === '已安装',
      status: a.status || '',
      containers: 0,
      ports: port ? [{ hostPort: port, containerPort: port, proto }] : [],
      urls: port ? [{ port, url: `${proto}://${urlHost}:${port}/`, label: `${port} → ${port}/${proto}` }] : [],
      composeFile: '',
      workingDir: '',
      appName: a.appName || '',
      readOnly: true,
    });
  }
  return out;
}

function runDeploy(ctx, entry, action = 'up') {
  const file = path.join(entry.dir, 'docker-compose.yml');
  const done = (status, output) => {
    const list = ctx.store.get('deploy') || [];
    const item = list.find((d) => d.id === entry.id);
    if (item) {
      item.status = status;
      item.output = String(output || '').slice(-4000);
      item.at = Date.now();
      if (entry.lastJobId) { item.lastJobId = entry.lastJobId; item.lastJobAt = entry.lastJobAt; }
      ctx.store.set('deploy', list);
      try { ctx.events.publish('change', { scope: 'apps', status, at: Date.now() }); } catch {}
    }
  };
  return runComposeJob(ctx, { entry, file, cwd: entry.dir, action, onDone: done });
}

function localInstalledApps() {
  const list = [];
  const root = '/var/apps';
  try {
    for (const id of fs.readdirSync(root)) {
      try {
        const manifest = path.join(root, id, 'manifest');
        if (!fs.statSync(manifest).isFile()) continue;
        const text = fs.readFileSync(manifest, 'utf8');
        const value = (key) => {
          const m = text.match(new RegExp('^' + key + '\\s*=\\s*(.+)$', 'm'));
          return m ? m[1].trim().replace(/^"|"$/g, '') : '';
        };
        const appname = value('appname') || id;
        let name = value('display_name');
        if (!name || name.includes('${')) name = appname;
        const version = value('version');
        const platform = value('platform');
        // 只展示有桌面入口的应用，跳过 nodejs/python/trim 库等运行组件
        const desktop = value('desktop_uidir') || value('desktop_applaunchname');
        if (!name || !desktop) continue;
        list.push({
          name,
          appName: appname,
          type: 'app',
          status: '已安装',
          port: value('service_port') || '',
          protocol: '',
          host: '',
          version,
          platform,
          source: 'local',
        });
      } catch {}
    }
  } catch {}
  return list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
}


/**
 * 解析安装镜像来源。官方优先；社区/自定义镜像必须显式风险确认。
 * 返回 { imageSource, image, defaultImage, communityImage }，由路由继续做名称校验。
 */
export function resolveImageChoice(app, raw = {}, riskAck = false, topSource = '') {
  const rawSource = String(topSource || raw.imageSource || 'official').toLowerCase();
  const imageSource = ['community', 'custom'].includes(rawSource) ? rawSource : 'official';
  if (imageSource !== 'official' && !(riskAck === true || raw.riskAck === true)) {
    throw Object.assign(new Error('选择社区/自定义镜像前必须勾选风险确认'), { status: 403, code: 'EIMAGE_CONSENT' });
  }
  const defaultImage = app.defaultImage || app.image || '';
  const communityList = Array.isArray(app.communityImages) ? app.communityImages : [];
  const requestedImage = String(raw.image || '').trim();
  const first = communityList[0];
  const fallbackCommunity = first ? (String(first.name).includes(':') ? String(first.name) : `${first.name}:${first.tag}`) : '';
  if (imageSource === 'custom') {
    const check = validateImageRef(requestedImage);
    if (!check.ok) throw Object.assign(new Error(check.reason), { status: 415, code: 'EIMAGEINVALID' });
    return { imageSource: 'custom', image: requestedImage, defaultImage, communityImage: null, customNote: '自定义镜像：使用者自行确认来源、授权与供应链', digest: check.digest };
  }
  if (imageSource === 'community') {
    if (!communityList.length && !requestedImage) throw Object.assign(new Error('该模板没有社区镜像，请使用官方或自定义镜像'), { status: 400, code: 'EIMAGE_UNAVAILABLE' });
    const image = requestedImage || fallbackCommunity;
    const check = validateImageRef(image);
    if (!check.ok) throw Object.assign(new Error(check.reason), { status: 415, code: 'EIMAGEINVALID' });
    return { imageSource: 'community', image, defaultImage, communityImage: communityList[0] || null, customNote: requestedImage ? '自定义镜像：使用者自行确认来源、授权与供应链' : (communityList[0]?.note || '社区镜像'), digest: check.digest };
  }
  return { imageSource: 'official', image: defaultImage, defaultImage, communityImage: communityList[0] || null, customNote: '', digest: '' };
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/apps',
      handler: async (req, res) => {
        const localApps = localInstalledApps();
        let fnosData = localApps.length
          ? { available: true, source: 'local', apps: localApps, entries: [], reason: '本机 /var/apps 只读识别（未连接 fnOS 远程接口，运行状态与系统入口不可用）' }
          : { available: false, apps: [], entries: [], reason: '尚未连接 fnOS 原生接口（可在「设置 → fnOS 连接」中配置）' };
        const st = ctx.fnos.status();
        if (st.configured) {
          try {
            const data = await ctx.fnos.withClient(async (c) => {
              const apps = await c.appList().catch(() => ({ list: [] }));
              const entries = await c.entryList().catch(() => ({ list: [] }));
              return { apps, entries };
            });
            fnosData = {
              available: true,
              apps: (data.apps.list || []).map((a) => ({
                name: a.title,
                appName: a.appName,
                type: a.appType,
                status: a.status,
                port: a.uri?.port || '',
                protocol: a.uri?.protocol || '',
                host: a.uri?.host || '',
              })),
              entries: (data.entries.list || []).map((e) => ({
                name: e.title,
                appName: e.appName,
                type: e.appType,
                status: e.status,
                display: e.isDisplay,
              })),
              source: 'fnos',
            };
          } catch (e) {
            fnosData = localApps.length
              ? { available: true, source: 'local', apps: localApps, entries: [], reason: `fnOS 远程接口不可用：${e.message}；已显示本机已安装应用` }
              : { available: false, apps: [], entries: [], reason: `fnOS 远程接口不可用：${e.message}` };
          }
        }
        let docker = { available: false, list: [] };
        try {
          docker = { ...(await dockercli.summary()), list: await dockercli.ps(true) };
        } catch {}
        const host = String(req.headers.host || '').split(':')[0] || ctx.hostname();
        ctx.json(res, {
          ok: true,
          fnos: fnosData,
          docker,
          discovered: discoveredFromDocker(docker.list || [], host, localApps),
          catalog: catalog(ctx),
          deployed: ctx.store.get('deploy') || [],
          installPolicy: 'manual',
        });
      },
    },
    {
      method: 'GET',
      path: '/api/apps/catalog',
      handler: async (req, res) => ctx.json(res, { ok: true, catalog: catalog(ctx) }),
    },
    {
      method: 'POST',
      path: '/api/apps/deploy/preview',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const app = catalog(ctx).find((a) => a.id === body.id);
        if (!app) throw Object.assign(new Error('未知的应用'), { status: 404 });
        const checks = [];
        let bin = null;
        try { bin = await dockercli.dockerBin(); } catch {}
        checks.push({ id: 'docker', label: 'Docker 守护进程', ok: !!bin, detail: bin ? '可用' : '未检测到 docker，请先在「应用中心」安装 Docker' });
        const existing = (ctx.store.get('deploy') || []).filter((d) => d.appId === app.id && d.status !== 'failed');
        checks.push({ id: 'duplicate', label: '重复部署', ok: existing.length === 0, detail: existing.length ? '已有 ' + existing.length + ' 条部署记录，需先停止或移除' : '无重复部署' });
        const port = Number(body.port || app.port);
        let busy = false;
        if (Number.isInteger(port) && port > 0) {
          busy = await new Promise((resolve) => {
            import('node:net').then((net) => {
              const srv = net.createServer();
              srv.once('error', () => resolve(true));
              srv.once('listening', () => srv.close(() => resolve(false)));
              srv.listen(port, '127.0.0.1');
            });
          });
        }
        checks.push({ id: 'port', label: '宿主端口 ' + (port || '—'), ok: !busy, detail: busy ? '端口已被占用，请换一个端口' : '端口空闲' });
        const defaultImage = app.defaultImage || app.image || '';
        const image = safeText(body.image, 300) || defaultImage;
        const dataRaw = safeText(body.dataDir, 500);
        let dirOk = true, dirDetail = '留空使用 fnbox 私有目录';
        if (dataRaw) {
          const abs = dataRaw.startsWith('/') ? dataRaw : '/' + dataRaw;
          const roots = ctx.roots();
          dirOk = roots.some((r) => abs === r || abs.startsWith(r + '/'));
          dirDetail = dirOk ? '位于已授权目录' : '不在已授权飞牛目录内，请先在设置中授权';
        }
        checks.push({ id: 'dir', label: '数据目录', ok: dirOk, detail: dirDetail });
        checks.push({ id: 'image', label: '镜像', ok: !!image, detail: image || '缺少镜像地址' });
        const cfg = { port, dataDir: dataRaw, timezone: 'Asia/Shanghai', puid: '1000', pgid: '1000', image, containerName: `fnbox-${app.id}`, networkMode: 'bridge', envText: '' };
        let compose = '';
        try { compose = composeFor(app, cfg, path.join(ctx.dataDir, 'stacks', app.id)); } catch {}
        const hash = hashInput({ id: app.id, port, dataDir: dataRaw, image });
        const preview = { id: app.id, name: app.name, port, dataDir: dataRaw, image, checks: checks.map((c) => ({ id: c.id, label: c.label, ok: c.ok, detail: c.detail })) };
        const plan = createPlan({
          kind: 'apps.deploy', target: app.id, hash, preview, confirm: 'DEPLOY',
          label: `部署应用：${app.name} · 端口 ${port}`,
          apply: { path: '/api/apps/deploy', body: { id: app.id, ...cfg, dataDir: cfg.dataDir, riskAck: body.riskAck === true, imageSource: body.imageSource || 'official' } },
        });
        ctx.json(res, { ok: true, id: app.id, name: app.name, checks, canInstall: checks.every((c) => c.ok), planId: plan.id, hash, confirm: plan.confirm, expiresAt: plan.expiresAt, compose, recommended: { port, dataDir: dataRaw, image, defaultImage, communityImages: app.communityImages || [] } });
      },
    },
    {
      method: 'POST',
      path: '/api/apps/preflight',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const app = catalog(ctx).find((a) => a.id === body.id);
        if (!app) throw Object.assign(new Error('未知的应用'), { status: 404 });
        const checks = [];
        let bin = null;
        try { bin = await dockercli.dockerBin(); } catch {}
        checks.push({ id: 'docker', label: 'Docker 守护进程', ok: !!bin, detail: bin ? '可用' : '未检测到 docker，请先在「应用中心」安装 Docker' });
        const existing = (ctx.store.get('deploy') || []).filter((d) => d.appId === app.id && d.status !== 'failed');
        checks.push({ id: 'duplicate', label: '重复部署', ok: existing.length === 0, detail: existing.length ? '已有 ' + existing.length + ' 条部署记录，需先停止或移除' : '无重复部署' });
        const port = Number(body.port || app.port);
        let busy = false;
        if (Number.isInteger(port) && port > 0) {
          busy = await new Promise((resolve) => {
            import('node:net').then((net) => {
              const srv = net.createServer();
              srv.once('error', () => resolve(true));
              srv.once('listening', () => srv.close(() => resolve(false)));
              srv.listen(port, '127.0.0.1');
            });
          });
        }
        checks.push({ id: 'port', label: '宿主端口 ' + (port || '—'), ok: !busy, detail: busy ? '端口已被占用，请换一个端口' : '端口空闲' });
            const defaultImage = app.defaultImage || app.image || '';
        const communityImages = Array.isArray(app.communityImages) ? app.communityImages : [];
        const dataRaw = safeText(body.dataDir, 500);
        let dirOk = true, dirDetail = '留空使用 fnbox 私有目录';
        if (dataRaw) {
          const abs = dataRaw.startsWith('/') ? dataRaw : '/' + dataRaw;
          const roots = ctx.roots();
          dirOk = roots.some((r) => abs === r || abs.startsWith(r + '/'));
          dirDetail = dirOk ? '位于已授权目录' : '不在已授权飞牛目录内，请先在设置中授权';
        }
        checks.push({ id: 'dir', label: '数据目录', ok: dirOk, detail: dirDetail });
        checks.push({ id: 'image', label: '镜像', ok: !!String(body.image || defaultImage).trim(), detail: String(body.image || defaultImage).trim() || '缺少镜像地址' });
        const canInstall = checks.every((c) => c.ok);
        ctx.json(res, {
          ok: true, id: app.id, name: app.name, checks, canInstall,
          recommended: {
            port, dataDir: dataRaw, timezone: 'Asia/Shanghai', puid: '1000', pgid: '1000',
            image: defaultImage, defaultImage, communityImages, imagePolicy: app.imagePolicy || 'official-first',
          },
        });
      },
    },
    {
      method: 'POST',
      path: '/api/apps/image/verify',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const check = validateImageRef(body.image);
        if (!check.ok) { ctx.json(res, { ok: false, data: null, code: check.code, message: check.reason, fixHint: '填写完整 repository:tag 或 @sha256:…' }, 415); return; }
        const verified = await dockercli.manifestInspect(body.image);
        if (!verified.ok) { ctx.json(res, { ok: false, data: null, code: verified.code, message: verified.reason, fixHint: '确认镜像仓库可访问、镜像存在' }, 415); return; }
        ctx.json(res, { ok: true, data: { image: body.image, digest: verified.digest || check.digest || '', manifest: verified.raw || '' }, digest: verified.digest || '' });
      },
    },
    {
      method: 'POST',
      path: '/api/apps/deploy',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const app = catalog(ctx).find((a) => a.id === body.id);
        if (!app) throw Object.assign(new Error('未知的应用'), { status: 404 });
        const bin = await dockercli.dockerBin();
        if (!bin) throw Object.assign(new Error('Docker 不可用，无法部署容器应用'), { status: 503 });

        const raw = body.config && typeof body.config === 'object' ? body.config : body;
        const isHost = raw.networkMode === 'host';
        const port = Number(raw.port || app.port);
        // host 模式直接复用宿主网络，不映射端口；端口仅在 bridge 模式下必填及查占用。
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw Object.assign(new Error('端口无效'), { status: 400 });
        let busy = false;
        if (!isHost) {
          busy = await new Promise((resolve) => {
            import('node:net').then((net) => {
              const srv = net.createServer();
              srv.once('error', () => resolve(true));
              srv.once('listening', () => srv.close(() => resolve(false)));
              srv.listen(port, '127.0.0.1');
            });
          });
        }
        if (busy) throw Object.assign(new Error(`端口 ${port} 已被占用，请换一个端口`), { status: 409 });

        const stackDir = path.join(ctx.dataDir, 'stacks', app.id);
        const dataDirRaw = safeText(raw.dataDir, 500);
        let dataDir = '';
        if (dataDirRaw) {
          const abs = dataDirRaw.startsWith('/') ? dataDirRaw : '/' + dataDirRaw;
          const roots = ctx.roots();
          if (!roots.length) throw Object.assign(new Error('尚未授权任何飞牛目录，无法把数据目录放到外部路径；请留空使用 fnbox 私有目录，或先在设置中授权'), { status: 403 });
          if (!roots.some((r) => abs === r || abs.startsWith(r + '/'))) {
            throw Object.assign(new Error('数据目录必须位于已授权的飞牛目录内'), { status: 403 });
          }
          dataDir = abs;
        }
        const picked = resolveImageChoice(app, { ...raw, image: safeText(raw.image, 300) }, body.riskAck === true, body.imageSource);
        const imageSource = picked.imageSource;
        if (imageSource !== 'official') {
          const verified = await dockercli.manifestInspect(picked.image);
          if (!verified.ok) throw Object.assign(new Error('镜像预检失败：' + verified.reason), { status: 415, code: 'EIMAGEINVALID' });
        }
        const cfg = {
          port,
          dataDir,
          timezone: safeText(raw.timezone, 64) || 'Asia/Shanghai',
          puid: safeText(raw.puid, 16) || '1000',
          pgid: safeText(raw.pgid, 16) || '1000',
          image: picked.image,
          containerName: safeText(raw.containerName, 63) || `fnbox-${app.id}`,
          networkMode: raw.networkMode === 'host' ? 'host' : 'bridge',
          envText: safeText(raw.envText, 4000),
        };
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(cfg.containerName)) throw Object.assign(new Error('容器名称无效'), { status: 400 });
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:/@-]{0,299}$/.test(cfg.image)) throw Object.assign(new Error('镜像名称无效'), { status: 400 });
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(cfg.puid) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(cfg.pgid)) {
          if (!/^\d+$/.test(cfg.puid) || !/^\d+$/.test(cfg.pgid)) throw Object.assign(new Error('PUID/PGID 必须是数字'), { status: 400 });
        }
        if (body.planId) {
          consumePlan(body.planId, { kind: 'apps.deploy', target: app.id, hash: hashInput({ id: app.id, port, dataDir: dataDirRaw, image: picked.image }) });
        }
        fs.mkdirSync(path.join(stackDir, 'data'), { recursive: true });
        const compose = composeFor(app, cfg, stackDir);
        fs.writeFileSync(path.join(stackDir, 'docker-compose.yml'), compose);

        if (!cfg.image) throw Object.assign(new Error('缺少镜像地址'), { status: 400 });
        const entry = {
          id: crypto.randomBytes(4).toString('hex'),
          appId: app.id,
          name: app.name,
          port,
          dir: stackDir,
          compose,
          image: cfg.image,
          imageSource,
          imageDigest: picked.digest || '',
          customNote: picked.customNote || '',
          config: cfg,
          status: 'deploying',
          at: Date.now(),
          output: '',
        };
        const list = ctx.store.get('deploy') || [];
        const dup = list.find((d) => d.appId === app.id && d.status !== 'failed');
        if (dup) throw Object.assign(new Error(`${app.name} 已存在部署记录，请先在列表中停止或移除`), { status: 409 });
        list.unshift(entry);
        ctx.store.set('deploy', list);
        ctx.audit('部署应用', `${app.name} 端口 ${port} · ${cfg.image}（${imageSource === 'custom' ? '自定义' : imageSource === 'community' ? '社区' : '官方'}）`, { root: true, imageSource, image: cfg.image, customNote: picked.customNote || '' });
        runDeploy(ctx, entry, 'up');
        ctx.json(res, { ok: true, entry });
      },
    },
    {
      method: 'POST',
      path: '/api/apps/deploy/:id/:action',
      handler: async (req, res, p) => {
        const body = p.action === 'remove' ? await ctx.readJson(req) : {};
        if (p.action === 'remove' && String(body.confirm || '') !== 'REMOVE_APP') throw Object.assign(new Error('移除部署需要确认词 REMOVE_APP'), { status: 400, code: 'EPERM' });
        const list = ctx.store.get('deploy') || [];
        const entry = list.find((d) => d.id === p.id);
        if (!entry) throw Object.assign(new Error('部署记录不存在'), { status: 404 });
        if (p.action === 'remove') {
          entry.status = 'removing';
          ctx.store.set('deploy', list);
          runDeploy(ctx, entry, 'down');
          setTimeout(() => {
            const l2 = (ctx.store.get('deploy') || []).filter((d) => d.id !== entry.id);
            ctx.store.set('deploy', l2);
          }, 4000);
          ctx.json(res, { ok: true });
          return;
        }
        if (!['up', 'down', 'restart'].includes(p.action)) throw Object.assign(new Error('不支持的操作'), { status: 400 });
        entry.status = p.action === 'down' ? 'stopping' : 'deploying';
        ctx.store.set('deploy', list);
        runDeploy(ctx, entry, p.action === 'down' ? 'down' : p.action === 'restart' ? 'restart' : 'up');
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'GET',
      path: '/api/apps/:id/compose',
      handler: async (req, res, p) => {
        const list = ctx.store.get('deploy') || [];
        const entry = list.find((d) => d.id === p.id);
        if (!entry) throw Object.assign(new Error('部署记录不存在'), { status: 404 });
        ctx.json(res, { ok: true, compose: entry.compose, dir: entry.dir });
      },
    },
  ];
}
