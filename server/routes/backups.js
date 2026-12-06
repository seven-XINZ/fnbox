import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveInside, statSafe, which } from '../lib/util.js';
import { start as startCommand } from '../lib/exec.js';

function runJob(ctx, job) {
  const jobs = ctx.store.get('backups') || [];
  const item = jobs.find((j) => j.id === job.id);
  if (item) {
    item.status = 'running';
    item.startedAt = Date.now();
    ctx.store.set('backups', jobs);
  }
  let child;
  try {
    const bin = which('rsync') || 'rsync';
    const args = ['-a', '--info=progress2', ...(job.delete ? ['--delete'] : []), ...(job.exclude ? ['--exclude', job.exclude] : []), job.source, job.dest];
    child = startCommand(bin, args, { env: process.env });
  } catch (e) {
    const list = ctx.store.get('backups') || [];
    const it = list.find((j) => j.id === job.id);
    if (it) { it.status = 'failed'; it.lastRun = Date.now(); it.lastOutput = e.message; ctx.store.set('backups', list); }
    return;
  }
  let out = '';
  child.stdout.on('data', (d) => (out += d.toString()));
  child.stderr.on('data', (d) => (out += d.toString()));
  const finish = (ok, code) => {
    const list = ctx.store.get('backups') || [];
    const it = list.find((j) => j.id === job.id);
    if (it) {
      it.status = ok ? 'success' : 'failed';
      it.lastRun = Date.now();
      it.lastOutput = out.slice(-6000);
      it.lastCode = code;
      ctx.store.set('backups', list);
    }
    const hist = ctx.store.get('history') || [];
    hist.unshift({ type: 'backup', name: job.name, ok, at: Date.now(), output: out.slice(-2000) });
    ctx.store.set('history', hist.slice(0, 200));
    ctx.audit('执行备份', `${job.name} → ${ok ? '成功' : '失败'}`);
  };
  child.on('error', () => finish(false, -1));
  child.on('close', (code) => finish(code === 0, code));
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/backups',
      handler: async (req, res) => {
        const roots = ctx.roots();
        ctx.json(res, {
          ok: true,
          jobs: ctx.store.get('backups') || [],
          history: (ctx.store.get('history') || []).filter((h) => h.type === 'backup'),
          rsync: !!which('rsync'),
          roots,
        });
      },
    },
    {
      method: 'POST',
      path: '/api/backups',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        const roots = ctx.roots();
        const source = resolveInside(body.source, roots);
        const dest = resolveInside(body.dest, roots);
        if (!statSafe(source)) throw Object.assign(new Error('源目录不存在'), { status: 404 });
        if (path.resolve(source) === path.resolve(dest)) throw Object.assign(new Error('源与目标不能相同'), { status: 400 });
        const job = {
          id: crypto.randomBytes(5).toString('hex'),
          name: String(body.name || path.basename(source)).slice(0, 60),
          source,
          dest,
          delete: !!body.delete,
          exclude: String(body.exclude || '').slice(0, 300),
          status: 'idle',
          createdAt: Date.now(),
        };
        const jobs = ctx.store.get('backups') || [];
        jobs.push(job);
        ctx.store.set('backups', jobs);
        ctx.audit('新建备份任务', job.name);
        ctx.json(res, { ok: true, job });
      },
    },
    {
      method: 'DELETE',
      path: '/api/backups/:id',
      handler: async (req, res, p) => {
        const jobs = (ctx.store.get('backups') || []).filter((j) => j.id !== p.id);
        ctx.store.set('backups', jobs);
        ctx.json(res, { ok: true });
      },
    },
    {
      method: 'POST',
      path: '/api/backups/:id/run',
      handler: async (req, res, p) => {
        if (!which('rsync')) throw Object.assign(new Error('系统未安装 rsync'), { status: 503 });
        const jobs = ctx.store.get('backups') || [];
        const job = jobs.find((j) => j.id === p.id);
        if (!job) throw Object.assign(new Error('任务不存在'), { status: 404 });
        if (job.status === 'running') throw Object.assign(new Error('任务正在运行中'), { status: 409 });
        runJob(ctx, job);
        ctx.json(res, { ok: true, started: true });
      },
    },
    {
      method: 'GET',
      path: '/api/backups/:id/log',
      handler: async (req, res, p) => {
        const job = (ctx.store.get('backups') || []).find((j) => j.id === p.id);
        if (!job) throw Object.assign(new Error('任务不存在'), { status: 404 });
        ctx.json(res, { ok: true, status: job.status, output: job.lastOutput || '' });
      },
    },
  ];
// eslint-disable-line
}
