import 'dotenv/config';

import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import app from '../../app.js';
import { User } from './user.model.js';
import { RefreshToken } from './refreshToken.model.js';
import { University } from '../academic/university.model.js';
import { env } from '../../config/env.js';
import { getTestDatabaseUri, validateTestDatabase } from '../../shared/utils/testDatabaseGuard.js';
import { AUTH_COOKIE_PATH, getRefreshCookieOptions } from './auth.cookies.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'SecurePass123!';

let passed = 0;
let failed = 0;
let databaseUri;
let universityId;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function extractCookie(setCookie, name) {
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const prefix = `${name}=`;
  const match = cookies.find((cookie) => cookie.startsWith(prefix));
  return match ? match.split(';')[0] : null;
}

function findSetCookie(setCookie, name) {
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return cookies.find((cookie) => cookie.startsWith(`${name}=`)) || null;
}

function hasClearingRefreshCookie(res) {
  const cookie = findSetCookie(res.headers['set-cookie'], 'refreshToken');
  return Boolean(cookie && cookie.startsWith('refreshToken=;'));
}

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (error) {
    console.error(`✗ ${name}`);
    console.error(`  ${error.message}`);
    failed++;
  }
}

async function createUser(email) {
  return User.create({
    email,
    password: PASSWORD,
    fullName: 'Cookie Test User',
    role: 'student',
    universityId,
    emailVerified: true,
  });
}

async function loginAgent(email) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD, universityId: universityId.toString() })
    .expect(200);

  const setCookie = res.headers['set-cookie'] || [];

  return {
    agent,
    res,
    accessToken: res.body.data.accessToken,
    csrfToken: res.body.data.csrfToken,
    refreshCookie: extractCookie(setCookie, 'refreshToken'),
    csrfCookie: extractCookie(setCookie, 'csrfToken'),
  };
}

async function csrfPair() {
  const res = await request(app).get('/api/v1/auth/csrf-token').expect(200);
  return {
    token: res.body.data.csrfToken,
    cookie: extractCookie(res.headers['set-cookie'], 'csrfToken'),
  };
}

function refreshRequest(refreshCookie, csrf, origin = ORIGIN) {
  const req = request(app)
    .post('/api/v1/auth/refresh')
    .set('origin', origin)
    .set('Cookie', [refreshCookie, csrf.cookie]);

  if (csrf.token !== null) {
    req.set('x-csrf-token', csrf.token);
  }

  return req;
}

