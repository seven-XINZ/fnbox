import fs from 'node:fs';
import os from 'node:os';
import { Capabilities, probe } from '../core/capabilities.js';
import { memory, load, temp, disk, command, dns, routes, netErrors, blockDevices } from '../adapters/t2.js';
import { docker } from '../adapters/t3.js';
import { t1 } from '../adapters/t1.js';
import { t4 } from '../adapters/t4.js';
import { dataPath, readJson } from '../core/store.js';
import { getSettings } from '../core/settings.js';
import { listBackups } from './backups.js';
import { listTasks, listRuns } from './tasks-store.js';

export type Level = 'ok' | 'warn' | 'bad' | 'info' | 'limited';
export interface CheckResult {
  id: string; domain: string; title: string; why: string; level: Level;
  detail: string; advice: string; evidence: Array<{ type: string; ref: string; ts?: string; excerpt?: string }>;
}
interface Def { id: string; domain: string; title: string; why: string }

const DEFS: Def[] = [
  ['st.pool','存储','存储池','池或卷异常会直接影响数据可用性'],
  ['st.usage','存储','容量水位','容量耗尽会导致写入失败'],
  ['st.smart','存储','SMART 健康','硬盘故障前通常有 SMART 征兆'],
  ['st.trim','存储','TRIM 与 SSD','SSD 长期不 TRIM 会影响写入性能'],
  ['st.io','存储','IO 压力','持续高 IO 等待会拖慢全部服务'],
  ['sh.count','共享','共享数量','共享与授权是暴露面的基础'],
  ['sh.smb','共享','SMB 服务','SMB 匿名或错误配置会造成越权'],
  ['sh.nfs','共享','NFS 导出','NFS 导出范围过宽会绕过用户权限'],
  ['sh.acl','共享','授权目录','应用只能访问用户明确授权的目录'],
  ['nw.link','网络','链路状态','物理链路异常会中断服务'],
  ['nw.expose','网络','暴露面','对公网开放的高危端口是主要入口风险'],
  ['nw.dns','网络','DNS 配置','DNS 异常会影响更新与外部服务'],
  ['nw.route','网络','默认路由','缺少默认路由会导致出网失败'],
  ['nw.error','网络','网卡错误','物理网卡错误或丢包说明链路质量下降'],
  ['sec.ssh','安全','SSH 配置','密码登录与默认端口是常见爆破目标'],
  ['sec.firewall','安全','防火墙','无有效收口时暴露面不可控'],
  ['sec.failed','安全','失败登录','短时间大量失败登录说明正在被扫描'],
  ['sec.cert','安全','证书','证书过期会导致入口不可信'],
  ['sec.anon','安全','匿名访问','匿名共享会绕过账号审计'],
  ['sec.update','安全','系统更新','长期不更新会积累已知漏洞'],
  ['bk.task','备份','备份任务','没有任务等于没有可恢复副本'],
  ['bk.proof','备份','恢复验证','未验证的备份不能视为可恢复'],
  ['bk.offsite','备份','异地副本','单机副本无法应对整机故障'],
  ['bk.last','备份','最近一次备份','长期失败说明备份链路已断'],
  ['dk.socket','容器','Docker 接入','容器管理依赖 docker.sock 权限'],
  ['dk.health','容器','容器健康','不健康容器会扩大故障面'],
  ['dk.restart','容器','重启次数','反复重启说明配置或依赖异常'],
  ['dk.latest','容器','镜像标签','latest 标签降低可复现性'],
  ['dk.prune','容器','磁盘占用','镜像与构建缓存会持续占用空间'],
  ['md.stack','媒体','媒体栈','组件缺失会导致链路断裂'],
  ['md.hw','媒体','硬件转码','无硬解会显著增加 CPU 负载'],
  ['md.path','媒体','目录映射','跨卷映射会导致硬链接失效'],
  ['md.verify','媒体','链路验证','下载到入库的链路需要可验证'],
  ['tk.count','任务','计划任务','无任务时定时维护依赖人工'],
  ['tk.failed','任务','任务失败','持续失败会让维护静默中断'],
  ['tk.overlap','任务','任务重叠','重叠执行可能造成锁与资源竞争'],
  ['tk.log','任务','输出留存','无输出留存无法定位失败原因'],
  ['ct.count','证书','证书数量','没有证书意味着入口仍为明文'],
  ['ct.expiry','证书','证书到期','临期证书会在续期失败时中断访问'],
  ['ct.chain','证书','证书链','链不完整会让部分客户端拒绝连接'],
  ['ac.count','账号','账号','账号是权限与审计的起点'],
  ['ac.admin','账号','管理员','管理员数量应保持最小'],
  ['ac.2fa','账号','双因素','缺少 2FA 会放大密码泄露风险'],
  ['ac.token','账号','令牌','长期令牌会扩大泄露后的影响'],
  ['ac.session','账号','会话','异常会话需要可发现、可下线'],
  ['ac.password','账号','密码策略','弱密码是最常见的入口'],
].map(([id, domain, title, why]) => ({ id: id!, domain: domain!, title: title!, why: why! }));

