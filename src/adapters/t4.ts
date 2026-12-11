import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION, LEGACY_ENABLED } from '../config.js';
import { getSettings } from '../core/settings.js';

export interface NativeApp {
  name: string;
  displayName: string;
  version: string;
  platform: string;
  source: string;
  path: string;
  state: string;
}
export interface NativeAccount {
  name: string;
  uid: number;
  gid: number;
  home: string;
  shell: string;
  groups: string[];
  kind: '登录' | '系统';
}
export interface NativeGroup { name: string; gid: number; members: string[] }

function parseManifest(file: string): Record<string, string> {
  try {
    const out: Record<string, string> = {};
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]!] = m[2]!.trim().replace(/^['\"]|['\"]$/g, '');
    }
    return out;
  } catch { return {}; }
}

function readPasswd(): Array<{ name: string; uid: number; gid: number; home: string; shell: string }> {
  try {
    return fs.readFileSync('/etc/passwd', 'utf8').split('\n').filter(Boolean).map((line) => {
      const [name = '', , uid = '', gid = '', , home = '', shell = ''] = line.split(':');
      return { name, uid: Number(uid), gid: Number(gid), home, shell };
    });
  } catch { return []; }
}

function readGroups(): NativeGroup[] {
  try {
    return fs.readFileSync('/etc/group', 'utf8').split('\n').filter(Boolean).map((line) => {
      const [name = '', , gid = '', members = ''] = line.split(':');
      return { name, gid: Number(gid), members: members ? members.split(',').filter(Boolean) : [] };
    });
  } catch { return []; }
}

export const t4 = {
  enabled(): boolean {
    return LEGACY_ENABLED || getSettings().experimental?.t4 === true;
  },
  available(): { ok: boolean; reason: string } {
    if (!this.enabled()) return { ok: false, reason: '实验适配器默认关闭（设置页可显式开启）' };
    try {
      fs.accessSync('/usr/trim', fs.constants.R_OK);
      fs.accessSync('/var/apps', fs.constants.R_OK);
      return { ok: true, reason: '只读实验适配器已启用（应用目录 / 系统账号）' };
    } catch {
      return { ok: false, reason: '/usr/trim 或 /var/apps 不可读，当前系统版本可能不匹配' };
    }
  },
  applications(): NativeApp[] {
    if (!this.enabled()) return [];
    try {
      return fs.readdirSync('/var/apps', { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => {
          const dir = path.join('/var/apps', d.name);
          const m = parseManifest(path.join(dir, 'manifest'));
          return {
            name: m.appname || d.name,
            displayName: (m.display_name && !m.display_name.includes('${') ? m.display_name : d.name),
            version: d.name === 'fnbox' ? APP_VERSION : (m.version || '未知'),
            platform: m.platform || '',
            source: m.source || 'unknown',
            path: dir,
            state: fs.existsSync(path.join(dir, 'cmd')) ? '已安装' : '目录存在',
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch { return []; }
  },
  accounts(): NativeAccount[] {
    if (!this.enabled()) return [];
    const groups = readGroups();
    return readPasswd().map((u) => {
      const login = u.uid >= 1000 && !/(nologin|false)$/.test(u.shell);
      return {
        ...u,
        groups: groups.filter((g) => g.members.includes(u.name) || g.gid === u.gid).map((g) => g.name),
        kind: login ? '登录' as const : '系统' as const,
      };
    });
  },
  groups(): NativeGroup[] {
    return this.enabled() ? readGroups() : [];
  },
};
