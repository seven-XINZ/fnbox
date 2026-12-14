import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const CMD_DIR = path.join(ROOT, 'cmd');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function runCmd(script, args = [], env = {}) {
  return spawnSync('/bin/bash', [path.join(CMD_DIR, script), ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
}

test('飞牛生命周期脚本显式定位官方 Node.js 并使用网关 socket', () => {
  const common = read('cmd/common.sh');
  const main = read('cmd/main');
  const manifest = read('manifest');
  const ui = JSON.parse(read('app/ui/config'));
  const privilege = JSON.parse(read('config/privilege'));

  assert.match(common, /\/var\/apps\/nodejs_v22\/target\/bin\/node/);
  assert.match(common, /\/vol\*\/@appcenter\/nodejs_v22\/target\/bin\/node/);
  assert.match(common, /resolve_node_bin/);
  assert.match(common, /export NODE_BIN/);
  assert.match(common, /gateway_health_once/);
  assert.match(common, /\/app\/fnbox\/api\/health/);

  assert.match(main, /require_node/);
  assert.match(main, /export FNBOX_SOCKETS="\$APP_DIR\/app\.sock:\$DATA_DIR\/app\.sock"/);
  assert.match(main, /gateway_health_once "\$APP_DIR\/app\.sock"/);
  assert.match(main, /30 秒内通过统一网关健康检查/);

  assert.match(manifest, /^install_dep_apps\s*=\s*nodejs_v22$/m);
  assert.match(manifest, /^micro_app\s*=\s*true$/m);
  assert.match(manifest, /^checkport\s*=\s*false$/m);
  assert.equal(privilege.defaults['run-as'], 'package');
  assert.equal(ui['.url']['fnbox.main'].gatewayPrefix, '/app/fnbox');
  assert.equal(ui['.url']['fnbox.main'].gatewaySocket, 'app.sock');
  assert.equal(ui['.url']['fnbox.main'].allUsers, false);
  assert.equal(ui['.url']['fnbox.main'].control.accessPerm, 'readonly');

  for (const script of ['install_init', 'upgrade_init', 'upgrade_callback', 'config_callback']) {
    const source = read(`cmd/${script}`);
    assert.match(source, /require_node/);
    assert.match(source, /"\$NODE_BIN" -e/);
    assert.doesNotMatch(source, /(^|[^_A-Za-z])node -e/);
  }

  for (const script of fs.readdirSync(CMD_DIR)) {
    if (!fs.statSync(path.join(CMD_DIR, script)).isFile()) continue;
    const result = spawnSync('/bin/bash', ['-n', path.join(CMD_DIR, script)], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${script} 语法错误：${result.stderr}`);
  }
});

test('全新安装向导、启动健康检查、状态与停止闭环可在隔离目录执行', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-lifecycle-'));
  const appDest = path.join(tmp, 'app');
  const dataDir = path.join(tmp, 'var');
  const etcDir = path.join(tmp, 'etc');
  const logFile = path.join(tmp, 'lifecycle-error.log');
  fs.mkdirSync(path.join(appDest, 'server', 'dist'), { recursive: true });

  const fakeServer = `
const http = require('http');
const fs = require('fs');
const path = require('path');
const sockets = (process.env.FNBOX_SOCKETS || '').split(':').filter(Boolean);
for (const socketPath of sockets) {
  fs.mkdirSync(path.dirname(socketPath), { recursive: true });
  http.createServer((req, res) => {
    if (req.url.startsWith('/app/fnbox/api/health')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, version: 'test' }));
    } else {
      res.writeHead(404);
      res.end();
    }
  }).listen(socketPath);
}
setInterval(() => {}, 1000);
`;
  fs.writeFileSync(path.join(appDest, 'server', 'dist', 'index.js'), fakeServer);

  const env = {
    TRIM_APPDEST: appDest,
    TRIM_PKGVAR: dataDir,
    TRIM_PKGETC: etcDir,
    TRIM_TEMP_LOGFILE: logFile,
    FNBOX_NODE_BIN: process.execPath,
    FNBOX_ACCESS_MODE: 'gateway',
  };

  try {
    const install = runCmd('install_init', [], {
      ...env,
      wizard_admin_password: 'test-pass-123',
      wizard_access_mode: 'gateway',
      wizard_service_port: '8621',
      wizard_ai_enabled: 'false',
    });
    assert.equal(install.status, 0, install.stderr || install.stdout);
    const settings = JSON.parse(fs.readFileSync(path.join(etcDir, 'settings.json'), 'utf8'));
    assert.equal(settings.accessMode, 'gateway');
    assert.equal(settings.port, 8621);
    assert.ok(settings.adminPasswordHash);

    const start = runCmd('main', ['start'], env);
    assert.equal(start.status, 0, `${start.stderr}\n${start.stdout}`);
    const pidFile = path.join(dataDir, 'app.pid');
    assert.ok(fs.existsSync(pidFile));
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    assert.ok(Number.isInteger(pid) && pid > 0);

    const status = runCmd('status', [], env);
    assert.equal(status.status, 0, status.stderr);

    const stop = runCmd('main', ['stop'], env);
    assert.equal(stop.status, 0, stop.stderr);
    assert.equal(fs.existsSync(pidFile), false);
  } finally {
    runCmd('main', ['stop'], env);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
