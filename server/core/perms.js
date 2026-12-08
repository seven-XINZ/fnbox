/**
 * 权限与导航元数据：路由级 fail-closed。
 *
 * 约定：
 * - 每条 /api 路由都必须能解析出一个 perm；解析不到就不得注册（启动失败）。
 * - 页面不按 URL 猜权限，统一使用这里的域权限键。
 * - 前端隐藏只是体验，服务端仍逐请求校验。
 */

export const PUBLIC_PERM = 'public';

export const PUBLIC_PATHS = [
  '/api/session/public',
  '/api/health',
  '/api/healthz',
  '/api/readyz',
  '/api/login',
  '/api/login/key',
  '/api/login/nas/start',
  '/api/login/nas/oauth',
  '/api/login/nas/token',
  '/api/logout',
  '/api/auth/accounts/public',
  '/api/media/webhook',
];

const DOMAIN_PERM = {
  dashboard: 'dashboard',
  capabilities: 'dashboard',
  nav: 'dashboard',
  health: 'dashboard',
  healthz: 'dashboard',
  readyz: 'dashboard',
  release: 'dashboard',
  session: 'dashboard',
  system: 'dashboard',
  history: 'dashboard',
  compat: 'dashboard',
  metrics: 'dashboard',
  guide: 'guide',
  checkup: 'guide',
  alerts: 'alerts',
  weather: 'weather',
  procedures: 'dashboard',
  map: 'map',
  monitor: 'monitor',
  processes: 'monitor',
  power: 'monitor',
  docker: 'docker',
  ops: 'ops',
  orch: 'ops',
  apps: 'apps',
  tasks: 'tasks',
  schedules: 'tasks',
  backups: 'backups',
  backupv2: 'backups',
  services: 'backups',
  media: 'media',
  mediaops: 'medialib',
  files: 'files',
  paths: 'files',
  storage: 'storage',
  network: 'network',
  logs: 'logs',
  users: 'users',
  auth: 'users',
  access: 'access',
  guard: 'guard',
  audit: 'audit',
  settings: 'settings',
  fnos: 'settings',
  update: 'settings.update',
  jobs: 'jobs',
  notify: 'settings',
  stream: 'dashboard',
  events: 'dashboard',
  mcp: 'mcp',
  terminal: 'terminal',
  ai: 'ai',
};

const DESTRUCTIVE = /(delete|remove|prune|uninstall|restore|clear|trim|rebuild|kick|apply|execute|action)$|(delete|remove|prune|uninstall|restore|clear|trim|rebuild|kick|apply|execute|action)\//i;
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function normalizeRole(role) {
  const r = String(role || '').toLowerCase();
  return r === 'admin' || r === 'operator' || r === 'viewer' ? r : 'viewer';
}

