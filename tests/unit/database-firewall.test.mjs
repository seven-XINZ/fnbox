import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDatabaseCommand, detectDatabaseWrite } from '../../app/server/dist/domain/databases.js';
import {
  buildAddCommand,
  buildDeleteCommand,
  parseFirewalld,
  parseIptables,
  parseNft,
  parseUfw
} from '../../app/server/dist/domain/firewall.js';

const mysql = {
  id: 'c1', name: 'mysql', image: 'mysql:8.0', engine: 'mysql', version: '8.0',
  state: 'running', status: 'Up', running: true, ports: [], envKeys: [],
  credentials: { user: 'root', database: 'app', hasPassword: true }, labels: {}
};

test('数据库查询命令按引擎构造并识别写操作', () => {
  const read = buildDatabaseCommand(mysql, 'SHOW DATABASES;');
  assert.equal(read.write, false);
  assert.match(read.cmd[2], /mysql -uroot/);
  assert.match(read.cmd[2], /SHOW DATABASES/);

  const write = buildDatabaseCommand(mysql, "UPDATE users SET name='x' WHERE id=1;");
  assert.equal(write.write, true);
  assert.match(write.cmd[2], /UPDATE users/);

  const redisInstance = { ...mysql, engine: 'redis', credentials: { hasPassword: false } };
  const redis = buildDatabaseCommand(redisInstance, 'INFO keyspace');
  assert.equal(redis.write, false);
  assert.equal(redis.cmd[0], '/bin/sh');
  assert.equal(redis.cmd[1], '-c');
  assert.match(redis.cmd[2], /redis-cli/);
  assert.match(redis.cmd[2], /"\$1"/);
  assert.equal(redis.cmd[3], 'fnbox-db');
  assert.equal(redis.cmd[4], 'INFO keyspace');

  const redisWrite = buildDatabaseCommand(redisInstance, 'SET cache:demo "value with spaces"');
  assert.equal(redisWrite.write, true);
  assert.equal(redisWrite.cmd[4], 'SET cache:demo "value with spaces"');
  assert.match(redisWrite.cmd[2], /"\$1"/);
  assert.equal(detectDatabaseWrite('redis', 'CONFIG SET maxmemory 1gb'), true);
  assert.equal(detectDatabaseWrite('redis', 'INFO keyspace'), false);

  const mongoInstance = { ...mysql, engine: 'mongodb', credentials: { user: 'root', database: 'admin', hasPassword: true } };
  const mongo = buildDatabaseCommand(mongoInstance, 'db.adminCommand({ listDatabases: 1 })');
  assert.equal(mongo.write, false);
  assert.match(mongo.cmd[2], /mongosh/);
  assert.match(mongo.cmd[2], /"\$1"/);
  assert.equal(mongo.cmd[4], 'db.adminCommand({ listDatabases: 1 })');

  const mongoWrite = buildDatabaseCommand(mongoInstance, 'db.users.insertOne({ name: "demo" })');
  assert.equal(mongoWrite.write, true);
  assert.equal(mongoWrite.cmd[4], 'db.users.insertOne({ name: "demo" })');
  assert.equal(detectDatabaseWrite('mongodb', 'db.users.deleteMany({})'), true);
  assert.equal(detectDatabaseWrite('mongodb', 'db.adminCommand({ listDatabases: 1 })'), false);
});

test('防火墙规则解析覆盖 UFW、iptables、nftables 与 firewalld', () => {
  const ufw = parseUfw('22/tcp ALLOW IN Anywhere\n80/tcp ALLOW IN Anywhere (v6)');
  assert.equal(ufw.length, 2);
  assert.equal(ufw[0].backend, 'ufw');
  assert.equal(ufw[0].port, '22');
  assert.equal(ufw[0].action, 'allow');

  const iptables = parseIptables('-A INPUT -p tcp --dport 443 -j ACCEPT\n-A INPUT -s 10.0.0.0/8 -p tcp --dport 22 -j DROP');
  assert.equal(iptables.length, 2);
  assert.equal(iptables[1].source, '10.0.0.0/8');
  assert.equal(iptables[1].action, 'deny');

  const nft = parseNft('table inet fnbox {\n chain input {\n  tcp dport 80 accept # handle 12\n }\n}');
  assert.equal(nft.length, 1);
  assert.equal(nft[0].id, 'nft-12');
  assert.equal(nft[0].port, '80');

  const firewalld = parseFirewalld('ports: 80/tcp 443/tcp\nsources: 192.168.3.0/24');
  assert.equal(firewalld.length, 3);
  assert.equal(firewalld[0].port, '80');
  assert.equal(firewalld[2].source, '192.168.3.0/24');
});

test('防火墙新增命令包含后端差异与 SSH 防锁死', () => {
  assert.match(buildAddCommand({ hostId: 'h1', backend: 'ufw', action: 'allow', port: 80, protocol: 'tcp' }), /ufw allow 80\/tcp/);
  assert.match(buildAddCommand({ hostId: 'h1', backend: 'iptables', action: 'allow', port: 443, protocol: 'tcp' }), /iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT/);
  assert.match(buildAddCommand({ hostId: 'h1', backend: 'nft', action: 'deny', port: 8080, protocol: 'udp', source: '192.168.1.0/24' }), /ip saddr/);
  assert.match(buildAddCommand({ hostId: 'h1', backend: 'firewalld', action: 'allow', port: 443, protocol: 'tcp' }), /firewall-cmd --permanent --add-port=443\/tcp/);
  assert.throws(() => buildAddCommand({ hostId: 'h1', backend: 'ufw', action: 'deny', port: 22, protocol: 'tcp' }), /断开 SSH/);
});

test('防火墙删除命令按规则标识生成', () => {
  assert.match(buildDeleteCommand({ hostId: 'h1', backend: 'ufw', ruleId: '3' }), /ufw --force delete 3/);
  assert.match(buildDeleteCommand({ hostId: 'h1', backend: 'nft', ruleId: 'nft-18' }), /handle 18/);
  assert.match(buildDeleteCommand({ hostId: 'h1', backend: 'iptables', spec: '-p tcp --dport 80 -j ACCEPT' }), /iptables -D INPUT -p tcp --dport 80 -j ACCEPT/);
  assert.match(buildDeleteCommand({ hostId: 'h1', backend: 'firewalld', action: 'allow', port: 443, protocol: 'tcp' }), /remove-port=443\/tcp/);
});
