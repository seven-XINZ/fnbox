import test from 'node:test';
import assert from 'node:assert/strict';

const { parseLogTimestamp, filterLogContentSince, summarizeSiteLogs } = await import('../../app/server/dist/domain/site-log-analysis.js');

test('解析访问日志和错误日志时间戳', () => {
  assert.equal(parseLogTimestamp('[14/Dec/2026:16:50:00 +0800] GET / 200'), Date.parse('2026-12-14T08:50:00.000Z'));
  assert.equal(parseLogTimestamp('2026/12/14 08:50:00 [error] boom'), Date.parse('2026-12-14T08:50:00.000Z'));
  assert.equal(parseLogTimestamp('no timestamp'), null);
});

test('按时间范围过滤多行错误日志并保留后续堆栈', () => {
  const content = [
    '2026/12/14 08:00:00 [error] old',
    'stack line without timestamp',
    '2026/12/14 09:00:00 [error] new',
    'new stack',
  ].join('\n');
  const filtered = filterLogContentSince(content, Date.parse('2026-12-14T08:30:00.000Z'));
  assert.match(filtered, /new/);
  assert.match(filtered, /new stack/);
  assert.doesNotMatch(filtered, /old/);
});

test('汇总访问状态码、错误级别和最近异常', () => {
  const summary = summarizeSiteLogs([
    {
      path: '/var/log/access.log',
      kind: 'access',
      bytes: 0,
      content: [
        '127.0.0.1 - - [14/Dec/2026:16:50:00 +0800] "GET /a HTTP/1.1" 200 10',
        '127.0.0.1 - - [14/Dec/2026:16:51:00 +0800] "GET /missing HTTP/1.1" 404 20',
        '127.0.0.1 - - [14/Dec/2026:16:52:00 +0800] "GET /bad HTTP/1.1" 500 30',
      ].join('\n'),
    },
    {
      path: '/var/log/error.log',
      kind: 'error',
      bytes: 0,
      content: '2026/12/14 08:52:00 [error] upstream failed\n2026/12/14 08:53:00 [warn] slow request',
    },
  ]);

  assert.equal(summary.totalLines, 5);
  assert.equal(summary.accessLines, 3);
  assert.equal(summary.errorLines, 2);
  assert.equal(summary.status4xx, 1);
  assert.equal(summary.status5xx, 1);
  assert.equal(summary.statusCounts['200'], 1);
  assert.equal(summary.statusCounts['404'], 1);
  assert.equal(summary.statusCounts['500'], 1);
  assert.equal(summary.errorLevelCounts.error, 1);
  assert.equal(summary.errorLevelCounts.warn, 1);
  assert.equal(summary.hasErrors, true);
  assert.equal(summary.recentErrors.length, 3);
});
