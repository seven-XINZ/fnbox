/**
 * 角色权限策略：只依赖权限键与角色名，不依赖路由、存储或运行时。
 * server/core/perms.js 从这里取角色快照，避免 lib 反向依赖 core。
 */

export const ALL_PERMS = Object.freeze([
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

export const ROLE_LABELS = { viewer: '只读', operator: '运维', admin: '管理员' };

export const OPERATOR_READ_DENY = new Set(['users.read', 'settings.read', 'settings.update', 'mcp.read', 'ai.read', 'terminal.read', 'access.read']);
export const OPERATOR_WRITE_ALLOW = new Set([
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
export const VIEWER_READ_DENY = new Set(['users.read', 'guard.read', 'audit.read', 'settings.read', 'settings.update', 'mcp.read', 'ai.read', 'terminal.read', 'access.read']);

export function normalizeRole(role) {
  const r = String(role || '').toLowerCase();
  return r === 'admin' || r === 'operator' || r === 'viewer' ? r : 'viewer';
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

export function isKnownPermission(perm) {
  return perm === 'public' || ALL_PERMS.includes(perm);
}
