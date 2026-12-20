import crypto from 'node:crypto';
import { PLAN_TTL_MS } from '../config.js';
import { AppError } from '../core/errors.js';
import { dataPath, readJson, writeJson, audit, change } from '../core/store.js';
import { openPlanParams, redactPlanParams, sealPlanParams } from '../core/plan-secrets.js';
import { matchPlanExecutor } from '../core/plan-executor-registry.js';
import './plan-executors.js';
import { probe, clearCapabilityCache } from '../core/capabilities.js';
import { docker } from '../adapters/t3.js';
import { getSettings, saveSettings, publicSettings, Settings } from '../core/settings.js';
import { migrateAiCredentials, upsertCredential } from './credentials.js';
import { clearNotifyWebhook, saveNotifyWebhook } from './notify-channels.js';
import { t1 } from '../adapters/t1.js';
import { safePath, movePath, copyPath } from '../core/fs-safe.js';
import { createTask, updateTask, deleteTask, runTask } from './tasks.js';
import { listTasks } from './tasks-store.js';
import { createBackup, verifyBackup, listBackups } from './backups.js';
import { moveToTrash, restoreTrash, purgeTrash, listTrash } from './files.js';
import fs from 'node:fs';
import path from 'node:path';

export interface Plan {
  id: string; kind: string; target: string; params: Record<string, unknown>;
  risk: Risk; summary: string; diff: unknown; impacts: string[]; etaSec: number;
  rollback: string; actor: string; createdAt: string; expiresAt: string; resourceVersion: string; mobile?: boolean;
  state: 'planned' | 'applied' | 'failed' | 'canceled'; result?: unknown; error?: { code: string; message: string };
  canceledAt?: string; canceledBy?: string; cancelReason?: string;
}
const FILE = dataPath('plans.json');
let plans: Plan[] = readJson<Plan[]>(FILE, []);
const IDEM_FILE = dataPath('idem.json');
const idem = new Map<string, string>(Object.entries(readJson<Record<string, string>>(IDEM_FILE, {})));
function persistIdem(): void {
  const entries = [...idem.entries()].slice(-200);
  writeJson(IDEM_FILE, Object.fromEntries(entries));
}

function persist(): void {
  plans = plans.slice(-500);
  // 内存中的计划可能在执行期被解密；落盘前统一密封敏感参数，避免私钥/令牌明文进入 plans.json。
  const diskPlans = plans.map((plan) => ({
    ...plan,
    params: sealPlanParams(plan.params) as Record<string, unknown>,
    diff: sealPlanParams(plan.diff),
  }));
  writeJson(FILE, diskPlans);
}

export function publicPlan(plan: Plan): Plan {
  return {
    ...plan,
    params: redactPlanParams(plan.params) as Record<string, unknown>,
    diff: redactPlanParams(plan.diff),
  };
}

export type Risk = 'green' | 'yellow' | 'red' | 'black';
interface RiskDef { risk: Risk; implemented: boolean }
const risk = (r: Risk, implemented = false): RiskDef => ({ risk: r, implemented });
const RISK: Record<string, RiskDef> = {
  // legacy 2.x actions, still implemented
  'docker.container.start': risk('yellow', true), 'docker.container.stop': risk('red', true), 'docker.container.restart': risk('red', true),
  'alerts.ack': risk('green', true), 'alerts.close': risk('green', true), 'settings.update': risk('yellow', true),
  'guard.add': risk('yellow', true), 'guard.remove': risk('green', true), 'files.deleteShared': risk('red', true), 'task.run': risk('green', true),
  'alerts.rule.create': risk('yellow', true), 'alerts.rule.update': risk('yellow', true), 'alerts.rule.delete': risk('red', true),
  'files.copy': risk('yellow', true), 'files.move': risk('yellow', true), 'files.delete': risk('red', true),
  'docker.prune': risk('black', true), 'task.create': risk('yellow', true), 'task.update': risk('yellow', true), 'task.delete': risk('red', true),
  'backup.create': risk('yellow', true), 'backup.verify': risk('green', true),
  'files.restore': risk('yellow', true), 'files.purge': risk('red', true),
  // container
  'container.start': risk('yellow'), 'container.stop': risk('red'), 'container.restart': risk('yellow'),
  'container.kill': risk('red'), 'container.rm': risk('red'), 'container.create': risk('red'),
  'container.update': risk('red'), 'container.image.pull': risk('yellow'), 'container.image.remove': risk('red'),
  'container.image.load': risk('yellow'), 'container.image.save': risk('yellow'), 'container.image.upgrade': risk('red'),
  'container.image.cancel': risk('yellow'), 'container.prune': risk('black'),
  // file
  'file.mkdir': risk('yellow'), 'file.cp': risk('yellow'), 'file.mv': risk('yellow'), 'file.rename': risk('yellow'),
  'file.rm': risk('red'), 'file.rm.dir': risk('red'), 'file.trash.restore': risk('yellow'), 'file.trash.clear': risk('black'),
  'file.upload': risk('yellow'), 'file.download': risk('green'), 'file.share.add': risk('yellow'), 'file.share.del': risk('red'),
  'file.fav.add': risk('green'), 'file.fav.del': risk('green'), 'file.acl.simulate': risk('green'),
  // appcenter
  'app.install': risk('red'), 'app.install-fpk': risk('black'), 'app.update': risk('red'), 'app.start': risk('yellow'),
  'app.stop': risk('yellow'), 'app.restart': risk('yellow'), 'app.uninstall': risk('black'), 'app.config.set': risk('red'),
  'app.auto-update': risk('yellow'),
  // storage
  'storage.pool.create': risk('black'), 'storage.pool.extend': risk('black'), 'storage.pool.resize': risk('black'),
  'storage.pool.stop': risk('black'), 'storage.pool.umount': risk('black'), 'storage.pool.mount': risk('red'),
  'storage.disk.add': risk('black'), 'storage.disk.remove': risk('black'), 'storage.disk.replace': risk('black'),
  'storage.disk.format': risk('black'), 'storage.disk.eject': risk('red'), 'storage.disk.mount': risk('red'),
  'storage.disk.umount': risk('red'),
  // logs / network / power
  'log.export': risk('green'), 'log.archive.get': risk('green'), 'log.archive.set': risk('yellow'), 'log.clear': risk('black'),
  'ssh.enable': risk('black'), 'ssh.disable': risk('red'),
  'power.reboot': risk('black'), 'power.poweroff': risk('black'),
  // other
  'backup.create/verify': risk('yellow'), 'guard.add/remove': risk('yellow'),
  // 站点接管统一计划：按切片接入 DNS 账户、证书和后续站点/运行环境动作。
  'sites.dns.delete': risk('red', true),
  'sites.dns.save': risk('red', true),
  'sites.template.delete': risk('red', true),
  'sites.template.save': risk('red', true),
  'sites.runtime.create': risk('red', true),
  'sites.runtime.action': risk('red', true),
  'sites.auth.save': risk('red', true),
  'sites.auth.clear': risk('red', true),
  'sites.default-set': risk('red', true),
  'sites.site.toggle': risk('red', true),
  'sites.batch.action': risk('red', true),
  'sites.cert.delete': risk('red', true),
  'sites.cert.selfsign': risk('red', true),
  'sites.cert.upload': risk('red', true),
  'sites.cert.acme-issue': risk('red', true),
  'sites.acme-account.delete': risk('red', true),
  'sites.acme-account.create': risk('red', true),
  'sites.acme-account.email-update': risk('red', true),
  'sites.backup.create': risk('yellow', true),
  'sites.backup.restore': risk('red', true),
  'sites.logs.clear': risk('red', true),
  'sites.save': risk('red', true),
  'certs.batch-apply': risk('red', true),
};
const KINDS = new Set(Object.keys(RISK));
const READ_ONLY_DENIED_PREFIXES = ['storage.', 'power.'];