export function permFor(method, path) {
  if (!path || !path.startsWith('/api/')) return null;
  if (PUBLIC_PATHS.includes(path)) return PUBLIC_PERM;
  const dom = path.split('/')[2] || '';
  const base = DOMAIN_PERM[dom];
  if (!base) return null;
  const m = String(method || 'GET').toUpperCase();

  // 细粒度覆盖
  if (dom === 'auth') {
    if (path.includes('/password')) return 'settings.write';
    if (path.includes('/root')) return 'settings.root.write';
    if (path.includes('/accounts')) return READ_METHODS.has(m) ? 'users.read' : 'users.account.write';
    return PUBLIC_PERM;
  }
  if (base === 'access') {
    if (path.includes('/sessions/')) return 'access.session.kick';
    if (path.includes('/tokens')) return READ_METHODS.has(m) ? 'access.read' : 'access.write';
    if (path.endsWith('/webhook/test')) return 'access.write';
    return READ_METHODS.has(m) ? 'access.read' : 'access.write';
  }
  if (base === 'users') {
    if (path.includes('/sessions/') || path.endsWith('/sessions')) return 'users.session.kick';
    if (path.includes('/tokens')) return 'users.token.write';
    if (path.includes('/roles')) return 'users.role.write';
    return READ_METHODS.has(m) ? 'users.read' : 'users.account.write';
  }
  if (base === 'weather') {
    if (path === '/api/weather/geocode') return 'settings.write';
    if (path === '/api/weather/refresh') return 'dashboard.read';
    return READ_METHODS.has(m) ? 'dashboard.read' : 'settings.write';
  }
  if (base === 'settings') {
    if (path.includes('/update/apply')) return 'settings.update.apply';
    if (path.includes('/update')) return 'settings.update';
    if (path.includes('/roots')) return 'settings.root.write';
    return READ_METHODS.has(m) ? 'settings.read' : 'settings.write';
  }
  if (base === 'settings.update') return 'settings.update';
  if (base === 'files') {
    if (path.endsWith('/download') || path.endsWith('/stream')) return 'files.read';
    if (path.endsWith('/delete/preview')) return 'files.write';
    if (path.includes('/delete') || path.includes('/trash/')) return 'files.hard_delete';
    return READ_METHODS.has(m) ? 'files.read' : 'files.write';
  }
  if (base === 'map') {
    if (path.includes('/hits') || path.includes('/export')) return 'map.export';
    if (path.includes('/geo')) return READ_METHODS.has(m) ? 'map.read' : 'map.geo.write';
    if (path.includes('/source')) return READ_METHODS.has(m) ? 'map.read' : 'map.source.write';
    return 'map.read';
  }
  if (base === 'monitor') {
    if (path.includes('/kill')) return 'monitor.process.kill';
    return READ_METHODS.has(m) ? 'monitor.read' : 'monitor.write';
  }
  if (base === 'storage') {
    if (path.includes('/trim')) return 'storage.trim';
    return 'storage.read';
  }
  if (base === 'network') {
    if (path.includes('/firewall')) return READ_METHODS.has(m) ? 'network.read' : 'network.firewall.write';
    if (path.includes('/test') || path.includes('/ping')) return 'network.test';
    return READ_METHODS.has(m) ? 'network.read' : 'network.write';
  }
  if (base === 'logs') {
    if (path.includes('/clear')) return 'logs.clear';
    return READ_METHODS.has(m) ? 'logs.read' : 'logs.write';
  }
  if (base === 'audit') return path.includes('/export') ? 'audit.export' : 'audit.read';
  if (base === 'guard') return READ_METHODS.has(m) ? 'guard.read' : 'guard.write';
  if (base === 'ops') {
    if (path.includes('/openresty/adopt') || path.includes('/openresty/action')) return 'ops.openresty.adopt';
    if (path.includes('/cert')) return READ_METHODS.has(m) ? 'ops.read' : 'ops.cert.write';
    if (path.includes('/db')) return READ_METHODS.has(m) ? 'ops.read' : 'ops.db.write';
    if (path.includes('/runtime')) return READ_METHODS.has(m) ? 'ops.read' : 'ops.runtime.write';
    if (path.includes('/sites')) return READ_METHODS.has(m) ? 'ops.read' : 'ops.site.write';
    return READ_METHODS.has(m) ? 'ops.read' : 'ops.write';
  }
  if (base === 'docker') {
    if (path.includes('/config')) return READ_METHODS.has(m) ? 'docker.read' : 'docker.daemon.write';
    if (path.includes('/prune')) return READ_METHODS.has(m) ? 'docker.read' : 'docker.image.destructive';
    if (path.includes('/images')) return READ_METHODS.has(m) ? 'docker.read' : (DESTRUCTIVE.test(path) ? 'docker.image.destructive' : 'docker.image.write');
    if (path.includes('/networks')) return READ_METHODS.has(m) ? 'docker.read' : 'docker.network.write';
    if (path.includes('/volumes')) return READ_METHODS.has(m) ? 'docker.read' : 'docker.volume.write';
    if (path.includes('/rebuild') || path.includes('/remove') || path.includes('/delete')) return 'docker.container.destructive';
    return READ_METHODS.has(m) ? 'docker.read' : 'docker.container.write';
  }
  if (base === 'apps') {
    if (path.includes('/sources')) return READ_METHODS.has(m) ? 'apps.read' : 'apps.source.write';
    if (path.includes('/fpk')) return READ_METHODS.has(m) ? 'apps.read' : 'apps.fpk';
    return READ_METHODS.has(m) ? 'apps.read' : (DESTRUCTIVE.test(path) ? 'apps.remove' : 'apps.deploy');
  }
  if (base === 'media') {
    if (path.includes('/remove') || path.includes('/uninstall')) return 'media.remove';
    return READ_METHODS.has(m) ? 'media.read' : (path.includes('/connect') ? 'media.connect' : 'media.deploy');
  }
  if (base === 'medialib') return READ_METHODS.has(m) ? 'medialib.read' : 'medialib.write';
  if (base === 'backups') {
    if (path.includes('/restore')) return READ_METHODS.has(m) ? 'backups.read' : 'backups.restore';
    if (path.includes('/delete')) return 'backups.destructive';
    return READ_METHODS.has(m) ? 'backups.read' : (path.includes('/run') ? 'backups.run' : 'backups.write');
  }
  if (base === 'tasks') {
    if (path.includes('/delete')) return 'tasks.destructive';
    return READ_METHODS.has(m) ? 'tasks.read' : (path.includes('/run') ? 'tasks.run' : 'tasks.write');
  }
  if (base === 'jobs') {
    if (path.includes('/history')) return 'jobs.clear';
    return READ_METHODS.has(m) ? 'jobs.read' : 'jobs.write';
  }
  if (base === 'alerts') {
    if (path.includes('/clear')) return 'alerts.clear';
    if (path.includes('/ack') || path.includes('/read') || path.includes('/test')) return READ_METHODS.has(m) ? 'alerts.read' : 'alerts.event.ack';
    return READ_METHODS.has(m) ? 'alerts.read' : 'alerts.rule.write';
  }
  if (base === 'fnos') return READ_METHODS.has(m) ? 'settings.read' : 'settings.write';
  if (base === 'notify') return READ_METHODS.has(m) ? 'settings.read' : 'settings.write';
  if (base === 'guide') return READ_METHODS.has(m) ? 'guide.read' : 'guide.check';
  if (path === '/api/procedures') return 'procedures.read';
  if (base === 'dashboard') return READ_METHODS.has(m) ? 'dashboard.read' : 'dashboard.write';
  if (base === 'mcp') return READ_METHODS.has(m) ? 'mcp.read' : 'mcp.invoke';
  if (base === 'terminal') return READ_METHODS.has(m) ? 'terminal.read' : 'terminal.write';
  if (base === 'ai') {
    if (path.endsWith('/chat') || path.endsWith('/status')) return 'ai.read';
    return READ_METHODS.has(m) ? 'ai.read' : 'ai.write';
  }
  if (base === 'ops') return READ_METHODS.has(m) ? 'ops.read' : 'ops.write';
  return READ_METHODS.has(m) ? `${base}.read` : `${base}.write`;
}

