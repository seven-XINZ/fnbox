import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-restic-unit-'));
process.env.TRIM_PKGVAR = tmp;
process.env.FNBOX_DEV_IDENTITY = '0';
const mod = await import('../../app/server/dist/domain/restic-backup.js');
const {
  __setResticRunnerForTest,
  __resetResticRuntimeCacheForTest,
  createResticRepo,
  listResticRepos,
  createResticJob,
  dryRunResticBackup,
  runResticBackup,
  listResticSnapshots,
  deleteResticSnapshot,
  restoreResticSnapshot,
  unlockResticRepo,
  detectBackrest,
  validateHostPath,
} = mod;

const sourceRoot = path.join(tmp, 'source-data');
fs.mkdirSync(path.join(sourceRoot, 'sub'), { recursive: true });
fs.writeFileSync(path.join(sourceRoot, 'a.txt'), 'hello restic\n');
fs.writeFileSync(path.join(sourceRoot, 'sub', 'b.txt'), 'second file\n');
const repoRoot = path.join(tmp, 'restic-repo');
const restoreRoot = path.join(tmp, 'restore-root');
fs.mkdirSync(restoreRoot, { recursive: true });

const calls = [];
let deletedSnapshot = false;
let lockBlocked = false;

const RESTIC_ACTIONS = new Set(['init', 'snapshots', 'stats', 'backup', 'forget', 'unlock', 'ls', 'restore']);

function parseResticArgs(args) {
  const imageIndex = args.indexOf('restic/restic:0.18.1');
  return imageIndex >= 0 ? args.slice(imageIndex + 1) : [];
}

function resticAction(resticArgs) {
  return resticArgs.find((arg) => RESTIC_ACTIONS.has(arg)) ?? '';
}

function fakeRunner(command, args) {
  calls.push({ command, args: [...args] });
  if (command === 'docker' && args[0] === 'info') {
    return Promise.resolve({ code: 0, stdout: '27.0.0\n', stderr: '', durationMs: 1 });
  }
  if (command === 'pgrep') {
    return Promise.resolve({ code: 0, stdout: `12345 backrest --config ${process.env.FNBOX_BACKREST_CONFIG ?? ''}\n`, stderr: '', durationMs: 1 });
  }
  if (command !== 'docker' || args[0] !== 'run') {
    return Promise.resolve({ code: 0, stdout: '', stderr: '', durationMs: 1 });
  }
  const resticArgs = parseResticArgs(args);
  const action = resticAction(resticArgs);
  if (action === 'init') {
    return Promise.resolve({ code: 0, stdout: JSON.stringify({ message_type: 'initialized' }), stderr: '', durationMs: 2 });
  }
  if (action === 'snapshots') {
    if (deletedSnapshot) return Promise.resolve({ code: 0, stdout: '[]', stderr: '', durationMs: 2 });
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify([{
        id: 'abc123def456789', short_id: 'abc123de', time: '2026-12-12T01:00:00Z',
        hostname: 'fnbox-test', paths: [sourceRoot], tags: ['fnbox', 'job:test'],
      }]),
      stderr: '', durationMs: 2,
    });
  }
  if (action === 'stats') {
    return Promise.resolve({ code: 0, stdout: JSON.stringify({ total_size: 1234, total_file_count: 2 }), stderr: '', durationMs: 2 });
  }
  if (action === 'backup') {
    if (lockBlocked) return Promise.resolve({ code: 1, stdout: '', stderr: 'repository is already locked', durationMs: 1 });
    const dry = resticArgs.includes('--dry-run');
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify({
        message_type: 'summary',
        snapshot_id: dry ? undefined : 'abc123def456789',
        short_id: dry ? undefined : 'abc123de',
        files_new: 2,
        files_changed: 0,
        total_bytes_processed: 1234,
      }),
      stderr: '', durationMs: 3,
    });
  }
  if (action === 'forget') {
    if (resticArgs.includes('abc123def456789') && resticArgs.includes('--prune')) deletedSnapshot = true;
    return Promise.resolve({ code: 0, stdout: JSON.stringify({ message_type: 'status' }), stderr: '', durationMs: 2 });
  }
  if (action === 'unlock') {
    lockBlocked = false;
    return Promise.resolve({ code: 0, stdout: 'successfully removed locks', stderr: '', durationMs: 2 });
  }
  if (action === 'ls') {
    return Promise.resolve({
      code: 0,
      stdout: [
        JSON.stringify({ name: 'a.txt', path: `${sourceRoot}/a.txt`, type: 'file', size: 13, mtime: '2026-12-12T01:00:00Z' }),
        JSON.stringify({ name: 'b.txt', path: `${sourceRoot}/sub/b.txt`, type: 'file', size: 12, mtime: '2026-12-12T01:00:00Z' }),
      ].join('\n'),
      stderr: '', durationMs: 2,
    });
  }
  if (action === 'restore') {
    const targetIndex = resticArgs.indexOf('--target');
    const target = targetIndex >= 0 ? resticArgs[targetIndex + 1] : restoreRoot;
    for (const arg of args) {
      if (arg.startsWith('-v ') || arg.startsWith('-v=')) continue;
    }
    const mounts = args.filter((a) => typeof a === 'string' && a.startsWith(`${sourceRoot}:`));
    for (const mount of mounts) {
      const host = mount.split(':')[0];
      const destination = path.join(target, host);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.cpSync(host, destination, { recursive: true });
    }
    return Promise.resolve({ code: 0, stdout: JSON.stringify({ message_type: 'restore' }), stderr: '', durationMs: 4 });
  }
  return Promise.resolve({ code: 0, stdout: '', stderr: '', durationMs: 1 });
}