function isPermanentlyReadOnlyKind(kind: string): boolean {
  return READ_ONLY_DENIED_PREFIXES.some((prefix) => kind.startsWith(prefix));
}

async function resourceVersion(kind: string, target: string): Promise<string> {
  if (kind.startsWith('docker.')) {
    const info = await docker.inspect(target);
    return String(info.Id ?? '');
  }
  if (kind.startsWith('settings.')) return getSettings().updatedAt;
  if (kind === 'alerts.rule.update' || kind === 'alerts.rule.delete') {
    const rules = readJson<Array<Record<string, unknown>>>(dataPath('alert-rules.json'), []);
    return String(rules.find((r) => String(r.id) === target)?.updatedAt ?? 'missing');
  }
  if (kind.startsWith('files.')) {
    try { const st = fs.statSync(safePath(target)); return `${st.size}:${st.mtimeMs}`; } catch { return 'missing'; }
  }
  if (kind === 'docker.prune') return 'system';
  if (kind === 'task.create') return 'new';
  if (kind === 'task.update' || kind === 'task.delete' || kind === 'task.run') return String(listTasks().find((t) => t.id === target)?.updatedAt ?? 'missing');
  if (kind === 'backup.create') return 'new';
  if (kind === 'backup.verify') return String(listBackups().find((b) => b.id === target)?.at ?? 'missing');
  if (kind === 'files.restore' || kind === 'files.purge') return String(listTrash().find((t) => t.id === target)?.at ?? 'missing');
  return crypto.createHash('sha256').update(target).digest('hex').slice(0, 16);
}

