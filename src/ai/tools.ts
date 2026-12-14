import { listAiToolDefinitions } from './tool-registry.js';

export type AiRisk = 'green' | 'yellow' | 'red';

export interface AiTool {
  name: string;
  title: string;
  risk: AiRisk;
  role: 'user' | 'admin';
  description: string;
  requires: string[];
}

const TOOL_META: Record<string, { title: string; risk: AiRisk; role: 'user' | 'admin'; requires: string[] }> = {
  'metrics.read': { title: '读指标', risk: 'green', role: 'user', requires: ['metrics'] },
  'checks.read': { title: '读体检', risk: 'green', role: 'user', requires: ['checks'] },
  'containers.read': { title: '读容器', risk: 'green', role: 'user', requires: ['docker'] },
  'alerts.read': { title: '读告警', risk: 'green', role: 'user', requires: ['alerts'] },
  'tasks.read': { title: '读任务', risk: 'green', role: 'user', requires: ['tasks'] },
  'backups.read': { title: '读备份', risk: 'green', role: 'user', requires: ['backups'] },
  'sites.read': { title: '读站点', risk: 'green', role: 'user', requires: ['sites'] },
  'certificates.read': { title: '读证书', risk: 'green', role: 'user', requires: ['certificates'] },
};

// 对外工具目录必须来自实际执行注册表，避免前端展示未接通的旧工具。
export const AI_TOOLS: AiTool[] = listAiToolDefinitions().map((tool) => {
  const meta = TOOL_META[tool.name];
  return {
    name: tool.name,
    title: meta?.title ?? tool.name,
    risk: meta?.risk ?? 'green',
    role: meta?.role ?? 'user',
    description: tool.description,
    requires: meta?.requires ?? ['L0-read-only'],
  };
});