test.beforeEach(() => {
  calls.length = 0;
  deletedSnapshot = false;
  lockBlocked = false;
  __resetResticRuntimeCacheForTest();
  __setResticRunnerForTest(fakeRunner);
});

test('非 root 本地仓库、密文密码、root 路径预演拒绝', () => {
  assert.equal(process.getuid?.(), 1234);
  assert.throws(() => validateHostPath('/root'), /root 专属路径/);
  assert.throws(() => validateHostPath('/etc'), /root 专属路径/);
  const repo = createResticRepo({
    name: '单元测试本地仓库', type: 'local', location: repoRoot, password: 'unit-test-password',
  }, 'seven');
  assert.equal(repo.hasPassword, true);
  assert.equal(repo.passwordMasked, '••••••••');
  assert.equal('passwordSealed' in repo, false);
  const stored = JSON.parse(fs.readFileSync(path.join(tmp, 'restic-repos.json'), 'utf8'));
  assert.match(stored[0].passwordSealed, /^v1:/);
  assert.ok(!JSON.stringify(stored).includes('unit-test-password'));
});

test('备份任务预演、真实备份、保留策略与快照列表', async () => {
  const repo = listResticRepos()[0];
  assert.ok(repo);
  const job = createResticJob({
    repoId: repo.id,
    name: '单元测试任务',
    paths: [sourceRoot],
    excludes: ['*.tmp'],
    keepDaily: 7,
    keepWeekly: 4,
    keepMonthly: 6,
    compression: 'max',
  }, 'seven');
  const dry = await dryRunResticBackup(job.id, 'seven');
  assert.equal(dry.fileCount, 2);
  assert.equal(dry.totalBytes, 1234);
  assert.ok(dry.command.includes('--dry-run'));
  assert.ok(dry.command.includes('--exclude'));
  const backup = await runResticBackup(job.id, 'seven');
  assert.equal(backup.shortId, 'abc123de');
  assert.equal(backup.filesNew, 2);
  assert.ok(backup.retention);
  const snapshots = await listResticSnapshots(repo.id);
  assert.equal(snapshots[0].shortId, 'abc123de');
  assert.equal(snapshots[0].files, 2);
  assert.equal(snapshots[0].size, 1234);
  const backupCall = calls.find((c) => c.args.includes('backup') && !c.args.includes('--dry-run'));
  assert.ok(backupCall);
  assert.ok(backupCall.args.includes('--compression'));
  const forgetCall = calls.find((c) => c.args.includes('forget') && c.args.includes('--keep-daily'));
  assert.ok(forgetCall);
});

