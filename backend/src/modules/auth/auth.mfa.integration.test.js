import 'dotenv/config';

import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../../app.js';
import { User } from './user.model.js';
import { RefreshToken } from './refreshToken.model.js';
import { RefreshTokenFamily } from './refreshTokenFamily.model.js';
import { University } from '../academic/university.model.js';
import { ActivityLog } from '../../shared/models/activityLog.model.js';
import { env } from '../../config/env.js';
import { getTestDatabaseUri, validateTestDatabase } from '../../shared/utils/testDatabaseGuard.js';
import * as authService from './auth.service.js';
import { encryptMfaSecret } from './mfa.crypto.js';
import { generateTotp, generateTotpSecret, hashRecoveryCode } from './totp.js';

const PASSWORD = 'SecurePass123!';
const RECOVERY_CODE = 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE';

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

async function expectAuthError(promise, codes) {
  const expected = Array.isArray(codes) ? codes : [codes];
  let error;
  try {
    await promise;
  } catch (err) {
    error = err;
  }
  assert(error, 'Expected an error');
  assert(expected.includes(error.code), `Expected ${expected.join(' or ')}, got ${error.code}`);
  return error;
}

async function createAdmin(email, { withMfa = false, secret = null, recoveryCodes = [] } = {}) {
  const user = await User.create({
    email,
    password: PASSWORD,
    fullName: 'MFA Admin',
    role: 'admin',
    universityId,
    emailVerified: true,
  });

  if (withMfa) {
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          mfaEnabled: true,
          mfaSecret: encryptMfaSecret(secret),
          mfaEnabledAt: new Date(),
          mfaLastUsedTimeStep: -1,
          mfaRecoveryCodes: recoveryCodes.map(hashRecoveryCode),
        },
      }
    );
  }

  return User.findById(user._id);
}

function login(email, password = PASSWORD) {
  return request(app)
    .post('/api/v1/auth/login')
    .send({ email, password, universityId: universityId.toString() });
}

function nextTotp(secret) {
  return generateTotp(secret, { time: Date.now() + 30000 });
}

