import mongoose from 'mongoose';
import request from 'supertest';
import app from '../../app.js';
import { env } from '../../config/env.js';
import { University } from '../academic/university.model.js';
import { User } from './user.model.js';
import { ActivityLog } from '../../shared/models/activityLog.model.js';
import { recordActivity } from '../../shared/services/activityLog.service.js';
import { getTestDatabaseUri, validateTestDatabase } from '../../shared/utils/testDatabaseGuard.js';

let passed = 0;
let failed = 0;
let databaseUri;
let universityId;

async function test(name, fn) {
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

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed');
  }
}

(async function run() {
  try {
    databaseUri = getTestDatabaseUri(env.mongodbUri || undefined);
    await mongoose.connect(databaseUri);

    const university = await University.create({
      name: 'Activity Test University',
      shortName: 'ATU',
      emailDomain: 'activity-test.edu',
      country: 'Test Country',
      requestExpiryDays: 90,
      isActive: true,
      settings: {
        allowPersonalEmails: true,
        requireEmailVerification: true,
      },
    });
    universityId = university._id;

    await test('Register logs USER_REGISTERED with request context and ignores client role', async () => {
      const email = 'activity-register@activity-test.edu';
      const res = await request(app)
        .post('/api/v1/auth/register')
        .set('x-request-id', 'activity-register-req')
        .set('user-agent', 'ActivityTestAgent/1.0')
        .send({
          email,
          password: 'SecurePass123!',
          fullName: 'Activity Register',
          universityId: universityId.toString(),
          role: 'admin',
        })
        .expect(201);

      assert(res.body.data.user.role === 'student', 'Client-provided role must be ignored');

      const log = await ActivityLog.findOne({
        action: 'USER_REGISTERED',
        entityId: res.body.data.user.id,
      }).lean();
      assert(log, 'USER_REGISTERED activity log must exist');
      assert(log.universityId.toString() === universityId.toString(), 'University ID must be recorded');
      assert(log.actorId.toString() === res.body.data.user.id, 'Actor ID must be recorded');
      assert(log.metadata.role === 'student', 'Metadata must contain safe role');
      assert(log.requestId === 'activity-register-req', 'Request ID must be recorded');
      assert(log.userAgent === 'ActivityTestAgent/1.0', 'User agent must be recorded');
      assert(log.ipAddress, 'IP address must be recorded');
      assert(!JSON.stringify(log).includes(email), 'Log must not contain email PII');
      assert(!JSON.stringify(log).includes('SecurePass123!'), 'Log must not contain password');
      assert(!JSON.stringify(log).includes('verificationToken'), 'Log must not contain verification token');
    });

    await test('Login success and failure log without password or token leakage', async () => {
      const email = 'activity-login@activity-test.edu';
      const password = 'SecurePass123!';
      await User.create({
        email,
        password,
        fullName: 'Activity Login',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      await request(app)
        .post('/api/v1/auth/login')
        .set('x-request-id', 'activity-login-fail')
        .send({ email, password: 'WrongPass123!', universityId: universityId.toString() })
        .expect(401);

      const failLog = await ActivityLog.findOne({
        action: 'LOGIN_FAILED',
        requestId: 'activity-login-fail',
      }).lean();
      assert(failLog, 'LOGIN_FAILED log must exist');
      assert(failLog.metadata.reason === 'INVALID_CREDENTIALS', 'Failure reason must be recorded');
      assert(!failLog.actorId, 'Failed login must not attach actor');
      assert(!JSON.stringify(failLog).includes(email), 'Failure log must not contain email PII');

      const loginRes = await request(app)
        .post('/api/v1/auth/login')
        .set('x-request-id', 'activity-login-success')
        .send({ email, password, universityId: universityId.toString(), deviceInfo: 'jest-device' })
        .expect(200);

      const successLog = await ActivityLog.findOne({
        action: 'LOGIN_SUCCESS',
        requestId: 'activity-login-success',
      }).lean();
      assert(successLog, 'LOGIN_SUCCESS log must exist');
      assert(successLog.metadata.deviceInfo === 'jest-device', 'Safe device info must be recorded');
      assert(!JSON.stringify(successLog).includes(loginRes.body.data.accessToken), 'Log must not contain access token');
      assert(!('refreshToken' in loginRes.body.data), 'Login response must not expose refresh token');
      assert(!JSON.stringify(successLog).includes(password), 'Log must not contain password');
    });

    await test('Refresh and logout log TOKEN_REFRESHED and LOGOUT at family level', async () => {
      const email = 'activity-refresh@activity-test.edu';
      const password = 'SecurePass123!';
      await User.create({
        email,
        password,
        fullName: 'Activity Refresh',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      const agent = request.agent(app);
      const loginRes = await agent
        .post('/api/v1/auth/login')
        .send({ email, password, universityId: universityId.toString() })
        .expect(200);

      const refreshRes = await agent
        .post('/api/v1/auth/refresh')
        .set('origin', 'http://localhost:5173')
        .set('x-csrf-token', loginRes.body.data.csrfToken)
        .set('x-request-id', 'activity-refresh-req')
        .expect(200);

      const refreshLog = await ActivityLog.findOne({
        action: 'TOKEN_REFRESHED',
        requestId: 'activity-refresh-req',
      }).lean();
      assert(refreshLog, 'TOKEN_REFRESHED log must exist');
      assert(refreshLog.entityType === 'RefreshTokenFamily', 'Refresh log must target family');
      assert(refreshLog.entityId, 'Family ID must be recorded');
      assert(!JSON.stringify(refreshLog).includes(refreshRes.body.data.accessToken), 'Log must not contain access token');

      await agent
        .post('/api/v1/auth/logout')
        .set('origin', 'http://localhost:5173')
        .set('x-csrf-token', refreshRes.body.data.csrfToken)
        .set('x-request-id', 'activity-logout-req')
        .expect(200);

      const logoutLog = await ActivityLog.findOne({
        action: 'LOGOUT',
        requestId: 'activity-logout-req',
      }).lean();
      assert(logoutLog, 'LOGOUT log must exist');
      assert(logoutLog.entityId === refreshLog.entityId, 'Logout must reference same family');
      assert(!('refreshToken' in refreshRes.body.data), 'Refresh response must not expose refresh token');
    });

    await test('Forgot-password logs PASSWORD_RESET_REQUESTED without reset token leakage', async () => {
      const email = 'activity-forgot@activity-test.edu';
      const user = await User.create({
        email,
        password: 'SecurePass123!',
        fullName: 'Activity Forgot',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      await request(app)
        .post('/api/v1/auth/forgot-password')
        .set('x-request-id', 'activity-forgot-req')
        .send({ email, universityId: universityId.toString() })
        .expect(200);

      const log = await ActivityLog.findOne({
        action: 'PASSWORD_RESET_REQUESTED',
        requestId: 'activity-forgot-req',
      }).lean();
      assert(log, 'PASSWORD_RESET_REQUESTED log must exist');
      assert(!log.actorId, 'Unauthenticated reset request must not attach an actor');
      assert(log.entityId === user._id.toString(), 'Reset request must target the account');
      assert(!JSON.stringify(log).includes(email), 'Log must not contain email PII');
      assert(!JSON.stringify(log).includes('passwordResetToken'), 'Log must not contain reset token');
    });

    await test('Resend-verification logs without attributing unauthenticated caller as actor', async () => {
      const email = 'activity-resend@activity-test.edu';
      const user = await User.create({
        email,
        password: 'SecurePass123!',
        fullName: 'Activity Resend',
        role: 'student',
        universityId,
        emailVerified: false,
      });

      await request(app)
        .post('/api/v1/auth/resend-verification')
        .set('x-request-id', 'activity-resend-req')
        .send({ email, universityId: universityId.toString() })
        .expect(200);

      const log = await ActivityLog.findOne({
        action: 'EMAIL_VERIFICATION_REQUESTED',
        requestId: 'activity-resend-req',
      }).lean();
      assert(log, 'EMAIL_VERIFICATION_REQUESTED log must exist');
      assert(!log.actorId, 'Unauthenticated resend request must not attach an actor');
      assert(log.entityId === user._id.toString(), 'Resend request must target the account');
      assert(!JSON.stringify(log).includes(email), 'Log must not contain email PII');
      assert(!JSON.stringify(log).includes('verificationToken'), 'Log must not contain verification token');
    });

    await test('Oversized activity metadata is truncated to the schema limits', async () => {
      const entityId = 'e'.repeat(200);
      const log = await recordActivity({
        universityId,
        action: 'USER_REGISTERED',
        entityType: 'User',
        entityId,
        context: {
          ipAddress: 'i'.repeat(150),
          userAgent: 'u'.repeat(600),
          requestId: 'r'.repeat(150),
        },
      });

      assert(log, 'Oversized metadata must not drop the audit event');
      assert(log.entityId.length === 128, `entityId must be truncated to 128, got ${log.entityId.length}`);
      assert(log.ipAddress.length === 100, `ipAddress must be truncated to 100, got ${log.ipAddress.length}`);
      assert(log.userAgent.length === 500, `userAgent must be truncated to 500, got ${log.userAgent.length}`);
      assert(log.requestId.length === 100, `requestId must be truncated to 100, got ${log.requestId.length}`);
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
    console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
    process.exit(failed > 0 ? 1 : 0);
  }
})();
