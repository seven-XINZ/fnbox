export type AiRisk = 'green' | 'yellow' | 'red';
export interface AiTool { name: string; title: string; risk: AiRisk; role: 'user' | 'admin'; description: string; requires: string[] }
export const AI_TOOLS: AiTool[] = [
  { name: 'metrics.read', title: '读指标', risk: 'green', role: 'user', description: '读取 CPU/内存/IO/磁盘样本', requires: ['t2'] },
  { name: 'checks.read', title: '读体检', risk: 'green', role: 'user', description: '读取 33 项可核验结果与 13 项边界提示', requires: ['t2'] },
  { name: 'logs.read', title: '读日志', risk: 'green', role: 'user', description: '检索应用事件、审计、变更', requires: ['store'] },
  { name: 'report.create', title: '生成报告', risk: 'green', role: 'user', description: '把体检与变更汇总为 Markdown', requires: ['t2'] },
  { name: 'plan.create', title: '生成计划', risk: 'yellow', role: 'admin', description: '为写操作生成 diff、影响与回滚点', requires: ['plans'] },
  { name: 'plan.apply', title: '执行计划', risk: 'red', role: 'admin', description: '确认后执行；红色动作仅需二次确认', requires: ['plans'] },
];
