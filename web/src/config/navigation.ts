export interface DynamicNavPage {
  id: string;
  title: string;
  group: string;
}

export interface AiNavItem {
  id: string;
  title: string;
  description: string;
  iconPath: string;
  badge?: string;
  primary?: boolean;
}

// AI 工作台在侧边栏中的信息架构：主入口突出，分析/报告/自动化/治理作为二级能力。
export const AI_NAV_ITEMS: AiNavItem[] = [
  {
    id: 'assistant',
    title: 'AI 助手',
    description: '对话取证、计划执行与核验',
    iconPath: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z',
    badge: '核心',
    primary: true,
  },
  {
    id: 'insight',
    title: '诊断洞察',
    description: '体检证据、异常根因与建议',
    iconPath: 'M3 12h4l2-6 4 12 2-6h6',
  },
  {
    id: 'reports',
    title: '报告中心',
    description: '巡检报告、趋势与导出',
    iconPath: 'M7 3h7l4 4v14H7z M14 3v5h5 M10 13h5 M10 17h5',
  },
  {
    id: 'automate',
    title: '自动化',
    description: '安全任务流与运行记录',
    iconPath: 'M4 6h6v6H4z M14 12h6v6h-6z M10 9h4 M17 12V9h-3',
  },
  {
    id: 'governance',
    title: 'AI 治理',
    description: '模型、凭据、审计与工具边界',
    iconPath: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z M9 12l2 2 4-4',
  },
];

// 后端 /api/v1/pages/:id 已提供区块数据，这些页面由统一原生渲染器承接。
export const DYNAMIC_PAGES: DynamicNavPage[] = [
  { id: 'assistant', title: '对话助手', group: 'AI' },
  { id: 'insight', title: '诊断与洞察', group: 'AI' },
  { id: 'reports', title: '报告中心', group: 'AI' },
  { id: 'governance', title: 'AI 治理', group: 'AI' },
  { id: 'openapi', title: '开放能力', group: '应用' },
  { id: 'native', title: '原生能力', group: '应用' },
  { id: 'media', title: '媒体中心', group: '媒体与文件' },
  { id: 'shares', title: '共享与协议', group: '基础设施' },
  { id: 'users', title: '用户与权限', group: '安全' },
  { id: 'access', title: '接入与令牌', group: '安全' }
];

// 侧边栏只展示日常运维入口；这些页面仍保留路由、命令面板搜索和后端导航数据。
// 收纳原则：重复入口、早期占位页、高级调试/授权页、可由同页 Tab 承接的入口。
export const SIDEBAR_HIDDEN_IDS = new Set<string>([
  // 路由已重定向到 Docker / 体检与闭环，避免重复一级菜单。
  'apps',
  'security',
  // 早期媒体动态页；日常文件浏览由文件管理承接，应用安装由应用商店承接。
  'media',
  // 高级开发/授权诊断页，保留 URL 与命令面板入口。
  'openapi',
  'native',
  // 日志页已内置“操作审计”Tab，避免安全组重复入口。
  'audit',
  // 计划任务页已内置“配置备份”Tab，避免同一页面出现两个一级菜单。
  'backups'
]);

// 所有主导航 ID 均已进入 Vue 外壳；该集合供导航迁移测试与兼容校验使用。
export const MIGRATED_PAGE_IDS = new Set<string>([
  'dashboard', 'alerts', 'guide',
  'assistant', 'insight', 'reports', 'automate', 'governance',
  'appstore', 'apps', 'openapi', 'native',
  'docker', 'databases', 'sites', 'certs', 'tasks', 'backups',
  'media', 'medialib', 'files',
  'storage', 'shares', 'network', 'monitor', 'map', 'logs',
  'users', 'security', 'guard', 'firewall', 'audit', 'access',
  'terminal', 'hardware', 'credentials', 'settings'
]);
