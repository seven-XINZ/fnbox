/**
 * Root 权限开关（应用层闸门）。
 *
 * 说明：安装包仍以 fpk/config/privilege 的身份启动；本开关决定 fnbox 是否
 * 允许调用需要 root 的系统能力。关闭后只保留只读监控与 Docker 只读查询，
 * 并拒绝新的特权命令、root 目录写入、终端和提权更新。
 */
import path from 'node:path';

const READ_ONLY_COMMANDS = new Set(['df', 'du', 'lsblk', 'ss', 'ping', 'id']);
const IP_MUTATING = new Set(['set', 'add', 'del', 'delete', 'change', 'replace', 'flush', 'attach', 'detach', 'up', 'down', 'exec', 'netns']);

function ipReadOnly(args) {
  return !args.some((a) => IP_MUTATING.has(String(a).toLowerCase()));
}

function processIsRoot() {
  return typeof process.getuid === 'function' ? process.getuid() === 0 : false;
}

let enabled = true;

export function setRootEnabled(next) {
  enabled = next !== false;
  return enabled;
}

export function rootEnabled() {
  return enabled;
}

export function rootState() {
  return {
    processRoot: processIsRoot(),
    enabled: rootEnabled(),
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    canEnable: true,
  };
}

export function rootDisabledError(action = '该系统操作') {
  return Object.assign(new Error(`Root 权限已关闭：${action}被拒绝。请在「设置 → Root 权限」中开启后再试。`), {
    status: 403,
    code: 'EROOTDISABLED',
  });
}

export function requireRoot(action = '该系统操作') {
  if (!rootEnabled()) throw rootDisabledError(action);
}

function dockerReadOnly(args) {
  const [top, sub] = args;
  const read = new Set(['ps', 'images', 'inspect', 'info', 'version', 'logs', 'stats', 'port', 'top', 'history', 'diff', 'events']);
  if (read.has(top)) return true;
  if (top === 'system' && ['df', 'info', 'events'].includes(sub)) return true;
  if (top === 'network' && ['ls', 'inspect'].includes(sub)) return true;
  if (top === 'volume' && ['ls', 'inspect'].includes(sub)) return true;
  if (top === 'image' && ['ls', 'inspect', 'history'].includes(sub)) return true;
  if (top === 'container' && ['ls', 'inspect', 'logs', 'stats', 'top', 'port', 'diff'].includes(sub)) return true;
  if (top === 'compose' && ['ls', 'ps', 'config', 'logs', 'images', 'version'].includes(sub)) return true;
  if (top === 'manifest' && sub === 'inspect') return true;
  return false;
}

/** 在唯一命令入口处做第二道闸门；命令放行不代表路由层已授权。 */
export function assertCommandAllowed(command, args = []) {
  if (rootEnabled()) return;
  const base = path.basename(String(command || ''));
  if (READ_ONLY_COMMANDS.has(base)) return;
  if (base === 'ip' && ipReadOnly(args)) return;
  if (base === 'docker' && dockerReadOnly(args)) return;
  throw rootDisabledError(`命令 ${base}`);
}


const SYSTEM_PATH_PREFIXES = [
  '/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/boot', '/proc', '/sys',
  '/dev', '/run', '/root', '/opt', '/var/lib', '/var/log', '/var/spool',
];

export function isSystemPath(absPath) {
  const p = path.resolve(String(absPath || '/'));
  return SYSTEM_PATH_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix + '/'));
}

const PRIVILEGED_PERMS = [
  /^docker\.(container|image|network|volume|daemon)\.(write|destructive)$/,
  /^storage\.trim$/,
  /^network\.(write|firewall\.write)$/,
  /^ops\.(write|site\.write|cert\.write|db\.write|runtime\.write|openresty\.adopt)$/,
  /^apps\.(deploy|remove)$/,
  /^media\.(deploy|remove)$/,
  /^backups\.(write|run|restore|destructive)$/,
  /^tasks\.(write|run|destructive)$/,
  /^jobs\.(write|clear)$/,
  /^logs\.(write|clear)$/,
  /^monitor\.process\.kill$/,
  /^guard\.write$/,
  /^terminal\.write$/,
  /^settings\.(root\.write|update\.apply)$/,
  /^update\./,
  /^adminops\./,
  /^migrate\./,
];

const SAFE_WRITE_PATHS = new Map([
  ['/api/settings/security', new Set(['PUT'])],
]);

/** 路由层 Root 闸门：关闭后拒绝系统级写操作；GET/HEAD 与预览只读请求放行。 */
export function assertRouteAllowed(method, urlPath, perm, previewRead = false) {
  if (rootEnabled()) return;
  if (previewRead) return;
  const m = String(method || 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return;
  const safe = SAFE_WRITE_PATHS.get(urlPath);
  if (safe && safe.has(m)) return;
  if (String(urlPath).startsWith('/api/auth/')) return;
  if (String(perm) === 'public') return;
  const privileged = PRIVILEGED_PERMS.some((re) => (re instanceof RegExp ? re.test(String(perm || '')) : perm === re))
    || /^\/api\/update\/apply$/.test(String(urlPath));
  if (privileged) throw rootDisabledError(`操作 ${urlPath}`);
}