export async function createPlan(input: { kind: string; target: string; params?: Record<string, unknown>; actor: string; idempotencyKey?: string; mobile?: boolean }): Promise<Plan> {
  if (isPermanentlyReadOnlyKind(input.kind)) {
    throw new AppError('FNBOX_FORBIDDEN', '存储、硬盘、电源与重启能力保持只读', '面板不提供格式化、挂载、卸载、删除、关机或重启入口；请使用飞牛系统原生存储与电源管理。');
  }
  if (!KINDS.has(input.kind)) throw new AppError('FNBOX_BAD_REQUEST', `未知计划类型：${input.kind}`, '使用 /api/v1/plans/kinds 查看允许动作');
  const caps = await probe();
  if (input.kind.startsWith('docker.') && !caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 能力不可用', caps.t3.reason);
  if (input.kind.startsWith('files.') && input.kind !== 'files.delete' && !caps.t1.ok) throw new AppError('FNBOX_CAPABILITY', '文件授权能力不可用', caps.t1.reason);
  const idemId = input.idempotencyKey ? idem.get(input.idempotencyKey) : undefined;
  if (idemId) {
    const old = plans.find((p) => p.id === idemId);
    if (old) return publicPlan(old);
  }
  const def = RISK[input.kind]!;
  if (def.risk === 'black' && (!getSettings().experimental.black || input.mobile)) {
    throw new AppError('FNBOX_FORBIDDEN', '黑级操作默认关闭', '在桌面端设置页显式开启实验能力后再执行；移动端永久禁用');
  }
  if (!def.implemented) throw new AppError('FNBOX_NOT_IMPLEMENTED', '该动作尚未接通', '3.0 的 T5 写能力落地后再开放');
  const risk = def.risk;
  const rv = await resourceVersion(input.kind, input.target);
  const now = new Date();
  const sealedParams = sealPlanParams(input.params ?? {}) as Record<string, unknown>;
  const p: Plan = {
    id: `PL-${now.toISOString().slice(0,10).replace(/-/g,'')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    kind: input.kind, target: input.target, params: sealedParams, risk,
    summary: summaryOf(input.kind, input.target, input.params ?? {}), diff: { target: input.target, params: sealedParams },
    impacts: impactsOf(input.kind, input.target, input.params ?? {}), etaSec: input.kind.includes('restart') ? 15 : 5,
    rollback: rollbackOf(input.kind, input.target, input.params ?? {}), actor: input.actor,
    createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + PLAN_TTL_MS).toISOString(),
    resourceVersion: rv, state: 'planned', mobile: input.mobile === true,
  };
  plans.push(p);
  persist();
  if (input.idempotencyKey) { idem.set(input.idempotencyKey, p.id); persistIdem(); }
  audit(input.actor, 'plan.create', p.target, { planId: p.id, kind: p.kind, risk: p.risk });
  return publicPlan(p);
}

function helperT5(raw: Record<string, unknown>, patch: Partial<Settings>): void {
  const cur = getSettings().t5;
  const endpoint = typeof raw.t5Endpoint === 'string' ? raw.t5Endpoint.trim().slice(0, 300) : cur.endpoint;
  const tierN = Number(raw.t5Tier ?? cur.tier);
  patch.t5 = { endpoint, tier: [1, 2, 3].includes(tierN) ? tierN : 2 };
}

function summaryOf(kind: string, target: string, params: Record<string, unknown> = {}): string {
  const map: Record<string,string> = {
    'docker.container.start': `启动容器 ${target}`, 'docker.container.stop': `停止容器 ${target}`,
    'docker.container.restart': `重启容器 ${target}`, 'alerts.ack': `认领告警 ${target}`,
    'alerts.close': `关闭告警 ${target}`, 'settings.update': '更新本地设置',
    'guard.add': `加入防护名单 ${target}`, 'guard.remove': `移出防护名单 ${target}`,
    'files.deleteShared': `删除共享授权 ${target}`, 'task.run': `立即运行任务 ${target}`,
    'alerts.rule.create': '创建告警规则', 'alerts.rule.update': `更新告警规则 ${target}`, 'alerts.rule.delete': `删除告警规则 ${target}`,
    'files.copy': `复制 ${target}`, 'files.move': `移动 ${target}`, 'files.delete': `删除 ${target}`,
    'docker.prune': '清理悬空镜像与构建缓存', 'task.create': '创建计划任务', 'task.update': `更新任务 ${target}`,
    'task.delete': `删除任务 ${target}`, 'backup.create': '创建配置备份', 'backup.verify': `验证备份 ${target}`,
    'files.restore': `恢复 ${target}`, 'files.purge': `彻底删除 ${target}`,
    'sites.dns.delete': `删除 DNS 账户 ${target}`,
    'sites.dns.save': `保存 DNS 账户 ${target}`,
    'sites.template.delete': `删除站点模板 ${target}`,
    'sites.template.save': `保存站点模板 ${target}`,
    'sites.runtime.create': `创建站点运行环境 ${target}`,
    'sites.runtime.action': `运行环境动作 ${target}`,
    'sites.auth.save': `保存站点访问控制 ${target}`,
    'sites.auth.clear': `关闭站点访问控制 ${target}`,
    'sites.default-set': `设置默认站点 ${target}`,
    'sites.site.toggle': `${String(params.action ?? target) === 'disable' ? '停用' : '启用'}站点 ${target}`,
    'sites.batch.action': `批量${String(params.action ?? '') === 'delete' ? '删除' : String(params.action ?? '') === 'disable' ? '停用' : '启用'}站点（${Array.isArray(params.files) ? params.files.length : 0} 个）`,
    'sites.cert.delete': `删除证书 ${target}`,
    'sites.cert.selfsign': `生成自签证书 ${target}`,
    'sites.cert.upload': `上传证书 ${target}`,
    'sites.cert.acme-issue': `签发 ACME 证书 ${target}`,
    'sites.acme-account.delete': `删除 ACME 账户 ${target}`,
    'sites.acme-account.create': `创建/重建 ACME 账户 ${target}`,
    'sites.acme-account.email-update': `更新 ACME 账户邮箱 ${target}`,
    'sites.backup.create': `备份站点配置 ${target}`,
    'sites.backup.restore': `恢复站点备份 ${target}`,
    'sites.logs.clear': `清空站点日志 ${target}`,
    'sites.save': `保存站点配置 ${target}`,
    'certs.batch-apply': `批量应用证书 ${target}`,
  };
  return map[kind] ?? `${kind} ${target}`;
}
function impactsOf(kind: string, target: string, params: Record<string, unknown> = {}): string[] {
  if (kind === 'docker.container.stop') return [`容器 ${target} 的服务会中断`, '依赖该容器的站点/媒体链路会短暂不可用'];
  if (kind === 'docker.container.restart') return [`容器 ${target} 会短暂重启`, '健康检查可能短暂失败'];
  if (kind.startsWith('files.')) return [`目标路径 ${target} 将发生变更`, '仅限应用目录或已授权目录，越界会被拒绝'];
  if (kind === 'files.delete') return [`${target} 将从磁盘删除`, '删除后无法从应用内恢复（除非有快照/备份）'];
  if (kind.startsWith('alerts.rule.')) return ['后续告警评估会使用新规则'];
  if (kind === 'docker.prune') return ['会删除未被容器使用的悬空镜像与构建缓存', '不会删除运行中容器的镜像层；释放空间以 Docker 返回为准'];
  if (kind.startsWith('task.')) return ['任务由应用内串行执行器运行', '只支持体检、报告、能力探测与配置备份四类动作'];
  if (kind === 'backup.create') return ['会在应用数据目录写入配置快照', '不包含媒体文件与宿主机系统数据'];
  if (kind === 'backup.verify') return ['只做可读性与 JSON 抽样校验'];
  if (kind === 'files.restore') return ['会把回收站条目移回原路径', '原路径已存在时会拒绝'];
  if (kind === 'sites.dns.delete') return ['会删除 FnBox 本地保存的 DNS 账户与密封凭据', '不会删除已签发证书；后续 ACME DNS-01 签发需要重新配置 DNS 账户', '删除动作会写入审计，执行后会读回 DNS 账户列表'];
  if (kind === 'sites.dns.save') return ['会在 FnBox 本地 DNS 账户库创建或更新阿里云 DNS 账户，AccessKey Secret 使用密封存储', '账户用于 ACME DNS-01 挑战；错误凭据会导致后续签发/续期失败', '保存动作会写入审计，执行后会读回 DNS 账户列表；计划参数中的密钥已密封'];
  if (kind === 'sites.template.delete') return ['会从 FnBox 自定义站点模板库删除指定模板', '内置模板受保护不可删除；已使用该模板创建的站点不会被自动删除', '删除动作会写入审计，执行后会读回模板列表'];
  if (kind === 'sites.template.save') return ['会在 FnBox 自定义站点模板库创建或覆盖模板，包含 Nginx 配置、附带文件和变量定义', '覆盖同 ID 模板会替换原模板内容；已使用旧模板创建的站点不会被自动改写', '保存动作会写入审计，执行后会读回模板列表；模板文件与配置大小受领域校验限制'];
  if (kind === 'sites.runtime.create') return ['会通过 Docker 拉取/使用运行环境镜像并创建、启动容器，可能绑定宿主端口并设置重启策略', '环境变量文本可能包含数据库口令、API Key 等密钥，计划参数会整体密封，执行期仅在内存解密', '创建动作会写入审计，执行后会通过运行环境列表读回容器；资源限制和端口冲突由 Docker 返回'];
  if (kind === 'sites.runtime.action') {
    const action = String(params.action ?? target);
    if (action === 'start') return ['会启动指定运行环境容器，依赖该环境的站点/服务恢复访问', '启动失败会保留计划 failed 状态并写入错误审计'];
    if (action === 'stop') return ['会停止指定运行环境容器，依赖该环境的站点/服务会中断', '容器与数据卷不会因停止而删除；启动可通过对应计划恢复'];
    if (action === 'restart') return ['会重启指定运行环境容器，服务会短暂中断', '重启失败会保留计划 failed 状态并写入错误审计'];
    if (action === 'delete') return ['会强制删除指定运行环境容器，容器内未持久化文件会丢失', '数据卷不会由该动作自动删除；删除后需重新创建运行环境'];
    if (action === 'ext') return ['会在 PHP 运行环境容器内安装并启用扩展，可能修改容器文件系统', '扩展安装失败会返回容器内日志；重建容器后未持久化的扩展可能丢失'];
    if (action === 'cache') return ['会清理 PHP 运行环境容器内 /tmp 构建缓存', '只清理临时构建文件，不删除站点数据或持久化卷'];
    return ['会对指定运行环境执行写动作，具体影响以动作类型和容器状态为准'];
  }
  if (kind === 'sites.auth.save') return ['会为指定站点写入 Basic Auth 配置、用户名和 APR1 密码哈希，并执行 Nginx 语法检查与 reload', '密码参数在计划中密封，执行期仅在内存解密；错误配置会自动回滚站点配置', '保存动作会写入审计，执行后会读取访问控制状态确认已启用'];
  if (kind === 'sites.auth.clear') return ['会移除指定站点的 Basic Auth include、认证配置和用户文件，并执行 Nginx 语法检查与 reload', '关闭后站点将不再要求该 Basic Auth 用户名密码；错误配置会自动回滚', '关闭动作会写入审计，执行后会读取访问控制状态确认已关闭'];
  if (kind === 'sites.default-set') return ['会先清除所有站点配置中的 default_server 标记，再把指定站点设为默认站点；清空目标时仅移除默认标记', '修改后会执行 Nginx 语法检查与 reload，语法或重载失败时领域执行器自动恢复临时备份', '默认站点决定未匹配 Host/IP 时的兜底站点；动作会写入审计，执行后会读取默认站点列表'];
  if (kind === 'sites.site.toggle') {
    const action = String(params.action ?? target);
    return action === 'disable'
      ? ['会把站点配置从 `.conf` 改名为 `.conf.disabled`，随后执行 Nginx 语法检查与 reload', '停用后该站点不再由 OpenResty 加载；语法或重载失败时领域执行器自动恢复原文件名', '动作会写入审计，执行后会读取站点配置确认停用状态']
      : ['会把站点配置从 `.conf.disabled` 改名为 `.conf`，随后执行 Nginx 语法检查与 reload', '启用前必须确保配置、证书和上游依赖有效；语法或重载失败时领域执行器自动恢复停用文件名', '动作会写入审计，执行后会读取站点配置确认启用状态'];
  }
  if (kind === 'sites.batch.action') {
    const action = String(params.action ?? 'enable');
    const files = Array.isArray(params.files) ? params.files.map(String) : [];
    if (action === 'delete') return [`会把 ${files.length} 个站点配置移动到 OpenResty 容器 \`.trash\` 目录并追加时间戳，随后执行 Nginx 语法检查与 reload`, '删除不是永久销毁；语法或重载失败时领域执行器会把已移动文件恢复到原配置目录', '动作会写入审计，执行后会逐个读取站点配置确认已不存在'];
    if (action === 'disable') return [`会把 ${files.length} 个站点配置从 \`.conf\` 改名为 \`.conf.disabled\`，随后执行 Nginx 语法检查与 reload`, '批量停用后这些站点不再由 OpenResty 加载；语法或重载失败时领域执行器自动恢复已改名文件', '动作会写入审计，执行后会逐个读取站点配置确认停用状态'];
    return [`会把 ${files.length} 个站点配置从 \`.conf.disabled\` 改名为 \`.conf\`，随后执行 Nginx 语法检查与 reload`, '批量启用前必须确保所有配置、证书和上游依赖有效；语法或重载失败时领域执行器自动恢复停用文件名', '动作会写入审计，执行后会逐个读取站点配置确认启用状态'];
  }
  if (kind === 'sites.cert.delete') return ['会把证书从 FnBox 证书库和 OpenResty 容器证书目录移入回收站', '仍被站点引用时默认拒绝；强制删除前必须先把站点切换到其他证书', '删除动作会写入审计，执行后会读回证书库'];
  if (kind === 'sites.cert.selfsign') return ['会在 OpenResty 容器内生成 EC P-256 自签证书与私钥', '若选择应用到站点，会替换站点证书配置并执行语法检查/重载', '自签证书不被公共 CA 信任，仅适合内网或测试；动作会写入审计'];
  if (kind === 'sites.cert.upload') return ['会把证书链与私钥 PEM 临时传入 OpenResty 容器并校验域名、SAN 与密钥匹配', '校验通过后安装到容器证书目录、写入 FnBox 证书库；若选择站点会替换站点证书并 reload', '私钥参数已在计划中密封，执行期仅在内存解密；动作会写入审计'];
  if (kind === 'sites.cert.acme-issue') return ['会通过选定 DNS 账户创建 ACME 订单、写入并等待 DNS-01 TXT 挑战、生成 CSR、提交签发并安装证书与私钥', '若选择站点，签发成功后会替换该站点的 ssl_certificate 指令并执行语法检查/reload；DNS 挑战记录会在 finally 中尽力清理', 'ACME 网络、DNS 传播、CA 校验或容器写入失败时计划失败且不伪造成功；动作会写入审计，执行后会读回证书库和站点引用'];
  if (kind === 'sites.acme-account.delete') return ['会删除 FnBox 本地保存的 ACME 账户配置、KID 与账户私钥', '不会删除已签发证书，也不会向 ACME CA 注销账户；后续 DNS-01 签发需要重新创建账户', '删除动作会写入审计，执行后会读回 ACME 账户状态'];
  if (kind === 'sites.acme-account.create') return ['会生成 EC P-256 账户密钥并向 ACME CA 注册新账户，本地保存 KID、JWK、私钥和联系邮箱', '若已有账户且 force=true，旧账户文件会先重命名为带时间戳的备份；force=false 且账户已存在时不会覆盖', '创建动作会写入审计，执行后会读回 ACME 账户存在状态、CA 和邮箱；网络或 CA 拒绝时计划失败且不伪造成功'];
  if (kind === 'sites.acme-account.email-update') return ['会向 ACME CA 提交新的账户联系邮箱，并更新 FnBox 本地账户记录', '邮箱仅用于证书到期和账户通知；留空表示清除本地联系邮箱，CA 侧联系信息以 CA 返回为准', '更新动作会写入审计，执行后会读回 ACME 账户邮箱'];
  if (kind === 'sites.backup.create') return ['会从 OpenResty 容器读取指定站点当前配置，并以 0600 权限写入 FnBox 本地站点备份目录', '备份只保存配置文本，不包含证书私钥、容器数据卷或运行时日志；读取失败不会生成备份', '备份动作会写入审计，执行后会在站点备份列表中读回新文件'];
  if (kind === 'sites.backup.restore') return ['会读取指定站点备份并通过站点保存通道覆盖当前 `.conf` 配置，随后执行 Nginx 语法检查与 reload', '恢复会覆盖当前站点配置；领域保存通道会在语法/reload 失败时回滚，成功后当前配置被备份内容替换', '恢复动作会写入审计，执行后会读回站点配置内容与备份来源'];
  if (kind === 'sites.logs.clear') return ['会把当前站点配置中声明的指定容器内日志文件截断为 0 字节，不删除日志文件本身', '清空后历史访问/错误日志不可恢复；正在写入的日志可能在清空后立即产生新内容', '清空动作会写入审计，执行后会读取日志文件大小确认截断结果'];
  if (kind === 'sites.save') return ['会覆盖指定站点的 Nginx/OpenResty 配置文本，并执行语法检查与 reload', '语法检查或 reload 失败时领域保存通道会恢复原配置；成功保存后旧配置不会自动保留为持久备份', '配置文本可能包含代理头、认证引用或密钥片段，计划参数会密封存储；动作会写入审计并读回配置内容'];
  if (kind === 'certs.batch-apply') return ['会把证书库中指定域名的证书与私钥路径批量写入已启用 HTTPS 的站点配置，并逐个执行语法检查与 reload', '只替换已有 ssl_certificate 指令；未启用 HTTPS、配置未变化或 reload 失败的站点会返回失败，批量结果不会伪装成全部成功', '动作会写入审计，执行后会逐个读取站点配置确认证书路径；建议先为目标站点创建配置备份'];
  return [`目标：${target}`];
}
function rollbackOf(kind: string, target: string, params: Record<string, unknown> = {}): string {
  if (kind === 'docker.container.stop') return `可再次启动 ${target}`;
  if (kind === 'docker.container.restart') return '重启失败时检查容器日志与依赖';
  if (kind === 'settings.update') return '旧设置会写入审计，可再次提交旧值';
  if (kind === 'files.delete') return '无自动回滚；需从快照或备份恢复';
  if (kind === 'docker.prune') return '清理不可恢复；需要镜像时可重新拉取';
  if (kind === 'task.create') return '可在任务页删除该任务';
  if (kind === 'task.delete') return '需重新创建任务';
  if (kind === 'backup.create') return '备份快照保留在应用数据目录，可手动删除';
  if (kind === 'files.purge') return '彻底删除后不可恢复';
  if (kind === 'files.copy' || kind === 'files.move') return '反向复制/移动可恢复原位置';
  if (kind === 'sites.dns.delete') return 'DNS 密封凭据删除后无自动回滚；需重新创建账户并填写 AccessKey，已签发证书不受影响';
  if (kind === 'sites.dns.save') return '更新会覆盖本地密封凭据且无自动旧值回滚；如需恢复，应重新填写原 AccessKey 并保存，删除可走 DNS 删除计划';
  if (kind === 'sites.template.delete') return '自定义模板删除后无自动回滚；可重新保存模板内容，已创建站点不受影响';
  if (kind === 'sites.template.save') return '覆盖模板前应保留旧配置文本；计划层不自动保存旧模板快照，已创建站点不受模板更新影响';
  if (kind === 'sites.runtime.create') return '创建计划不提供自动销毁回滚；失败容器需按运行环境删除流程处理，已拉取镜像不会自动删除';
  if (kind === 'sites.runtime.action') {
    const action = String(params.action ?? target);
    if (action === 'start' || action === 'stop' || action === 'restart') return '可通过相反生命周期动作恢复运行状态；容器数据卷不受启停影响';
    if (action === 'delete') return '容器删除后无自动回滚；持久化数据卷保留，需重新创建容器并挂载原卷';
    if (action === 'ext') return '扩展安装无自动卸载回滚；可在容器内卸载或重建持久化容器';
    if (action === 'cache') return '临时缓存清理不可恢复，但不会影响站点持久化数据';
    return '执行结果会写变更账本；如动作失败，应按容器日志和备份恢复';
  }
  if (kind === 'sites.auth.save') return '领域执行器在语法/reload 失败时自动恢复原站点配置；认证用户文件本身无自动旧值快照，需重新设置用户名密码';
  if (kind === 'sites.auth.clear') return '领域执行器在语法/reload 失败时自动恢复原站点配置；成功关闭后需重新保存 Basic Auth 才能恢复访问控制';
  if (kind === 'sites.default-set') return '语法/reload 失败时领域执行器自动恢复临时备份；成功后不保留持久旧值快照，需重新设置原默认站点';
  if (kind === 'sites.site.toggle') return '语法/reload 失败时领域执行器自动恢复原配置文件名；成功后可通过相反的启用/停用计划恢复，配置内容不被改写';
  if (kind === 'sites.batch.action') {
    const action = String(params.action ?? 'enable');
    if (action === 'delete') return '语法/reload 失败时领域执行器自动恢复已移动文件；成功后可从容器 `.trash` 按时间戳文件恢复，批量计划不提供自动永久删除';
    return '语法/reload 失败时领域执行器自动恢复已改名文件；成功后可通过相反的批量启用/停用计划恢复，配置内容不被改写';
  }
  if (kind === 'sites.cert.delete') return '证书会移入容器回收站；可从回收站或重新上传/签发恢复，站点引用未切换时不得强制删除';
  if (kind === 'sites.cert.selfsign') return '可通过证书删除计划把新证书移入回收站；若已应用到站点，需先切换站点证书并 reload';
  if (kind === 'sites.cert.upload') return '可通过证书删除计划把新证书移入回收站；若已应用到站点，需先切换站点证书并 reload；上传前应保留原证书备份';
  if (kind === 'sites.cert.acme-issue') return '签发成功后可通过证书删除计划把新证书移入回收站；若已应用到站点，需先切换站点证书并 reload；ACME 订单和 CA 侧证书不会因本地删除自动注销，DNS TXT 清理失败需手工核对';
  if (kind === 'sites.acme-account.delete') return '本地 ACME 账户私钥删除后无自动回滚；需重新创建账户并完成 CA 注册，已签发证书不受影响';
  if (kind === 'sites.acme-account.create') return 'force=true 重建前旧账户文件会保留为 acme-account.backup-*.json，可手工恢复；force=false 且账户已存在时不覆盖，新注册失败不会替换旧账户';
  if (kind === 'sites.acme-account.email-update') return '邮箱更新成功后不自动保存旧邮箱；可再次执行邮箱更新计划恢复，CA 侧联系信息变更以 ACME 服务为准';
  if (kind === 'sites.backup.create') return '备份文件只新增不覆盖；可在站点备份列表中删除或保留，不影响运行中的站点';
  if (kind === 'sites.backup.restore') return '语法/reload 失败时领域保存通道自动恢复原配置；成功恢复后如需回到恢复前状态，应先创建当前配置备份再执行恢复';
  if (kind === 'sites.logs.clear') return '日志截断不提供内容回滚；清空之前应先导出或备份日志，清空后新产生的日志会继续写入同一文件';
  if (kind === 'sites.save') return '语法/reload 失败时领域保存通道自动恢复原配置；成功覆盖后如需回到旧版本，应先使用站点备份计划保存当前配置';
  if (kind === 'certs.batch-apply') return '批量应用可能已成功修改部分站点；失败站点不会自动回滚已成功站点，恢复时应使用应用前的站点备份或逐站重新应用旧证书';
  return '无自动回滚点；结果会写变更账本';
}

