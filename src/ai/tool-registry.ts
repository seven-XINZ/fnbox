import { AppError } from '../core/errors.js';
import type { AiEvidence, AiToolCall, AiToolDefinition, AiToolExecutionResult } from './provider.js';

export interface AiToolContext {
  actor: string;
  uid: string;
  metrics: unknown;
  checks: unknown;
  containers: unknown[];
  alerts: unknown[];
  tasks: unknown[];
  backups: unknown[];
  sites: unknown;
  certificates: unknown[];
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown, fallback = '未知'): string {
  if (value === null || value === undefined || value === '') return fallback;
  return String(value);
}

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function limitOf(args: Record<string, unknown>, fallback = 5): number {
  const n = Number(args.limit ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(20, Math.floor(n)));
}

function evidence(type: string, ref: string, excerpt: string): AiEvidence {
  return { type, ref, excerpt: excerpt.slice(0, 1200) };
}

function metricTool(ctx: AiToolContext, args: Record<string, unknown>): AiToolExecutionResult {
  const m = asRecord(ctx.metrics);
  const cpu = num(m.cpu);
  const mem = num(m.mem);
  const temp = num(m.temp);
  const disk = asRecord(m.disk);
  const diskUsed = num(disk.usedPercent ?? disk.percent);
  const summary = `CPU ${cpu === null ? '不可用' : `${cpu.toFixed(1)}%`}，内存 ${mem === null ? '不可用' : `${mem.toFixed(1)}%`}，温度 ${temp === null ? '不可用' : `${temp.toFixed(1)}℃`}，磁盘 ${diskUsed === null ? '不可用' : `${diskUsed.toFixed(1)}%`}`;
  return {
    ok: true,
    summary,
    evidence: [evidence('metric', 'metrics/latest', summary)],
    data: ctx.metrics,
  };
}

function checksTool(ctx: AiToolContext, args: Record<string, unknown>): AiToolExecutionResult {
  const report = asRecord(ctx.checks);
  const summary = asRecord(report.summary);
  const checks = asArray(report.checks).map(asRecord);
  const issues = checks.filter((c) => c.level === 'bad' || c.level === 'warn').slice(0, limitOf(args, 6));
  const issueText = issues.map((c) => `${text(c.domain, '检查')}:${text(c.title, '未命名项')}（${text(c.level)}）`).join('；') || '无';
  const summaryText = `健康分 ${text(report.score, '未知')}，覆盖率 ${text(report.coverage, '未知')}%，bad ${text(summary.bad, '0')}，warn ${text(summary.warn, '0')}；优先项：${issueText}`;
  return {
    ok: true,
    summary: summaryText,
    evidence: [evidence('check', 'checks/latest', summaryText)],
    data: { score: report.score, coverage: report.coverage, summary: report.summary, issues },
  };
}

function containersTool(ctx: AiToolContext, args: Record<string, unknown>): AiToolExecutionResult {
  const containers = ctx.containers.map(asRecord);
  const running = containers.filter((c) => String(c.State ?? '').toLowerCase() === 'running').length;
  const abnormal = containers
    .filter((c) => ['exited', 'dead', 'restarting', 'paused'].includes(String(c.State ?? '').toLowerCase()) || /restarting|unhealthy/i.test(String(c.Status ?? '')))
    .slice(0, limitOf(args, 8))
    .map((c) => `${text(Array.isArray(c.Names) ? c.Names[0] : c.Name, '容器').replace(/^\//, '')}(${text(c.State ?? c.Status)})`);
  const summary = `共 ${containers.length} 个容器，运行 ${running}，停止/其他 ${containers.length - running}；需关注：${abnormal.join('、') || '无'}`;
  return {
    ok: true,
    summary,
    evidence: [evidence('container', 'docker/containers', summary)],
    data: { total: containers.length, running, abnormal },
  };
}

function alertsTool(ctx: AiToolContext, args: Record<string, unknown>): AiToolExecutionResult {
  const alerts = ctx.alerts.map(asRecord);
  const open = alerts.filter((a) => !['closed', 'resolved'].includes(String(a.status ?? '').toLowerCase()));
  const items = open.slice(0, limitOf(args, 8)).map((a) => `${text(a.title ?? a.message ?? a.id, '告警')}（${text(a.level ?? a.severity, '未分级')}）`);
  const summary = `未关闭告警 ${open.length} 条；${items.join('；') || '无'}`;
  return { ok: true, summary, evidence: [evidence('alert', 'alerts.json', summary)], data: { openCount: open.length, items } };
}