(async function run() {
  try {
    databaseUri = getTestDatabaseUri(env.mongodbUri || undefined);
    await validateTestDatabase(databaseUri);
    await mongoose.connect(databaseUri);

    const university = await University.create({
      name: 'Cookie Test University',
      shortName: 'CTU',
      emailDomain: 'cookie-test.edu',
      country: 'Test Country',
      requestExpiryDays: 90,
      isActive: true,
      settings: {
        allowPersonalEmails: true,
        requireEmailVerification: true,
      },
    });
    universityId = university._id;

    await runTest('Login sets an HttpOnly refresh cookie and omits the refresh token from JSON', async () => {
      const user = await createUser('login-cookie@cookie-test.edu');
      const session = await loginAgent(user.email);
      const refreshSetCookie = findSetCookie(session.res.headers['set-cookie'], 'refreshToken');

      assert(session.res.body.data.refreshToken === undefined, 'Refresh token must not be in JSON');
      assert(typeof session.csrfToken === 'string', 'CSRF token must be returned');
      assert(refreshSetCookie, 'Refresh cookie must be set');
      assert(refreshSetCookie.includes('HttpOnly'), 'Refresh cookie must be HttpOnly');
      assert(refreshSetCookie.includes(`Path=${AUTH_COOKIE_PATH}`), 'Refresh cookie path must be restricted');
      assert(refreshSetCookie.includes('SameSite=Lax'), 'Development refresh cookie must be SameSite=Lax');
      assert(refreshSetCookie.includes('Max-Age='), 'Refresh cookie must include an expiry');
    });

    await runTest('Production refresh cookie options are Secure and SameSite=None', async () => {
      const options = getRefreshCookieOptions(new Date(Date.now() + 60000), 'production');
      assert(options.httpOnly === true, 'Cookie must be HttpOnly');
      assert(options.secure === true, 'Production cookie must be Secure');
      assert(options.sameSite === 'none', 'Cross-site production cookie must be SameSite=None');
      assert(options.path === AUTH_COOKIE_PATH, 'Cookie path must be restricted');
    });

    await runTest('CSRF token endpoint issues a readable CSRF cookie', async () => {
      const res = await request(app).get('/api/v1/auth/csrf-token').expect(200);
      const csrfSetCookie = findSetCookie(res.headers['set-cookie'], 'csrfToken');
      assert(typeof res.body.data.csrfToken === 'string', 'CSRF token must be returned');
      assert(csrfSetCookie, 'CSRF cookie must be set');
      assert(!csrfSetCookie.includes('HttpOnly'), 'CSRF cookie must be readable by the frontend');
    });

    await runTest('Refresh without a refresh cookie is rejected', async () => {
      const csrf = await csrfPair();
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('origin', ORIGIN)
        .set('x-csrf-token', csrf.token)
        .set('Cookie', [csrf.cookie])
        .expect(401);
      assert(res.body.error.code === 'MISSING_REFRESH_TOKEN', 'Expected MISSING_REFRESH_TOKEN');
    });

    await runTest('Refresh without a CSRF header is rejected', async () => {
      const user = await createUser('missing-csrf@cookie-test.edu');
      const session = await loginAgent(user.email);
      const res = await session.agent
        .post('/api/v1/auth/refresh')
        .set('origin', ORIGIN)
        .expect(403);
      assert(res.body.error.code === 'CSRF_TOKEN_MISSING', 'Expected CSRF_TOKEN_MISSING');
    });

    await runTest('Refresh with an invalid CSRF token is rejected', async () => {
      const user = await createUser('invalid-csrf@cookie-test.edu');
      const session = await loginAgent(user.email);
      const res = await session.agent
        .post('/api/v1/auth/refresh')
        .set('origin', ORIGIN)
        .set('x-csrf-token', 'invalid-token')
        .expect(403);
      assert(res.body.error.code === 'CSRF_TOKEN_INVALID', 'Expected CSRF_TOKEN_INVALID');
    });

    await runTest('Refresh from a disallowed origin is rejected', async () => {
      const user = await createUser('invalid-origin@cookie-test.edu');
      const session = await loginAgent(user.email);
      const res = await session.agent
        .post('/api/v1/auth/refresh')
        .set('origin', 'http://evil.example.com')
        .set('x-csrf-token', session.csrfToken)
        .expect(403);
      assert(
        ['CSRF_ORIGIN_INVALID', 'CORS_ORIGIN_NOT_ALLOWED'].includes(res.body.error.code),
        'Expected an origin rejection'
      );
    });

    await runTest('Refresh from an allowed origin rotates the refresh cookie', async () => {
      const user = await createUser('rotate-cookie@cookie-test.edu');
      const session = await loginAgent(user.email);
      const oldCookie = session.refreshCookie;

      const res = await session.agent
        .post('/api/v1/auth/refresh')
        .set('origin', ORIGIN)
        .set('x-csrf-token', session.csrfToken)
        .expect(200);

      const newCookie = extractCookie(res.headers['set-cookie'], 'refreshToken');
      const newSetCookie = findSetCookie(res.headers['set-cookie'], 'refreshToken');
      assert(res.body.data.refreshToken === undefined, 'Refresh token must not be in JSON');
      assert(typeof res.body.data.accessToken === 'string', 'Access token must be returned');
      assert(newCookie && newCookie !== oldCookie, 'Refresh cookie must rotate');
      assert(!hasClearingRefreshCookie(res), 'Successful refresh must not clear the cookie');
      assert(newSetCookie && newSetCookie.includes('HttpOnly'), 'Rotated cookie must remain HttpOnly');
      assert(
        newSetCookie && newSetCookie.includes(`Path=${AUTH_COOKIE_PATH}`),
        'Rotated cookie path must remain restricted'
      );
    });

    await runTest('Transient 5xx refresh failure preserves the existing refresh cookie', async () => {
      const user = await createUser('transient-refresh@cookie-test.edu');
      const session = await loginAgent(user.email);
      const originalFindOneAndUpdate = RefreshToken.findOneAndUpdate;

      RefreshToken.findOneAndUpdate = async () => {
        const error = new Error('synthetic transient database failure');
        error.name = 'MongoNetworkError';
        throw error;
      };

      let res;
      try {
        res = await session.agent
          .post('/api/v1/auth/refresh')
          .set('origin', ORIGIN)
          .set('x-csrf-token', session.csrfToken)
          .expect(500);
      } finally {
        RefreshToken.findOneAndUpdate = originalFindOneAndUpdate;
      }

      assert(!hasClearingRefreshCookie(res), 'Transient 5xx must not clear the refresh cookie');
      assert(res.body.error.code === 'INTERNAL_ERROR', 'Expected INTERNAL_ERROR');
      assert(
        !res.body.error.message.includes('synthetic transient'),
        'Internal error details must not be leaked to the client'
      );

      const retry = await session.agent
        .post('/api/v1/auth/refresh')
        .set('origin', ORIGIN)
        .set('x-csrf-token', session.csrfToken)
        .expect(200);
      assert(typeof retry.body.data.accessToken === 'string', 'Preserved cookie must still refresh');
    });

    await runTest('Transient university lookup failure preserves the refresh cookie and token family', async () => {
      const user = await createUser('transient-university@cookie-test.edu');
      const session = await loginAgent(user.email);
      const refreshPayload = jwt.decode(session.refreshCookie.replace(/^refreshToken=/, ''));
      const originalFindById = University.findById;
      let hasFailed = false;

      University.findById = function (...args) {
        if (!hasFailed) {
          hasFailed = true;
          return Promise.reject(new Error('synthetic transient university lookup failure'));
        }
        return originalFindById.apply(this, args);
      };

      let failed;
      try {
        failed = await session.agent
          .post('/api/v1/auth/refresh')
          .set('origin', ORIGIN)
          .set('x-csrf-token', session.csrfToken)
          .expect(500);
      } finally {
        University.findById = originalFindById;
      }

      assert(hasFailed, 'Expected the university lookup to fail once');
      assert(!hasClearingRefreshCookie(failed), 'Transient lookup failure must not clear the refresh cookie');
      const tokenDoc = await RefreshToken.findOne({ tokenId: refreshPayload.jti });
      assert(tokenDoc && tokenDoc.isRevoked === false, 'Transient lookup failure must not claim or revoke the token');

      const retry = await session.agent
        .post('/api/v1/auth/refresh')
        .set('origin', ORIGIN)
        .set('x-csrf-token', session.csrfToken)
        .expect(200);
      assert(typeof retry.body.data.accessToken === 'string', 'Retry with the same cookie must succeed');
    });

    await runTest('Reusing an old refresh cookie revokes the family', async () => {
      const user = await createUser('reuse-cookie@cookie-test.edu');
      const session = await loginAgent(user.email);
      const oldCookie = session.refreshCookie;
      const csrf = { token: session.csrfToken, cookie: session.csrfCookie };

      const rotated = await session.agent
        .post('/api/v1/auth/refresh')
        .set('origin', ORIGIN)
        .set('x-csrf-token', csrf.token)
        .expect(200);

      const newCookie = extractCookie(rotated.headers['set-cookie'], 'refreshToken');

      const reuse = await refreshRequest(oldCookie, csrf).expect(401);
      assert(reuse.body.error.code === 'TOKEN_REUSE_DETECTED', 'Expected TOKEN_REUSE_DETECTED');
      assert(hasClearingRefreshCookie(reuse), 'Revoked/reused token must clear refresh cookie');

      const afterRevocation = await refreshRequest(newCookie, csrf).expect(401);
      assert(
        ['TOKEN_REUSE_DETECTED', 'TOKEN_REVOKED'].includes(afterRevocation.body.error.code),
        'Family must be revoked'
      );
    });

    await runTest('Logout clears refresh and CSRF cookies with matching attributes', async () => {
      const user = await createUser('logout-cookie@cookie-test.edu');
      const session = await loginAgent(user.email);

      const res = await session.agent
        .post('/api/v1/auth/logout')
        .set('origin', ORIGIN)
        .set('x-csrf-token', session.csrfToken)
        .expect(200);

      const clearedRefresh = findSetCookie(res.headers['set-cookie'], 'refreshToken');
      assert(clearedRefresh, 'Refresh cookie clearing header must be present');
      assert(clearedRefresh.includes('refreshToken=;'), 'Refresh cookie must be cleared');
      assert(clearedRefresh.includes(`Path=${AUTH_COOKIE_PATH}`), 'Cleared cookie path must match');
      assert(clearedRefresh.includes('HttpOnly'), 'Cleared cookie must retain HttpOnly');

      const newCsrf = await session.agent.get('/api/v1/auth/csrf-token').expect(200);
      const refreshAfterLogout = await session.agent
        .post('/api/v1/auth/refresh')
        .set('origin', ORIGIN)
        .set('x-csrf-token', newCsrf.body.data.csrfToken)
        .expect(401);
      assert(refreshAfterLogout.body.error.code === 'MISSING_REFRESH_TOKEN', 'Cookie must be gone');
    });

    await runTest('Logout preserves cookies when server-side revocation fails transiently', async () => {
      const user = await createUser('logout-transient-cookie@cookie-test.edu');
      const session = await loginAgent(user.email);
      const originalRevokeFamily = RefreshToken.revokeFamily;

      RefreshToken.revokeFamily = async () => {
        throw new Error('simulated transient database failure');
      };

      try {
        const failed = await session.agent
          .post('/api/v1/auth/logout')
          .set('origin', ORIGIN)
          .set('x-csrf-token', session.csrfToken)
          .expect(500);

        const clearingRefresh = findSetCookie(failed.headers['set-cookie'], 'refreshToken');
        assert(
          !clearingRefresh || !clearingRefresh.startsWith('refreshToken=;'),
          'Transient logout failure must preserve the refresh cookie'
        );
      } finally {
        RefreshToken.revokeFamily = originalRevokeFamily;
      }

      const retried = await session.agent
        .post('/api/v1/auth/logout')
        .set('origin', ORIGIN)
        .set('x-csrf-token', session.csrfToken)
        .expect(200);
      assert(hasClearingRefreshCookie(retried), 'Retried logout must clear the refresh cookie');
    });

    await runTest('Password change invalidates the refresh cookie session', async () => {
      const user = await createUser('password-cookie@cookie-test.edu');
      const session = await loginAgent(user.email);
      const csrf = { token: session.csrfToken, cookie: session.csrfCookie };

      const changeRes = await session.agent
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ currentPassword: PASSWORD, newPassword: 'NewSecurePass123!' })
        .expect(200);

      const clearedRefresh = findSetCookie(changeRes.headers['set-cookie'], 'refreshToken');
      assert(clearedRefresh && clearedRefresh.includes('refreshToken=;'), 'Password change must clear refresh cookie');

      const res = await refreshRequest(session.refreshCookie, csrf).expect(401);
      assert(
        ['TOKEN_REUSE_DETECTED', 'TOKEN_REVOKED'].includes(res.body.error.code),
        'Password change must invalidate refresh sessions'
      );
    });

    await runTest('Deleted accounts cannot refresh', async () => {
      const user = await createUser('deleted-cookie@cookie-test.edu');
      const session = await loginAgent(user.email);
      const csrf = { token: session.csrfToken, cookie: session.csrfCookie };

      await User.deleteOne({ _id: user._id });

      const res = await refreshRequest(session.refreshCookie, csrf).expect(401);
      assert(res.body.error.code === 'USER_NOT_FOUND', 'Expected USER_NOT_FOUND');

      const loginAfterDelete = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: user.email, password: PASSWORD, universityId: universityId.toString() })
        .expect(401);
      assert(loginAfterDelete.body.error.code === 'INVALID_CREDENTIALS', 'Deleted user login must be generic');

      const meAfterDelete = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .expect(401);
      assert(meAfterDelete.body.error.code === 'INVALID_ACCESS_TOKEN', 'Deleted user access token must fail');
    });

    await runTest('Invalid and expired refresh cookies are rejected and cleared', async () => {
      const csrf = await csrfPair();

      const invalid = await refreshRequest('refreshToken=not-a-jwt', csrf).expect(401);
      assert(invalid.body.error.code === 'INVALID_REFRESH_TOKEN', 'Expected INVALID_REFRESH_TOKEN');
      assert(hasClearingRefreshCookie(invalid), 'Invalid refresh token must clear cookie');

      const user = await createUser('expired-cookie@cookie-test.edu');
      const expiredToken = jwt.sign(
        {
          jti: crypto.randomUUID(),
          userId: user._id.toString(),
          universityId: universityId.toString(),
          tkv: 0,
        },
        env.jwtRefreshSecret,
        { expiresIn: '-1s' }
      );

      const expired = await refreshRequest(`refreshToken=${expiredToken}`, csrf).expect(401);
      assert(expired.body.error.code === 'INVALID_REFRESH_TOKEN', 'Expected INVALID_REFRESH_TOKEN');
      assert(hasClearingRefreshCookie(expired), 'Expired refresh token must clear cookie');
    });
  } catch (error) {
    console.error('Fatal error:', error);
    failed++;
  } finally {
    if (mongoose.connection.readyState === 1) {
      if (databaseUri) validateTestDatabase(databaseUri);
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }

  console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
})();
