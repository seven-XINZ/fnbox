import fs from 'node:fs';
import { execPosture } from '../lib/exec.js';
import { setRootEnabled } from '../lib/privilege.js';
import * as terminal from '../lib/terminal.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/settings',
      handler: async (req, res) => {
        ctx.json(res, {
          ok: true,
          settings: ctx.store.get('settings'),
          roots: ctx.roots(),
          version: ctx.version,
          dataDir: ctx.dataDir,
          authEnabled: ctx.authEnabled(),
          audit: ctx.auditList(30),
        });
      },
    },
    {
      method: 'GET',
      path: '/api/settings/security',
      perm: 'settings.read',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, security: { ...ctx.rootState(), exec: execPosture(), localBreakGlass: { enabled: false, mode: 'fnOS SSO + local account', note: '本地 break-glass 默认关闭；紧急恢复见 docs/1.20.0-security-mobile.md' } } });
      },
    },
    {
      method: 'PUT',
      path: '/api/settings/security',
      perm: 'settings.root.write',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        if (typeof body.rootEnabled !== 'boolean') {
          throw Object.assign(new Error('rootEnabled 必须是布尔值'), { status: 400, code: 'EINVAL' });
        }
        const before = ctx.rootState();
        if (body.rootEnabled && !before.canEnable) {
          throw Object.assign(new Error('当前进程不是 root，无法开启 Root 权限'), { status: 409, code: 'EROOTUNAVAILABLE' });
        }
        if (body.rootEnabled && body.confirm !== 'ROOT_ON') {
          throw Object.assign(new Error('开启 Root 权限需要确认词 ROOT_ON'), { status: 400, code: 'ECONFIRM' });
        }
        if (!body.rootEnabled && body.confirm !== 'ROOT_OFF') {
          throw Object.assign(new Error('关闭 Root 权限需要确认词 ROOT_OFF'), { status: 400, code: 'ECONFIRM' });
        }
        const settings = ctx.store.get('settings');
        settings.security = { ...(settings.security || {}), rootEnabled: body.rootEnabled };
        ctx.store.set('settings', settings);
        setRootEnabled(body.rootEnabled);
        let closed = 0;
        if (!body.rootEnabled) closed = terminal.closeAll('root-disabled');
        const after = ctx.rootState();
        ctx.audit('切换 Root 权限', body.rootEnabled ? '开启系统级操作' : `关闭系统级操作 · 结束终端 ${closed} 个`, {
          who: 'admin', danger: !body.rootEnabled, before, after,
        });
        ctx.json(res, { ok: true, security: after, closedTerminals: closed });
      },
    },
    {
      method: 'POST',
      path: '/api/settings',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        if (body.roots !== undefined && !ctx.rootEnabled()) {
          throw Object.assign(new Error('Root 权限已关闭：不能修改授权目录'), { status: 403, code: 'EROOTDISABLED' });
        }
        const settings = ctx.store.get('settings');
        const allowed = ['theme', 'accent', 'background', 'backgroundOpacity', 'refreshSec', 'dangerConfirm', 'notify', 'catalogAutoUpdate', 'roots', 'paths'];
        for (const k of allowed) {
          if (body[k] !== undefined) settings[k] = body[k];
        }
        if (settings.refreshSec) settings.refreshSec = Math.min(60, Math.max(1, Number(settings.refreshSec) || 3));
        if (settings.backgroundOpacity !== undefined) settings.backgroundOpacity = Math.min(0.8, Math.max(0.05, Number(settings.backgroundOpacity) || 0.28));
        if (typeof settings.background === 'string' && !settings.background.startsWith('data:image/')) settings.background = '';
        if (settings.background && settings.background.length > 3_800_000) settings.background = '';
        ctx.store.set('settings', settings);
        ctx.audit('更新设置', Object.keys(body).join(','));
        ctx.json(res, { ok: true, settings });
      },
    },
    {
      method: 'POST',
      path: '/api/settings/roots',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const list = Array.isArray(body.roots) ? body.roots : [];
        const valid = [];
        const invalid = [];
        for (const r of list.slice(0, 50)) {
          const p = String(r || '').trim();
          if (!p) continue;
          try {
            const abs = p.startsWith('/') ? p : '/' + p;
            const st = fs.statSync(abs);
            if (!st.isDirectory()) {
              invalid.push({ path: p, reason: '不是目录' });
              continue;
            }
            fs.accessSync(abs, fs.constants.R_OK);
            valid.push(abs);
          } catch {
            invalid.push({ path: p, reason: '不存在或不可读' });
          }
        }
        const settings = ctx.store.get('settings');
        settings.roots = valid;
        ctx.store.set('settings', settings);
        ctx.audit('更新授权目录', valid.join(':'));
        ctx.json(res, {
          ok: true,
          roots: ctx.roots(),
          applied: process.env.SS_ROOTS ? 'env' : 'settings',
          note: process.env.SS_ROOTS ? '检测到环境变量 SS_ROOTS（fnOS 授权目录），以系统授权为准' : '',
          invalid,
        });
      },
    },
    {
      method: 'GET',
      path: '/api/settings/audit',
      handler: async (req, res, _p, { qs }) => {
        const limit = Math.min(500, Number(qs.get('limit') || 100));
        ctx.json(res, { ok: true, audit: ctx.auditList(limit) });
      },
    },
    {
      method: 'GET',
      path: '/api/settings/export',
      handler: async (req, res) => {
        const data = {
          version: ctx.version,
          exportedAt: new Date().toISOString(),
          settings: ctx.store.get('settings'),
          tasks: ctx.store.get('tasks'),
          backups: ctx.store.get('backups'),
          alerts: ctx.store.get('alerts'),
        };
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('fnbox-config.json')}`,
        });
        res.end(JSON.stringify(data, null, 2));
      },
    },
  ];
}
