/**
 * AUTH SECURITY INTEGRATION TESTS
 *
 * Covers:
 * - Password-reset tokenVersion invalidation (access + refresh)
 * - Legacy/missing/invalid tokenVersion claims
 * - Authoritative refresh-family revocation
 * - Concurrent refresh / reuse / revocation races
 */

import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import assert from 'assert';
import { User } from './user.model.js';
import { RefreshToken } from './refreshToken.model.js';
import { RefreshTokenFamily } from './refreshTokenFamily.model.js';
import { University } from '../academic/university.model.js';
import * as authService from './auth.service.js';
import { env } from '../../config/env.js';
import { ActivityLog } from '../../shared/models/activityLog.model.js';
import { getTestDatabaseUri } from '../../shared/utils/testDatabaseGuard.js';

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`✗ ${name}`);
    console.error(`  Error: ${err.message}`);
    failed++;
  }
}

async function expectsAuthError(promise, codes) {
  const expected = Array.isArray(codes) ? codes : [codes];
  let error;
  try {
    await promise;
  } catch (err) {
    error = err;
  }
  assert.ok(error, 'Expected an error to be thrown');
  assert.strictEqual(error.statusCode, 401, `Expected 401, got ${error.statusCode}`);
  assert.ok(
    expected.includes(error.code),
    `Expected code in [${expected.join(', ')}], got ${error.code}`
  );
  return error;
}

async function createVerifiedUser(email) {
  const { verificationToken } = await authService.register({
    email,
    password: 'SecurePass123!',
    fullName: 'Security Test User',
    universityId: testUniversityId.toString(),
  });
  await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
  return authService.login({
    email,
    password: 'SecurePass123!',
    universityId: testUniversityId.toString(),
    deviceInfo: 'security-test',
  });
}

let testUniversityId;
let databaseUri;