export function getPlan(id: string): Plan {
  const p = plans.find((x) => x.id === id);
  if (!p) throw new AppError('FNBOX_NOT_FOUND', '计划不存在或已清理', '重新生成计划');
  return p;
}

export async function cancelPlan(id: string, input: { actor: string; expectedVersion?: string | undefined; reason?: string }): Promise<Plan> {
  const p = getPlan(id);
  if (p.state === 'canceled') return p;
  if (p.state === 'applied') throw new AppError('FNBOX_CONFLICT', '已执行计划不能取消', '如需回滚请生成回滚草案或反向操作计划');
  if (p.state === 'failed') throw new AppError('FNBOX_CONFLICT', '失败计划不能取消', '请查看错误后重新生成计划');
  if (input.expectedVersion && input.expectedVersion !== p.resourceVersion) {
    throw new AppError('FNBOX_PRECONDITION', '资源版本已变化', '重新读取计划后再取消');
  }
  p.state = 'canceled';
  p.canceledAt = new Date().toISOString();
  p.canceledBy = input.actor;
  p.cancelReason = String(input.reason ?? '').trim().slice(0, 200);
  persist();
  audit(input.actor, 'plan.cancel', p.target, {
    planId: p.id,
    kind: p.kind,
    risk: p.risk,
    reason: p.cancelReason || undefined,
  });
  return publicPlan(p);
}

