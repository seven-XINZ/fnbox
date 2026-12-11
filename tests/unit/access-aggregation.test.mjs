import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateAccessRecords, cityKeyOf, rangeCutoff } from '../../app/server/dist/domain/access-aggregation.js';
import { parseAccessLogLine } from '../../app/server/dist/domain/access-log-parser.js';

const now = new Date('2026-12-12T00:00:00.000Z');

function geoFor(ip, index) {
  if (index % 1000 === 0) {
    return { ip, family: 'ipv4', scope: 'unknown', country: '未知', countryName: '未知', lat: null, lon: null, source: 'unknown', degraded: true };
  }
  return {
    ip,
    family: 'ipv4',
    scope: 'public',
    country: '中国',
    countryName: '中国',
    province: `省份${index % 3}`,
    city: `城市${index % 10}`,
    isp: `运营商${index % 4}`,
    countryCode: 'CN',
    lat: null,
    lon: null,
    source: 'ip2region-v4',
    degraded: false,
  };
}

test('10 万条记录城市聚合低于 1 秒并保留未知桶', async () => {
  const records = [];
  for (let i = 0; i < 100_000; i += 1) {
    records.push({
      ip: `100.64.${Math.floor(i / 256)}.${i % 256}`,
      ts: now.toISOString(),
      decision: ['allow', 'deny', 'unknown'][i % 3],
      eventCount: 1,
      lastSeen: now.toISOString(),
      sources: ['unit-test'],
    });
  }
  const started = performance.now();
  const result = await aggregateAccessRecords(records, {
    range: '24h',
    now,
    pageSize: 100,
    geoResolver: (ip) => geoFor(ip, Number(ip.split('.').at(-1)) + Number(ip.split('.')[2]) * 256),
  });
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 1000, `聚合耗时 ${elapsed.toFixed(1)}ms 超过 1000ms`);
  console.log(`10 万条记录聚合耗时 ${elapsed.toFixed(1)}ms`);
  assert.equal(result.totalRecords, 100_000);
  assert.equal(result.matchedRecords, 100_000);
  assert.equal(result.unknownCount, 100);
  assert.ok(result.cities.length > 0);
  assert.equal(result.cities.reduce((sum, city) => sum + city.total, 0), 100_000);
  assert.equal(result.cities.reduce((sum, city) => sum + city.allow + city.deny + city.unknown, 0), 100_000);
});

test('24h/7d/30d 范围过滤与城市下钻分页', async () => {
  const records = [
    { ip: '100.64.0.1', ts: now.toISOString(), decision: 'allow', eventCount: 2, lastSeen: now.toISOString() },
    { ip: '100.64.0.2', ts: new Date(now.getTime() - 8 * 24 * 3600 * 1000).toISOString(), decision: 'deny', eventCount: 1, lastSeen: new Date(now.getTime() - 8 * 24 * 3600 * 1000).toISOString() },
  ];
  const resolver = (ip) => ({
    ip, family: 'ipv4', scope: 'public', country: '中国', countryName: '中国',
    province: '广东', city: '深圳', isp: '电信', lat: null, lon: null, source: 'ip2region-v4', degraded: false,
  });
  const day = await aggregateAccessRecords(records, { range: '24h', now, geoResolver: resolver });
  assert.equal(day.matchedRecords, 1);
  const week = await aggregateAccessRecords(records, { range: '7d', now, geoResolver: resolver });
  assert.equal(week.matchedRecords, 1);
  const month = await aggregateAccessRecords(records, { range: '30d', now, geoResolver: resolver });
  assert.equal(month.matchedRecords, 2);

  const key = cityKeyOf(await resolver('100.64.0.1'));
  const drill = await aggregateAccessRecords(records, { range: '30d', now, cityKey: key, page: 1, pageSize: 1, geoResolver: resolver });
  assert.equal(drill.city?.key, key);
  assert.equal(drill.details?.length, 1);
  assert.equal(drill.details?.[0]?.ip, '100.64.0.1');
});

test('访问日志解析器提取时间、IP 与拦截线索', () => {
  const nginx = parseAccessLogLine('192.168.3.10 - - [11/Dec/2026:23:59:59 +0800] "GET / HTTP/1.1" 403 12', 'nginx', now);
  assert.equal(nginx.ip, '192.168.3.10');
  assert.equal(nginx.decision, 'deny');
  assert.match(nginx.ts ?? '', /2026-12-11T15:59:59/);

  const syslog = parseAccessLogLine('Dec 11 23:59:59 host sshd[1]: Accepted publickey for seven from 203.0.113.9', 'auth', now);
  assert.equal(syslog.ip, '203.0.113.9');
  assert.equal(syslog.decision, 'allow');
  assert.ok(rangeCutoff('24h', now) > 0);
});