const ALL_PERMS = Object.freeze([
  'access.read', 'access.session.kick', 'access.write', 'ai.read', 'ai.write',
  'alerts.clear', 'alerts.event.ack', 'alerts.read', 'alerts.rule.write',
  'apps.deploy', 'apps.fpk', 'apps.read', 'apps.remove', 'apps.source.write', 'audit.export', 'audit.read',
  'backups.read', 'backups.restore', 'backups.run', 'backups.write',
  'dashboard.read', 'docker.container.destructive', 'docker.container.write',
  'docker.daemon.write', 'docker.image.destructive', 'docker.image.write',
  'docker.network.write', 'docker.read', 'docker.volume.write',
  'files.hard_delete', 'files.read', 'files.write', 'guard.read', 'guard.write',
  'guide.read', 'jobs.clear', 'jobs.read', 'jobs.write', 'logs.clear', 'logs.read',
  'map.export', 'map.geo.write', 'map.read', 'mcp.invoke', 'mcp.read', 'media.connect', 'media.deploy',
  'media.read', 'monitor.process.kill', 'monitor.read', 'monitor.write',
  'network.firewall.write', 'network.read', 'network.test', 'ops.cert.write',
  'ops.openresty.adopt', 'ops.read', 'ops.site.write', 'ops.write',
  'procedures.read', 'settings.read', 'settings.root.write', 'settings.update',
  'settings.write', 'storage.read', 'storage.trim', 'tasks.read', 'tasks.run',
  'tasks.write', 'terminal.read', 'terminal.write', 'users.account.write', 'users.read',
]);

