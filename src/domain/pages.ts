import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Capabilities, probe } from '../core/capabilities.js';
import { docker } from '../adapters/t3.js';
import { t4 } from '../adapters/t4.js';
import { disk, memory, load, uptime, temp, net as netIfaces, appDataUsage, routes, dns, processes, blockDevices, listeningPorts } from '../adapters/t2.js';
import { t1 } from '../adapters/t1.js';
import { status as t5Status } from '../adapters/t5.js';
import { status as nativeStatus, listActions, execute as nativeExecute, readDomain } from '../adapters/native.js';
import { recent, summary } from '../core/metrics.js';
import { runChecks } from './checks.js';
import { openRestySnapshot } from './sites.js';
import { managedCertificates, dnsAccounts, certAdoptStatus, type ManagedCert } from './certs.js';
import { audit, dataPath, readJson, readJsonl, listJsonlFiles } from '../core/store.js';
import { publicSettings, getSettings, type Settings } from '../core/settings.js';
import { AI_TOOLS } from '../ai/tools.js';
import { PUBLIC_DIR, SYS_VERSION, SYS_ARCH, RUN_USER, APP_VERSION, DATA_DIR, APP_DEST } from '../config.js';
import { listTasks, listRuns } from './tasks-store.js';
import { listBackups } from './backups.js';
import { weatherNow, greeting as greetingText, dateText as dateLabel, type WeatherNow } from './weather.js';
import { listTrash } from './files.js';
import { listPlans } from './plans.js';
import { appStoreData } from './appstore.js';
import { listSiteTemplates, listRuntimes } from './site-extras.js';
import { getStorageMonitorSnapshot } from './storage-monitor.js';
import { getSharesMonitorSnapshot } from './shares-monitor.js';
import { getUsersMonitorSnapshot } from './users-monitor.js';

export interface PageDef { id: string; title: string; group: string; tabs: string[]; cap: Array<keyof Capabilities> }
export const PAGE_GROUPS: Array<{ name: string; pages: string[] }> = [
  { name: '总览', pages: ['dashboard', 'alerts', 'guide', 'plans'] },
  { name: 'AI', pages: ['assistant', 'insight', 'reports', 'automate', 'governance'] },
  { name: '应用', pages: ['appstore', 'apps', 'openapi', 'native'] },
  { name: '服务管理', pages: ['docker', 'databases', 'sites', 'terminal', 'tasks', 'backups'] },
  { name: '媒体与文件', pages: ['media', 'medialib', 'files', 'downloads', 'photos'] },
  { name: '基础设施', pages: ['storage', 'shares', 'network', 'monitor', 'map', 'logs'] },
  { name: '安全', pages: ['users', 'security', 'guard', 'firewall', 'audit', 'access'] },
  { name: '系统与设置', pages: ['hardware', 'credentials', 'settings'] },
];
const TITLE: Record<string, string> = {
  dashboard: '仪表盘', alerts: '告警中心', guide: '体检与闭环', plans: '计划中心', assistant: '对话助手', insight: '诊断与洞察',
  reports: '报告中心', automate: '自动化编排', governance: 'AI 治理', appstore: '飞牛应用商店', apps: '应用部署',
  openapi: '开放能力', native: '原生能力', docker: 'Docker', sites: '站点管理', tasks: '计划任务', backups: '备份同步',
  media: '媒体中心', medialib: '媒体库', files: '文件管理', downloads: '下载任务', photos: '相册', storage: '存储与硬盘', shares: '共享与协议',
  network: '网络', monitor: '系统监控', map: 'IP 访问地图', logs: '日志', users: '用户与权限', security: '安全态势',
  guard: '防护名单', firewall: '宿主防火墙', audit: '审计', access: '接入与令牌', terminal: '终端', hardware: '系统与硬件', credentials: '凭据中心', settings: '设置',
  databases: '数据库管理',
};
const CAP: Partial<Record<string, Array<keyof Capabilities>>> = {
  appstore: ['t5'], apps: ['t3'], openapi: ['t1'], native: ['t5'], docker: ['t3'], sites: ['t3'], media: ['t3'], medialib: ['t3'],
  files: ['t1'], downloads: ['t5'], photos: ['t5'], shares: ['t1'], users: ['t4'], terminal: ['t3'],
};
export const PAGE_DEFS: PageDef[] = PAGE_GROUPS.flatMap((g) => g.pages.map((id) => ({ id, title: TITLE[id]!, group: g.name, tabs: [], cap: CAP[id] ?? [] })));

export type FormField = {
  key: string; label: string; type: 'text'|'number'|'password'|'select'|'textarea'|'checkbox'|'json';
  value?: string|number|boolean; options?: Array<{ value: string; label: string }>; placeholder?: string; help?: string;
  min?: number; max?: number;
};
export type PageAction = { label: string; detail?: string; tone?: 'primary'|'danger'; kind?: string; target?: string; params?: Record<string, unknown>; page?: string; api?: string; apiBody?: Record<string, unknown>; method?: 'POST'; href?: string; confirm?: string; admin?: boolean; ui?: 'siteNew'|'siteAdvanced'|'certUpload'|'certSelfSign'|'certIssue'|'dnsAccounts'|'acmeInfo'|'templateZip'|'runtimeExt'|'runtimeCache'|'containerNew'; nativeAction?: string; nativeParams?: Record<string, unknown>; nativeRisk?: 'yellow'|'red' };
export type Section = (
  | { type: 'stats'; title: string; items: Array<{ label: string; value: string; state?: string; hint?: string }> }
  | { type: 'table'; title: string; columns: string[]; rows: Array<Record<string, unknown>>; empty?: string }
  | { type: 'list'; title: string; items: Array<{ title: string; detail: string; state?: string; action?: string }> }
  | { type: 'text'; title: string; content: string }
  | { type: 'energy'; title: string; greeting: string; dateText: string; weather?: WeatherNow | null; rings: Array<{ label: string; value: string; unit?: string; detail: string; pct: number; tone?: 'accent' | 'warn' }> }
  | { type: 'checks'; title: string; summary: Record<string, number>; score: number; coverage: number; verified?: number; verifiable?: number; boundary?: number; checks: Array<Record<string, unknown>> }
  | { type: 'form'; title: string; description?: string; planKind?: string; target?: string; targetField?: string; fields: FormField[]; submitLabel?: string; testApi?: string; api?: string; apiBody?: Record<string, unknown>; refreshPage?: string; nativeAction?: string; nativeRisk?: 'yellow'|'red' }
  | { type: 'actions'; title: string; items: PageAction[] }
  | { type: 'chart'; title: string; series: Array<{ name: string; unit?: string; points: number[] }>; labels?: string[] }
  | { type: 'bars'; title: string; items: Array<{ label: string; value: number; max: number; detail?: string; state?: string }> }
  | { type: 'browser'; title: string; roots: Array<{ label: string; path: string }>; path: string; entries: Array<Record<string, unknown>>; canWrite: boolean }
  | { type: 'chat'; title: string; content: string }
  | { type: 'ai-assistant'; title: string; content: string }
  | { type: 'search'; title: string; action: string; placeholder?: string; columns: string[]; rows?: Array<Record<string, unknown>>; empty?: string }
  | { type: 't5'; title: string; status: Record<string, unknown>; endpoint: string; tier: number }
  | { type: 'store'; title: string; apps: Array<Record<string, unknown>>; sources: Array<Record<string, unknown>>; categories: string[]; stats: Record<string, number>; storeTotal?: number; generatedAt?: string }
) & { view?: string };

export interface PageView { id: string; title: string; sections: Section[] }
export interface PageData { id: string; title: string; group: string; tabs: string[]; capabilities: Capabilities; sections: Section[]; views?: PageView[]; generatedAt: string }

function capText(caps: Capabilities, layer: keyof Capabilities, what: string): Section[] {
  if (caps[layer].ok) return [];
  return [
    { type: 'text', title: `${what} · 能力受限`, content: `${caps[layer].reason}。${caps[layer].detail ? `位置：${caps[layer].detail}。` : ''}请按提示在飞牛原生入口处理；本页不会用演示数据填充。` },
    { type: 'actions', title: '下一步', items: [{ label: '重新探测', api: '/api/v1/settings/probe', method: 'POST', tone: 'primary' }, { label: '查看能力矩阵', page: 'settings' }] },
  ];
}
function withView(view: string, xs: Section[]): Section[] { return xs.map((s) => ({ ...s, view })); }
function pct(n: number): string { return `${n.toFixed(1)}%`; }
function size(n: number): string { if (n >= 1073741824) return `${(n/1073741824).toFixed(1)} GB`; if (n >= 1048576) return `${(n/1048576).toFixed(1)} MB`; if (n >= 1024) return `${(n/1024).toFixed(1)} KB`; return `${n} B`; }

type DiskInfo = Awaited<ReturnType<typeof disk>>;
let diskCache: { at: number; rows: DiskInfo } | null = null;
const DISK_CACHE_MS = 30_000;
const PSEUDO_MOUNT = /^\/(proc|sys|dev|run|runtime|tmp|etc|sandboxdata|runtimeio)(\/|$)/;
const PSEUDO_FS = /^(tmpfs|devtmpfs|sysfs|proc|cgroup2?|mqueue|shm|squashfs|nsfs|debugfs|tracefs|securityfs|pstore|bpf|autofs|binfmt_misc|hugetlbfs|ramfs|fusectl)(\s|$)/i;

export function isRealDiskMount(row: DiskInfo[number]): boolean {
  if (!row.mount || row.size <= 0) return false;
  if (PSEUDO_MOUNT.test(row.mount)) return false;
  if (/\/docker\/overlay2\//.test(row.mount)) return false;
  if (PSEUDO_FS.test(row.fs)) return false;
  return true;
}

function energySection(d: DiskInfo, s: ReturnType<typeof summary>, w: WeatherNow | null): Section {
  const cores = Math.max(1, os.cpus().length);
  const load1 = Number(s?.load1 ?? os.loadavg()[0] ?? 0);
  const loadPct = Math.min(100, load1 / cores * 100);
  const memTotal = os.totalmem(); const memFree = os.freemem(); const memUsed = Math.max(0, memTotal - memFree);
  const memPct = Number(s?.mem ?? (memTotal ? memUsed / memTotal * 100 : 0));
  const mount = (m: string): DiskInfo[number] | undefined => d.find((x) => x.mount === m);
  const diskRing = (label: string, m: string): { label: string; value: string; unit: string; detail: string; pct: number; tone: 'accent' | 'warn' } => {
    const x = mount(m); const p = x ? x.used / Math.max(1, x.size) * 100 : 0;
    return { label, value: x ? p.toFixed(2) : '—', unit: '%', detail: x ? `${size(x.used)} / ${size(x.size)}` : '未取得挂载点', pct: p, tone: p >= 85 ? 'warn' : 'accent' };
  };
  const rings = [
    { label: '负载', value: loadPct.toFixed(1), unit: '%', detail: loadPct >= 80 ? '负载偏高' : loadPct >= 50 ? '运行正常' : '运行流畅', pct: loadPct, tone: loadPct >= 80 ? 'warn' as const : 'accent' as const },
    { label: 'CPU', value: Number(s?.cpu ?? 0).toFixed(1), unit: '%', detail: `${load1.toFixed(2)} / ${cores} 核`, pct: Number(s?.cpu ?? 0), tone: Number(s?.cpu ?? 0) >= 85 ? 'warn' as const : 'accent' as const },
    { label: '内存', value: memPct.toFixed(1), unit: '%', detail: `${size(memUsed)} / ${size(memTotal)}`, pct: memPct, tone: memPct >= 85 ? 'warn' as const : 'accent' as const },
    diskRing('/', '/'), diskRing('/fs', '/fs'), diskRing('/vol1', '/vol1'),
  ];
  return { type: 'energy', title: '状态', greeting: greetingText(), dateText: dateLabel(), weather: w, rings };
}

export async function getDashboardLive(): Promise<{ at: string; energy: Section }> {
  const s = summary();
  const now = Date.now();
  if (!diskCache || now - diskCache.at > DISK_CACHE_MS) diskCache = { at: now, rows: await disk() };
  const d = diskCache.rows; const w = await weatherNow();
  return { at: new Date().toISOString(), energy: energySection(d, s, w) };
}


async function containersOf(caps: Capabilities): Promise<Array<Record<string, unknown>>> {
  if (!caps.t3.ok) return [];
  try { return await docker.containers(); } catch { return []; }
}
function grouped(cs: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return cs.map((c) => {
    const names = Array.isArray(c.Names) ? c.Names : [];
    const labels = (c.Labels ?? {}) as Record<string, string>;
    return {
      id: String(c.Id ?? '').slice(0, 12), fullId: String(c.Id ?? ''), name: String(names[0] ?? '').replace(/^\//, ''), image: String(c.Image ?? ''),
      state: String(c.State ?? ''), status: String(c.Status ?? ''), created: String(c.Created ?? ''),
      ports: Array.isArray(c.Ports) ? c.Ports.map((x) => { const p = x as Record<string, unknown>; return p.PublicPort ? `${p.PublicPort}→${p.PrivatePort}/${p.Type ?? 'tcp'}` : `${p.PrivatePort}/${p.Type ?? 'tcp'}`; }).join('，') : '',
      project: String(labels['com.docker.compose.project'] ?? ''), kind: 'container',
    };
  });
}
function folderRows(raw: unknown): Array<Record<string, unknown>> {
  const paths = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' && Array.isArray((raw as { paths?: unknown[] }).paths)) ? (raw as { paths: unknown[] }).paths : [];
  return paths.map((p) => ({ path: String(p), name: path.basename(String(p)), state: 'ok' }));
}

function downloadTaskRows(raw: unknown): Array<Record<string, unknown>> {
  const candidate = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as { tasks?: unknown[]; items?: unknown[]; data?: unknown[]; list?: unknown[] }).tasks
        ?? (raw as { items?: unknown[] }).items
        ?? (raw as { data?: unknown[] }).data
        ?? (raw as { list?: unknown[] }).list
        ?? [])
      : [];
  if (!Array.isArray(candidate)) return [];
  return candidate.map((item, index) => {
    if (typeof item !== 'object' || item === null) {
      return { 序号: index + 1, 名称: String(item), 状态: '—', 进度: '—', 大小: '—', 保存目录: '—', 原始数据: JSON.stringify({ value: item }) };
    }
    const row = item as Record<string, unknown>;
    const pick = (...keys: string[]): unknown => {
      for (const key of keys) {
        if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
      }
      return '—';
    };
    return {
      序号: index + 1,
      名称: String(pick('name', 'fileName', 'title', 'uri', 'url')),
      状态: String(pick('status', 'state', 'progressState')),
      进度: String(pick('progress', 'percent', 'downloadProgress', 'completedPercent')),
      大小: String(pick('size', 'totalSize', 'total', 'bytes')),
      保存目录: String(pick('saveDir', 'path', 'downloadDir', 'targetDir')),
      原始数据: JSON.stringify(row),
    };
  });
}

