import fs from 'node:fs';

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
      method: 'POST',
      path: '/api/settings',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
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
