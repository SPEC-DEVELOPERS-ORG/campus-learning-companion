import 'dotenv/config';

import mongoose from 'mongoose';
import request from 'supertest';
import app from '../../app.js';
import { User } from './user.model.js';
import { University } from '../academic/university.model.js';
import { ActivityLog } from '../../shared/models/activityLog.model.js';
import { env } from '../../config/env.js';
import { getTestDatabaseUri, validateTestDatabase } from '../../shared/utils/testDatabaseGuard.js';
import * as authService from './auth.service.js';

let passed = 0;
let failed = 0;
let databaseUri;
let universityId;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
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

async function createTestUser(email, password) {
  return User.create({
    email,
    password,
    fullName: 'Lifecycle Test User',
    role: 'student',
    universityId,
    emailVerified: true,
  });
}

async function login(email, password) {
  const result = await authService.login({
    email,
    password,
    universityId: universityId.toString(),
  });
  return result;
}

async function setup() {
  const databaseUri = getTestDatabaseUri(env.mongodbUri || undefined);
  await validateTestDatabase(databaseUri);
  await mongoose.connect(databaseUri);

  const university = await University.create({
    name: 'Lifecycle Test University',
    shortName: 'LTU',
    emailDomain: 'lifecycle-test.edu',
    country: 'Test Country',
    requestExpiryDays: 90,
    isActive: true,
    settings: {
      allowPersonalEmails: true,
      requireEmailVerification: true,
    },
  });
  universityId = university._id;

  return databaseUri;
}