function tasksTool(ctx: AiToolContext, args: Record<string, unknown>): AiToolExecutionResult {
  const tasks = ctx.tasks.map(asRecord);
  const failed = tasks.filter((t) => ['failed', 'error'].includes(String(t.lastStatus ?? t.status ?? '').toLowerCase()));
  const items = failed.slice(0, limitOf(args, 8)).map((t) => text(t.name ?? t.id, '任务'));
  const summary = `计划任务 ${tasks.length} 个，失败/异常 ${failed.length} 个；${items.join('、') || '无'}`;
  return { ok: true, summary, evidence: [evidence('task', 'tasks', summary)], data: { total: tasks.length, failedCount: failed.length, items } };
}

function backupsTool(ctx: AiToolContext, args: Record<string, unknown>): AiToolExecutionResult {
  const backups = ctx.backups.map(asRecord);
  const items = backups.slice(0, limitOf(args, 5)).map((b) => `${text(b.name ?? b.id, '备份')}@${text(b.at ?? b.createdAt, '时间未知')}`);
  const summary = `最近备份：${items.join('；') || '暂无'}`;
  return { ok: true, summary, evidence: [evidence('backup', 'backups', summary)], data: { recent: items } };
}

function sitesTool(ctx: AiToolContext, args: Record<string, unknown>): AiToolExecutionResult {
  const snapshot = asRecord(ctx.sites);
  const sites = asArray(snapshot.sites ?? ctx.sites).map(asRecord);
  const items = sites.slice(0, limitOf(args, 8)).map((s) => text(s.domain ?? s.serverName ?? s.name, '站点'));
  const summary = `站点 ${sites.length} 个；${items.join('、') || '暂无'}`;
  return { ok: true, summary, evidence: [evidence('site', 'sites/openresty', summary)], data: { total: sites.length, items } };
}

function certificatesTool(ctx: AiToolContext, args: Record<string, unknown>): AiToolExecutionResult {
  const certificates = ctx.certificates.map(asRecord);
  const due = certificates.filter((c) => {
    const days = num(c.daysLeft);
    return days !== null && days <= 30;
  });
  const items = due.slice(0, limitOf(args, 8)).map((c) => `${text(c.domain ?? c.name ?? c.id, '证书')}（剩余 ${text(c.daysLeft, '?')} 天）`);
  const summary = `证书 ${certificates.length} 张，30 天内到期 ${due.length} 张；${items.join('；') || '无'}`;
  return { ok: true, summary, evidence: [evidence('certificate', 'sites/certs', summary)], data: { total: certificates.length, dueCount: due.length, items } };
}

const TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    name: 'metrics.read',
    description: '读取本机 CPU、内存、温度和磁盘最新采样，只读。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20, description: '保留参数，指标工具返回最新样本' } }, additionalProperties: false },
  },
  {
    name: 'checks.read',
    description: '读取 fnbox 体检分数、覆盖率、bad/warn 摘要和优先检查项，只读。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
  },
  {
    name: 'containers.read',
    description: '读取 Docker 容器总数、运行状态和异常容器，只读。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
  },
  {
    name: 'alerts.read',
    description: '读取未关闭告警及级别，只读。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
  },
  {
    name: 'tasks.read',
    description: '读取计划任务总数和失败/异常任务，只读。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
  },
  {
    name: 'backups.read',
    description: '读取最近备份记录，只读。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
  },
  {
    name: 'sites.read',
    description: '读取 OpenResty 站点域名列表，只读。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
  },
  {
    name: 'certificates.read',
    description: '读取托管证书和 30 天内到期证书，只读。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
  },
];

const EXECUTORS: Record<string, (ctx: AiToolContext, args: Record<string, unknown>) => AiToolExecutionResult> = {
  'metrics.read': metricTool,
  'checks.read': checksTool,
  'containers.read': containersTool,
  'alerts.read': alertsTool,
  'tasks.read': tasksTool,
  'backups.read': backupsTool,
  'sites.read': sitesTool,
  'certificates.read': certificatesTool,
};

export function listAiToolDefinitions(): AiToolDefinition[] {
  return TOOL_DEFINITIONS.map((tool) => ({ ...tool, parameters: JSON.parse(JSON.stringify(tool.parameters)) as Record<string, unknown> }));
}

export async function executeAiToolCall(call: AiToolCall, ctx: AiToolContext): Promise<AiToolExecutionResult> {
  const name = String(call.name ?? '');
  const executor = EXECUTORS[name];
  if (!executor) throw new AppError('FNBOX_BAD_REQUEST', `未知 AI 工具：${name}`, '只允许调用注册表中的 L0 只读工具');
  const args = call.arguments && typeof call.arguments === 'object' ? call.arguments : {};
  try {
    return executor(ctx, args);
  } catch (error) {
    return {
      ok: false,
      summary: error instanceof Error ? error.message : '只读工具执行失败',
      evidence: [],
    };
  }
}
