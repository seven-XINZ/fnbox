import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('Compose 路径与 YAML 校验', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-compose-test-'));
  process.env.TRIM_PKG_VAR = dir;
  const compose = await import('../../app/server/dist/domain/docker-compose.js');

  assert.equal(
    compose.normalizeComposePath('vol1/1000/docker/app/docker-compose.yml'),
    '/vol1/1000/docker/app/docker-compose.yml'
  );
  assert.equal(
    compose.normalizeComposePath('/vol1/@appcenter/app/docker-compose.yaml'),
    '/vol1/@appcenter/app/docker-compose.yaml'
  );
  assert.deepEqual(
    compose.buildComposeUpArgs('mock-app', '/vol1/app/docker-compose.yml', '/vol1/app'),
    ['compose', '-p', 'mock-app', '--project-directory', '/vol1/app', '-f', '/vol1/app/docker-compose.yml', 'up', '-d', '--build']
  );
  assert.throws(() => compose.normalizeComposePath('/etc/passwd'), /\/vol/);
  assert.throws(() => compose.normalizeComposePath('/vol1/app/config.txt'), /yml/);
  assert.throws(() => compose.normalizeComposeProjectName('bad name'), /项目名/);

  const valid = compose.validateComposeYaml('services:\n  web:\n    image: nginx:latest\n');
  assert.equal(valid.services, 1);
  assert.equal(valid.warnings.length, 0);

  const noServices = compose.validateComposeYaml('networks:\n  default:\n');
  assert.equal(noServices.services, 0);
  assert.match(noServices.warnings[0], /services/);

  assert.throws(() => compose.validateComposeYaml('services:\n  web:\n    image: [unclosed'), /YAML/);
  assert.throws(() => compose.validateComposeYaml(''), /为空/);

  fs.rmSync(dir, { recursive: true, force: true });
});
