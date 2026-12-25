/**
 * AUTH SERVICE TESTS
 * Tests for authentication business logic.
 *
 * TEST COVERAGE:
 * 1. User Registration (email verification token generation)
 * 2. Email Verification (token hash validation)
 * 3. Login (credentials validation, JWT generation)
 * 4. Token Refresh (rotation, family tracking)
 * 5. Token Reuse Detection (family revocation)
 * 6. Logout (single token revocation)
 * 7. Password Reset (token generation and validation)
 * 8. Access Token Verification (JWT decode)
 *
 * DEPENDENCIES:
 * - MongoDB connection (via mongoose)
 * - User model
 * - RefreshToken model
 * - jsonwebtoken
 *
 * RUN: bash backend/run-all-tests.sh (isolated test DB and secrets)
 */

import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { User } from './user.model.js';
import { RefreshToken } from './refreshToken.model.js';
import { RefreshTokenFamily } from './refreshTokenFamily.model.js';
import { University } from '../academic/university.model.js';
import * as authService from './auth.service.js';
import { env } from '../../config/env.js';
import { getTestDatabaseUri } from '../../shared/utils/testDatabaseGuard.js';
import { encryptMfaSecret } from './mfa.crypto.js';
import { generateTotp, generateTotpSecret, hashRecoveryCode } from './totp.js';

let testUniversityId;

async function waitForRaceGate(entered, attempt, label) {
  const outcome = Promise.resolve(attempt).then(
    (value) => ({ status: 'fulfilled', value }),
    (error) => ({ status: 'rejected', error })
  );
  const first = await Promise.race([
    entered.then(() => ({ entered: true })),
    outcome.then((result) => ({ entered: false, result })),
  ]);

  if (!first.entered) {
    const detail =
      first.result.error?.message || first.result.value?.error?.message || 'resolved';
    throw new Error(`${label} settled before reaching the race gate (${detail})`);
  }
}