function photoFolderRows(raw: unknown): Array<Record<string, unknown>> {
  const candidate = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as { folders?: unknown[]; items?: unknown[]; data?: unknown[]; list?: unknown[]; photos?: unknown[] }).folders
        ?? (raw as { items?: unknown[] }).items
        ?? (raw as { data?: unknown[] }).data
        ?? (raw as { list?: unknown[] }).list
        ?? (raw as { photos?: unknown[] }).photos
        ?? [])
      : [];
  if (!Array.isArray(candidate)) return [];
  return candidate.map((item, index) => {
    if (typeof item !== 'object' || item === null) {
      return { 序号: index + 1, 相册或目录: String(item), 照片数: '—', 更新时间: '—', 路径: '—', 原始数据: JSON.stringify({ value: item }) };
    }
    const row = item as Record<string, unknown>;
    const pick = (...keys: string[]): unknown => {
      for (const key of keys) {
        if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
      }
      return '—';
    };
    return {
      序号: index + 1,
      相册或目录: String(pick('name', 'title', 'folderName', 'path', 'dir')),
      照片数: String(pick('photoCount', 'count', 'total', 'items', 'imageCount')),
      更新时间: String(pick('updatedAt', 'modifiedAt', 'lastModified', 'updateTime')),
      路径: String(pick('path', 'folderPath', 'dir', 'targetDir')),
      原始数据: JSON.stringify(row),
    };
  });
}

