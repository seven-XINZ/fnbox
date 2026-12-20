import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router';
import { DYNAMIC_PAGES } from '../config/navigation';

const dynamicRoutes: RouteRecordRaw[] = DYNAMIC_PAGES.map((page) => ({
  path: `/${page.id}`,
  name: page.id,
  component: () => import('../pages/DynamicPage.vue'),
  props: { pageId: page.id },
  meta: { title: page.title, group: page.group }
}));

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/dashboard' },
  { path: '/dashboard', name: 'dashboard', component: () => import('../pages/DashboardPage.vue'), meta: { title: '仪表盘', group: '总览' } },
  { path: '/alerts', name: 'alerts', component: () => import('../pages/AlertsPage.vue'), meta: { title: '告警中心', group: '总览' } },
  { path: '/guide', name: 'guide', component: () => import('../pages/GuidePage.vue'), meta: { title: '体检与闭环', group: '总览' } },
  { path: '/plans', name: 'plans', component: () => import('../pages/PlansPage.vue'), meta: { title: '计划中心', group: '总览' } },
  { path: '/docker', name: 'docker', component: () => import('../pages/DockerPage.vue'), meta: { title: 'Docker', group: '运行' } },
  { path: '/databases', name: 'databases', component: () => import('../pages/DatabasesPage.vue'), meta: { title: '数据库管理', group: '运行' } },
  { path: '/sites', name: 'sites', component: () => import('../pages/SitesPage.vue'), meta: { title: '站点管理', group: '运行' } },
  { path: '/certs', name: 'certs', component: () => import('../pages/CertsPage.vue'), meta: { title: '证书', group: '运行' } },
  { path: '/files', name: 'files', component: () => import('../pages/FilesPage.vue'), meta: { title: '文件管理', group: '媒体与文件' } },
  { path: '/medialib', name: 'medialib', component: () => import('../pages/MediaLibraryPage.vue'), meta: { title: '媒体库', group: '媒体与文件' } },
  { path: '/tasks', name: 'tasks', component: () => import('../pages/TasksPage.vue'), props: { initialTab: 'tasks' }, meta: { title: '计划任务', group: '运行' } },
  { path: '/backups', name: 'backups', component: () => import('../pages/TasksPage.vue'), props: { initialTab: 'backups' }, meta: { title: '备份同步', group: '运行' } },
  { path: '/monitor', name: 'monitor', component: () => import('../pages/MonitorPage.vue'), meta: { title: '系统监控', group: '基础设施' } },
  { path: '/logs', name: 'logs', component: () => import('../pages/LogsPage.vue'), meta: { title: '日志', group: '基础设施' } },
  { path: '/audit', name: 'audit', component: () => import('../pages/LogsPage.vue'), props: { initialSource: 'audit' }, meta: { title: '审计', group: '安全' } },
  { path: '/network', name: 'network', component: () => import('../pages/NetworkPage.vue'), meta: { title: '网络', group: '基础设施' } },
  { path: '/storage', name: 'storage', component: () => import('../pages/DynamicPage.vue'), props: { pageId: 'storage' }, meta: { title: '存储与硬盘', group: '基础设施' } },
  { path: '/hardware', name: 'hardware', component: () => import('../pages/DynamicPage.vue'), props: { pageId: 'hardware' }, meta: { title: '系统与硬件', group: '系统与设置' } },
  { path: '/guard', name: 'guard', component: () => import('../pages/GuardPage.vue'), meta: { title: '防护名单', group: '安全' } },
  { path: '/firewall', name: 'firewall', component: () => import('../pages/FirewallPage.vue'), meta: { title: '宿主防火墙', group: '安全' } },
  { path: '/map', name: 'map', component: () => import('../pages/firewall/AccessMapTab.vue'), meta: { title: 'IP 访问地图', group: '基础设施' } },
  { path: '/security', name: 'security', redirect: '/guide' },
  { path: '/apps', name: 'apps', redirect: '/docker' },
  { path: '/appstore', name: 'appstore', component: () => import('../pages/AppStorePage.vue'), meta: { title: '飞牛应用商店', group: '应用' } },
  { path: '/automate', name: 'automate', component: () => import('../pages/TasksPage.vue'), props: { initialTab: 'tasks' }, meta: { title: '自动化编排', group: 'AI' } },
  { path: '/terminal', name: 'terminal', component: () => import('../pages/TerminalPage.vue'), meta: { title: '终端', group: '系统与设置' } },
  { path: '/settings', name: 'settings', component: () => import('../pages/SettingsPage.vue'), meta: { title: '外观与主题', group: '系统与设置' } },
  { path: '/credentials', name: 'credentials', component: () => import('../pages/CredentialsPage.vue'), meta: { title: '凭据中心', group: '系统与设置' } },
  ...dynamicRoutes,
  { path: '/:pathMatch(.*)*', redirect: '/dashboard' }
];

const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior: () => ({ top: 0 })
});

export default router;
