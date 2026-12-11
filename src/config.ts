import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function env(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined ? fallback : v;
}

export const APP_NAME = 'fnbox';
function packagedVersion(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i += 1) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string };
      if (pkg.name === APP_NAME && pkg.version) return pkg.version;
    } catch { /* keep walking up */ }
    dir = path.dirname(dir);
  }
  return '1.0.0';
}
export const APP_VERSION = packagedVersion();
export const APP_DEST = env('TRIM_APPDEST', process.cwd());
export const DATA_DIR = env('TRIM_PKGVAR', path.join(process.cwd(), 'var'));
export const ETC_DIR = env('TRIM_PKGETC', path.join(process.cwd(), 'etc'));
export const PUBLIC_DIR = env('FNBOX_PUBLIC_DIR', path.join(APP_DEST, 'app', 'server', 'public'));
export const SERVICE_PORT = Number(env('TRIM_SERVICE_PORT', '0')) || 0;
export const ACCESS_MODE = env('FNBOX_ACCESS_MODE', 'gateway');
export const SOCKET_PATHS = (env('FNBOX_SOCKETS', '') || [
  path.join(APP_DEST, 'app.sock'),
  path.join(DATA_DIR, 'app.sock'),
].join(':')).split(':').filter(Boolean);
export const T1_SOCKET = env('TRIM_API_SOCKET', '/var/run/trim_open_gateway_apiscope.socket');
export const DOCKER_SOCKET = env('FNBOX_DOCKER_SOCKET', '/var/run/docker.sock');
export const LEGACY_ENABLED = env('FNBOX_ENABLE_LEGACY', '0') === '1';
export const DEV_IDENTITY = env('FNBOX_DEV_IDENTITY', '0') === '1';
export const LANGUAGE = env('TRIM_SYS_LANGUAGE', 'zh-CN');
export const TIMEZONE = env('TRIM_SYS_TIMEZONE', 'Asia/Shanghai');
export const SYS_VERSION = env('TRIM_SYS_VERSION', 'unknown');
export const SYS_ARCH = env('TRIM_SYS_ARCH', os.arch());
export const RUN_USER = env('TRIM_RUN_USERNAME', os.userInfo().username);
export const ALLOWED_ROOTS = [(env('TRIM_DATA_ACCESSIBLE_PATHS', '') || DATA_DIR), APP_DEST, env('TRIM_PKGHOME', ''), env('TRIM_DATA_SHARE_PATHS', '')].flatMap((x) => x.split(':')).filter(Boolean);
export const METRICS_INTERVAL_MS = Math.max(10_000, Number(env('FNBOX_METRICS_INTERVAL', '60000')) || 60_000);
export const PLAN_TTL_MS = 15 * 60 * 1000;