// IMP-004a：tasks/backups 五动作在计划通道内的域错误映射（不改动 tasks.ts/backups.ts 业务语义）。
// 普通 Error 按消息语义映射为明确 4xx；其余兜底 500，避免被 asAppError 一律吞成 500 伪造成功。
const TARGET_KINDS = new Set(['task.create', 'task.update', 'task.delete', 'backup.create', 'backup.verify']);
function mapDomainError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes('不存在')) return new AppError('FNBOX_NOT_FOUND', msg, '刷新列表后重试');
  if (msg.includes('不能为空') || msg.includes('不支持的任务动作')) return new AppError('FNBOX_BAD_REQUEST', msg, '检查任务名称与动作参数');
  return new AppError('FNBOX_INTERNAL', msg, '查看应用日志或在“设置 → 诊断包”导出上下文');
}

export async function applyPlan(id: string, input: { actor: string; expectedVersion: string; confirm?: string }): Promise<Plan> {
  const p = getPlan(id);
  if (p.state === 'applied') return publicPlan(p);
  if (p.state === 'canceled') throw new AppError('FNBOX_CONFLICT', '计划已取消', '重新生成计划');
  if (Date.now() > Date.parse(p.expiresAt)) throw new AppError('FNBOX_CONFLICT', '计划已过期', '重新生成计划');
  if (input.expectedVersion !== p.resourceVersion) throw new AppError('FNBOX_PRECONDITION', '资源版本已变化', '重新读取对象并生成新计划');
  const def = RISK[p.kind];
  if (!def) throw new AppError('FNBOX_PRECONDITION', '风险表已变更', '重新生成计划');
  if (def.risk === 'black' && (p.mobile || !getSettings().experimental.black)) throw new AppError('FNBOX_FORBIDDEN', '黑级操作默认关闭', '仅桌面端且显式开启实验能力后可执行');
  if (!def.implemented) throw new AppError('FNBOX_NOT_IMPLEMENTED', '该动作尚未接通', 'T5 写能力落地后再开放');
  const caps = await probe();
  if (p.kind.startsWith('docker.') && !caps.t3.ok) throw new AppError('FNBOX_CAPABILITY', 'Docker 能力不可用', caps.t3.reason);
  // 文件动作的边界由 safePath 校验：应用目录始终允许，授权目录仅在 T1 可用时存在。
  if (p.kind.startsWith('files.')) {
    if (p.risk === 'yellow' && (input.confirm ?? '') !== 'YES') {
      throw new AppError('FNBOX_PRECONDITION', '文件变更需要确认词 YES', '确认影响清单后传入 confirm=YES');
    }
    if (p.risk === 'red' && (input.confirm ?? '') !== 'APPLY') {
      throw new AppError('FNBOX_PRECONDITION', '高危文件动作需要确认词 APPLY', '确认影响清单后传入 confirm=APPLY');
    }
  }
  if (p.risk === 'red') {
    if ((input.confirm ?? '') !== 'APPLY') throw new AppError('FNBOX_PRECONDITION', '高危动作需要确认词 APPLY', '确认影响清单后传入 confirm=APPLY');
    // 管理员会话 + 确认词即可执行；不再依赖额外的应用口令。
  }
  if ((p.kind === 'alerts.rule.create' || p.kind === 'alerts.rule.update') && (input.confirm ?? '') !== 'YES') {
    throw new AppError('FNBOX_PRECONDITION', '告警规则变更需要确认词 YES', '确认阈值、级别和启用状态后传入 confirm=YES');
  }
  if (p.kind === 'settings.update' && ('notifyEnabled' in p.params || 'webhookUrl' in p.params) && (input.confirm ?? '') !== 'YES') {
    throw new AppError('FNBOX_PRECONDITION', '通知渠道设置需要确认词 YES', '确认 Webhook 启用状态和地址变更后传入 confirm=YES');
  }
  // 执行期在内存解密；persist() 会在落盘前重新密封，API 返回前由 publicPlan 脱敏。
  p.params = openPlanParams(p.params);
  let result: unknown = null;
  let before: unknown = null;
  const registeredExecutor = matchPlanExecutor(p.kind);
  if (registeredExecutor) {
    try {
      const executorResult = await registeredExecutor.execute({ plan: p, actor: input.actor });
      result = executorResult.result;
      before = executorResult.before ?? null;
    } catch (error) {
      const err = error instanceof AppError ? error : mapDomainError(error);
      p.state = 'failed';
      p.result = result;
      p.error = { code: err.code, message: err.message };
      persist();
      throw err;
    }
  } else if (p.kind === 'docker.container.start') result = await docker.start(p.target);
  else if (p.kind === 'docker.container.stop') result = await docker.stop(p.target);
  else if (p.kind === 'docker.container.restart') result = await docker.restart(p.target);
  else if (p.kind === 'settings.update') {
    before = publicSettings();
    const raw = p.params as Record<string, unknown>;
    const patch: Partial<Settings> = {};
    if (raw.theme === 'auto' || raw.theme === 'light' || raw.theme === 'dark') patch.theme = raw.theme;
    if (raw.density === 'comfortable' || raw.density === 'compact') patch.density = raw.density;
    if (raw.accessMode === 'gateway' || raw.accessMode === 'port') patch.accessMode = raw.accessMode;
    if (typeof raw.port === 'number' && raw.port >= 1024 && raw.port <= 65535) patch.port = raw.port;
    migrateAiCredentials(input.actor);
    const curAi = getSettings().ai;
    const ai: Settings['ai'] = { ...curAi, apiKey: '', fallback: { ...curAi.fallback, apiKey: '' } };
    let primaryCredentialSecret = '';
    let fallbackCredentialSecret = '';
    if (typeof raw.aiProvider === 'string' && ['none','local','openai-compatible'].includes(raw.aiProvider)) ai.provider = raw.aiProvider as typeof ai.provider;
    if (typeof raw.aiName === 'string') ai.name = raw.aiName.trim().slice(0, 80);
    if (typeof raw.aiBaseUrl === 'string') ai.baseUrl = raw.aiBaseUrl.trim().slice(0, 500);
    if (typeof raw.aiModel === 'string') ai.model = raw.aiModel.trim().slice(0, 120);
    if (typeof raw.aiApiKey === 'string' && raw.aiApiKey && !raw.aiApiKey.includes('•')) primaryCredentialSecret = raw.aiApiKey.trim().slice(0, 500);
    if (raw.aiEnabled !== undefined) ai.enabled = raw.aiEnabled === true || raw.aiEnabled === 'true' || raw.aiEnabled === 'on';
    const fb = ai.fallback;
    if (raw.fallbackEnabled !== undefined) fb.enabled = raw.fallbackEnabled === true || raw.fallbackEnabled === 'true' || raw.fallbackEnabled === 'on';
    if (typeof raw.fallbackName === 'string') fb.name = raw.fallbackName.trim().slice(0, 80);
    if (typeof raw.fallbackBaseUrl === 'string') fb.baseUrl = raw.fallbackBaseUrl.trim().slice(0, 500);
    if (typeof raw.fallbackModel === 'string') fb.model = raw.fallbackModel.trim().slice(0, 120);
    if (typeof raw.fallbackApiKey === 'string' && raw.fallbackApiKey && !raw.fallbackApiKey.includes('•')) fallbackCredentialSecret = raw.fallbackApiKey.trim().slice(0, 500);
    patch.ai = ai;
    if (raw.metricsDays !== undefined) patch.retention = { ...getSettings().retention, metricsDays: Math.max(1, Math.min(365, Number(raw.metricsDays) || 7)) };
    if (raw.auditDays !== undefined) patch.retention = { ...getSettings().retention, auditDays: Math.max(1, Math.min(3650, Number(raw.auditDays) || 30)) };
    const notify = { ...getSettings().notify };
    if (raw.notifyEnabled !== undefined) notify.enabled = raw.notifyEnabled === true || raw.notifyEnabled === 'true' || raw.notifyEnabled === 'on';
    if (typeof raw.webhookUrl === 'string') {
      const webhookUrl = raw.webhookUrl.trim().slice(0, 1000);
      if (webhookUrl.includes('•')) {
        // 前端回填的是掩码；未修改时不得用掩码覆盖已保存地址。
      } else if (!webhookUrl) {
        clearNotifyWebhook(input.actor);
        notify.webhookUrl = '';
      } else {
        saveNotifyWebhook(webhookUrl, input.actor);
        notify.webhookUrl = '';
      }
    }
    patch.notify = notify;
    const backup = { ...getSettings().backup };
    if (raw.backupEnabled !== undefined) backup.enabled = raw.backupEnabled === true || raw.backupEnabled === 'true' || raw.backupEnabled === 'on';
    if (typeof raw.backupPath === 'string') backup.path = raw.backupPath.trim().slice(0, 200);
    if (raw.backupRetentionDays !== undefined) backup.retentionDays = Math.max(1, Math.min(3650, Number(raw.backupRetentionDays) || 30));
    patch.backup = backup;
    if (typeof raw.dockerDataRoot === 'string') {
      const dir = raw.dockerDataRoot.trim().replace(/\/+$/, '');
      if (!path.isAbsolute(dir) || dir.includes('..') || dir.includes('\0') || dir.length > 300) throw new AppError('FNBOX_BAD_REQUEST', '容器默认目录不合法', '只接受绝对路径，且不能包含 ..');
      patch.dockerDataRoot = dir;
    }
    if (raw.experimentalT4 !== undefined) patch.experimental = { ...getSettings().experimental, t4: raw.experimentalT4 === true || raw.experimentalT4 === 'true' || raw.experimentalT4 === 'on' };
    if (raw.experimentalBlack !== undefined) patch.experimental = { ...(patch.experimental ?? getSettings().experimental), black: raw.experimentalBlack === true || raw.experimentalBlack === 'true' || raw.experimentalBlack === 'on' };
    if (typeof raw.t5Endpoint === 'string' || raw.t5Tier !== undefined) helperT5(raw, patch);
    result = publicSettings();
    saveSettings(patch);
    if (primaryCredentialSecret) {
      upsertCredential({ id: 'ai-primary', kind: 'ai-primary', label: ai.name || 'AI 主模型', secret: primaryCredentialSecret }, input.actor);
    }
    if (fallbackCredentialSecret) {
      upsertCredential({ id: 'ai-fallback', kind: 'ai-fallback', label: fb.name || 'AI 备用模型', secret: fallbackCredentialSecret }, input.actor);
    }
    clearCapabilityCache();
    result = publicSettings();
  } else if (p.kind.startsWith('alerts.rule.')) {
    const file = dataPath('alert-rules.json');
    const rules = readJson<Array<Record<string, unknown>>>(file, []);
    before = rules.slice();
    const ruleParams = { ...p.params };
    delete ruleParams.confirm;
    if (p.kind === 'alerts.rule.create') {
      const id = `R-${Date.now().toString(36)}`;
      rules.push({ id, ...ruleParams, enabled: p.params.enabled !== false, updatedAt: new Date().toISOString() });
      result = { id };
    } else {
      const idx = rules.findIndex((r) => String(r.id) === p.target);
      if (idx < 0) throw new AppError('FNBOX_NOT_FOUND', '告警规则不存在', '刷新后重试');
      if (p.kind === 'alerts.rule.delete') rules.splice(idx, 1);
      else rules[idx] = { ...rules[idx], ...ruleParams, id: p.target, updatedAt: new Date().toISOString() };
      result = { id: p.target };
    }
    writeJson(file, rules);
  } else if (p.kind === 'docker.prune') {
    result = await docker.prune();
  } else if (TARGET_KINDS.has(p.kind)) {
    // IMP-004a M7b-01：五动作域执行统一捕获失败。域失败（含 backup.create 返回 status='failed'
    // 且不抛错）时先把计划置 failed 并 persist()，再抛 AppError 由路由 fail() 发错误信封；
    // 不执行尾部成功路径，故不写成功 change 账本、不写成功 plan.apply 审计。
    try {
      if (p.kind === 'task.create') {
        result = createTask(p.params);
      } else if (p.kind === 'task.update') {
        result = updateTask(p.target, p.params);
      } else if (p.kind === 'task.delete') {
        if (!listTasks().some((t) => t.id === p.target)) {
          throw new AppError('FNBOX_NOT_FOUND', '任务不存在', '刷新任务列表后重试');
        }
        deleteTask(p.target); result = { deleted: p.target };
      } else if (p.kind === 'backup.create') {
        result = createBackup(String(p.params.name ?? '配置备份'), input.actor);
        const rec = result as { status?: string; error?: string } | null;
        if (rec && rec.status === 'failed') {
          // 域 IO 失败不抛错：经既有 audit() 机制如实保留域内 backup.create 失败审计（显式 failed），
          // 不计入成功 plan.apply；随后抛错使 apply HTTP 响应为 500 错误信封。
          audit(input.actor, 'backup.create', p.target, { planId: p.id, status: 'failed', error: rec.error ?? '备份创建失败' });
          throw new AppError('FNBOX_INTERNAL', `备份创建失败：${rec.error ?? '未知错误'}`, '检查应用数据目录权限与磁盘空间');
        }
      } else if (p.kind === 'backup.verify') {
        result = verifyBackup(p.target, input.actor);
      }
    } catch (e) {
      const err = e instanceof AppError ? e : mapDomainError(e);
      p.state = 'failed';
      p.result = result;
      p.error = { code: err.code, message: err.message };
      persist();
      throw err;
    }
  } else if (p.kind.startsWith('files.')) {
    const src = safePath(p.target);
    const destRaw = String(p.params.dest ?? '');
    const dest = destRaw ? safePath(destRaw, false) : '';
    before = { path: src };
    if (p.kind === 'files.copy') {
      if (!dest) throw new AppError('FNBOX_BAD_REQUEST', '缺少目标路径', '传入 params.dest');
      copyPath(src, dest);
      result = { from: src, to: dest };
    } else if (p.kind === 'files.move') {
      if (!dest) throw new AppError('FNBOX_BAD_REQUEST', '缺少目标路径', '传入 params.dest');
      movePath(src, dest);
      result = { from: src, to: dest };
    } else if (p.kind === 'files.delete') {
      result = moveToTrash(src, input.actor);
    }
  } else if (p.kind === 'files.restore' || p.kind === 'files.purge') {
    result = p.kind === 'files.restore' ? restoreTrash(p.target, input.actor) : purgeTrash(p.target, input.actor);
  } else if (p.kind === 'guard.add' || p.kind === 'guard.remove') {
    const file = dataPath('guard.json');
    const list = readJson<Array<Record<string, unknown>>>(file, []);
    before = list.slice();
    const now = new Date().toISOString();
    let next: Array<Record<string, unknown>>;
    let recordType = 'IP';
    let recordReason = '';
    if (p.kind === 'guard.add') {
      const entry = {
        value: p.target,
        type: String(p.params.type ?? 'IP').slice(0, 20),
        reason: String(p.params.reason ?? '').slice(0, 200),
        expiresAt: String(p.params.expiresAt ?? '').slice(0, 40),
        ts: now
      };
      const idx = list.findIndex((x) => String(x.value) === p.target);
      next = idx >= 0 ? list.slice() : [...list];
      if (idx >= 0) next[idx] = { ...list[idx], ...entry };
      else next.push(entry);
      recordType = entry.type;
      recordReason = entry.reason;
    } else {
      const removed = list.find((x) => String(x.value) === p.target);
      recordType = String(p.params.type ?? removed?.type ?? 'IP');
      recordReason = String(p.params.reason ?? removed?.reason ?? '');
      next = list.filter((x) => String(x.value) !== p.target);
    }
    writeJson(file, next);
    const recordFile = dataPath('guard-records.json');
    const records = readJson<Array<Record<string, unknown>>>(recordFile, []);
    records.push({ at: now, action: p.kind, type: recordType, value: p.target, actor: input.actor, reason: recordReason });
    writeJson(recordFile, records.slice(-200));
    result = { count: next.length };
  } else if (p.kind === 'files.deleteShared') {
    result = await t1.deleteShared(p.target);
  } else if (p.kind === 'task.run') {
    const task = listTasks().find((t) => t.id === p.target);
    if (!task) throw new AppError('FNBOX_NOT_FOUND', '任务不存在', '刷新后重试');
    result = await runTask(task, input.actor);
  }
  p.state = 'applied'; p.result = result;
  persist();
  change(input.actor, p.target, before, result, p.id);
  audit(input.actor, 'plan.apply', p.target, { planId: p.id, kind: p.kind, risk: p.risk });
  return publicPlan(p);
}

export function listPlans(): Plan[] { return plans.slice(-100).reverse().map(publicPlan); }
export function planKinds(): Array<{ kind: string; risk: Risk; implemented: boolean }> {
  return [...KINDS]
    .filter((kind) => !isPermanentlyReadOnlyKind(kind))
    .map((kind) => ({ kind, risk: RISK[kind]!.risk, implemented: RISK[kind]!.implemented }));
}
export function describePlan(kind: string, target: string, params: Record<string, unknown> = {}): { summary: string; impacts: string[]; rollback: string } {
  return { summary: summaryOf(kind, target, params), impacts: impactsOf(kind, target, params), rollback: rollbackOf(kind, target, params) };
}
