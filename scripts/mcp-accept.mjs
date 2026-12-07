#!/usr/bin/env node
/** MCP 只读工具层验收：默认关闭、显式开启、tools/list、只读调用、未知工具、角色隔离。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/app/fnbox';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-mcp-'));
const fakeBin = path.join(tmp, 'bin');
fs.mkdirSync(fakeBin, { recursive: true });
fs.writeFileSync(path.join(fakeBin, 'docker'), `#!/bin/sh
if [ "$1" = "ps" ]; then echo '[]'; exit 0; fi
if [ "$1" = "info" ]; then echo '{}'; exit 0; fi
exit 0
`, { mode: 0o755 });
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };
function freePort() { return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }
async function wait(url, tries = 60) { for (let i = 0; i < tries; i++) { try { if ((await fetch(url)).ok) return true; } catch {} await new Promise((r) => setTimeout(r, 150)); } return false; }
let port, child;
async function call(method, p, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${BASE}${p}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let data = null; const text = await res.text(); try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: res.status, data, headers: res.headers };
}
async function main() {
  port = await freePort();
  child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], { env: { ...process.env, PATH: fakeBin + ':' + process.env.PATH, SS_PORT: String(port), SS_HOST: '127.0.0.1', SS_BASE: BASE, SS_DATA_DIR: path.join(tmp, 'var'), SS_ETC_DIR: path.join(tmp, 'etc'), SS_AUTH_FILE: path.join(tmp, 'etc/auth.env'), SS_PATHS_FILE: path.join(tmp, 'etc/paths.env'), SS_ROOTS: path.join(tmp, 'files'), SS_SOCKETS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!await wait(`http://127.0.0.1:${port}${BASE}/api/health`)) throw new Error('服务未启动');
  console.log(`[mcp-accept] 端口 ${port}`);
  await call('POST', '/api/auth/accounts', { username: 'mcp-a', password: 'pass1234', role: 'admin' });
  const admin = await call('POST', '/api/login', { kind: 'account', username: 'mcp-a', password: 'pass1234' });
  const H = { Cookie: (admin.headers.get('set-cookie') || '').split(';')[0], 'X-CSRF-Token': admin.data.csrf };
  const anon = await call('GET', '/api/mcp/status');
  (anon.status === 401 ? ok : bad)('匿名访问被拒绝', 'status=' + anon.status);
  const status = await call('GET', '/api/mcp/status', null, H);
  (status.status === 200 && status.data?.enabled === false && status.data?.mode === 'read-only' ? ok : bad)('默认关闭 + 只读模式', JSON.stringify(status.data));
  const denied = await call('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, H);
  (denied.status === 403 && denied.data?.code === 'EMCP_DISABLED' ? ok : bad)('未开启时拒绝 MCP 调用', JSON.stringify(denied.data).slice(0, 100));
  const on = await call('POST', '/api/mcp/config', { enabled: true }, H);
  (on.status === 200 && on.data?.enabled === true ? ok : bad)('显式开启 MCP', JSON.stringify(on.data).slice(0, 100));
  const init = await call('POST', '/api/mcp', { jsonrpc: '2.0', id: 2, method: 'initialize' }, H);
  (init.status === 200 && init.data?.result?.serverInfo?.name === 'fnbox' && init.data?.result?.protocolVersion === '2025-06-18' ? ok : bad)('initialize 握手 + 协议版本', JSON.stringify(init.data).slice(0, 120));
  const tools = await call('POST', '/api/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/list' }, H);
  const names = (tools.data?.result?.tools || []).map((t) => t.name);
  (tools.status === 200 && names.length === 8 ? ok : bad)('tools/list 8 只读工具', 'n=' + names.length);
  (names.includes('fnbox_capabilities') && !names.some((n) => /delete|apply|remove|prune|write/i.test(n)) ? ok : bad)('工具集只读，无写操作名', names.join(','));
  const callArgs = {
    fnbox_capabilities: {},
    fnbox_nav: { role: 'admin' },
    fnbox_docker_list: { all: true },
    fnbox_jobs_list: { limit: 5 },
    fnbox_audit_list: { limit: 5 },
    fnbox_compat: {},
    fnbox_media_ecosystem: {},
    fnbox_procedure_list: {},
  };
  for (const [i, name] of names.entries()) {
    const r = await call('POST', '/api/mcp', { jsonrpc: '2.0', id: 10 + i, method: 'tools/call', params: { name, arguments: callArgs[name] || {} } }, H);
    const body = r.data?.result?.content?.[0]?.text;
    (r.status === 200 && r.data?.result?.isError === false && typeof body === 'string' ? ok : bad)(`调用 ${name}`, r.status + ' ' + String(body || '').slice(0, 80));
  }
  const badTool = await call('POST', '/api/mcp', { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'fnbox_docker_remove', arguments: {} } }, H);
  (badTool.status === 404 && badTool.data?.error?.message?.includes('未知 MCP 工具') ? ok : bad)('未知写工具被拒绝', JSON.stringify(badTool.data).slice(0, 100));
  const off = await call('POST', '/api/mcp/config', { enabled: false }, H);
  (off.status === 200 && off.data?.enabled === false ? ok : bad)('关闭 MCP', JSON.stringify(off.data).slice(0, 100));
  const audit = await call('GET', '/api/audit?limit=50', null, H);
  const mcpAudits = (audit.data?.data?.list || []).filter((x) => x.action === 'MCP 只读调用');
  const auditedTools = new Set(mcpAudits.map((x) => x.target));
  (names.every((n) => auditedTools.has(n)) ? ok : bad)('8 只读工具全部写审计', [...auditedTools].join(','));
  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  child.kill('SIGTERM');
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); try { child?.kill('SIGTERM'); } catch {} process.exit(1); });
