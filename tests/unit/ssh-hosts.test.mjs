import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('SSH 主机凭据加密存储、校验与更新删除', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-ssh-test-'));
  process.env.TRIM_PKGVAR = dir;
  const ssh = await import('../../app/server/dist/domain/ssh-hosts.js');

  const created = ssh.createSshHost({
    name: '飞牛 NAS',
    host: '192.168.3.20',
    port: 22,
    username: 'root',
    authType: 'password',
    password: 'super-secret'
  }, 'tester');

  assert.equal(created.host, '192.168.3.20');
  assert.equal(created.username, 'root');
  assert.equal(created.hasPassword, true);
  assert.equal('password' in created, false);

  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'ssh-hosts.json'), 'utf8'));
  assert.match(raw[0].passwordSealed, /^v1:/);
  assert.doesNotMatch(JSON.stringify(raw), /super-secret/);

  assert.throws(() => ssh.createSshHost({
    name: 'bad', host: 'not an address', port: 22, username: 'root', authType: 'password', password: 'x'
  }, 'tester'), /SSH 地址/);
  assert.throws(() => ssh.createSshHost({
    name: 'bad', host: '127.0.0.1', port: 99999, username: 'root', authType: 'password', password: 'x'
  }, 'tester'), /端口/);

  const updated = ssh.updateSshHost(created.id, { name: 'NAS 内网' }, 'tester');
  assert.equal(updated.name, 'NAS 内网');
  assert.equal(updated.hasPassword, true);

  ssh.deleteSshHost(created.id, 'tester');
  assert.deepEqual(ssh.listSshHosts(), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('SSH 认证失败给出可执行诊断和测试入口', async () => {
  const diagnostics = await import('../../app/server/dist/domain/ssh-diagnostics.js');
  const passwordOnly = diagnostics.describeSshError(
    { message: 'All configured authentication methods failed', level: 'client-authentication' },
    { authType: 'password', host: '192.168.3.20', port: 22, username: 'seven' },
    ['publickey']
  );
  assert.match(passwordOnly.message, /未开放密码登录/);
  assert.match(passwordOnly.hint, /私钥认证/);

  const keyAuth = diagnostics.describeSshError(
    { message: 'All configured authentication methods failed', level: 'client-authentication' },
    { authType: 'privateKey', host: 'nas', port: 22, username: 'seven' },
    ['publickey']
  );
  assert.match(keyAuth.hint, /authorized_keys/);

  const rootDenied = diagnostics.describeSshError(
    { message: 'All configured authentication methods failed', level: 'client-authentication' },
    { authType: 'privateKey', host: 'nas', port: 22, username: 'root' },
    ['publickey']
  );
  assert.match(rootDenied.hint, /PermitRootLogin/);

  const refused = diagnostics.describeSshError(
    { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:22' },
    { authType: 'password', host: '127.0.0.1', port: 22, username: 'root' }
  );
  assert.match(refused.hint, /SSH 服务已启动/);

  const root = path.join(process.cwd());
  const server = fs.readFileSync(path.join(root, 'src/server.ts'), 'utf8');
  assert.ok(server.includes("path: '/api/v1/ssh/hosts/:id/test'"));
  assert.ok(server.includes("path: '/api/v1/ssh/hosts/:id'"));
  assert.match(server, /testSshHost/);
  const terminal = fs.readFileSync(path.join(root, 'web/src/pages/TerminalPage.vue'), 'utf8');
  assert.match(terminal, /testHost/);
  assert.match(terminal, /测试连接/);
});
