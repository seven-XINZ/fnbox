import { dataPath, readJson, writeJson } from '../core/store.js';
export type TaskAction = 'checks' | 'report' | 'probe' | 'backup' | 'cert-renew';
export interface Task {
  id: string; name: string; action: TaskAction; intervalMinutes: number; enabled: boolean;
  lastRun?: string | undefined; nextRun?: string | undefined; status?: string | undefined; createdAt: string; updatedAt: string;
}
export interface TaskRun { id: string; taskId: string; name: string; action: TaskAction; at: string; status: 'success'|'failed'; result: unknown }
const FILE = dataPath('tasks.json');
const RUNS = dataPath('task-runs.json');
export function listTasks(): Task[] { return readJson<Task[]>(FILE, []); }
export function listRuns(): TaskRun[] { return readJson<TaskRun[]>(RUNS, []).slice(-200).reverse(); }
export function saveTasks(tasks: Task[]): void { writeJson(FILE, tasks.slice(0, 200)); }
export function saveRuns(runs: TaskRun[]): void { writeJson(RUNS, runs.slice(0, 500)); }