const ROLE_LABELS = { viewer: '只读', operator: '运维', admin: '管理员' };

const OPERATOR_READ_DENY = new Set(['users.read', 'settings.read', 'settings.update', 'mcp.read', 'ai.read', 'terminal.read', 'access.read']);
const OPERATOR_WRITE_ALLOW = new Set([
  'jobs.write', 'jobs.run',
  'tasks.write', 'tasks.run', 'tasks.destructive',
  'backups.write', 'backups.run',
  'apps.deploy',
  'media.deploy', 'media.connect',
  'medialib.write',
  'ops.site.write', 'ops.runtime.write', 'ops.db.write',
  'docker.container.write',
  'alerts.event.ack',
  'map.source.write',
]);
const VIEWER_READ_DENY = new Set(['users.read', 'guard.read', 'audit.read', 'settings.read', 'settings.update', 'mcp.read', 'ai.read', 'terminal.read', 'access.read']);

export function can(role, perm, method, path) {
  const r = normalizeRole(role);
  if (perm === PUBLIC_PERM) return true;
  if (!perm) return false;
  if (r === 'admin') return true;
  const read = READ_METHODS.has(String(method || 'GET').toUpperCase());
  if (r === 'viewer') return read && perm.endsWith('.read') && !VIEWER_READ_DENY.has(perm) && !perm.startsWith('users.');
  if (r === 'operator') {
    if (read) return !OPERATOR_READ_DENY.has(perm);
    if (String(method || '').toUpperCase() === 'DELETE') return false;
    if (perm.endsWith('.destructive') || perm === 'storage.trim' || perm === 'docker.container.destructive' || perm === 'docker.image.destructive' || perm === 'docker.daemon.write' || perm === 'files.hard_delete' || perm === 'backups.restore' || perm === 'alerts.clear' || perm === 'logs.clear' || perm === 'media.remove' || perm === 'apps.remove' || perm === 'ops.openresty.adopt' || perm === 'settings.root.write') return false;
    return OPERATOR_WRITE_ALLOW.has(perm);
  }
  return false;
}

/** 角色权限快照：Token 创建时固化，之后角色策略变化不会放大旧 Token 的权限。 */
export function rolePerms(role) {
  const r = normalizeRole(role);
  if (r === 'admin') return ['*'];
  if (r === 'operator') {
    return ALL_PERMS.filter((perm) => (
      (perm.endsWith('.read') && !OPERATOR_READ_DENY.has(perm))
      || OPERATOR_WRITE_ALLOW.has(perm)
    ));
  }
  return ALL_PERMS.filter((perm) => (
    perm.endsWith('.read') && !VIEWER_READ_DENY.has(perm) && !perm.startsWith('users.')
  ));
}

/** 显式角色目录：/api/access/roles 返回这里，而不是空的对象。 */
export function roleCatalog() {
  return {
    viewer: { label: ROLE_LABELS.viewer, perms: rolePerms('viewer'), readOnly: true },
    operator: { label: ROLE_LABELS.operator, perms: rolePerms('operator'), readOnly: false },
    admin: { label: ROLE_LABELS.admin, perms: ['*'], readOnly: false },
  };
}

export function allPermissions() {
  return [...ALL_PERMS];
}

/** Token 的权限快照必须显式；perms=null 不再隐式继承角色。 */
export function tokenPermits(session, perm) {
  const perms = session?.perms;
  if (!Array.isArray(perms) || !perms.length) return false;
  return perms.includes('*') || perms.includes(perm);
}

