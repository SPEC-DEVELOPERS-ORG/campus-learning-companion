import mongoose from 'mongoose';
import request from 'supertest';
import app from '../../app.js';
import { env } from '../../config/env.js';
import { University } from '../academic/university.model.js';
import { User } from './user.model.js';
import { RefreshTokenFamily } from './refreshTokenFamily.model.js';
import * as authService from './auth.service.js';
import { ActivityLog } from '../../shared/models/activityLog.model.js';
import {
  recordActivity,
  recordActivityBestEffort,
} from '../../shared/services/activityLog.service.js';
import { getTestDatabaseUri, validateTestDatabase } from '../../shared/utils/testDatabaseGuard.js';

const SENSITIVE_PERSISTENCE_ERROR =
  'mongodb://persist-user:PERSIST_SECRET@db.internal.example:27017/campus email=leak-persist@example.edu password=LeakPass123! token=persist-secret';
const SENSITIVE_SCHEDULE_ERROR =
  'mongodb://schedule-user:SCHEDULE_SECRET@db.internal.example:27017/campus email=leak-schedule@example.edu token=schedule-secret';
const SENSITIVE_FAMILY_LOOKUP_ERROR =
  'mongodb://lookup-user:LOOKUP_SECRET@db.internal.example:27017/campus familyId=00000000-0000-4000-8000-000000000000 token=lookup-secret';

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

