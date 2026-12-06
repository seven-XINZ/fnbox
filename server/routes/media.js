import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { start as startCommand } from '../lib/exec.js';
import * as dockercli from '../lib/dockercli.js';
import { candidates as pathCandidates, validateInstallPath, sameFs } from '../lib/pathcatalog.js';
import { libraryLock } from '../lib/mediaops.js';
import { ecosystemList } from '../lib/media-ecosystem.js';
import { isGuarded } from './files.js';
import {
  TEMPLATES,
  templateById,
  buildCompose,
  normalizeImage,
  rejectsImageName,
  resolveMediaImage,
  detectFromContainers,
  matchContainer,
  portOpen,
  request,
  trimSnapshot,
  embySnapshot,
  embyAddLibrary,
  embyScan,
  plexSnapshot,
  plexScan,
  basicSnapshot,
} from '../lib/media.js';

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function normUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) throw fail('请填写服务器地址');
  if (!/^http(s)?:\/\//i.test(u)) u = 'http://' + u;
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    throw fail('服务器地址格式不正确');
  }
  if (!/^https?:$/.test(parsed.protocol)) throw fail('只支持 http/https 地址');
  return parsed.toString().replace(/\/+$/, '');
}

function connFile(ctx) {
  return path.join(ctx.dataDir, 'media-connections.json');
}

function loadConnections(ctx) {
  try {
    return JSON.parse(fs.readFileSync(connFile(ctx), 'utf8')) || {};
  } catch {
    return {};
  }
}

function saveConnections(ctx, data) {
  const file = connFile(ctx);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
}

function mask(token) {
  if (!token) return '';
  return token.length <= 6 ? '••••' : '••••' + token.slice(-4);
}

function publicConn(conn) {
  if (!conn) return null;
  return {
    kind: conn.kind,
    url: conn.url,
    connected: true,
    at: conn.at,
    tokenHint: mask(conn.token),
    server: conn.snapshot?.server || {},
    libraries: conn.snapshot?.libraries || [],
    recent: conn.snapshot?.recent || [],
    user: conn.snapshot?.user || {},
    lastError: conn.lastError || '',
  };
}

function insideRoots(roots, p) {
  const abs = path.resolve(p);
  return roots.some((r) => {
    const root = path.resolve(r);
    return abs === root || abs.startsWith(root.replace(/\/+$/, '') + '/');
  });
}

function portFree(port) {
  return new Promise((resolve) => {
    import('node:net').then(({ createServer }) => {
      const srv = createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(port, '127.0.0.1');
    });
  });
}

function runDeploy(ctx, entry, action = 'up') {
  const file = path.join(entry.dir, 'docker-compose.yml');
  const update = (status, output) => {
    const list = ctx.store.get('deploy') || [];
    const item = list.find((d) => d.id === entry.id);
    if (item) {
      item.status = status;
      item.output = String(output || '').slice(-3000);
      item.at = Date.now();
      ctx.store.set('deploy', list);
    }
  };
  const args = ['compose', '-f', file, action, ...(action === 'up' ? ['-d', '--remove-orphans'] : [])];
  let child;
  try { child = startCommand('docker', args, { cwd: entry.dir, env: process.env }); }
  catch (e) { update('failed', e.message); return; }
  let out = '';
  child.stdout.on('data', (d) => (out += d.toString()));
  child.stderr.on('data', (d) => (out += d.toString()));
  child.on('error', (e) => update('failed', e.message));
  child.on('close', (code) => {
    dockercli.invalidate();
    update(code === 0 ? (action === 'down' ? 'stopped' : 'running') : 'failed', out || `exit ${code}`);
  });
}

function readTextFile(file, max = 200000) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > max) return '';
    return fs.readFileSync(file, 'utf8');
  } catch { return ''; }
}

function hostPortOf(info, fallback = 0) {
  const bind = (info.ports || []).find((p) => p.host);
  return bind ? Number(bind.host) || fallback : fallback;
}

async function identifyPort(kind, port) {
  try {
    const r = await request(`http://127.0.0.1:${port}/`, { timeout: 1500 });
    const hay = `${r.body || ''}`.slice(0, 4000) + JSON.stringify(r.headers || {});
    const re = {
      jellyfin: /jellyfin/i,
      emby: /emby/i,
      plex: /plex/i,
      navidrome: /navidrome/i,
      audiobookshelf: /audiobookshelf/i,
      calibre: /calibre/i,
      qbittorrent: /qBittorrent/i,
      transmission: /transmission/i,
      jackett: /jackett/i,
      flaresolverr: /flaresolverr/i,
      iyuu: /IYUU|iyuu/i,
      moviepilot: /MoviePilot|movie-pilot/i,
    }[kind];
    if (re && re.test(hay)) return true;
  } catch {}
  return false;
}

