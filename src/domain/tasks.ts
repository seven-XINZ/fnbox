import fs from 'node:fs';
import path from 'node:path';
import { dataPath, readJson, writeJson, audit } from '../core/store.js';
import { listTasks, listRuns, saveTasks, saveRuns, type Task, type TaskRun, type TaskAction } from './tasks-store.js';
import { runChecks } from './checks.js';
import { probe } from '../core/capabilities.js';
import { createBackup } from './backups.js';
import { renewDueCerts } from './certs.js';

function nextAt(minutes: number, from = Date.now()): string { return new Date(from + Math.max(1, minutes) * 60_000).toISOString(); }

export function createTask(input: Record<string, unknown>): Task {
  const name = String(input.name ?? '').trim();
  if (!name) throw new Error('任务名称不能为空');
  const action = String(input.action ?? 'checks') as TaskAction;
  if (!['checks','report','probe','backup','cert-renew'].includes(action)) throw new Error('不支持的任务动作');
  const intervalMinutes = Math.max(1, Math.min(10080, Number(input.intervalMinutes ?? 60) || 60));
  const now = new Date().toISOString();
  const task: Task = { id: `T-${Date.now().toString(36)}`, name, action, intervalMinutes, enabled: input.enabled !== false, nextRun: nextAt(intervalMinutes), status: 'pending', createdAt: now, updatedAt: now };
  const tasks = listTasks(); tasks.push(task); saveTasks(tasks);
  audit('system', 'task.create', task.id, { name, action, intervalMinutes });
  return task;
}

export function updateTask(id: string, input: Record<string, unknown>): Task {
  const tasks = listTasks(); const i = tasks.findIndex((x) => x.id === id);
  if (i < 0) throw new Error('任务不存在');
  const cur = tasks[i]!;
  const next: Task = { ...cur, name: String(input.name ?? cur.name), action: (String(input.action ?? cur.action) as TaskAction), intervalMinutes: Math.max(1, Math.min(10080, Number(input.intervalMinutes ?? cur.intervalMinutes) || cur.intervalMinutes)), enabled: input.enabled === undefined ? cur.enabled : input.enabled !== false, updatedAt: new Date().toISOString() };
  next.nextRun = next.enabled ? nextAt(next.intervalMinutes) : undefined;
  tasks[i] = next; saveTasks(tasks); audit('system', 'task.update', id, { name: next.name, action: next.action });
  return next;
}

export function deleteTask(id: string): void {
  const tasks = listTasks().filter((x) => x.id !== id); saveTasks(tasks); audit('system', 'task.delete', id, {});
}

export async function runTask(task: Task, actor = 'system'): Promise<TaskRun> {
  const at = new Date().toISOString();
  let status: 'success'|'failed' = 'success'; let result: unknown = null;
  try {
    if (task.action === 'checks') {
      const r = await runChecks(); result = { score: r.score, coverage: r.coverage, summary: r.summary };
    } else if (task.action === 'probe') {
      result = await probe();
    } else if (task.action === 'backup') {
      result = createBackup(task.name, actor);
    } else if (task.action === 'cert-renew') {
      result = await renewDueCerts(actor);
    } else {
      const r = await runChecks();
      const title = `任务巡检报告 ${at.slice(0,10)}`;
      const report = { id: `RPT-${Date.now()}`, title, at, score: r.score, coverage: r.coverage, summary: r.summary, taskId: task.id, markdown: `# ${title}\n\n分数 ${r.score}，覆盖率 ${r.coverage}%\n` };
      const list = readJson<Array<Record<string, unknown>>>(dataPath('reports.json'), []); list.push(report); writeJson(dataPath('reports.json'), list.slice(-200));
      result = report;
    }
  } catch (e) {
    status = 'failed'; result = { error: e instanceof Error ? e.message : '执行失败' };
  }
  const run: TaskRun = { id: `TR-${Date.now().toString(36)}`, taskId: task.id, name: task.name, action: task.action, at, status, result };
  saveRuns([run, ...listRuns().reverse()]);
  const tasks = listTasks(); const i = tasks.findIndex((x) => x.id === task.id);
  if (i >= 0) {
    tasks[i] = { ...tasks[i]!, lastRun: at, status, updatedAt: at, nextRun: tasks[i]!.enabled ? nextAt(tasks[i]!.intervalMinutes) : undefined };
    saveTasks(tasks);
  }
  audit(actor, 'task.run', task.id, { runId: run.id, status, action: task.action });
  return run;
}

let timer: NodeJS.Timeout | null = null;
const running = new Set<string>();
export function startTaskScheduler(): void {
  if (timer) return;
  const tick = async (): Promise<void> => {
    const due = listTasks().filter((t) => t.enabled && t.nextRun && Date.parse(t.nextRun) <= Date.now() && !running.has(t.id));
    for (const t of due) {
      running.add(t.id);
      try { await runTask(t, 'scheduler'); } catch { /* recorded */ }
      finally { running.delete(t.id); }
    }
  };
  timer = setInterval(() => { void tick(); }, 30_000); timer.unref();
  void tick();
}