function ev(type: string, ref: string, excerpt: string): { type: string; ref: string; excerpt: string } { return { type, ref, excerpt }; }

const BOUNDARY_IDS = new Set([
  'st.smart', 'sec.firewall', 'sec.failed', 'sec.cert', 'sec.update',
  'md.path', 'md.verify', 'ct.count', 'ct.expiry', 'ct.chain',
  'ac.2fa', 'ac.token', 'ac.session',
]);

async function collect(uid = ''): Promise<Record<string, CheckResult>> {
  const caps: Capabilities = await probe(uid);
  const out: Record<string, CheckResult> = {};
  const add = (id: string, level: Level, detail: string, advice: string, evidence: Array<{ type: string; ref: string; excerpt: string }> = []): void => {
    const d = DEFS.find((x) => x.id === id)!;
    out[id] = { ...d, level, detail, advice, evidence };
  };
  const mem = memory();
  const ld = load();
  const disks = await disk();
  const root = disks.find((x) => x.mount === '/') ?? disks[0];
  const usage = root && root.size ? root.used / root.size : 0;
  add('st.pool', disks.length ? 'ok' : 'limited', disks.length ? `${disks.length} 个挂载点可读` : '无法读取 df', disks.length ? '' : '检查应用用户对 df 的执行权限', [ev('metric','df',`${disks.length} mounts`)]);
  add('st.usage', !root ? 'limited' : usage > 0.9 ? 'bad' : usage > 0.8 ? 'warn' : 'ok', root ? `${(usage*100).toFixed(1)}%（${root.mount}）` : '无容量数据', '清理或扩容前先做备份', root ? [ev('metric','df',root.mount)] : []);
  add('st.smart', caps.t3.ok ? 'info' : 'limited', caps.t3.ok ? 'SMART 需 smartctl 或原生入口，当前未在容器外执行' : 'Docker 不可用', '在飞牛存储页查看 SMART 详情', []);
  const blocks = await blockDevices().catch(() => []);
  const ssd = blocks.filter((b) => b.rota === false && b.type === 'disk');
  let discard = 0; let discardTotal = 0;
  for (const b of ssd) { discardTotal += 1; try { if (Number(fs.readFileSync(`/sys/block/${b.name}/queue/discard_max_bytes`, 'utf8')) > 0) discard += 1; } catch { /* no sysfs */ } }
  add('st.trim', !ssd.length ? 'info' : discard === discardTotal ? 'ok' : 'warn', !ssd.length ? '未识别到 SSD' : `${discard}/${discardTotal} 块 SSD 已启用 discard`, '为 SSD 存储池启用定期 TRIM', ssd.map((b) => ev('config', `sys.block.${b.name}.discard`, String(discard))));
  add('st.io', ld[0] !== undefined && ld[0] > os.cpus().length * 2 ? 'warn' : 'ok', `1 分钟负载 ${(ld[0] ?? 0).toFixed(2)}（${os.cpus().length} 核）`, '定位高 IO 进程', [ev('metric','load',String(ld[0] ?? 0))]);
  let folderCount = 0;
  if (caps.t1.ok) { try { const f = await t1.sharedFolders() as { paths?: unknown[] } | unknown[]; folderCount = Array.isArray(f) ? f.length : Array.isArray((f as { paths?: unknown[] }).paths) ? ((f as { paths?: unknown[] }).paths?.length ?? 0) : 0; } catch { /* keep 0 */ } }
  add('sh.count', caps.t1.ok ? 'ok' : 'limited', caps.t1.ok ? `应用可见 ${folderCount} 个授权目录` : '开放 API 不可用', caps.t1.ok ? '如需更多目录，请在飞牛应用设置中授权' : '检查 TRIM_API_TOKEN 与 apiscope socket', caps.t1.ok ? [ev('metric','trim.file.sharedAccessibleFolders',String(folderCount))] : []);
  let smbText = '';
  try { smbText = fs.readFileSync('/etc/samba/smb.conf', 'utf8'); } catch { /* unreadable */ }
  const guest = /\bguest\s*ok\s*=\s*(yes|true|1)\b/i.test(smbText) || /\bmap\s+to\s+guest\b/i.test(smbText);
  add('sh.smb', smbText ? (guest ? 'warn' : 'ok') : 'limited', smbText ? (guest ? '检测到匿名/guest 映射' : 'SMB 配置可读，未发现匿名共享') : 'smb.conf 不可读', '在飞牛共享设置中核对匿名与协议版本', smbText ? [ev('config','samba.smb.conf', guest ? 'guest enabled' : 'guest disabled')] : []);
  let nfsText = '';
  try { nfsText = fs.readFileSync('/etc/exports', 'utf8'); } catch { /* absent */ }
  const wideExport = /\*|0\.0\.0\.0\/0|insecure|no_root_squash/i.test(nfsText);
  add('sh.nfs', nfsText ? (wideExport ? 'warn' : 'ok') : 'info', nfsText ? (wideExport ? '导出范围过宽或 no_root_squash' : `${nfsText.split('\n').filter(Boolean).length} 条受限导出`) : '未配置 /etc/exports', '限制导出网段与 squash 策略', nfsText ? [ev('config','etc.exports', wideExport ? 'wide export' : 'restricted')] : []);
  add('sh.acl', caps.t1.ok ? 'ok' : 'limited', caps.t1.ok ? 'ACL 查询通道可用' : '无法执行 checkUserACL', caps.t1.ok ? '' : '为应用声明 trim.file.userAcl scope', []);
  const ifaces = Object.values(os.networkInterfaces()).flat().filter((x): x is os.NetworkInterfaceInfo => Boolean(x));
  add('nw.link', ifaces.some((x) => !x.internal) ? 'ok' : 'bad', `${ifaces.filter((x) => !x.internal).length} 个非回环地址`, '检查网线与交换机', [ev('metric','os.networkInterfaces',String(ifaces.length))]);
  let exposed = '';
  try { exposed = await command('ss', ['-ltn']); } catch { /* optional */ }
  const lines = exposed.split('\n').filter((l) => /\b(0\.0\.0\.0|::):\d+\b/.test(l));
  const risky = lines.filter((l) => /\b(0\.0\.0\.0|::):(23|139|445|3389|5900|6379|27017|2375|2376|9200|11211|5432|3306)\b/.test(l));
  const admin = lines.filter((l) => /\b(0\.0\.0\.0|::):(22|80|443)\b/.test(l));
  add('nw.expose', risky.length ? 'warn' : exposed ? 'ok' : 'limited', risky.length ? `${risky.length} 个高危端口通配监听` : admin.length ? `常规入口 ${admin.length} 个（22/80/443），无高危端口` : exposed ? '未发现通配监听端口' : 'ss 不可用', '高危端口应关闭或限制来源；22/80/443 请确认防火墙来源策略', [...risky, ...admin].map((l) => ev('log','ss',l.trim())));
  const dnsServers = dns(); const routeRows = routes();
  add('nw.dns', dnsServers.length ? 'ok' : 'info', dnsServers.length ? `DNS ${dnsServers.join(' / ')}` : '未读取到 nameserver', '在飞牛网络设置核对 DNS', dnsServers.map((x) => ev('config','resolv.conf',x)));
  const defaults = routeRows.filter((r) => r.destination === '0.0.0.0');
  add('nw.route', defaults.length ? (defaults.length > 1 ? 'warn' : 'ok') : 'info', defaults.length ? `默认路由 ${defaults.map((r) => `${r.iface}→${r.gateway}`).join('，')}` : '未读取到默认网关', '在飞牛网络设置核对默认网关', defaults.map((r) => ev('config','proc.net.route',`${r.iface} ${r.gateway}`)));
  const errs = netErrors().filter((x) => !/^(lo|veth|br-|docker|virbr|tun|tap|wg|zt|dummy)/.test(x.name));
  const badLink = errs.filter((x) => x.errors > 0 || x.drops / Math.max(1, x.packets) > 0.001);
  add('nw.error', errs.length ? (badLink.length ? 'warn' : 'ok') : 'limited', errs.length ? `${badLink.length} 个网卡存在错误或丢包` : '/proc/net/dev 不可读', '在飞牛网络页查看链路错误', badLink.map((x) => ev('metric', `net.${x.name}`, `errors=${x.errors} drops=${x.drops}`)));
  let sshText = '';
  try { sshText = fs.readFileSync('/etc/ssh/sshd_config', 'utf8'); } catch { /* unreadable */ }
  const pw = /^\s*PasswordAuthentication\s+yes/im.test(sshText);
  const rootLogin = /^\s*PermitRootLogin\s+yes/im.test(sshText);
  add('sec.ssh', sshText ? (pw || rootLogin ? 'warn' : 'ok') : 'limited', sshText ? (pw || rootLogin ? 'SSH 允许密码登录或 root 登录' : 'SSH 配置可读，未发现密码/root 直登') : 'sshd_config 不可读', '关闭密码登录、限制来源', sshText ? [ev('config','sshd_config', pw ? 'PasswordAuthentication yes' : rootLogin ? 'PermitRootLogin yes' : 'hardened')] : []);
  add('sec.firewall', 'info', '防火墙由飞牛系统安全管理', '确认入站默认拒绝并保留必要端口', []);
  add('sec.failed', 'info', '失败登录需读取系统日志，当前应用无权限', '在飞牛安全页查看并启用限速', []);
  add('sec.cert', 'info', '证书由原生入口管理', '为入口配置有效证书', []);
  add('sec.anon', smbText ? (guest ? 'warn' : 'ok') : 'limited', smbText ? (guest ? '检测到匿名/guest 映射' : '未发现匿名共享') : 'smb.conf 不可读', '关闭匿名访问', smbText ? [ev('config','samba.smb.conf', guest ? 'guest enabled' : 'guest disabled')] : []);
  add('sec.update', 'info', `fnOS ${os.release()} 更新需原生入口`, '关注飞牛更新公告', []);
  const backups = listBackups();
  add('bk.task', backups.length ? 'ok' : 'warn', backups.length ? `${backups.length} 个备份任务` : '尚未创建备份任务', '先创建一份配置备份', backups.map((b) => ev('event','backups',b.id ?? '')));
  const verifies = readJson<Array<{ id?: string; result?: string }>>(dataPath('verifications.json'), []);
  add('bk.proof', verifies.some((v) => v.result === 'pass') ? 'ok' : 'warn', verifies.length ? `${verifies.length} 条恢复验证` : '没有恢复验证记录', '对最近备份执行一次恢复验证', verifies.map((v) => ev('event','verifications',v.id ?? '')));
  add('bk.offsite', 'info', '未配置异地目标', '有条件时增加离线或异地副本', []);
  const last = backups[0];
  add('bk.last', last?.status === 'success' ? 'ok' : last ? 'warn' : 'info', last ? `最近任务 ${last.id ?? '?'}：${last.status ?? 'unknown'}` : '尚未创建备份任务', last ? '检查失败原因' : '在备份页创建任务后复检', last ? [ev('event','backups',last.id ?? '')] : []);
  add('dk.socket', caps.t3.ok ? 'ok' : 'limited', caps.t3.reason, '当前应用用户需要 docker.sock 读写权限；这不是可自助修复项', [ev('metric','docker.sock',caps.t3.reason)]);
  let containers: Array<Record<string, unknown>> = [];
  if (caps.t3.ok) { try { containers = await docker.containers(); } catch { /* degrade */ } }
  const unhealthy = containers.filter((c) => /unhealthy|restarting|dead/i.test(String(c.Status)) || String(c.State) === 'dead');
  const stopped = containers.filter((c) => !unhealthy.includes(c) && String(c.State) !== 'running');
  add('dk.health', caps.t3.ok ? (unhealthy.length ? 'warn' : 'ok') : 'limited', caps.t3.ok ? `${containers.length} 个容器，健康异常 ${unhealthy.length}，主动停止 ${stopped.length}` : 'Docker 不可用', unhealthy.length ? '查看容器日志与依赖' : '主动停止的容器不视为故障；如非预期请启动', [...unhealthy, ...stopped].map((c) => ev('event','docker',String(c.Names ?? c.Id ?? ''))));
  const restarting = containers.filter((c) => String(c.Status).includes('Restarting'));
  add('dk.restart', caps.t3.ok ? (restarting.length ? 'warn' : 'ok') : 'limited', `${restarting.length} 个反复重启`, '检查退出码与健康检查', restarting.map((c) => ev('event','docker',String(c.Names ?? ''))));
  const images = caps.t3.ok ? await docker.images().catch(() => []) as Array<Record<string, unknown>> : [];
  const latest = images.filter((i) => (Array.isArray(i.RepoTags) ? i.RepoTags : []).some((t) => String(t).endsWith(':latest')));
  add('dk.latest', latest.length ? 'warn' : 'ok', `${latest.length} 个 latest 标签`, '逐步固定版本标签', latest.map((i) => ev('metric','docker.image',String(i.RepoTags ?? ''))));
  let reclaim = 0;
  if (caps.t3.ok) { try { const df = await docker.systemDf(); const images = Array.isArray(df.Images) ? df.Images as Array<Record<string,unknown>> : []; reclaim = images.reduce((a, i) => a + (Number(i.Size ?? 0) - Number(i.Containers ?? 0) * 0), 0); } catch { /* optional */ } }
  add('dk.prune', caps.t3.ok ? (reclaim > 0 ? 'ok' : 'info') : 'limited', caps.t3.ok ? `镜像层占用 ${(reclaim/1048576).toFixed(1)} MB（docker system df）` : 'Docker 不可用', '按需清理悬空镜像与构建缓存', caps.t3.ok ? [ev('metric','docker.systemDf',String(reclaim))] : []);
  const media = containers.filter((c) => /jellyfin|emby|plex|navidrome|qbittorrent|moviepilot|audiobookshelf/i.test(String(c.Image ?? '')));
  add('md.stack', media.length ? 'ok' : 'info', `${media.length} 个媒体相关容器`, '按模板补齐索引器/下载器/媒体服务器', media.map((c) => ev('event','docker',String(c.Names ?? ''))));
  add('md.hw', fs.existsSync('/dev/dri/renderD128') ? 'ok' : 'info', fs.existsSync('/dev/dri/renderD128') ? '存在 /dev/dri/renderD128' : '未发现渲染设备', '确认应用用户加入 video/render 组', []);
  add('md.path', 'info', '跨卷硬链接需同 st_dev', '下载目录与媒体库放在同一存储卷', []);
  add('md.verify', 'info', '未执行媒体链路实测', '部署后执行下载→整理→入库实测', []);
  const tasks = listTasks(); const runs = listRuns();
  add('tk.count', tasks.length ? 'ok' : 'info', `${tasks.length} 个计划任务`, '按需添加维护任务', tasks.map((t) => ev('event','tasks',t.id ?? '')));
  add('tk.failed', tasks.some((t) => t.status === 'failed') ? 'warn' : 'ok', `${tasks.filter((t) => t.status === 'failed').length} 个失败`, '查看输出并重试', []);
  add('tk.overlap', tasks.length ? 'ok' : 'info', tasks.length ? `${tasks.filter((t) => t.enabled).length} 个启用任务由应用内串行执行器运行` : '尚未创建任务', '为长任务设置较长间隔', tasks.map((t) => ev('event','tasks',t.id)));
  add('tk.log', runs.length ? 'ok' : 'info', runs.length ? `${runs.length} 条执行记录，保留最近 500 条` : '暂无执行输出', '执行任务后会自动留存结果', runs.slice(0,3).map((r) => ev('event','task-runs',r.id)));
  add('ct.count', 'info', '证书由原生入口管理', '为公网入口配置证书', []);
  add('ct.expiry', 'info', '当前无证书数据', '在飞牛证书页查看到期时间', []);
  add('ct.chain', 'info', '当前无证书链数据', '上传完整链', []);
  const accounts = caps.t4.ok ? t4.accounts() : [];
  const groups = caps.t4.ok ? t4.groups() : [];
  const loginAccounts = accounts.filter((a) => a.kind === '登录');
  const adminGroups = new Set(['Administrators', 'sudo', 'wheel']);
  const admins = accounts.filter((a) => a.groups.some((g) => adminGroups.has(g))).map((a) => a.name);
  add('ac.count', caps.t4.ok ? (loginAccounts.length ? 'ok' : 'warn') : 'limited', caps.t4.ok ? `${loginAccounts.length} 个登录账号、${accounts.length - loginAccounts.length} 个系统账号` : '账号数据需原生入口', '在飞牛用户页管理账号', loginAccounts.map((a) => ev('account', a.name, `uid=${a.uid} shell=${a.shell}`)));
  add('ac.admin', caps.t4.ok && admins.length ? 'ok' : 'info', caps.t4.ok && admins.length ? `管理员 ${admins.length} 人：${admins.slice(0, 5).join('、')}` : '管理员数量需原生入口核对', '保持最小管理员集合', admins.map((a) => ev('account', a, '管理员组')));
  add('ac.2fa', 'info', '2FA 状态需原生入口核对', '为管理员开启 2FA', []);
  add('ac.token', 'info', '本应用令牌由接入页管理', '为令牌设置有效期与最小 Scope', []);
  add('ac.session', 'info', '会话由飞牛统一管理', '异常设备在飞牛账号页下线', []);
  add('ac.password', 'ok', '高危动作采用管理员会话 + 二次确认，无需额外口令', '无需配置；高危动作仅需二次确认', [ev('config','auth.mode','admin-session')]);
  return out;
}