export function isKnownPermission(perm) {
  return perm === 'public' || ALL_PERMS.includes(perm);
}

export const NAV_PAGES = [
  { id: 'dashboard', label: '仪表盘', group: '总览', perm: 'dashboard.read', roles: ['viewer', 'operator', 'admin'], cap: '' },
  { id: 'alerts', label: '告警中心', group: '总览', perm: 'alerts.read', roles: ['viewer', 'operator', 'admin'], cap: '' },
  { id: 'guide', label: '联动引导', group: '总览', perm: 'guide.read', roles: ['viewer', 'operator', 'admin'], cap: 'fnos' },
  { id: 'docker', label: 'Docker', group: '运行', perm: 'docker.read', roles: ['viewer', 'operator', 'admin'], cap: 'docker' },
  { id: 'ops', label: '站点运维', group: '运行', perm: 'ops.read', roles: ['viewer', 'operator', 'admin'], cap: 'openresty' },
  { id: 'apps', label: '应用中心', group: '运行', perm: 'apps.read', roles: ['viewer', 'operator', 'admin'], cap: 'docker' },
  { id: 'tasks', label: '计划任务', group: '运行', perm: 'tasks.read', roles: ['viewer', 'operator', 'admin'], cap: '' },
  { id: 'backups', label: '备份同步', group: '运行', perm: 'backups.read', roles: ['viewer', 'operator', 'admin'], cap: 'rsync' },
  { id: 'media', label: '媒体中心', group: '媒体与文件', perm: 'media.read', roles: ['viewer', 'operator', 'admin'], cap: 'docker' },
  { id: 'medialib', label: '媒体库', group: '媒体与文件', perm: 'medialib.read', roles: ['viewer', 'operator', 'admin'], cap: '' },
  { id: 'files', label: '文件管理', group: '媒体与文件', perm: 'files.read', roles: ['viewer', 'operator', 'admin'], cap: '' },
  { id: 'storage', label: '存储与硬盘', group: '基础设施', perm: 'storage.read', roles: ['viewer', 'operator', 'admin'], cap: 'smartctl' },
  { id: 'network', label: '网络', group: '基础设施', perm: 'network.read', roles: ['viewer', 'operator', 'admin'], cap: 'ip' },
  { id: 'monitor', label: '系统监控', group: '基础设施', perm: 'monitor.read', roles: ['viewer', 'operator', 'admin'], cap: 'procfs' },
  { id: 'map', label: 'IP 访问地图', group: '基础设施', perm: 'map.read', roles: ['viewer', 'operator', 'admin'], cap: 'mapGeo' },
  { id: 'logs', label: '日志', group: '基础设施', perm: 'logs.read', roles: ['viewer', 'operator', 'admin'], cap: '' },
  { id: 'users', label: '用户与权限', group: '安全', perm: 'users.read', roles: ['admin'], cap: '' },
  { id: 'guard', label: '防护名单', group: '安全', perm: 'guard.read', roles: ['operator', 'admin'], cap: '' },
  { id: 'audit', label: '审计', group: '安全', perm: 'audit.read', roles: ['operator', 'admin'], cap: '' },
  { id: 'access', label: '接入与令牌', group: '安全', perm: 'access.read', roles: ['admin'], cap: '' },
  { id: 'terminal', label: '终端', group: '智能', perm: 'terminal.read', roles: ['admin'], cap: 'bash' },
  { id: 'ai', label: 'AI 管家', group: '智能', perm: 'ai.read', roles: ['admin'], cap: '' },
  { id: 'settings', label: '设置', group: '', perm: 'settings.read', roles: ['admin'], cap: '' },
];

export function navFor(role) {
  const r = normalizeRole(role);
  return NAV_PAGES.filter((p) => p.roles.includes(r)).map((p) => ({ ...p }));
}

export function navMeta() {
  return NAV_PAGES.map((p) => ({ ...p }));
}
