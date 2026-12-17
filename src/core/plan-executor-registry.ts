export interface PlanLike {
  id: string;
  kind: string;
  target: string;
  params: Record<string, unknown>;
  actor: string;
}

export interface PlanExecutorContext {
  plan: PlanLike;
  actor: string;
}

export interface PlanExecutorResult {
  result: unknown;
  before?: unknown;
}

export interface PlanExecutor {
  id: string;
  kinds?: string[];
  prefixes?: string[];
  execute(context: PlanExecutorContext): Promise<PlanExecutorResult>;
}

const executors = new Map<string, PlanExecutor>();
const exactIndex = new Map<string, string>();
const prefixIndex = new Map<string, string>();

export function registerPlanExecutor(executor: PlanExecutor): void {
  if (!executor.id || typeof executor.execute !== 'function') {
    throw new Error('计划执行器必须包含 id 与 execute 函数');
  }
  if (executors.has(executor.id)) {
    throw new Error(`计划执行器重复注册：${executor.id}`);
  }
  executors.set(executor.id, executor);
  for (const kind of executor.kinds ?? []) {
    if (exactIndex.has(kind)) throw new Error(`计划动作重复注册：${kind}`);
    exactIndex.set(kind, executor.id);
  }
  for (const prefix of executor.prefixes ?? []) {
    if (prefixIndex.has(prefix)) throw new Error(`计划动作前缀重复注册：${prefix}`);
    prefixIndex.set(prefix, executor.id);
  }
}

export function matchPlanExecutor(kind: string): PlanExecutor | undefined {
  const exactId = exactIndex.get(kind);
  if (exactId) return executors.get(exactId);
  const prefixes = [...prefixIndex.keys()].sort((a, b) => b.length - a.length);
  const matchedPrefix = prefixes.find((prefix) => kind.startsWith(prefix));
  return matchedPrefix ? executors.get(prefixIndex.get(matchedPrefix)!) : undefined;
}

export function listPlanExecutors(): Array<{ id: string; kinds: string[]; prefixes: string[] }> {
  return [...executors.values()].map((executor) => ({
    id: executor.id,
    kinds: [...(executor.kinds ?? [])],
    prefixes: [...(executor.prefixes ?? [])],
  }));
}