// === TEST RUNNER ===
(async function runTests() {
  let failureCount = 0;
  let totalCount = 0;

  try {
    // Validate test database before connecting (SAFETY GUARD)
    const databaseUri = getTestDatabaseUri(env.mongodbUri || undefined);
    
    // Connect to MongoDB
    await mongoose.connect(databaseUri);
    console.log('✓ Connected to MongoDB');

    // Setup: Create test university with allowPersonalEmails=true
    await University.deleteMany({ emailDomain: 'university.edu' });
    const testUniversity = await University.create({
      name: 'Test University',
      shortName: 'TU',
      emailDomain: 'university.edu',
      country: 'Test Country',
      requestExpiryDays: 90,
      isActive: true,
      settings: {
        allowPersonalEmails: true, // Allow Gmail, etc.
        requireEmailVerification: true,
      },
    });
    testUniversityId = testUniversity._id;

    // Run tests
    await test1_Register_CreatesUser_AndReturnsVerificationToken();
    await test2_Register_ThrowsError_IfEmailAlreadyExists();
    await test3_VerifyEmail_MarksEmailVerified_WithValidToken();
    await test3b_VerifyEmail_ReplacesRegistrationPassword();
    await test4_VerifyEmail_ThrowsError_WithInvalidToken();
    await test5_Login_ReturnsTokens_WithValidCredentials();
    await test6_Login_ThrowsError_IfEmailNotVerified();
    await test7_Login_ThrowsError_WithInvalidPassword();
    await test8_Refresh_RotatesToken_WithValidRefreshToken();
    await test9_Refresh_RevokesFamily_OnTokenReuse();
    await test9b_Refresh_HandlesDeletedUser();
    await test10_Logout_RevokesToken();
    await test10b_Logout_RevokesFamily_InvalidatesSuccessor();
    await test11_ForgotPassword_GeneratesResetToken();
    await test11b_ForgotPassword_ReturnsGenericSuccessForNonExistentUser();
    await test11c_ResendVerification_GeneratesNewToken_ForUnverifiedUser();
    await test11d_ResendVerification_ReturnsGenericSuccess_ForVerifiedUser();
    await test11e_ResendVerification_ReturnsGenericSuccess_ForNonExistentUser();
    await test11f_ForgotPassword_RestoresPreviousToken_OnDeliveryFailure();
    await test11g_ResendVerification_RestoresPreviousToken_OnDeliveryFailure();
    await test11h_ForgotPassword_DoesNotInstallAfterCredentialChange();
    await test11i_ForgotPassword_OverlappingFailedDeliveriesKeepLastDeliveredToken();
    await test11j_ResendVerification_OverlappingFailedDeliveriesKeepLastDeliveredToken();
    await test11k_ForgotPassword_LogsRollbackFailuresAndKeepsGenericResponse();
    await test11l_ResendVerification_ReturnsNoTokenWhenActivationFails();
    await test11m_ForgotPassword_ReturnsNoTokenWhenActivationFails();
    await test12_ResetPassword_UpdatesPassword_AndRevokesAllTokens();
    await test12b_RefreshClaimRace_DisableMfaWithoutMfaEnabledRevokesFamily();
    await test12c_RecoveryCodeRegenerationRace_DoesNotOverwriteReenrolledCodes();
    await test12d_StaleMfaChallenge_CannotConsumeTotpAfterTokenVersionChange();
    await test12e_RecoveryCodeRegeneration_IgnoresPendingSecretState();
    await test12f_StaleMfaChallenge_CannotConsumeRecoveryCodeAfterPasswordReset();
    await test12g_DisableMfa_CannotConsumeRecoveryCodeAfterTokenVersionChange();
    await test13_VerifyAccessToken_DecodesValidToken();
    await test14_TokenRotation_MaintainsSameFamily();

    // Summary
    if (failureCount === 0) {
      console.log(`\n✅ All ${totalCount} tests passed`);
      process.exitCode = 0;
    } else {
      console.log(`\n❌ ${failureCount} test(s) failed`);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('Fatal error:', err);
    process.exitCode = 1;
  } finally {
    // Cleanup: Delete test university
    await University.deleteMany({ emailDomain: 'university.edu' });
    await mongoose.connection.close();
  }

  /**
   * Test helper: Run a single test and track failures.
   */
  async function runTest(name, fn) {
    totalCount++;
    try {
      await fn();
      console.log(`✓ ${name}`);
    } catch (err) {
      console.error(`✗ ${name}`);
      console.error(`  Error: ${err.message}`);
      failureCount++;
    }
  }

  // === TESTS ===

  async function test1_Register_CreatesUser_AndReturnsVerificationToken() {
    await runTest('Test 1: Register creates user and returns verification token', async () => {
      await User.deleteMany({ email: 'test1@university.edu' });

      const result = await authService.register({
        email: 'test1@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });

      // Assert user created
      if (!result.user || !result.user.id) throw new Error('User not created');
      if (result.user.email !== 'test1@university.edu') throw new Error('Email mismatch');
      if (result.user.role !== 'student') throw new Error('Default role should be student');
      if (result.user.emailVerified !== false) throw new Error('Email should not be verified initially');

      // Assert verification token returned (raw token, not hash)
      if (!result.verificationToken || result.verificationToken.length !== 64) {
        throw new Error('Verification token should be 32-byte hex string (64 chars)');
      }

      // Assert token stored as hash in database
      const user = await User.findById(result.user.id).select('+emailVerificationToken +emailVerificationExpires');
      if (!user.emailVerificationToken) throw new Error('Token hash not stored');
      if (user.emailVerificationToken === result.verificationToken) {
        throw new Error('Token should be hashed in database, not plaintext');
      }

      // Verify hash matches
      const expectedHash = User.hashToken(result.verificationToken);
      if (user.emailVerificationToken !== expectedHash) throw new Error('Token hash mismatch');

      // Cleanup
      await User.deleteMany({ email: 'test1@university.edu' });
    });
  }

  async function test2_Register_ThrowsError_IfEmailAlreadyExists() {
    await runTest('Test 2: Register throws error if email already exists', async () => {
      await User.deleteMany({ email: 'test2@university.edu' });

      // Create first user
      await authService.register({
        email: 'test2@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });

      // Attempt to create duplicate user
      try {
        await authService.register({
          email: 'test2@university.edu',
          password: 'AnotherPass123!',
          fullName: 'Duplicate User',
          universityId: testUniversityId.toString(),
        });
        throw new Error('Should have thrown USER_ALREADY_EXISTS error');
      } catch (err) {
        if (err.code !== 'USER_ALREADY_EXISTS') throw err;
      }

      // Cleanup
      await User.deleteMany({ email: 'test2@university.edu' });
    });
  }

  async function test3_VerifyEmail_MarksEmailVerified_WithValidToken() {
    await runTest('Test 3: VerifyEmail marks email as verified with valid token', async () => {
      await User.deleteMany({ email: 'test3@university.edu' });

      // Register user
      const { user, verificationToken } = await authService.register({
        email: 'test3@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });

      // Verify email
      const result = await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      // Assert email marked as verified
      if (result.emailVerified !== true) throw new Error('Email should be verified');

      // Assert token cleared in database
      const updatedUser = await User.findById(user.id).select('+emailVerificationToken +emailVerificationExpires');
      if (updatedUser.emailVerificationToken !== null) throw new Error('Token should be cleared');
      if (updatedUser.emailVerificationExpires !== null) throw new Error('Token expiry should be cleared');

      // Cleanup
      await User.deleteMany({ email: 'test3@university.edu' });
    });
  }

  async function test3b_VerifyEmail_ReplacesRegistrationPassword() {
    await runTest('Test 3b: VerifyEmail replaces the registration password with mailbox-owner password', async () => {
      await User.deleteMany({ email: 'test3b@university.edu' });

      const { verificationToken } = await authService.register({
        email: 'test3b@university.edu',
        password: 'RegPass123!',
        fullName: 'Mailbox Owner',
        universityId: testUniversityId.toString(),
      });

      await authService.verifyEmail(verificationToken, { password: 'MailboxPass123!' });

      try {
        await authService.login({
          email: 'test3b@university.edu',
          password: 'RegPass123!',
          universityId: testUniversityId.toString(),
        });
        throw new Error('Registration password must not remain valid after verification');
      } catch (err) {
        if (err.code !== 'INVALID_CREDENTIALS') throw err;
      }

      const loginResult = await authService.login({
        email: 'test3b@university.edu',
        password: 'MailboxPass123!',
        universityId: testUniversityId.toString(),
      });
      if (!loginResult.accessToken) throw new Error('Password set at verification must work');

      await User.deleteMany({ email: 'test3b@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test4_VerifyEmail_ThrowsError_WithInvalidToken() {
    await runTest('Test 4: VerifyEmail throws error with invalid token', async () => {
      const invalidToken = 'a'.repeat(64);

      try {
        await authService.verifyEmail(invalidToken, { password: 'SecurePass123!' });
        throw new Error('Should have thrown INVALID_VERIFICATION_TOKEN error');
      } catch (err) {
        if (err.code !== 'INVALID_VERIFICATION_TOKEN') throw err;
      }
    });
  }

  async function test5_Login_ReturnsTokens_WithValidCredentials() {
    await runTest('Test 5: Login returns tokens with valid credentials', async () => {
      await User.deleteMany({ email: 'test5@university.edu' });
      await RefreshToken.deleteMany({});

      // Register and verify user
      const { user, verificationToken } = await authService.register({
        email: 'test5@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      // Login
      const result = await authService.login({
        email: 'test5@university.edu',
        password: 'SecurePass123!',
        universityId: testUniversityId.toString(),
        deviceInfo: 'test-device',
      });

      // Assert tokens returned
      if (!result.accessToken) throw new Error('Access token missing');
      if (!result.refreshToken) throw new Error('Refresh token missing');
      if (!result.refreshTokenExpiresAt) throw new Error('Refresh token expiry missing');

      // Verify access token payload
      const accessPayload = jwt.verify(result.accessToken, env.jwtAccessSecret);
      if (accessPayload.userId !== user.id.toString()) throw new Error('Access token userId mismatch');
      if (accessPayload.role !== 'student') throw new Error('Access token role mismatch');
      if (accessPayload.universityId !== testUniversityId.toString()) {
        throw new Error('Access token universityId mismatch');
      }

      // Verify refresh token stored in database
      const refreshPayload = jwt.verify(result.refreshToken, env.jwtRefreshSecret);
      const tokenDoc = await RefreshToken.findOne({ tokenId: refreshPayload.jti });
      if (!tokenDoc) throw new Error('Refresh token not stored in database');
      if (tokenDoc.userId.toString() !== user.id.toString()) throw new Error('Refresh token userId mismatch');
      if (tokenDoc.deviceInfo !== 'test-device') throw new Error('Device info not stored');
      if (tokenDoc.isRevoked) throw new Error('Token should not be revoked initially');

      // Cleanup
      await User.deleteMany({ email: 'test5@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test6_Login_ThrowsError_IfEmailNotVerified() {
    await runTest('Test 6: Login throws error if email not verified', async () => {
      await User.deleteMany({ email: 'test6@university.edu' });

      // Register user (email not verified)
      await authService.register({
        email: 'test6@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });

      // Attempt login
      try {
        await authService.login({
          email: 'test6@university.edu',
          password: 'SecurePass123!',
          universityId: testUniversityId.toString(),
        });
        throw new Error('Should have thrown EMAIL_NOT_VERIFIED error');
      } catch (err) {
        if (err.code !== 'EMAIL_NOT_VERIFIED') throw err;
      }

      // Cleanup
      await User.deleteMany({ email: 'test6@university.edu' });
    });
  }

  async function test7_Login_ThrowsError_WithInvalidPassword() {
    await runTest('Test 7: Login throws error with invalid password', async () => {
      await User.deleteMany({ email: 'test7@university.edu' });

      // Register and verify user
      const { verificationToken } = await authService.register({
        email: 'test7@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      // Attempt login with wrong password
      try {
        await authService.login({
          email: 'test7@university.edu',
          password: 'WrongPassword123!',
          universityId: testUniversityId.toString(),
        });
        throw new Error('Should have thrown INVALID_CREDENTIALS error');
      } catch (err) {
        if (err.code !== 'INVALID_CREDENTIALS') throw err;
      }

      // Cleanup
      await User.deleteMany({ email: 'test7@university.edu' });
    });
  }

  async function test8_Refresh_RotatesToken_WithValidRefreshToken() {
    await runTest('Test 8: Refresh rotates token with valid refresh token', async () => {
      await User.deleteMany({ email: 'test8@university.edu' });
      await RefreshToken.deleteMany({});

      // Register, verify, and login
      const { verificationToken } = await authService.register({
        email: 'test8@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
      const loginResult = await authService.login({
        email: 'test8@university.edu',
        password: 'SecurePass123!',
        universityId: testUniversityId.toString(),
      });

      const oldRefreshToken = loginResult.refreshToken;
      const oldPayload = jwt.verify(oldRefreshToken, env.jwtRefreshSecret);

      // Refresh token
      const refreshResult = await authService.refresh(oldRefreshToken);

      // Assert new tokens returned
      if (!refreshResult.accessToken) throw new Error('New access token missing');
      if (!refreshResult.refreshToken) throw new Error('New refresh token missing');
      if (refreshResult.refreshToken === oldRefreshToken) throw new Error('Refresh token should be rotated');

      // Assert old token revoked
      const oldTokenDoc = await RefreshToken.findOne({ tokenId: oldPayload.jti });
      if (!oldTokenDoc.isRevoked) throw new Error('Old token should be revoked');

      // Assert new token stored
      const newPayload = jwt.verify(refreshResult.refreshToken, env.jwtRefreshSecret);
      const newTokenDoc = await RefreshToken.findOne({ tokenId: newPayload.jti });
      if (!newTokenDoc) throw new Error('New token not stored');
      if (newTokenDoc.isRevoked) throw new Error('New token should not be revoked');

      // Cleanup
      await User.deleteMany({ email: 'test8@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test9_Refresh_RevokesFamily_OnTokenReuse() {
    await runTest('Test 9: Refresh revokes family on token reuse', async () => {
      await User.deleteMany({ email: 'test9@university.edu' });
      await RefreshToken.deleteMany({});

      // Register, verify, and login
      const { verificationToken } = await authService.register({
        email: 'test9@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
      const loginResult = await authService.login({
        email: 'test9@university.edu',
        password: 'SecurePass123!',
        universityId: testUniversityId.toString(),
      });

      const oldRefreshToken = loginResult.refreshToken;

      // Refresh token once (valid rotation)
      const refreshResult = await authService.refresh(oldRefreshToken);
      const familyId = jwt.decode(refreshResult.refreshToken).familyId;

      // Attempt to reuse old token (should revoke family)
      try {
        await authService.refresh(oldRefreshToken);
        throw new Error('Should have thrown TOKEN_REUSE_DETECTED error');
      } catch (err) {
        if (err.code !== 'TOKEN_REUSE_DETECTED') throw err;
      }

      // Assert all tokens in family revoked
      const refreshPayload = jwt.verify(refreshResult.refreshToken, env.jwtRefreshSecret);
      const newTokenDoc = await RefreshToken.findOne({ tokenId: refreshPayload.jti });
      const tokens = await RefreshToken.find({ family: newTokenDoc.family });
      if (tokens.length === 0) throw new Error('Tokens should exist in database');
      const allRevoked = tokens.every((t) => t.isRevoked);
      if (!allRevoked) throw new Error('All tokens in family should be revoked');

      // Cleanup
      await User.deleteMany({ email: 'test9@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test9b_Refresh_HandlesDeletedUser() {
    await runTest('Test 9b: Refresh handles deleted user account', async () => {
      await User.deleteMany({ email: 'test9b@university.edu' });
      await RefreshToken.deleteMany({});

      // Register, verify, and login
      const { verificationToken } = await authService.register({
        email: 'test9b@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
      const loginResult = await authService.login({
        email: 'test9b@university.edu',
        password: 'SecurePass123!',
        universityId: testUniversityId.toString(),
      });

      const refreshToken = loginResult.refreshToken;
      const refreshPayload = jwt.verify(refreshToken, env.jwtRefreshSecret);

      // Delete the user account (simulating account deletion)
      await User.deleteMany({ email: 'test9b@university.edu' });

      // Attempt to refresh with deleted user (should revoke family and fail)
      try {
        await authService.refresh(refreshToken);
        throw new Error('Should have thrown USER_NOT_FOUND error');
      } catch (err) {
        if (err.code !== 'USER_NOT_FOUND') throw err;
        if (err.message !== 'User account no longer exists') throw err;
      }

      // Assert token family was revoked
      const tokenDoc = await RefreshToken.findOne({ tokenId: refreshPayload.jti });
      if (!tokenDoc) throw new Error('Token should still exist in database');
      if (!tokenDoc.isRevoked) throw new Error('Token should be revoked after deleted user detected');

      // Cleanup
      await RefreshToken.deleteMany({});
    });
  }

  async function test10_Logout_RevokesToken() {
    await runTest('Test 10: Logout revokes token', async () => {
      await User.deleteMany({ email: 'test10@university.edu' });
      await RefreshToken.deleteMany({});

      // Register, verify, and login
      const { verificationToken } = await authService.register({
        email: 'test10@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
      const loginResult = await authService.login({
        email: 'test10@university.edu',
        password: 'SecurePass123!',
        universityId: testUniversityId.toString(),
      });

      // Logout
      await authService.logout(loginResult.refreshToken);

      // Assert token revoked
      const payload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      const tokenDoc = await RefreshToken.findOne({ tokenId: payload.jti });
      if (!tokenDoc.isRevoked) throw new Error('Token should be revoked');

      // Cleanup
      await User.deleteMany({ email: 'test10@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test10b_Logout_RevokesFamily_InvalidatesSuccessor() {
    await runTest('Test 10b: Logout revokes the family and invalidates the rotated successor', async () => {
      await User.deleteMany({ email: 'test10b@university.edu' });
      await RefreshToken.deleteMany({});
      await RefreshTokenFamily.deleteMany({});

      const { verificationToken } = await authService.register({
        email: 'test10b@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
      const loginResult = await authService.login({
        email: 'test10b@university.edu',
        password: 'SecurePass123!',
        universityId: testUniversityId.toString(),
      });

      // Rotate once so a live successor exists while the client still holds the predecessor.
      const rotated = await authService.refresh(loginResult.refreshToken);
      const successorPayload = jwt.verify(rotated.refreshToken, env.jwtRefreshSecret);
      const successorBefore = await RefreshToken.findOne({ tokenId: successorPayload.jti });
      if (!successorBefore || successorBefore.isRevoked) {
        throw new Error('Successor token should be active before logout');
      }

      // Logging out with the predecessor must end the whole session.
      await authService.logout(loginResult.refreshToken);

      const familyDoc = await RefreshTokenFamily.findOne({ familyId: successorBefore.family });
      if (!familyDoc || !familyDoc.revokedAt) {
        throw new Error('Logout must authoritatively revoke the token family');
      }

      const successorDoc = await RefreshToken.findOne({ tokenId: successorPayload.jti });
      if (!successorDoc || !successorDoc.isRevoked) {
        throw new Error('Logout must revoke the active successor token');
      }

      try {
        await authService.refresh(rotated.refreshToken);
        throw new Error('Successor token must not refresh after logout');
      } catch (err) {
        if (err.code !== 'TOKEN_REUSE_DETECTED') throw err;
      }

      // Cleanup
      await User.deleteMany({ email: 'test10b@university.edu' });
      await RefreshToken.deleteMany({});
      await RefreshTokenFamily.deleteMany({});
    });
  }

  async function test11_ForgotPassword_GeneratesResetToken() {
    await runTest('Test 11: ForgotPassword generates reset token', async () => {
      await User.deleteMany({ email: 'test11@university.edu' });

      // Register and verify user
      const { verificationToken } = await authService.register({
        email: 'test11@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      // Request password reset
      const result = await authService.forgotPassword({
        email: 'test11@university.edu',
        universityId: testUniversityId.toString(),
      });

      // Assert reset token returned
      if (!result.resetToken || result.resetToken.length !== 64) {
        throw new Error('Reset token should be 32-byte hex string (64 chars)');
      }

      // Assert token stored as hash in database
      const user = await User.findOne({ email: 'test11@university.edu' }).select('+passwordResetToken +passwordResetExpires');
      if (!user.passwordResetToken) throw new Error('Reset token hash not stored');
      if (user.passwordResetToken === result.resetToken) {
        throw new Error('Token should be hashed in database, not plaintext');
      }

      // Verify hash matches
      const expectedHash = User.hashToken(result.resetToken);
      if (user.passwordResetToken !== expectedHash) throw new Error('Token hash mismatch');

      // Cleanup
      await User.deleteMany({ email: 'test11@university.edu' });
    });
  }

  async function test11b_ForgotPassword_ReturnsGenericSuccessForNonExistentUser() {
    await runTest('Test 11b: ForgotPassword returns generic success for non-existent user', async () => {
      await User.deleteMany({ email: 'nonexistent@university.edu' });

      // Request password reset for non-existent user
      const result = await authService.forgotPassword({
        email: 'nonexistent@university.edu',
        universityId: testUniversityId.toString(),
      });

      // Should return success with null user and token (generic response)
      if (result.user !== null) {
        throw new Error('Expected null user for non-existent account');
      }
      if (result.resetToken !== null) {
        throw new Error('Expected null resetToken for non-existent account');
      }

      // Cleanup (nothing to clean)
    });
  }

  async function test11c_ResendVerification_GeneratesNewToken_ForUnverifiedUser() {
    await runTest('Test 11c: ResendVerification generates new token for unverified user', async () => {
      await User.deleteMany({ email: 'unverified@university.edu' });

      // Register user (not verified)
      const { user, verificationToken: oldToken } = await authService.register({
        email: 'unverified@university.edu',
        password: 'SecurePass123!',
        fullName: 'Unverified User',
        universityId: testUniversityId.toString(),
      });

      // Resend verification email
      const result = await authService.resendVerification({
        email: 'unverified@university.edu',
        universityId: testUniversityId.toString(),
      });

      // Should return new token
      if (!result.user || !result.user.id) throw new Error('User should be returned');
      if (!result.verificationToken || result.verificationToken.length !== 64) {
        throw new Error('New verification token should be returned');
      }

      // New token should be different from old token
      if (result.verificationToken === oldToken) {
        throw new Error('New token should be different from old token');
      }

      // Old token should no longer work
      let errorThrown = false;
      try {
        await authService.verifyEmail(oldToken, { password: 'SecurePass123!' });
      } catch (err) {
        if (err.code === 'INVALID_VERIFICATION_TOKEN') {
          errorThrown = true;
        }
      }
      if (!errorThrown) {
        throw new Error('Old token should be invalidated');
      }

      // New token should work
      await authService.verifyEmail(result.verificationToken, { password: 'SecurePass123!' });
      const verifiedUser = await User.findById(user.id);
      if (!verifiedUser.emailVerified) {
        throw new Error('Email should be verified with new token');
      }

      // Cleanup
      await User.deleteMany({ email: 'unverified@university.edu' });
    });
  }

  async function test11d_ResendVerification_ReturnsGenericSuccess_ForVerifiedUser() {
    await runTest('Test 11d: ResendVerification returns generic success for verified user', async () => {
      await User.deleteMany({ email: 'verified@university.edu' });

      // Register and verify user
      const { user, verificationToken } = await authService.register({
        email: 'verified@university.edu',
        password: 'SecurePass123!',
        fullName: 'Verified User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      // Try to resend verification email
      const result = await authService.resendVerification({
        email: 'verified@university.edu',
        universityId: testUniversityId.toString(),
      });

      // Should return generic success with null user and token (prevents enumeration)
      if (result.user !== null) {
        throw new Error('Expected null user for verified account');
      }
      if (result.verificationToken !== null) {
        throw new Error('Expected null verificationToken for verified account');
      }

      // Cleanup
      await User.deleteMany({ email: 'verified@university.edu' });
    });
  }

  async function test11e_ResendVerification_ReturnsGenericSuccess_ForNonExistentUser() {
    await runTest('Test 11e: ResendVerification returns generic success for non-existent user', async () => {
      await User.deleteMany({ email: 'nonexistent-resend@university.edu' });

      // Try to resend verification for non-existent user
      const result = await authService.resendVerification({
        email: 'nonexistent-resend@university.edu',
        universityId: testUniversityId.toString(),
      });

      // Should return generic success with null user and token (prevents enumeration)
      if (result.user !== null) {
        throw new Error('Expected null user for non-existent account');
      }
      if (result.verificationToken !== null) {
        throw new Error('Expected null verificationToken for non-existent account');
      }

      // Cleanup (nothing to clean)
    });
  }

  async function test11f_ForgotPassword_RestoresPreviousToken_OnDeliveryFailure() {
    await runTest('Test 11f: ForgotPassword restores previous reset token on delivery failure', async () => {
      await User.deleteMany({ email: 'test11f@university.edu' });
      const { verificationToken } = await authService.register({
        email: 'test11f@university.edu',
        password: 'SecurePass123!',
        fullName: 'Reset User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      const first = await authService.forgotPassword({
        email: 'test11f@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => ({ success: true }),
      });
      if (!first.resetToken) throw new Error('First reset token should be delivered');

      const failed = await authService.forgotPassword({
        email: 'test11f@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => ({ success: false, error: 'provider down' }),
      });
      if (failed.resetToken !== null || failed.deliveryFailed !== true) {
        throw new Error('Failed delivery must not expose or retain the replacement token');
      }

      await authService.resetPassword({ token: first.resetToken, newPassword: 'NewResetPass123!' });
      const loginResult = await authService.login({
        email: 'test11f@university.edu',
        password: 'NewResetPass123!',
        universityId: testUniversityId.toString(),
      });
      if (!loginResult.accessToken) throw new Error('Previously delivered reset link must remain usable');

      await User.deleteMany({ email: 'test11f@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test11g_ResendVerification_RestoresPreviousToken_OnDeliveryFailure() {
    await runTest('Test 11g: ResendVerification restores previous verification token on delivery failure', async () => {
      await User.deleteMany({ email: 'test11g@university.edu' });
      const { verificationToken: firstToken } = await authService.register({
        email: 'test11g@university.edu',
        password: 'SecurePass123!',
        fullName: 'Resend User',
        universityId: testUniversityId.toString(),
      });

      const first = await authService.resendVerification({
        email: 'test11g@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => ({ success: true }),
      });
      if (!first.verificationToken) throw new Error('Resent verification token should be delivered');

      const failed = await authService.resendVerification({
        email: 'test11g@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => ({ success: false, error: 'provider down' }),
      });
      if (failed.verificationToken !== null || failed.deliveryFailed !== true) {
        throw new Error('Failed delivery must report deliveryFailed without exposing a token');
      }

      await authService.verifyEmail(first.verificationToken, { password: 'SecurePass123!' });
      const user = await User.findOne({ email: 'test11g@university.edu' });
      if (!user.emailVerified) throw new Error('Previously delivered verification link must remain usable');
      if (firstToken === first.verificationToken) throw new Error('Expected a rotated token');

      await User.deleteMany({ email: 'test11g@university.edu' });
    });
  }

  async function test11h_ForgotPassword_DoesNotInstallAfterCredentialChange() {
    await runTest('Test 11h: ForgotPassword does not install a token after credential generation changes', async () => {
      await User.deleteMany({ email: 'test11h@university.edu' });
      const { verificationToken } = await authService.register({
        email: 'test11h@university.edu',
        password: 'SecurePass123!',
        fullName: 'Race User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      const first = await authService.forgotPassword({
        email: 'test11h@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => ({ success: true }),
      });
      if (!first.resetToken) throw new Error('First reset token should be delivered');

      const originalUpdateOne = User.updateOne;
      let enteredResolve;
      let releaseResolve;
      const entered = new Promise((resolve) => {
        enteredResolve = resolve;
      });
      const release = new Promise((resolve) => {
        releaseResolve = resolve;
      });
      let intercepted = false;

      User.updateOne = async function (filter, update, options) {
        const updates = update?.$set || {};
        if (
          !intercepted &&
          (updates.passwordResetToken || updates.passwordResetPendingToken)
        ) {
          intercepted = true;
          enteredResolve();
          await release;
        }
        return originalUpdateOne.call(this, filter, update, options);
      };

      let pendingForgot;
      try {
        pendingForgot = authService.forgotPassword({
          email: 'test11h@university.edu',
          universityId: testUniversityId.toString(),
          deliver: async () => ({ success: false }),
        });
        await waitForRaceGate(entered, pendingForgot, 'forgotPassword');

        // Consume the previous reset token and bump tokenVersion while the
        // forgotPassword request is paused before staging its replacement.
        await authService.resetPassword({
          token: first.resetToken,
          newPassword: 'NewerResetPass123!',
        });

        releaseResolve();
        const failed = await pendingForgot;
        if (failed.resetToken !== null) {
          throw new Error('Stale reset token must not be exposed after credential change');
        }
      } finally {
        User.updateOne = originalUpdateOne;
        releaseResolve?.();
        if (pendingForgot) {
          await pendingForgot.catch(() => {});
        }
      }

      const stored = await User.findOne({ email: 'test11h@university.edu' }).select(
        '+passwordResetToken +passwordResetExpires +passwordResetPendingToken +passwordResetPendingExpires'
      );
      if (stored.passwordResetToken) {
        throw new Error('A token staged before resetPassword must not become active');
      }
      if (stored.passwordResetPendingToken) {
        throw new Error('No stale pending reset token may remain');
      }

      await authService.login({
        email: 'test11h@university.edu',
        password: 'NewerResetPass123!',
        universityId: testUniversityId.toString(),
      });

      await User.deleteMany({ email: 'test11h@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test11i_ForgotPassword_OverlappingFailedDeliveriesKeepLastDeliveredToken() {
    await runTest('Test 11i: ForgotPassword overlapping failed deliveries keep the last delivered reset token usable', async () => {
      await User.deleteMany({ email: 'test11i@university.edu' });
      const { verificationToken } = await authService.register({
        email: 'test11i@university.edu',
        password: 'SecurePass123!',
        fullName: 'Overlap Reset User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      const first = await authService.forgotPassword({
        email: 'test11i@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => ({ success: true }),
      });
      if (!first.resetToken) throw new Error('First reset token should be delivered');

      let startFirstResolve;
      let releaseFirstResolve;
      const firstStarted = new Promise((resolve) => {
        startFirstResolve = resolve;
      });
      const firstGate = new Promise((resolve) => {
        releaseFirstResolve = resolve;
      });
      let startSecondResolve;
      let releaseSecondResolve;
      const secondStarted = new Promise((resolve) => {
        startSecondResolve = resolve;
      });
      const secondGate = new Promise((resolve) => {
        releaseSecondResolve = resolve;
      });

      const firstReplacement = authService.forgotPassword({
        email: 'test11i@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => {
          startFirstResolve();
          await firstGate;
          return { success: false, error: 'provider down' };
        },
      });
      await waitForRaceGate(firstStarted, firstReplacement, 'first forgotPassword replacement');

      const secondReplacement = authService.forgotPassword({
        email: 'test11i@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => {
          startSecondResolve();
          await secondGate;
          return { success: false, error: 'provider down' };
        },
      });
      await waitForRaceGate(
        secondStarted,
        secondReplacement,
        'second forgotPassword replacement'
      );

      releaseFirstResolve();
      const firstResult = await firstReplacement;
      releaseSecondResolve();
      const secondResult = await secondReplacement;

      if (
        firstResult.resetToken !== null ||
        firstResult.deliveryFailed !== true ||
        secondResult.resetToken !== null ||
        secondResult.deliveryFailed !== true
      ) {
        throw new Error('Failed overlapping deliveries must not expose replacement tokens');
      }

      await authService.resetPassword({
        token: first.resetToken,
        newPassword: 'OverlapResetPass123!',
      });
      await authService.login({
        email: 'test11i@university.edu',
        password: 'OverlapResetPass123!',
        universityId: testUniversityId.toString(),
      });

      await User.deleteMany({ email: 'test11i@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test11j_ResendVerification_OverlappingFailedDeliveriesKeepLastDeliveredToken() {
    await runTest('Test 11j: ResendVerification overlapping failed deliveries keep the last delivered verification token usable', async () => {
      await User.deleteMany({ email: 'test11j@university.edu' });
      const { verificationToken: registrationToken } = await authService.register({
        email: 'test11j@university.edu',
        password: 'SecurePass123!',
        fullName: 'Overlap Verify User',
        universityId: testUniversityId.toString(),
      });
      if (!registrationToken) throw new Error('Registration token expected');

      let startFirstResolve;
      let releaseFirstResolve;
      const firstStarted = new Promise((resolve) => {
        startFirstResolve = resolve;
      });
      const firstGate = new Promise((resolve) => {
        releaseFirstResolve = resolve;
      });
      let startSecondResolve;
      let releaseSecondResolve;
      const secondStarted = new Promise((resolve) => {
        startSecondResolve = resolve;
      });
      const secondGate = new Promise((resolve) => {
        releaseSecondResolve = resolve;
      });

      const firstReplacement = authService.resendVerification({
        email: 'test11j@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => {
          startFirstResolve();
          await firstGate;
          return { success: false, error: 'provider down' };
        },
      });
      await waitForRaceGate(
        firstStarted,
        firstReplacement,
        'first resendVerification replacement'
      );

      const secondReplacement = authService.resendVerification({
        email: 'test11j@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => {
          startSecondResolve();
          await secondGate;
          return { success: false, error: 'provider down' };
        },
      });
      await waitForRaceGate(
        secondStarted,
        secondReplacement,
        'second resendVerification replacement'
      );

      releaseFirstResolve();
      const firstResult = await firstReplacement;
      releaseSecondResolve();
      const secondResult = await secondReplacement;

      if (
        firstResult.verificationToken !== null ||
        firstResult.deliveryFailed !== true ||
        secondResult.verificationToken !== null ||
        secondResult.deliveryFailed !== true
      ) {
        throw new Error('Failed overlapping deliveries must not expose replacement tokens');
      }

      await authService.verifyEmail(registrationToken, { password: 'SecurePass123!' });

      await User.deleteMany({ email: 'test11j@university.edu' });
    });
  }

  async function test11k_ForgotPassword_LogsRollbackFailuresAndKeepsGenericResponse() {
    await runTest('Test 11k: ForgotPassword logs rollback failures and keeps the generic response', async () => {
      await User.deleteMany({ email: 'test11k@university.edu' });
      const { verificationToken } = await authService.register({
        email: 'test11k@university.edu',
        password: 'SecurePass123!',
        fullName: 'Rollback User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });

      const first = await authService.forgotPassword({
        email: 'test11k@university.edu',
        universityId: testUniversityId.toString(),
        deliver: async () => ({ success: true }),
      });
      if (!first.resetToken) throw new Error('First reset token should be delivered');

      const originalUpdateOne = User.updateOne;
      const originalConsoleError = console.error;
      const logged = [];
      console.error = (...args) => {
        logged.push(args);
      };
      User.updateOne = async function (filter, update, options) {
        if (update?.$unset?.passwordResetPendingToken) {
          throw new Error('simulated rollback failure');
        }
        return originalUpdateOne.call(this, filter, update, options);
      };

      let failed;
      try {
        failed = await authService.forgotPassword({
          email: 'test11k@university.edu',
          universityId: testUniversityId.toString(),
          deliver: async () => ({ success: false, error: 'provider down' }),
        });
      } finally {
        User.updateOne = originalUpdateOne;
        console.error = originalConsoleError;
      }

      if (failed.resetToken !== null || failed.deliveryFailed !== true) {
        throw new Error('Rollback failure must keep the generic failed-delivery response');
      }
      if (
        !logged.some((args) =>
          args.some((arg) => typeof arg === 'string' && arg.includes('Failed to discard pending'))
        )
      ) {
        throw new Error('Rollback failure must be logged');
      }

      await authService.resetPassword({
        token: first.resetToken,
        newPassword: 'RollbackSafePass123!',
      });
      await authService.login({
        email: 'test11k@university.edu',
        password: 'RollbackSafePass123!',
        universityId: testUniversityId.toString(),
      });

      await User.deleteMany({ email: 'test11k@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test11l_ResendVerification_ReturnsNoTokenWhenActivationFails() {
    await runTest(
      'Test 11l: ResendVerification returns no token when activation no longer matches',
      async () => {
        const email = 'test11l@university.edu';
        const password = 'SecurePass123!';
        await User.deleteMany({ email });

        const { verificationToken: firstToken } = await authService.register({
          email,
          password,
          fullName: 'Activation Race User',
          universityId: testUniversityId.toString(),
        });

        const raced = await authService.resendVerification({
          email,
          universityId: testUniversityId.toString(),
          deliver: async () => {
            await authService.verifyEmail(firstToken, { password });
            return { success: true };
          },
        });

        if (raced.verificationToken !== null) {
          throw new Error('Undeliverable verification token must not be returned');
        }

        const stored = await User.findOne({ email }).select(
          '+emailVerificationToken +emailVerificationPendingToken'
        );
        if (stored.emailVerificationToken) {
          throw new Error('No stale verification token may remain active');
        }
        if (stored.emailVerificationPendingToken) {
          throw new Error('No stale pending verification token may remain');
        }

        await User.deleteMany({ email });
      }
    );
  }

  async function test11m_ForgotPassword_ReturnsNoTokenWhenActivationFails() {
    await runTest(
      'Test 11m: ForgotPassword returns no token when activation no longer matches',
      async () => {
        const email = 'test11m@university.edu';
        const password = 'SecurePass123!';
        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});

        const { verificationToken } = await authService.register({
          email,
          password,
          fullName: 'Reset Activation Race User',
          universityId: testUniversityId.toString(),
        });
        await authService.verifyEmail(verificationToken, { password });

        const first = await authService.forgotPassword({
          email,
          universityId: testUniversityId.toString(),
          deliver: async () => ({ success: true }),
        });
        if (!first.resetToken) throw new Error('First reset token should be delivered');

        let raced;
        try {
          raced = await authService.forgotPassword({
            email,
            universityId: testUniversityId.toString(),
            deliver: async () => {
              await authService.resetPassword({
                token: first.resetToken,
                newPassword: 'RacedResetPass123!',
              });
              return { success: true };
            },
          });
        } finally {
          await RefreshToken.deleteMany({});
        }

        if (raced.resetToken !== null) {
          throw new Error('Undeliverable reset token must not be returned');
        }

        const stored = await User.findOne({ email }).select(
          '+passwordResetToken +passwordResetPendingToken'
        );
        if (stored.passwordResetToken) {
          throw new Error('No stale reset token may remain active');
        }
        if (stored.passwordResetPendingToken) {
          throw new Error('No stale pending reset token may remain');
        }

        const loginResult = await authService.login({
          email,
          password: 'RacedResetPass123!',
          universityId: testUniversityId.toString(),
        });
        if (!loginResult.accessToken) throw new Error('Completed reset must remain usable');

        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});
      }
    );
  }

  async function test12_ResetPassword_UpdatesPassword_AndRevokesAllTokens() {
    await runTest('Test 12: ResetPassword updates password and revokes all tokens', async () => {
      await User.deleteMany({ email: 'test12@university.edu' });
      await RefreshToken.deleteMany({});

      // Register, verify, and login
      const { user, verificationToken } = await authService.register({
        email: 'test12@university.edu',
        password: 'OldPassword123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'OldPassword123!' });
      await authService.login({
        email: 'test12@university.edu',
        password: 'OldPassword123!',
        universityId: testUniversityId.toString(),
      });

      // Request password reset
      const { resetToken } = await authService.forgotPassword({
        email: 'test12@university.edu',
        universityId: testUniversityId.toString(),
      });

      // Reset password
      await authService.resetPassword({
        token: resetToken,
        newPassword: 'NewPassword123!',
      });

      // Assert password updated (verify by login)
      const loginResult = await authService.login({
        email: 'test12@university.edu',
        password: 'NewPassword123!',
        universityId: testUniversityId.toString(),
      });
      if (!loginResult.accessToken) throw new Error('Should be able to login with new password');

      // Assert old password no longer works
      try {
        await authService.login({
          email: 'test12@university.edu',
          password: 'OldPassword123!',
          universityId: testUniversityId.toString(),
        });
        throw new Error('Old password should not work');
      } catch (err) {
        if (err.code !== 'INVALID_CREDENTIALS') throw err;
      }

      // Assert all old refresh tokens revoked
      const tokens = await RefreshToken.find({ userId: user.id, isRevoked: false });
      if (tokens.length !== 1) {
        throw new Error('All old tokens should be revoked (only new token should exist)');
      }

      // Cleanup
      await User.deleteMany({ email: 'test12@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }

  async function test12b_RefreshClaimRace_DisableMfaWithoutMfaEnabledRevokesFamily() {
    await runTest(
      'Test 12b: disableMfa with MFA already disabled revokes a family after refresh claims its last token',
      async () => {
        const email = 'test12b@university.edu';
        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});
        await RefreshTokenFamily.deleteMany({});

        const { verificationToken } = await authService.register({
          email,
          password: 'SecurePass123!',
          fullName: 'Refresh Race User',
          universityId: testUniversityId.toString(),
        });
        await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
        const loginResult = await authService.login({
          email,
          password: 'SecurePass123!',
          universityId: testUniversityId.toString(),
        });
        const user = await User.findOne({ email });

        let enteredResolve;
        let releaseResolve;
        const entered = new Promise((resolve) => {
          enteredResolve = resolve;
        });
        const release = new Promise((resolve) => {
          releaseResolve = resolve;
        });

        const originalIsActive = RefreshTokenFamily.isActive;
        let paused = false;
        RefreshTokenFamily.isActive = async function (familyId) {
          if (!paused) {
            paused = true;
            enteredResolve();
            await release;
          }
          return originalIsActive.call(this, familyId);
        };

        let refreshOutcome;
        try {
          const refreshPromise = authService
            .refresh(loginResult.refreshToken)
            .then((value) => ({ status: 'fulfilled', value }))
            .catch((error) => ({ status: 'rejected', error }));

          await waitForRaceGate(entered, refreshPromise, 'refresh');

          // At this point refresh has claimed the old token (isRevoked: true)
          // but has not generated its successor.
          const claimed = await RefreshToken.findOne({ userId: user._id });
          if (!claimed || claimed.isRevoked !== true) {
            throw new Error('Refresh must have claimed/revoked the old token before pause');
          }

          // MFA is not enabled for this user, so disableMfa performs only
          // password verification and revokeAllUserTokens(user._id).
          const disabled = await authService.disableMfa({
            userId: user._id.toString(),
            password: 'SecurePass123!',
          });
          if (!disabled?.message) {
            throw new Error('disableMfa should return its generic success message');
          }

          releaseResolve();
          refreshOutcome = await refreshPromise;
        } finally {
          RefreshTokenFamily.isActive = originalIsActive;
          releaseResolve?.();
        }

        const usableTokens = await RefreshToken.countDocuments({
          userId: user._id,
          isRevoked: false,
        });
        if (usableTokens !== 0) {
          throw new Error(`No usable token may remain after disableMfa, found ${usableTokens}`);
        }

        const activeFamilies = await RefreshTokenFamily.countDocuments({
          userId: user._id,
          revokedAt: null,
        });
        if (activeFamilies !== 0) {
          throw new Error(`No active token family may remain after disableMfa, found ${activeFamilies}`);
        }

        if (refreshOutcome?.status !== 'rejected') {
          throw new Error('Paused refresh must not issue a successor after disableMfa revokes the family');
        }

        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});
        await RefreshTokenFamily.deleteMany({});
      }
    );
  }

  async function test12c_RecoveryCodeRegenerationRace_DoesNotOverwriteReenrolledCodes() {
    await runTest(
      'Test 12c: recovery-code regeneration racing disable and re-enroll cannot overwrite new codes',
      async () => {
        const email = 'test12c@university.edu';
        const password = 'SecurePass123!';
        const oldRecoveryCode = 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE';
        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});

        const { user, verificationToken } = await authService.register({
          email,
          password,
          fullName: 'MFA Race Admin',
          universityId: testUniversityId.toString(),
        });
        await authService.verifyEmail(verificationToken, { password });

        const oldSecret = generateTotpSecret();
        await User.updateOne(
          { _id: user.id },
          {
            $set: {
              role: 'admin',
              mfaEnabled: true,
              mfaSecret: encryptMfaSecret(oldSecret),
              mfaEnabledAt: new Date(),
              mfaLastUsedTimeStep: -1,
              mfaRecoveryCodes: [hashRecoveryCode(oldRecoveryCode)],
            },
          }
        );

        const originalFindOneAndUpdate = User.findOneAndUpdate;
        let enteredResolve;
        let releaseResolve;
        const entered = new Promise((resolve) => {
          enteredResolve = resolve;
        });
        const release = new Promise((resolve) => {
          releaseResolve = resolve;
        });
        let paused = false;

        User.findOneAndUpdate = async function (filter, update, options) {
          if (
            !paused &&
            filter?.mfaEnabled === true &&
            filter?.mfaSecret !== undefined &&
            Object.prototype.hasOwnProperty.call(update?.$set || {}, 'mfaRecoveryCodes')
          ) {
            paused = true;
            enteredResolve();
            await release;
          }
          return originalFindOneAndUpdate.call(this, filter, update, options);
        };

        let regenerationOutcome;
        let newRecoveryCodes;
        try {
          const regenerationPromise = authService
            .regenerateMfaRecoveryCodes({
              userId: user.id.toString(),
              password,
              code: generateTotp(oldSecret, { time: Date.now() + 30000 }),
            })
            .then((value) => ({ status: 'fulfilled', value }))
            .catch((error) => ({ status: 'rejected', error }));

          await waitForRaceGate(
            entered,
            regenerationPromise,
            'regenerateMfaRecoveryCodes'
          );

          // Old request has verified password/TOTP and observed the old
          // enrollment, but has not persisted its replacement recovery codes.
          await authService.disableMfa({
            userId: user.id.toString(),
            password,
            recoveryCode: oldRecoveryCode,
          });

          const reEnrollmentLogin = await authService.login({
            email,
            password,
            universityId: testUniversityId.toString(),
          });
          if (!reEnrollmentLogin.mfaEnrollmentRequired) {
            throw new Error('Admin must require MFA enrollment after disable');
          }

          const enrollment = await authService.startMfaEnrollment({
            mfaToken: reEnrollmentLogin.mfaToken,
          });
          const newSecret = enrollment.secret;
          const confirmation = await authService.confirmMfaEnrollment({
            mfaToken: reEnrollmentLogin.mfaToken,
            code: generateTotp(newSecret),
            deviceInfo: 'race-test',
          });
          newRecoveryCodes = confirmation.recoveryCodes;

          releaseResolve();
          regenerationOutcome = await regenerationPromise;
        } finally {
          User.findOneAndUpdate = originalFindOneAndUpdate;
          releaseResolve?.();
        }

        if (regenerationOutcome?.status !== 'rejected') {
          throw new Error('Old regeneration request must fail after disable + re-enroll');
        }
        if (regenerationOutcome.error.code !== 'MFA_ENROLLMENT_CONFLICT') {
          throw new Error(`Expected MFA_ENROLLMENT_CONFLICT, got ${regenerationOutcome.error.code}`);
        }

        const stored = await User.findById(user.id).select('+mfaRecoveryCodes');
        const sortedStored = [...stored.mfaRecoveryCodes].sort();
        const sortedExpected = newRecoveryCodes.map(hashRecoveryCode).sort();
        if (JSON.stringify(sortedStored) !== JSON.stringify(sortedExpected)) {
          throw new Error('Old regeneration request overwrote the re-enrolled recovery codes');
        }

        const finalLogin = await authService.login({
          email,
          password,
          universityId: testUniversityId.toString(),
        });
        const verified = await authService.verifyMfaLogin({
          mfaToken: finalLogin.mfaToken,
          recoveryCode: newRecoveryCodes[0],
        });
        if (!verified.accessToken) {
          throw new Error('New recovery code must remain usable after the raced regeneration');
        }

        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});
        await RefreshTokenFamily.deleteMany({});
      }
    );
  }

  async function test12d_StaleMfaChallenge_CannotConsumeTotpAfterTokenVersionChange() {
    await runTest(
      'Test 12d: stale MFA challenge cannot consume a TOTP code after tokenVersion changes',
      async () => {
        const email = 'test12d@university.edu';
        const password = 'SecurePass123!';
        const secret = generateTotpSecret();
        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});
        await RefreshTokenFamily.deleteMany({});

        const originalFindOneAndUpdate = User.findOneAndUpdate;
        let enteredResolve;
        let releaseResolve;
        const entered = new Promise((resolve) => {
          enteredResolve = resolve;
        });
        const release = new Promise((resolve) => {
          releaseResolve = resolve;
        });

        try {
          const { user, verificationToken } = await authService.register({
            email,
            password,
            fullName: 'Stale MFA Challenge Admin',
            universityId: testUniversityId.toString(),
          });
          await authService.verifyEmail(verificationToken, { password });

          await User.updateOne(
            { _id: user.id },
            {
              $set: {
                role: 'admin',
                mfaEnabled: true,
                mfaSecret: encryptMfaSecret(secret),
                mfaEnabledAt: new Date(),
                mfaLastUsedTimeStep: -1,
              },
            }
          );

          const now = Date.now();
          const code = generateTotp(secret, { time: now });
          const challenge = await authService.login({
            email,
            password,
            universityId: testUniversityId.toString(),
          });
          if (!challenge.mfaToken) throw new Error('Admin login must issue an MFA challenge');

          let paused = false;
          User.findOneAndUpdate = async function (filter, update, options) {
            if (
              !paused &&
              Object.prototype.hasOwnProperty.call(update?.$set || {}, 'mfaLastUsedTimeStep')
            ) {
              paused = true;
              enteredResolve();
              await release;
            }
            return originalFindOneAndUpdate.call(this, filter, update, options);
          };

          const attempt = authService
            .verifyMfaLogin({ mfaToken: challenge.mfaToken, code })
            .then((value) => ({ status: 'fulfilled', value }))
            .catch((error) => ({ status: 'rejected', error }));

          await waitForRaceGate(entered, attempt, 'verifyMfaLogin');
          await User.updateOne({ _id: user.id }, { $inc: { tokenVersion: 1 } });
          releaseResolve();

          const outcome = await attempt;
          if (outcome.status !== 'rejected') {
            throw new Error('Stale MFA challenge must not complete after tokenVersion changes');
          }

          const stored = await User.findById(user.id).select('+mfaLastUsedTimeStep');
          if (stored.mfaLastUsedTimeStep !== -1) {
            throw new Error('Stale MFA challenge must not consume the TOTP time step');
          }

          const freshChallenge = await authService.login({
            email,
            password,
            universityId: testUniversityId.toString(),
          });
          const verified = await authService.verifyMfaLogin({
            mfaToken: freshChallenge.mfaToken,
            code,
          });
          if (!verified.accessToken) {
            throw new Error('The unconsumed TOTP code must remain usable with a fresh challenge');
          }
        } finally {
          User.findOneAndUpdate = originalFindOneAndUpdate;
          releaseResolve?.();
          await User.deleteMany({ email });
          await RefreshToken.deleteMany({});
          await RefreshTokenFamily.deleteMany({});
        }
      }
    );
  }

  async function test12e_RecoveryCodeRegeneration_IgnoresPendingSecretState() {
    await runTest(
      'Test 12e: recovery-code regeneration ignores unrelated pending-secret state',
      async () => {
        const email = 'test12e@university.edu';
        const password = 'SecurePass123!';
        const oldRecoveryCode = 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE';
        const secret = generateTotpSecret();
        await User.deleteMany({ email });

        try {
          const { user, verificationToken } = await authService.register({
            email,
            password,
            fullName: 'Recovery Regeneration Admin',
            universityId: testUniversityId.toString(),
          });
          await authService.verifyEmail(verificationToken, { password });

          await User.updateOne(
            { _id: user.id },
            {
              $set: {
                role: 'admin',
                mfaEnabled: true,
                mfaSecret: encryptMfaSecret(secret),
                mfaPendingSecret: encryptMfaSecret(generateTotpSecret()),
                mfaEnabledAt: new Date(),
                mfaLastUsedTimeStep: -1,
                mfaRecoveryCodes: [hashRecoveryCode(oldRecoveryCode)],
              },
            }
          );

          const result = await authService.regenerateMfaRecoveryCodes({
            userId: user.id.toString(),
            password,
            code: generateTotp(secret),
          });

          if (!Array.isArray(result.recoveryCodes) || result.recoveryCodes.length !== 10) {
            throw new Error('Recovery-code regeneration must return ten new codes');
          }

          const stored = await User.findById(user.id).select('+mfaRecoveryCodes');
          if (stored.mfaRecoveryCodes.includes(hashRecoveryCode(oldRecoveryCode))) {
            throw new Error('Old recovery code must be replaced');
          }
          const expectedHashes = result.recoveryCodes.map(hashRecoveryCode).sort();
          const storedHashes = [...stored.mfaRecoveryCodes].sort();
          if (JSON.stringify(storedHashes) !== JSON.stringify(expectedHashes)) {
            throw new Error('New recovery-code hashes must be stored');
          }
        } finally {
          await User.deleteMany({ email });
        }
      }
    );
  }

  async function test12f_StaleMfaChallenge_CannotConsumeRecoveryCodeAfterPasswordReset() {
    await runTest(
      'Test 12f: stale MFA challenge cannot consume a recovery code after password reset',
      async () => {
        const email = 'test12f@university.edu';
        const password = 'SecurePass123!';
        const recoveryCode = 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE';
        const recoveryHash = hashRecoveryCode(recoveryCode);
        const secret = generateTotpSecret();
        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});
        await RefreshTokenFamily.deleteMany({});

        const originalUpdateOne = User.updateOne;
        let enteredResolve;
        let releaseResolve;
        const entered = new Promise((resolve) => {
          enteredResolve = resolve;
        });
        const release = new Promise((resolve) => {
          releaseResolve = resolve;
        });
        let paused = false;

        try {
          const { user, verificationToken } = await authService.register({
            email,
            password,
            fullName: 'Recovery Race Admin',
            universityId: testUniversityId.toString(),
          });
          await authService.verifyEmail(verificationToken, { password });

          await User.updateOne(
            { _id: user.id },
            {
              $set: {
                role: 'admin',
                mfaEnabled: true,
                mfaSecret: encryptMfaSecret(secret),
                mfaEnabledAt: new Date(),
                mfaLastUsedTimeStep: -1,
                mfaRecoveryCodes: [recoveryHash],
              },
            }
          );

          const challenge = await authService.login({
            email,
            password,
            universityId: testUniversityId.toString(),
          });
          if (!challenge.mfaToken) throw new Error('Admin login must issue an MFA challenge');

          const resetRequest = await authService.forgotPassword({
            email,
            universityId: testUniversityId.toString(),
            deliver: async () => ({ success: true }),
          });
          if (!resetRequest.resetToken) throw new Error('Reset token must be delivered');

          User.updateOne = async function (filter, update, options) {
            if (
              !paused &&
              filter?.mfaRecoveryCodes === recoveryHash &&
              update?.$pull?.mfaRecoveryCodes
            ) {
              paused = true;
              enteredResolve();
              await release;
            }
            return originalUpdateOne.call(this, filter, update, options);
          };

          const attempt = authService
            .verifyMfaLogin({ mfaToken: challenge.mfaToken, recoveryCode })
            .then((value) => ({ status: 'fulfilled', value }))
            .catch((error) => ({ status: 'rejected', error }));

          await waitForRaceGate(entered, attempt, 'verifyMfaLogin');
          await authService.resetPassword({
            token: resetRequest.resetToken,
            newPassword: 'PasswordResetPass123!',
          });
          releaseResolve();

          const outcome = await attempt;
          if (outcome.status !== 'rejected') {
            throw new Error('Stale MFA challenge must not complete after a password reset');
          }

          const stored = await User.findById(user.id).select('+mfaRecoveryCodes');
          if (!stored.mfaRecoveryCodes.includes(recoveryHash)) {
            throw new Error('Stale MFA challenge must not consume the recovery code');
          }
        } finally {
          User.updateOne = originalUpdateOne;
          releaseResolve?.();
          await User.deleteMany({ email });
          await RefreshToken.deleteMany({});
          await RefreshTokenFamily.deleteMany({});
        }
      }
    );
  }

  async function test12g_DisableMfa_CannotConsumeRecoveryCodeAfterTokenVersionChange() {
    await runTest(
      'Test 12g: disableMfa cannot consume a recovery code after tokenVersion changes',
      async () => {
        const email = 'test12g@university.edu';
        const password = 'SecurePass123!';
        const recoveryCode = 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE';
        const recoveryHash = hashRecoveryCode(recoveryCode);
        const secret = generateTotpSecret();
        await User.deleteMany({ email });
        await RefreshToken.deleteMany({});
        await RefreshTokenFamily.deleteMany({});

        const originalFindOneAndUpdate = User.findOneAndUpdate;
        let enteredResolve;
        let releaseResolve;
        const entered = new Promise((resolve) => {
          enteredResolve = resolve;
        });
        const release = new Promise((resolve) => {
          releaseResolve = resolve;
        });
        let paused = false;

        try {
          const { user, verificationToken } = await authService.register({
            email,
            password,
            fullName: 'Disable Race Admin',
            universityId: testUniversityId.toString(),
          });
          await authService.verifyEmail(verificationToken, { password });

          await User.updateOne(
            { _id: user.id },
            {
              $set: {
                role: 'admin',
                mfaEnabled: true,
                mfaSecret: encryptMfaSecret(secret),
                mfaEnabledAt: new Date(),
                mfaLastUsedTimeStep: -1,
                mfaRecoveryCodes: [recoveryHash],
              },
            }
          );

          User.findOneAndUpdate = async function (filter, update, options) {
            if (
              !paused &&
              filter?.mfaRecoveryCodes === recoveryHash &&
              update?.$set?.mfaEnabled === false
            ) {
              paused = true;
              enteredResolve();
              await release;
            }
            return originalFindOneAndUpdate.call(this, filter, update, options);
          };

          const attempt = authService
            .disableMfa({
              userId: user.id.toString(),
              password,
              recoveryCode,
            })
            .then((value) => ({ status: 'fulfilled', value }))
            .catch((error) => ({ status: 'rejected', error }));

          await waitForRaceGate(entered, attempt, 'disableMfa');
          await User.updateOne({ _id: user.id }, { $inc: { tokenVersion: 1 } });
          releaseResolve();

          const outcome = await attempt;
          if (outcome.status !== 'rejected') {
            throw new Error('Stale disableMfa request must not complete after tokenVersion changes');
          }

          const stored = await User.findById(user.id).select('+mfaRecoveryCodes +mfaEnabled');
          if (stored.mfaEnabled !== true) {
            throw new Error('Stale disableMfa request must leave MFA enabled');
          }
          if (!stored.mfaRecoveryCodes.includes(recoveryHash)) {
            throw new Error('Stale disableMfa request must not consume the recovery code');
          }
        } finally {
          User.findOneAndUpdate = originalFindOneAndUpdate;
          releaseResolve?.();
          await User.deleteMany({ email });
          await RefreshToken.deleteMany({});
          await RefreshTokenFamily.deleteMany({});
        }
      }
    );
  }

  async function test13_VerifyAccessToken_DecodesValidToken() {
    await runTest('Test 13: VerifyAccessToken decodes valid token', async () => {
      await User.deleteMany({ email: 'test13@university.edu' });

      // Register, verify, and login
      const { verificationToken } = await authService.register({
        email: 'test13@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
      const loginResult = await authService.login({
        email: 'test13@university.edu',
        password: 'SecurePass123!',
        universityId: testUniversityId.toString(),
      });

      // Verify access token
      const payload = await authService.verifyAccessToken(loginResult.accessToken);

      // Assert payload structure
      if (!payload.userId) throw new Error('userId missing from payload');
      if (payload.role !== 'student') throw new Error('role mismatch');
      if (payload.universityId !== testUniversityId.toString()) throw new Error('universityId mismatch');

      // Cleanup
      await User.deleteMany({ email: 'test13@university.edu' });
    });
  }

  async function test14_TokenRotation_MaintainsSameFamily() {
    await runTest('Test 14: Token rotation maintains same family', async () => {
      await User.deleteMany({ email: 'test14@university.edu' });
      await RefreshToken.deleteMany({});

      // Register, verify, and login
      const { verificationToken } = await authService.register({
        email: 'test14@university.edu',
        password: 'SecurePass123!',
        fullName: 'Test User',
        universityId: testUniversityId.toString(),
      });
      await authService.verifyEmail(verificationToken, { password: 'SecurePass123!' });
      const loginResult = await authService.login({
        email: 'test14@university.edu',
        password: 'SecurePass123!',
        universityId: testUniversityId.toString(),
      });

      // Extract family ID from first token
      const firstPayload = jwt.verify(loginResult.refreshToken, env.jwtRefreshSecret);
      const firstDoc = await RefreshToken.findOne({ tokenId: firstPayload.jti });
      const originalFamily = firstDoc.family;

      // Rotate token 3 times
      let currentToken = loginResult.refreshToken;
      for (let i = 0; i < 3; i++) {
        const refreshResult = await authService.refresh(currentToken);
        currentToken = refreshResult.refreshToken;
      }

      // Assert all tokens have same family
      const tokens = await RefreshToken.find({ family: originalFamily });
      if (tokens.length !== 4) throw new Error('Should have 4 tokens in family (1 login + 3 refreshes)');

      // Assert only latest token is active
      const activeTokens = tokens.filter((t) => !t.isRevoked);
      if (activeTokens.length !== 1) throw new Error('Only latest token should be active');

      // Cleanup
      await User.deleteMany({ email: 'test14@university.edu' });
      await RefreshToken.deleteMany({});
    });
  }
})();
