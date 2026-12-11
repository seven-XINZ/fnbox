import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fnbox-ipdb-test-'));
process.env.TRIM_PKGVAR = tmp;
const ipdb = await import('../../app/server/dist/core/ip2region.js');

function u16(buffer, offset, value) { buffer.writeUInt16LE(value, offset); }
function u32(buffer, offset, value) { buffer.writeUInt32LE(value, offset); }

function makeXdb({ ipVersion, segments }) {
  const header = Buffer.alloc(256);
  u16(header, 0, 3);
  u16(header, 2, 1);
  u32(header, 4, Math.floor(Date.now() / 1000));
  const vector = Buffer.alloc(512 * 1024);
  const regions = [];
  const indexes = [];
  let regionLength = 0;
  for (const segment of segments) {
    const region = Buffer.from(segment.region, 'utf8');
    const dataPointer = 256 + vector.length + regionLength;
    regionLength += region.length;
    regions.push(region);
    const index = Buffer.alloc(ipVersion === 4 ? 14 : 38);
    if (ipVersion === 4) {
      index.writeUInt32LE(Number(segment.start.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0), 0);
      index.writeUInt32LE(Number(segment.end.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0), 4);
      index.writeUInt16LE(region.length, 8);
      index.writeUInt32LE(dataPointer, 10);
    } else {
      const start = ipdb.parseIpBytes(segment.start);
      const end = ipdb.parseIpBytes(segment.end);
      start.copy(index, 0);
      end.copy(index, 16);
      index.writeUInt16LE(region.length, 32);
      index.writeUInt32LE(dataPointer, 34);
    }
    indexes.push(index);
  }
  const indexStart = 256 + vector.length + regionLength;
  let pointer = indexStart;
  for (const segment of segments) {
    const first = ipdb.parseIpBytes(segment.start);
    const vectorIndex = first[0] * 256 * 8 + first[1] * 8;
    vector.writeUInt32LE(pointer, vectorIndex);
    vector.writeUInt32LE(pointer + (ipVersion === 4 ? 14 : 38), vectorIndex + 4);
    pointer += ipVersion === 4 ? 14 : 38;
  }
  const indexBuffer = Buffer.concat(indexes);
  u32(header, 8, indexStart);
  u32(header, 12, indexStart + indexBuffer.length);
  u16(header, 16, ipVersion);
  u16(header, 18, 4);
  return Buffer.concat([header, vector, ...regions, indexBuffer]);
}

test('ip2region 缺失、损坏与正常加载均不崩溃', async () => {
  const dir = ipdb.ipdbDir();
  fs.mkdirSync(dir, { recursive: true });
  let status = await ipdb.getIpdbStatus();
  assert.equal(status.mode, 'country-fallback');
  assert.equal(status.degraded, true);

  fs.writeFileSync(path.join(dir, 'ip2region_v4.xdb'), Buffer.from('not-a-real-xdb'));
  await ipdb.refreshIpdb(true);
  status = await ipdb.getIpdbStatus();
  assert.equal(status.files[0].loaded, false);
  assert.match(status.files[0].error, /xdb/);

  const corrupted = await ipdb.lookupIpGeo('114.114.114.114');
  assert.ok(corrupted);
  assert.equal(corrupted.degraded, true);
});

test('5 个固定 IP 断言覆盖 IPv6、内网、未知与环回', async () => {
  const dir = ipdb.ipdbDir();
  fs.rmSync(path.join(dir, 'ip2region_v4.xdb'), { force: true });
  fs.rmSync(path.join(dir, 'ip2region_v6.xdb'), { force: true });
  fs.writeFileSync(path.join(dir, 'ip2region_v4.xdb'), makeXdb({
    ipVersion: 4,
    segments: [{
      start: '114.114.114.0',
      end: '114.114.114.255',
      region: '中国|江苏省|南京市|测试ISP|CN',
    }],
  }));
  fs.writeFileSync(path.join(dir, 'ip2region_v6.xdb'), makeXdb({
    ipVersion: 6,
    segments: [{
      start: '240e:3b7:3272:d8d0::',
      end: '240e:3b7:3272:d8d0:ffff:ffff:ffff:ffff',
      region: '中国|广东省|深圳市|测试IPv6|CN',
    }],
  }));
  await ipdb.refreshIpdb(true);
  const status = await ipdb.getIpdbStatus();
  assert.equal(status.mode, 'ip2region');
  assert.equal(status.files.filter((f) => f.loaded).length, 2);

  const publicV4 = await ipdb.lookupIpGeo('114.114.114.114');
  assert.equal(publicV4.country, '中国');
  assert.equal(publicV4.province, '江苏省');
  assert.equal(publicV4.city, '南京市');
  assert.equal(publicV4.isp, '测试ISP');
  assert.equal(publicV4.source, 'ip2region-v4');
  assert.equal(publicV4.degraded, false);

  const publicV6 = await ipdb.lookupIpGeo('240e:3b7:3272:d8d0:db09:c067:8d59:539e');
  assert.equal(publicV6.country, '中国');
  assert.equal(publicV6.city, '深圳市');
  assert.equal(publicV6.isp, '测试IPv6');
  assert.equal(publicV6.source, 'ip2region-v6');

  const lan = await ipdb.lookupIpGeo('192.168.3.20');
  assert.equal(lan.scope, 'lan');
  assert.equal(lan.country, '内网');
  assert.equal(lan.source, 'local');

  const unknown = await ipdb.lookupIpGeo('203.0.113.250');
  assert.equal(unknown.country, '未知');
  assert.equal(unknown.scope, 'unknown');

  const loopback = await ipdb.lookupIpGeo('127.0.0.1');
  assert.equal(loopback.scope, 'loopback');
  assert.equal(loopback.country, '内网');
});

test('导入损坏 xdb 时保留旧库', async () => {
  const before = await ipdb.getIpdbStatus();
  const oldSha = before.files.find((f) => f.loaded)?.sha256;
  await assert.rejects(() => ipdb.importIpdbFile(Buffer.from('bad-xdb'), 4), /xdb/);
  const after = await ipdb.getIpdbStatus();
  assert.equal(after.files.find((f) => f.loaded)?.sha256, oldSha);
});