function deployKind(entry) {
  return String(entry.appId || '').startsWith('media.') ? entry.appId.slice(6) : null;
}

async function adoptEntry(ctx, hit) {
  const matched = matchContainer(hit);
  if (!matched) return null;
  const tpl = templateById(matched.kind);
  if (!tpl) return null;
  const existing = (ctx.store.get('deploy') || []).find((d) => deployKind(d) === tpl.id && d.status !== 'stopped');
  if (existing) return null;
  const info = await dockercli.inspect(hit.name);
  const mediaMount = (info.mounts || []).find((m) => m.destination === '/media');
  const downloadMount = (info.mounts || []).find((m) => m.destination === '/downloads');
  const configMount = (info.mounts || []).find((m) => ['/config', '/app/config'].includes(m.destination));
  const composePath = info.compose.file || '';
  const composeDir = composePath ? path.dirname(composePath) : '';
  const port = hostPortOf(info, tpl.defaultPort);
  const id = crypto.randomBytes(4).toString('hex');
  return {
    id,
    appId: `media.${tpl.id}`,
    name: tpl.name,
    port,
    dir: composeDir || (configMount?.source ? path.dirname(configMount.source) : ''),
    compose: composePath ? readTextFile(composePath) : '',
    composePath,
    status: info.running ? 'running' : 'stopped',
    at: Date.now(),
    output: '已接管现有容器（只读记录，未停止、未重建、未写入原 Compose）',
    source: 'adopt',
    adopted: true,
    autoAdopted: true,
    containerId: info.id,
    containerName: info.name,
    composeProject: info.compose.project || hit.project || '',
    mediaRoot: mediaMount?.source || downloadMount?.source || '',
    configRoot: configMount?.source || '',
    mounts: info.mounts,
    image: info.image,
    images: {},
    addons: [],
    group: tpl.group || 'media',
    docs: tpl.docs || tpl.website || '',
  };
}

