export interface DynamicNavPage {
  id: string;
  title: string;
  group: string;
}

// 后端 /api/v1/pages/:id 已提供区块数据，这些页面由统一原生渲染器承接。
export const DYNAMIC_PAGES: DynamicNavPage[] = [
  { id: 'assistant', title: '对话助手', group: 'AI' },
  { id: 'insight', title: '诊断与洞察', group: 'AI' },
  { id: 'reports', title: '报告中心', group: 'AI' },
  { id: 'governance', title: 'AI 治理', group: 'AI' },
  { id: 'openapi', title: '开放能力', group: '应用' },
  { id: 'native', title: '原生能力', group: '应用' },
  { id: 'media', title: '媒体中心', group: '媒体与文件' },
  { id: 'medialib', title: '媒体库', group: '媒体与文件' },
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
  'medialib',
  // 高级开发/授权诊断页，保留 URL 与命令面板入口。
  'openapi',
  'native',
  // AI 高级分析、报告、自动化与治理入口；主入口保留对话助手，任务/体检承接日常操作。
  'insight',
  'reports',
  'automate',
  'governance',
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
  'terminal', 'hardware', 'settings'
]);
