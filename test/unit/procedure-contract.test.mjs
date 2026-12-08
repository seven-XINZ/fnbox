import test from 'node:test';
import assert from 'node:assert/strict';
import { listProcedures } from '../../server/lib/procedure/registry.js';
import { procedureFor } from '../../server/lib/procedure/guard.js';
import { pruneIdSetHash } from '../../server/lib/dockercli.js';

test('每个破坏性 Procedure 都有 confirm/requires/previewRequired', () => {
  for (const p of listProcedures()) {
    assert.equal(typeof p.destructive, 'boolean');
    assert.ok(String(p.confirm || '').trim(), `${p.kind} 缺 confirm`);
    assert.ok(Array.isArray(p.requires), `${p.kind} 缺 requires`);
    assert.equal(typeof p.previewRequired, 'boolean');
    if (p.previewRequired) assert.ok(p.preview, `${p.kind} 声明需要预演但没有 preview`);
    else assert.ok(p.previewExemptReason, `${p.kind} 豁免预演但没有理由`);
  }
});

test('files 删除 Kind 统一为 files.delete 并保留 legacyKind', () => {
  const p = listProcedures().find((x) => x.kind === 'files.delete');
  assert.ok(p);
  assert.equal(p.legacyKind, 'files.trash');
  assert.equal(procedureFor('POST', '/api/files/delete/apply')?.kind, 'files.delete');
});

test('docker prune 预演 hash 可复现且顺序无关', () => {
  assert.equal(pruneIdSetHash('images', ['b', 'a']), pruneIdSetHash('images', ['a', 'b']));
  assert.notEqual(pruneIdSetHash('images', ['a']), pruneIdSetHash('images', ['b']));
  assert.equal(pruneIdSetHash('images', ['a']).length, 20);
});

test('Procedure 路径匹配覆盖容器删除和镜像删除', () => {
  assert.equal(procedureFor('POST', '/api/docker/abc123/remove')?.kind, 'docker.container.remove');
  assert.equal(procedureFor('POST', '/api/docker/images/nginx:alpine/remove')?.kind, 'docker.image.remove');
  assert.equal(procedureFor('GET', '/api/docker/images/nginx:alpine/remove-preview'), null);
});
