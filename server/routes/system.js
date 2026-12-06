import os from 'node:os';
import fs from 'node:fs';
import * as proc from '../lib/proc.js';
import * as dockercli from '../lib/dockercli.js';
import * as capsLib from '../lib/caps.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/health',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, uptime: Math.floor(process.uptime()), version: ctx.version });
      },
    },
    {
      method: 'GET',
      path: '/api/system',
      handler: async (req, res) => {
        const caps = await ctx.caps();
        const mem = proc.memInfo();
        ctx.json(res, {
          ok: true,
          version: ctx.version,
          hostname: os.hostname(),
          platform: `${os.type()} ${os.release()}`,
          arch: os.arch(),
          kernel: os.release(),
          cpuModel: proc.cpuModel(),
          cores: os.cpus().length,
          uptime: proc.uptimeSec(),
          mem,
          load: proc.loadAvg(),
          temps: proc.temps().slice(0, 4),
          caps,
          capsSummary: capsLib.summary(caps),
          roots: ctx.roots(),
          authEnabled: ctx.authEnabled(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          fnos: caps.fnos ? true : false,
          i18n: { locale: 'zh-CN' },
        });
      },
    },
    {
      method: 'GET',
      path: '/api/dashboard',
      handler: async (req, res, _p, { session }) => {
        const metrics = proc.sample();
        const volumes = [];
        for (const m of proc.diskUsage()) {
          const st = proc.statfs(m.mount);
          if (!st) continue;
          volumes.push({ ...m, ...st });
        }
        let docker = { available: false };
        try {
          docker = await dockercli.summary();
        } catch {}
        const alerts = ctx.store.get('alerts');
        const tasks = ctx.store.get('tasks') || [];
        const next = tasks
          .filter((t) => t.enabled && t.nextAt)
          .sort((a, b) => a.nextAt - b.nextAt)[0] || null;
        const caps = await ctx.caps();
        ctx.json(res, {
          ok: true,
          metrics,
          volumes,
          docker,
          alerts: {
            unread: (alerts.events || []).filter((e) => !e.read).length,
            total: (alerts.events || []).length,
            last: (alerts.events || [])[0] || null,
          },
          tasks: { count: tasks.length, enabled: tasks.filter((t) => t.enabled).length, next },
          fnos: { ...ctx.fnos.status(), currentUser: (session && session.user) || '' },
          capsSummary: capsLib.summary(caps),
          system: {
            hostname: os.hostname(),
            cpuModel: proc.cpuModel(),
            cores: os.cpus().length,
            uptime: proc.uptimeSec(),
          },
        });
      },
    },
    {
      method: 'GET',
      path: '/api/history',
      handler: async (req, res) => ctx.json(res, { ok: true, points: proc.history() }),
    },
    {
      method: 'POST',
      path: '/api/power/execute',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const action = String(body.action || '');
        if (!['reboot', 'shutdown'].includes(action)) throw Object.assign(new Error('不支持的操作'), { status: 400 });
        const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
        if (uid !== 0) {
          throw Object.assign(
            new Error('关机/重启需要 root 权限，当前应用以非 root 用户运行（符合 fnOS 安全规范）。请在 fnOS 系统设置中操作。'),
            { status: 403 }
          );
        }
        ctx.audit('电源操作', action);
        ctx.json(res, { ok: true, scheduled: true });
        setTimeout(() => {
          import('node:child_process').then(({ exec }) => exec(`shutdown -${action === 'reboot' ? 'r' : 'h'} now`));
        }, 1000);
      },
    },
  ];
}