(async function runTests() {
  try {
    databaseUri = getTestDatabaseUri(process.env.MONGODB_URI);
    await mongoose.connect(databaseUri);
    console.log('✓ Connected to isolated test database\n');

    const university = await University.create({
      name: 'Security Test University',
      shortName: 'STU',
      emailDomain: 'security-test.edu',
      requestExpiryDays: 90,
      isActive: true,
      settings: {
        allowPersonalEmails: true,
        requireEmailVerification: true,
      },
    });
    testUniversityId = university._id;

    await runTest('Password reset increments tokenVersion and blocks old access + refresh tokens', async () => {
      const email = 'reset-security@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const oldAccess = loginResult.accessToken;
      const oldRefresh = loginResult.refreshToken;

      const oldAccessPayload = await authService.verifyAccessToken(oldAccess);
      assert.ok(oldAccessPayload.userId);

      const { resetToken } = await authService.forgotPassword({
        email,
        universityId: testUniversityId.toString(),
      });
      const userBefore = await User.findOne({ email });
      const versionBefore = userBefore.tokenVersion;

      await authService.resetPassword({ token: resetToken, newPassword: 'NewSecurePass123!' });

      const userAfter = await User.findOne({ email });
      assert.strictEqual(userAfter.tokenVersion, versionBefore + 1);

      await expectsAuthError(authService.verifyAccessToken(oldAccess), 'TOKEN_REVOKED');
      await expectsAuthError(authService.refresh(oldRefresh), [
        'TOKEN_REVOKED',
        'TOKEN_REUSE_DETECTED',
      ]);

      const newLogin = await authService.login({
        email,
        password: 'NewSecurePass123!',
        universityId: testUniversityId.toString(),
      });
      const newPayload = await authService.verifyAccessToken(newLogin.accessToken);
      assert.strictEqual(newPayload.userId, userAfter._id.toString());
    });

    await runTest('Access + refresh tokens fail with TOKEN_REVOKED when tokenVersion mismatches current user', async () => {
      const email = 'version-mismatch@security-test.edu';
      const loginResult = await createVerifiedUser(email);

      // Simulate a version bump without individual token revocation (e.g., defense-in-depth check)
      await User.updateOne({ email }, { $inc: { tokenVersion: 1 } });

      await expectsAuthError(authService.verifyAccessToken(loginResult.accessToken), 'TOKEN_REVOKED');
      await expectsAuthError(authService.refresh(loginResult.refreshToken), 'TOKEN_REVOKED');

      const user = await User.findOne({ email });
      const familyDoc = await RefreshTokenFamily.findOne({ userId: user._id });
      assert.ok(familyDoc && familyDoc.revokedAt, 'Family must be authoritatively revoked');
    });

    await runTest('Legacy access token without tkv claim is valid at version 0 and invalid after bump', async () => {
      const email = 'legacy-access@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const user = await User.findOne({ email });

      assert.strictEqual(user.tokenVersion, 0);

      const legacyToken = jwt.sign(
        {
          userId: user._id.toString(),
          role: user.role,
          universityId: user.universityId.toString(),
        },
        env.jwtAccessSecret,
        { expiresIn: '15m' }
      );

      const verified = await authService.verifyAccessToken(legacyToken);
      assert.strictEqual(verified.userId, user._id.toString());

      await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });
      await expectsAuthError(authService.verifyAccessToken(legacyToken), 'TOKEN_REVOKED');

      // Existing login token also invalid now
      await expectsAuthError(authService.verifyAccessToken(loginResult.accessToken), 'TOKEN_REVOKED');
    });

    await runTest('Invalid non-integer tkv claim in access and refresh tokens is rejected', async () => {
      const email = 'invalid-claim@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const user = await User.findOne({ email });
      const refreshPayload = jwt.decode(loginResult.refreshToken);

      const badAccess = jwt.sign(
        {
          userId: user._id.toString(),
          role: user.role,
          universityId: user.universityId.toString(),
          tkv: '0',
        },
        env.jwtAccessSecret,
        { expiresIn: '15m' }
      );
      await expectsAuthError(authService.verifyAccessToken(badAccess), 'INVALID_ACCESS_TOKEN');

      const badRefresh = jwt.sign(
        {
          jti: refreshPayload.jti,
          userId: user._id.toString(),
          universityId: user.universityId.toString(),
          tkv: 1.5,
        },
        env.jwtRefreshSecret,
        { expiresIn: '7d' }
      );
      await expectsAuthError(authService.refresh(badRefresh), 'INVALID_REFRESH_TOKEN');
    });

    await runTest('Registration rejects inactive university and always assigns explicit student role', async () => {
      const inactiveUniversity = await University.create({
        name: 'Inactive Security University',
        shortName: 'ISU',
        emailDomain: 'inactive-security-test.edu',
        requestExpiryDays: 90,
        isActive: false,
        settings: { allowPersonalEmails: true, requireEmailVerification: true },
      });

      let error;
      try {
        await authService.register({
          email: 'inactive@inactive-security-test.edu',
          password: 'SecurePass123!',
          fullName: 'Inactive User',
          universityId: inactiveUniversity._id.toString(),
        });
      } catch (err) {
        error = err;
      }
      assert.ok(error, 'Inactive university registration must fail');
      assert.strictEqual(error.statusCode, 400);
      assert.strictEqual(error.code, 'UNIVERSITY_NOT_FOUND');

      const { user } = await authService.register({
        email: 'explicit-role@security-test.edu',
        password: 'SecurePass123!',
        fullName: 'Explicit Student',
        role: 'admin',
        universityId: testUniversityId.toString(),
      });
      assert.strictEqual(user.role, 'student', 'Client-provided role must be ignored');
    });

    await runTest('Duplicate-key race on registration maps to USER_ALREADY_EXISTS', async () => {
      const email = 'duplicate-race@security-test.edu';
      const payload = {
        email,
        password: 'SecurePass123!',
        fullName: 'Duplicate Race User',
        universityId: testUniversityId.toString(),
      };
      await authService.register(payload);

      const originalFindOne = User.findOne;
      User.findOne = async () => null;
      try {
        let error;
        try {
          await authService.register(payload);
        } catch (err) {
          error = err;
        }
        assert.ok(error, 'Duplicate race registration must fail');
        assert.strictEqual(error.statusCode, 400);
        assert.strictEqual(error.code, 'USER_ALREADY_EXISTS');
      } finally {
        User.findOne = originalFindOne;
      }
    });

    await runTest('Refresh rejects an inactive university without issuing new credentials', async () => {
      const email = 'inactive-refresh@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const user = await User.findOne({ email });

      try {
        await University.updateOne({ _id: testUniversityId }, { $set: { isActive: false } });
        let error;
        try {
          await authService.refresh(loginResult.refreshToken);
        } catch (err) {
          error = err;
        }
        assert.ok(error, 'Refresh must fail for an inactive university');
        assert.strictEqual(error.statusCode, 400);
        assert.strictEqual(error.code, 'UNIVERSITY_NOT_FOUND');

        const activeTokens = await RefreshToken.countDocuments({
          userId: user._id,
          isRevoked: false,
        });
        assert.strictEqual(activeTokens, 0, 'No new active refresh token may be issued');
      } finally {
        await University.updateOne({ _id: testUniversityId }, { $set: { isActive: true } });
      }
    });

    await runTest('Family revocation invalidates access tokens carrying the family claim', async () => {
      const email = 'family-access-revocation@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const accessPayload = jwt.verify(loginResult.accessToken, env.jwtAccessSecret);
      assert.ok(accessPayload.familyId, 'Access token must include familyId');

      const refreshPayload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      const tokenDoc = await RefreshToken.findOne({ tokenId: refreshPayload.jti });
      await RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId);

      await expectsAuthError(authService.verifyAccessToken(loginResult.accessToken), 'TOKEN_REVOKED');
    });

    await runTest('Unverified account cannot use manually issued access token (AUTH-01)', async () => {
      const email = 'unverified-access@security-test.edu';
      const { user } = await authService.register({
        email,
        password: 'SecurePass123!',
        fullName: 'Unverified Access User',
        universityId: testUniversityId.toString(),
      });

      const token = jwt.sign(
        {
          userId: user.id.toString(),
          role: user.role,
          universityId: user.universityId.toString(),
          tkv: 0,
        },
        env.jwtAccessSecret,
        { expiresIn: '15m' }
      );

      await expectsAuthError(authService.verifyAccessToken(token), 'EMAIL_NOT_VERIFIED');
    });

    await runTest('Deterministic barrier: revocation after final family check still blocks returned access token', async () => {
      const email = 'race-barrier@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const refreshPayload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      const tokenDoc = await RefreshToken.findOne({ tokenId: refreshPayload.jti });

      const originalIsActive = RefreshTokenFamily.isActive;
      let callCount = 0;

      RefreshTokenFamily.isActive = async function (familyId) {
        callCount += 1;
        const active = await originalIsActive.call(this, familyId);
        if (callCount === 2) {
          // Simulate a revocation committing after the service's final check,
          // before the response returns the newly signed tokens.
          await RefreshToken.revokeFamily(familyId, tokenDoc.userId);
        }
        return active;
      };

      try {
        const rotated = await authService.refresh(loginResult.refreshToken);
        await expectsAuthError(authService.verifyAccessToken(rotated.accessToken), 'TOKEN_REVOKED');
        await expectsAuthError(authService.refresh(rotated.refreshToken), [
          'TOKEN_REVOKED',
          'TOKEN_REUSE_DETECTED',
        ]);
      } finally {
        RefreshTokenFamily.isActive = originalIsActive;
      }
    });

    await runTest('Refresh reuse authoritatively revokes family and blocks successor tokens', async () => {
      const email = 'reuse@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const rotated = await authService.refresh(loginResult.refreshToken);

      const newPayload = jwt.verify(rotated.refreshToken, env.jwtRefreshSecret);
      const newDoc = await RefreshToken.findOne({ tokenId: newPayload.jti });
      assert.ok(newDoc && !newDoc.isRevoked);
      assert.strictEqual(newDoc.tokenVersion, 0);

      await expectsAuthError(authService.refresh(loginResult.refreshToken), 'TOKEN_REUSE_DETECTED');

      const familyDoc = await RefreshTokenFamily.findOne({ familyId: newDoc.family });
      assert.ok(familyDoc, 'Family document should exist');
      assert.ok(familyDoc.revokedAt, 'Family revokedAt must be set');

      const tokens = await RefreshToken.find({ family: newDoc.family });
      assert.ok(tokens.every((t) => t.isRevoked), 'All family tokens must be marked revoked');

      await expectsAuthError(authService.refresh(rotated.refreshToken), [
        'TOKEN_REUSE_DETECTED',
        'TOKEN_REVOKED',
      ]);
    });

    await runTest('Authoritative family revocation alone blocks refresh even if token isRevoked=false', async () => {
      const email = 'family-revoked@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const payload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      const tokenDoc = await RefreshToken.findOne({ tokenId: payload.jti });

      await RefreshTokenFamily.updateOne(
        { familyId: tokenDoc.family },
        { $set: { revokedAt: new Date() } }
      );

      await expectsAuthError(authService.refresh(loginResult.refreshToken), 'TOKEN_REUSE_DETECTED');

      const refreshedTokenDoc = await RefreshToken.findOne({ tokenId: payload.jti });
      assert.ok(refreshedTokenDoc.isRevoked, 'Token should be revoked after family check');
    });

    await runTest('Missing family document fails closed (legacy tokens must re-login)', async () => {
      const email = 'missing-family@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const payload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      const tokenDoc = await RefreshToken.findOne({ tokenId: payload.jti });

      await RefreshTokenFamily.deleteOne({ familyId: tokenDoc.family });

      await expectsAuthError(authService.refresh(loginResult.refreshToken), 'TOKEN_REUSE_DETECTED');
      const familyDoc = await RefreshTokenFamily.findOne({ familyId: tokenDoc.family });
      assert.ok(familyDoc && familyDoc.revokedAt, 'Family should be recreated as revoked');
    });

    await runTest('Concurrent refresh of same token: at most one succeeds and family ends revoked', async () => {
      const email = 'concurrent-same@security-test.edu';
      const loginResult = await createVerifiedUser(email);

      const results = await Promise.allSettled([
        authService.refresh(loginResult.refreshToken),
        authService.refresh(loginResult.refreshToken),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      assert.ok(fulfilled.length <= 1, 'At most one concurrent refresh may succeed');
      assert.ok(rejected.length >= 1, 'At least one concurrent refresh must fail');

      for (const r of rejected) {
        assert.ok(['TOKEN_REUSE_DETECTED', 'TOKEN_REVOKED'].includes(r.reason.code), r.reason.code);
      }

      const payload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      const tokenDoc = await RefreshToken.findOne({ tokenId: payload.jti });
      const familyDoc = await RefreshTokenFamily.findOne({ familyId: tokenDoc.family });
      assert.ok(familyDoc && familyDoc.revokedAt, 'Family must end up revoked');

      if (fulfilled.length === 1) {
        const winnerToken = fulfilled[0].value.refreshToken;
        await expectsAuthError(authService.refresh(winnerToken), [
          'TOKEN_REUSE_DETECTED',
          'TOKEN_REVOKED',
        ]);
      }
    });

    await runTest('Refresh racing family revocation never leaves family active', async () => {
      const email = 'race-revoke@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const payload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      const tokenDoc = await RefreshToken.findOne({ tokenId: payload.jti });

      const [refreshResult] = await Promise.allSettled([
        authService.refresh(loginResult.refreshToken),
        RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId),
      ]);

      const familyDoc = await RefreshTokenFamily.findOne({ familyId: tokenDoc.family });
      assert.ok(familyDoc && familyDoc.revokedAt, 'Family must be revoked');
      const activeTokens = await RefreshToken.countDocuments({
        family: tokenDoc.family,
        isRevoked: false,
      });
      assert.strictEqual(activeTokens, 0, 'No active token may remain in a revoked family');

      if (refreshResult.status === 'fulfilled') {
        await expectsAuthError(authService.refresh(refreshResult.value.refreshToken), [
          'TOKEN_REUSE_DETECTED',
          'TOKEN_REVOKED',
        ]);
      } else {
        assert.ok(
          ['TOKEN_REUSE_DETECTED', 'TOKEN_REVOKED'].includes(refreshResult.reason.code),
          refreshResult.reason.code
        );
      }
    });

    await runTest('Security events are recorded without raw tokens, passwords, or email PII', async () => {
      const email = 'activity-security@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      await authService.logout(loginResult.refreshToken);
      await expectsAuthError(authService.refresh(loginResult.refreshToken), 'TOKEN_REUSE_DETECTED');

      const logs = await ActivityLog.find({
        action: { $in: ['LOGOUT', 'TOKEN_REUSE_DETECTED'] },
      }).lean();
      assert.ok(logs.length >= 2, 'Expected logout and reuse activity logs');

      const serialized = JSON.stringify(logs);
      assert.ok(!serialized.includes(email), 'Activity logs must not contain email PII');
      assert.ok(!serialized.includes('SecurePass123!'), 'Activity logs must not contain passwords');
      assert.ok(!serialized.includes(loginResult.refreshToken), 'Activity logs must not contain raw tokens');
    });

    await runTest('Legacy refresh token without tkv/snapshot still works at version 0', async () => {
      const email = 'legacy-refresh@security-test.edu';
      const loginResult = await createVerifiedUser(email);
      const user = await User.findOne({ email });

      // Simulate legacy token document: remove tokenVersion snapshot and issue JWT without tkv
      const payload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      await RefreshToken.updateOne(
        { tokenId: payload.jti },
        { $unset: { tokenVersion: 1 } }
      );
      const legacyJwt = jwt.sign(
        { jti: payload.jti, userId: payload.userId, universityId: payload.universityId },
        env.jwtRefreshSecret,
        { expiresIn: '7d' }
      );

      const refreshed = await authService.refresh(legacyJwt);
      assert.ok(refreshed.accessToken && refreshed.refreshToken);

      const newPayload = jwt.verify(refreshed.refreshToken, env.jwtRefreshSecret);
      assert.strictEqual(newPayload.tkv, 0);
      const newDoc = await RefreshToken.findOne({ tokenId: newPayload.jti });
      assert.strictEqual(newDoc.tokenVersion, 0);
      assert.strictEqual(newDoc.userId.toString(), user._id.toString());
    });
  } catch (err) {
    console.error('Fatal error:', err);
    failed++;
  } finally {
    if (mongoose.connection.readyState === 1) {
      if (databaseUri) {
        const { validateTestDatabase } = await import('../../shared/utils/testDatabaseGuard.js');
        validateTestDatabase(databaseUri);
      }
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
    console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
    process.exit(failed > 0 ? 1 : 0);
  }
})();
