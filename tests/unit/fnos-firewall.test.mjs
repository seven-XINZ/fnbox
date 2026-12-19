import test from 'node:test';
import assert from 'node:assert/strict';
import { validateIpList, addFnosDenyIps, addFnosAllowIps, deleteFnosDenyIps, deleteFnosAllowIps, saveFnosAutoBlockRule, setFnosFirewallEnabled, addFnosFirewallRule, buildFnosSshProbeScript, parseFnosSshProbeOutput, buildFnosIpBlockerSshWriteCommand, buildFnosFirewallSshWriteCommand } from '../../app/server/dist/domain/fnos-firewall.js';
import { buildPrivilegedCommand } from '../../app/server/dist/domain/ssh-exec.js';

test('黑名单批量 IP 校验支持 IPv4/IPv6/CIDR 并去重', () => {
  const ips = validateIpList(['192.168.3.10', '2001:db8::1', '10.0.0.0/24', '192.168.3.10']);
  assert.deepEqual(ips, ['192.168.3.10', '2001:db8::1', '10.0.0.0/24']);
});

test('黑名单批量 IP 校验拒绝空数组、非法地址和超量输入', () => {
  assert.throws(() => validateIpList([]), /至少选择一个/);
  assert.throws(() => validateIpList(['not-an-ip']), /IP 或 CIDR 不合法/);
  assert.throws(() => validateIpList(['192.168.3.0/33']), /CIDR 前缀/);
  assert.throws(() => validateIpList(Array.from({ length: 501 }, (_, i) => `10.0.0.${i % 250}`)), /500/);
});

test('飞牛封禁时长使用官方 0-4 枚举而不是秒数', async () => {
  await assert.rejects(() => addFnosDenyIps('uid', ['203.0.113.10'], 86400, 'tester'), /0\/1\/2\/3\/4/);
  await assert.rejects(() => saveFnosAutoBlockRule('uid', { banPeriod: 99 }, 'tester'), /0\/1\/2\/3\/4/);
});

test('自动封禁统计分钟和失败次数限制在官方 1-99', async () => {
  await assert.rejects(() => saveFnosAutoBlockRule('uid', { time: 100 }, 'tester'), /1-99/);
  await assert.rejects(() => saveFnosAutoBlockRule('uid', { failedCount: 0 }, 'tester'), /1-99/);
});

test('D3.13-03 飞牛防火墙与 IP 封禁写操作缺少 APPLY 时在外部调用前拒绝', async () => {
  const precondition = (error) => error?.code === 'FNBOX_PRECONDITION';
  await assert.rejects(() => deleteFnosDenyIps('uid', ['203.0.113.10'], 'tester'), precondition);
  await assert.rejects(() => deleteFnosAllowIps('uid', ['203.0.113.10'], 'tester'), precondition);
  await assert.rejects(() => addFnosDenyIps('uid', ['203.0.113.10'], 1, 'tester'), precondition);
  await assert.rejects(() => addFnosAllowIps('uid', ['203.0.113.10'], 'tester'), precondition);
  await assert.rejects(() => saveFnosAutoBlockRule('uid', { enable: true }, 'tester'), precondition);
  await assert.rejects(() => setFnosFirewallEnabled('uid', true, 'tester'), precondition);
  await assert.rejects(() => addFnosFirewallRule('uid', { direction: 1, protocol: 1, action: true }, 'tester'), precondition);
});

test('特权 SSH 探测脚本只做固定只读检查并可解析分段', () => {
  const script = buildFnosSshProbeScript();
  assert.match(script, /\/run\/trim_app_cgi\/security/);
  assert.match(script, /\/run\/trim_app_cgi\/ipblocker/);
  assert.match(script, /curl -sS -m 3/);
  assert.doesNotMatch(script, /DELETE|POST|rm -rf|systemctl restart/);
  const output = '@@META@@\nuid=0\n@@SOCKETS@@\nsocket\n@@END@@\n';
  const sections = parseFnosSshProbeOutput(output);
  assert.equal(sections.meta, 'uid=0');
  assert.equal(sections.sockets, 'socket');
});

test('SSH 特权命令按 root 直连、sudo 密码和免密 sudo 构造', () => {
  const root = buildPrivilegedCommand({ username: 'root', privilegeMode: 'direct' }, 'id');
  assert.equal(root.command, 'id');
  assert.equal(root.stdin, undefined);

  const passwordSudo = buildPrivilegedCommand({ username: 'seven', privilegeMode: 'sudo', sudoPassword: 'secret' }, 'cat /etc/fw.conf');
  assert.match(passwordSudo.command, /^sudo -S -p '' bash -c '/);
  assert.equal(passwordSudo.stdin, 'secret\n');

  const nopassSudo = buildPrivilegedCommand({ username: 'seven', privilegeMode: 'sudo' }, 'id');
  assert.match(nopassSudo.command, /^sudo -n -p '' bash -c '/);
  assert.equal(nopassSudo.stdin, undefined);
});

test('IP 防护特权写命令使用 base64 脚本、备份、原子写和服务回读', () => {
  const command = buildFnosIpBlockerSshWriteCommand('deleteDeny', { ips: ['203.0.113.10'] });
  assert.match(command, /echo [A-Za-z0-9+/=]+ \| base64 -d \| node - [A-Za-z0-9+/=]+/);
  const scriptB64 = command.split(' ')[1];
  const script = Buffer.from(scriptB64, 'base64').toString('utf8');
  assert.match(script, /firewall-backups\/ipblocker/);
  assert.match(script, /systemctl', \['restart', 'ipblocker\.service'\]/);
  assert.match(script, /fs\.renameSync/);
  assert.match(script, /delete ban\[family\]\[ip\]/);
});

test('原生防火墙特权写命令保留 fw.conf 权限、备份并重启 security_service', () => {
  const command = buildFnosFirewallSshWriteCommand([{ profile: 'default', enable: true, rules: [] }]);
  assert.match(command, /echo [A-Za-z0-9+/=]+ \| base64 -d \| node - [A-Za-z0-9+/=]+/);
  const script = Buffer.from(command.split(' ')[1], 'base64').toString('utf8');
  assert.match(script, /\/usr\/trim\/etc\/fw\.conf/);
  assert.match(script, /firewall-backups\/fnos-firewall/);
  assert.match(script, /systemctl', \['restart', 'security_service\.service'\]/);
  assert.match(script, /fs\.chmodSync\(tmp, stat\.mode/);
  assert.match(script, /fs\.renameSync/);
});