function parseLogLines(lines) {
  return lines.flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

function assertFamilyLookupDiagnostic(errorLines, expectedAction) {
  const serialized = errorLines.join('\n');
  const diagnostics = parseLogLines(errorLines).filter(
    (entry) => entry?.event === 'ACTIVITY_FAMILY_LOOKUP_FAILED'
  );
  assert(diagnostics.length === 1, 'Fixed family lookup failure event must be emitted once');
  assert(diagnostics[0].action === expectedAction, 'Action must be a trusted constant');
  assert(!('error' in diagnostics[0]), 'Raw error must not be logged');
  assert(!serialized.includes(SENSITIVE_FAMILY_LOOKUP_ERROR), 'Diagnostics must not contain raw error text');
  assert(!serialized.includes('db.internal.example'), 'Diagnostics must not contain database topology');
  assert(!serialized.includes('LOOKUP_SECRET'), 'Diagnostics must not contain credentials');
  assert(!serialized.includes('token=lookup-secret'), 'Diagnostics must not contain tokens');
}

async function waitForActivityLog(query, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const log = await ActivityLog.findOne(query).lean();
    if (log) {
      return log;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return null;
}

async function runWithDelayedActivityCreate(fn) {
  const originalCreate = ActivityLog.create;
  const capturedEntries = [];
  let resolveCreate;
  let timer;

  ActivityLog.create = (entry) => {
    capturedEntries.push(entry);
    return new Promise((resolve) => {
      resolveCreate = resolve;
      timer = setTimeout(() => resolve({ _id: new mongoose.Types.ObjectId() }), 2000);
    });
  };

  const startedAt = Date.now();
  try {
    const outcome = await fn();
    return {
      outcome,
      capturedEntries,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
    if (resolveCreate) {
      resolveCreate({ _id: new mongoose.Types.ObjectId() });
    }
    ActivityLog.create = originalCreate;
  }
}

async function runWithFamilyLookupFailure(fn) {
  const originalFindOne = RefreshTokenFamily.findOne;
  const originalError = console.error;
  const errorLines = [];
  let attempts = 0;

  RefreshTokenFamily.findOne = function findOne(filter, ...args) {
    if (filter && Object.keys(filter).length === 1 && filter.familyId) {
      attempts += 1;
      return {
        select() {
          return this;
        },
        lean() {
          return Promise.reject(new Error(SENSITIVE_FAMILY_LOOKUP_ERROR));
        },
      };
    }
    return originalFindOne.call(this, filter, ...args);
  };
  console.error = (msg) => errorLines.push(String(msg));

  try {
    const outcome = await fn();
    return { outcome, attempts, errorLines };
  } finally {
    RefreshTokenFamily.findOne = originalFindOne;
    console.error = originalError;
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

    await test('ActivityLog schema matches the DEC-14 contract', async () => {
      const schema = ActivityLog.schema;
      const paths = schema.paths;

      assert(schema.get('collection') === 'activityLogs', 'Collection must be activityLogs');
      assert(paths.universityId?.options.required, 'universityId must be required');
      assert(paths.actorUserId?.options.required, 'actorUserId must be required');
      assert(paths.actorUserId?.options.ref === 'User', 'actorUserId must ref User');
      assert(paths.action?.options.required, 'action must be required');
      assert(paths.targetId?.instance === 'ObjectId', 'targetId must be ObjectId');
      assert(!paths.targetType?.options.required, 'targetType must be optional');
      assert(!paths.targetId?.options.required, 'targetId must be optional');
      assert(!paths.reason?.options.required, 'reason must be optional');
      assert(!paths.requestId?.options.required, 'requestId must be optional');
      assert(paths.createdAt, 'createdAt must exist');
      assert(!paths.updatedAt, 'updatedAt must not exist');
      for (const unsupported of ['actorId', 'entityType', 'entityId', 'metadata', 'ipAddress', 'userAgent']) {
        assert(!paths[unsupported], `${unsupported} must not exist on the schema`);
      }

      const indexes = schema.indexes().map(([fields]) => JSON.stringify(fields)).sort();
      const expected = [
        JSON.stringify({ universityId: 1, createdAt: -1 }),
        JSON.stringify({ actorUserId: 1, createdAt: -1 }),
      ].sort();
      assert(
        JSON.stringify(indexes) === JSON.stringify(expected),
        `Expected only DEC-14 indexes, got ${indexes.join(', ')}`
      );
    });

    await test('Register logs USER_REGISTERED with canonical fields and request context', async () => {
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
        targetId: res.body.data.user.id,
      }).lean();
      assert(log, 'USER_REGISTERED activity log must exist');
      assert(log.universityId.toString() === universityId.toString(), 'University ID must be recorded');
      assert(log.actorUserId.toString() === res.body.data.user.id, 'actorUserId must be recorded');
      assert(log.targetType === 'User', 'targetType must be recorded');
      assert(log.targetId.toString() === res.body.data.user.id, 'targetId must be recorded');
      assert(log.requestId === 'activity-register-req', 'Request ID must be recorded');
      assert(log.createdAt && !log.updatedAt, 'Only createdAt may be generated');
      assert(!('metadata' in log), 'metadata must not be stored');
      assert(!('ipAddress' in log), 'ipAddress must not be stored');
      assert(!('userAgent' in log), 'userAgent must not be stored');
      assert(!JSON.stringify(log).includes(email), 'Log must not contain email PII');
      assert(!JSON.stringify(log).includes('SecurePass123!'), 'Log must not contain password');
      assert(!JSON.stringify(log).includes('verificationToken'), 'Log must not contain verification token');
    });

    await test('Known-user login success and failure log canonical fields without credential leakage', async () => {
      const email = 'activity-login@activity-test.edu';
      const password = 'SecurePass123!';
      const user = await User.create({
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

      const failLog = await waitForActivityLog({
        action: 'LOGIN_FAILED',
        requestId: 'activity-login-fail',
      });
      assert(failLog, 'LOGIN_FAILED log must exist');
      assert(failLog.actorUserId.toString() === user._id.toString(), 'Known failed login must attribute actor');
      assert(failLog.targetType === 'User', 'Known failed login must target the user');
      assert(failLog.targetId.toString() === user._id.toString(), 'Known failed login must target user ID');
      assert(failLog.reason === 'INVALID_CREDENTIALS', 'Failure reason must be recorded');
      assert(!JSON.stringify(failLog).includes(email), 'Failure log must not contain email PII');
      assert(!JSON.stringify(failLog).includes(password), 'Failure log must not contain password');

      const loginRes = await request(app)
        .post('/api/v1/auth/login')
        .set('x-request-id', 'activity-login-success')
        .send({ email, password, universityId: universityId.toString(), deviceInfo: 'jest-device' })
        .expect(200);

      const successLog = await waitForActivityLog({
        action: 'LOGIN_SUCCESS',
        requestId: 'activity-login-success',
      });
      assert(successLog, 'LOGIN_SUCCESS log must exist');
      assert(successLog.actorUserId.toString() === user._id.toString(), 'actorUserId must be recorded');
      assert(successLog.targetType === 'User', 'targetType must be recorded');
      assert(successLog.targetId.toString() === user._id.toString(), 'targetId must be recorded');
      assert(!JSON.stringify(successLog).includes(loginRes.body.data.accessToken), 'Log must not contain access token');
      assert(!('refreshToken' in loginRes.body.data), 'Login response must not expose refresh token');
      assert(!JSON.stringify(successLog).includes(password), 'Log must not contain password');
    });

    await test('Known-user failed login schedules ActivityLog without awaiting persistence', async () => {
      const email = 'activity-login-nonblocking@activity-test.edu';
      const password = 'SecurePass123!';
      const user = await User.create({
        email,
        password,
        fullName: 'Activity Nonblocking Login',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      const { outcome: res, capturedEntries, elapsedMs } = await runWithDelayedActivityCreate(() =>
        request(app)
          .post('/api/v1/auth/login')
          .set('x-request-id', 'activity-login-nonblocking')
          .send({ email, password: 'WrongPass123!', universityId: universityId.toString() })
          .expect(401)
      );

      assert(elapsedMs < 1000, `Login response waited for delayed ActivityLog write (${elapsedMs}ms)`);
      assert(res.body.error.code === 'INVALID_CREDENTIALS', 'Generic invalid credentials error must be preserved');
      assert(res.body.error.message === 'Invalid credentials', 'Error message must remain generic');
      assert(capturedEntries.length === 1, 'Exactly one LOGIN_FAILED event must be scheduled');
      const entry = capturedEntries[0];
      assert(entry.action === 'LOGIN_FAILED', 'Action must be LOGIN_FAILED');
      assert(entry.actorUserId.toString() === user._id.toString(), 'Known user must be attributed');
      assert(entry.targetId.toString() === user._id.toString(), 'Target must be the user');
      assert(entry.reason === 'INVALID_CREDENTIALS', 'Failure reason must be recorded');
      assert(!JSON.stringify(entry).includes(email), 'Scheduled event must not contain email PII');
      assert(!JSON.stringify(entry).includes(password), 'Scheduled event must not contain password');
    });

    await test('Unverified-email login schedules ActivityLog without awaiting persistence', async () => {
      const email = 'activity-unverified-nonblocking@activity-test.edu';
      const password = 'SecurePass123!';
      const user = await User.create({
        email,
        password,
        fullName: 'Activity Nonblocking Unverified',
        role: 'student',
        universityId,
        emailVerified: false,
      });

      const { outcome: res, capturedEntries, elapsedMs } = await runWithDelayedActivityCreate(() =>
        request(app)
          .post('/api/v1/auth/login')
          .set('x-request-id', 'activity-unverified-nonblocking')
          .send({ email, password, universityId: universityId.toString() })
          .expect(401)
      );

      assert(elapsedMs < 1000, `Login response waited for delayed ActivityLog write (${elapsedMs}ms)`);
      assert(res.body.error.code === 'EMAIL_NOT_VERIFIED', 'Unverified email error must be preserved');
      assert(capturedEntries.length === 1, 'Exactly one LOGIN_FAILED event must be scheduled');
      const entry = capturedEntries[0];
      assert(entry.action === 'LOGIN_FAILED', 'Action must be LOGIN_FAILED');
      assert(entry.actorUserId.toString() === user._id.toString(), 'Known user must be attributed');
      assert(entry.targetId.toString() === user._id.toString(), 'Target must be the user');
      assert(entry.reason === 'EMAIL_NOT_VERIFIED', 'Failure reason must be recorded');
      assert(!JSON.stringify(entry).includes(password), 'Scheduled event must not contain password');
    });

    await test('Rejected ActivityLog persistence does not change login failures or cause unhandled rejections', async () => {
      const password = 'SecurePass123!';
      const verifiedEmail = 'activity-rejected-verified@activity-test.edu';
      const unverifiedEmail = 'activity-rejected-unverified@activity-test.edu';
      await User.create({
        email: verifiedEmail,
        password,
        fullName: 'Activity Rejected Verified',
        role: 'student',
        universityId,
        emailVerified: true,
      });
      await User.create({
        email: unverifiedEmail,
        password,
        fullName: 'Activity Rejected Unverified',
        role: 'student',
        universityId,
        emailVerified: false,
      });

      const originalCreate = ActivityLog.create;
      const originalError = console.error;
      const errorLines = [];
      let unhandled = null;
      const onUnhandled = (reason) => {
        unhandled = reason;
      };

      ActivityLog.create = () => Promise.reject(new Error(SENSITIVE_PERSISTENCE_ERROR));
      console.error = (msg) => errorLines.push(String(msg));
      process.on('unhandledRejection', onUnhandled);

      try {
        const wrongPasswordRes = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: verifiedEmail, password: 'WrongPass123!', universityId: universityId.toString() })
          .expect(401);
        const unverifiedRes = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: unverifiedEmail, password, universityId: universityId.toString() })
          .expect(401);

        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setTimeout(resolve, 20));

        assert(wrongPasswordRes.body.error.code === 'INVALID_CREDENTIALS', 'Wrong password response must not change');
        assert(unverifiedRes.body.error.code === 'EMAIL_NOT_VERIFIED', 'Unverified email response must not change');
        assert(unhandled === null, `Unexpected unhandled rejection: ${unhandled}`);
        const serialized = errorLines.join('\n');
        assert(serialized.includes('Failed to record activity log'), 'Persistence failure must be diagnosed safely');
        const diagnostics = parseLogLines(errorLines).filter(
          (entry) => entry?.event === 'ACTIVITY_LOG_PERSISTENCE_FAILED'
        );
        assert(diagnostics.length >= 1, 'Fixed persistence failure event must be emitted');
        assert(diagnostics.every((entry) => entry.action === 'LOGIN_FAILED'), 'Action must be a trusted constant');
        assert(diagnostics.every((entry) => !('error' in entry)), 'Raw error must not be logged');
        assert(!serialized.includes(SENSITIVE_PERSISTENCE_ERROR), 'Diagnostics must not contain raw error text');
        assert(!serialized.includes('db.internal.example'), 'Diagnostics must not contain database topology');
        assert(!serialized.includes('PERSIST_SECRET'), 'Diagnostics must not contain credentials');
        assert(!serialized.includes(verifiedEmail), 'Diagnostics must not contain email PII');
        assert(!serialized.includes(unverifiedEmail), 'Diagnostics must not contain email PII');
        assert(!serialized.includes(password), 'Diagnostics must not contain passwords');
        assert(!serialized.includes('WrongPass123!'), 'Diagnostics must not contain passwords');
      } finally {
        process.removeListener('unhandledRejection', onUnhandled);
        ActivityLog.create = originalCreate;
        console.error = originalError;
      }
    });

    await test('recordActivityBestEffort diagnostics exclude arbitrary rejection messages', async () => {
      const originalError = console.error;
      const errorLines = [];
      console.error = (msg) => errorLines.push(String(msg));

      try {
        recordActivityBestEffort({
          universityId,
          actorUserId: new mongoose.Types.ObjectId(),
          action: 'LOGIN_FAILED',
          targetType: 'User',
          targetId: new mongoose.Types.ObjectId(),
          context: {
            requestId: {
              toString() {
                throw new Error(SENSITIVE_SCHEDULE_ERROR);
              },
            },
          },
        });
        await new Promise((resolve) => setImmediate(resolve));
      } finally {
        console.error = originalError;
      }

      const serialized = errorLines.join('\n');
      const diagnostics = parseLogLines(errorLines).filter(
        (entry) => entry?.event === 'ACTIVITY_LOG_SCHEDULE_FAILED'
      );
      assert(diagnostics.length === 1, 'Fixed schedule failure event must be emitted once');
      assert(diagnostics[0].action === 'LOGIN_FAILED', 'Action must be a trusted constant');
      assert(!('error' in diagnostics[0]), 'Raw error must not be logged');
      assert(serialized.includes('Failed to schedule activity log'), 'Schedule failure diagnostic must be emitted');
      assert(!serialized.includes(SENSITIVE_SCHEDULE_ERROR), 'Diagnostics must not contain raw error text');
      assert(!serialized.includes('db.internal.example'), 'Diagnostics must not contain database topology');
      assert(!serialized.includes('SCHEDULE_SECRET'), 'Diagnostics must not contain credentials');
      assert(!serialized.includes('token=schedule-secret'), 'Diagnostics must not contain tokens');
    });

    await test('Unknown-user login creates no ActivityLog and logs bounded warning without PII', async () => {
      const email = 'unknown-activity-user@activity-test.edu';
      const password = 'UnknownPass123!';
      const invalidRequestId = `bad;request-id;email=${email};password=${password};token=unknown-secret-token`;
      const oversizedRequestId = 'u'.repeat(101);
      const invalidUniversityId = `bad;university-id;email=${email};token=unknown-secret-token`;
      const beforeCount = await ActivityLog.countDocuments({});
      const capturedWarnings = [];
      const originalWarn = console.warn;
      console.warn = (msg) => capturedWarnings.push(String(msg));

      try {
        await request(app)
          .post('/api/v1/auth/login')
          .set('x-request-id', 'activity-unknown-req')
          .send({ email, password, universityId: universityId.toString() })
          .expect(401);

        const originalFindOne = User.findOne;
        User.findOne = () => ({ select: () => Promise.resolve(null) });
        try {
          for (const scenario of [
            { universityId: invalidUniversityId, requestId: invalidRequestId },
            { universityId: universityId.toString(), requestId: oversizedRequestId },
          ]) {
            let directError;
            try {
              await authService.login(
                { email, password, universityId: scenario.universityId },
                { requestId: scenario.requestId }
              );
            } catch (error) {
              directError = error;
            }
            assert(directError?.code === 'INVALID_CREDENTIALS', 'Unknown-user error must remain generic');
          }
        } finally {
          User.findOne = originalFindOne;
        }
      } finally {
        console.warn = originalWarn;
      }

      assert(
        (await ActivityLog.countDocuments({})) === beforeCount,
        'Unknown-user login must not create ActivityLog documents'
      );

      const warningLines = capturedWarnings.filter((line) => line.includes('AUTH_LOGIN_UNKNOWN_USER'));
      assert(warningLines.length === 3, 'Each unknown-user login must emit one structured warning');
      const payloads = warningLines.map((line) => JSON.parse(line));
      assert(
        payloads.every((payload) => payload.event === 'AUTH_LOGIN_UNKNOWN_USER'),
        'Warning must use the fixed unknown-user event code'
      );
      assert(
        payloads.every((payload) => payload.reason === 'INVALID_CREDENTIALS'),
        'Warning must use the fixed failure reason'
      );
      assert(payloads[0].requestId === 'activity-unknown-req', 'Valid request ID must be logged');
      assert(payloads[0].universityId === universityId.toString(), 'Valid university ID must be logged');
      assert(payloads[1].requestId === null, 'Invalid request ID must not be logged');
      assert(payloads[1].universityId === null, 'Invalid university ID must not be logged');
      assert(payloads[2].requestId === null, 'Oversized request ID must not be logged');
      assert(payloads[2].universityId === universityId.toString(), 'Valid university ID must be logged');

      const serialized = capturedWarnings.join('\n');
      assert(!serialized.includes(email), 'Structured warning must not contain email PII');
      assert(!serialized.includes(password), 'Structured warning must not contain password');
      assert(!serialized.includes(invalidRequestId), 'Invalid request ID must not be logged');
      assert(!serialized.includes(oversizedRequestId), 'Oversized request ID must not be logged');
      assert(!serialized.includes(invalidUniversityId), 'Invalid university ID must not be logged');
      assert(!serialized.includes('unknown-secret-token'), 'Structured warning must not contain tokens');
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
      assert(refreshLog.targetType === 'RefreshTokenFamily', 'Refresh log must target family');
      assert(refreshLog.targetId, 'Family targetId must be recorded');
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
      assert(
        logoutLog.targetId.toString() === refreshLog.targetId.toString(),
        'Logout must reference same family ObjectId'
      );
      assert(!('refreshToken' in refreshRes.body.data), 'Refresh response must not expose refresh token');
    });

    await test('Refresh rotation succeeds and skips ActivityLog when family lookup fails', async () => {
      const email = 'activity-refresh-lookup-fail@activity-test.edu';
      const password = 'SecurePass123!';
      await User.create({
        email,
        password,
        fullName: 'Activity Refresh Lookup Fail',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      const agent = request.agent(app);
      const loginRes = await agent
        .post('/api/v1/auth/login')
        .send({ email, password, universityId: universityId.toString() })
        .expect(200);

      const requestId = 'activity-refresh-lookup-fail';
      const { outcome: refreshRes, attempts, errorLines } = await runWithFamilyLookupFailure(() =>
        agent
          .post('/api/v1/auth/refresh')
          .set('origin', 'http://localhost:5173')
          .set('x-csrf-token', loginRes.body.data.csrfToken)
          .set('x-request-id', requestId)
          .expect(200)
      );

      assert(attempts === 1, `Expected one family lookup, got ${attempts}`);
      assert(refreshRes.body.data.accessToken, 'Refresh must still issue an access token');
      assertFamilyLookupDiagnostic(errorLines, 'TOKEN_REFRESHED');
      const skipped = await ActivityLog.find({ requestId }).lean();
      assert(skipped.length === 0, 'Failed family lookup must skip ActivityLog persistence');

      await agent
        .post('/api/v1/auth/refresh')
        .set('origin', 'http://localhost:5173')
        .set('x-csrf-token', refreshRes.body.data.csrfToken)
        .set('x-request-id', 'activity-refresh-after-lookup-failure')
        .expect(200);
    });

    await test('Token-reuse detection remains a 401 and skips ActivityLog when family lookup fails', async () => {
      const email = 'activity-reuse-lookup-fail@activity-test.edu';
      const password = 'SecurePass123!';
      await User.create({
        email,
        password,
        fullName: 'Activity Reuse Lookup Fail',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      const loginResult = await authService.login({
        email,
        password,
        universityId: universityId.toString(),
        deviceInfo: 'activity-test',
      });
      await authService.logout(loginResult.refreshToken, {
        requestId: 'activity-reuse-setup-logout',
      });

      let reuseError;
      const requestId = 'activity-reuse-lookup-fail';
      const { attempts, errorLines } = await runWithFamilyLookupFailure(async () => {
        try {
          await authService.refresh(loginResult.refreshToken, { requestId });
        } catch (error) {
          reuseError = error;
        }
      });

      assert(attempts === 1, `Expected one family lookup, got ${attempts}`);
      assert(reuseError, 'Token reuse must still be rejected');
      assert(reuseError.code === 'TOKEN_REUSE_DETECTED', `Expected TOKEN_REUSE_DETECTED, got ${reuseError.code}`);
      assert(reuseError.statusCode === 401, `Expected 401, got ${reuseError.statusCode}`);
      assertFamilyLookupDiagnostic(errorLines, 'TOKEN_REUSE_DETECTED');
      const skipped = await ActivityLog.find({ requestId }).lean();
      assert(skipped.length === 0, 'Failed family lookup must skip ActivityLog persistence');
    });

    await test('Logout succeeds and skips ActivityLog when family lookup fails', async () => {
      const email = 'activity-logout-lookup-fail@activity-test.edu';
      const password = 'SecurePass123!';
      const user = await User.create({
        email,
        password,
        fullName: 'Activity Logout Lookup Fail',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      const agent = request.agent(app);
      const loginRes = await agent
        .post('/api/v1/auth/login')
        .send({ email, password, universityId: universityId.toString() })
        .expect(200);
      const family = await RefreshTokenFamily.findOne({ userId: user._id }).lean();
      assert(family, 'Login must create a refresh token family');

      const requestId = 'activity-logout-lookup-fail';
      const { outcome: logoutRes, attempts, errorLines } = await runWithFamilyLookupFailure(() =>
        agent
          .post('/api/v1/auth/logout')
          .set('origin', 'http://localhost:5173')
          .set('x-csrf-token', loginRes.body.data.csrfToken)
          .set('x-request-id', requestId)
          .expect(200)
      );

      assert(attempts === 1, `Expected one family lookup, got ${attempts}`);
      assert(logoutRes.body.data.message === 'Logged out successfully', 'Logout response must remain successful');
      assertFamilyLookupDiagnostic(errorLines, 'LOGOUT');
      const skipped = await ActivityLog.find({ requestId }).lean();
      assert(skipped.length === 0, 'Failed family lookup must skip ActivityLog persistence');
      const revokedFamily = await RefreshTokenFamily.findOne({ familyId: family.familyId }).lean();
      assert(revokedFamily?.revokedAt, 'Logout must still revoke the token family');
    });

    await test('Forgot-password logs anonymous request outside ActivityLog without PII or token leakage', async () => {
      const email = 'activity-forgot@activity-test.edu';
      await User.create({
        email,
        password: 'SecurePass123!',
        fullName: 'Activity Forgot',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      const capturedLogs = [];
      const originalLog = console.log;
      console.log = (msg) => capturedLogs.push(String(msg));
      let res;
      try {
        res = await request(app)
          .post('/api/v1/auth/forgot-password')
          .set('x-request-id', 'activity-forgot-req')
          .send({ email, universityId: universityId.toString() })
          .expect(200);
      } finally {
        console.log = originalLog;
      }

      assert(res.body.data.message.includes('If an account with that email exists'), 'Response must remain generic');
      const activityLogs = await ActivityLog.find({ requestId: 'activity-forgot-req' }).lean();
      assert(activityLogs.length === 0, 'Anonymous reset request must not create falsely attributed ActivityLog');

      const eventLine = capturedLogs.find((line) => line.includes('AUTH_PASSWORD_RESET_REQUESTED'));
      assert(eventLine, 'Structured anonymous reset security event must be emitted');
      const payload = JSON.parse(eventLine);
      assert(payload.level === 'info', 'Anonymous security event must be structured info log');
      assert(payload.event === 'AUTH_PASSWORD_RESET_REQUESTED', 'Event name must be preserved');
      assert(payload.universityId === universityId.toString(), 'University ID must be logged safely');
      assert(payload.requestId === 'activity-forgot-req', 'Request ID must be logged');
      assert(!('actorUserId' in payload), 'Anonymous request must not be attributed to an account');
      assert(!('userId' in payload), 'Anonymous request must not include account identifiers');
      assert(!('targetId' in payload), 'Anonymous request must not include target identifiers');
      assert(!eventLine.includes(email), 'Security log must not contain email PII');
      assert(!eventLine.includes('passwordResetToken'), 'Security log must not contain reset token');
    });

    await test('Resend-verification logs anonymous request outside ActivityLog without PII or token leakage', async () => {
      const email = 'activity-resend@activity-test.edu';
      await User.create({
        email,
        password: 'SecurePass123!',
        fullName: 'Activity Resend',
        role: 'student',
        universityId,
        emailVerified: false,
      });

      const capturedLogs = [];
      const originalLog = console.log;
      console.log = (msg) => capturedLogs.push(String(msg));
      let res;
      try {
        res = await request(app)
          .post('/api/v1/auth/resend-verification')
          .set('x-request-id', 'activity-resend-req')
          .send({ email, universityId: universityId.toString() })
          .expect(200);
      } finally {
        console.log = originalLog;
      }

      assert(
        res.body.data.message.includes('If an unverified account with that email exists'),
        'Response must remain generic'
      );
      const activityLogs = await ActivityLog.find({ requestId: 'activity-resend-req' }).lean();
      assert(activityLogs.length === 0, 'Anonymous resend request must not create falsely attributed ActivityLog');

      const eventLine = capturedLogs.find((line) => line.includes('AUTH_EMAIL_VERIFICATION_REQUESTED'));
      assert(eventLine, 'Structured anonymous verification security event must be emitted');
      const payload = JSON.parse(eventLine);
      assert(payload.level === 'info', 'Anonymous security event must be structured info log');
      assert(payload.event === 'AUTH_EMAIL_VERIFICATION_REQUESTED', 'Event name must be preserved');
      assert(payload.universityId === universityId.toString(), 'University ID must be logged safely');
      assert(payload.requestId === 'activity-resend-req', 'Request ID must be logged');
      assert(!('actorUserId' in payload), 'Anonymous request must not be attributed to an account');
      assert(!('userId' in payload), 'Anonymous request must not include account identifiers');
      assert(!('targetId' in payload), 'Anonymous request must not include target identifiers');
      assert(!eventLine.includes(email), 'Security log must not contain email PII');
      assert(!eventLine.includes('verificationToken'), 'Security log must not contain verification token');
    });

    await test('Anonymous auth logging drops invalid or oversized request IDs and never logs credentials', async () => {
      const forgotEmail = 'activity-invalid-request-id@activity-test.edu';
      const resendEmail = 'activity-oversized-request-id@activity-test.edu';
      await User.create({
        email: forgotEmail,
        password: 'SecurePass123!',
        fullName: 'Activity Invalid Request ID',
        role: 'student',
        universityId,
        emailVerified: true,
      });
      await User.create({
        email: resendEmail,
        password: 'SecurePass123!',
        fullName: 'Activity Oversized Request ID',
        role: 'student',
        universityId,
        emailVerified: false,
      });

      const invalidRequestId = `bad;request-id;email=${forgotEmail};password=LeakPass123!;token=secret-reset-token`;
      const oversizedRequestId = 'a'.repeat(101);
      const capturedLogs = [];
      const originalLog = console.log;
      console.log = (msg) => capturedLogs.push(String(msg));

      try {
        await request(app)
          .post('/api/v1/auth/forgot-password')
          .set('x-request-id', invalidRequestId)
          .send({ email: forgotEmail, universityId: universityId.toString() })
          .expect(200);
        await request(app)
          .post('/api/v1/auth/resend-verification')
          .set('x-request-id', oversizedRequestId)
          .send({ email: resendEmail, universityId: universityId.toString() })
          .expect(200);
      } finally {
        console.log = originalLog;
      }

      const resetLine = capturedLogs.find((line) => line.includes('AUTH_PASSWORD_RESET_REQUESTED'));
      const resendLine = capturedLogs.find((line) => line.includes('AUTH_EMAIL_VERIFICATION_REQUESTED'));
      assert(resetLine, 'Reset event must still be emitted');
      assert(resendLine, 'Resend event must still be emitted');
      const resetPayload = JSON.parse(resetLine);
      const resendPayload = JSON.parse(resendLine);
      assert(resetPayload.requestId === null, 'Invalid requestId must not be logged');
      assert(resendPayload.requestId === null, 'Oversized requestId must not be logged');
      assert(resetPayload.universityId === universityId.toString(), 'Valid university ID must be retained');
      assert(resendPayload.universityId === universityId.toString(), 'Valid university ID must be retained');
      assert(!resetLine.includes(forgotEmail), 'Security log must not contain email PII');
      assert(!resetLine.includes('LeakPass123!'), 'Security log must not contain passwords');
      assert(!resetLine.includes('secret-reset-token'), 'Security log must not contain reset tokens');
      assert(!resetLine.includes('bad;request-id'), 'Invalid requestId must not be logged');
      assert(!resendLine.includes(resendEmail), 'Security log must not contain email PII');
      assert(!resendLine.includes(oversizedRequestId), 'Oversized requestId must not be logged');
    });

    await test('recordActivity requires actorUserId and bounds optional string fields', async () => {
      const skipped = await recordActivity({
        universityId,
        action: 'USER_REGISTERED',
      });
      assert(skipped === null, 'Events without actorUserId must not be persisted');

      const targetId = new mongoose.Types.ObjectId();
      const log = await recordActivity({
        universityId,
        actorUserId: targetId,
        action: 'USER_REGISTERED',
        targetType: 'User',
        targetId,
        reason: 'r'.repeat(600),
        context: {
          requestId: 'x'.repeat(150),
        },
      });

      assert(log, 'Oversized optional metadata must not drop the audit event');
      assert(log.targetId.equals(targetId), 'targetId must remain an ObjectId');
      assert(log.reason.length === 500, `reason must be truncated to 500, got ${log.reason.length}`);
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