async function overview(ctx) {
  const roots = ctx.roots();
  const connections = loadConnections(ctx);
  let deployments = (ctx.store.get('deploy') || []).filter((d) => deployKind(d));
  const services = [];

  let containers = [];
  let dockerAvailable = false;
  try {
    const bin = await dockercli.dockerBin();
    if (bin) {
      dockerAvailable = true;
      containers = await dockercli.ps(true);
    }
  } catch {}

  const dockerHits = detectFromContainers(containers);

  // 自动识别并纳入管理：只写入 FnBox 自己的接管记录，不停止、不重建、不改原 Compose。
  if (dockerHits.length) {
    let changed = false;
    for (const hit of dockerHits) {
      if (!matchContainer(hit)) continue;
      try {
        const entry = await adoptEntry(ctx, hit);
        if (entry) {
          const list = ctx.store.get('deploy') || [];
          list.unshift(entry);
          ctx.store.set('deploy', list);
          changed = true;
        }
      } catch {}
    }
    if (changed) deployments = (ctx.store.get('deploy') || []).filter((d) => deployKind(d));
  }

  const detected = await Promise.all(
    TEMPLATES.map(async (tpl) => {
      const dep = deployments.find((d) => deployKind(d) === tpl.id && d.status !== 'stopped');
      const hit = dockerHits.find((h) => h.kind === tpl.id);
      let port = hit?.port || (dep ? dep.port : 0);
      let installed = !!hit || !!dep;
      let running = !!hit?.running || (dep ? dep.status === 'running' : false);
      let source = dep?.adopted ? 'adopt' : hit ? 'docker' : dep ? 'deploy' : '';

      if (!installed) {
        // Docker 不可用或不是容器安装时，探测常见端口并识别响应
        const candidates = [...new Set([tpl.defaultPort, tpl.containerPort].filter(Boolean))];
        const found = (
          await Promise.all(
            candidates.map(async (p) => ((await portOpen(p)) && (await identifyPort(tpl.id, p)) ? p : 0))
          )
        ).find(Boolean);
        if (found) {
          port = found;
          installed = true;
          running = true;
          source = 'port';
        }
      }

      const conn = connections[tpl.id];
      const customImages = dep?.images || {};
      return {
        kind: tpl.id,
        name: tpl.name,
        category: tpl.category,
        group: tpl.group || 'media',
        license: tpl.license,
        official: !!tpl.official,
        community: !!tpl.community,
        warning: tpl.warning || '',
        docs: tpl.docs || tpl.website || '',
        stack: !!tpl.stack,
        canConnect: (tpl.api || 'none') !== 'none',
        installed,
        running,
        source: source || 'none',
        port,
        url: port ? `http://<NAS>:${port}` : '',
        version: '',
        deployId: dep?.id || '',
        deployStatus: dep?.status || '',
        adopted: !!dep?.adopted,
        canAdopt: !!hit && !dep,
        containerId: hit?.container?.id || dep?.containerId || '',
        containerName: hit?.container?.name || dep?.containerName || '',
        composeProject: hit?.container?.project || dep?.composeProject || '',
        image: dep?.image || hit?.container?.image || tpl.image,
        customImages,
        addons: dep?.addons || [],
        customImage: Object.keys(customImages).length > 0 || !!((dep?.image || hit?.container?.image) && (dep?.image || hit?.container?.image) !== tpl.image),
        imageSource: dep?.imageSource || 'official',
        communityNote: dep?.communityNote || '',
        imageDigest: dep?.imageDigest || '',
        officialImage: tpl.officialImage || tpl.image,
        communityImages: tpl.communityImages || [],
        canCreateLibrary: ['jellyfin', 'emby'].includes(tpl.id),
        canConnect: (tpl.api || 'none') !== 'none',
        connected: !!conn,
        connection: publicConn(conn),
      };
    })
  );

  services.push(...detected);

  // 飞牛原生影视
  let trim = { kind: 'trim', name: '飞牛影视', category: '影音服务器', group: 'media', canConnect: true, installed: false, running: false, source: 'native', port: 8005, url: 'http://<NAS>:5666/v', version: '', connected: !!connections.trim, connection: publicConn(connections.trim) };
  try {
    if (fs.existsSync('/var/run/trim_media.sock')) {
      trim.installed = true;
      trim.running = true;
    }
  } catch {}
  const st = ctx.fnos.status();
  if (st.configured) {
    try {
      const data = await ctx.fnos.withClient(async (c) => c.appList());
      const list = data?.list || [];
      const app = list.find((a) => /trim|影视/i.test(`${a.appName || ''} ${a.title || ''}`));
      if (app) {
        trim.installed = true;
        trim.running = `${app.status || ''}`.toLowerCase() === 'running' || !!app.uri?.port;
        trim.version = app.version || app.ver || '';
        trim.port = app.uri?.port || trim.port;
        if (app.uri?.port) trim.url = `http://<NAS>:${app.uri.port}/v`;
      }
    } catch (e) {
      if (!trim.installed) trim.lastError = e.message;
    }
  }
  services.push(trim);

  return {
    ok: true,
    dockerAvailable,
    dri: fs.existsSync('/dev/dri'),
    roots,
    host: ctx.hostname(),
    services,
    ecosystem: ecosystemList(),
    templates: TEMPLATES.map((t) => ({
      id: t.id,
      name: t.name,
      vendor: t.vendor,
      image: t.image,
      port: t.defaultPort,
      category: t.category,
      group: t.group || 'media',
      license: t.license,
      desc: t.desc,
      website: t.website,
      docs: t.docs || t.website || '',
      libs: t.libs || [],
      dirs: t.dirs || [],
      hardware: t.hardware,
      api: t.api || 'none',
      tokenHelp: t.tokenHelp || '',
      guide: t.guide || [],
      components: t.components || [],
      stack: !!t.stack,
      fixedPort: !!t.fixedPort,
      official: !!t.official,
      community: !!t.community,
      officialImage: t.officialImage || t.image,
      communityImages: t.communityImages || [],
      imagePolicy: t.imagePolicy || 'official-first',
      warning: t.warning || '',
    })),
    deployments,
    stats: {
      detected: services.filter((s) => s.installed).length,
      running: services.filter((s) => s.running).length,
      installed: services.filter((s) => ['deploy', 'docker', 'adopt'].includes(s.source)).length,
      adopted: services.filter((s) => s.adopted).length,
      connected: services.filter((s) => s.connected).length,
    },
  };
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/media/overview',
      handler: async (req, res) => {
        try {
          ctx.json(res, await overview(ctx));
        } catch (e) {
          ctx.json(res, { ok: false, error: e.message });
        }
      },
    },
    {
      method: 'POST',
      path: '/api/media/adopt',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const idOrName = String(body.id || body.name || '').trim();
        if (!idOrName) throw fail('请提供容器 ID 或名称');
        const list = await dockercli.ps(true);
        const hit = list.find((c) => c.id === idOrName || c.name === idOrName);
        if (!hit) throw fail('容器不存在', 404);
        if (!matchContainer(hit)) throw fail('不是已识别的媒体容器；可先在 Docker 页查看详情', 400);
        const entry = await adoptEntry(ctx, hit);
        if (!entry) throw fail('该媒体容器已有部署或接管记录', 409);
        const store = ctx.store.get('deploy') || [];
        store.unshift(entry);
        ctx.store.set('deploy', store);
        ctx.audit('接管媒体容器', `${entry.containerName} ${entry.image}`);
        ctx.json(res, { ok: true, entry, readOnly: true });
      },
    },
    {
      method: 'GET',
      path: '/api/media/templates',
      handler: async (req, res) => ctx.json(res, { ok: true, templates: TEMPLATES, roots: ctx.roots() }),
    },
    {
      method: 'POST',
      path: '/api/media/install',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const tpl = templateById(String(body.kind || ''));
        if (!tpl) throw fail('未知的组件');
        if (!tpl.official && !tpl.allowInstall) throw fail('只允许安装官方版本');
        const rootMode = process.getuid?.() === 0;
        const roots = ctx.roots();
        const config = body.config && typeof body.config === 'object' ? body.config : body;
        if (!rootMode && !roots.length) throw fail('没有授权目录，请先在「设置 → 存储授权」添加目录');

        // 目录：支持 roots / mediaRoots 多选，libRoots 把 Movies / TV / Music 分别挂到不同目录。
        const requested = Array.isArray(config.roots) && config.roots.length
          ? config.roots
          : Array.isArray(config.mediaRoots) && config.mediaRoots.length
            ? config.mediaRoots
            : [config.mediaRoot || ''];
        let rootList = requested.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 8);
        if (!rootList.length) {
          const cand = await pathCandidates(ctx, tpl.id);
          rootList = cand.defaultPaths || [];
        }
        if (!rootList.length) throw fail('没有可用的安装目录候选', 404);
        const checked = [];
        for (const p of rootList) {
          const v = validateInstallPath(p, roots, { rootMode, isGuarded, allowGuarded: false });
          if (!v.ok) throw fail(v.reason, /系统保护|授权范围/.test(v.reason) ? 403 : 400);
          checked.push(v);
        }
        const mediaRoots = [...new Set(checked.map((x) => x.path))];
        const mediaRoot = mediaRoots[0];
        const libRoots = {};
        const dirRoots = {};
        const libRootMap = config.libRoots && typeof config.libRoots === 'object' ? config.libRoots : {};
        for (const [type, val] of Object.entries(libRootMap)) {
          if (!val) continue;
          const v = validateInstallPath(val, roots, { rootMode, isGuarded, allowGuarded: false });
          if (!v.ok) throw fail(`媒体库目录不可用：${v.reason}`, 400);
          libRoots[type] = v.path;
        }
        const dirRootMap = config.dirRoots && typeof config.dirRoots === 'object' ? config.dirRoots : {};
        for (const [dir, val] of Object.entries(dirRootMap)) {
          if (!val) continue;
          const v = validateInstallPath(val, roots, { rootMode, isGuarded, allowGuarded: false });
          if (!v.ok) throw fail(`目录不可用：${v.reason}`, 400);
          dirRoots[dir] = v.path;
        }
        const downloadsRoot = dirRoots.Downloads || mediaRoot;
        let crossFsWarning = '';
        for (const r of new Set([...mediaRoots, ...Object.values(libRoots), ...Object.values(dirRoots)])) {
          if (r !== downloadsRoot && !sameFs(r, downloadsRoot)) {
            crossFsWarning = 'qB/MP 硬链接失效，将走跨盘复制';
            break;
          }
        }

        // 镜像来源：官方优先；社区与自定义必须显式勾选免责，服务端强校验。
        const imageSourceRaw = String(config.imageSource || body.imageSource || 'official');
        const riskAck = !!(config.riskAck || body.riskAck);
        const rawImage = String(config.image || body.image || '');
        if (rejectsImageName(rawImage)) throw fail('镜像名包含换行或控制字符，已拒绝', 400);
        for (const [k, v] of Object.entries(config.images && typeof config.images === 'object' ? config.images : {})) {
          if (rejectsImageName(v)) throw fail(`镜像 ${k} 包含换行或控制字符，已拒绝`, 400);
        }
        const custom = normalizeImage(rawImage);
        const isCustom = !!custom && custom !== tpl.officialImage && custom !== tpl.image;
        const imageSource = imageSourceRaw === 'custom' ? 'custom' : (imageSourceRaw === 'community' || isCustom ? 'community' : 'official');
        const resolved = resolveMediaImage(tpl, {
          imageSource,
          image: custom,
          communityImage: config.communityImage || body.communityImage || '',
        });
        if (!resolved.ok) throw Object.assign(fail(resolved.reason, resolved.code === 'EIMAGEINVALID' ? 415 : 400), { code: resolved.code });
        if (imageSource !== 'official' && !riskAck) {
          throw Object.assign(fail('社区/自定义镜像必须勾选「我已了解风险，自行承担后果」', 403), { code: 'EIMAGE_CONSENT' });
        }
        const image = tpl.id === 'mpstack' ? '' : resolved.image;
        const ADDON_KEYS = new Set(['beautify', 'danmaku']);
        const addons = (Array.isArray(body.addons) ? body.addons : [])
          .map((x) => String(x))
          .filter((x) => ADDON_KEYS.has(x));
        let images = {};
        if (tpl.id === 'mpstack') {
          const allowed = ['mp', ...(tpl.components || []).map((c) => c.id)];
          const src = body.images && typeof body.images === 'object' ? body.images : {};
          for (const key of allowed) {
            const v = normalizeImage(src[key]);
            if (v) images[key] = v;
          }
          images.mp = images.mp || resolved.image;
        } else if (image) {
          images = { primary: image };
        }

        const bin = await dockercli.dockerBin();
        if (!bin) throw fail('Docker 不可用，无法安装媒体服务器（可在应用中心安装 Docker 或使用 fnOS 原生影视）', 503);

        const port = Number(tpl.fixedPort ? tpl.defaultPort : body.port || tpl.defaultPort);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('端口无效');
        if (!(await portFree(port))) throw fail(`端口 ${port} 已被占用`, 409);

        let components = [];
        if (tpl.id === 'mpstack') {
          const allowed = (tpl.components || []).map((c) => c.id);
          components = (Array.isArray(body.components) ? body.components : tpl.components.filter((c) => c.default).map((c) => c.id))
            .map(String)
            .filter((id) => allowed.includes(id));
          if (components.includes('jackett') && !components.includes('flare')) components.push('flare');
          if (!(await portFree(3001))) throw fail('MoviePilot API 端口 3001 已被占用', 409);
          if (components.includes('qb') && !(await portFree(6881))) throw fail('qBittorrent BT 端口 6881 已被占用', 409);
          if (components.includes('emby')) {
            if (!(await portFree(8096))) throw fail('Emby 端口 8096 已被占用', 409);
            if (!(await portFree(8920))) throw fail('Emby HTTPS 端口 8920 已被占用', 409);
          }
          if (components.includes('qb') && !(await portFree(18080))) throw fail('qBittorrent Web 端口 18080 已被占用', 409);
          if (components.includes('jackett') && !(await portFree(9117))) throw fail('Jackett 端口 9117 已被占用', 409);
          if (components.includes('flare') && !(await portFree(8191))) throw fail('FlareSolverr 端口 8191 已被占用', 409);
          if (components.includes('subfinder') && !(await portFree(19040))) throw fail('SubFinder 端口 19040 已被占用', 409);
        }

        const libs = Array.isArray(body.libs) ? body.libs.map(String) : tpl.libs.map((l) => l.type);
        const valid = tpl.libs.filter((l) => libs.includes(l.type));
        if (tpl.libs.length && !valid.length) throw fail('至少选择一个媒体库类型');
        const libTypes = valid.map((l) => l.type);
        for (const l of valid) {
          fs.mkdirSync(path.join(libRoots[l.type] || mediaRoot, l.dir), { recursive: true });
        }
        for (const d of tpl.dirs || []) {
          if (d) fs.mkdirSync(path.join(dirRoots[d] || mediaRoot, d), { recursive: true });
        }
        if (tpl.id === 'moviepilot' && !(await portFree(port + 1))) throw fail(`MoviePilot API 端口 ${port + 1} 已被占用`, 409);
        if (tpl.id === 'qbittorrent' && !(await portFree(6881))) throw fail('qBittorrent BT 端口 6881 已被占用', 409);
        if (tpl.id === 'transmission' && !(await portFree(51413))) throw fail('Transmission BT 端口 51413 已被占用', 409);

        const hardware = !!body.hardware;
        if (hardware && !tpl.hardware) throw fail(`${tpl.name} 不支持硬件转码直通`);
        if (hardware && !fs.existsSync('/dev/dri')) throw fail('未检测到 /dev/dri，无法启用硬件转码');

        const exist = (ctx.store.get('deploy') || []).find((d) => deployKind(d) === tpl.id && d.status !== 'stopped');
        if (exist) throw fail(`${tpl.name} 已有部署记录，请先在列表中停止或移除`, 409);

        const id = crypto.randomBytes(4).toString('hex');
        const dir = path.join(ctx.dataDir, 'media', `${tpl.id}-${id}`);
        const configRoot = path.join(dir, 'config');
        fs.mkdirSync(configRoot, { recursive: true });
        const subs = tpl.id === 'mpstack'
          ? ['moviepilot', 'emby', 'qbittorrent', 'jackett', 'blackhole', 'flaresolverr', 'subfinder', 'core']
          : ['config', 'core', 'data', 'iyuu', 'watch'];
        for (const sub of subs) fs.mkdirSync(path.join(configRoot, sub), { recursive: true });
        const compose = buildCompose(tpl, {
          mediaRoot,
          configRoot,
          libRoots,
          dirRoots,
          libTypes,
          port,
          timezone: String(body.timezone || 'Asia/Shanghai').slice(0, 40),
          puid: Number(body.puid) || 1000,
          pgid: Number(body.pgid) || 1000,
          hardware,
          plexClaim: String(body.plexClaim || '').slice(0, 200),
          username: String(body.username || '').slice(0, 80),
          password: String(body.password || '').slice(0, 120),
          components,
          image,
          images,
        });
        const file = path.join(dir, 'docker-compose.yml');
        fs.writeFileSync(file, compose);

        const entry = {
          id,
          appId: `media.${tpl.id}`,
          name: tpl.name,
          port,
          dir,
          compose,
          status: 'deploying',
          at: Date.now(),
          output: '',
          source: 'media',
          mediaRoot,
          mediaRoots,
          libRoots,
          dirRoots,
          libs: libTypes,
          imageSource,
          communityNote: resolved.communityNote || '',
          imageLicense: resolved.license || '',
          imageRisk: resolved.risk || '',
          imageDigest: resolved.digest || '',
          riskAck: imageSource === 'official' ? false : riskAck,
          components,
          image: image || images.mp || tpl.image,
          images,
          addons: (tpl.id === 'emby' || (tpl.id === 'mpstack' && components.includes('emby')) ? [...new Set(addons)] : []),
          group: tpl.group || 'media',
          docs: tpl.docs || tpl.website || '',
        };
        const list = ctx.store.get('deploy') || [];
        list.unshift(entry);
        ctx.store.set('deploy', list);
        // 记忆该模板的目录选择，下次打开回填；随 settings/export 一起迁移。
        const settings = ctx.store.get('settings') || {};
        settings.paths = settings.paths || { byTemplate: {} };
        settings.paths.byTemplate = settings.paths.byTemplate || {};
        settings.paths.byTemplate[tpl.id] = mediaRoots;
        ctx.store.set('settings', settings);
        ctx.audit('安装媒体服务器', `${tpl.name} 端口 ${port} · ${imageSource} · ${resolved.image} · ${mediaRoots.join(':')}`, {
          uid: process.getuid?.() ?? null,
          root: rootMode,
          imageSource,
          image: resolved.image,
          communityNote: resolved.communityNote || '',
          roots: mediaRoots,
        });
        runDeploy(ctx, entry, 'up');
        const imageNotice = imageSource !== 'official'
          ? '安装任务已启动；社区/自定义镜像：FnBox 不背书第三方授权与供应链，请自行确认来源和兼容性'
          : crossFsWarning ? '安装任务已启动；' + crossFsWarning
            : '';
        ctx.json(res, { ok: true, entry, compose, imageNotice, crossFsWarning, imageSource });
      },
    },
    {
      method: 'GET',
      path: '/api/media/deploy',
      handler: async (req, res) => {
        const list = (ctx.store.get('deploy') || []).filter((d) => deployKind(d));
        ctx.json(res, { ok: true, list });
      },
    },
    {
      method: 'POST',
      path: '/api/media/stack-check',
      handler: async (req, res) => {
        const dep = (ctx.store.get('deploy') || []).find((d) => deployKind(d) === 'mpstack' && d.status !== 'stopped');
        if (!dep) throw fail('尚未部署 MoviePilot V3 全栈', 404);
        const comps = Array.isArray(dep.components) && dep.components.length ? dep.components : ['emby', 'qb', 'jackett', 'flare'];
        const targets = [{ id: 'mp', name: 'MoviePilot Web', port: 3000, path: '/' }, { id: 'mp-api', name: 'MoviePilot API', port: 3001, path: '/api/v1/system/status' }];
        if (comps.includes('emby')) targets.push({ id: 'emby', name: '官方 Emby', port: 8096, path: '/system/info/public' });
        if (comps.includes('qb')) targets.push({ id: 'qb', name: 'qBittorrent', port: 18080, path: '/' });
        if (comps.includes('jackett')) targets.push({ id: 'jackett', name: 'Jackett', port: 9117, path: '/UI/Dashboard' });
        if (comps.includes('flare')) targets.push({ id: 'flare', name: 'FlareSolverr', port: 8191, path: '/' });
        if (comps.includes('subfinder')) targets.push({ id: 'subfinder', name: 'SubFinder Pro', port: 19040, path: '/' });
        const results = await Promise.all(
          targets.map(async (t) => {
            const started = Date.now();
            try {
              const r = await request(`http://127.0.0.1:${t.port}${t.path}`, { timeout: 3500 });
              return { ...t, ok: r.status > 0 && r.status < 500, http: r.status, ms: Date.now() - started };
            } catch (e) {
              return { ...t, ok: false, http: 0, ms: Date.now() - started, error: e.message };
            }
          })
        );
        const okCount = results.filter((r) => r.ok).length;
        ctx.json(res, { ok: true, results, summary: { ok: okCount, fail: results.length - okCount, total: results.length }, dir: dep.dir });
      },
    },
    {
      method: 'POST',
      path: '/api/media/deploy/:id/compose',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const list = ctx.store.get('deploy') || [];
        const dep = list.find((d) => d.id === String(body.id || req.params.id || ''));
        if (!dep) throw fail('部署记录不存在', 404);
        if (dep.adopted) throw fail('已接管的现有容器为只读记录；请使用迁移计划，避免重建原容器', 403);
        const compose = String(body.compose || '').trim();
        if (!compose) throw fail('Compose 不能为空');
        if (compose.length > 200000) throw fail('Compose 过大（上限 200KB）');
        if (!/^services:\s*$/m.test(compose)) throw fail('Compose 必须包含顶层 services:');
        fs.mkdirSync(dep.dir, { recursive: true });
        fs.writeFileSync(path.join(dep.dir, 'docker-compose.yml'), compose + '\n');
        dep.compose = compose;
        const firstImage = compose.match(/^\s*image:\s*([^\s#]+)/m);
        if (firstImage) {
          if (dep.appId === 'media.mpstack') dep.images = { ...(dep.images || {}), mp: firstImage[1] };
          else dep.image = firstImage[1];
        }
        dep.at = Date.now();
        dep.composeEditedAt = Date.now();
        ctx.store.set('deploy', list);
        ctx.audit('修改部署 Compose', dep.name);
        if (body.redeploy) {
          dep.status = 'deploying';
          dep.output = '';
          ctx.store.set('deploy', list);
          runDeploy(ctx, dep, 'up');
        }
        ctx.json(res, { ok: true, entry: dep, redeploy: !!body.redeploy });
      },
    },
    {
      method: 'POST',
      path: '/api/media/deploy/:id/:action',
      handler: async (req, res, p) => {
        const list = ctx.store.get('deploy') || [];
        const entry = list.find((d) => d.id === p.id && deployKind(d));
        if (!entry) throw fail('部署记录不存在', 404);
        if (entry.adopted) throw fail('已接管的现有容器为只读记录；请在原 Compose / 1Panel 中操作，或使用迁移计划', 403);
        const action = p.action;
        if (!['up', 'down', 'restart', 'remove'].includes(action)) throw fail('不支持的操作');
        if (action === 'remove') {
          entry.status = 'removing';
          ctx.store.set('deploy', list);
          runDeploy(ctx, entry, 'down');
          setTimeout(() => {
            ctx.store.set('deploy', (ctx.store.get('deploy') || []).filter((d) => d.id !== entry.id));
          }, 4000);
          ctx.json(res, { ok: true });
          return;
        }
        entry.status = action === 'down' ? 'stopping' : 'deploying';
        ctx.store.set('deploy', list);
        runDeploy(ctx, entry, action === 'down' ? 'down' : action === 'restart' ? 'restart' : 'up');
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'POST',
      path: '/api/media/connect',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const kind = String(body.kind || '');
        if (![...TEMPLATES.map((t) => t.id), 'trim'].includes(kind)) throw fail('未知的媒体服务');
        const url = kind === 'trim' ? normUrl(body.url || 'http://127.0.0.1:5666') : normUrl(body.url);
        const token = String(body.token || '').trim();
        if (kind === 'trim' && !token) throw fail('请填写影视 token（Cookie Trim-MC-token）');
        if (['jellyfin', 'emby', 'plex'].includes(kind) && !token) throw fail('请填写 API 密钥 / Token');

        let snapshot;
        if (kind === 'trim') snapshot = await trimSnapshot(url, token);
        else if (kind === 'jellyfin' || kind === 'emby') snapshot = await embySnapshot(url, kind, token);
        else if (kind === 'plex') snapshot = await plexSnapshot(url, token);
        else if (kind === 'audiobookshelf') {
          const r = await request(`${url}/api/libraries`, { headers: { Authorization: `Bearer ${token}` } });
          if (r.status >= 300) throw fail(`连接 Audiobookshelf 失败（HTTP ${r.status}）`);
          const j = JSON.parse(r.body || '{}');
          snapshot = {
            server: { name: 'Audiobookshelf', version: '', platform: '' },
            libraries: (j.libraries || []).map((l) => ({ id: l.id, name: l.name, type: 'audiobooks', items: l.numItems || 0, paths: [] })),
            recent: [],
          };
        } else snapshot = await basicSnapshot(url, token);

        const conns = loadConnections(ctx);
        conns[kind] = { kind, url, token, at: Date.now(), snapshot, lastError: '' };
        saveConnections(ctx, conns);
        ctx.audit('连接媒体服务', `${kind} ${url}`);
        ctx.json(res, { ok: true, connection: publicConn(conns[kind]) });
      },
    },
    {
      method: 'POST',
      path: '/api/media/refresh',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const kind = String(body.kind || '');
        const conns = loadConnections(ctx);
        const conn = conns[kind];
        if (!conn) throw fail('尚未连接该媒体服务', 404);
        let snapshot;
        if (kind === 'trim') snapshot = await trimSnapshot(conn.url, conn.token);
        else if (kind === 'jellyfin' || kind === 'emby') snapshot = await embySnapshot(conn.url, kind, conn.token);
        else if (kind === 'plex') snapshot = await plexSnapshot(conn.url, conn.token);
        else snapshot = await basicSnapshot(conn.url, conn.token);
        conn.snapshot = snapshot;
        conn.at = Date.now();
        saveConnections(ctx, conns);
        ctx.json(res, { ok: true, connection: publicConn(conn) });
      },
    },
    {
      method: 'POST',
      path: '/api/media/libraries',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const kind = String(body.kind || '');
        const conns = loadConnections(ctx);
        const conn = conns[kind];
        if (!conn) throw fail('请先连接媒体服务', 400);
        if (!['jellyfin', 'emby'].includes(kind)) {
          throw fail(kind === 'plex' ? 'Plex 不支持通过 API 新建媒体库，请在 Plex 网页中手动添加后回来扫描' : `${kind} 请在管理页面中创建媒体库，安装时目录已挂载`, 400);
        }
        const name = String(body.name || '').trim();
        if (!name) throw fail('请填写媒体库名称');
        const type = String(body.type || 'movies');
        const settings = ctx.store.get('settings') || {};
        const lock = libraryLock(settings);
        if (lock.lockedAt && lock.kind && lock.kind !== type) throw fail('媒体库类型创建后不可修改（当前 ' + lock.kind + '）', 409);
        settings.media = { ...(settings.media || {}), libraryLock: { ...lock, kind: lock.kind || type, metaLang: lock.metaLang || 'zh-CN', adult: lock.adult === true, lockedAt: lock.lockedAt || Date.now() } };
        ctx.store.set('settings', settings);
        const paths = (Array.isArray(body.paths) ? body.paths : [body.path]).map(String).filter(Boolean);
        if (!paths.length) throw fail('请填写容器内路径');
        for (const p of paths) if (!p.startsWith('/media/')) throw fail('路径必须以 /media/ 开头');
        await embyAddLibrary(conn.url, kind, conn.token, { name, type, paths });
        conn.snapshot = await embySnapshot(conn.url, kind, conn.token).catch(() => conn.snapshot);
        saveConnections(ctx, conns);
        ctx.audit('创建媒体库', `${kind} ${name}`);
        ctx.json(res, { ok: true, connection: publicConn(conn) });
      },
    },
    {
      method: 'POST',
      path: '/api/media/scan',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const kind = String(body.kind || '');
        const conns = loadConnections(ctx);
        const conn = conns[kind];
        if (!conn) throw fail('请先连接媒体服务', 400);
        if (kind === 'jellyfin' || kind === 'emby') await embyScan(conn.url, kind, conn.token);
        else if (kind === 'plex') await plexScan(conn.url, conn.token, String(body.section || ''));
        else throw fail(`${kind} 请在管理页面点击扫描`, 400);
        ctx.audit('触发媒体库扫描', kind);
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'POST',
      path: '/api/media/disconnect',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const kind = String(body.kind || '');
        const conns = loadConnections(ctx);
        delete conns[kind];
        saveConnections(ctx, conns);
        ctx.audit('断开媒体服务', kind);
        ctx.json(res, { ok: true });
      },
    },
  ];
}
