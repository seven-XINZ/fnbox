import test from 'node:test';
import assert from 'node:assert/strict';
import { githubApps } from '../../app/server/dist/domain/appstore.js';

function mockFetch(repo, releases) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes(`/repos/${repo}/releases`)) {
      return new Response(JSON.stringify(releases), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes(`/repos/${repo}`)) {
      return new Response(JSON.stringify({ name: repo.split('/')[1] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return () => { globalThis.fetch = original; };
}

test('GitHub 一仓库多应用：按 fpk 拆分并按应用聚合版本', async () => {
  const repo = 'fixture/multi-app';
  const releases = [
    {
      tag_name: 'v2.0.0', name: '2.0.0', published_at: '2026-12-09T00:00:00Z', body: 'two apps',
      assets: [
        { name: 'alpha_2.0.0_x86_signed.fpk', browser_download_url: 'https://github.com/fixture/multi-app/releases/download/v2.0.0/alpha_2.0.0_x86_signed.fpk', size: 10 },
        { name: 'alpha_2.0.0_arm_signed.fpk', browser_download_url: 'https://github.com/fixture/multi-app/releases/download/v2.0.0/alpha_2.0.0_arm_signed.fpk', size: 11 },
        { name: 'beta_2.0.0_x86.fpk', browser_download_url: 'https://github.com/fixture/multi-app/releases/download/v2.0.0/beta_2.0.0_x86.fpk', size: 12 },
        { name: 'beta_2.0.0_arm.fpk', browser_download_url: 'https://github.com/fixture/multi-app/releases/download/v2.0.0/beta_2.0.0_arm.fpk', size: 13 },
      ],
    },
    {
      tag_name: 'v1.0.0', name: '1.0.0', published_at: '2026-11-01T00:00:00Z', body: 'old',
      assets: [
        { name: 'alpha_1.0.0_x86.fpk', browser_download_url: 'https://github.com/fixture/multi-app/releases/download/v1.0.0/alpha_1.0.0_x86.fpk', size: 20 },
        { name: 'beta_1.0.0_x86.fpk', browser_download_url: 'https://github.com/fixture/multi-app/releases/download/v1.0.0/beta_1.0.0_x86.fpk', size: 21 },
      ],
    },
  ];
  const restore = mockFetch(repo, releases);
  try {
    const apps = await githubApps({ id: 'src1', repo, createdAt: '' }, true);
    assert.equal(apps.length, 2);
    const alpha = apps.find((a) => a.name === 'alpha');
    const beta = apps.find((a) => a.name === 'beta');
    assert.ok(alpha); assert.ok(beta);
    assert.equal(alpha.version, '2.0.0');
    assert.equal(alpha.releaseCount, 2);
    assert.equal(beta.releaseCount, 2);
    assert.deepEqual(alpha.releases.map((r) => r.version), ['2.0.0', '1.0.0']);
    assert.deepEqual(beta.releases.map((r) => r.version), ['2.0.0', '1.0.0']);
  } finally { restore(); }
});

test('GitHub 单应用多版本：x86/arm 资产合并，一个版本只留一个包', async () => {
  const repo = 'fixture/single-app';
  const releases = [
    {
      tag_name: 'v3.0.0', published_at: '2026-12-09T00:00:00Z',
      assets: [
        { name: 'solo_3.0.0_x86_signed.fpk', browser_download_url: 'https://github.com/fixture/single-app/releases/download/v3.0.0/solo_3.0.0_x86_signed.fpk', size: 30 },
        { name: 'solo_3.0.0_arm_signed.fpk', browser_download_url: 'https://github.com/fixture/single-app/releases/download/v3.0.0/solo_3.0.0_arm_signed.fpk', size: 31 },
      ],
    },
    {
      tag_name: 'v2.0.0', published_at: '2026-11-01T00:00:00Z',
      assets: [
        { name: 'solo_2.0.0_x86.fpk', browser_download_url: 'https://github.com/fixture/single-app/releases/download/v2.0.0/solo_2.0.0_x86.fpk', size: 32 },
      ],
    },
  ];
  const restore = mockFetch(repo, releases);
  try {
    const apps = await githubApps({ id: 'src2', repo, createdAt: '' }, true);
    assert.equal(apps.length, 1);
    assert.equal(apps[0].name, 'single-app');
    assert.equal(apps[0].releaseCount, 2);
    assert.equal(apps[0].releases.length, 2);
    assert.equal(apps[0].releases[0].version, '3.0.0');
    assert.equal(apps[0].releases[1].version, '2.0.0');
  } finally { restore(); }
});
