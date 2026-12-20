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

export interface NavGroupMeta {
  description: string;
  iconPath: string;
}

// 普通侧边栏分组的统一视觉元数据；AI 组使用专属工作台卡片。
export const NAV_GROUP_META: Record<string, NavGroupMeta> = {
  总览: {
    description: '状态、告警与体检',
    iconPath: 'M3 11l9-8 9 8 M5 10v10h14V10 M9 20v-6h6v6',
  },
  应用: {
    description: '应用商店与部署',
    iconPath: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  },
  服务管理: {
    description: '网站、容器、数据库与终端',
    iconPath: 'M4 5h16v14H4z M9 9l5 3-5 3z',
  },
  媒体与文件: {
    description: '媒体库、文件与共享',
    iconPath: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M8 13h8 M8 16h5',
  },
  基础设施: {
    description: '网络、存储与监控',
    iconPath: 'M4 6h16v5H4z M4 13h16v5H4z M7 8.5h.01 M7 15.5h.01',
  },
  安全: {
    description: '防护、权限与令牌',
    iconPath: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z M9 12l2 2 4-4',
  },
  系统与设置: {
    description: '终端、凭据与外观',
    iconPath: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  },
};

export interface ServiceNavChild {
  id: string;
  label: string;
  path: string;
  tab?: string;
}

export interface ServiceNavParent {
  id: string;
  label: string;
  path: string;
  iconPath: string;
  children: ServiceNavChild[];
}

// 服务管理组的嵌套信息架构；子项复用现有页面 Tab，不复制业务页面。
export const SERVICE_NAV_TREE: ServiceNavParent[] = [
  {
    id: 'sites',
    label: '网站',
    path: '/sites',
    iconPath: 'M3 5h18v14H3z M3 9h18 M8 5v4 M12 13h5 M12 16h3',
    children: [
      { id: 'sites', label: '站点', path: '/sites?tab=sites', tab: 'sites' },
      { id: 'certs', label: '证书', path: '/sites?tab=certs', tab: 'certs' },
      { id: 'dns', label: 'ACME / DNS', path: '/sites?tab=dns', tab: 'dns' },
      { id: 'templates', label: '模板', path: '/sites?tab=templates', tab: 'templates' },
      { id: 'runtimes', label: '运行环境', path: '/sites?tab=runtimes', tab: 'runtimes' },
      { id: 'site-logs', label: '网站日志', path: '/sites?tab=logs', tab: 'logs' },
    ],
  },
  {
    id: 'docker',
    label: 'Docker',
    path: '/docker',
    iconPath: 'M3 10h18v9H3z M7 10V7h4v3 M11 10V5h4v5 M15 10V8h3v2 M7 14h.01 M11 14h.01 M15 14h.01',
    children: [
      { id: 'overview', label: '概览', path: '/docker?tab=overview', tab: 'overview' },
      { id: 'containers', label: '容器', path: '/docker?tab=containers', tab: 'containers' },
      { id: 'compose', label: '编排', path: '/docker?tab=compose', tab: 'compose' },
      { id: 'images', label: '镜像', path: '/docker?tab=images', tab: 'images' },
      { id: 'registry', label: '仓库', path: '/docker?tab=registry', tab: 'registry' },
      { id: 'networks', label: '网络', path: '/docker?tab=networks', tab: 'networks' },
      { id: 'volumes', label: '存储卷', path: '/docker?tab=volumes', tab: 'volumes' },
    ],
  },
  {
    id: 'databases',
    label: '数据库',
    path: '/databases',
    iconPath: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3z M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
    children: [],
  },
  {
    id: 'terminal',
    label: '终端',
    path: '/terminal',
    iconPath: 'M4 5h16v14H4z M7 9l3 3-3 3 M13 15h4',
    children: [],
  },
];