(async function run() {
  try {
    databaseUri = getTestDatabaseUri(env.mongodbUri || undefined);
    await validateTestDatabase(databaseUri);
    await mongoose.connect(databaseUri);

    const university = await University.create({
      name: 'MFA Test University',
      shortName: 'MTU',
      emailDomain: 'mfa-test.edu',
      country: 'Test Country',
      requestExpiryDays: 90,
      isActive: true,
      settings: {
        allowPersonalEmails: true,
        requireEmailVerification: true,
      },
    });
    universityId = university._id;

    await runTest('Non-Admin login behavior is unchanged', async () => {
      await User.create({
        email: 'student@mfa-test.edu',
        password: PASSWORD,
        fullName: 'Student User',
        role: 'student',
        universityId,
        emailVerified: true,
      });

      const res = await login('student@mfa-test.edu').expect(200);
      assert(typeof res.body.data.accessToken === 'string', 'Student should receive an access token');
      assert(res.body.data.mfaRequired === undefined, 'Student must not receive an MFA challenge');
    });

    await runTest('Admin without MFA receives an enrollment challenge, not tokens', async () => {
      const admin = await createAdmin('admin-enroll@mfa-test.edu');
      const res = await login(admin.email).expect(200);

      assert(res.body.data.mfaEnrollmentRequired === true, 'Enrollment must be required');
      assert(typeof res.body.data.mfaToken === 'string', 'MFA token must be returned');
      assert(res.body.data.accessToken === undefined, 'Access token must not be issued');
      assert(!(res.headers['set-cookie'] || []).some((c) => c.startsWith('refreshToken=')), 'Refresh cookie must not be set');
    });

    await runTest('MFA enrollment starts and rejects an invalid confirmation code', async () => {
      const admin = await createAdmin('admin-start@mfa-test.edu');
      const loginRes = await login(admin.email).expect(200);

      const startRes = await request(app)
        .post('/api/v1/auth/mfa/enroll')
        .send({ mfaToken: loginRes.body.data.mfaToken })
        .expect(200);

      assert(startRes.body.data.secret, 'Secret must be returned');
      assert(startRes.body.data.otpauthUrl.startsWith('otpauth://totp/'), 'otpauth URL must be returned');

      const res = await request(app)
        .post('/api/v1/auth/mfa/enroll/verify')
        .send({ mfaToken: loginRes.body.data.mfaToken, code: '000000' })
        .expect(400);

      assert(res.body.error.code === 'INVALID_MFA_CODE', 'Expected INVALID_MFA_CODE');
    });

    await runTest('MFA enrollment confirmation enables MFA and issues a valid Admin session', async () => {
      const admin = await createAdmin('admin-confirm@mfa-test.edu');
      const loginRes = await login(admin.email).expect(200);
      const mfaToken = loginRes.body.data.mfaToken;

      const startRes = await request(app)
        .post('/api/v1/auth/mfa/enroll')
        .send({ mfaToken })
        .expect(200);

      const secret = startRes.body.data.secret;
      const confirmRes = await request(app)
        .post('/api/v1/auth/mfa/enroll/verify')
        .send({ mfaToken, code: generateTotp(secret) })
        .expect(200);

      assert(Array.isArray(confirmRes.body.data.recoveryCodes), 'Recovery codes must be returned');
      assert(confirmRes.body.data.recoveryCodes.length === 10, 'Ten recovery codes expected');
      assert(typeof confirmRes.body.data.accessToken === 'string', 'Access token expected');
      assert((confirmRes.headers['set-cookie'] || []).some((c) => c.startsWith('refreshToken=')), 'Refresh cookie expected');

      const me = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${confirmRes.body.data.accessToken}`)
        .expect(200);
      assert(me.body.data.user.mfaEnabled === true, 'MFA must be enabled on the profile');

      const stored = await User.findById(admin._id).select('+mfaSecret +mfaRecoveryCodes');
      assert(stored.mfaEnabled === true, 'MFA must be enabled in the database');
      assert(stored.mfaRecoveryCodes.length === 10, 'Recovery code hashes must be stored');
      const json = stored.toJSON();
      assert(json.mfaSecret === undefined, 'MFA secret must not be serialized');
      assert(json.mfaRecoveryCodes === undefined, 'Recovery codes must not be serialized');
    });

    await runTest('Concurrent MFA enrollment confirmation enables MFA exactly once', async () => {
      const admin = await createAdmin('admin-concurrent@mfa-test.edu');
      const loginRes = await login(admin.email).expect(200);
      const mfaToken = loginRes.body.data.mfaToken;

      const startRes = await request(app)
        .post('/api/v1/auth/mfa/enroll')
        .send({ mfaToken })
        .expect(200);

      const code = generateTotp(startRes.body.data.secret);
      const results = await Promise.allSettled([
        authService.confirmMfaEnrollment({ mfaToken, code }),
        authService.confirmMfaEnrollment({ mfaToken, code }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      assert(fulfilled.length === 1, `Exactly one enrollment may succeed, got ${fulfilled.length}`);
      assert(rejected.length === 1, `Exactly one enrollment must fail, got ${rejected.length}`);
      assert(
        ['MFA_ENROLLMENT_CONFLICT', 'MFA_ALREADY_ENABLED', 'INVALID_MFA_TOKEN'].includes(
          rejected[0].reason.code
        ),
        `Expected a conflict or stale challenge error, got ${rejected[0].reason.code}`
      );

      const stored = await User.findById(admin._id);
      assert(stored.mfaEnabled === true, 'MFA must be enabled');
      const activeTokens = await RefreshToken.countDocuments({ userId: admin._id, isRevoked: false });
      assert(activeTokens === 1, `Exactly one active session expected, got ${activeTokens}`);
    });

    await runTest('Admin with MFA receives a verification challenge, not tokens', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-login@mfa-test.edu', { withMfa: true, secret });
      const res = await login(admin.email).expect(200);

      assert(res.body.data.mfaRequired === true, 'MFA must be required');
      assert(typeof res.body.data.mfaToken === 'string', 'MFA token must be returned');
      assert(res.body.data.accessToken === undefined, 'Access token must not be issued');
    });

    await runTest('MFA verification rejects an invalid TOTP code', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-invalid-code@mfa-test.edu', { withMfa: true, secret });
      const loginRes = await login(admin.email).expect(200);

      const res = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: loginRes.body.data.mfaToken, code: '000000' })
        .expect(401);

      assert(res.body.error.code === 'INVALID_MFA_CODE', 'Expected INVALID_MFA_CODE');
      const log = await ActivityLog.findOne({ action: 'MFA_VERIFICATION_FAILED', actorUserId: admin._id }).lean();
      assert(log, 'Failed MFA verification must be audited');
      assert(!JSON.stringify(log).includes(secret), 'MFA secret must not be logged');
    });

    await runTest('MFA verification succeeds and replaying the same TOTP code is rejected', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-valid-code@mfa-test.edu', { withMfa: true, secret });
      const loginRes = await login(admin.email).expect(200);
      const mfaToken = loginRes.body.data.mfaToken;
      const code = generateTotp(secret);

      const res = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken, code })
        .expect(200);

      assert(typeof res.body.data.accessToken === 'string', 'Access token expected after MFA');
      assert((res.headers['set-cookie'] || []).some((c) => c.startsWith('refreshToken=')), 'Refresh cookie expected');

      const replay = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken, code })
        .expect(401);
      assert(replay.body.error.code === 'MFA_CODE_REPLAYED', 'Expected MFA_CODE_REPLAYED');
    });

    await runTest('Recovery codes are single-use', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-recovery@mfa-test.edu', {
        withMfa: true,
        secret,
        recoveryCodes: [RECOVERY_CODE],
      });

      const firstLogin = await login(admin.email).expect(200);
      const firstUse = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: firstLogin.body.data.mfaToken, recoveryCode: RECOVERY_CODE })
        .expect(200);
      assert(typeof firstUse.body.data.accessToken === 'string', 'Recovery code should authenticate');

      const secondLogin = await login(admin.email).expect(200);
      const secondUse = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: secondLogin.body.data.mfaToken, recoveryCode: RECOVERY_CODE })
        .expect(401);
      assert(secondUse.body.error.code === 'INVALID_MFA_CODE', 'Recovery code must be single-use');
    });

    await runTest('Recovery-code regeneration invalidates previous codes', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-regenerate@mfa-test.edu', {
        withMfa: true,
        secret,
        recoveryCodes: [RECOVERY_CODE],
      });
      const loginRes = await login(admin.email).expect(200);
      const verifyRes = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: loginRes.body.data.mfaToken, code: generateTotp(secret) })
        .expect(200);

      const regenerateRes = await request(app)
        .post('/api/v1/auth/mfa/recovery-codes/regenerate')
        .set('Authorization', `Bearer ${verifyRes.body.data.accessToken}`)
        .send({ password: PASSWORD, code: nextTotp(secret) })
        .expect(200);

      assert(regenerateRes.body.data.recoveryCodes.length === 10, 'New recovery codes expected');

      const secondLogin = await login(admin.email).expect(200);
      const oldCode = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: secondLogin.body.data.mfaToken, recoveryCode: RECOVERY_CODE })
        .expect(401);
      assert(oldCode.body.error.code === 'INVALID_MFA_CODE', 'Old recovery code must be invalid');
    });

    await runTest('Recovery-code regeneration rejects recovery-code proof and preserves the set', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-regenerate-recovery@mfa-test.edu', {
        withMfa: true,
        secret,
        recoveryCodes: [RECOVERY_CODE],
      });
      const loginRes = await login(admin.email).expect(200);
      const verifyRes = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: loginRes.body.data.mfaToken, code: generateTotp(secret) })
        .expect(200);

      const regenerateRes = await request(app)
        .post('/api/v1/auth/mfa/recovery-codes/regenerate')
        .set('Authorization', `Bearer ${verifyRes.body.data.accessToken}`)
        .send({ password: PASSWORD, recoveryCode: RECOVERY_CODE })
        .expect(400);
      assert(regenerateRes.body.error.code === 'VALIDATION_ERROR', 'Recovery code must not be accepted as proof');

      const stored = await User.findById(admin._id).select('+mfaRecoveryCodes');
      assert(stored.mfaRecoveryCodes.length === 1, 'Existing recovery codes must be preserved');
      assert(
        stored.mfaRecoveryCodes[0] === hashRecoveryCode(RECOVERY_CODE),
        'Recovery code must not be consumed'
      );
    });

    await runTest('MFA disable requires password and MFA code and invalidates the session', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-disable@mfa-test.edu', { withMfa: true, secret });
      const loginRes = await login(admin.email).expect(200);
      const verifyRes = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: loginRes.body.data.mfaToken, code: generateTotp(secret) })
        .expect(200);

      const disableRes = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .set('Authorization', `Bearer ${verifyRes.body.data.accessToken}`)
        .send({ password: PASSWORD, code: nextTotp(secret) })
        .expect(200);

      assert(disableRes.body.data.message.includes('MFA disabled'), 'Disable message expected');
      const stored = await User.findById(admin._id);
      assert(stored.mfaEnabled === false, 'MFA must be disabled');

      const nextLogin = await login(admin.email).expect(200);
      assert(nextLogin.body.data.mfaEnrollmentRequired === true, 'Admin must be required to enroll again');
    });

    await runTest('MFA disable accepts a recovery code and rejects reuse or invalid codes', async () => {
      const secret = generateTotpSecret();
      const secondRecoveryCode = 'BBBBB-CCCCC-DDDDD-EEEEE';
      const admin = await createAdmin('admin-disable-recovery@mfa-test.edu', {
        withMfa: true,
        secret,
        recoveryCodes: [RECOVERY_CODE, secondRecoveryCode],
      });

      const loginRes = await login(admin.email).expect(200);
      const verifyRes = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: loginRes.body.data.mfaToken, recoveryCode: RECOVERY_CODE })
        .expect(200);

      const invalidDisable = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .set('Authorization', `Bearer ${verifyRes.body.data.accessToken}`)
        .send({ password: PASSWORD, recoveryCode: 'ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ' })
        .expect(401);
      assert(invalidDisable.body.error.code === 'INVALID_MFA_CODE', 'Invalid recovery code must be rejected');

      const unchanged = await User.findById(admin._id).select('+mfaRecoveryCodes');
      assert(unchanged.mfaEnabled === true, 'Invalid recovery code must leave MFA enabled');
      assert(unchanged.mfaRecoveryCodes.length === 1, 'Invalid recovery code must not consume stored codes');

      const disableRes = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .set('Authorization', `Bearer ${verifyRes.body.data.accessToken}`)
        .send({ password: PASSWORD, recoveryCode: secondRecoveryCode })
        .expect(200);
      assert(disableRes.body.data.message.includes('MFA disabled'), 'Disable message expected');

      const stored = await User.findById(admin._id);
      assert(stored.mfaEnabled === false, 'MFA must be disabled');

      await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${verifyRes.body.data.accessToken}`)
        .expect(401);
    });

    await runTest('MFA disable with an MFA temp token rejects missing factors and expired or wrong-purpose tokens', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-disable-token-validation@mfa-test.edu', {
        withMfa: true,
        secret,
        recoveryCodes: [RECOVERY_CODE],
      });
      const loginRes = await login(admin.email).expect(200);
      const mfaToken = loginRes.body.data.mfaToken;
      const stored = await User.findById(admin._id);
      const tokenVersion = Number.isInteger(stored.tokenVersion) ? stored.tokenVersion : 0;

      const missingFactor = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .send({ mfaToken, password: PASSWORD })
        .expect(400);
      assert(
        missingFactor.body.error.code === 'VALIDATION_ERROR',
        'Password alone must not disable MFA'
      );

      const expiredToken = jwt.sign(
        { userId: admin._id.toString(), purpose: 'mfa_login', tkv: tokenVersion },
        env.jwtAccessSecret,
        { expiresIn: -10 }
      );
      const expiredRes = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .send({ mfaToken: expiredToken, password: PASSWORD, recoveryCode: RECOVERY_CODE })
        .expect(401);
      assert(expiredRes.body.error.code === 'INVALID_MFA_TOKEN', 'Expired MFA token must be rejected');

      const wrongPurposeToken = jwt.sign(
        { userId: admin._id.toString(), purpose: 'mfa_enrollment', tkv: tokenVersion },
        env.jwtAccessSecret,
        { expiresIn: '5m' }
      );
      const wrongPurposeRes = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .send({ mfaToken: wrongPurposeToken, password: PASSWORD, recoveryCode: RECOVERY_CODE })
        .expect(401);
      assert(
        wrongPurposeRes.body.error.code === 'INVALID_MFA_TOKEN',
        'Wrong-purpose MFA token must be rejected'
      );

      const unchanged = await User.findById(admin._id).select(
        '+mfaRecoveryCodes +mfaEnabled +mfaSecret'
      );
      assert(unchanged.mfaEnabled === true, 'Rejected tokens must leave MFA enabled');
      assert(
        unchanged.mfaRecoveryCodes.includes(hashRecoveryCode(RECOVERY_CODE)),
        'Rejected tokens must not consume the recovery code'
      );

      const success = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .send({ mfaToken, password: PASSWORD, recoveryCode: RECOVERY_CODE })
        .expect(200);
      assert(success.body.data.message.includes('MFA disabled'), 'Valid token should still disable MFA');
    });

    await runTest('MFA disable accepts a login-issued mfaToken with recovery code for a locked-out admin', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-disable-token-recovery@mfa-test.edu', {
        withMfa: true,
        secret,
        recoveryCodes: [RECOVERY_CODE],
      });

      const loginRes = await login(admin.email).expect(200);
      const mfaToken = loginRes.body.data.mfaToken;
      assert(typeof mfaToken === 'string', 'Login must return an MFA temp token');

      const invalidPassword = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .send({ mfaToken, password: 'WrongPass123!', recoveryCode: RECOVERY_CODE })
        .expect(400);
      assert(
        invalidPassword.body.error.code === 'INVALID_CURRENT_PASSWORD',
        'Wrong password must be rejected'
      );

      const unchanged = await User.findById(admin._id).select(
        '+mfaRecoveryCodes +mfaEnabled +mfaSecret'
      );
      assert(unchanged.mfaEnabled === true, 'Wrong password must leave MFA enabled');
      assert(
        unchanged.mfaRecoveryCodes.includes(hashRecoveryCode(RECOVERY_CODE)),
        'Wrong password must not consume the recovery code'
      );

      const disableRes = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .send({ mfaToken, password: PASSWORD, recoveryCode: RECOVERY_CODE })
        .expect(200);
      assert(disableRes.body.data.message.includes('MFA disabled'), 'Disable message expected');

      const stored = await User.findById(admin._id).select(
        '+mfaRecoveryCodes +mfaEnabled +mfaSecret'
      );
      assert(stored.mfaEnabled === false, 'MFA must be disabled');
      assert(stored.mfaSecret === null, 'MFA secret must be cleared');
      assert(stored.mfaRecoveryCodes.length === 0, 'Recovery codes must be cleared');

      const replay = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .send({ mfaToken, password: PASSWORD, recoveryCode: 'ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ' })
        .expect(401);
      assert(
        replay.body.error.code === 'INVALID_MFA_TOKEN',
        'MFA temp token must be invalidated after disabling MFA'
      );

      const nextLogin = await login(admin.email).expect(200);
      assert(
        nextLogin.body.data.mfaEnrollmentRequired === true,
        'Admin must be required to enroll again'
      );
    });

    await runTest('Admin access tokens without an MFA claim are rejected', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-bypass@mfa-test.edu', { withMfa: true, secret });
      const token = jwt.sign(
        {
          userId: admin._id.toString(),
          role: 'admin',
          universityId: universityId.toString(),
          tkv: 0,
        },
        env.jwtAccessSecret,
        { expiresIn: '15m' }
      );

      await expectAuthError(authService.verifyAccessToken(token), 'MFA_REQUIRED');
    });

    await runTest('Admin refresh tokens without MFA verification are rejected', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-refresh-bypass@mfa-test.edu', { withMfa: true, secret });
      const familyId = RefreshToken.generateFamily();
      const tokenId = RefreshToken.generateFamily();
      const token = jwt.sign(
        {
          jti: tokenId,
          userId: admin._id.toString(),
          universityId: universityId.toString(),
          tkv: 0,
          mfaVerified: false,
        },
        env.jwtRefreshSecret,
        { expiresIn: '7d' }
      );

      await RefreshTokenFamily.ensureFamily(familyId, admin._id);
      await RefreshToken.create({
        tokenId,
        tokenHash: RefreshToken.hashToken(token),
        userId: admin._id,
        family: familyId,
        tokenVersion: 0,
        mfaVerified: false,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        deviceInfo: 'test',
      });

      await expectAuthError(authService.refresh(token), 'MFA_REQUIRED');
    });

    await runTest('MFA temporary tokens cannot access protected routes', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-temp@mfa-test.edu', { withMfa: true, secret });
      const loginRes = await login(admin.email).expect(200);
      const tempToken = loginRes.body.data.mfaToken;

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${tempToken}`)
        .expect(401);

      assert(res.body.error.code === 'INVALID_ACCESS_TOKEN', 'Temporary MFA token must not be an access token');
    });

    await runTest('Inactive university is rejected before consuming MFA factors or issuing credentials', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-inactive-university@mfa-test.edu', {
        withMfa: true,
        secret,
        recoveryCodes: [RECOVERY_CODE],
      });
      const loginRes = await login(admin.email).expect(200);
      const mfaToken = loginRes.body.data.mfaToken;

      try {
        await University.updateOne({ _id: universityId }, { $set: { isActive: false } });

        const codeRes = await request(app)
          .post('/api/v1/auth/mfa/verify')
          .send({ mfaToken, code: generateTotp(secret) })
          .expect(400);
        assert(codeRes.body.error.code === 'UNIVERSITY_NOT_FOUND', 'Expected UNIVERSITY_NOT_FOUND');

        const afterTotp = await User.findById(admin._id).select(
          '+mfaLastUsedTimeStep +mfaRecoveryCodes'
        );
        assert(afterTotp.mfaLastUsedTimeStep === -1, 'TOTP code/time step must not be consumed');
        assert(
          afterTotp.mfaRecoveryCodes.includes(hashRecoveryCode(RECOVERY_CODE)),
          'Recovery code must not be consumed by a TOTP attempt'
        );

        const recoveryRes = await request(app)
          .post('/api/v1/auth/mfa/verify')
          .send({ mfaToken, recoveryCode: RECOVERY_CODE })
          .expect(400);
        assert(
          recoveryRes.body.error.code === 'UNIVERSITY_NOT_FOUND',
          'Expected UNIVERSITY_NOT_FOUND'
        );

        const afterRecovery = await User.findById(admin._id).select(
          '+mfaLastUsedTimeStep +mfaRecoveryCodes'
        );
        assert(afterRecovery.mfaLastUsedTimeStep === -1, 'Recovery attempt must not consume TOTP state');
        assert(
          afterRecovery.mfaRecoveryCodes.includes(hashRecoveryCode(RECOVERY_CODE)),
          'Recovery code must not be consumed while university is inactive'
        );

        const disableRes = await request(app)
          .post('/api/v1/auth/mfa/disable')
          .send({ mfaToken, password: PASSWORD, recoveryCode: RECOVERY_CODE })
          .expect(400);
        assert(
          disableRes.body.error.code === 'UNIVERSITY_NOT_FOUND',
          'MFA disable must reject an inactive university'
        );
        const afterDisable = await User.findById(admin._id).select(
          '+mfaRecoveryCodes +mfaEnabled +mfaSecret'
        );
        assert(afterDisable.mfaEnabled === true, 'MFA disable must not run for an inactive university');
        assert(
          afterDisable.mfaRecoveryCodes.includes(hashRecoveryCode(RECOVERY_CODE)),
          'Disable attempt must not consume a recovery code while university is inactive'
        );

        const activeSessions = await RefreshToken.countDocuments({
          userId: admin._id,
          isRevoked: false,
        });
        assert(activeSessions === 0, 'No credential may be issued for an inactive university');
      } finally {
        await University.updateOne({ _id: universityId }, { $set: { isActive: true } });
      }

      const success = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken, recoveryCode: RECOVERY_CODE })
        .expect(200);
      assert(typeof success.body.data.accessToken === 'string', 'Recovery code should still work');
    });

    await runTest('MFA disable is rate limited', async () => {
      const mfaToken = 'rate-limit-disable-token';
      for (let i = 0; i < 5; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/mfa/disable')
          .send({ mfaToken, password: PASSWORD, recoveryCode: RECOVERY_CODE });
        assert(res.status === 401, `Attempt ${i + 1} should be 401, got ${res.status}`);
        assert(res.body.error.code === 'INVALID_MFA_TOKEN', 'Expected invalid MFA token');
      }

      const limited = await request(app)
        .post('/api/v1/auth/mfa/disable')
        .send({ mfaToken, password: PASSWORD, recoveryCode: RECOVERY_CODE })
        .expect(429);
      assert(limited.body.error.code === 'RATE_LIMIT_EXCEEDED', 'Expected rate limit');
    });

    await runTest('MFA verification is rate limited', async () => {
      const secret = generateTotpSecret();
      const admin = await createAdmin('admin-rate@mfa-test.edu', { withMfa: true, secret });
      const loginRes = await login(admin.email).expect(200);
      const mfaToken = loginRes.body.data.mfaToken;

      for (let i = 0; i < 5; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/mfa/verify')
          .send({ mfaToken, code: '000000' });
        assert(res.status === 401, `Attempt ${i + 1} should be 401, got ${res.status}`);
      }

      const limited = await request(app)
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken, code: '000000' })
        .expect(429);
      assert(limited.body.error.code === 'RATE_LIMIT_EXCEEDED', 'Expected rate limit');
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
