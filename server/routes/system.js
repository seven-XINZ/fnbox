import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import * as proc from '../lib/proc.js';
import * as dockercli from '../lib/dockercli.js';
import * as capsLib from '../lib/caps.js';
import { buildDashboard, buildMobileDashboard } from '../core/dashboard.js';
import { probe as probeCompat } from '../lib/compat.js';
import { readReleaseGate, gateSummary } from '../lib/release-gate-state.js';

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/health',
      handler: async (req, res) => {
        const gate = readReleaseGate(ctx.root, ctx.version);
        ctx.json(res, {
          ok: true,
          uptime: Math.floor(process.uptime()),
          version: ctx.version,
          tests: gate.gate?.tests || null,
          releaseGate: gateSummary(gate),
        });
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
      path: '/api/healthz',
      handler: async (req, res) => {
        ctx.json(res, { ok: true, alive: true, uptime: Math.floor(process.uptime()), version: ctx.version, ts: Date.now() });
      },
    },
    {
      method: 'GET',
      path: '/api/readyz',
      handler: async (req, res) => {
        const data = await probeCompat(ctx, { force: false });
        const pick = (id) => (data.checks || []).find((c) => c.id === id);
        const wsProbe = pick('ws') || {};
        const checks = {
          fnos: pick('fnos') || { ok: null, status: 'unverified', code: 'FNOS_UNKNOWN', detail: '未探测' },
          tcp: pick('tcp') || { ok: null, status: 'unverified', code: 'TCP_UNKNOWN', detail: '未探测' },
          gateway: pick('gateway') || data.gateway || { ok: null, status: 'unverified', code: 'GATEWAY_UNKNOWN', detail: '未探测到 fnOS 网关' },
          schema: pick('schema') || data.schema || { ok: null, status: 'unverified', code: 'SCHEMA_UNKNOWN', detail: 'schema 未探测' },
          ws: {
            ok: wsProbe.ok === undefined ? null : wsProbe.ok,
            status: wsProbe.status || (wsProbe.ok === false ? 'not-ready' : wsProbe.ok === true ? 'ok' : 'unverified'),
            code: wsProbe.code || (wsProbe.ok === false ? 'FNOS_WS_UNREACHABLE' : ''),
            detail: wsProbe.message || 'fnOS WebSocket 握手复验',
          },
          dataDir: { ok: fs.existsSync(ctx.dataDir), status: fs.existsSync(ctx.dataDir) ? 'ok' : 'not-ready', code: fs.existsSync(ctx.dataDir) ? '' : 'DATA_DIR_MISSING', detail: ctx.dataDir },
        };
        const blocking = Object.entries(checks).filter(([k, v]) => ['gateway', 'schema', 'ws', 'dataDir'].includes(k) && v.ok === false);
        const unverified = Object.entries(checks).filter(([, v]) => v.ok === null).map(([k]) => k);
        const streamStats = typeof ctx.events.stats === 'function' ? ctx.events.stats() : { clients: 0, maxClients: 0, pressure: false };
        const gate = readReleaseGate(ctx.root, ctx.version);
        const warnings = [
          ...(streamStats.pressure ? ['SSE_SUBSCRIBERS_AT_CAPACITY'] : []),
          ...gate.warnings,
        ];
        const jobLimits = ctx.jobs?.limits?.() || null;
        const historyLimits = proc.historyLimits ? proc.historyLimits() : { points: 240, returned: 120 };
        const retention = {
          historyDays: null,
          historyPoints: historyLimits.points,
          historyReturned: historyLimits.returned,
          jobKeepMax: Number(jobLimits?.maxJobs || 2000),
          logRotateLines: Number(jobLimits?.maxLogLines || 500),
          alertsKeepMax: 200,
        };
        // 只为 fnOS 依赖阻塞返回 503；schema 漂移只降级写操作，不阻断进程探活。
        const critical = blocking.filter(([k]) => k === 'ws' || k === 'dataDir');
        const ok = critical.length === 0;
        const status = !ok ? 'not-ready' : unverified.length || warnings.length ? 'degraded' : 'ready';
        if (!ok) res.setHeader('Retry-After', '10');
        // readyz 是公开探活面：只暴露状态码，不回传 dataDir 绝对路径、主机名或探测细节。
        const publicChecks = Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, { ok: v.ok, status: v.status, code: v.code }]));
        ctx.json(res, {
          ok, status, ready: ok, ts: Date.now(),
          checks: publicChecks, blocking: blocking.map(([k, v]) => ({ name: k, code: v.code })),
          unverified, warnings, streams: { ok: !streamStats.pressure, clients: streamStats.clients, max: streamStats.maxClients },
          jobs: { running: ctx.jobs?.activeCount?.() || 0, queued: ctx.jobs?.queuedCount?.() || 0, limits: jobLimits },
          retention,
          releaseGate: gateSummary(gate),
          lastCheckedAt: data.lastCheckedAt || data.at || data.ts || null,
          retryAfterSec: ok ? 0 : 10,
        }, ok ? 200 : 503);
      },
    },
    {
      method: 'GET',
      path: '/api/compat',
      handler: async (req, res, _p, { qs }) => {
        const data = await probeCompat(ctx, { force: qs.get('force') === '1' });
        const startup = ctx.store.get('compat.last') || null;
        const live = ctx.store.get('compat.live') || null;
        const gate = readReleaseGate(ctx.root, ctx.version);
        ctx.json(res, {
          ...data,
          startup,
          live,
          gateState: gate.status,
          releaseGate: gateSummary(gate),
          tests: gate.gate?.tests || null,
          lastCheckedAt: data.lastCheckedAt || data.at || null,
          status: data.healthy ? 'ready' : 'degraded',
          verified: (data.checks || []).filter((c) => c.ok === true).length,
          unverified: (data.checks || []).filter((c) => c.ok === null).map((c) => c.id),
          gateway: data.checks.find((c) => c.id === 'gateway') || null,
          schema: data.checks.find((c) => c.id === 'schema') || null,
        });
      },
    },
    {
      method: 'GET',
      path: '/api/dashboard',
      handler: async (req, res, _p, { session, qs }) => {
        ctx.json(res, await buildDashboard(ctx, session, { fullNetwork: qs.get('full') === '1' }));
      },
    },
    {
      method: 'GET',
      path: '/api/dashboard/mobile',
      handler: async (req, res, _p, { session }) => {
        ctx.json(res, await buildMobileDashboard(ctx, session));
      },
    },
    {
      method: 'GET',
      path: '/api/release',
      handler: async (req, res) => {
        const state = readReleaseGate(ctx.root, ctx.version);
        const hint = state.status === 'ok' ? '' : '运行 npm run release:gate 重新生成发布闸门产物';
        ctx.json(res, {
          ok: true,
          data: {
            status: state.gate ? (state.pass ? 'pass' : 'fail') : state.status,
            gateState: state.status,
            file: state.file,
            gate: state.gate,
            warnings: state.warnings,
            fixHint: hint,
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