test('中断锁后可清锁并重跑成功', async () => {
  const repo = listResticRepos()[0];
  const job = createResticJob({ repoId: repo.id, name: '锁恢复任务', paths: [sourceRoot] }, 'seven');
  lockBlocked = true;
  await assert.rejects(() => runResticBackup(job.id, 'seven'), /already locked/);
  const unlocked = await unlockResticRepo(repo.id, 'seven');
  assert.match(unlocked.output, /locks/);
  const rerun = await runResticBackup(job.id, 'seven');
  assert.equal(rerun.shortId, 'abc123de');
  assert.ok(calls.some((c) => c.args.includes('unlock') && c.args.includes('--remove-all')));
});

test('临时目录恢复并按 1% 抽样 SHA-256 校验', async () => {
  const repo = listResticRepos()[0];
  const result = await restoreResticSnapshot({
    repoId: repo.id,
    snapshotId: 'abc123def456789',
    mode: 'temp',
    sourcePaths: [sourceRoot],
  }, 'seven');
  assert.equal(result.fileCount, 2);
  assert.equal(result.sampled, 1);
  assert.equal(result.matched, 1);
  assert.equal(result.verified, true);
  assert.equal(result.mode, 'temp');
  assert.ok(fs.existsSync(path.join(result.restoreDir, sourceRoot.replace(/^\//, ''), 'a.txt')));
});

test('恢复原路径默认禁止，必须 RESTORE 与覆盖确认', async () => {
  const repo = listResticRepos()[0];
  await assert.rejects(() => restoreResticSnapshot({
    repoId: repo.id, snapshotId: 'abc123def456789', mode: 'original', targetPath: sourceRoot,
  }, 'seven'), /RESTORE/);
  await assert.rejects(() => restoreResticSnapshot({
    repoId: repo.id, snapshotId: 'abc123def456789', mode: 'original', targetPath: sourceRoot,
    confirm: 'RESTORE', overwriteOriginal: false,
  }, 'seven'), /覆盖/);
});

test('删除快照必须输入 DELETE，删除后列表与审计更新', async () => {
  const repo = listResticRepos()[0];
  await assert.rejects(() => deleteResticSnapshot(repo.id, 'abc123def456789', 'YES', 'seven'), /DELETE/);
  const result = await deleteResticSnapshot(repo.id, 'abc123def456789', 'DELETE', 'seven');
  assert.equal(result.deleted, 'abc123def456789');
  assert.equal(result.snapshots.length, 0);
  const auditDir = path.join(tmp, 'audit');
  const auditFiles = fs.readdirSync(auditDir);
  const auditText = auditFiles.map((f) => fs.readFileSync(path.join(auditDir, f), 'utf8')).join('\n');
  for (const action of ['restic.repo.create', 'restic.backup', 'restic.restore', 'restic.snapshot.delete', 'restic.repo.unlock']) {
    assert.ok(auditText.includes(action), `缺少审计 ${action}`);
  }
});

test('backrest 只读检测、配置脱敏与本地快照读取', async () => {
  const configPath = path.join(tmp, 'backrest-config.json');
  fs.writeFileSync(configPath, JSON.stringify({
    instanceId: 'unit',
    users: [{ name: 'admin', password: 'plain-secret-should-not-leak' }],
    repos: [{ id: 'br1', name: '本地 backrest', uri: repoRoot, password: 'unit-test-password' }],
  }));
  process.env.FNBOX_BACKREST_CONFIG = configPath;
  const status = await detectBackrest();
  assert.equal(status.running, true);
  assert.equal(status.readOnly, true);
  assert.equal(status.configPath, configPath);
  assert.ok(JSON.stringify(status.config).includes('••••••••'));
  assert.ok(!JSON.stringify(status).includes('plain-secret-should-not-leak'));
  assert.equal(status.repos[0].snapshots.length, 1);
  assert.ok(status.note.includes('不会写入'));
});
