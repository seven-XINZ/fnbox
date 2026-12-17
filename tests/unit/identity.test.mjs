import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession,
  verifyCsrf,
  verifyWebSocketCsrf,
  revokeSessions,
  sessionCookie,
  clearSessionCookie,
  requestIsSecure,
} from '../../app/server/dist/core/identity.js';

function mockReq(headers = {}, socket = {}) {
  return { headers, socket };
}

function principal(uid = 'u-test') {
  return { uid, username: uid, isAdmin: true, source: 'gateway' };
}

test('会话 Cookie 固定 HttpOnly、SameSite=Lax，HTTPS 下带 Secure', () => {
  const secure = sessionCookie('session-token', 'csrf-token', true);
  assert.equal(secure.length, 2);
  assert.match(secure[0], /^fnbox_session=session-token; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  assert.match(secure[1], /^fnbox_csrf=csrf-token; Path=\/; HttpOnly; SameSite=Lax; Secure$/);

  const local = sessionCookie('session-token', 'csrf-token', false);
  assert.doesNotMatch(local[0], /Secure/);

  const cleared = clearSessionCookie(true);
  assert.match(cleared[0], /fnbox_session=; Path=\/; Max-Age=0; HttpOnly; SameSite=Lax; Secure/);
  assert.match(cleared[1], /fnbox_csrf=; Path=\/; Max-Age=0; HttpOnly; SameSite=Lax; Secure/);
});

test('CSRF 双提交校验接受有效会话，拒绝错误头、缺失会话和过期会话', () => {
  const p = principal('u-csrf');
  const session = createSession(p);
  const validReq = mockReq({
    cookie: `fnbox_session=${session.token}; fnbox_csrf=${session.csrf}`,
    'x-fnbox-csrf': session.csrf,
  });
  assert.doesNotThrow(() => verifyCsrf(validReq, p));

  const wrongHeader = mockReq({
    cookie: `fnbox_session=${session.token}; fnbox_csrf=${session.csrf}`,
    'x-fnbox-csrf': 'wrong',
  });
  assert.throws(() => verifyCsrf(wrongHeader, p), (error) => error.code === 'FNBOX_FORBIDDEN');

  const missingSession = mockReq({
    cookie: `fnbox_csrf=${session.csrf}`,
    'x-fnbox-csrf': session.csrf,
  });
  assert.throws(() => verifyCsrf(missingSession, p), (error) => error.code === 'FNBOX_UNAUTHORIZED');
});

test('会话空闲与绝对过期均被清理，撤销只影响指定 uid', () => {
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const idleUser = principal('u-idle');
    const idleSession = createSession(idleUser);
    now += 9 * 3600_000;
    assert.throws(() => verifyCsrf(mockReq({
      cookie: `fnbox_session=${idleSession.token}; fnbox_csrf=${idleSession.csrf}`,
      'x-fnbox-csrf': idleSession.csrf,
    }), idleUser), (error) => error.code === 'FNBOX_UNAUTHORIZED');

    const absoluteUser = principal('u-absolute');
    const absoluteSession = createSession(absoluteUser);
    now += 13 * 3600_000;
    assert.throws(() => verifyCsrf(mockReq({
      cookie: `fnbox_session=${absoluteSession.token}; fnbox_csrf=${absoluteSession.csrf}`,
      'x-fnbox-csrf': absoluteSession.csrf,
    }), absoluteUser), (error) => error.code === 'FNBOX_UNAUTHORIZED');

    const revokeUser = principal('u-revoke');
    const first = createSession(revokeUser);
    const second = createSession(revokeUser);
    const other = createSession(principal('u-other'));
    assert.equal(revokeSessions('u-revoke'), 2);
    assert.throws(() => verifyCsrf(mockReq({
      cookie: `fnbox_session=${first.token}; fnbox_csrf=${first.csrf}`,
      'x-fnbox-csrf': first.csrf,
    }), revokeUser), (error) => error.code === 'FNBOX_UNAUTHORIZED');
    assert.throws(() => verifyCsrf(mockReq({
      cookie: `fnbox_session=${second.token}; fnbox_csrf=${second.csrf}`,
      'x-fnbox-csrf': second.csrf,
    }), revokeUser), (error) => error.code === 'FNBOX_UNAUTHORIZED');
    assert.doesNotThrow(() => verifyCsrf(mockReq({
      cookie: `fnbox_session=${other.token}; fnbox_csrf=${other.csrf}`,
      'x-fnbox-csrf': other.csrf,
    }), principal('u-other')));
  } finally {
    Date.now = originalNow;
  }
});

test('WebSocket CSRF 使用会话 Cookie 与查询参数令牌校验', () => {
  const p = principal('u-ws');
  const session = createSession(p);
  const validReq = mockReq({ cookie: `fnbox_session=${session.token}` });
  assert.doesNotThrow(() => verifyWebSocketCsrf(validReq, p, session.csrf));
  assert.throws(() => verifyWebSocketCsrf(validReq, p, 'bad'), (error) => error.code === 'FNBOX_FORBIDDEN');
  assert.throws(() => verifyWebSocketCsrf(mockReq({}), p, session.csrf), (error) => error.code === 'FNBOX_UNAUTHORIZED');
});

test('安全请求识别支持 TLS socket 与网关 X-Forwarded-Proto', () => {
  assert.equal(requestIsSecure(mockReq({}, { encrypted: true })), true);
  assert.equal(requestIsSecure(mockReq({ 'x-forwarded-proto': 'https, http' })), true);
  assert.equal(requestIsSecure(mockReq({ 'x-forwarded-proto': 'http' })), false);
  assert.equal(requestIsSecure(mockReq({}, {})), false);
});