async function pageBody(id: string, caps: Capabilities, uid: string, query: URLSearchParams): Promise<Section[]> {
  const settings = getSettings();
  const publicSettingsSnapshot = publicSettings();
  if (id === 'native') {
    let ns: Awaited<ReturnType<typeof nativeStatus>>;
    try { ns = await nativeStatus(uid); } catch (e) {
      return [{ type: 'text', title: '原生能力未授权', content: e instanceof Error ? e.message : String(e) }, { type: 'actions', title: '下一步', items: [{ label: '前往授权', page: 'settings' }] }];
    }
    const okCount = ns.domains.filter((d) => d.ok).length;
    const rows = ns.domains.map((d) => ({ id: d.id, 域: d.label, Scope: d.scope, 状态: d.ok ? 'ok' : 'warn', 摘要: d.summary ?? d.error ?? '', 耗时: `${d.ms} ms` }));
    const acts = listActions();
    return [
      { type: 'stats', title: '原生执行面', items: [
        { label: '可用域', value: `${okCount}/${ns.domains.length}`, state: okCount === ns.domains.length ? 'ok' : 'warn', hint: `官方 fnos-cli ${ns.source.split(' ').at(-1)}` },
        { label: '已实现动作', value: String(acts.filter((a) => a.implemented && a.risk !== 'black').length), state: 'ok', hint: '含应用中心卸载/配置/自动更新；红级执行前二次确认' },
        { label: '授权模型', value: 'T5 3级', state: 'ok', hint: '不新增长期凭据；CLI 令牌同步回 T5' },
        { label: 'Scope', value: '11/11', state: 'ok', hint: '应用中心/Docker/文件/存储/用户/日志/下载/相册/百度/系统/网络' },
      ] },
      { type: 'table', title: '十一域原生读取', columns: ['域','Scope','状态','摘要','耗时'], rows, empty: '完成 T5 授权后刷新' },
      { type: 'table', title: '受控动作目录', columns: ['动作','域','等级','参数','状态'], rows: acts.map((a) => ({ 动作: a.label, 域: a.domain, 等级: a.risk, 参数: a.params.join(', '), 状态: a.risk === 'black' ? '仅原生入口' : a.implemented ? 'ok' : '未接通' })), empty: '无动作' },
      { type: 'text', title: '边界', content: '本页的执行引擎是飞牛官方 fnos-cli，仍使用当前 T5 用户态授权；不做 root/宿主级操作。SSH、清空日志、卸载应用纳入红级，执行前二次确认；电源、格式化不在本页开放。' },
    ];
  }
  if (id === 'dashboard') {
    const s = summary(); const d = await disk(); diskCache = { at: Date.now(), rows: d }; const root = d.find((x) => x.mount === '/') ?? d[0];
    const cs = await containersOf(caps); const checks = await runChecks(uid);
    const series = recent('1h');
    const capsAll = Object.values(caps); const capsOk = capsAll.filter((x) => x.ok).length;
    const activeAlerts = readJson<Array<Record<string,unknown>>>(dataPath('alerts.json'), []).filter((a) => a.status !== 'closed').length;
    const runningCs = cs.filter((c) => String(c.State) === 'running').length;
    const rootPct = root ? Math.round(root.used / Math.max(1, root.size) * 100) : -1;
    const [w] = await Promise.all([weatherNow(), checks]);
    const energy = energySection(d, s, w);
    return [
      energy,
      { type: 'stats', title: '今日状态', items: [
        { label: '体检分', value: String(checks.score), state: checks.coverage >= 60 && checks.score >= 90 ? 'ok' : 'warn', hint: `已核验 ${checks.coverage}%｜待核验 ${checks.summary.info ?? 0}` },
        { label: '活动告警', value: String(activeAlerts), state: activeAlerts ? 'warn' : 'ok', hint: '认领或关闭后更新' },
        { label: '容器', value: caps.t3.ok ? `${runningCs}/${cs.length}` : '受限', state: caps.t3.ok ? 'ok' : 'limited', hint: caps.t3.ok ? '运行中/总数' : caps.t3.reason },
        { label: '能力', value: `${capsOk}/${capsAll.length}`, state: capsAll.every((x) => x.ok) ? 'ok' : 'warn', hint: 'T5 未授权时写能力受限' },
        { label: 'CPU', value: pct(s?.cpu ?? 0), state: (s?.cpu ?? 0) > 85 ? 'warn' : 'ok', hint: '最近一次采样' },
        { label: '内存', value: pct(s?.mem ?? 0), state: (s?.mem ?? 0) > 85 ? 'warn' : 'ok', hint: '最近一次采样' },
        { label: '根卷', value: root ? pct(root.used / Math.max(1, root.size) * 100) : '未知', state: root && root.used / Math.max(1, root.size) > .85 ? 'warn' : 'ok', hint: root ? `${size(root.used)} / ${size(root.size)}` : '未取得挂载点' },
        { label: '应用数据', value: size(s?.dataBytes ?? 0), state: 'ok', hint: 'fnbox 自身占用' },
      ] },
      { type: 'chart', title: '1 小时趋势', series: [
        { name: 'CPU', unit: '%', points: series.map((x) => x.cpu) }, { name: '内存', unit: '%', points: series.map((x) => x.mem) },
      ], labels: series.map((x) => x.ts) },
      { type: 'bars', title: '容量水位', items: d.filter(isRealDiskMount).sort((a, b) => b.size - a.size).slice(0, 7).map((x) => ({ label: x.mount, value: Math.round(x.used/1073741824*10)/10, max: Math.round(x.size/1073741824*10)/10, detail: `${size(x.used)} / ${size(x.size)}`, state: x.used/x.size > .85 ? 'warn' : 'ok' })) },
      { type: 'actions', title: '快捷动作', items: [
        { label: '立即体检', detail: '重新核验 33 项可核验项与 13 项边界提示', api: '/api/v1/checks/run', method: 'POST', tone: 'primary' },
        { label: '查看告警', detail: '活动告警、规则与渠道', page: 'alerts' },
        { label: '问 AI', detail: '带证据分析当前状态', page: 'assistant' },
        { label: '文件容量', detail: '浏览应用数据与回收站', page: 'files' },
      ] },
    ];
  }
  if (id === 'alerts') {
    const alerts = readJson<Array<Record<string, unknown>>>(dataPath('alerts.json'), []);
    const rules = readJson<Array<Record<string, unknown>>>(dataPath('alert-rules.json'), []);
    const channels = readJson<Array<Record<string, unknown>>>(dataPath('alert-channels.json'), []);
    return [
      { type: 'table', title: '活动告警', columns: ['时间','级别','来源','消息','状态'], rows: alerts.slice(-50).reverse().map((a) => ({ ...a, kind: 'alert' })), empty: '暂无告警；在“规则”创建阈值规则后，评估会写入这里。' },
      { type: 'table', title: '规则', columns: ['id','metric','threshold','level','enabled','updatedAt'], rows: rules.map((r) => ({ ...r, kind: 'rule' })), empty: '还没有规则。可在下一页创建 CPU / 内存 / 容量阈值。' },
      { type: 'form', title: '新建规则', description: '规则由本地评估器按采集样本执行；创建后进入预演与审计。', planKind: 'alerts.rule.create', target: 'rule', submitLabel: '创建规则', fields: [
        { key: 'metric', label: '指标', type: 'select', value: 'cpu', options: [{value:'cpu',label:'CPU 使用率'},{value:'mem',label:'内存使用率'},{value:'disk',label:'根卷容量'}] },
        { key: 'threshold', label: '阈值', type: 'number', value: 85, min: 1, max: 100, help: '百分比' },
        { key: 'level', label: '级别', type: 'select', value: 'warn', options: [{value:'warn',label:'warn'},{value:'bad',label:'bad'}] },
        { key: 'enabled', label: '启用', type: 'checkbox', value: true },
      ] },
      { type: 'form', title: '通知渠道', description: 'Webhook 只发送告警摘要，不包含 token、密钥与原始路径。', planKind: 'settings.update', target: 'settings', submitLabel: '保存渠道', testApi: '/api/v1/alerts/channels/test', fields: [
        { key: 'notifyEnabled', label: '启用 Webhook', type: 'checkbox', value: settings.notify.enabled },
        { key: 'webhookUrl', label: 'Webhook 地址', type: 'text', value: String((publicSettingsSnapshot.notify as Record<string, unknown>).webhookUrl ?? ''), placeholder: 'https://example.com/hooks/...' },
      ] },
    ];
  }
  if (id === 'guide') {
    const r = await runChecks(uid);
    return [
      { type: 'checks', title: '体检报告', summary: r.summary, score: r.score, coverage: r.coverage, verified: r.verified, verifiable: r.verifiable, boundary: r.boundary, checks: r.checks as unknown as Array<Record<string, unknown>> },
      { type: 'table', title: '检查项库', columns: ['id','domain','title','level','detail','advice'], rows: r.checks as unknown as Array<Record<string, unknown>>, empty: '没有检查项。' },
      { type: 'table', title: '闭环工单', columns: ['id','kind','target','state','risk','createdAt'], rows: listPlans().slice(0, 50) as unknown as Array<Record<string, unknown>>, empty: '还没有预演或执行记录。' },
    ];
  }
  if (id === 'assistant') {
    return [
      { type: 'ai-assistant', title: 'AI 运维助手', content: '对话、证据、会话历史与工具边界集中在同一面板；写操作仍走计划确认。' },
      { type: 'table', title: '最近审计会话', columns: ['at','question','model','provider'], rows: readJson<Array<Record<string, unknown>>>(dataPath('ai-sessions.json'), []).slice(-20).reverse(), empty: '还没有会话。' },
      { type: 'table', title: '工具边界', columns: ['name','risk','role','description'], rows: AI_TOOLS.map((t) => ({ ...t, id: t.name })), empty: '工具白名单为空。' },
    ];
  }
  if (id === 'insight') {
    const r = await runChecks(uid); const issues = r.checks.filter((c) => c.level === 'bad' || c.level === 'warn');
    return [
      { type: 'stats', title: '体检结论', items: [{ label: '评分', value: String(r.score), state: r.score >= 90 ? 'ok' : 'warn' }, { label: '覆盖率', value: `${r.coverage}%`, state: r.coverage >= 60 ? 'ok' : 'warn', hint: '已核验 / 全部' }, { label: '异常', value: String(issues.length), state: issues.length ? 'warn' : 'ok' }] },
      { type: 'list', title: '异常清单', items: issues.length ? issues.map((c) => ({ title: `${c.domain} · ${c.title}`, detail: c.detail, state: c.level })) : [{ title: '当前没有 bad / warn', detail: '继续看 limited 项，确认是能力缺失还是待配置', state: 'ok' }] },
      { type: 'text', title: '证据与根因口径', content: '根因只引用体检证据、告警、变更账本与容器状态。先看受影响对象，再看最近变更；没有证据时标记“待核验”，不生成推测。' },
    ];
  }
  if (id === 'reports') {
    const list = readJson<Array<Record<string, unknown>>>(dataPath('reports.json'), []);
    const r = await runChecks(uid);
    return [
      { type: 'table', title: '报告列表', columns: ['at','title','score','coverage','taskId'], rows: list.slice(-30).reverse(), empty: '还没有报告；点击“生成报告”。' },
      { type: 'actions', title: '生成与导出', items: [{ label: '生成巡检报告', detail: '汇总当前体检、告警与变更', api: '/api/v1/reports/run', method: 'POST', tone: 'primary' }] },
      { type: 'stats', title: '当前基线', items: [{ label: '评分', value: String(r.score), state: r.score >= 90 ? 'ok' : 'warn' }, { label: '覆盖率', value: `${r.coverage}%`, state: r.coverage >= 60 ? 'ok' : 'warn' }, { label: '报告数', value: String(list.length) }] },
    ];
  }
  if (id === 'automate') {
    const rules = readJson<Array<Record<string, unknown>>>(dataPath('automations.json'), []);
    return [
      { type: 'table', title: '规则流', columns: ['id','trigger','action','enabled','lastRun'], rows: rules.filter((x) => x.status === 'success').slice(-30).reverse(), empty: '还没有规则。可先使用“计划任务”的四类安全动作。' },
      { type: 'table', title: '触发器与动作库', columns: ['type','name','risk','description'], rows: [
        { id:'checks', type:'触发器', name:'定时', risk:'green', description:'按间隔运行体检' },
        { id:'report', type:'动作', name:'生成报告', risk:'green', description:'写入 reports.json' },
        { id:'probe', type:'动作', name:'能力探测', risk:'green', description:'刷新 T1-T5 状态' },
        { id:'backup', type:'动作', name:'配置备份', risk:'yellow', description:'写入应用备份目录' },
      ] },
      { type: 'table', title: '运行记录', columns: ['at','name','action','status','result'], rows: listRuns().slice(0, 50) as unknown as Array<Record<string, unknown>>, empty: '还没有运行记录。' },
    ];
  }
  if (id === 'governance') {
    const sessions = readJson<Array<Record<string, unknown>>>(dataPath('ai-sessions.json'), []);
    return [
      { type: 'stats', title: '模型与密钥', items: [{ label: '主模型', value: settings.ai.name || settings.ai.provider, state: settings.ai.enabled ? 'ok' : 'limited' }, { label: '主模型名', value: settings.ai.model || '未配置' }, { label: '备用模型', value: settings.ai.fallback.enabled ? `${settings.ai.fallback.name} / ${settings.ai.fallback.model}` : '未启用' }, { label: '出网脱敏', value: 'IP / MAC / 路径 / 用户名' }] },
      { type: 'table', title: '工具白名单', columns: ['name','risk','role','description'], rows: AI_TOOLS.map((t) => ({ ...t, id:t.name })) },
      { type: 'text', title: '数据脱敏', content: '发往外部模型前移除 IP、MAC、用户名、绝对路径与令牌；只保留对象名、状态、计数与时间。密钥只存本地，不回传前端。' },
      { type: 'table', title: '审计与成本', columns: ['at','question','model','provider'], rows: sessions.slice(-30).reverse(), empty: '还没有 AI 调用。' },
    ];
  }
  if (id === 'appstore') {
    if (!caps.t5.ok) return capText(caps, 't5', '应用商店');
    try {
      return [await appStoreData(uid) as unknown as Section];
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return [{ type: 'text', title: '应用商店暂不可用', content: `${msg}\n\n应用商店需要 T5 3 级授权（包含 trim.appcenter.all）。到设置页完成授权后刷新本页。` }];
    }
  }
  if (id === 'apps') {
    if (!caps.t3.ok) return capText(caps, 't3', 'Docker 容器');
    const cs = await containersOf(caps); const g = grouped(cs);
    const projects = [...new Set(g.map((c) => String(c.project || c.name).split('_')[0]))];
    return [
      { type: 'table', title: 'Compose 项目', columns: ['项目','容器','镜像','状态'], rows: g.filter((c) => c.project).map((c) => ({ 项目:c.project, 容器:c.name, 镜像:c.image, 状态:c.status, id:c.id })) },
      { type: 'table', title: '健康检查', columns: ['名称','状态','健康','重启策略'], rows: g.map((c) => ({ id:c.id, 名称:c.name, 状态:c.state, 健康:/unhealthy/i.test(String(c.status)) ? 'unhealthy' : /healthy/i.test(String(c.status)) ? 'healthy' : '无健康检查', 重启策略:'compose 默认' })) },
      { type: 'text', title: '部署边界', content: '应用部署以 Compose 项目为对象，模板、环境变量、域名证书与版本回滚由 Compose 文件和飞牛原生入口管理；应用内不直接改写宿主机 Compose 文件。' },
    ];
  }
  if (id === 'openapi') {
    const spec = readJson<Record<string, unknown>>(path.join(APP_DEST, 'openapi.json'), {});
    const paths = Object.entries((spec.paths ?? {}) as Record<string, Record<string, unknown>>).map(([p, ops]) => ({ path:p, methods:Object.keys(ops).join(', '), scope:p.includes('/files') ? 'trim.file' : p.includes('/settings') ? '本地' : '只读' }));
    return [
      { type: 'stats', title: 'T1 状态', items: [{ label: 'Token', value: process.env.TRIM_API_TOKEN ? '进程内可用' : '不可用', state: process.env.TRIM_API_TOKEN ? 'ok' : 'limited' }, { label: 'Socket', value: 'apiscope', state: caps.t1.ok ? 'ok' : 'limited' }, { label: '接口', value: String(paths.length) }] },
      { type: 'table', title: '接口目录', columns: ['path','methods','scope'], rows: paths },
      { type: 'table', title: 'Scope 与令牌', columns: ['scope','用途'], rows: [
        {scope:'trim.system.getPlatformConfig', 用途:'平台配置只读'},
        {scope:'trim.file.sharedAccess', 用途:'共享授权'},
        {scope:'trim.file.userAccess', 用途:'用户目录授权'},
        {scope:'trim.file.userAcl', 用途:'ACL 校验'},
        {scope:'trim.file.path', 用途:'路径转换'},
      ] },
    ];
  }
  if (id === 'docker') {
    if (!caps.t3.ok) return capText(caps, 't3', 'Docker');
    const cs = grouped(await containersOf(caps));
    const images = (await docker.images().catch(() => [])) as Array<Record<string, unknown>>;
    const volumesRaw = await docker.volumes().catch(() => ({ Volumes: [] }));
    const volumes = (Array.isArray((volumesRaw as { Volumes?: unknown[] }).Volumes) ? (volumesRaw as { Volumes: unknown[] }).Volumes : []) as Array<Record<string, unknown>>;
    const networks = (await docker.networks().catch(() => [])) as Array<Record<string, unknown>>;
    const df = await docker.systemDf().catch(() => ({}) as Record<string, unknown>);
    const layers = Number((df as Record<string, unknown>).LayersSize ?? 0);
    const t5 = t5Status(uid);
    const dataRoot = getSettings().dockerDataRoot;
    const nativeScoped = t5.authorized && t5.scopes.includes('trim.docker.all');
    let liveStats: Record<string, Record<string, unknown>> = {};
    let composeRaw: Array<Record<string, unknown>> = [];
    if (nativeScoped) {
      const [st, cp] = await Promise.all([
        nativeExecute(uid, 'docker.stats', {}, 'page').catch(() => null),
        nativeExecute(uid, 'docker.compose.list', {}, 'page').catch(() => null),
      ]);
      if (st && st.result && typeof st.result === 'object' && !Array.isArray(st.result)) liveStats = st.result as Record<string, Record<string, unknown>>;
      if (cp && Array.isArray(cp.result)) composeRaw = cp.result as Array<Record<string, unknown>>;
    }
    let cpuSum = 0; let memSum = 0;
    for (const v of Object.values(liveStats)) { cpuSum += Number(v.cpuUsage ?? 0); memSum += Number(v.usedMem ?? 0); }
    const dockerStateText = (state: string, status = ''): string => {
      const base: Record<string, string> = { running: '运行中', exited: '已退出', created: '未启动', restarting: '反复重启', paused: '已暂停', dead: '异常停止', removing: '删除中' };
      const code = status.match(/Exited \((\d+)\)/)?.[1];
      const codeHint: Record<string, string> = {
        '0': '程序正常结束', '1': '启动或运行报错，查看日志', '137': '被强制终止，常见于内存不足或 kill -9',
        '143': '收到终止信号后退出', '139': '进程崩溃（段错误）', '126': '命令不可执行', '127': '命令或文件不存在',
      };
      const label = base[state] ?? (state || '未知');
      return code ? `${label} · 退出码 ${code}（${codeHint[code] ?? '查看容器日志'}）` : label;
    };
    const withStat: Array<Record<string, any>> = cs.map((c) => {
      const s = liveStats[String(c.fullId)] ?? {};
      return { ...c, '状态': dockerStateText(String(c.state ?? ''), String(c.status ?? '')), cpu: `${Number(s.cpuUsage ?? 0).toFixed(2)}%`, mem: size(Number(s.usedMem ?? 0)), hasStat: Object.keys(s).length > 0 };
    });
    const running = cs.filter((c) => c.state === 'running');
    const abnormal = withStat.filter((c) => c.state !== 'running');
    const projectNames = [...new Set(cs.map((c) => String(c.project)).filter(Boolean))];
    const composeLabel = (raw: string): string => ({ ready: '运行中', running: '运行中', created: '已创建', stopped: '已停止', exited: '已停止', failed: '启动失败', building: '构建中', starting: '启动中', stopping: '停止中', restarting: '重启中', mixed: '部分运行' } as Record<string, string>)[raw.toLowerCase()] ?? raw;
    const composeRows: Array<Record<string, any>> = composeRaw.length ? composeRaw.map((p): Record<string, any> => {
      const box = (p.Containers ?? {}) as Record<string, unknown>;
      const raw = String(p.Status ?? (Number(box.running ?? 0) === Number(box.total ?? 0) ? 'ready' : 'mixed'));
      const orphaned = Boolean(p.Orphaned);
      const label = orphaned ? '项目孤立（配置缺失）' : composeLabel(raw);
      const advice = orphaned ? '项目目录或 compose 文件已不存在；可清理无效记录或重新创建' : raw === 'failed' ? '项目启动失败；先查看项目日志再重试' : '—';
      return { id: String(p.Name ?? ''), 项目: String(p.Name ?? ''), 状态: label, 诊断: advice, raw, orphaned, 容器: `${Number(box.running ?? 0)}/${Number(box.total ?? 0)}`, 配置: String(p.ConfigFiles ?? '—'), kind: 'compose' };
    }) : projectNames.map((name): Record<string, any> => {
      const list = cs.filter((c) => c.project === name);
      const raw = list.every((c) => c.state === 'running') ? 'ready' : 'mixed';
      return { id: name, 项目: name, 状态: composeLabel(raw), 诊断: '—', raw, 容器: `${list.filter((c) => c.state === 'running').length}/${list.length}`, 配置: '—', kind: 'compose' };
    });
    const imageRows = images.map((i) => {
      const tags = Array.isArray(i.RepoTags) ? i.RepoTags as string[] : [];
      return {
        id: String(i.Id ?? ''), ref: tags[0] ?? '', 镜像: tags.join('，') || '<none>', ID: String(i.Id ?? '').replace(/^sha256:/, '').slice(0, 12),
        大小: size(Number(i.Size ?? 0)), 创建: new Date(Number(i.Created ?? 0) * 1000).toISOString(),
        容器: Number(i.Containers ?? 0), 可升级: Boolean(i.Upgradable), kind: 'image',
      };
    });
    const networkRows = networks.map((n) => ({ id: n.Name, ref: n.Name, 名称: n.Name, 驱动: n.Driver, 范围: n.Scope, 容器数: Array.isArray((n as { Containers?: unknown[] }).Containers) ? (n as { Containers: unknown[] }).Containers.length : 0, kind: 'network' }));
    const volumeRows = volumes.map((v) => ({ id: String(v.Name ?? ''), 名称: String(v.Name ?? ''), 驱动: String(v.Driver ?? 'local'), 挂载点: String(v.Mountpoint ?? '—'), 创建时间: v.CreatedAt ? String(v.CreatedAt) : '—', kind: 'volume' }));
    const acts = listActions().filter((a) => a.domain === 'docker');
    const riskCount = { read: acts.filter((a) => a.risk === 'read').length, yellow: acts.filter((a) => a.risk === 'yellow').length, red: acts.filter((a) => a.risk === 'red').length };
    const anomalyItems = abnormal.map((c) => ({ title: `${c.name} · ${c.image}`, detail: `${String(c.状态 ?? '')}${c.project ? `｜Compose ${c.project}` : ''}${c.state === 'restarting' ? '；建议查看日志后重启' : ''}`, state: c.state === 'restarting' ? 'warn' : 'bad', page: 'docker', tab: 1 })).slice(0, 8);
    const failedCompose = composeRows.filter((p) => p.raw === 'failed');
    if (failedCompose.length) {
      const orphanedCount = failedCompose.filter((p) => p.orphaned).length;
      const reason = orphanedCount === failedCompose.length ? '项目配置目录或 compose 文件已不存在，记录处于孤立状态' : orphanedCount ? '部分项目配置缺失，另有项目启动失败' : '项目启动失败';
      anomalyItems.unshift({ title: `Compose 项目异常 · ${failedCompose.length} 个`, detail: `${failedCompose.map((p) => p.项目).join('、')}：${reason}。打开 Compose 视图查看配置路径，或清理无效记录后重新创建。`, state: 'bad', page: 'docker', tab: 2 });
    }
    const containerRows = withStat.map((c) => ({
      ...c,
      状态: c.state === 'running' ? '已启动' : '已停止',
      状态详情: String(c.状态 ?? ''),
      资源使用率: c.hasStat ? `${String(c.cpu ?? '—')} · ${String(c.mem ?? '—')}` : '—',
      'IP 地址': '—',
      关联资源: c.project ? `Compose: ${String(c.project)}` : '独立容器',
      端口: String(c.ports ?? '') || '—',
      描述: '—',
    }));
    return [
      { type: 'stats', title: '概览', view: '概览', items: [
        { label: '容器', value: `${running.length}/${cs.length}`, state: abnormal.length ? 'warn' : 'ok', hint: `${abnormal.length} 个未运行` },
        { label: 'CPU', value: `${cpuSum.toFixed(2)}%`, state: 'ok', hint: nativeScoped ? 'docker stats 实时聚合' : 'T5 未授权，仅容器状态' },
        { label: '内存', value: size(memSum), state: 'ok', hint: '所有运行中容器合计' },
        { label: '编排', value: String(composeRows.length), hint: `${composeRows.filter((p) => p.raw === 'ready' || p.raw === 'running').length} 运行` },
        { label: '镜像', value: `${images.filter((i) => Number(i.Containers ?? 0) > 0).length}/${images.length}`, hint: `${size(layers)} 镜像层` },
        { label: '网络 / 卷', value: `${networks.length} / ${volumes.length}`, hint: `${projectNames.length} 个编排项目` },
      ] },
      { type: 'list', title: '运行异常', view: '概览', items: anomalyItems, ...(anomalyItems.length ? {} : { items: [] }) },
      { type: 'actions', title: '概览快捷操作', view: '概览', items: [
        { label: '刷新状态', page: 'docker' },
        { label: '清理未使用镜像', detail: '红色动作，执行前二次确认', nativeAction: 'docker.image.prune', nativeParams: {}, nativeRisk: 'red', tone: 'danger' },
        { label: '重启 Docker 服务', detail: '所有容器会短暂中断；执行前二次确认', nativeAction: 'docker.system.restart', nativeRisk: 'red', tone: 'danger' },
        { label: '查看全部能力', page: 'docker', params: { tab: 8 } },
      ] },
      { type: 'table', title: '容器', view: '容器', columns: ['名称','镜像','状态','资源使用率','IP 地址','关联资源','端口','描述'], rows: containerRows, empty: '没有容器。' },
      { type: 'table', title: '编排', view: '编排', columns: ['项目','状态','诊断','容器','配置'], rows: composeRows, empty: '没有编排项目。' },
      { type: 'actions', title: '编排操作', view: '编排', items: [
        { label: '创建项目', detail: '目录保持默认根目录时自动追加项目名；也可填写其他绝对路径', nativeAction: 'docker.compose.create', nativeParams: { fields: { project_name: '', folder: dataRoot, file: 'docker-compose.yml', auto_build: false } }, nativeRisk: 'yellow' },
        { label: '探测目录', detail: '检查目录下是否存在 compose 文件', nativeAction: 'docker.compose.existing-file', nativeParams: { fields: { folder: '' } }, nativeRisk: 'yellow' },
        { label: '构建项目', detail: '按项目名执行 compose build', nativeAction: 'docker.compose.build', nativeParams: { project: '' }, nativeRisk: 'yellow' },
        { label: '重启项目', detail: '按项目名重启全部服务', nativeAction: 'docker.compose.restart', nativeParams: { project: '' }, nativeRisk: 'yellow' },
        { label: '清理项目', detail: '删除容器与网络；保留卷与目录，执行前二次确认', nativeAction: 'docker.compose.clear', nativeParams: { project: '' }, nativeRisk: 'red', tone: 'danger' },
        { label: '删除项目', detail: '删除项目记录与工作目录，执行前二次确认', nativeAction: 'docker.compose.delete', nativeParams: { project: '' }, nativeRisk: 'red', tone: 'danger' },
      ] },
      { type: 'table', title: '镜像', view: '镜像', columns: ['镜像','ID','大小','创建','容器','可升级'], rows: imageRows, empty: '没有镜像。' },
      { type: 'actions', title: '镜像操作', view: '镜像', items: [
        { label: '拉取镜像', detail: '输入镜像引用后执行；写磁盘与网络', nativeAction: 'docker.image.pull', nativeParams: { ref: 'nginx:latest' }, nativeRisk: 'yellow' },
        { label: '导入镜像', detail: '填写 imageLoad JSON（NAS 路径）', nativeAction: 'docker.image.load', nativeParams: { fields: { filePath: '' } }, nativeRisk: 'yellow' },
        { label: '导出镜像', detail: '填写 imageSave JSON（NAS 路径）', nativeAction: 'docker.image.save', nativeParams: { fields: { imageId: '', filePath: '' } }, nativeRisk: 'yellow' },
        { label: '清理未使用镜像', detail: '删除悬空镜像与构建缓存，执行前二次确认', nativeAction: 'docker.image.prune', nativeParams: {}, nativeRisk: 'red', tone: 'danger' },
        { label: '升级镜像', detail: '按 imageId 拉取新版本，执行前二次确认', nativeAction: 'docker.image.upgrade', nativeParams: { fields: { imageId: '', retry: false } }, nativeRisk: 'red', tone: 'danger' },
      ] },
      { type: 'table', title: '网络', view: '网络', columns: ['名称','驱动','范围','容器数'], rows: networkRows, empty: '没有自定义网络。' },
      { type: 'actions', title: '网络操作', view: '网络', items: [
        { label: '新建网络', detail: '填写官方 networkCreate JSON', nativeAction: 'docker.network.create', nativeParams: { fields: { Name: 'fnbox-net', Driver: 'bridge' } }, nativeRisk: 'yellow' },
        { label: '连接容器', detail: '把容器接入指定网络', nativeAction: 'docker.network.connect', nativeParams: { fields: { NetworkID: 'fnbox-net', Container: '' } }, nativeRisk: 'yellow' },
        { label: '断开容器', detail: '把容器从网络中断开', nativeAction: 'docker.network.disconnect', nativeParams: { fields: { NetworkID: 'fnbox-net', Container: '', Force: false } }, nativeRisk: 'yellow' },
        { label: '删除网络', detail: '执行前二次确认', nativeAction: 'docker.network.rm', nativeParams: { fields: { NetworkID: 'fnbox-net' } }, nativeRisk: 'red', tone: 'danger' },
      ] },
      { type: 'table', title: '存储卷', view: '存储卷', columns: ['名称','驱动','挂载点','创建时间'], rows: volumeRows, empty: '没有数据卷。' },
      { type: 'search', title: '仓库', view: '仓库', action: '/api/v1/docker/registry', placeholder: '搜索 Docker Hub，例如 nginx、postgres', columns: ['镜像','说明','Star','拉取量','官方'], rows: [], empty: '输入关键词搜索 Docker Hub；选中后可直接拉取。' },
      { type: 'actions', title: '仓库检索', view: '仓库', items: [
        { label: '官方仓库搜索', detail: '使用飞牛 registryHubRepoList；返回官方分页结构', nativeAction: 'docker.registry.repos', nativeParams: { fields: { key: 'nginx', page: 1, pageSize: 20 } }, nativeRisk: 'yellow' },
        { label: '查看标签', detail: '使用飞牛 registryHubTagList', nativeAction: 'docker.registry.tags', nativeParams: { fields: { repo: 'library/nginx' } }, nativeRisk: 'yellow' },
      ] },
      { type: 'text', title: '编排模版', view: '编排模版', content: '编排模版入口在这里。fnbox 当前没有内置模版库；可从「编排」页按项目名、目录与 compose 文件创建，或在应用商店安装带 compose 模版的应用。\n\n需要把某个模版沉淀成可复用方案时，把 compose 文件放到统一应用目录，再用「探测目录」识别。' },
      { type: 'stats', title: '全部能力', view: '配置', items: [
        { label: 'Docker 动作', value: String(acts.length), state: acts.every((a) => a.implemented) ? 'ok' : 'warn', hint: '官方端点逐项建模' },
        { label: '新容器目录', value: dataRoot, hint: '编排默认追加项目名' },
        { label: '只读 / 黄 / 红', value: `${riskCount.read} / ${riskCount.yellow} / ${riskCount.red}`, hint: '红级执行前二次确认' },
        { label: 'T5 Scope', value: nativeScoped ? 'trim.docker.all' : '未授权', state: nativeScoped ? 'ok' : 'limited', hint: `${t5.tier} 级授权` },
      ] },
      { type: 'table', title: 'Docker 能力目录', view: '配置', columns: ['动作','风险','参数','实现'], rows: acts.map((a) => ({ id: a.id, 动作: a.label, 风险: a.risk, 参数: a.params.join('，') || '—', 实现: a.implemented ? '是' : '否' })), empty: '没有动作。' },
      { type: 'form', title: '新容器默认持久化目录', view: '配置', description: `当前：${dataRoot || '未设置'}。只影响之后通过 fnbox 新建的容器或编排项目，不迁移现有容器；这是应用数据目录，不是 Docker 镜像/容器根目录。`, planKind: 'settings.update', target: 'settings', submitLabel: '保存目录', fields: [{ key: 'dockerDataRoot', label: '宿主机目录', type: 'text', value: dataRoot, placeholder: '例如 /vol<存储卷>/1000/docker/apps' }] },
      { type: 'actions', title: '服务与系统', view: '配置', items: [
        { label: '读取服务设置', detail: 'Docker 根目录、镜像加速、代理与自启', nativeAction: 'docker.system.settings', nativeParams: {}, nativeRisk: 'yellow' },
        { label: '开机自启', detail: '填写 systemAutoBoot JSON', nativeAction: 'docker.system.autoboot', nativeParams: { fields: { enable: true } }, nativeRisk: 'yellow' },
        { label: '设置镜像加速', detail: '填写 systemMirrorSetList JSON', nativeAction: 'docker.system.mirror-set', nativeParams: { fields: { mirrors: ['https://docker.mirrors.ustc.edu.cn'] } }, nativeRisk: 'yellow' },
        { label: '设置 Docker 代理', detail: '填写 systemSetProxy JSON', nativeAction: 'docker.system.proxy', nativeParams: { fields: { proxy: 'http://192.168.3.20:7890' } }, nativeRisk: 'yellow' },
        { label: '停止 Docker 服务', detail: '可选择同时停止容器；执行前二次确认', nativeAction: 'docker.system.stop', nativeParams: { stopContainers: true }, nativeRisk: 'red', tone: 'danger' },
        { label: '通用 Docker 端点', detail: '58 个官方端点白名单；红级需二次确认', nativeAction: 'docker.request', nativeParams: { endpoint: 'appcgi.dockermgr.systemSettingGet', fields: {} }, nativeRisk: 'red', tone: 'danger' },
      ] },
    ];
  }
  if (id === 'sites') {
    if (!caps.t3.ok) return capText(caps, 't3', '站点管理');
    const noEngine = async (snap: Awaited<ReturnType<typeof openRestySnapshot>>): Promise<Section[]> => {
      const tpls = listSiteTemplates();
      let runs: Awaited<ReturnType<typeof listRuntimes>> = [];
      try { runs = await listRuntimes(); } catch { runs = []; }
      const install: Section[] = withView('网站', [
        { type: 'stats', title: '引擎状态', items: [
          { label: 'OpenResty', value: '未安装', state: 'warn', hint: '整机未发现可接管的站点引擎' },
          { label: 'Docker', value: '可用', state: 'ok', hint: '可一键创建独立引擎' },
          { label: '默认端口', value: '18080 / 18443', hint: 'HTTP / HTTPS，安装后可改' },
          { label: '检测时间', value: snap.checkedAt.slice(11, 19), hint: '每次进入本页自动检测' },
        ] },
        { type: 'text', title: '是否安装 OpenResty', content: `当前整机没有可用的 OpenResty 站点引擎。站点管理依赖引擎来承载 HTTP/HTTPS 站点、反向代理和 TCP/UDP 转发，因此需要先安装。\n\n一键安装会创建独立容器 fnbox-openresty，使用官方 OpenResty 镜像，站点配置、证书、日志和网站目录都落在 fnbox 数据目录，不依赖任何第三方面板。安装后自动回到本页接管全部站点配置。` },
        { type: 'actions', title: '安装与接管', items: [
          { label: '一键安装 OpenResty', detail: '拉取官方镜像并创建 fnbox-openresty；开放 18080 / 18443', api: '/api/v1/sites/install', apiBody: { confirm: 'APPLY' }, confirm: 'APPLY', tone: 'primary' },
          { label: '重新检测', detail: '已自行安装时重新扫描整机容器', page: 'sites' },
          { label: '前往应用商店', detail: '也可从应用商店安装其他站点应用', page: 'appstore' },
        ] },
      ]);
      const cert: Section[] = withView('证书', [
        { type: 'stats', title: '证书', items: [ { label: '证书库', value: '0', hint: '等待引擎安装' }, { label: 'ACME', value: '内置', hint: 'Let’s Encrypt' }, { label: 'DNS 账户', value: String(dnsAccounts().length), hint: '用于自动签发' } ] },
        { type: 'text', title: '证书能力', content: '申请、上传、自签、DNS 账户和 ACME 账户均已下放；引擎安装后即可把证书绑定到站点并开启自动续签。' },
      ]);
      const tpl: Section[] = withView('模板', [
        { type: 'actions', title: '模板操作', items: [ { label: '上传 zip 模板', detail: '支持多文件与自动变量识别', ui: 'templateZip' } ] },
        { type: 'stats', title: '模板', items: [ { label: '内置模板', value: String(tpls.filter((x) => x.id.startsWith('builtin-')).length), hint: '静态 / 反向代理 / PHP' }, { label: '自定义', value: String(tpls.filter((x) => !x.id.startsWith('builtin-')).length), hint: '可复用配置' } ] },
        { type: 'table', title: '模板库', columns: ['模板名称','模板类型','变量定义','备注','时间'], rows: tpls.map((x) => { const vs = x.vars?.length ? x.vars : [...new Set([...String(x.config).matchAll(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g)].map((m) => m[1] ?? ''))].filter(Boolean).map((name) => ({ name, label: name, type: 'text', defaultValue: '', options: [], required: false })); const varText = vs.length ? vs.map((v) => `${v.label}${v.required ? '*' : ''}（${v.type}）`).join('、') : '—'; return { id: x.id, kind: 'template', 模板名称: x.name, 模板类型: x.type, 变量定义: varText, 备注: (x.summary || '—') + (x.files && Object.keys(x.files).length ? ` · ${Object.keys(x.files).length} 个文件` : ''), 时间: x.updatedAt, config: x.config, vars: vs, files: x.files }; }), empty: '还没有模板。' },
      ]);
      const rt: Section[] = withView('运行环境', [
        { type: 'stats', title: '运行环境', items: [ { label: '环境', value: String(runs.length), hint: '已识别的运行容器' }, { label: '类型', value: 'PHP/Java/Node/Go/Python/.NET', hint: '六类运行时' } ] },
        { type: 'table', title: '运行环境列表', columns: ['名称','目录','来源','版本','镜像','端口','状态','日志','备注','时间'], rows: runs.map((x) => ({ id: x.id, kind: 'runtime', 名称: x.name, 目录: x.dir ?? '—', 来源: x.source ?? '本地', 版本: x.version ?? '—', 镜像: x.image, 端口: x.ports, 状态: x.state === 'running' ? 'ok' : 'warn', 日志: '查看', 备注: x.note ?? '—', 时间: x.created })), empty: '还没有运行环境。' },
      ]);
      return [...install, ...cert, ...tpl, ...rt];
    };
    let snap;
    try { snap = await openRestySnapshot(query.get('refresh') === '1'); }
    catch (e) {
      return [
        { type: 'text', title: '引擎检测失败', content: e instanceof Error ? e.message : String(e) },
        { type: 'actions', title: '下一步', items: [{ label: '重新检测', page: 'sites' }, { label: '前往应用商店', page: 'appstore' }] },
      ];
    }
    if (!snap.container) return noEngine(snap);
    const c = snap.container;
    const managed = await managedCertificates().catch(() => []);
    const dns = dnsAccounts();
    const tpls = listSiteTemplates();
    let runs: Awaited<ReturnType<typeof listRuntimes>> = [];
    try { runs = await listRuntimes(); } catch { runs = []; }
    const https = snap.sites.filter((s) => s.tls).length;
    const on = snap.sites.filter((s) => s.enabled).length;
    const port = (listen: string): string => (listen.match(/\b(\d{2,5})\b/)?.[1] ?? listen).slice(0, 12);
    const groupName = (g: string): string => /接管/i.test(g) ? '整机接管' : (g || '未分组');
    const noteText = (n: string): string => n.replace(/^[^\s]+\s+(?=反向代理|静态|其他)/, '').trim();
    const engineName = /openresty/i.test(c.name) ? 'OpenResty' : /nginx/i.test(c.name) ? 'Nginx' : '站点引擎';
    const certExpiry = (path: string, domain: string): string => {
      const hit = snap.certificates.find((x) => (path && x.path === path) || (!path && x.domain === domain));
      return hit?.expiresAt ? hit.expiresAt.slice(0, 10) : '—';
    };
    const rowOf = (s: (typeof snap.sites)[number]) => ({
      id: s.file,
      kind: s.global ? 'globalSite' : 'site',
      enabled: s.enabled,
      名称: s.domain,
      类型: s.type,
      分组: groupName(s.group),
      监听: `${port(s.listen)}${s.tls ? ' · HTTPS' : ''}`,
      协议: s.tls ? 'HTTPS' : 'HTTP',
      过期时间: '永不过期',
      网站目录: s.root || '—',
      上游: s.upstream || '—',
      证书: s.certificate || '—',
      证书到期: certExpiry(s.certificate, s.domain),
      证书过期时间: certExpiry(s.certificate, s.domain),
      到期: certExpiry(s.certificate, s.domain),
      配置文件: s.file,
      状态: s.enabled ? 'ok' : 'warn',
      备注: noteText(s.note) || '—',
    });
    const siteRows = snap.sites.map(rowOf);
    const globalRows = snap.globals.map(rowOf);
    const siteCols = ['名称','类型','网站目录','状态','协议','过期时间','证书过期时间','备注'];
    const certCols = ['ID','域名','其他域名','申请方式','Acme 账号','状态','日志','颁发组织','备注','自动续签','过期时间'];
    type CertGroup = {
      id: string; kind: 'managedCert'; managed: true; domain: string; source: string; sourceLabel: string;
      altNames: string[]; sites: string[]; members: string[]; issuer: string; expiresAt: string; state: ManagedCert['state']; fingerprint: string; note: string; autoRenew: boolean;
    };
    const groups = new Map<string, CertGroup>();
    for (const m of managed) {
      const key = m.fingerprint || `domain:${m.domain}`;
      const display = (m.subject || m.domain).replace(/^CN=/i, '').trim() || m.domain;
      const hit = groups.get(key);
      if (hit) {
        hit.sites = [...new Set([...hit.sites, ...m.sites])];
        hit.members = [...new Set([...hit.members, m.domain])];
        hit.altNames = [...new Set([...hit.altNames, ...m.altNames].filter((x) => x !== display))];
        if (m.expiresAt && (!hit.expiresAt || m.expiresAt < hit.expiresAt)) hit.expiresAt = m.expiresAt;
        if (m.state === 'bad') hit.state = 'bad'; else if (m.state === 'warn' && hit.state === 'ok') hit.state = 'warn';
      } else {
        groups.set(key, {
          id: m.domain, kind: 'managedCert', managed: true, domain: display,
          source: m.source, sourceLabel: m.source === 'upload' ? '上传' : m.source === 'selfsigned' ? '自签' : m.source === 'adopted' ? '接管' : 'DNS 账号',
          altNames: [...new Set([...m.altNames].filter((x) => x !== display))],
          sites: [...m.sites], members: [m.domain], issuer: m.issuer, expiresAt: m.expiresAt, state: m.state, fingerprint: m.fingerprint, note: m.note, autoRenew: m.autoRenew,
        });
      }
    }
    const certRows = snap.certificates.filter((x) => !managed.some((m) => m.certPath === x.path)).map((x, i) => ({
      id: x.path, kind: 'siteCert', managed: false, ID: String(i + 1), 域名: x.domain, 其他域名: '—', 申请方式: '站点引用', 'Acme 账号': '—', 状态: x.state === 'ok' ? '正常' : x.state === 'warn' ? '即将到期' : '异常', 日志: '查看', 颁发组织: x.issuer || '—', 备注: '—', 自动续签: '否', 过期时间: x.expiresAt ? x.expiresAt.replace('T', ' ').slice(0, 19) : '未找到', 应用站点: '—',
    }));
    const managedRows = [...groups.values()].map((g, i) => ({
      id: g.id, kind: 'managedCert', managed: true, ID: String(i + 1), 域名: g.domain,
      其他域名: g.altNames.length ? g.altNames.join('、') : '—', 申请方式: g.sourceLabel,
      'Acme 账号': g.source === 'acme' ? 'Let’s Encrypt' : '—',
      状态: g.state === 'ok' ? 'ok' : g.state === 'warn' ? 'warn' : 'bad',
      日志: '查看',
      颁发组织: g.issuer || '—', 自动续签: g.autoRenew ? '是' : '否',
      过期时间: g.expiresAt || '—',
      备注: g.note || (g.sites.length > 1 ? `${g.sites.length} 个站点共用` : '—'),
      应用站点: g.sites.join('、') || '未应用', members: g.members, fingerprint: g.fingerprint,
    }));
    const dnsRows = dns.map((a) => ({
      id: a.id, kind: 'dns', 名称: a.name.replace(/（来自.*?）/g, '').replace(/\(来自.*?\)/g, '').trim(), 提供者: '阿里云', 区域: a.zone, AccessKey: a.accessKeyId, 状态: a.enabled ? 'ok' : 'warn', 启用: a.enabled,
    }));
    const uniqueManaged = new Set(managed.map((m) => m.fingerprint || `domain:${m.domain}`)).size;
    const certTotal = uniqueManaged + snap.certificates.filter((x) => !managed.some((m) => m.certPath === x.path)).length;
    const runtimeCards = ['PHP','Java','Node.js','Go','Python','.NET'].map((k) => `${k} ${runs.filter((x) => x.kind === k).length}`).join(' · ');
    const siteView: Section[] = withView('网站', [
      { type: 'stats', title: '整机站点', items: [
        { label: '站点引擎', value: snap.provider === 'openresty' ? 'OpenResty' : 'Nginx', state: 'ok', hint: snap.version || engineName },
        { label: '引擎状态', value: c.state, state: c.state === 'running' ? 'ok' : 'warn', hint: `${engineName} · ${c.shortId}` },
        { label: '站点总数', value: String(snap.sites.length), state: 'ok', hint: `整机 ${on} 启用 · ${https} HTTPS` },
        { label: '全局配置', value: String(snap.globals.length), hint: '00-* 公共入口与限流' },
        { label: '证书', value: String(certTotal), state: managed.some((x) => x.state !== 'ok') ? 'warn' : 'ok', hint: `唯一证书 ${certTotal} 张 · 站点引用 ${snap.certificates.length} 处` },
        { label: '配置目录', value: c.confDir ? '已同步' : '未挂载', state: c.confDir ? 'ok' : 'warn', hint: c.confDir || '未找到 conf.d' },
        { label: '证书接管', value: certAdoptStatus().state === 'running' ? '运行中' : certAdoptStatus().state === 'done' ? '已完成' : certAdoptStatus().state === 'failed' ? '失败' : '未运行', state: certAdoptStatus().state === 'failed' ? 'bad' : certAdoptStatus().state === 'done' ? 'ok' : 'warn', hint: certAdoptStatus().finishedAt || certAdoptStatus().startedAt || '后台任务' },
      ] },
      ...(snap.error ? [{ type: 'text' as const, title: '同步提示', content: snap.error }] : []),
      { type: 'table', title: '网站', columns: siteCols, rows: siteRows, empty: c.confDir ? 'conf.d 中没有业务站点。点“创建”新建第一个站点。' : '未找到 conf.d 挂载目录。' },
      ...(snap.globals.length ? [{ type: 'table' as const, title: '全局配置', columns: siteCols, rows: globalRows, empty: '没有全局配置。' }] : []),
      { type: 'actions', title: '站点引擎与配置', items: [
        { label: '创建网站', detail: '6 种建站方式：一键部署 / 运行环境 / 反向代理 / 静态 / 子网站 / TCP-UDP', ui: 'siteNew', tone: 'primary' },
        { label: '导入配置', detail: '直接编辑或粘贴完整 server / upstream / map 配置', ui: 'siteNew' },
        { label: '高级设置', detail: '默认站点、默认页面与全局入口', ui: 'siteAdvanced' },
        { label: '重新同步', detail: '重新读取 conf.d 与容器状态', page: 'sites' },
        { label: '语法检查', detail: 'openresty -t，不改变运行状态', api: '/api/v1/sites/action', apiBody: { action: 'test' } },
        { label: '重载配置', detail: '先语法检查，再 openresty -s reload；执行前二次确认', api: '/api/v1/sites/action', apiBody: { action: 'reload' }, confirm: 'YES' },
        { label: '重启引擎', detail: '重启站点容器；需二次确认', api: '/api/v1/sites/action', apiBody: { action: 'restart' }, confirm: 'APPLY', tone: 'danger' },
        { label: '停止引擎', detail: '停止后所有站点下线；需二次确认', api: '/api/v1/sites/action', apiBody: { action: 'stop' }, confirm: 'APPLY', tone: 'danger' },
      ] },
      { type: 'text', title: '整机接管与默认站点', content: `fnbox 直接读取整机站点引擎：站点、全局配置和证书都来自真实配置目录，不依赖任何第三方面板的数据库。\n\n默认站点由引擎配置中的 default_server 决定；默认页面可在全局配置 00-* 中统一维护。本页保留配置原文入口，修改前自动执行语法检查，失败回滚。` },
    ]);
    const certView: Section[] = withView('证书', [
      ...(managedRows.length ? [{ type: 'table' as const, title: '证书', columns: certCols, rows: managedRows, empty: '还没有证书。点“申请证书”签发第一张。' }] : []),
      ...(certRows.length ? [{ type: 'table' as const, title: '站点引用证书（全量）', columns: certCols, rows: certRows, empty: '没有其他证书引用。' }] : []),
    ]);
    const templateView: Section[] = withView('模板', [
      { type: 'actions', title: '模板操作', items: [ { label: '上传 zip 模板', detail: '支持多文件与自动变量识别', ui: 'templateZip' } ] },
      { type: 'stats', title: '模板', items: [
        { label: '内置模板', value: String(tpls.filter((x) => x.id.startsWith('builtin-')).length), hint: '静态 / 反向代理 / PHP' },
        { label: '自定义模板', value: String(tpls.filter((x) => !x.id.startsWith('builtin-')).length), hint: '保存后可复用' },
        { label: '可套用字段', value: '域名 / HTTPS / 代理 / 伪静态', hint: '建站时快速带入' },
      ] },
      { type: 'table', title: '模板库', columns: ['模板名称','模板类型','变量定义','备注','时间'], rows: tpls.map((x) => { const vs = x.vars?.length ? x.vars : [...new Set([...String(x.config).matchAll(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g)].map((m) => m[1] ?? ''))].filter(Boolean).map((name) => ({ name, label: name, type: 'text', defaultValue: '', options: [], required: false })); const varText = vs.length ? vs.map((v) => `${v.label}${v.required ? '*' : ''}（${v.type}）`).join('、') : '—'; return { id: x.id, kind: 'template', 模板名称: x.name, 模板类型: x.type, 变量定义: varText, 备注: (x.summary || '—') + (x.files && Object.keys(x.files).length ? ` · ${Object.keys(x.files).length} 个文件` : ''), 时间: x.updatedAt, config: x.config, vars: vs, files: x.files }; }), empty: '还没有模板。' },
      { type: 'form', title: '新建模板', description: '把常用 server 配置保存为模板，创建网站时直接套用。', api: '/api/v1/sites/templates', apiBody: { action: 'save' }, submitLabel: '保存模板', fields: [
        { key: 'name', label: '模板名称', type: 'text', placeholder: '例如 我的反代模板' },
        { key: 'type', label: '类型', type: 'select', value: '反向代理', options: [ { value: '反向代理', label: '反向代理' }, { value: '静态', label: '静态站点' }, { value: '运行环境', label: '运行环境' }, { value: 'TCP/UDP', label: 'TCP/UDP' } ] },
        { key: 'summary', label: '说明', type: 'text', placeholder: '一句话说明用途' },
        { key: 'config', label: '配置内容', type: 'textarea', placeholder: 'server { ... }', help: '支持完整 server / upstream / map 片段' },
      ] },
      { type: 'text', title: '使用方式', content: '模板只保存配置文本，不锁定域名和证书。创建网站时选择模板后，仍需按当前节点填写域名、目录、端口与证书；保存前统一执行语法检查。' },
    ]);
    const runtimeView: Section[] = withView('运行环境', [
      { type: 'stats', title: '运行环境', items: [
        { label: '环境总数', value: String(runs.length), state: runs.length ? 'ok' : 'warn', hint: runtimeCards },
        { label: '运行中', value: String(runs.filter((x) => x.state === 'running').length), state: 'ok', hint: '独立容器运行' },
        { label: '类型', value: '6 类', hint: 'PHP / Java / Node.js / Go / Python / .NET' },
      ] },
      { type: 'table', title: '运行环境列表', columns: ['名称','目录','来源','版本','镜像','端口','状态','日志','备注','时间'], rows: runs.map((x) => ({ id: x.id, kind: 'runtime', 名称: x.name, 目录: x.dir ?? '—', 来源: x.source ?? '本地', 版本: x.version ?? '—', 镜像: x.image, 端口: x.ports, 状态: x.state === 'running' ? 'ok' : 'warn', 日志: '查看', 备注: x.note ?? '—', 时间: x.created })), empty: '还没有运行环境。可在下方创建。' },
      { type: 'form', title: '创建运行环境', description: '每类环境以独立容器运行；镜像不存在时自动拉取。', api: '/api/v1/sites/runtime', submitLabel: '创建并启动', fields: [
        { key: 'kind', label: '类型', type: 'select', value: 'PHP', options: [ { value: 'PHP', label: 'PHP' }, { value: 'Java', label: 'Java' }, { value: 'Node.js', label: 'Node.js' }, { value: 'Go', label: 'Go' }, { value: 'Python', label: 'Python' }, { value: '.NET', label: '.NET' } ] },
        { key: 'name', label: '名称', type: 'text', placeholder: '例如 web-php83' },
        { key: 'image', label: '镜像', type: 'text', placeholder: '留空使用推荐镜像' },
        { key: 'port', label: '宿主端口', type: 'number', placeholder: '例如 9000' },
        { key: 'containerPort', label: '容器端口', type: 'number', placeholder: '例如 9000' },
        { key: 'env', label: '环境变量', type: 'textarea', placeholder: 'KEY=VALUE，每行一个' },
        { key: 'command', label: '启动命令', type: 'text', placeholder: '留空使用镜像默认命令' },
        { key: 'memoryMb', label: '内存上限 MB', type: 'number', value: 512 },
        { key: 'cpus', label: 'CPU 上限', type: 'number', value: 1 },
      ] },
      { type: 'text', title: '能力边界', content: '运行环境创建、启停、重启、日志和删除均直接调用容器引擎；PHP 扩展、php.ini 与进程守护需在对应 PHP 容器内维护，本页不伪造扩展列表。' },
    ]);
    return [...siteView, ...certView, ...templateView, ...runtimeView];
  }
  if (id === 'tasks') {
    const tasks = listTasks(); const runs = listRuns();
    return [
      { type: 'table', title: '任务', columns: ['id','name','action','intervalMinutes','enabled','lastRun','nextRun','status'], rows: tasks.map((t) => ({ ...t, kind:'task' })), empty: '还没有任务。可在下一页创建一个。' },
      { type: 'form', title: '新建任务', description: '应用内串行执行，只支持体检、报告、能力探测与配置备份；不会执行任意 shell。', planKind: 'task.create', target: 'new', submitLabel: '创建任务', fields: [
        { key:'name', label:'任务名称', type:'text', value:'每日体检', placeholder:'例如 每日体检' },
        { key:'action', label:'动作', type:'select', value:'checks', options:[{value:'checks',label:'体检'},{value:'report',label:'生成报告'},{value:'probe',label:'能力探测'},{value:'backup',label:'配置备份'},{value:'cert-renew',label:'证书自动续签'}] },
        { key:'intervalMinutes', label:'间隔（分钟）', type:'number', value:1440, min:1, max:10080 },
        { key:'enabled', label:'启用', type:'checkbox', value:true },
      ] },
      { type: 'table', title: '执行历史', columns: ['at','name','action','status','result'], rows: runs as unknown as Array<Record<string, unknown>>, empty: '还没有执行记录。' },
      { type: 'table', title: '模板', columns: ['name','action','intervalMinutes','说明'], rows: [
        { id:'daily-checks', name:'每日体检', action:'checks', intervalMinutes:1440, 说明:'每天一次，更新评分与覆盖率' },
        { id:'cert-renew', name:'证书自动续签', action:'cert-renew', intervalMinutes:1440, 说明:'每天扫描 30 天内到期的 ACME 证书并续签' },
        { id:'weekly-report', name:'每周报告', action:'report', intervalMinutes:10080, 说明:'生成周报并写审计' },
        { id:'daily-backup', name:'每日配置备份', action:'backup', intervalMinutes:1440, 说明:'只备份 JSON/JSONL 配置数据' },
      ] },
    ];
  }
  if (id === 'backups') {
    const list = listBackups(); const verifies = readJson<Array<Record<string, unknown>>>(dataPath('verifications.json'), []);
    return [
      { type: 'table', title: '备份任务', columns: ['id','name','at','files','bytes','status'], rows: list.slice().reverse().map((b) => ({ ...b, kind:'backup' })), empty: '还没有配置备份。可在下一页创建。' },
      { type: 'form', title: '新建配置备份', description: '备份 settings、告警、任务、审计索引等 JSON/JSONL；不包含媒体文件。', planKind: 'backup.create', target: 'backup', submitLabel: '创建备份', fields: [{ key:'name', label:'备份名称', type:'text', value:`配置备份 ${new Date().toISOString().slice(0,10)}` }] },
      { type: 'table', title: '恢复验证', columns: ['at','backupId','target','result','detail'], rows: verifies.slice().reverse(), empty: '还没有恢复验证。' },
      { type: 'text', title: '恢复边界', content: '恢复验证只做文件可读与 JSON 抽样，不会覆盖运行中的配置；实际恢复需在停机窗口由管理员执行。' },
    ];
  }
  if (id === 'media' || id === 'medialib') {
    if (!caps.t3.ok) return capText(caps, 't3', '媒体容器');
    const cs = grouped(await containersOf(caps));
    const media = cs.filter((c) => /jellyfin|emby|plex|navidrome|qbittorrent|moviepilot|audiobookshelf|sonarr|radarr|prowlarr/i.test(String(c.image)));
    const hw = fs.existsSync('/dev/dri/renderD128');
    if (id === 'medialib') return [
      { type: 'stats', title: '库健康', items: [{ label:'媒体容器', value:String(media.length), state:media.length?'ok':'warn' }, { label:'运行', value:String(media.filter((c)=>c.state==='running').length), state:media.every((c)=>c.state==='running')?'ok':'warn' }, { label:'硬解', value:hw?'可用':'未发现', state:hw?'ok':'limited' }] },
      { type: 'table', title: '媒体组件', columns: ['name','image','state','status'], rows: media, empty: '未发现媒体组件。' },
      { type: 'text', title: '转码与播放', content: '转码队列与播放统计依赖媒体服务器 API；未接入时只展示容器状态，不伪造播放数据。' },
    ];
    return [
      { type: 'stats', title: '媒体栈', items: [{ label:'组件', value:String(media.length), state:media.length?'ok':'warn' }, { label:'运行', value:String(media.filter((c)=>c.state==='running').length), state:media.every((c)=>c.state==='running')?'ok':'warn' }, { label:'硬解', value:hw?'可用':'未发现', state:hw?'ok':'limited' }] },
      { type: 'table', title: '组件状态', columns: ['name','image','state','status'], rows: media, empty: '未发现媒体组件。' },
      { type: 'text', title: '目录映射', content: '下载目录与媒体库应在同一存储卷，硬链接才可靠；跨卷时只能用复制，且会额外占用空间。' },
      { type: 'text', title: '链路校验', content: '下载 → 整理 → 入库的真实链路验证需在组件内执行。本页只核对容器、硬件设备与路径条件；未实测时不会标为通过。' },
    ];
  }
  if (id === 'downloads') {
    let downloadRaw: unknown = null;
    let downloadError = '';
    try {
      downloadRaw = await readDomain(uid, 'download');
    } catch (e) {
      downloadError = e instanceof Error ? e.message : String(e);
    }
    const downloadRows = downloadTaskRows(downloadRaw);
    return [
      { type: 'text', title: '只读边界', content: '下载任务页当前只做官方 `download ls` 只读探测，不提供新增、暂停、继续、删除或移动任务。新增下载、任务控制和删除请使用飞牛下载中心或对应下载器自身控制台；取得官方 CLI/API 证据并补齐权限、确认、审计和写后读回后，才会开放受控写操作。' },
      { type: 'text', title: '真机验证状态', content: '当前适配层只登记了 `download ls` 读取命令；在 NAS 恢复前，返回字段结构和 scope 仍属于 UNVERIFIED。页面不会使用 mock 任务填充，读取失败时显示能力或授权原因。' },
      { type: 'stats', title: '下载只读快照', items: [
        { label: '读取到的任务', value: String(downloadRows.length), state: downloadError ? 'warn' : 'ok', hint: downloadError || '来自 download ls 的真实返回' },
        { label: '任务写操作', value: '已禁用', state: 'warn', hint: '新增/暂停/继续/删除均未开放' },
      ] },
      { type: 'table', title: '下载任务（只读探测）', columns: ['序号', '名称', '状态', '进度', '大小', '保存目录', '原始数据'], rows: downloadRows, empty: downloadError ? `当前不可用：${downloadError}` : '未读取到下载任务；完成 T5 授权并在 NAS 恢复后刷新。' },
      { type: 'actions', title: '下一步', items: [
        { label: '重新读取', detail: '重新执行 download ls 只读探测', page: 'downloads' },
        { label: '查看原生能力', detail: '检查 T5 授权、scope 和原生动作目录', page: 'native' },
      ] },
    ];
  }
  if (id === 'photos') {
    let photoRaw: unknown = null;
    let photoError = '';
    try {
      photoRaw = await readDomain(uid, 'photos');
    } catch (e) {
      photoError = e instanceof Error ? e.message : String(e);
    }
    const photoRows = photoFolderRows(photoRaw);
    audit(uid, 'photos.read', 'photos', {
      ok: !photoError,
      scope: 'trim.photo.all',
      folderCount: photoRows.length,
      source: 'photos.folders',
      ...(photoError ? { error: photoError } : {}),
    });
    return [
      { type: 'text', title: '只读边界', content: '相册页当前只做官方 `photos folders` 只读探测，不提供上传、删除、移动、分享或修改照片。照片管理、相册整理和分享请使用飞牛相册原生入口；取得官方 CLI/API 证据并补齐权限、确认、审计和写后读回后，才会开放受控写操作。' },
      { type: 'text', title: '真机验证状态', content: '当前适配层只登记了 `photos folders` 读取命令；在 NAS 恢复前，返回字段结构、分页和 scope 仍属于 UNVERIFIED。页面不会使用 mock 相册填充，读取失败时显示能力或授权原因。' },
      { type: 'stats', title: '相册只读快照', items: [
        { label: '读取到的相册或目录', value: String(photoRows.length), state: photoError ? 'warn' : 'ok', hint: photoError || '来自 photos folders 的真实返回' },
        { label: '照片写操作', value: '已禁用', state: 'warn', hint: '上传/删除/移动/分享均未开放' },
      ] },
      { type: 'table', title: '相册目录（只读探测）', columns: ['序号', '相册或目录', '照片数', '更新时间', '路径', '原始数据'], rows: photoRows, empty: photoError ? `当前不可用：${photoError}` : '未读取到相册目录；完成 T5 授权并在 NAS 恢复后刷新。' },
      { type: 'actions', title: '下一步', items: [
        { label: '重新读取', detail: '重新执行 photos folders 只读探测', page: 'photos' },
        { label: '查看原生能力', detail: '检查 T5 授权、scope 和原生动作目录', page: 'native' },
      ] },
    ];
  }
  if (id === 'files') {
    let entries: Array<Record<string, unknown>> = [];
    let roots = [{ label: '应用数据', path: DATA_DIR }];
    const pathQ = query.get('path') ?? '';
    try { entries = pathQ ? (await import('../core/fs-safe.js')).listDir(pathQ) : (await import('../core/fs-safe.js')).listDir(DATA_DIR); } catch { entries = []; }
    let granted: Array<Record<string, unknown>> = [];
    if (caps.t1.ok) { try { granted = folderRows(await t1.userFolders(uid)); } catch { /* none */ } }
    if (granted.length) roots = [...roots, ...granted.map((g) => ({ label: String(g.name ?? ''), path: String(g.path) }))];
    const trash = listTrash();
    const d = await disk();
    return [
      { type: 'browser', title: '浏览', roots, path: pathQ || DATA_DIR, entries, canWrite: true },
      { type: 'table', title: '回收站', columns: ['at','name','type','original','actor'], rows: trash.map((t) => ({ ...t, kind:'trash' })), empty: '回收站为空。' },
      { type: 'table', title: '分享授权', columns: ['path','name','state'], rows: granted, empty: caps.t1.ok ? '当前应用没有授权目录；请在飞牛应用设置中授权。' : 'T1 开放 API 不可用。' },
      { type: 'bars', title: '容量', items: d.filter((x) => x.size > 0).sort((a, b) => b.size - a.size).slice(0, 7).map((x) => ({ label:x.mount, value:Math.round(x.used/1073741824*10)/10, max:Math.round(x.size/1073741824*10)/10, detail:`${size(x.used)} / ${size(x.size)}`, state:x.used/x.size>.85?'warn':'ok' })) },
    ];
  }
  if (id === 'storage') {
    const d = await disk(); const blocks = await blockDevices();
    const monitor = await getStorageMonitorSnapshot();
    const sections: Section[] = [
      { type: 'text', title: '只读边界', content: '本页仅展示挂载、容量、块设备、SMART、RAID、LVM 与电源/重启记录。FnBox 不提供格式化、挂载、卸载、存储池变更、快照删除、关机或重启操作；这些操作请在飞牛系统原生存储与电源管理中完成。' },
      { type: 'table', title: '存储池', columns: ['挂载','文件系统','总量','已用','可用'], rows: d.map((x) => ({ 挂载:x.mount, 文件系统:x.fs, 总量:size(x.size), 已用:size(x.used), 可用:size(x.avail), 状态:x.used/x.size>.85?'warn':'ok' })) },
      { type: 'table', title: '硬盘与分区', columns: ['name','type','size','mount','model','rota'], rows: blocks.map((b) => ({ ...b, size:size(b.size), rota:b.rota?'HDD':'SSD' })), empty: 'lsblk 不可用。' }
    ];
    if (monitor.available) {
      const smartPassed = monitor.smart.filter((item) => item.健康 === '通过').length;
      const raidHealthy = monitor.raids.every((item) => /clean|active/i.test(String(item.状态 ?? '')));
      const powerState = monitor.power.find((item) => item.项目 === 'systemd 运行状态')?.值;
      sections.push(
        { type: 'stats', title: '特权只读监控', items: [
          { label: '磁盘', value: String(monitor.disks.length), state: 'ok', hint: 'lsblk 只读枚举' },
          { label: 'SMART', value: `${smartPassed}/${monitor.smart.length}`, state: monitor.smart.length && smartPassed === monitor.smart.length ? 'ok' : 'warn', hint: '健康与温度' },
          { label: 'RAID', value: String(monitor.raids.length), state: monitor.raids.length ? (raidHealthy ? 'ok' : 'warn') : 'limited', hint: 'mdadm 只读状态' },
          { label: 'LVM', value: String(monitor.lvm.length), state: monitor.lvm.length ? 'ok' : 'limited', hint: 'PV/VG/LV' },
          { label: '电源状态', value: powerState ? String(powerState) : '只读', state: powerState === 'running' ? 'ok' : 'limited', hint: '不执行关机或重启' }
        ] },
        { type: 'table', title: 'SMART 健康与温度', columns: ['设备','型号','序列号','健康','温度','通电小时','状态','来源'], rows: monitor.smart, empty: '未取得 SMART 数据。' },
        { type: 'table', title: 'RAID 阵列', columns: ['设备','级别','状态','容量','成员','UUID','详情'], rows: monitor.raids, empty: '未发现 mdadm RAID 阵列。' },
        { type: 'table', title: 'LVM 物理卷 / 卷组 / 逻辑卷', columns: ['类型','物理卷','卷组','物理卷大小','剩余空间','卷组大小','逻辑卷数','逻辑卷','逻辑卷大小','段数'], rows: monitor.lvm, empty: '未发现 LVM 数据。' },
        { type: 'table', title: '电源与重启记录（只读）', columns: ['项目','值','说明'], rows: monitor.power, empty: '未取得电源或重启记录。' },
        { type: 'text', title: '采集来源与边界', content: `${monitor.source}。${monitor.summary}。本页只做只读监控，不提供格式化、挂载、RAID 创建、快照删除、关机或重启操作。` }
      );
    } else {
      sections.push({ type: 'text', title: '特权只读监控未覆盖', content: `${monitor.summary}。${monitor.errors.join('；')}。普通进程仍展示挂载与分区容量；SMART、RAID、LVM 和电源记录需要 sudo SSH 只读通道。` });
    }
    sections.push({ type: 'text', title: '快照、外接与 iSCSI', content: '快照、外接存储与 iSCSI 由飞牛存储管理；本应用只读展示挂载、容量与硬件状态，不创建或删除快照。' });
    return sections;
  }
  if (id === 'shares') {
    let shared: Array<Record<string, unknown>> = [];
    if (caps.t1.ok) { try { shared = folderRows(await t1.sharedFolders()); } catch { /* none */ } }
    const monitor = await getSharesMonitorSnapshot();
    const sections: Section[] = [
      { type: 'table', title: '应用授权共享文件夹', columns: ['path','name','state'], rows: shared, empty: caps.t1.ok ? '当前应用没有可见共享目录。' : 'T1 开放 API 不可用。' }
    ];
    if (monitor.available) {
      const smbActive = monitor.services.some((item) => item.服务 === 'smbd' && item.状态 === 'active');
      const nfsActive = monitor.services.some((item) => ['nfs-server', 'nfs'].includes(String(item.服务)) && item.状态 === 'active');
      sections.push(
        { type: 'stats', title: '协议只读监控', items: [
          { label: 'SMB 服务', value: smbActive ? 'active' : 'inactive', state: smbActive ? 'ok' : 'limited' },
          { label: 'NFS 服务', value: nfsActive ? 'active' : 'inactive', state: nfsActive ? 'ok' : 'limited' },
          { label: 'SMB 会话', value: String(monitor.smbSessions.length), state: monitor.smbSessions.length ? 'ok' : 'limited' },
          { label: 'NFS 导出', value: String(monitor.nfsExports.length), state: monitor.nfsExports.length ? 'ok' : 'limited' },
          { label: '协议监听', value: String(monitor.listeners.length), state: monitor.listeners.length ? 'ok' : 'limited' }
        ] },
        { type: 'table', title: 'SMB 共享配置', columns: ['共享','路径','来宾访问','只读','可浏览','有效用户','允许主机','原始配置'], rows: monitor.shares, empty: '未从 testparm 解析到 SMB 共享。' },
        { type: 'table', title: 'SMB 在线会话', columns: ['PID','用户','用户组','来源','协议','加密','签名'], rows: monitor.smbSessions, empty: '当前没有 SMB 会话。' },
        { type: 'table', title: 'NFS 导出', columns: ['路径','客户端','选项'], rows: monitor.nfsExports, empty: '未发现 NFS 导出。' },
        { type: 'table', title: 'SMB/NFS 监听端口', columns: ['协议','本地地址','进程'], rows: monitor.listeners, empty: '未发现 139/445/2049 监听。' },
        { type: 'table', title: 'SMB 本地账号', columns: ['用户名','UID','全名'], rows: monitor.smbUsers, empty: '未取得 pdbedit 用户。' },
        { type: 'text', title: '采集来源与边界', content: `${monitor.source}。${monitor.summary}。本页只读取共享配置、会话、导出和监听状态；不创建/删除共享，不修改 SMB/NFS 配置，不踢除会话。` }
      );
    } else {
      sections.push({ type: 'text', title: '特权协议监控未覆盖', content: `${monitor.summary}。${monitor.errors.join('；')}。应用授权目录仍可通过 T1 展示；SMB/NFS 深度状态需要 sudo SSH 只读通道。` });
    }
    sections.push(
      { type: 'text', title: '协议服务与权限边界', content: 'SMB / NFS / WebDAV 的服务开关、协议版本、匿名策略和共享 ACL 写操作由飞牛共享设置管理；应用内文件访问必须逐路径通过 checkUserACL。' },
      { type: 'text', title: '会话与有效权限', content: '在线会话与账号有效权限可在本页只读查看；踢除会话、修改共享权限和协议配置属于写操作，当前版本不开放。' }
    );
    return sections;
  }
  if (id === 'network') {
    const ifaces = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).map((x) => ({ 接口:name, 地址:x.address, 族:x.family, 内网:x.internal?'是':'否', kind:'iface' })));
    const ports = await listeningPorts(); const routeRows = routes(); const dnsServers = dns();
    return [
      { type: 'table', title: '接口与链路', columns: ['接口','地址','族','内网'], rows: ifaces, empty: '没有网络接口。' },
      { type: 'table', title: '监听与暴露面', columns: ['address','port','proto','process'], rows: ports.filter((p) => p.port >= 1).slice(0, 100), empty: 'ss 不可用。' },
      { type: 'table', title: 'DNS 与路由', columns: ['类型','值','说明'], rows: [...dnsServers.map((x) => ({ id:`dns-${x}`, 类型:'DNS', 值:x, 说明:'/etc/resolv.conf' })), ...routeRows.map((r) => ({ id:`route-${r.iface}-${r.gateway}`, 类型:'路由', 值:`${r.iface} → ${r.gateway}`, 说明:r.destination }))], empty: '未读取到 DNS 或路由。' },
      { type: 'text', title: '防火墙与诊断', content: '防火墙、DDNS、FN Connect 与链路诊断由飞牛网络设置管理。本页只读展示网卡、监听端口、DNS 与路由；写操作请走原生入口。' },
    ];
  }
  if (id === 'monitor') {
    const s = summary(); const samples = recent('1h'); const procs = processes(20); const root = (await disk()).find((x) => x.mount === '/');
    const forecast = root && root.size ? `当前根卷已用 ${pct(root.used/root.size*100)}；历史磁盘样本不足，暂不做天数预测。请以容量趋势与备份策略为准。` : '容量数据不可用。';
    return [
      { type: 'stats', title: '实时', items: [{ label:'CPU', value:s?pct(s.cpu):'—', state:s&&s.cpu>85?'warn':'ok' }, { label:'内存', value:s?pct(s.mem):'—', state:s&&s.mem>85?'warn':'ok' }, { label:'1h 样本', value:String(samples.length) }, { label:'温度', value:s?.temp?`${s.temp.toFixed(0)}℃`:'不可用', state:s?.temp?'ok':'limited' }] },
      { type: 'chart', title: '趋势', series: [{ name:'CPU', unit:'%', points:samples.map((x)=>x.cpu) }, { name:'内存', unit:'%', points:samples.map((x)=>x.mem) }], labels:samples.map((x)=>x.ts) },
      { type: 'table', title: '进程', columns: ['pid','name','cpu','mem','rss','state'], rows: procs.map((p) => ({ ...p, cpu:p.cpu.toFixed(1), mem:p.mem.toFixed(1), rss:size(p.rss) })), empty: '/proc 不可用。' },
      { type: 'text', title: '容量预测', content: forecast },
    ];
  }
  if (id === 'map') {
    const events = listJsonlFiles('events').flatMap((f) => readJsonl<Record<string, unknown>>(dataPath('events', f), 100));
    const byIp = new Map<string, number>();
    for (const e of events) { const ip = String(e.ip ?? e.source ?? ''); if (ip) byIp.set(ip, (byIp.get(ip) ?? 0) + 1); }
    return [
      { type: 'table', title: '来源聚合', columns: ['来源','次数'], rows: [...byIp.entries()].map(([ip, count]) => ({ 来源:ip, 次数:count })), empty: '事件里没有来源 IP。' },
      { type: 'table', title: '事件时间轴', columns: ['ts','kind','message'], rows: events.slice(-80).reverse(), empty: '暂无事件。' },
      { type: 'text', title: '地理与隐私', content: '默认不调用外部地理库，避免位置与 IP 出网。异常地区需要管理员显式配置离线库后再启用。' },
    ];
  }
  if (id === 'logs') {
    const files = listJsonlFiles('events'); const rows = files.flatMap((f) => readJsonl<Record<string, unknown>>(dataPath('events', f), 100));
    return [
      { type: 'table', title: '统一检索', columns: ['ts','kind','message'], rows: rows.slice(-200).reverse(), empty: '没有事件。' },
      { type: 'table', title: '来源', columns: ['来源','文件','条数'], rows: files.map((f) => ({ 来源:'events', 文件:f, 条数:readJsonl(dataPath('events', f), 200).length })), empty: '没有日志来源。' },
      { type: 'actions', title: '导出', items: [{ label:'导出审计 JSON', detail:'下载当前审计记录', href:'/api/v1/audit/export', tone:'primary' }] },
    ];
  }
  if (id === 'users') {
    const monitor = await getUsersMonitorSnapshot();
    const sections: Section[] = [
      { type: 'text', title: '只读边界', content: '本页仅展示飞牛账号、本地用户、用户组、登录会话、SMB 账号和 sudo/wheel 权限状态。FnBox 不创建、删除、改名或重置用户，不修改用户组、sudoers、配额、登录设备或管理员角色；这些操作请在飞牛账号与系统设置中完成。' }
    ];
    if (caps.t4.ok) {
      const accounts = t4.accounts(); const groups = t4.groups();
      const login = accounts.filter((a) => a.kind === '登录');
      sections.push(
        { type: 'stats', title: 'T4 应用只读概览', items: [
          { label: '登录账号', value: String(login.length), state: login.length ? 'ok' : 'warn' },
          { label: '系统账号', value: String(accounts.length - login.length) },
          { label: '用户组', value: String(groups.length) },
          { label: '数据来源', value: 'T4 只读' }
        ] },
        { type: 'table', title: 'T4 账号', columns: ['name','uid','gid','kind','home','shell','groups'], rows: accounts.map((a) => ({ ...a, groups: a.groups.join(',') })), empty: '没有读到账号。' },
        { type: 'table', title: 'T4 用户组', columns: ['name','gid','members'], rows: groups.map((g) => ({ ...g, members: g.members.join(',') })), empty: '没有读到用户组。' }
      );
    } else {
      sections.push(
        ...capText(caps, 't4', '用户与权限'),
        { type: 'text', title: 'T4 如何开启', content: '到设置页“实验能力”显式开启 T4 只读适配器；开启后读取 /etc/passwd 与 /etc/group，仅展示账号、组和登录 shell，不读取 shadow。' }
      );
    }
    if (monitor.available) {
      const humanCount = monitor.users.filter((row) => row.类型 === '登录账号').length;
      const privileged = monitor.privilegedGroups.some((row) => String(row.成员 ?? '').trim());
      sections.push(
        { type: 'stats', title: '特权 SSH 只读监控', items: [
          { label: '登录账号', value: String(humanCount), state: humanCount ? 'ok' : 'warn' },
          { label: '本地用户', value: String(monitor.users.length) },
          { label: '用户组', value: String(monitor.groups.length) },
          { label: '最近会话', value: String(monitor.sessions.length), state: monitor.sessions.length ? 'ok' : 'limited' },
          { label: 'SMB 账号', value: String(monitor.smbUsers.length) },
          { label: '特权组', value: privileged ? '有成员' : '无', state: privileged ? 'warn' : 'ok' }
        ] },
        { type: 'table', title: '本地登录账号与密码状态', columns: ['用户名','UID','GID','类型','备注','家目录','Shell','密码状态'], rows: monitor.users.filter((row) => row.类型 !== '系统账号'), empty: '未取得登录账号。' },
        { type: 'table', title: '本地用户组', columns: ['组名','GID','成员'], rows: monitor.groups, empty: '未取得 group 数据。' },
        { type: 'table', title: '最近登录 / 重启会话', columns: ['用户','终端','来源','登录时间','退出/时长'], rows: monitor.sessions, empty: '未取得 last 会话。' },
        { type: 'table', title: 'SMB 本地账号', columns: ['用户名','UID','全名'], rows: monitor.smbUsers, empty: '未取得 pdbedit 用户。' },
        { type: 'table', title: 'sudo / wheel 特权组', columns: ['组名','GID','成员'], rows: monitor.privilegedGroups, empty: '未发现 sudo/wheel 组。' },
        { type: 'table', title: 'sudoers 授权规则（只读）', columns: ['来源','规则'], rows: monitor.sudoRules, empty: '未读取到 sudoers 授权规则。' },
        { type: 'text', title: '采集来源与边界', content: `${monitor.source}。${monitor.summary}。本页不读取 shadow 密码哈希，不创建/删除账号，不重置口令，不修改用户组或 sudoers；账号、配额、登录设备和飞牛权限仍以飞牛用户体系为准。` }
      );
    } else {
      sections.push({ type: 'text', title: '特权用户监控未覆盖', content: `${monitor.summary}。${monitor.errors.join('；')}。T4 只读数据仍可展示；完整账号、会话和 SMB 用户需要 sudo SSH 只读通道。` });
    }
    sections.push({ type: 'text', title: '账号边界', content: '用户、用户组、配额与登录设备由飞牛账号体系管理；本应用不读取密码、不修改账号，也不以 root 绕过飞牛权限模型。' });
    return sections;
  }
  if (id === 'security') {
    const r = await runChecks(uid); const sec = r.checks.filter((c) => c.domain === '安全' || c.domain === '账号');
    return [
      { type: 'stats', title: '安全基线', items: [{ label:'评分', value:String(r.score), state:r.score>=90?'ok':'warn' }, { label:'覆盖', value:`${r.coverage}%`, state:r.coverage>=60?'ok':'warn' }, { label:'bad', value:String(r.summary.bad ?? 0), state:(r.summary.bad??0)?'bad':'ok' }, { label:'warn', value:String(r.summary.warn ?? 0), state:(r.summary.warn??0)?'warn':'ok' }] },
      { type: 'checks', title: '安全与账号检查', summary:{ total:sec.length, ok:sec.filter((c)=>c.level==='ok').length, warn:sec.filter((c)=>c.level==='warn').length, bad:sec.filter((c)=>c.level==='bad').length, info:sec.filter((c)=>c.level==='info').length, limited:sec.filter((c)=>c.level==='limited').length }, score:r.score, coverage:r.coverage, checks:sec as unknown as Array<Record<string,unknown>> },
      { type: 'text', title: '边界', content: 'SSH、防火墙、证书与账号由飞牛原生入口管理；应用只做只读核对与应用层防护，不改系统配置。' },
    ];
  }
  if (id === 'guard') {
    const list = readJson<Array<Record<string, unknown>>>(dataPath('guard.json'), []);
    const records = readJson<Array<Record<string, unknown>>>(dataPath('guard-records.json'), []);
    return [
      { type: 'table', title: '应用层名单', columns: ['type','value','reason','expiresAt','ts'], rows: list.map((x) => ({ ...x, kind:'guard' })), empty: '名单为空。' },
      { type: 'form', title: '添加名单', description: '只拦截本应用入口，不写宿主 iptables。', planKind: 'guard.add', target: '', targetField: 'value', submitLabel: '加入名单', fields: [
        { key:'type', label:'类型', type:'select', value:'IP', options:[{value:'IP',label:'IP'},{value:'UA',label:'User-Agent'}] },
        { key:'value', label:'值', type:'text', placeholder:'IP 或 UA 关键字' },
        { key:'reason', label:'原因', type:'text', placeholder:'例如 异常扫描' },
        { key:'expiresAt', label:'到期（可选）', type:'text', placeholder:'2026-12-31T00:00:00Z' },
      ] },
      { type: 'table', title: '封禁记录', columns: ['at','action','type','value','actor','reason'], rows: records.slice().reverse(), empty: '还没有记录。' },
    ];
  }
  if (id === 'audit') {
    const rows = listJsonlFiles('audit').flatMap((f) => readJsonl<Record<string, unknown>>(dataPath('audit', f), 100));
    const changes = listJsonlFiles('changes').flatMap((f) => readJsonl<Record<string, unknown>>(dataPath('changes', f), 100));
    return [
      { type: 'table', title: '操作审计', columns: ['ts','actor','action','target'], rows: rows.slice(-150).reverse(), empty: '暂无审计记录。' },
      { type: 'table', title: '变更回放', columns: ['ts','target','planId','before','after'], rows: changes.slice(-100).reverse(), empty: '暂无变更记录。' },
      { type: 'actions', title: '导出', items: [{ label:'导出审计', detail:'JSON 下载，不含 token 与密钥', href:'/api/v1/audit/export', tone:'primary' }] },
    ];
  }
  if (id === 'access') {
    return [
      { type: 'stats', title: '接入状态', items: [{ label:'API Token', value:'应用自建', state:'ok' }, { label:'设备授权', value:'未启用', state:'limited' }, { label:'访问码', value:'未启用', state:'limited' }] },
      { type: 'text', title: '令牌规则', content: '令牌必须有 Scope 与有效期；异常设备下线写审计。当前页面不签发新令牌，避免把网关身份与应用令牌混淆。' },
      { type: 'text', title: '设备与访问码', content: '设备授权与访问码由飞牛账号/网关管理；需要时请在原生入口配置。' },
    ];
  }
  if (id === 'terminal') {
    if (!caps.t3.ok) return capText(caps, 't3', '容器');
    const cs = grouped(await containersOf(caps));
    return [
      { type: 'table', title: '容器与日志', columns: ['id','name','image','state','status'], rows: cs, empty: '没有容器。' },
      { type: 'text', title: '会话边界', content: '当前版本只提供容器日志入口，不开放交互式 shell；危险命令不会在应用内执行。' },
    ];
  }
  if (id === 'hardware') {
    const powerMonitor = await getStorageMonitorSnapshot();
    const sections: Section[] = [
      { type: 'stats', title: '主机', items: [{ label:'型号', value:os.hostname() }, { label:'系统', value:SYS_VERSION }, { label:'架构', value:SYS_ARCH }, { label:'内核', value:os.release() }, { label:'运行时长', value:`${Math.floor(uptime()/3600)}h` }, { label:'温度', value:temp()?`${temp()!.toFixed(0)}℃`:'不可用', state:temp()?'ok':'limited' }] },
      { type: 'stats', title: '温度与负载', items: [{ label:'1m 负载', value:String((load()[0]??0).toFixed(2)) }, { label:'内存', value:pct(memory().percent) }, { label:'CPU 核', value:String(os.cpus().length) }] }
    ];
    if (powerMonitor.available) {
      sections.push({ type: 'table', title: '电源与重启状态（只读）', columns: ['项目','值','说明'], rows: powerMonitor.power, empty: '未取得电源或重启记录。' });
    }
    sections.push(
      { type: 'text', title: 'UPS 与传感器', content: 'UPS、风扇与额外传感器由飞牛硬件页或驱动提供；未读取到时显示不可用，不伪造数值。' },
      { type: 'text', title: '电源、重启与更新边界', content: '本页只展示启动时间、运行时长、systemd 状态和最近重启/关机记录；不提供关机、重启、系统升级或电源策略写操作。系统更新、驱动与公告在飞牛原生入口处理。' }
    );
    return sections;
  }
  if (id === 'credentials') {
    return [
      { type: 'stats', title: '凭据安全', items: [
        { label: '存储方式', value: 'AES-256-GCM', state: 'ok', hint: '密文保存在应用数据目录' },
        { label: '查看权限', value: '管理员', state: 'ok', hint: 'CSRF + 审计 + 30 秒前端限时' },
        { label: '明文落盘', value: '不允许', state: 'ok', hint: 'AI Key 迁移后从 settings.json 移除' },
      ] },
      { type: 'text', title: '凭据中心', content: '统一管理 AI 主备 Key、SSH、媒体、Webhook 与渠道凭据。列表只显示掩码；单条查看会写入审计并在 30 秒后自动隐藏，前端不持久化明文。' },
      { type: 'actions', title: '进入管理', items: [{ label: '打开凭据中心', page: 'credentials', tone: 'primary' }] },
    ];
  }
  if (id === 'settings') {
    const pub = publicSettings(); const ai = pub.ai as Settings['ai']; const roles = settings.roles;
    return [
      { type: 'form', title: '访问与端口', description: '修改先生成预演；切换到回环端口可能暂时断开网关入口。', planKind: 'settings.update', target: 'settings', submitLabel: '保存访问设置', fields: [
        { key:'accessMode', label:'访问模式', type:'select', value:settings.accessMode, options:[{value:'gateway',label:'网关（推荐）'},{value:'port',label:'回环端口'}] },
        { key:'port', label:'服务端口', type:'number', value:settings.port, min:1024, max:65535 },
      ] },
      { type: 'form', title: '外观与密度', planKind:'settings.update', target:'settings', submitLabel:'保存外观', fields: [
        { key:'theme', label:'主题', type:'select', value:settings.theme, options:[{value:'auto',label:'跟随系统'},{value:'light',label:'浅色'},{value:'dark',label:'深色'}] },
        { key:'density', label:'密度', type:'select', value:settings.density, options:[{value:'comfortable',label:'舒适'},{value:'compact',label:'紧凑'}] },
      ] },
      { type: 'form', title: '通知渠道', description:'Webhook 只发送摘要，不含密钥与路径。', planKind:'settings.update', target:'settings', submitLabel:'保存通知', testApi:'/api/v1/alerts/channels/test', fields:[
        { key:'notifyEnabled', label:'启用 Webhook', type:'checkbox', value:settings.notify.enabled },
        { key:'webhookUrl', label:'Webhook 地址', type:'text', value:String((pub.notify as Record<string, unknown>).webhookUrl ?? '') },
      ] },
      { type: 'table', title:'角色与权限', columns:['角色','范围'], rows:[{角色:'admin',范围:roles.admin.join('、')},{角色:'operator',范围:roles.operator.join('、')},{角色:'viewer',范围:roles.viewer.join('、')}] },
      { type: 'form', title:'AI 与密钥', description:'主模型失败时自动切到备用模型；密钥只存本地，前端只显示掩码；未配置时使用规则引擎。', planKind:'settings.update', target:'settings', submitLabel:'保存 AI 设置', fields:[
        { key:'aiEnabled', label:'启用外部模型', type:'checkbox', value:Boolean(ai.enabled) },
        { key:'aiProvider', label:'Provider', type:'select', value:String(ai.provider ?? 'none'), options:[{value:'none',label:'不使用'},{value:'local',label:'本地规则'},{value:'openai-compatible',label:'OpenAI 兼容'}] },
        { key:'aiName', label:'主模型名称', type:'text', value:String(ai.name ?? ''), placeholder:'自建 one-api' },
        { key:'aiBaseUrl', label:'主 Base URL', type:'text', value:String(ai.baseUrl ?? '') },
        { key:'aiModel', label:'主模型', type:'text', value:String(ai.model ?? '') },
        { key:'aiApiKey', label:'主 API Key', type:'password', value:String(ai.apiKey ?? ''), placeholder:'留空则保持原密钥' },
        { key:'fallbackEnabled', label:'启用备用模型', type:'checkbox', value:Boolean(ai.fallback?.enabled) },
        { key:'fallbackName', label:'备用模型名称', type:'text', value:String(ai.fallback?.name ?? ''), placeholder:'火山方舟' },
        { key:'fallbackBaseUrl', label:'备用 Base URL', type:'text', value:String(ai.fallback?.baseUrl ?? '') },
        { key:'fallbackModel', label:'备用模型', type:'text', value:String(ai.fallback?.model ?? '') },
        { key:'fallbackApiKey', label:'备用 API Key', type:'password', value:String(ai.fallback?.apiKey ?? ''), placeholder:'留空则保持原密钥' },
      ] },
      { type:'table', title:'模型列表', columns:['用途','名称','模型','Base URL','Key'], rows:[
        { 用途:'主模型', 名称:ai.name || '未命名', 模型:ai.model || '未配置', 'Base URL':ai.baseUrl || '未配置', Key:ai.apiKey || '未配置' },
        { 用途:'备用模型', 名称:ai.fallback?.enabled ? (ai.fallback.name || '未命名') : '未启用', 模型:ai.fallback?.model || '未配置', 'Base URL':ai.fallback?.baseUrl || '未配置', Key:ai.fallback?.apiKey || '未配置' },
      ], empty:'没有模型。' },
      { type: 'form', title:'数据与留存', planKind:'settings.update', target:'settings', submitLabel:'保存留存', fields:[
        { key:'metricsDays', label:'指标保留（天）', type:'number', value:settings.retention.metricsDays, min:1, max:365 },
        { key:'auditDays', label:'审计保留（天）', type:'number', value:settings.retention.auditDays, min:1, max:3650 },
      ] },
      { type: 'form', title:'备份配置', description:'只做应用配置备份；媒体与系统数据不在范围内。', planKind:'settings.update', target:'settings', submitLabel:'保存备份设置', fields:[
        { key:'backupEnabled', label:'启用定期备份', type:'checkbox', value:settings.backup.enabled },
        { key:'backupPath', label:'备份目录', type:'text', value:settings.backup.path },
        { key:'backupRetentionDays', label:'保留天数', type:'number', value:settings.backup.retentionDays, min:1, max:3650 },
      ] },
      { type:'t5', title:'飞牛账号授权（T5）', status:t5Status(uid), endpoint:String(settings.t5.endpoint || query.get('origin') || ''), tier:Number(settings.t5.tier ?? 2) },
      { type:'text', title:'T5 授权边界', content:'T5 用飞牛官方 OAuth 设备授权，令牌按飞牛 uid 隔离保存在应用数据目录，不写前端、不进日志。默认 2 级：文件读写、Docker、系统与存储；3 级额外包含应用中心。trim.file.write / trim.storage.all / trim.docker.all 是粗粒度“全有或全无”，真正的逐动作刹车仍由 fnbox 风险闸执行。' },
      { type: 'form', title:'实验能力（T4）', description:'只读读取 /var/apps 与 /etc/passwd、/etc/group；不调用 appcenter 写接口、不读 shadow、不以 root 绕过。开启后应用商店与用户页获得真实数据。', planKind:'settings.update', target:'settings', submitLabel:'保存实验能力', fields:[
        { key:'experimentalT4', label:'启用 T4 只读适配器', type:'checkbox', value:settings.experimental.t4 },
      ] },
      { type:'table', title:'能力矩阵', columns:['层','状态','原因','位置'], rows: Object.entries(caps).map(([k, v]) => { const c = v as { ok: boolean; reason: string; detail: string }; return { 层:k.toUpperCase(), 状态:c.ok?'可用':'受限', 原因:c.reason, 位置:c.detail }; }), empty:'能力探测为空。' },
      { type: 'stats', title:'关于与更新', items:[{ label:'版本', value:APP_VERSION },{ label:'运行用户', value:RUN_USER },{ label:'数据目录', value:DATA_DIR },{ label:'应用目录', value:APP_DEST }] },
      { type: 'actions', title:'诊断包', items:[{ label:'下载诊断包', detail:'版本、能力、体检摘要与脱敏设置', href:'/api/v1/diagnostics/export', tone:'primary' },{ label:'重新探测能力', detail:'刷新 T1-T5', api:'/api/v1/settings/probe', method:'POST' }] },
    ];
  }
  return [{ type: 'text', title: '未实现', content: '该页尚未挂载处理逻辑。' }];
}

export async function getPage(id: string, uid: string, query: URLSearchParams): Promise<PageData | null> {
  const def = PAGE_DEFS.find((p) => p.id === id);
  if (!def) return null;
  const caps = await probe(uid);
  const sections = await pageBody(id, caps, uid, query);
  const viewTitles = [...new Set(sections.map((s) => s.view).filter((x): x is string => Boolean(x)))];
  const views = viewTitles.length ? viewTitles.map((title, i) => ({ id: `view-${i}`, title, sections: sections.filter((s) => s.view === title) })) : undefined;
  return { ...def, tabs: views ? views.map((v) => v.title) : sections.map((s) => s.title), sections, ...(views ? { views } : {}), capabilities: caps, generatedAt: new Date().toISOString() };
}