(async function run() {
  try {
    databaseUri = await setup();

    await runTest('Password change requires authentication', async () => {
      const res = await request(app)
        .post('/api/v1/auth/change-password')
        .send({
          currentPassword: 'SecurePass123!',
          newPassword: 'NewSecurePass123!',
        });
      assert(res.status === 401, `Expected 401, got ${res.status}`);
      assert(res.body.error.code === 'MISSING_ACCESS_TOKEN', 'Expected MISSING_ACCESS_TOKEN');
    });

    await runTest('Password change rejects wrong current password', async () => {
      const user = await createTestUser('wrong-current@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');
      const res = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          currentPassword: 'WrongPassword123!',
          newPassword: 'NewSecurePass123!',
        });
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      assert(res.body.error.code === 'INVALID_CURRENT_PASSWORD', 'Expected INVALID_CURRENT_PASSWORD');
    });

    await runTest('Password change rejects weak new password', async () => {
      const user = await createTestUser('weak-new@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');
      const res = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          currentPassword: 'SecurePass123!',
          newPassword: 'weak',
        });
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      assert(res.body.error.code === 'VALIDATION_ERROR', 'Expected VALIDATION_ERROR');
    });

    await runTest('Password change rejects same password', async () => {
      const user = await createTestUser('same-password@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');
      const res = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          currentPassword: 'SecurePass123!',
          newPassword: 'SecurePass123!',
        });
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      assert(res.body.error.code === 'NEW_PASSWORD_SAME_AS_CURRENT', 'Expected NEW_PASSWORD_SAME_AS_CURRENT');
    });

    await runTest('Password change updates password and invalidates old access token', async () => {
      const user = await createTestUser('password-change@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');
      const res = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          currentPassword: 'SecurePass123!',
          newPassword: 'NewSecurePass123!',
        });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(res.body.data.message.includes('Password changed successfully'), 'Unexpected message');

      const userAfter = await User.findById(user._id);
      assert(userAfter.password !== user.password, 'Password should be updated');

      const oldMe = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${loginResult.accessToken}`);
      assert(oldMe.status === 401, `Expected old access token to be rejected, got ${oldMe.status}`);
      assert(oldMe.body.error.code === 'TOKEN_REVOKED', 'Expected TOKEN_REVOKED');

      try {
        await authService.refresh(loginResult.refreshToken);
        throw new Error('Old refresh token should fail');
      } catch (err) {
        assert(err.code === 'TOKEN_REUSE_DETECTED' || err.code === 'TOKEN_REVOKED', 'Expected token revocation error');
      }

      try {
        await authService.login({
          email: user.email,
          password: 'SecurePass123!',
          universityId: universityId.toString(),
        });
        throw new Error('Old password login should fail');
      } catch (err) {
        assert(err.code === 'INVALID_CREDENTIALS', 'Expected INVALID_CREDENTIALS');
      }
    });

    await runTest('Password change invalidates an outstanding password reset token', async () => {
      const user = await createTestUser('password-change-reset@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');

      const { resetToken } = await authService.forgotPassword({
        email: user.email,
        universityId: universityId.toString(),
      });
      assert(typeof resetToken === 'string' && resetToken.length === 64, 'Reset token expected');

      const storedWithToken = await User.findById(user._id).select('+passwordResetToken');
      assert(storedWithToken.passwordResetToken, 'Reset token hash must be stored first');

      const changeRes = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          currentPassword: 'SecurePass123!',
          newPassword: 'NewSecurePass123!',
        });
      assert(changeRes.status === 200, `Expected 200, got ${changeRes.status}`);

      const storedAfter = await User.findById(user._id).select('+passwordResetToken +passwordResetExpires');
      assert(!storedAfter.passwordResetToken, 'Reset token hash must be cleared');
      assert(!storedAfter.passwordResetExpires, 'Reset expiry must be cleared');

      try {
        await authService.resetPassword({ token: resetToken, newPassword: 'AnotherPass123!' });
        throw new Error('Reset with the pre-change token should fail');
      } catch (err) {
        assert(err.code === 'INVALID_RESET_TOKEN', `Expected INVALID_RESET_TOKEN, got ${err.code}`);
      }
    });

    await runTest('Account deletion request is null before creation', async () => {
      const user = await createTestUser('deletion-get@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');
      const res = await request(app)
        .get('/api/v1/auth/account-deletion-request')
        .set('Authorization', `Bearer ${loginResult.accessToken}`);
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(res.body.data.request === null, 'Expected null request');
    });

    await runTest('Account deletion request requires authentication', async () => {
      const res = await request(app)
        .post('/api/v1/auth/account-deletion-request')
        .send({
          confirmation: 'DELETE_MY_ACCOUNT',
        });
      assert(res.status === 401, `Expected 401, got ${res.status}`);
      assert(res.body.error.code === 'MISSING_ACCESS_TOKEN', 'Expected MISSING_ACCESS_TOKEN');
    });

    await runTest('Account deletion request rejects invalid confirmation', async () => {
      const user = await createTestUser('deletion-invalid@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');
      const res = await request(app)
        .post('/api/v1/auth/account-deletion-request')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          confirmation: 'wrong',
        });
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      assert(res.body.error.code === 'VALIDATION_ERROR', 'Expected VALIDATION_ERROR');
    });

    await runTest('Account deletion request creates pending request and prevents duplicate', async () => {
      const user = await createTestUser('deletion-request@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');
      const res = await request(app)
        .post('/api/v1/auth/account-deletion-request')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          confirmation: 'DELETE_MY_ACCOUNT',
          reason: 'Test reason',
        });
      assert(res.status === 201, `Expected 201, got ${res.status}`);
      assert(res.body.data.request.status === 'pending', 'Expected pending status');
      assert(res.body.data.request.reason === 'Test reason', 'Expected reason');

      const duplicate = await request(app)
        .post('/api/v1/auth/account-deletion-request')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          confirmation: 'DELETE_MY_ACCOUNT',
        });
      assert(duplicate.status === 409, `Expected 409, got ${duplicate.status}`);
      assert(duplicate.body.error.code === 'ACCOUNT_DELETION_ALREADY_PENDING', 'Expected duplicate conflict');

      const storedUser = await User.findById(user._id);
      assert(storedUser.accountDeletionRequest.status === 'pending', 'Expected pending request in database');
      assert(await User.findById(user._id), 'User must not be deleted');
    });

    await runTest('Account deletion request can be cancelled', async () => {
      const user = await createTestUser('deletion-cancel@lifecycle-test.edu', 'SecurePass123!');
      const loginResult = await login(user.email, 'SecurePass123!');
      const createRes = await request(app)
        .post('/api/v1/auth/account-deletion-request')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          confirmation: 'DELETE_MY_ACCOUNT',
        });
      assert(createRes.status === 201, `Expected 201, got ${createRes.status}`);

      const cancelRes = await request(app)
        .delete('/api/v1/auth/account-deletion-request')
        .set('Authorization', `Bearer ${loginResult.accessToken}`);
      assert(cancelRes.status === 200, `Expected 200, got ${cancelRes.status}`);
      assert(cancelRes.body.data.request.status === 'cancelled', 'Expected cancelled status');

      const secondCancel = await request(app)
        .delete('/api/v1/auth/account-deletion-request')
        .set('Authorization', `Bearer ${loginResult.accessToken}`);
      assert(secondCancel.status === 400, `Expected 400, got ${secondCancel.status}`);
      assert(secondCancel.body.error.code === 'ACCOUNT_DELETION_NOT_PENDING', 'Expected no pending request');

      const storedUser = await User.findById(user._id);
      assert(storedUser.accountDeletionRequest.status === 'cancelled', 'Expected cancelled in database');
      assert(await User.findById(user._id), 'User must not be deleted');

      const recreateRes = await request(app)
        .post('/api/v1/auth/account-deletion-request')
        .set('Authorization', `Bearer ${loginResult.accessToken}`)
        .send({
          confirmation: 'DELETE_MY_ACCOUNT',
        });
      assert(recreateRes.status === 201, `Expected 201, got ${recreateRes.status}`);
      assert(recreateRes.body.data.request.status === 'pending', 'Expected pending status after recreation');
    });

    const activityLogs = await ActivityLog.find({ action: { $in: ['PASSWORD_CHANGED', 'ACCOUNT_DELETION_REQUESTED', 'ACCOUNT_DELETION_REQUEST_CANCELLED'] } });
    assert(activityLogs.length >= 2, 'Expected activity logs for new actions');
  } catch (error) {
    console.error('Fatal error:', error);
    failed++;
  } finally {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }

  console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
})();
