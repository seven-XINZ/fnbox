import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runAsRoot, rootStatus, validateOnePanelAction } from './rootauth.js';
import { ps } from './dockercli.js';

const run = promisify(execFile);
const CANDIDATES = ['/usr/local/bin/1pctl', '/usr/bin/1pctl'];
// 卸载交互：第一个 y 确认卸载，第二个 n 必须保留 1Panel 数据目录。
export const ONEPANEL_UNINSTALL_INPUT = 'y\nn\n';

function clean(s) {
  return String(s || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
}

export function parseAddress(out, fallbackHost) {
  const text = clean(out);
  const m = text.match(/面板地址\s*[:：]\s*(https?:\/\/[^\s]+)/i) || text.match(/(https?:\/\/[^\s]+)/i);
  if (m) {
    try {
      const u = new URL(m[1]);
      return { url: u.href, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) };
    } catch {}
  }
  return { url: `http://${fallbackHost}:8090/`, port: 8090 };
}

function firstExisting() {
  for (const p of CANDIDATES) {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  return '';
}

async function cmd(bin, args, timeout = 10000) {
  try {
    const r = await run(bin, args, { timeout, maxBuffer: 2 * 1024 * 1024 });
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, stdout: String(e.stdout || ''), stderr: String(e.stderr || e.message || '') };
  }
}

export async function onePanelInfo(reqHost = '', ctx = null) {
  const bin = firstExisting();
  if (!bin) return { installed: false, running: false, version: '', port: 8090, url: '', bin: '', urlSource: 'none' };
  const st = await cmd(bin, ['status']);
  const out = clean(st.stdout + '\n' + st.stderr);
  const running = /(运行中|running|active|正常|正在运行)/i.test(out) && !/(未运行|not running|inactive|失败|stopped|已停止)/i.test(out);
  const host = String(reqHost || '').split(':')[0] || '127.0.0.1';
  const rootReady = !!(ctx && rootStatus(ctx.etcDir).configured);
  let version = '';
  let address = rootReady ? { url: `http://${host}:8090/`, port: 8090 } : { url: '', port: 8090 };
  if (rootReady) {
    try {
      const v = await runAsRoot(ctx.etcDir, bin, ['version'], { timeout: 12000 });
      version = (clean(v.stdout).match(/v?(\d+(?:\.\d+){1,3})/) || ['', ''])[1] || '';
    } catch {}
    try {
      const ui = await runAsRoot(ctx.etcDir, bin, ['user-info'], { timeout: 15000 });
      // 1Panel 的安全入口地址由 user-info 输出；不要读取或返回其中的账号密码。
      address = parseAddress(ui.stdout + '\n' + ui.stderr, host);
    } catch {}
  }
  if (!version) {
    const ver = await cmd(bin, ['version']);
    version = (clean(ver.stdout).match(/v?(\d+(?:\.\d+){1,3})/) || ['', ''])[1] || '';
  }
  return {
    installed: true,
    running,
    version,
    port: address.port,
    url: address.url,
    bin,
    statusText: out.split(/\r?\n/).filter(Boolean).slice(0, 4).join(' · '),
    managed: 'native',
    urlSource: rootReady ? 'user-info' : 'default',
  };
}

export async function onePanelImpact(ctx) {
  let containers = [];
  try { containers = await ps(true); } catch {}
  const onePanelContainers = containers.filter((c) =>
    /^1Panel/i.test(c.name) || /1panel/i.test(c.image) ||
    String(c.labels?.['com.docker.compose.project'] || '').toLowerCase().includes('1panel')
  );
  const dependent = containers.filter((c) => !onePanelContainers.includes(c) && /1panel|openresty/i.test(`${c.image} ${c.name} ${c.composeFile}`));
  return {
    ok: true,
    containers: onePanelContainers.map((c) => ({ name: c.name, image: c.image, state: c.state, project: c.project })),
    dependent: dependent.map((c) => ({ name: c.name, image: c.image, state: c.state, project: c.project })),
    dataDir: '/vol1/1000/docker/1panel',
    note: '卸载只执行 1pctl uninstall，保留 1Panel 数据目录；不会执行 docker prune，不会删除其它容器。',
    backup: '卸载前自动备份 1Panel 数据目录（如 root 授权已配置）。',
  };
}

export async function backupOnePanel(ctx, dataDir = '/vol1/1000/docker/1panel') {
  const dir = path.join(ctx.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const name = `1panel-${new Date().toISOString().replace(/[:.]/g, '-')}.tar.gz`;
  const target = path.join(dir, name);
  const r = await runAsRoot(ctx.etcDir, '/bin/tar', ['-czf', target, '-C', '/vol1/1000/docker', '1panel'], { timeout: 120000 });
  if (!r.ok) throw Object.assign(new Error('1Panel 备份失败：' + clean(r.stderr || r.stdout).slice(-300)), { status: 500 });
  ctx.audit('备份 1Panel', target);
  return { path: target, name };
}

export async function onePanelAction(ctx, action, { confirm = '', host = '' } = {}) {
  if (!validateOnePanelAction(action)) throw Object.assign(new Error('不支持的操作'), { status: 400 });
  const info = await onePanelInfo(host, ctx);
  if (!info.installed) throw Object.assign(new Error('未检测到 1Panel'), { status: 404 });
  if (!rootStatus(ctx.etcDir).configured) {
    throw Object.assign(new Error('请先在「设置 → Root 授权」填写 root 密码，再管理 1Panel'), { status: 403, code: 'ROOT_REQUIRED' });
  }
  if (action === 'uninstall') {
    if (String(confirm) !== 'UNINSTALL_1PANEL') {
      throw Object.assign(new Error('请输入确认词 UNINSTALL_1PANEL 后再卸载'), { status: 400, code: 'CONFIRM_REQUIRED' });
    }
    // 只调用 1Panel 自身的卸载脚本；绝不执行 docker system prune、删除容器或删除 Docker 数据目录。
    // 交互顺序：确认卸载 y，第二个提示“是否删除 1Panel 数据目录”必须回答 n（保留数据）。
    let backup = null;
    try { backup = await backupOnePanel(ctx); } catch (e) {
      throw Object.assign(new Error('卸载前备份失败，已中止：' + e.message), { status: 500, code: 'BACKUP_FAILED' });
    }
    const r = await runAsRoot(ctx.etcDir, info.bin, ['uninstall'], { input: ONEPANEL_UNINSTALL_INPUT, timeout: 90000 });
    if (!r.ok) throw Object.assign(new Error('1Panel 卸载未完成：' + clean(r.stderr || r.stdout).slice(-300)), { status: 500 });
    ctx.audit('卸载 1Panel', '仅调用 1pctl uninstall，未触碰 Docker 容器与数据');
    return { ok: true, action, backup, output: clean(r.stdout).slice(-1000) };
  }
  const map = { start: ['start'], stop: ['stop'], restart: ['restart'] };
  const r = await runAsRoot(ctx.etcDir, info.bin, map[action], { timeout: 45000 });
  if (!r.ok) throw Object.assign(new Error(`1Panel ${action} 失败：` + clean(r.stderr || r.stdout).slice(-300)), { status: 500 });
  ctx.audit('1Panel ' + action, '受控 root 授权执行');
  return { ok: true, action, output: clean(r.stdout).slice(-1000) };
}
