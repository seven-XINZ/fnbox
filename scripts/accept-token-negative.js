#!/usr/bin/env node
/**
 * Token 拒绝路径验收（R1–R4）。
 *
 * R1 权限子集 → 403 READONLY
 * R2 过期 → 401 ETOKENEXPIRED（与未登录 UNAUTHORIZED 可区分）
 * R3 只读 → rebuild dryRun 可调用，执行被 403 READONLY 拒绝
 * R4 MCP 审计包含 Token 标识（token:<id> / after.tokenId）
 *
 * 依赖仓库现有：POST /api/access/tokens、Bearer 鉴权、MCP HTTP JSON-RPC。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-token-neg-'));
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };
let port, child;

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function wait(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { if ((await fetch(url)).ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function call(method, p, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: res.status, data, headers: res.headers };
}

function auditRecords() {
  const dir = path.join(tmp, 'var', 'audit');
  try {
    return fs.readdirSync(dir).filter((x) => /^audit-.*\.jsonl$/.test(x))
      .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean)
        .map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean));
  } catch { return []; }
}

function assertAuditContains(predicate, label) {
  const hit = auditRecords().find(predicate);
  if (hit) ok(label, `id=${hit.id} actor=${hit.actor}`);
  else bad(label, '未找到匹配审计');
  return hit;
}

async function issue(adminHeaders, body) {
  const r = await call('POST', '/api/access/tokens', body, adminHeaders);
  return { r, token: r.data?.data?.token || '', id: r.data?.data?.id || '' };
}

async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: {
      ...process.env,
      SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE,
      SS_DATA_DIR: path.join(tmp, 'var'), SS_ETC_DIR: path.join(tmp, 'etc'),
      SS_AUTH_FILE: path.join(tmp, 'etc/auth.env'), SS_PATHS_FILE: path.join(tmp, 'etc/paths.env'),
      SS_ROOTS: path.join(tmp, 'files'), SS_SOCKETS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!await wait(`http://127.0.0.1:${port}${BASE}/api/health`)) throw new Error('服务未启动');
  console.log(`[token-negative] 端口 ${port}`);

  await call('POST', '/api/auth/accounts', { username: 'token-admin', password: 'pass1234', role: 'admin' });
  const login = await call('POST', '/api/login', { kind: 'account', username: 'token-admin', password: 'pass1234' });
  const H = { Cookie: (login.headers.get('set-cookie') || '').split(';')[0], 'X-CSRF-Token': login.data.csrf };
  (login.status === 200 && H.Cookie ? ok('管理员登录') : bad('管理员登录', `status=${login.status}`));

  // R1 权限子集：operator Token 只有 docker.read，写操作按 Token 权限判 READONLY
  const r1tok = await issue(H, { name: 'r1-subset', role: 'operator', permissions: ['docker.read'] });
  (r1tok.r.status === 200 && r1tok.token.startsWith('fbx_') ? ok('签发 operator 子集 Token', r1tok.id) : bad('签发 operator 子集 Token'));
  const r1 = await call('POST', '/api/docker/fake/action', { action: 'start' }, { Authorization: 'Bearer ' + r1tok.token });
  (r1.status === 403 && r1.data?.code === 'READONLY' ? ok('R1 权限子集写操作 403 READONLY') : bad('R1 权限子集', `status=${r1.status} code=${r1.data?.code}`));

  // R2 过期：401 ETOKENEXPIRED，未登录 401 UNAUTHORIZED
  const r2tok = await issue(H, { name: 'r2-expired', role: 'viewer', permissions: ['docker.read'], expiresAt: Date.now() - 1000 });
  (r2tok.r.status === 200 ? ok('签发已过期 Token') : bad('签发已过期 Token'));
  const r2 = await call('GET', '/api/docker', null, { Authorization: 'Bearer ' + r2tok.token });
  const noTok = await call('GET', '/api/docker');
  (r2.status === 401 && r2.data?.code === 'ETOKENEXPIRED' ? ok('R2 过期 Token 401 ETOKENEXPIRED') : bad('R2 过期 Token', `status=${r2.status} code=${r2.data?.code}`));
  (noTok.status === 401 && noTok.data?.code === 'UNAUTHORIZED' ? ok('R2 未登录 401 UNAUTHORIZED，码可区分') : bad('R2 未登录', `status=${noTok.status} code=${noTok.data?.code}`));

  // R3 只读：dryRun 放行到业务层（目标不存在也不是 403），执行被权限拒绝
  const r3tok = await issue(H, { name: 'r3-readonly', role: 'viewer', permissions: ['docker.read'] });
  const dry = await call('POST', '/api/docker/fake/rebuild/preview', { dryRun: true }, { Authorization: 'Bearer ' + r3tok.token });
  (dry.status !== 403 && dry.data?.code !== 'READONLY' ? ok('R3 dryRun 可调用（未被权限拦截）', `status=${dry.status} code=${dry.data?.code || ''}`) : bad('R3 dryRun 被误拦', `status=${dry.status}`));
  const exec = await call('POST', '/api/docker/fake/rebuild', { dryRun: false }, { Authorization: 'Bearer ' + r3tok.token });
  (exec.status === 403 && exec.data?.code === 'READONLY' ? ok('R3 执行被 403 READONLY 拒绝') : bad('R3 执行未被拒绝', `status=${exec.status} code=${exec.data?.code}`));

  // R5 高危只读矩阵：只读 Token 对 terminal/files/docker/settings 写操作一律 403。
  const matrix = [
    ['terminal.write', 'POST', '/api/terminal', {}],
    ['files.hard_delete', 'POST', '/api/files/delete/apply', { planId: 'x', path: '/tmp/x', confirm: 'TRASH' }],
    ['docker.container.destructive', 'POST', '/api/docker/fake/remove', { confirm: 'REMOVE_CONTAINER' }],
    ['settings.root.write', 'POST', '/api/settings/roots', { roots: [] }],
  ];
  for (const [perm, method, route, body] of matrix) {
    const readPerm = perm.split('.')[0] + '.read';
    // terminal/settings 的读权限本身只属于 admin：用 admin 角色签发“只含读权限”的 Token，
    // 才能验证“已认证但权限不足 → 403 READONLY”，而不是签发失败导致的 401。
    const role = ['terminal.read', 'settings.read'].includes(readPerm) ? 'admin' : 'viewer';
    const tok = await issue(H, { name: 'r5-' + perm, role, permissions: [readPerm] });
    if (!tok.token) { bad(`R5 只读 Token 签发 ${route}`, `role=${role} perm=${readPerm} status=${tok.r.status}`); continue; }
    const r = await call(method, route, body, { Authorization: 'Bearer ' + tok.token });
    (r.status === 403 && r.data?.code === 'READONLY' ? ok(`R5 只读 Token 拒绝 ${route}`, `perm=${readPerm}`) : bad(`R5 只读矩阵 ${route}`, `status=${r.status} code=${r.data?.code}`));
  }

  // R4 MCP：显式开启后调用只读工具，审计落 token 标识
  const en = await call('POST', '/api/mcp/config', { enabled: true }, H);
  (en.status === 200 && en.data?.enabled === true ? ok('开启 MCP 只读模式') : bad('开启 MCP', `status=${en.status}`));
  const r4tok = await issue(H, { name: 'r4-mcp', role: 'admin', permissions: ['mcp.invoke', 'mcp.read'] });
  const mcp = await call('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fnbox_audit_list', arguments: { limit: 5 } } }, { Authorization: 'Bearer ' + r4tok.token });
  const toolOk = mcp.status === 200 && mcp.data?.result && mcp.data.result.isError === false;
  (toolOk ? ok('R4 MCP 只读工具调用成功') : bad('R4 MCP 调用', `status=${mcp.status}`));
  const mcpAudit = assertAuditContains((x) => x.action === 'MCP 只读调用' && x.actor === 'token:' + r4tok.id && x.after?.tokenId === r4tok.id, 'R4 MCP 审计含 token:<id>');
  if (mcpAudit) ok('R4 审计 after.tokenId 可解析', mcpAudit.after.tokenId === r4tok.id ? 'match' : 'mismatch');

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); } catch {} process.exit(1); });
