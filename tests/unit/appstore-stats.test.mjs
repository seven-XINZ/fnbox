import test from 'node:test';
import assert from 'node:assert/strict';

const { buildAppStoreStats } = await import('../../app/server/dist/domain/appstore.js');

test('应用商店统计按物理应用去重已安装与可更新数量', () => {
  const all = [
    { appName: 'picoclaw', installed: true, canUpgrade: false },
    { appName: 'demo', installed: false, canUpgrade: true },
  ];
  const github = [{ appName: 'github-app' }];
  const fnpackApps = [
    { upstreamAppName: 'picoclaw', installed: true, canUpgrade: false },
    { upstreamAppName: 'demo', installed: false, canUpgrade: true },
    { upstreamAppName: 'other', installed: true, canUpgrade: false },
    { upstreamAppName: 'other', installed: true, canUpgrade: false },
  ];

  const stats = buildAppStoreStats(all, github, fnpackApps, 2);

  assert.deepEqual(stats, {
    total: 7,
    installed: 2,
    updatable: 1,
    github: 1,
    githubReleases: 2,
    fnpack: 4,
  });
});
