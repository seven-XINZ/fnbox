#!/usr/bin/env node
/** Guard 私有面契约：文件真实结构、改名/损坏 fixture、RPC 空名单交叉判定。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-guard-'));
const file = path.join(tmp, 'ban_list.conf');
fs.writeFileSync(file, JSON.stringify({ ipv4: { '1.2.3.4': { banBegin: 1, banEnd: 0 }, '5.6.7.8': { banBegin: 2, banEnd: 0 } } }));
process.env.FNBOX_GUARD_FILE = file;
process.env.FNBOX_GUARD_SOCKET = path.join(tmp, 'trim_ipblocker.sock');
fs.writeFileSync(process.env.FNBOX_GUARD_SOCKET, '');

const { fileProbe, status, probe } = await import('../server/lib/guard.js');
let pass = 0, fail = 0;
const ok = (m, x = '') => { pass++; console.log(`  ✓ ${m}${x ? '  ' + x : ''}`); };
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  ' + x : ''}`); };
const ctx = (over = {}) => ({ fnos: { withClient: async (fn) => fn({ call: async (cmd) => over[cmd] !== undefined ? over[cmd] : (String(cmd).includes('Allow') ? [] : []) }) } });

const f = fileProbe();
(f.ok && f.deny === 2 ? ok : bad)('真实 JSON 结构可解析', `deny=${f.deny}`);
const p = probe();
(p.ok && p.status === 'ok' && p.socket === true ? ok : bad)('能力探测 ok + socket', `${p.status}/${p.socket}`);

const empty = await status(ctx({ 'appcgi.ipblocker.queryAutoBlockRule': { enable: true } }));
(empty.status === 'degraded' && empty.code === 'GUARD_RPC_EMPTY' && empty.deny === 0 && empty.fixHint ? ok : bad)('RPC 空名单 + 文件有记录 → degraded', `${empty.status}/${empty.code}`);

fs.writeFileSync(file, '{"ipv4": []}');
const invalid = await status(ctx({ 'appcgi.ipblocker.queryAutoBlockRule': { enable: true } }));
// 数组是合法 JSON 但不是对象，应显式 schema degraded。
(invalid.status === 'degraded' && invalid.code === 'GUARD_FILE_SCHEMA' ? ok : bad)('结构漂移 → GUARD_FILE_SCHEMA', `${invalid.status}/${invalid.code}`);

fs.renameSync(file, file + '.renamed');
const missing = await status(ctx({ 'appcgi.ipblocker.queryAutoBlockRule': { enable: true } }));
(missing.status === 'degraded' && missing.code === 'GUARD_FILE_MISSING' && missing.fixHint ? ok : bad)('文件改名 + RPC 无结果 → degraded', `${missing.status}/${missing.code}`);

console.log(`\n[accept-guard] ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
