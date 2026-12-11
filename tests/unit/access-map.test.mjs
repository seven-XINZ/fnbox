import test from 'node:test';
import assert from 'node:assert/strict';
import { extractIps, parsePrivilegedHostLogOutput, selectHostLogCoverage } from '../../app/server/dist/domain/access-map.js';

test('访问地图从日志文本提取并去重 IPv4/IPv6', () => {
  const ips = extractIps('src=192.168.3.10 dst=10.0.0.8 2001:db8::1 192.168.3.10 not-an-ip');
  assert.deepEqual(ips, ['192.168.3.10', '10.0.0.8', '2001:db8::1']);
});

test('访问地图提取器忽略空文本和非 IP 令牌', () => {
  assert.deepEqual(extractIps(''), []);
  assert.deepEqual(extractIps('user seven login from localhost'), []);
});

test('宿主日志来源优先使用特权 SSH，避免重复展示未覆盖卡片', () => {
  const local = { source: 'host-log', label: '宿主访问日志', ok: false, detail: 'EACCES' };
  const privileged = { source: 'host-log-priv', label: '宿主访问日志（特权 SSH）', ok: true, detail: '已覆盖' };
  assert.equal(selectHostLogCoverage(local, privileged).source, 'host-log-priv');
  assert.equal(selectHostLogCoverage(local, { ...privileged, ok: false }).source, 'host-log');
});

test('特权 SSH 宿主日志按 base64 文件块分段并提取 IP', () => {
  const authText = 'Accepted publickey for seven from 198.51.100.20 port 51000 ssh2';
  const nginxText = '203.0.113.7 - - [11/Dec/2026:12:00:00 +0800] "GET /" 200 12';
  const output = [
    'preamble',
    'FNBOXFILEBEGIN /var/log/auth.log',
    Buffer.from(authText, 'utf8').toString('base64'),
    'FNBOXFILEEND',
    'FNBOXFILEBEGIN /var/log/nginx/access.log',
    Buffer.from(nginxText, 'utf8').toString('base64'),
    'FNBOXFILEEND',
    'FNBOXFILEBEGIN %s',
    'printf command text with spaces and $f',
    'FNBOXFILEEND'
  ].join('\n');
  const files = parsePrivilegedHostLogOutput(output);
  assert.equal(files.length, 2);
  assert.equal(files[0].path, '/var/log/auth.log');
  assert.equal(files[0].label, '系统登录');
  assert.deepEqual(files[0].ips, ['198.51.100.20']);
  assert.equal(files[1].path, '/var/log/nginx/access.log');
  assert.equal(files[1].label, 'Nginx 访问');
  assert.deepEqual(files[1].ips, ['203.0.113.7']);
});
