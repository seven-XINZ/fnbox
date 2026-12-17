import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const candidateBases = [
  process.env.FNBOX_TEST_TMP,
  path.join(os.homedir(), 'Doubao/chats/90371666548994'),
  os.tmpdir(),
].filter(Boolean);
const testBase = candidateBases.find((candidate) => {
  try {
    fs.mkdirSync(candidate, { recursive: true });
    fs.accessSync(candidate, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}) ?? os.tmpdir();
const tmp = fs.mkdtempSync(path.join(testBase, 'fnbox-media-unit-'));
process.env.TRIM_PKGVAR = tmp;
process.env.FNBOX_DEV_IDENTITY = '0';
process.env.FNBOX_MEDIA_ALLOWED_ROOTS = tmp;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const mod = await import('../../app/server/dist/domain/media-library.js');
const {
  normalizeMediaPath,
  saveMediaLibraryConfig,
  getMediaLibraryConfig,
  revealMediaLibraryApiKey,
  previewMediaCompose,
  scanMediaLibrary,
  createMediaPlan,
  applyMediaPlan,
} = mod;

const downloads = path.join(tmp, 'downloads');
const library = path.join(tmp, 'library');
const composeDir = path.join(tmp, 'compose', 'fnbox-media');
fs.mkdirSync(path.join(downloads, 'movie-sub'), { recursive: true });
fs.mkdirSync(library, { recursive: true });
fs.writeFileSync(path.join(downloads, 'movie-sub', 'example.mkv'), 'fake media payload');
fs.writeFileSync(path.join(downloads, 'readme.txt'), 'not media');

test('媒体路径只接受 /vol 或测试显式允许根，拒绝系统目录', () => {
  assert.equal(normalizeMediaPath(downloads, '测试目录'), path.resolve(downloads));
  assert.throws(() => normalizeMediaPath('/etc/passwd', '系统目录'), /只允许 \/vol/);
  assert.throws(() => normalizeMediaPath('../escape', '相对路径'), /只允许 \/vol/);
});

test('媒体配置保存时加密 API Key，公开视图不返回密文，管理员可审计查看', () => {
  const publicConfig = saveMediaLibraryConfig({
    downloadRoots: [downloads],
    libraryRoots: [library],
    tempRoots: [path.join(tmp, 'temp')],
    composeProject: 'fnbox-media-test',
    composeDir,
    timezone: 'Asia/Shanghai',
    puid: 1000,
    pgid: 1000,
    restartPolicy: 'unless-stopped',
    workflow: { hardlink: true, copyFallback: false, organize: false, requireConfirm: true },
    services: {
      jellyfin: {
        enabled: true,
        image: 'jellyfin/jellyfin:10.10.7',
        hostPort: 8096,
        containerPort: 8096,
        baseUrl: 'http://127.0.0.1:8096',
        volumePath: '/config',
        apiKey: 'secret-media-key-123456',
      },
    },
  }, 'unit-test');

  assert.equal(publicConfig.services.jellyfin.hasApiKey, true);
  assert.match(publicConfig.services.jellyfin.apiKeyMasked, /•/);
  assert.equal('apiKeySealed' in publicConfig.services.jellyfin, false);
  assert.match(getMediaLibraryConfig().services.jellyfin.apiKeySealed, /^v1:/);

  const revealed = revealMediaLibraryApiKey('jellyfin', 'unit-test');
  assert.equal(revealed.kind, 'jellyfin');
  assert.equal(revealed.apiKey, 'secret-media-key-123456');
  assert.equal(revealed.expiresInSec, 30);
  assert.match(revealed.revealedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.throws(() => revealMediaLibraryApiKey('unknown', 'unit-test'), /未知媒体服务/);

  assert.ok(Array.isArray(publicConfig.catalog));
  const jellyfinCatalog = publicConfig.catalog.find((item) => item.kind === 'jellyfin');
  assert.ok(jellyfinCatalog);
  assert.ok(jellyfinCatalog.imageOptions.some((option) => option.source === 'official' && option.value === 'jellyfin/jellyfin:latest'));
  assert.ok(jellyfinCatalog.imageOptions.some((option) => option.source === 'linuxserver' && option.value.includes('linuxserver/jellyfin')));
  for (const item of publicConfig.catalog) {
    assert.ok(item.imageOptions.length > 0, `${item.kind} 至少应有一个镜像选项`);
    assert.equal(item.imageOptions[0].value, item.image, `${item.kind} 默认镜像应与首个候选一致`);
  }
  const sonarrCatalog = publicConfig.catalog.find((item) => item.kind === 'sonarr');
  assert.ok(sonarrCatalog.imageOptions.some((option) => option.source === 'community' && option.value === 'ghcr.io/hotio/sonarr:release'));
});

test('媒体镜像引用拒绝空白和非法字符', () => {
  assert.throws(
    () => saveMediaLibraryConfig({ services: { jellyfin: { image: 'bad image' } } }, 'unit-test'),
    /镜像引用不合法/,
  );
});

test('只读扫描按媒体扩展名统计并限制文件数', async () => {
  const result = await scanMediaLibrary({ roots: [downloads], maxFiles: 100, maxDepth: 6 });
  assert.equal(result.fileCount, 1);
  assert.equal(result.mediaCount, 1);
  assert.equal(result.files[0].extension, '.mkv');
  assert.equal(result.errors.length, 0);
});

test('Compose 预览生成 YAML 且不写文件', async () => {
  const preview = await previewMediaCompose({
    services: ['jellyfin'],
    composeDir,
    project: 'fnbox-media-test',
  });
  assert.equal(preview.services[0], 'jellyfin');
  assert.match(preview.composeYaml, /jellyfin\/jellyfin:10\.10\.7/);
  assert.match(preview.composeYaml, /8096:8096/);
  assert.equal(fs.existsSync(path.join(composeDir, 'docker-compose.yml')), false);
});

test('目录创建计划必须 YES 确认并读回目录', async () => {
  const target = path.join(tmp, 'media-dirs', 'downloads');
  const plan = createMediaPlan({
    kind: 'media.directories.ensure',
    params: { paths: [target] },
    actor: 'unit-test',
  });
  assert.equal(plan.risk, 'yellow');
  await assert.rejects(
    applyMediaPlan(plan.id, { actor: 'unit-test', uid: '1000', expectedVersion: plan.resourceVersion, confirm: 'NO' }),
    /YES/,
  );
  assert.equal(fs.existsSync(target), false);

  const applied = await applyMediaPlan(plan.id, {
    actor: 'unit-test',
    uid: '1000',
    expectedVersion: plan.resourceVersion,
    confirm: 'YES',
  });
  assert.equal(applied.state, 'applied');
  assert.equal(fs.statSync(target).isDirectory(), true);
});

test('硬链接计划必须 APPLY 确认，执行后同 inode 且不删除源文件', async () => {
  const targetRoot = path.join(tmp, 'hardlink-library');
  const plan = createMediaPlan({
    kind: 'media.hardlink.apply',
    params: { sourceRoot: downloads, targetRoot, mode: 'hardlink', maxFiles: 100 },
    actor: 'unit-test',
  });
  assert.equal(plan.risk, 'red');
  assert.equal(plan.diff.preview.fileCount, 1);
  await assert.rejects(
    applyMediaPlan(plan.id, { actor: 'unit-test', uid: '1000', expectedVersion: plan.resourceVersion, confirm: 'YES' }),
    /APPLY/,
  );

  const applied = await applyMediaPlan(plan.id, {
    actor: 'unit-test',
    uid: '1000',
    expectedVersion: plan.resourceVersion,
    confirm: 'APPLY',
  });
  assert.equal(applied.state, 'applied');
  const sourceFile = path.join(downloads, 'movie-sub', 'example.mkv');
  const targetFile = path.join(targetRoot, 'movie-sub', 'example.mkv');
  assert.equal(fs.existsSync(sourceFile), true);
  assert.equal(fs.existsSync(targetFile), true);
  assert.equal(fs.statSync(sourceFile).ino, fs.statSync(targetFile).ino);
  assert.equal(applied.result.created, 1);
});

test('硬链接遇到已存在目标时跳过且不覆盖', async () => {
  const targetRoot = path.join(tmp, 'hardlink-existing');
  const targetFile = path.join(targetRoot, 'movie-sub', 'example.mkv');
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  fs.writeFileSync(targetFile, 'different target content');

  const plan = createMediaPlan({
    kind: 'media.hardlink.apply',
    params: { sourceRoot: downloads, targetRoot, mode: 'hardlink', maxFiles: 100 },
    actor: 'unit-test',
  });
  const applied = await applyMediaPlan(plan.id, {
    actor: 'unit-test',
    uid: '1000',
    expectedVersion: plan.resourceVersion,
    confirm: 'APPLY',
  });
  assert.equal(applied.result.created, 0);
  assert.equal(applied.result.skipped, 1);
  assert.equal(fs.readFileSync(targetFile, 'utf8'), 'different target content');
});
