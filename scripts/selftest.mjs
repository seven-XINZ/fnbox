#!/usr/bin/env node
/**
 * 实跑自检：临时端口起服务，按网关前缀访问关键接口并做写操作断言。
 * 用法：npm test
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildCompose, normalizeImage, templateById, TEMPLATES, resolveMediaImage } from '../server/lib/media.js';
import { composeFor, resolveImageChoice } from '../server/routes/apps.js';
import { normalizeEntry, normalizeList, parseImport } from '../server/lib/guard.js';
import { renderNotify, mergeNotify, healthTrend } from '../server/lib/adminops.js';
import { notifyMatch } from '../server/lib/alerts.js';
import { getWeather } from '../server/lib/weather.js';
import { parseDfRows, parseSize } from '../server/lib/dockercli.js';
import { statSafe } from '../server/lib/util.js';
import { parseCsv, createGeo, ipv4ToInt } from '../server/lib/map/geo.js';
import { createReader, realIp, inCidrs } from '../server/lib/map/reader.js';
import { createAggregator } from '../server/lib/map/agg.js';
import { setRootEnabled, assertCommandAllowed } from '../server/lib/privilege.js';
import { fnosWebOrigin, fnosBrowserLoginUrl } from '../server/lib/fnos-oauth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-test-'));
const dataDir = path.join(tmpRoot, 'var');
const etcDir = path.join(tmpRoot, 'etc');
const authDir = path.join(tmpRoot, 'files');
fs.mkdirSync(authDir, { recursive: true });

let pass = 0;
let fail = 0;
function ok(msg, extra = '') { pass++; console.log(`  ✓ ${msg}${extra ? '  ' + extra : ''}`); }
function bad(msg, extra = '') { fail++; console.log(`  ✗ ${msg}${extra ? '  ' + extra : ''}`); }

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function waitHealth(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function call(method, p, body, extraHeaders = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: res.status, data, headers: res.headers };
}

let port;
let child;

async function main() {
  port = await freePort();
  console.log(`[selftest] 启动服务，端口 ${port}，临时目录 ${tmpRoot}`);
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: {
      ...process.env,
      SS_PORT: String(port),
      SS_HOST: '127.0.0.1',
      SS_BASE: BASE,
      SS_DATA_DIR: dataDir,
      SS_ETC_DIR: etcDir,
      SS_AUTH_FILE: path.join(etcDir, 'auth.env'),
      SS_PATHS_FILE: path.join(etcDir, 'paths.env'),
      SS_ROOTS: authDir,
      SS_SOCKETS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));

  const up = await waitHealth(`http://127.0.0.1:${port}${BASE}/api/health`);
  if (!up) {
    bad('服务未在超时内就绪');
    console.log(log);
    cleanup();
    return finish();
  }
  ok('服务启动并响应 /api/health（含网关前缀剥离）');

  const sess0 = await call('GET', '/api/session');
  if (sess0.data.authMode === 'open' && sess0.data.role === 'admin') ok('初始为 open 模式，角色 admin');
  else bad('初始会话字段异常', JSON.stringify(sess0.data).slice(0, 140));

  /* 登录方式：未显式配置 fnOS OAuth 客户端时，不得伪造影视授权入口 */
  const nasStart = await call('GET', '/api/login/nas/start');
  (nasStart.status === 501 && ['FNOS_UNAVAILABLE', 'OAUTH_NOT_CONFIGURED'].includes(nasStart.data.code)
    ? ok : bad)('未检测到 fnOS 时拒绝伪造 NAS 登录入口', JSON.stringify(nasStart.data).slice(0, 140));
  const sessPub = await call('GET', '/api/session/public');
  (sessPub.status === 200 && sessPub.data.oauthEnabled === false && sessPub.data.loginMethods && sessPub.data.loginMethods.oauth === false
    ? ok : bad)('公开会话如实报告 OAuth 未启用', JSON.stringify(sessPub.data).slice(0, 180));
  (sessPub.status === 200 && sessPub.data.nasBrowserEnabled === false
    ? ok : bad)('无 fnOS 时不报告原生登录页可用', `nasBrowserEnabled=${sessPub.data.nasBrowserEnabled}`);

  /* 读接口 */
  console.log('\n[只读接口]');
  const gets = [
    '/api/session', '/api/system', '/api/dashboard', '/api/history', '/api/metrics',
    '/api/processes', '/api/monitor/io', '/api/storage',
    '/api/network', '/api/users', '/api/apps', '/api/apps/catalog', '/api/docker',
    '/api/logs/sources', '/api/checkup', '/api/alerts', '/api/tasks', '/api/backups',
    '/api/settings', '/api/fnos/status', '/api/compat',
  ];
  const storage = await call('GET', '/api/storage');
  const dev = ((storage.data.devices || []).find((x) => x.type === 'disk' && x.name) || {}).name;
  if (dev) {
    const sm = await call('GET', '/api/storage/smart?device=' + encodeURIComponent('/dev/' + dev));
    (sm.status === 200 ? ok : bad)('GET /api/storage/smart', sm.status === 200 ? '' : `status=${sm.status}`);
  } else {
    ok('GET /api/storage/smart 跳过（当前无物理磁盘）');
  }

  for (const p of gets) {
    const r = await call('GET', p);
    if (r.status === 200 && (r.data === null || r.data.ok !== false)) ok(`GET ${p}`);
    else bad(`GET ${p}`, `status=${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  }

  /* /api/v1 稳定别名：四组核心接口 + 统一 envelope */
  const v1Groups = [
    ['docker', '/api/v1/docker', (d) => Array.isArray(d.list)],
    ['files', '/api/v1/files/scopes', (d) => Array.isArray(d.scopes) || d.layers],
    ['storage', '/api/v1/storage', (d) => Array.isArray(d.devices) || d.devices],
    ['jobs', '/api/v1/jobs', (d) => Array.isArray(d.list) || Array.isArray(d.jobs)],
  ];
  for (const [name, p, shape] of v1Groups) {
    const r = await call('GET', p);
    const d = r.data?.data;
    if (r.status === 200 && r.data?.ok === true && r.data?.code === null && d && shape(d)) ok(`GET ${p} v1 envelope`, name);
    else bad(`GET ${p} v1 envelope`, `status=${r.status} ${JSON.stringify(r.data).slice(0, 140)}`);
  }
  const v1Missing = await call('GET', '/api/v1/not-exists');
  if (v1Missing.status === 404 && v1Missing.data?.ok === false && v1Missing.data?.data === null && v1Missing.data?.code === 'NOT_FOUND') ok('GET /api/v1/not-exists 错误 envelope', '404');
  else bad('v1 错误 envelope', JSON.stringify(v1Missing.data).slice(0, 160));

  const compat = await call('GET', '/api/compat');
  const compatChecks = Array.isArray(compat.data?.checks) ? compat.data.checks : [];
  if (compat.status === 200 && compat.data?.ok === true && typeof compat.data?.healthy === 'boolean' && compatChecks.some((c) => c.id === 'fnos') && compatChecks.some((c) => c.id === 'ws')) {
    ok('GET /api/compat 能力降级结构', `checks=${compatChecks.length}`);
  } else bad('兼容性探测结构异常', JSON.stringify(compat.data).slice(0, 160));

  /* 媒体中心 */
  console.log('\n[媒体中心]');
  const mo = await call('GET', '/api/media/overview');
  if (mo.status === 200 && mo.data.ok && Array.isArray(mo.data.services) && mo.data.services.length >= 7) {
    ok('GET /api/media/overview', `${mo.data.services.length} 个服务，docker=${mo.data.dockerAvailable}`);
  } else bad('媒体概览结构异常', JSON.stringify(mo.data).slice(0, 160));
  const mt = await call('GET', '/api/media/templates');
  const tpls = mt.data.templates || [];
  const need = ['jellyfin', 'emby', 'plex', 'navidrome', 'audiobookshelf', 'calibre', 'qbittorrent', 'transmission', 'jackett', 'flaresolverr', 'iyuu', 'moviepilot', 'nastool', 'mpstack'];
  if (mt.status === 200 && tpls.length === 14 && tpls.every((t) => t.official || t.community) && need.every((id) => tpls.some((t) => t.id === id))) ok('GET /api/media/templates', `${tpls.length} 个模板，14 类齐全`);
  else bad('媒体模板缺失或含未声明来源项', `count=${tpls.length}`);
  const imageMetaOk = tpls.every((t) => typeof t.officialImage === 'string' && Array.isArray(t.communityImages) && t.imagePolicy === 'official-first');
  const communityTpls = tpls.filter((t) => t.communityImages.length > 0);
  if (imageMetaOk && communityTpls.length >= 9) ok('媒体模板镜像元数据完整', `社区源 ${communityTpls.length} 个，全部支持自定义`);
  else bad('媒体模板镜像元数据缺失', `社区源 ${communityTpls.length} 个`);
  const allCustom = TEMPLATES.every((t) => resolveMediaImage(t, { imageSource: 'custom', image: `registry.example.com/team/${t.id}:1` }).ok);
  (allCustom ? ok : bad)('全部媒体模板接受自定义镜像', `templates=${TEMPLATES.length}`);
  const eco = mo.data.ecosystem || [];
  const ecoNeed = ['anibox', 'fntv-electron', 'fntv', 'fnmedia-ext', 'xieyin', 'smartstrm'];
  const ecoMetaOk = eco.length >= 10 && eco.every((x) => x.id && x.name && x.group && x.kind && x.desc && x.risk && Array.isArray(x.tags) && /^https:\/\/github\.com\//.test(x.repo));
  const ecoUnique = new Set(eco.map((x) => x.repo)).size === eco.length;
  if (ecoMetaOk && ecoUnique && ecoNeed.every((id) => eco.some((x) => x.id === id))) ok('飞牛影视生态索引完整', `${eco.length} 个 GitHub 项目，链接唯一`);
  else bad('飞牛影视生态索引缺失或字段不完整', `count=${eco.length} unique=${new Set(eco.map((x) => x.repo)).size}`);
  const ecoActionsOk = eco.every((x) => !x.release || /^https:\/\/github\.com\//.test(x.release));
  (ecoActionsOk ? ok : bad)('生态项目外链均为 GitHub HTTPS', `links=${eco.reduce((n, x) => n + 1 + (x.release ? 1 : 0) + (x.docs ? 1 : 0), 0)}`);

  const mp = templateById('moviepilot');
  const mpYaml = buildCompose(mp, { mediaRoot: '/tmp/media', configRoot: '/tmp/cfg', port: 3000, timezone: 'Asia/Shanghai', puid: 1000, pgid: 1000 });
  if (mpYaml.includes('3000:3000') && mpYaml.includes('3001:3001') && mpYaml.includes('stop_grace_period: 120s') && !mpYaml.includes('docker.sock')) ok('MoviePilot V3 Compose', '双端口 / 120s / 无 docker.sock');
  else bad('MoviePilot V3 Compose 不符合官方口径');

  const qbYaml = buildCompose(templateById('qbittorrent'), { mediaRoot: '/tmp/media', configRoot: '/tmp/cfg', port: 8080, timezone: 'Asia/Shanghai', puid: 1000, pgid: 1000 });
  if (qbYaml.includes('WEBUI_PORT=8080') && qbYaml.includes('6881:6881/udp') && qbYaml.includes('/downloads')) ok('qBittorrent Compose', 'WEBUI 同端口 / TCP+UDP / downloads');
  else bad('qBittorrent Compose 不符合 LinuxServer 口径');

  const stackYaml = buildCompose(templateById('mpstack'), { mediaRoot: '/tmp/media', configRoot: '/tmp/cfg', timezone: 'Asia/Shanghai', puid: 1000, pgid: 1000, components: ['emby', 'qb', 'jackett', 'flare', 'subfinder'] });
  if (stackYaml.includes('network_mode: host') && stackYaml.includes('image: emby/embyserver:latest') && stackYaml.includes('WEBUI_PORT=18080') && !stackYaml.includes('amilys/embyserver') && !stackYaml.includes('helloz/qbittorrent') && !stackYaml.includes('docker.sock') && !stackYaml.includes('AUTH_SITE')) ok('MoviePilot 全栈 Compose', 'host / 官方 Emby / 官方 qB / 无 AUTH_SITE');
  else bad('MoviePilot 全栈 Compose 不符合适配口径');

  const customJelly = buildCompose(templateById('jellyfin'), { mediaRoot: '/tmp/media', configRoot: '/tmp/cfg', image: 'registry.example.com/team/jellyfin:11' });
  if (customJelly.includes('image: registry.example.com/team/jellyfin:11')) ok('组件自定义镜像', 'registry.example.com/team/jellyfin:11');
  else bad('组件自定义镜像未写入 Compose');

  const customStack = buildCompose(templateById('mpstack'), { mediaRoot: '/tmp/media', configRoot: '/tmp/cfg', components: ['emby', 'qb'], images: { mp: 'custom/mp:1', emby: 'custom/emby:2' } });
  if (customStack.includes('image: custom/mp:1') && customStack.includes('image: custom/emby:2') && customStack.includes('image: lscr.io/linuxserver/qbittorrent:latest')) ok('全栈自定义镜像', '按组件覆盖，未填写保留默认');
  else bad('全栈自定义镜像未按组件生效');
  const miBad = await call('POST', '/api/media/install', { kind: 'nope' });
  (miBad.status === 400 ? ok : bad)('未知媒体类型被拒绝（400）', 'status=' + miBad.status);
  const miOut = await call('POST', '/api/media/install', { kind: 'jellyfin', mediaRoot: '/etc' });
  (miOut.status === 403 ? ok : bad)('媒体目录越界被拒绝（403）', 'status=' + miOut.status);
  const anyImage = normalizeImage('bad image;rm');
  if (anyImage === 'bad image;rm') ok('任意自定义镜像不拦截', '仅提示，不拒绝');
  else bad('自定义镜像被意外改写', anyImage);
  const anyYaml = buildCompose(templateById('jellyfin'), { mediaRoot: '/tmp/media', configRoot: '/tmp/cfg', image: anyImage });
  if (anyYaml.includes('image: bad image;rm')) ok('非标准镜像仍写入 Compose', 'bad image;rm');
  else bad('非标准镜像未写入 Compose');
  const embyCommunity = normalizeImage('amilys/embyserver:4.8.0.56');
  if (embyCommunity === 'amilys/embyserver:4.8.0.56') ok('amilys Emby 镜像保留', embyCommunity);
  else bad('amilys Emby 镜像被改写', embyCommunity);
  const embyCommunityYaml = buildCompose(templateById('emby'), { mediaRoot: '/tmp/media', configRoot: '/tmp/cfg', image: embyCommunity });
  if (embyCommunityYaml.includes('image: amilys/embyserver:4.8.0.56')) ok('amilys Emby 写入 Compose', '未拦截');
  else bad('amilys Emby 未写入 Compose');
  const qbCommunity = normalizeImage('helloz/qbittorrent');
  if (qbCommunity === 'helloz/qbittorrent') ok('helloz qB 镜像保留', qbCommunity);
  else bad('helloz qB 镜像被改写', qbCommunity);
  const qbCommunityYaml = buildCompose(templateById('qbittorrent'), { mediaRoot: '/tmp/media', configRoot: '/tmp/cfg', image: qbCommunity });
  if (qbCommunityYaml.includes('image: helloz/qbittorrent')) ok('helloz qB 写入 Compose', '未拦截');
  else bad('helloz qB 未写入 Compose');
  const mc = await call('POST', '/api/media/connect', { kind: 'jellyfin' });
  (mc.status === 400 ? ok : bad)('连接缺地址/密钥被拒绝（400）', 'status=' + mc.status);

  /* 应用安装配置生成 */
  console.log('\n[应用安装配置]');
  const appCfg = { containerName: 'fnbox-demoapp', image: 'ghcr.io/example/demo:1.2', port: 18080, timezone: 'Asia/Shanghai', puid: '1000', pgid: '1000', dataDir: path.join(authDir, 'appdata'), networkMode: 'bridge', envText: 'FOO=bar' };
  const appYaml = composeFor({ id: 'demoapp', port: 8080, env: ['BASE=1'] }, appCfg, path.join(authDir, 'stacks/demoapp'));
  const bridgeOk = appYaml.includes('image: ghcr.io/example/demo:1.2') && appYaml.includes('18080:8080') && appYaml.includes('TZ') && appYaml.includes('PUID') && appYaml.includes('FOO=bar') && appYaml.includes('container_name: fnbox-demoapp');
  (bridgeOk ? ok : bad)('安装向导生成 Compose（bridge/端口/环境/用户）');
  const hostYaml = composeFor({ id: 'demoapp', port: 8080, env: [] }, { ...appCfg, networkMode: 'host' }, path.join(authDir, 'stacks/demoapp'));
  (hostYaml.includes('network_mode: host') && !hostYaml.includes('ports:') ? ok : bad)('host 网络模式不映射端口');

  /* 站点工坊 */
  console.log('\n[站点工坊]');
  const siteRoot = path.join(authDir, 'sites/static');
  const staticSite = await call('POST', '/api/ops/sites', { name: 'Selftest Static', code: 'selftest-static', domains: ['static.example.com'], mode: 'static', root: siteRoot, ports: [{ port: 18080, ipv6: true }, { port: 18081 }] });
  const staticConf = staticSite.data.site?.configPath || '';
  if (staticSite.status === 200 && fs.existsSync(staticConf) && fs.readFileSync(staticConf, 'utf8').includes('listen [::]:18080') && fs.readFileSync(staticConf, 'utf8').includes('listen 18081')) ok('静态站多端口 + IPv6', '18080/18081');
  else bad('静态站配置未生成多端口/IPv6', `status=${staticSite.status}`);

  const scratchSite = await call('POST', '/api/ops/sites', { name: 'Selftest Delete', code: 'selftest-delete', domains: ['delete.example.com'], mode: 'static', root: siteRoot });
  const scratchConf = scratchSite.data.site?.configPath || '';
  const scratchDel = await call('DELETE', `/api/ops/sites/${scratchSite.data.site?.id}`);
  (scratchDel.status === 200 && !fs.existsSync(scratchConf) ? ok : bad)('删除站点同时删除配置', 'removed=' + !fs.existsSync(scratchConf));

  const proxySite = await call('POST', '/api/ops/sites', { name: 'Selftest Proxy', code: 'selftest-proxy', domains: ['proxy.example.com'], mode: 'proxy', upstream: 'http://127.0.0.1:8096', proxyWs: true, load: { method: 'least_conn', nodes: [{ address: '127.0.0.1:8096', weight: 3, maxFails: 2, failTimeout: 5, maxConns: 50 }, { address: '127.0.0.1:8097', weight: 1 }] } });
  const proxyConf = proxySite.data.site?.configPath || '';
  const proxyText = fs.existsSync(proxyConf) ? fs.readFileSync(proxyConf, 'utf8') : '';
  if (proxySite.status === 200 && proxyText.includes('least_conn') && proxyText.includes('weight=3') && proxyText.includes('max_fails=2') && proxyText.includes('max_conns=50') && proxyText.includes('Upgrade')) ok('反代负载节点与 WebSocket', 'least_conn / weight / max_fails / max_conns');
  else bad('反代负载配置不完整', `status=${proxySite.status}`);

  const forwardSite = await call('POST', '/api/ops/sites', { name: 'Selftest Forward', code: 'selftest-forward', mode: 'forward', streams: [{ protocol: 'udp', listen: 15353, target: '127.0.0.1:53' }, { protocol: 'tcp', listen: 13306, target: '127.0.0.1:3306' }] });
  const forwardConf = forwardSite.data.site?.streamPath || '';
  const forwardText = fs.existsSync(forwardConf) ? fs.readFileSync(forwardConf, 'utf8') : '';
  if (forwardSite.status === 200 && forwardText.includes('udp') && forwardText.includes('15353') && forwardText.includes('13306')) ok('TCP/UDP 四层转发', 'udp 15353 / tcp 13306');
  else bad('四层转发配置未生成', `status=${forwardSite.status}`);

  const preview = await call('POST', '/api/ops/sites/preview', { name: 'Selftest Preview', mode: 'static', root: siteRoot, domains: ['preview.example.com'] });
  if (preview.status === 200 && preview.data.ok && preview.data.config) ok('建站配置预览', 'nginx 预览可生成');
  else bad('建站配置预览失败', `status=${preview.status}`);

  const health = await call('POST', '/api/ops/sites/health', {});
  if (health.status === 200 && health.data.summary?.total >= 3) ok('站点巡检', `healthy=${health.data.summary.healthy}/${health.data.summary.total}`);
  else bad('站点巡检失败', `status=${health.status}`);
  const report = await call('GET', '/api/ops/report');
  if (report.status === 200 && report.data.report?.counts?.sites >= 3) ok('运维报表', `sites=${report.data.report.counts.sites}`);
  else bad('运维报表失败', `status=${report.status}`);

  /* 文件写链路 */
  console.log('\n[文件与沙箱]');
  const created = await call('POST', '/api/files/mkdir', { path: path.join(authDir, 'docs') });
  (created.status === 200 ? ok : bad)('创建目录 docs');

  const hello = path.join(authDir, 'docs/hello.txt');
  const written = await call('PUT', '/api/files/write?path=' + encodeURIComponent(hello), { content: 'hello fnbox' });
  (written.status === 200 ? ok : bad)('写入 hello.txt');

  const read = await call('GET', '/api/files/read?path=' + encodeURIComponent(path.join(authDir, 'docs/hello.txt')));
  if (read.status === 200 && String(read.data.content || read.data.text || '').includes('hello fnbox')) ok('读回内容一致');
  else bad('读回内容不一致', JSON.stringify(read.data).slice(0, 160));

  const escaped = await call('GET', '/api/files?path=' + encodeURIComponent('/etc'));
  if (escaped.status === 403) ok('越界路径被拒绝（403）');
  else bad('越界路径未被拒绝', `status=${escaped.status}`);

  /* 任务链路 */
  console.log('\n[计划任务]');
  const t = await call('POST', '/api/tasks', { name: 'selftest', expr: '* * * * *', command: 'id -u' });
  const tid = t.data.task && t.data.task.id;
  (t.status === 200 && tid ? ok : bad)('创建任务', tid || JSON.stringify(t.data).slice(0, 120));
  if (tid) {
    const run = await call('POST', `/api/tasks/${tid}/run`);
    (run.status === 200 ? ok : bad)('立即执行任务');
    await new Promise((r) => setTimeout(r, 1200));
    const list = await call('GET', '/api/tasks');
    const cur = (list.data.tasks || []).find((x) => x.id === tid);
    if (cur && cur.lastStatus === 'success') ok('任务执行成功', String(cur.lastOutput || '').trim().slice(0, 30));
    else bad('任务执行状态异常', JSON.stringify(cur || {}).slice(0, 160));
    const del = await call('DELETE', `/api/tasks/${tid}`);
    (del.status === 200 ? ok : bad)('删除任务');
  }

  /* 设置导出 */
  console.log('\n[设置]');
  const exp = await call('GET', '/api/settings/export');
  (exp.status === 200 ? ok : bad)('导出配置');

  /* 登录与角色守卫（本机密码模式） */
  console.log('\n[登录与角色]');
  const setPwd = await call('POST', '/api/auth/password', { password: 'test1234' });
  (setPwd.status === 200 ? ok : bad)('设置本机访问密码');
  const locked = await call('POST', '/api/tasks', { name: 'x', expr: '* * * * *', command: 'true' });
  (locked.status === 401 ? ok : bad)('未登录写操作被拒绝（401）', 'status=' + locked.status);
  const v1Locked = await call('GET', '/api/v1/docker');
  (v1Locked.status === 401 && v1Locked.data?.ok === false && v1Locked.data?.data === null && v1Locked.data?.code === 'UNAUTHORIZED'
    ? ok : bad)('v1 未登录返回统一错误 envelope', 'status=' + v1Locked.status);
  const login = await call('POST', '/api/login', { kind: 'local', password: 'test1234' });
  const cookie = (login.headers && login.headers.get('set-cookie')) || '';
  if (login.status === 200 && login.data.role === 'admin' && cookie) ok('本机密码登录成功，角色 admin');
  else bad('本机密码登录失败', JSON.stringify(login.data).slice(0, 140));
  const key = await call('GET', '/api/login/key');
  const enc = crypto.publicEncrypt({ key: key.data.publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from('test1234')).toString('base64');
  const encLogin = await call('POST', '/api/login', { kind: 'local', passwordEnc: enc });
  (encLogin.status === 200 && encLogin.data.ok ? ok : bad)('RSA-OAEP 加密密码登录成功', 'status=' + encLogin.status);
  const badEnc = await call('POST', '/api/login', { kind: 'local', passwordEnc: 'not-base64' });
  (badEnc.status === 400 && badEnc.data.code === 'LOGIN_DECRYPT' ? ok : bad)('无效登录密文被拒绝', 'status=' + badEnc.status);
  const sid = cookie.split(';')[0];
  const csrf = login.data.csrf;
  const v1Authed = await call('GET', '/api/v1/docker', null, { Cookie: sid });
  (v1Authed.status === 200 && v1Authed.data?.ok === true && v1Authed.data?.data && Array.isArray(v1Authed.data.data.list)
    ? ok : bad)('v1 登录后读取 Docker envelope', 'status=' + v1Authed.status);
  const noCsrf = await fetch(`http://127.0.0.1:${port}${BASE}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sid },
    body: JSON.stringify({ name: 'y', expr: '* * * * *', command: 'true' }),
  });
  (noCsrf.status === 403 ? ok : bad)('登录后缺 CSRF 被拒绝（403）', 'status=' + noCsrf.status);
  const withCsrf = await fetch(`http://127.0.0.1:${port}${BASE}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sid, 'X-CSRF-Token': csrf },
    body: JSON.stringify({ name: 'z', expr: '* * * * *', command: 'true' }),
  });
  (withCsrf.status === 200 ? ok : bad)('携带 CSRF 写入成功（200）', 'status=' + withCsrf.status);

  /* 1.3.0 联动能力 */
  console.log('\n[1.3 联动与权限]');
  const authHeaders = { Cookie: sid, 'X-CSRF-Token': csrf };

  /* M9 地图接口 */
  console.log('\n[M9 地图]');
  const mm = await call('GET', '/api/map/meta', null, authHeaders);
  (mm.status === 200 && mm.data.data && 'geoReady' in mm.data.data && 'trustedProxies' in mm.data.data ? ok : bad)('GET /api/map/meta', `geoReady=${mm.data.data?.geoReady} logReady=${mm.data.data?.logReady}`);
  const ms0 = await call('GET', '/api/map/summary?range=24h&mode=block&scope=cn', null, authHeaders);
  (ms0.status === 200 && Array.isArray(ms0.data.data.top) && Array.isArray(ms0.data.data.series) && ms0.data.data.ts ? ok : bad)('GET /api/map/summary 结构', `series=${ms0.data.data?.series?.length}`);
  const mhBad = await call('POST', '/api/map/hub', { name: 'x', lat: 99, lon: 0 }, authHeaders);
  (mhBad.status === 400 && mhBad.data.code === 'EINVAL' ? ok : bad)('地图中心纬度校验', `status=${mhBad.status}`);
  const mhOk = await call('POST', '/api/map/hub', { name: '成都', lat: 30.67, lon: 104.06 }, authHeaders);
  (mhOk.status === 200 && mhOk.data.data.hub.name === '成都' ? ok : bad)('POST /api/map/hub', mhOk.data.data?.hub?.name);
  const mhits = await call('GET', '/api/map/hits?limit=20', null, authHeaders);
  (mhits.status === 200 && mhits.data.data.privacy.includes('/24') ? ok : bad)('GET /api/map/hits 掩码口径', mhits.data.data?.privacy);
  const mgx = await call('POST', '/api/map/geo/upload', { filename: 'regions.xdb', csv: 'x' }, authHeaders);
  (mgx.status === 415 && mgx.data.code === 'EFORMAT' ? ok : bad)('xdb 明确拒绝，不静默降级', `status=${mgx.status}`);
  // 10k 行 CSV（含 198.18.x 省级样例），满足 ≥1 万校验
  const mrows = ['start,end,country,province,lat,lon'];
  const provs = ['四川省', '北京市', '广东省', '上海市'];
  for (let i = 0; i < 10000; i++) {
    if (i < provs.length) { const p = [[30.67,104.06],[39.9,116.4],[23.13,113.26],[31.23,121.47]][i]; mrows.push(`198.18.${i}.0,198.18.${i}.255,中国,${provs[i]},${p[0]},${p[1]}`); }
    else { const b = Math.floor(i / 256) % 256, c = i % 256; mrows.push(`10.${b}.${c}.0,10.${b}.${c}.255,中国,${provs[i % 4]},30,104`); }
  }
  const mgOk = await call('POST', '/api/map/geo/upload', { filename: 'regions.csv', csv: mrows.join('\n') }, authHeaders);
  (mgOk.status === 200 && mgOk.data.data.rows === 10000 ? ok : bad)('上传归属地 CSV ≥1 万行', `rows=${mgOk.data.data?.rows}`);
  const mgSmall = await call('POST', '/api/map/geo/upload', { filename: 'small.csv', csv: 'start,end,country,province,lat,lon\n1.2.3.4,1.2.3.5,中国,四川省,30,104' }, authHeaders);
  (mgSmall.status === 400 && mgSmall.data.code === 'ETOOSMALL' ? ok : bad)('CSV 不足 1 万行拒绝', `status=${mgSmall.status}`);
  const ac = await fetch(`http://127.0.0.1:${port}${BASE}/api/auth/accounts`, {
    method: 'POST', headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'selftest-admin', password: 'local1234', role: 'admin' }),
  });
  const acd = await ac.json();
  (ac.status === 200 && acd.account?.role === 'admin' ? ok : bad)('创建 fnbox 本地管理员账号', acd.account?.username || JSON.stringify(acd).slice(0, 100));
  const pub = await fetch(`http://127.0.0.1:${port}${BASE}/api/auth/accounts/public`);
  const pubd = await pub.json();
  (pub.status === 200 && (pubd.accounts || []).some((x) => x.username === 'selftest-admin') ? ok : bad)('其它账号登录入口可读到本地账号');
  const al = await fetch(`http://127.0.0.1:${port}${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'account', username: 'selftest-admin', password: 'local1234' }),
  });
  const ald = await al.json();
  (al.status === 200 && ald.role === 'admin' && ald.authMode === 'local-account' ? ok : bad)('fnbox 本地账号登录', JSON.stringify(ald).slice(0, 120));

  const rs = await fetch(`http://127.0.0.1:${port}${BASE}/api/auth/root`, { headers: authHeaders });
  const rsd = await rs.json();
  (rs.status === 200 && rsd.configured === false ? ok : bad)('Root 授权初始未设置');
  const rset = await fetch(`http://127.0.0.1:${port}${BASE}/api/auth/root`, {
    method: 'POST', headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'root', password: 'selftest-root' }),
  });
  const rsetd = await rset.json();
  (rset.status === 410 && rsetd.code === 'ROOTAUTH_REMOVED' ? ok : bad)('1.5.0 已取消 root 密码授权', rsetd.error || '');
  const rget = await fetch(`http://127.0.0.1:${port}${BASE}/api/auth/root`, { headers: authHeaders });
  const rgetd = await rget.json();
  let leaked = false;
  try {
    const marker = fs.readFileSync(path.join(etcDir, 'root-auth.json'), 'utf8');
    leaked = marker.includes('selftest-root');
  } catch {}
  (rget.status === 200 && rgetd.configured === false && !leaked ? ok : bad)('Root 密码不落盘、失败不保留凭据');
  const rclear = await fetch(`http://127.0.0.1:${port}${BASE}/api/auth/root`, { method: 'DELETE', headers: authHeaders });
  (rclear.status === 200 ? ok : bad)('Root 授权可清除');

  const scopes = await call('GET', '/api/files/scopes', null, authHeaders);
  (scopes.status === 200 && Array.isArray(scopes.data.fnos) && Array.isArray(scopes.data.root) && scopes.data.root.includes('/') ? ok : bad)('文件管理双目录层 API', JSON.stringify(scopes.data).slice(0, 120));
  const rootList = await call('GET', '/api/files?scope=root&path=%2F', null, authHeaders);
  (rootList.status === 200 && rootList.data.scope === 'root' && Array.isArray(rootList.data.items) ? ok : bad)('根目录层列表可读', 'items=' + (rootList.data.items || []).length);
  const guardWrite = await call('POST', '/api/files/mkdir', { scope: 'root', parent: '/etc', name: 'fnbox-selftest-should-not-exist' }, authHeaders);
  (guardWrite.status === 403 && guardWrite.data.code === 'EGUARDED' ? ok : bad)('危险目录写入返回 403 EGUARDED', 'status=' + guardWrite.status);

  const rootDir = `/tmp/fnbox-selftest-root-${Date.now()}`;
  const mk = await call('POST', '/api/files/mkdir', { scope: 'root', parent: '/tmp', name: path.basename(rootDir) }, authHeaders);
  (mk.status === 200 ? ok : bad)('根目录层可写（/tmp 新建目录）', 'status=' + mk.status);
  const wr = await call('PUT', '/api/files/write?scope=root&path=' + encodeURIComponent(rootDir + '/t.txt'), { scope: 'root', content: 'hello 1.5.0' }, authHeaders);
  (wr.status === 200 ? ok : bad)('根目录层可写（/tmp 写入文件）', 'status=' + wr.status);
  const del = await call('POST', '/api/files/delete', { scope: 'root', path: rootDir + '/t.txt' }, authHeaders);
  (del.status === 200 && del.data.items?.[0]?.trashId ? ok : bad)('删除进入回收站', JSON.stringify(del.data).slice(0, 100));
  const tr = await call('GET', '/api/files/trash', null, authHeaders);
  const rec = (tr.data.items || []).find((x) => x.original === rootDir + '/t.txt');
  (tr.status === 200 && rec ? ok : bad)('回收站列表可读', 'count=' + (tr.data.items || []).length);
  const rst = await call('POST', '/api/files/restore', { id: rec && rec.id }, authHeaders);
  (rst.status === 200 && statSafe(rootDir + '/t.txt') ? ok : bad)('回收站可还原', 'status=' + rst.status);
  const hard = await call('POST', '/api/files/delete', { scope: 'root', path: rootDir + '/t.txt', hard: true, confirm: 't.txt' }, authHeaders);
  (hard.status === 200 && !statSafe(rootDir + '/t.txt') ? ok : bad)('硬删需文件名确认', 'status=' + hard.status);
  fs.rmSync(rootDir, { recursive: true, force: true });

  const g1 = normalizeEntry('198.51.100.7');
  const g2 = normalizeEntry('198.51.100.0/24');
  const g3 = normalizeEntry('2001:db8::1');
  (g1.ok && g2.ok && !g3.ok ? ok : bad)('防护名单仅接受 IPv4 / CIDR，IPv6 明确拒绝');
  const gl = normalizeList(['198.51.100.7', '198.51.100.7', 'bad-ip', '2001:db8::1']);
  (gl.valid.length === 1 && gl.invalid.length === 2 ? ok : bad)('防护名单去重并返回非法项');
  const gi = parseImport('198.51.100.7\n198.51.100.8, 198.51.100.7');
  (gi.valid.length === 2 ? ok : bad)('防护名单粘贴导入按行/逗号拆分并去重');

  let sseText = '';
  try {
    const ac = new AbortController();
    const sres = await fetch(`http://127.0.0.1:${port}${BASE}/api/stream`, { headers: authHeaders, signal: ac.signal });
    const reader = sres.body.getReader();
    const dec = new TextDecoder();
    for (let i = 0; i < 12; i++) {
      const { value, done } = await reader.read();
      if (done) break;
      sseText += dec.decode(value, { stream: true });
      if (sseText.length > 300) break;
    }
    ac.abort();
    (sseText.includes('event: hello') && sseText.includes('event: dashboard') ? ok : bad)('SSE /api/stream 推送 hello + dashboard', 'bytes=' + sseText.length);
  } catch (e) { bad('SSE /api/stream 推送失败', e.message); }

  const dock = await call('GET', '/api/docker', null, authHeaders);
  (dock.status === 200 && dock.data.refresh === 'data-only' ? ok : bad)('Docker 刷新标记为 data-only');
  const aps = await call('GET', '/api/apps', null, authHeaders);
  const apsd = aps.data;
  (aps.status === 200 && Array.isArray(apsd.discovered) && apsd.installPolicy === 'manual' ? ok : bad)('已有项目自动发现 + 手动安装策略', 'discovered=' + (apsd.discovered || []).length);
  const pre = await call('POST', '/api/apps/preflight', { id: 'emby', port: 18096 }, authHeaders);
  (pre.status === 200 && Array.isArray(pre.data.checks) && typeof pre.data.canInstall === 'boolean' ? ok : bad)('安装预检 API 返回检查项', 'checks=' + ((pre.data.checks || []).length));
  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/catalog.json'), 'utf8'));
  const catMetaOk = cat.every((a) => typeof a.defaultImage === 'string' && a.defaultImage && Array.isArray(a.communityImages) && a.communityImages.length > 0 && a.imagePolicy === 'official-first');
  const catCustomOk = cat.every((a) => { try { return resolveImageChoice(a, { image: `registry.example.com/team/${a.id}:1` }, true, 'custom').imageSource === 'custom'; } catch { return false; } });
  (catMetaOk ? ok : bad)('应用目录：有社区镜像的模板均声明社区选项', `apps=${cat.length}`);
  (catCustomOk ? ok : bad)('应用目录：全部模板接受自定义镜像', `apps=${cat.length}`);
  const emby = cat.find((x) => x.id === 'emby');
  const off = resolveImageChoice(emby, {}, false, 'official');
  (off.imageSource === 'official' && off.image === emby.defaultImage ? ok : bad)('官方镜像默认命中 defaultImage', off.image || '');
  let riskErr = null;
  try { resolveImageChoice(emby, {}, false, 'community'); } catch (e) { riskErr = e; }
  (riskErr && riskErr.code === 'EIMAGE_CONSENT' ? ok : bad)('社区镜像未勾免责被拒', riskErr?.message || '未抛出');
  const com = resolveImageChoice(emby, {}, true, 'community');
  (com.imageSource === 'community' && com.image === emby.communityImages[0].name ? ok : bad)('社区镜像命中 communityImages[0]', com.image || '');
  const cus = resolveImageChoice(emby, { image: 'ghcr.io/example/emby:test' }, true, 'community');
  (cus.image === 'ghcr.io/example/emby:test' ? ok : bad)('自定义镜像归入社区且尊重输入', cus.image || '');
  const one = await fetch(`http://127.0.0.1:${port}${BASE}/api/onepanel`, { headers: authHeaders });
  (one.status === 404 ? ok : bad)('1Panel 外部管理入口已移除', 'status=' + one.status);

  const vroot = path.join(authDir, 'mediaops');
  fs.mkdirSync(path.join(vroot, 'Movies'), { recursive: true });
  fs.mkdirSync(path.join(vroot, 'TV', 'Some Show (2020)', 'Season 01'), { recursive: true });
  fs.mkdirSync(path.join(vroot, 'Music', 'Artist', 'Album (2021)'), { recursive: true });
  fs.mkdirSync(path.join(vroot, 'Movies', 'wrong movie 1999'), { recursive: true });
  const rootsApi = await call('GET', '/api/media/roots', null, authHeaders);
  (rootsApi.status === 200 && Array.isArray(rootsApi.data.data.candidates) ? ok : bad)('媒体根 API', 'roots=' + (rootsApi.data.data.roots || []).length);
  const skel = await call('POST', '/api/media/roots/skeleton', { root: vroot }, authHeaders);
  (skel.status === 200 && fs.existsSync(path.join(vroot, 'Music')) ? ok : bad)('创建媒体目录骨架', 'created=' + (skel.data.data.created || []).length);
  const audit = await call('GET', '/api/media/naming/audit?root=' + encodeURIComponent(vroot), null, authHeaders);
  (audit.status === 200 && audit.data.data.count >= 1 ? ok : bad)('命名审计发现不合规', 'count=' + audit.data.data.count);
  const fp = await call('GET', '/api/media/naming/fix/preview?root=' + encodeURIComponent(vroot), null, authHeaders);
  (fp.status === 200 && fp.data.data.count >= 1 ? ok : bad)('命名修复预演', 'fixable=' + fp.data.data.count);
  const id = fp.data.data.items[0]?.id;
  const apply1 = await call('POST', '/api/media/naming/fix/apply', { root: vroot, ids: [id] }, authHeaders);
  (apply1.status === 200 && apply1.data.data.applied === 1 ? ok : bad)('命名修复逐项执行', 'applied=' + apply1.data.data?.applied);
  const noIds = await call('POST', '/api/media/naming/fix/apply', { root: vroot, ids: [] }, authHeaders);
  (noIds.status === 400 && noIds.data.code === 'EIDS_REQUIRED' ? ok : bad)('修复必须提供 ids', noIds.data.code);
  const lk = await call('GET', '/api/media/library-settings', null, authHeaders);
  const lock1 = await call('POST', '/api/media/library-settings', { kind: 'movies', adult: false, metaLang: 'zh-CN' }, authHeaders);
  const lock2 = await call('POST', '/api/media/library-settings', { kind: 'tvshows', adult: false, metaLang: 'zh-CN' }, authHeaders);
  (lk.status === 200 && lock1.status === 200 && lock2.status === 409 && lock2.data.code === 'ELOCKED' ? ok : bad)('媒体库类型锁不可改', 'status=' + lock2.status);
  const link = await call('POST', '/api/media/link', { enabled: true, primary: 'not-a-media-server' }, authHeaders);
  (link.status === 400 && link.data.code === 'ENOCOMPONENT' ? ok : bad)('联动主组件非法拒绝', link.data.code);
  const probes = await call('GET', '/api/media/probes', null, authHeaders);
  (probes.status === 200 && Array.isArray(probes.data.data.probes) && probes.data.data.probes.length === 6 ? ok : bad)('六组件探针', 'n=' + probes.data.data.probes?.length);
  const badSrc = await call('POST', '/api/media/sources', { sources: [{ kind: 'nope', path: '/x' }] }, authHeaders);
  (badSrc.status === 400 && badSrc.data.code === 'ENOTFOUND' ? ok : bad)('未知媒体源被拒', badSrc.data.code);
  const tok = await call('POST', '/api/media/webhook-token', { token: '0123456789abcdef' }, authHeaders);
  const badHook = await call('POST', '/api/media/webhook?token=wrong-token-123456', {}, authHeaders);
  const goodHook = await call('POST', '/api/media/webhook?token=0123456789abcdef', {}, authHeaders);
  (tok.status === 200 && badHook.status === 401 && goodHook.status === 200 ? ok : bad)('Webhook token 校验（明文不落盘）', `bad=${badHook.status} good=${goodHook.status}`);
  const sm = await call('GET', '/api/services/matrix', null, authHeaders);
  (sm.status === 200 && Array.isArray(sm.data.data.list) ? ok : bad)('服务端口矩阵 ss -lntup', 'ports=' + (sm.data.data.list || []).length);
  const nw = await call('POST', '/api/services/evil/action', { action: 'restart', confirm: 'RESTART evil' }, authHeaders);
  (nw.status === 403 && nw.data.code === 'EMAFTERWHITELIST' ? ok : bad)('白名单外服务被拒', nw.data.code);
  const bt = await call('GET', '/api/backupv2/targets', null, authHeaders);
  (bt.status === 200 && bt.data.data.parts.length >= 2 ? ok : bad)('备份目标枚举', 'parts=' + bt.data.data.parts.length);
  const bdest = path.join(authDir, 'bakdest');
  const br = await call('POST', '/api/backupv2/run', { dest: bdest, parts: ['data'] }, authHeaders);
  const bdir = br.data.data?.dir;
  (br.status === 200 && bdir && fs.existsSync(path.join(bdir, 'manifest.json')) ? ok : bad)('备份 v2 生成 manifest', 'files=' + br.data.data?.fileCount);
  const bp = await call('POST', '/api/backupv2/restore/preview', { dir: bdir, parts: ['data'] }, authHeaders);
  (bp.status === 200 && bp.data.data.ok === true ? ok : bad)('恢复预演 hash 校验', 'files=' + bp.data.data?.manifest.files);
  const payload = path.join(bdir, 'payload', 'data', '..');
  const anyFile = (function find(d){ for (const e of fs.readdirSync(d,{withFileTypes:true})) { const q=path.join(d,e.name); if(e.isDirectory()){const r=find(q); if(r) return r;} else return q; } return null; })(path.join(bdir,'payload'));
  if (anyFile) fs.appendFileSync(anyFile, 'tamper');
  const badBp = await call('POST', '/api/backupv2/restore/preview', { dir: bdir, parts: ['data'] }, authHeaders);
  (badBp.status === 400 && badBp.data.code === 'EBACKUPINVALID' ? ok : bad)('备份 hash 不符被拒', badBp.data.code);
  const ntpl = await call('POST', '/api/notify', { channels: [{ kind: 'inbox', name: '站内信' }], templates: { default: '{{hacker}}' } }, authHeaders);
  (ntpl.status === 200 ? ok : bad)('通知模板保存', 'channels=1');
  const ntplBad = await call('POST', '/api/notify/test', { title: 'x' }, authHeaders);
  (ntplBad.status === 400 && ntplBad.data.code === 'EPERM' ? ok : bad)('通知模板白名单变量', ntplBad.data.code);
  const m1 = await call('POST', '/api/notify/event', { key: 'k1', title: '磁盘告警' }, authHeaders);
  const m2 = await call('POST', '/api/notify/event', { key: 'k1', title: '磁盘告警' }, authHeaders);
  (m1.status === 200 && m2.data.data.merged === true ? ok : bad)('通知 5 分钟合并', 'count=' + m2.data.data.count);
  const role = await call('POST', '/api/access/roles', { user: 'seven', role: 'operator' }, authHeaders);
  const apiTok = await call('POST', '/api/access/tokens', { name: 'ci', role: 'viewer' }, authHeaders);
  const roles = await call('GET', '/api/access/roles', null, authHeaders);
  (role.status === 200 && apiTok.status === 200 && apiTok.data.data.token.startsWith('fbx_') && !roles.data.data.tokens.some((t) => t.hash) ? ok : bad)('角色与 API Token（明文仅返回一次）', 'role=' + role.data.data.assignments.seven);
  const nav119 = await call('GET', '/api/nav', null, authHeaders);
  (nav119.status === 200 && nav119.data.pages.length === 23 && nav119.data.nav.some((p) => p.id === 'access') ? ok : bad)('1.19 导航 23 页与接入页', 'pages=' + (nav119.data.pages || []).length);
  const acc119 = await call('GET', '/api/access/roles', null, authHeaders);
  (acc119.status === 200 && Array.isArray(acc119.data.data.tokens) ? ok : bad)('接入与令牌聚合数据');
  const catalog = acc119.data.data.roles || {};
  (catalog.viewer && Array.isArray(catalog.viewer.perms) && catalog.viewer.perms.length > 0
    && catalog.operator && Array.isArray(catalog.operator.perms)
    && catalog.admin && catalog.admin.perms.includes('*') ? ok : bad)('1.20 角色目录显式 perms', `viewer=${(catalog.viewer?.perms || []).length}`);
  (apiTok.data.data.expiresAt > Date.now() && apiTok.data.data.expiresAt - Date.now() <= 91 * 86400000
    && Array.isArray(apiTok.data.data.permissions) && apiTok.data.data.permissions.length ? ok : bad)('1.20 Token 默认 90 天且固化 perms');
  const legacyName = await call('POST', '/api/access/tokens', { name: 'accept-1.20', role: 'admin' }, authHeaders);
  (legacyName.status === 400 && legacyName.data.code === 'EPERM' ? ok : bad)('1.20 验收/临时 Token 名称被拒', legacyName.data.code);
  const mobile = await call('GET', '/api/dashboard/mobile', null, authHeaders);
  (mobile.status === 200 && mobile.data.metrics && mobile.data.network && !mobile.data.network.ifaces && Array.isArray(mobile.data.volumes) ? ok : bad)('1.20.1 移动端聚合网络且无明细');
  const rel = await call('GET', '/api/release', null, authHeaders);
  (rel.status === 200 && ['pass', 'fail', 'missing', 'invalid', 'stale'].includes(rel.data.data.status) && rel.data.data.gateState ? ok : bad)('1.20.1 发布闸门状态', rel.data.data.gateState || rel.data.data.status);
  const caps = await call('GET', '/api/capabilities', null, authHeaders);
  (caps.data.authMatrix?.length === 4 && caps.data.authMatrix.every((m) => m.apiPrefixes.includes('/api/v1/*') && m.requiresConfirm === true) ? ok : bad)('1.20.1 authMatrix 覆盖四类登录');
  const ready = await call('GET', '/api/readyz', null, authHeaders);
  (ready.data.checks?.fnos && ready.data.checks?.tcp && ready.data.retention?.jobKeepMax === 2000 && ready.data.releaseGate ? ok : bad)('1.20.1 readyz 对齐 compat 并暴露保留水位');
  const procs = await call('GET', '/api/procedures', null, authHeaders);
  (procs.data.procedures.every((p) => typeof p.previewRequired === 'boolean' && Array.isArray(p.requires)) ? ok : bad)('1.20.1 Procedure previewRequired/requires 完整');
  const dashFull = await call('GET', '/api/dashboard?full=1', null, authHeaders);
  const dashDefault = await call('GET', '/api/dashboard', null, authHeaders);
  (dashFull.data.network?.full === true && dashDefault.data.network?.full === false ? ok : bad)('1.20.1 dashboard full=1 显式展开网卡');
  const pv = await call('POST', '/api/apps/deploy/preview', { id: 'jellyfin', port: 18096 }, authHeaders);
  (pv.status === 200 && pv.data.planId && /services:/.test(pv.data.compose || '') ? ok : bad)('应用部署预演生成 planId 与 compose', pv.data.planId || '');
  const plans119 = await call('GET', '/api/ai/plans', null, authHeaders);
  const hasPlan = (plans119.data.plans || []).some((p) => p.id === pv.data.planId);
  (plans119.status === 200 && hasPlan ? ok : bad)('审批队列读取 Procedure 计划', 'plans=' + (plans119.data.plans || []).length);
  const rej = await call('DELETE', '/api/ai/plans/' + pv.data.planId, null, authHeaders);
  (rej.status === 200 && rej.data.discarded ? ok : bad)('审批队列可拒绝计划');
  const wx0 = await call('GET', '/api/weather', null, authHeaders);
  (wx0.status === 200 && wx0.data.enabled === false && wx0.data.hidden === true ? ok : bad)('天气默认关闭且不请求上游');
  const wxBad = await call('PUT', '/api/settings/weather', { enabled: true, city: '成都' }, authHeaders);
  (wxBad.status === 400 && wxBad.data.code === 'ECITY' ? ok : bad)('天气开启但缺坐标被拒', wxBad.data.code);
  const wxOff = await call('PUT', '/api/settings/weather', { enabled: false, city: '成都', lat: 30.6, lon: 104.0, unit: 'C' }, authHeaders);
  (wxOff.status === 200 && wxOff.data.weather.enabled === false ? ok : bad)('天气配置保存且关闭时不发请求');
  const nm1 = notifyMatch({ levels: ['bad'], sources: ['disk'] }, 'cpu', 'warn');
  const nm2 = notifyMatch({ levels: ['warn'], sources: ['cpu'] }, 'cpu', 'warn');
  const nm3 = notifyMatch({ levels: ['warn'], sources: ['disk'] }, 'disk:/vol1', 'warn');
  const nm4 = notifyMatch({}, 'cpu', 'bad');
  (nm1 === false && nm2 === true && nm3 === true && nm4 === true ? ok : bad)('通知级别/来源过滤', JSON.stringify({ nm1, nm2, nm3, nm4 }));
  const nfBad = await call('POST', '/api/alerts/notify', { webhook: '', onAlert: true, quietFrom: '', quietTo: '', levels: [], sources: ['cpu'] }, authHeaders);
  (nfBad.status === 400 && nfBad.data.code === 'ELEVEL' ? ok : bad)('通知路由缺级别被拒', nfBad.data.code);
  const nfBadSrc = await call('POST', '/api/alerts/notify', { webhook: '', onAlert: true, quietFrom: '', quietTo: '', levels: ['warn'], sources: ['nope'] }, authHeaders);
  (nfBadSrc.status === 400 && nfBadSrc.data.code === 'ESOURCE' ? ok : bad)('通知路由未知来源被拒', nfBadSrc.data.code);
  const nfOk = await call('POST', '/api/alerts/notify', { webhook: '', onAlert: true, quietFrom: '', quietTo: '', levels: ['bad', 'warn'], sources: ['cpu', 'disk'] }, authHeaders);
  (nfOk.status === 200 && nfOk.data.notify.levels.length === 2 && nfOk.data.notify.sources.length === 2 ? ok : bad)('通知路由级别/来源保存');
  const weatherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-weather-'));
  fs.mkdirSync(path.join(weatherDir, 'cache'), { recursive: true });
  const wcfg = { enabled: true, city: '成都', lat: 30.6, lon: 104, unit: 'C' };
  const wcacheAt = Date.now() - 11 * 60 * 1000;
  fs.writeFileSync(path.join(weatherDir, 'cache', 'weather.json'), JSON.stringify({ key: '30.600,104.000,C', at: wcacheAt, data: { city: '成都', unit: 'C', temp: 9, daily: [] } }));
  const wctx = { dataDir: weatherDir, store: { get: () => ({ weather: wcfg }) } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  let wstale = null, wexpired = null;
  try {
    wstale = await getWeather(wctx, { at: wcacheAt + 11 * 60 * 1000 });
    wexpired = await getWeather(wctx, { at: wcacheAt + 31 * 60 * 1000 });
  } finally { globalThis.fetch = realFetch; }
  (wstale.stale === true && wstale.temp === 9 && wexpired.unavailable === true ? ok : bad)('天气缓存过期与断网回退', JSON.stringify({ stale: wstale?.stale, temp: wstale?.temp, unavailable: wexpired?.unavailable }));
  const trend = await call('GET', '/api/health/trend', null, authHeaders);
  (trend.status === 200 && Array.isArray(trend.data.data.samples) ? ok : bad)('健康趋势采样', 'samples=' + trend.data.data.samples.length);
  const rendered = renderNotify('{{title}} | {{summary}} | {{target}}', { title: 'T', summary: 'S', target: 'fnbox' });
  let badVar = null;
  try { renderNotify('{{token}}', {}); } catch (e) { badVar = e; }
  (rendered === 'T | S | fnbox' && badVar && badVar.code === 'EPERM' ? ok : bad)('通知模板渲染与白名单', rendered);
  const trendDirect = healthTrend(Array.from({ length: 8 }, (_, i) => ({ at: i, rss: 100 })), { rss: 200 });
  (trendDirect.trend === 'up' && trendDirect.samples.length === 9 ? ok : bad)('健康趋势 RSS 增长判定', trendDirect.trend);
  const badTask = await call('POST', '/api/schedules/nope/catchup', {}, authHeaders);
  (badTask.status === 404 && badTask.data.code === 'ENOTFOUND' ? ok : bad)('补跑任务不存在', badTask.data.code);
  const ref = await call('POST', '/api/media/refresh-all', { reason: 'manual', libraries: [{ id: 'lib-1', name: 'Movies' }] }, authHeaders);
  const ref2 = await call('POST', '/api/media/refresh-all', { reason: 'manual', libraries: [{ id: 'lib-1', name: 'Movies' }] }, authHeaders);
  (ref.status === 200 && ref2.status === 200 && (ref2.data.data?.skipped || []).length >= 1 ? ok : bad)('刷新 60s 去重', 'skipped=' + (ref2.data.data?.skipped || []).length);
  const cand = await fetch(`http://127.0.0.1:${port}${BASE}/api/paths/candidates?tpl=emby`, { headers: authHeaders });
  const candd = await cand.json();
  (cand.status === 200 && Array.isArray(candd.candidates) ? ok : bad)('1.6.0 目录候选 API', 'candidates=' + (candd.candidates || []).length);
  const consent = await call('POST', '/api/media/install', { kind: 'emby', mediaRoot: authDir, imageSource: 'community', communityImage: 'amilys/embyserver:latest' }, authHeaders);
  (consent.status === 403 && consent.data.code === 'EIMAGE_CONSENT' ? ok : bad)('社区镜像未勾免责返回 403 EIMAGE_CONSENT', 'status=' + consent.status);
  const dcfg = await fetch(`http://127.0.0.1:${port}${BASE}/api/docker/config`, { headers: authHeaders });
  const dcfgd = await dcfg.json();
  (dcfg.status === 200 && typeof dcfgd.file === 'string' ? ok : bad)('Docker daemon 配置读取 API', dcfgd.file || '');
  const sz = parseSize('4.752GB');
  (sz === 4752000000 ? ok : bad)('Docker 单位解析', sz + 'B');
  const dfv = parseDfRows('Images space usage:\nREPOSITORY  TAG  IMAGE ID  CREATED  SIZE  SHARED SIZE  UNIQUE SIZE  CONTAINERS\n<none>  <none>  abc123  2 days ago  250MB  100MB  50MB  0\nBuild cache usage: 1GB\nCACHE ID  CACHE TYPE  SIZE  CREATED  LAST USED  USAGE  SHARED\nabc  regular  1MB  2 days ago  1 day ago  1  false');
  (dfv.images.length === 1 && dfv.builder.length === 1 && dfv.builder[0].sizeBytes === 1000000 ? ok : bad)('docker system df -v 解析', 'images=' + dfv.images.length + ' builder=' + dfv.builder.length);

  const od = await call('GET', '/api/ops/openresty/discover', null, authHeaders);
  (od.status === 200 && Array.isArray(od.data.data.candidates) ? ok : bad)('OpenResty 发现接口', 'candidates=' + (od.data.data.candidates || []).length);
  const adBad = await call('POST', '/api/ops/openresty/adopt', { name: 'x', confirm: 'ADOPT nope' }, authHeaders);
  (adBad.status === 400 && adBad.data.code === 'EPERM' ? ok : bad)('接管 OpenResty 需确认词', adBad.data.code);
  const adNone = await call('POST', '/api/ops/openresty/adopt', { name: 'x', confirm: 'ADOPT x' }, authHeaders);
  (adNone.status === 404 && adNone.data.code === 'ENOTFOUND' ? ok : bad)('不存在 OpenResty 明确 404', adNone.data.code);

  const stackId = 'demo';
  fs.mkdirSync(path.join(dataDir, 'stacks', stackId), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'stacks', stackId, 'docker-compose.yml'), 'services:\n  web:\n    image: nginx:alpine\n');
  const osList = await call('GET', '/api/orch/stacks', null, authHeaders);
  const sp = await call('POST', '/api/orch/sync/preview', { stack: stackId, compose: 'services:\n  web:\n    image: nginx: alpine\n' }, authHeaders);
  (osList.status === 200 && sp.status === 200 && sp.data.data.diff.same === false ? ok : bad)('ResourceSync diff 预览', 'added=' + sp.data.data?.diff?.added.length);
  const saBad = await call('POST', '/api/orch/sync/apply', { stack: stackId, compose: 'services:\n  web:\n    image: busybox:latest\n', confirm: 'APPLY nope' }, authHeaders);
  (saBad.status === 400 && saBad.data.code === 'EPERM' ? ok : bad)('ResourceSync 无确认词被拒', saBad.data.code);
  const sa = await call('POST', '/api/orch/sync/apply', { stack: stackId, compose: 'services:\n  web:\n    image: busybox:latest\n', confirm: 'APPLY ' + stackId }, authHeaders);
  const after = fs.readFileSync(path.join(dataDir, 'stacks', stackId, 'docker-compose.yml'), 'utf8');
  (sa.status === 200 && after.includes('busybox') ? ok : bad)('ResourceSync 应用后回读一致', sa.data.data?.backup || '');
  const pp = await call('POST', '/api/orch/procedure/preview', { stack: stackId }, authHeaders);
  (pp.status === 200 && pp.data.data.stages.length === 4 ? ok : bad)('Procedure 四阶段预览', 'stages=' + pp.data.data?.stages.length);
  const mig = await call('POST', '/api/migrate/1panel/snapshot', { sites: [{ domain: 'xinz.fun', port: 443, tls: true }] }, authHeaders);
  (mig.status === 404 ? ok : bad)('1Panel 迁移入口已移除', 'status=' + mig.status);

  const demoJobs = [];
  for (let i = 0; i < 5; i++) demoJobs.push(await call('POST', '/api/jobs', { type: 'demo', title: '并发 ' + i, durationMs: 2400 }, authHeaders));
  await new Promise((r) => setTimeout(r, 500));
  const jl = await call('GET', '/api/jobs', null, authHeaders);
  (jl.data.data && jl.data.data.running <= 3 && jl.data.data.queued >= 2 ? ok : bad)('Job 并发上限 3 与排队', `running=${jl.data.data?.running} queued=${jl.data.data?.queued}`);
  const cancel = await call('POST', `/api/jobs/${demoJobs[0].data.data.job.id}/cancel`, {}, authHeaders);
  await new Promise((r) => setTimeout(r, 800));
  const show = await call('GET', `/api/jobs/${demoJobs[0].data.data.job.id}`, null, authHeaders);
  (show.data.data.job.state === 'canceled' ? ok : bad)('取消 3s 内终态', show.data.data.job.state);
  const ae = await call('GET', '/api/audit?q=' + encodeURIComponent('移入回收站'), null, authHeaders);
  (ae.data.data.list.length > 0 && 'before' in ae.data.data.list[0] && 'after' in ae.data.data.list[0] ? ok : bad)('审计含 before/after', 'count=' + ae.data.data.list.length);
  const badPath = await call('GET', '/api/jobs/not-exist', null, authHeaders);
  (badPath.status === 404 && badPath.data.code === 'ENOTFOUND' ? ok : bad)('统一错误码大写 ENOTFOUND', badPath.data.code);

  /* Root 权限开关 */
  console.log('\n[Root 权限开关]');
  const sec0 = await call('GET', '/api/settings/security', null, authHeaders);
  (sec0.status === 200 && sec0.data.security.enabled === true && typeof sec0.data.security.processRoot === 'boolean' ? ok : bad)('Root 权限状态可读', `enabled=${sec0.data.security?.enabled} processRoot=${sec0.data.security?.processRoot}`);
  const offBad = await call('PUT', '/api/settings/security', { rootEnabled: false }, authHeaders);
  (offBad.status === 400 && offBad.data.code === 'ECONFIRM' ? ok : bad)('关闭 Root 权限需确认词', offBad.data.code);
  const rootOff = await call('PUT', '/api/settings/security', { rootEnabled: false, confirm: 'ROOT_OFF' }, authHeaders);
  (rootOff.status === 200 && rootOff.data.security.enabled === false ? ok : bad)('Root 权限可关闭', `closed=${rootOff.data.closedTerminals}`);
  const rootAfterOff = await call('GET', '/api/files?scope=root&path=%2F', null, authHeaders);
  (rootAfterOff.status === 403 && rootAfterOff.data.code === 'EROOTDISABLED' ? ok : bad)('关闭后根目录层被拒', 'status=' + rootAfterOff.status);
  const termAfterOff = await call('POST', '/api/terminal', {}, authHeaders);
  (termAfterOff.status === 403 && termAfterOff.data.code === 'EROOTDISABLED' ? ok : bad)('关闭后终端被拒', 'status=' + termAfterOff.status);
  const dockerAfterOff = await call('POST', '/api/docker/images/pull', { image: 'alpine:3.20' }, authHeaders);
  (dockerAfterOff.status === 403 && dockerAfterOff.data.code === 'EROOTDISABLED' ? ok : bad)('关闭后镜像拉取被拒', 'status=' + dockerAfterOff.status);
  const backupAfterOff = await call('POST', '/api/backups/x/run', { id: 'x' }, authHeaders);
  (backupAfterOff.status === 403 && backupAfterOff.data.code === 'EROOTDISABLED' ? ok : bad)('关闭后备份任务被拒', 'status=' + backupAfterOff.status);
  const rootsAfterOff = await call('POST', '/api/settings', { roots: ['/'] }, authHeaders);
  (rootsAfterOff.status === 403 && rootsAfterOff.data.code === 'EROOTDISABLED' ? ok : bad)('关闭后修改授权目录被拒', 'status=' + rootsAfterOff.status);
  const updateAfterOff = await call('POST', '/api/update/apply', { confirm: 'UPDATE_FNBOX' }, authHeaders);
  (updateAfterOff.status === 403 && updateAfterOff.data.code === 'EROOTDISABLED' ? ok : bad)('关闭后自动更新被拒', 'status=' + updateAfterOff.status);
  const rootOn = await call('PUT', '/api/settings/security', { rootEnabled: true, confirm: 'ROOT_ON' }, authHeaders);
  (rootOn.status === 200 && rootOn.data.security.enabled === true ? ok : bad)('Root 权限可重新开启', '');
  const rootAfterOn = await call('GET', '/api/files?scope=root&path=%2F', null, authHeaders);
  (rootAfterOn.status === 200 ? ok : bad)('开启后根目录层恢复', 'status=' + rootAfterOn.status);

  /* M9 纯函数与聚合 */
  console.log('\n[M9 单元]');
  const fnosStatus = { host: '192.168.3.20', port: 5666 };
  (fnosWebOrigin({ headers: { host: '127.0.0.1:8621' } }, fnosStatus, 'https://www.xinz.fun') === 'https://www.xinz.fun' ? ok : bad)('浏览器 origin 覆盖反代 scheme', fnosWebOrigin({ headers: { host: '127.0.0.1:8621' } }, fnosStatus, 'https://www.xinz.fun'));
  (fnosBrowserLoginUrl({ headers: { host: '192.168.3.20:5666' } }, fnosStatus) === 'http://192.168.3.20:5666/' ? ok : bad)('fnOS 5666 原端口不被降级', fnosBrowserLoginUrl({ headers: { host: '192.168.3.20:5666' } }, fnosStatus));
  (fnosBrowserLoginUrl({ headers: { host: '192.168.3.20:8621' } }, fnosStatus) === 'http://192.168.3.20:5666/' ? ok : bad)('fnbox 8621 回落 fnOS 5666', fnosBrowserLoginUrl({ headers: { host: '192.168.3.20:8621' } }, fnosStatus));
  (fnosBrowserLoginUrl({ headers: { host: 'www.xinz.fun:5667' } }, fnosStatus, 'https://www.xinz.fun:5667') === 'http://www.xinz.fun:5666/' ? ok : bad)('影视端口 5667 回到 fnOS 5666', fnosBrowserLoginUrl({ headers: { host: 'www.xinz.fun:5667' } }, fnosStatus, 'https://www.xinz.fun:5667'));
  const m9dir = path.join(tmpRoot, 'm9');
  fs.mkdirSync(m9dir, { recursive: true });
  const csvText = 'start,end,country,province,lat,lon\n198.51.100.0,198.51.100.255,中国,四川省,30.67,104.06\n203.0.113.0,203.0.113.255,中国,北京市,39.9,116.4\n';
  const parsedRows = parseCsv(csvText);
  (parsedRows.length === 2 && parsedRows[0].start === 3325256704 ? ok : bad)('CSV 解析 uint32 与表头', `rows=${parsedRows.length}`);
  const geoFile = path.join(m9dir, 'regions.csv'); fs.writeFileSync(geoFile, csvText);
  const gg = createGeo(geoFile);
  (gg.lookup('198.51.100.7')?.province === '四川省' ? ok : bad)('归属地二分命中', gg.lookup('198.51.100.7')?.province);
  (gg.lookup('8.8.8.8') === null ? ok : bad)('归属地未命中 unknown', 'null');
  (ipv4ToInt('255.255.255.255') === 4294967295 ? ok : bad)('uint32 边界', String(ipv4ToInt('255.255.255.255')));
  (realIp('10.0.0.1', '1.2.3.4', []) === '10.0.0.1' ? ok : bad)('未配可信代理不采信 XFF', 'remote_addr');
  (realIp('10.0.0.1', '1.2.3.4', ['10.0.0.0/8']) === '1.2.3.4' ? ok : bad)('可信代理才采信 XFF', '1.2.3.4');
  (inCidrs('172.17.0.5', ['172.17.0.0/16']) && !inCidrs('172.18.0.5', ['172.17.0.0/16']) ? ok : bad)('CIDR 匹配', '172.17/16');
  const logFile = path.join(m9dir, 'access.log');
  fs.writeFileSync(logFile, 'a\nb\n');
  const rr = createReader(); let got = []; rr.poll([logFile], (l) => got.push(l));
  await new Promise((r) => setTimeout(r, 180));
  fs.appendFileSync(logFile, 'c\n'); rr.poll([logFile], (l) => got.push(l));
  await new Promise((r) => setTimeout(r, 180));
  fs.appendFileSync(logFile, 'partial'); rr.poll([logFile], (l) => got.push(l));
  await new Promise((r) => setTimeout(r, 180));
  fs.appendFileSync(logFile, 'done\n'); rr.poll([logFile], (l) => got.push(l));
  (got.length === 4 && got[3] === 'partialdone' ? ok : bad)('增量读取与半行回退', got.join(','));
  const rag = createAggregator({ dir: m9dir, retentionDays: 7, now: () => Date.now() });
  const nowTs = Date.now();
  for (let i = 0; i < 35; i++) rag.ingest({ ts: nowTs, code: 'c' + i, country: '中国', province: 'p' + i, lat: 20 + i, lon: 100, pv: 1, uniq: true, blocked: i % 7 === 0, ip: '198.51.100.7' });
  const tk = rag.tick();
  (tk.regions.length === 30 && tk.other.pv === 5 && Buffer.byteLength(JSON.stringify(tk)) <= 8192 ? ok : bad)('tick top30 + other / ≤8KB', `regions=${tk.regions.length} other=${tk.other.pv} bytes=${Buffer.byteLength(JSON.stringify(tk))}`);
  const m9sm = rag.summary('5m', 'block', 'world');
  (m9sm.total === 5 && m9sm.regions.length === 5 && m9sm.series.length === 60 ? ok : bad)('拦截档只换计数与配色语义', `block=${m9sm.total} series=${m9sm.series.length}`);

  setRootEnabled(false);
  let dockerReadOk = true;
  try { assertCommandAllowed('docker', ['ps', '-a']); } catch { dockerReadOk = false; }
  (dockerReadOk ? ok : bad)('关闭后 Docker 只读命令放行', 'docker ps');
  let dockerWriteBlocked = false;
  try { assertCommandAllowed('docker', ['run', 'alpine']); } catch (e) { dockerWriteBlocked = e.code === 'EROOTDISABLED'; }
  (dockerWriteBlocked ? ok : bad)('关闭后 Docker 变更被拒', 'docker run');
  let systemBlocked = false;
  try { assertCommandAllowed('systemctl', ['restart', 'docker']); } catch (e) { systemBlocked = e.code === 'EROOTDISABLED'; }
  (systemBlocked ? ok : bad)('关闭后 systemctl 被拒', 'systemctl');
  let findBlocked = false;
  try { assertCommandAllowed('find', ['/', '-delete']); } catch (e) { findBlocked = e.code === 'EROOTDISABLED'; }
  (findBlocked ? ok : bad)('关闭后 find 变更被拒', 'find -delete');
  let ipSetBlocked = false;
  try { assertCommandAllowed('ip', ['link', 'set', 'eth0', 'down']); } catch (e) { ipSetBlocked = e.code === 'EROOTDISABLED'; }
  (ipSetBlocked ? ok : bad)('关闭后 ip 变更被拒', 'ip link set');
  let ipShowOk = true;
  try { assertCommandAllowed('ip', ['addr', 'show']); } catch { ipShowOk = false; }
  (ipShowOk ? ok : bad)('关闭后 ip 只读查询放行', 'ip addr show');
  setRootEnabled(true);

  cleanup();
  finish();
}

function cleanup() {
  try { child && child.kill('SIGTERM'); } catch {}
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
}

function finish() {
  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  setTimeout(() => process.exit(fail ? 1 : 0), 200);
}

main().catch((e) => {
  bad('自检异常', e.message);
  cleanup();
  finish();
});