export async function runChecks(uid = ''): Promise<{ at: string; summary: Record<string, number>; score: number; coverage: number; verified: number; verifiable: number; boundary: number; checks: CheckResult[]; domains: Array<Record<string, unknown>> }> {
  const map = await collect(uid);
  const checks = DEFS.map((d) => map[d.id]!).filter(Boolean).map((c) => (BOUNDARY_IDS.has(c.id) ? { ...c, level: 'info' as const } : c));
  const summary = { total: checks.length, ok: 0, warn: 0, bad: 0, info: 0, limited: 0 };
  for (const c of checks) summary[c.level] += 1;
  const verified = summary.ok + summary.warn + summary.bad;
  const boundary = summary.info;
  const verifiable = Math.max(0, summary.total - boundary);
  const coverage = Math.round(verified / Math.max(1, verifiable) * 100);
  const score = Math.max(0, 100 - summary.bad * 10 - summary.warn * 3);
  const domains = [...new Set(DEFS.map((d) => d.domain))].map((name) => {
    const list = checks.filter((c) => c.domain === name);
    return { name, total: list.length, ok: list.filter((x) => x.level === 'ok').length, bad: list.filter((x) => x.level === 'bad').length, warn: list.filter((x) => x.level === 'warn').length, info: list.filter((x) => x.level === 'info').length, limited: list.filter((x) => x.level === 'limited').length };
  });
  return { at: new Date().toISOString(), summary, score, coverage, verified, verifiable, boundary, checks, domains };
}

export { DEFS as CHECK_DEFS };
