import fs from 'node:fs';
import path from 'node:path';
import { fetchManifest, compareVersion, downloadVerified } from '../lib/update.js';
import { rootStatus, runAsRoot } from '../lib/rootauth.js';
import { which } from '../lib/util.js';

function currentVersion(ctx) {
  try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return ctx.version || '0'; }
}

function backupConfig(ctx, version) {
  const dir = path.join(ctx.dataDir, 'backups', `config-${version}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const src of [ctx.etcDir, ctx.dataDir]) {
    for (const name of fs.readdirSync(src)) {
      if (!/\.(json|conf|txt)$/i.test(name)) continue;
      const from = path.join(src, name);
      try { if (fs.statSync(from).isFile()) fs.copyFileSync(from, path.join(dir, `${path.basename(src)}-${name}`)); } catch {}
    }
  }
  fs.writeFileSync(path.join(ctx.dataDir, 'schema.json'), JSON.stringify({ schema: 1, version, at: Date.now() }, null, 2));
  return dir;
}

export default function routes(ctx) {
  return [
    {
      method: 'GET',
      path: '/api/update/status',
      handler: async (req, res) => {
        const schema = (() => { try { return JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'schema.json'), 'utf8')).schema || 1; } catch { return 1; } })();
        ctx.json(res, { ok: true, version: currentVersion(ctx), schema, channel: 'stable', rootReady: rootStatus(ctx.etcDir).configured });
      },
    },
    {
      method: 'POST',
      path: '/api/update/check',
      handler: async (req, res) => {
        const m = await fetchManifest();
        const v = currentVersion(ctx);
        ctx.json(res, { ok: true, current: v, latest: m.version, update: compareVersion(m.version, v) > 0, manifest: m });
      },
    },
    {
      method: 'POST',
      path: '/api/update/apply',
      handler: async (req, res) => {
        const body = await ctx.readJson(req);
        if (String(body.confirm || '') !== 'UPDATE_FNBOX') throw Object.assign(new Error('请输入确认词 UPDATE_FNBOX'), { status: 400, code: 'CONFIRM_REQUIRED' });
        if (!rootStatus(ctx.etcDir).configured) throw Object.assign(new Error('自动更新需要先配置 root 授权'), { status: 403, code: 'ROOT_REQUIRED' });
        const m = await fetchManifest();
        const v = currentVersion(ctx);
        if (compareVersion(m.version, v) <= 0) return ctx.json(res, { ok: true, upToDate: true, version: v });
        const platform = process.arch === 'arm64' ? 'arm' : 'x86';
        const info = m.platforms?.[platform];
        if (!info) throw Object.assign(new Error('清单没有当前平台发布物'), { status: 409 });
        const dir = path.join(ctx.dataDir, 'updates');
        const file = path.join(dir, `fnbox_${m.version}_${platform}.fpk`);
        const got = await downloadVerified(info, file);
        const backup = backupConfig(ctx, v);
        ctx.audit('开始更新', `${v} → ${m.version} · ${got.sha256}`);
        const cli = which('appcenter-cli');
        if (!cli) throw Object.assign(new Error('未找到 appcenter-cli，无法自动安装'), { status: 500 });
        const r = await runAsRoot(ctx.etcDir, cli, ['install-fpk', file], { timeout: 180000 });
        if (!r.ok) throw Object.assign(new Error('安装更新失败：' + String(r.stderr || r.stdout).slice(-400)), { status: 500 });
        ctx.json(res, { ok: true, version: m.version, file, sha256: got.sha256, backup, message: '更新已提交，FnBox 将自动重启；配置已备份并保留。' });
      },
    },
  ];
}
