import crypto from 'node:crypto';
import { describePlan, planKinds } from '../domain/plans.js';

export type AiPlanDraftRisk = 'green' | 'yellow' | 'red' | 'black';

export interface AiPlanDraft {
  id: string;
  kind: string;
  target: string;
  params: Record<string, unknown>;
  risk: AiPlanDraftRisk;
  implemented: boolean;
  title: string;
  reason: string;
  evidence: string[];
  impacts: string[];
  rollback: string;
  confidence: 'high' | 'medium' | 'low';
  requiresConfirm: boolean;
  blockedByExperimental: boolean;
}

export interface AiPlanDraftResult {
  generator: 'rule-engine';
  generatedAt: string;
  summary: string;
  drafts: AiPlanDraft[];
}

interface DraftContext {
  containers?: unknown[];
  alerts?: unknown[];
  tasks?: unknown[];
  backups?: unknown[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function containerName(container: unknown): string {
  const row = asRecord(container);
  const names = Array.isArray(row.Names) ? row.Names : [];
  const first = names.find((name) => Boolean(text(name))) ?? row.Name ?? '';
  return text(first).replace(/^\//, '').trim();
}

function containerState(container: unknown): string {
  const row = asRecord(container);
  return `${text(row.State) || text(row.Status) || '未知'}`;
}

function findContainer(question: string, containers: unknown[]): { name: string; state: string } | null {
  const q = question.toLowerCase();
  for (const container of containers) {
    const name = containerName(container);
    if (name && q.includes(name.toLowerCase())) return { name, state: containerState(container) };
  }
  return null;
}

function findAlert(question: string, alerts: unknown[]): unknown | null {
  const q = question.toLowerCase();
  for (const alert of alerts) {
    const row = asRecord(alert);
    const id = text(row.id).toLowerCase();
    const title = `${text(row.title)} ${text(row.message)}`.toLowerCase();
    if ((id && q.includes(id)) || (title && title.length >= 4 && q.includes(title.slice(0, 24)))) return alert;
  }
  return null;
}

function validIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function detectContainerAction(question: string, hasContainerMention: boolean): 'start' | 'stop' | 'restart' | null {
  if (/重启|重新启动|restart/.test(question)) return 'restart';
  if (/停止|停机|stop/.test(question) && (hasContainerMention || /容器|container/.test(question))) return 'stop';
  if (/启动|开启|start/.test(question) && (hasContainerMention || /容器|container/.test(question))) return 'start';
  return null;
}

const CONTAINER_ACTION_KINDS = {
  start: 'docker.container.start',
  stop: 'docker.container.stop',
  restart: 'docker.container.restart',
} as const;

export function generateAiPlanDrafts(input: { question: string } & DraftContext): AiPlanDraftResult {
  const question = input.question.trim();
  const q = question.toLowerCase();
  const containers = Array.isArray(input.containers) ? input.containers : [];
  const alerts = Array.isArray(input.alerts) ? input.alerts : [];
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  const backups = Array.isArray(input.backups) ? input.backups : [];
  const kinds = new Map(planKinds().map((item) => [item.kind, item]));
  const drafts: AiPlanDraft[] = [];
  const now = new Date();
  const dateStamp = now.toISOString().slice(0, 10);

  const pushDraft = (draft: Omit<AiPlanDraft, 'id' | 'title' | 'impacts' | 'rollback' | 'requiresConfirm' | 'blockedByExperimental'>): void => {
    const def = kinds.get(draft.kind);
    if (!def?.implemented) return;
    const described = describePlan(draft.kind, draft.target);
    drafts.push({
      ...draft,
      id: `DRAFT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      title: described.summary,
      impacts: described.impacts,
      rollback: described.rollback,
      requiresConfirm: def.risk === 'red' || def.risk === 'black',
      blockedByExperimental: def.risk === 'black',
    });
  };

  const mentionedContainer = findContainer(question, containers);
  const containerAction = detectContainerAction(question, Boolean(mentionedContainer));
  if (containerAction && mentionedContainer) {
    const kind = CONTAINER_ACTION_KINDS[containerAction];
    pushDraft({
      kind,
      target: mentionedContainer.name,
      params: {},
      risk: kinds.get(kind)?.risk ?? 'red',
      implemented: true,
      reason: `问题包含容器${containerAction === 'restart' ? '重启' : containerAction === 'stop' ? '停止' : '启动'}意图，并在当前容器列表中匹配到 ${mentionedContainer.name}。`,
      evidence: [`容器 ${mentionedContainer.name} 当前状态：${mentionedContainer.state}`],
      confidence: 'high',
    });
  }

  if (/docker\s*prune|清理.*(悬空|无用|未使用).*镜像|清理镜像|释放.*镜像空间/.test(q)) {
    pushDraft({
      kind: 'docker.prune',
      target: 'system',
      params: {},
      risk: 'black',
      implemented: true,
      reason: '问题明确要求清理 Docker 悬空镜像或构建缓存；该动作不可自动回滚，必须由管理员在桌面端显式确认。',
      evidence: ['Docker prune 只清理未被容器使用的悬空镜像与构建缓存，不会删除运行中容器的镜像层。'],
      confidence: 'high',
    });
  }

  const ipMatch = question.match(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/);
  if (ipMatch && validIpv4(ipMatch[0]) && /黑名单|防护|封禁|拦截|加入.*名单|guard/.test(q)) {
    pushDraft({
      kind: 'guard.add',
      target: ipMatch[0],
      params: { type: 'IP', reason: 'AI 对话生成的防护建议' },
      risk: 'yellow',
      implemented: true,
      reason: '问题包含合法 IPv4 地址与防护名单写入意图；草案不会直接写入，需在计划预览中确认。',
      evidence: [`目标 IP：${ipMatch[0]}`],
      confidence: 'high',
    });
  }

  if (/告警|警报|alert/.test(q)) {
    const alert = findAlert(question, alerts);
    if (alert) {
      const row = asRecord(alert);
      const id = text(row.id);
      const action = /关闭|忽略|close/.test(q) ? 'close' : 'ack';
      const kind = `alerts.${action}`;
      pushDraft({
        kind,
        target: id,
        params: {},
        risk: kinds.get(kind)?.risk ?? 'green',
        implemented: true,
        reason: action === 'close' ? '问题要求关闭/忽略指定告警，已从当前告警列表匹配目标。' : '问题要求认领/确认指定告警，已从当前告警列表匹配目标。',
        evidence: [`告警：${text(row.title ?? row.message ?? id)}；状态：${text(row.status ?? '未知')}`],
        confidence: 'high',
      });
    }
  }

  if (/备份/.test(q) && !/(查看|列表|最近|恢复|验证|删除|策略)/.test(q)) {
    pushDraft({
      kind: 'backup.create',
      target: 'new',
      params: { name: `AI 配置备份 ${dateStamp}` },
      risk: 'yellow',
      implemented: true,
      reason: '问题包含创建配置备份意图；备份只写入应用数据目录，不包含媒体文件与宿主系统数据。',
      evidence: [`当前已有备份记录 ${backups.length} 条。`],
      confidence: 'medium',
    });
  }

  if (/任务|定时/.test(q) && /(创建|新建|添加|建立)/.test(q) && !/备份/.test(q)) {
    const quoted = question.match(/[“"']([^”"']{2,40})[”"']/);
    pushDraft({
      kind: 'task.create',
      target: 'new',
      params: {
        name: quoted?.[1] ?? `AI 建议任务 ${dateStamp}`,
        action: 'checks',
        intervalMinutes: 60,
        enabled: true,
      },
      risk: 'yellow',
      implemented: true,
      reason: '问题包含新建计划任务意图；草案默认使用安全的健康体检动作，执行前可在计划预览中调整。',
      evidence: [`当前已有计划任务 ${tasks.length} 个。`],
      confidence: quoted ? 'medium' : 'low',
    });
  }

  const unique = new Map<string, AiPlanDraft>();
  for (const draft of drafts) unique.set(`${draft.kind}:${draft.target}:${JSON.stringify(draft.params)}`, draft);
  const finalDrafts = [...unique.values()];
  return {
    generator: 'rule-engine',
    generatedAt: now.toISOString(),
    summary: finalDrafts.length
      ? `识别到 ${finalDrafts.length} 个可预演写操作；草案不会直接执行，必须经过计划预览、风险确认和审计。`
      : '未识别到可安全预演的已接通写操作；可先让 AI 读取证据，或在对应管理页面手动创建计划。',
    drafts: finalDrafts,
  };
}