// 普通导航项图标；AI 入口使用 AI_NAV_ITEMS 中的专属图标。
export const NAV_ICON_PATHS: Record<string, string> = {
  dashboard: 'M3 11l9-8 9 8 M5 10v10h14V10 M9 20v-6h6v6',
  alerts: 'M12 3l9 16H3z M12 10v4 M12 17h.01',
  guide: 'M5 4h14v16H5z M8 9h8 M8 13h5 M8 17h6',
  plans: 'M7 3h7l4 4v14H7z M14 3v5h5 M9 12h6 M9 16h6 M9 20h4',
  appstore: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  docker: 'M3 10h18v9H3z M7 10V7h4v3 M11 10V5h4v5 M15 10V8h3v2 M7 14h.01 M11 14h.01 M15 14h.01',
  databases: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3z M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
  sites: 'M3 5h18v14H3z M3 9h18 M8 5v4 M12 13h5 M12 16h3',
  tasks: 'M5 4h14v16H5z M8 9h8 M8 13h8 M8 17h5',
  medialib: 'M4 5h16v14H4z M9 9l5 3-5 3z',
  files: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M8 13h8 M8 16h5',
  downloads: 'M12 3v12 M7 10l5 5 5-5 M5 21h14',
  photos: 'M4 5h16v14H4z M4 17l5-5 4 4 3-3 4 4 M9 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  storage: 'M4 5h16v5H4z M4 14h16v5H4z M7 7.5h.01 M7 16.5h.01',
  shares: 'M8 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M16 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M8 12l8-3 M8 12l8 3',
  network: 'M4 12a8 8 0 0 1 16 0 M7 12a5 5 0 0 1 10 0 M10 12a2 2 0 0 1 4 0 M12 14v6 M9 20h6',
  monitor: 'M3 4h18v12H3z M8 20h8 M12 16v4 M7 14l3-4 3 2 4-5',
  map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z M9 4v14 M15 6v14',
  logs: 'M6 3h12v18H6z M9 8h6 M9 12h6 M9 16h4',
  users: 'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M3 20c.7-3.5 3-5 5-5s4.3 1.5 5 5 M14 15c2.5 0 5 1.5 6 5',
  guard: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z M9 12l2 2 4-4',
  firewall: 'M12 3c3 4 5 6.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-5 .5 1.5 1.5 2.5 3 3 0-3-1-5 0-8z',
  access: 'M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z M10 12l2 2 4-4',
  terminal: 'M4 5h16v14H4z M7 9l3 3-3 3 M13 15h4',
  hardware: 'M9 3h6v6H9z M5 13h14v8H5z M9 9v4 M15 9v4 M9 17h.01 M15 17h.01',
  credentials: 'M7 11V8a5 5 0 0 1 10 0v3 M5 11h14v10H5z M12 15v3',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
};

// 后端 /api/v1/pages/:id 已提供区块数据，这些页面由统一原生渲染器承接。
export const DYNAMIC_PAGES: DynamicNavPage[] = [
  { id: 'assistant', title: '对话助手', group: 'AI' },
  { id: 'insight', title: '诊断与洞察', group: 'AI' },
  { id: 'reports', title: '报告中心', group: 'AI' },
  { id: 'governance', title: 'AI 治理', group: 'AI' },
  { id: 'openapi', title: '开放能力', group: '应用' },
  { id: 'native', title: '原生能力', group: '应用' },
  { id: 'media', title: '媒体中心', group: '媒体与文件' },
  { id: 'downloads', title: '下载任务', group: '媒体与文件' },
  { id: 'photos', title: '相册', group: '媒体与文件' },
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
  'dashboard', 'alerts', 'guide', 'plans',
  'assistant', 'insight', 'reports', 'automate', 'governance',
  'appstore', 'apps', 'openapi', 'native',
  'docker', 'databases', 'sites', 'certs', 'tasks', 'backups',
  'media', 'medialib', 'files', 'downloads', 'photos',
  'storage', 'shares', 'network', 'monitor', 'map', 'logs',
  'users', 'security', 'guard', 'firewall', 'audit', 'access',
  'terminal', 'hardware', 'credentials', 'settings'
]);
