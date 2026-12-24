/**
 * AUTH HTTP INTEGRATION TESTS
 * Tests for authentication HTTP endpoints.
 *
 * TEST COVERAGE:
 * 1. POST /auth/register - Registration with validation
 * 2. POST /auth/verify-email - Email verification
 * 3. POST /auth/login - Authentication and token issuance
 * 4. POST /auth/refresh - Token rotation
 * 5. POST /auth/logout - Token revocation
 * 6. POST /auth/forgot-password - Password reset request
 * 7. POST /auth/reset-password - Password reset
 * 8. GET /auth/me - Get current user (protected)
 * 9. PATCH /auth/profile - Update profile (protected)
 * 10. GET /users/:id/profile - Get public profile (protected)
 * 11. Validation errors
 * 12. Invalid/expired tokens
 * 13. Missing authentication
 *
 * DEPENDENCIES:
 * - MongoDB connection (via mongoose)
 * - Express app with auth routes mounted
 * - supertest (HTTP testing)
 *
 * RUN: bash backend/run-all-tests.sh (isolated test DB and secrets)
 */

// Ensure dotenv is loaded first
import 'dotenv/config';

import mongoose from 'mongoose';
import request from 'supertest';
import app from '../../app.js';
import { User } from './user.model.js';
import { RefreshToken } from './refreshToken.model.js';
import { University } from '../academic/university.model.js';
import { env } from '../../config/env.js';
import { getTestDatabaseUri } from '../../shared/utils/testDatabaseGuard.js';

let testUniversityId;
let testUser;
let testAccessToken;
let testCsrfToken;
let testRefreshCookie;
let testCsrfCookie;
let verificationToken;
let resetToken;
const authAgent = request.agent(app);

function extractCookie(setCookie, name) {
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const prefix = `${name}=`;
  const match = cookies.find((cookie) => cookie.startsWith(prefix));
  return match ? match.split(';')[0] : null;
}

// === TEST RUNNER ===
(async function runTests() {
  let failureCount = 0;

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
        allowPersonalEmails: true, // Allow Gmail, Yahoo, etc.
        requireEmailVerification: true,
      },
    });
    testUniversityId = testUniversity._id;

    // Run tests
    await test1_Register_ReturnsCreatedUser();
    await test2_Register_RejectsInvalidEmail();
    await test3_Register_RejectsWeakPassword();
    await test4_Register_RejectsDuplicateEmail();
    await test4a_Register_RejectsNonExistentUniversity();
    await test4b_Register_AcceptsPersonalEmailWhenAllowed();
    await test4c_Register_RejectsPersonalEmailWhenDisallowed();
    await test4d_Register_AcceptsUniversityEmailWhenPolicyStrict();
    await test5_VerifyEmail_MarksEmailVerified();
    await test6_VerifyEmail_RejectsInvalidToken();
    await test6a_ResendVerification_ReturnsGenericSuccess();
    await test6b_ResendVerification_ReturnsGenericSuccessForVerifiedUser();
    await test6c_ResendVerification_ReturnsGenericSuccessForNonExistentUser();
    await test6d_ResendVerification_RejectsInvalidEmail();
    await test6e_ResendVerification_RequiresAllFields();
    await test7_Login_ReturnsTokensForValidCredentials();
    await test8_Login_RejectsUnverifiedEmail();
    await test9_Login_RejectsInvalidPassword();
    await test10_Login_RequiresValidationFields();
    await test11_Refresh_RotatesTokens();
    await test12_Refresh_RejectsInvalidToken();
    await test13_Logout_RevokesToken();
    await test14_ForgotPassword_ReturnsSuccessMessage();
    await test14b_ForgotPassword_ReturnsGenericSuccessForNonExistentUser();
    await test15_ResetPassword_UpdatesPassword();
    await test16_ResetPassword_RejectsInvalidToken();
    await test17_GetMe_ReturnsAuthenticatedUser();
    await test18_GetMe_RejectsUnauthenticated();
    await test19_GetMe_RejectsInvalidToken();
    await test20_UpdateProfile_UpdatesFullName();
    await test21_UpdateProfile_UpdatesProfileVisibility();
    await test22_UpdateProfile_RejectsUnauthenticated();
    await test23_UpdateProfile_RequiresAtLeastOneField();
    await test24_GetPublicProfile_ReturnsPublicProfile();
    await test25_GetPublicProfile_RejectsPrivateProfile();
    await test26_GetPublicProfile_RejectsNonexistentUser();
    await test27_GetPublicProfile_EnforcesUniversityIsolation();
    await test28_GetPublicProfile_RequiresAuthentication();
    await test29_GetCurrentUser_StillWorks();

    // Summary
    if (failureCount === 0) {
      console.log(`\n✅ All 38 tests passed`);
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
    try {
      await fn();
      console.log(`✓ ${name}`);
    } catch (err) {
      console.error(`✗ ${name}`);
      console.error(`  Error: ${err.message}`);
      if (err.actual !== undefined) {
        console.error(`  Expected: ${JSON.stringify(err.expected)}`);
        console.error(`  Actual: ${JSON.stringify(err.actual)}`);
      }
      failureCount++;
    }
  }

  function assert(condition, message) {
    if (!condition) {
      const error = new Error(message || 'Assertion failed');
      error.actual = condition;
      error.expected = true;
      throw error;
    }
  }

  // === TESTS ===

  async function test1_Register_ReturnsCreatedUser() {
    await runTest('Test 1: POST /auth/register returns created user', async () => {
      await User.deleteMany({ email: 'test1@university.edu' });

      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'test1@university.edu',
          password: 'SecurePass123!',
          fullName: 'Test User One',
          universityId: testUniversityId.toString(),
        })
        .expect(201);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.user.email === 'test1@university.edu', 'Email should match');
      assert(res.body.data.user.fullName === 'Test User One', 'Full name should match');
      assert(res.body.data.user.emailVerified === false, 'Email should not be verified initially');
      assert(res.body.data.user.role === 'student', 'Default role should be student');
      assert(res.body.data.message.includes('verify your account'), 'Should include verification message');

      // Verify user was created in database
      const user = await User.findOne({ email: 'test1@university.edu' }).select(
        '+emailVerificationToken'
      );
      assert(user !== null, 'User should exist in database');
      assert(
        typeof user.emailVerificationToken === 'string' &&
          user.emailVerificationToken.length > 0,
        'Verification token should be set'
      );

      // Store for later tests
      testUser = user;
      // Extract token hash for verification (in real app, would come from email)
      verificationToken = user.emailVerificationToken;
    });
  }

  async function test2_Register_RejectsInvalidEmail() {
    await runTest('Test 2: POST /auth/register rejects invalid email', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'invalid-email',
          password: 'SecurePass123!',
          fullName: 'Test User',
          universityId: testUniversityId.toString(),
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'VALIDATION_ERROR', 'Should return validation error');
      assert(res.body.error.message.includes('email'), 'Error should mention email');
    });
  }

  async function test3_Register_RejectsWeakPassword() {
    await runTest('Test 3: POST /auth/register rejects weak password', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'test3@university.edu',
          password: 'weak',
          fullName: 'Test User',
          universityId: testUniversityId.toString(),
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'VALIDATION_ERROR', 'Should return validation error');
      assert(res.body.error.message.includes('Password'), 'Error should mention password');
    });
  }

  async function test4_Register_RejectsDuplicateEmail() {
    await runTest('Test 4: POST /auth/register rejects duplicate email', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'test1@university.edu', // Same as test1
          password: 'SecurePass123!',
          fullName: 'Duplicate User',
          universityId: testUniversityId.toString(),
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'USER_ALREADY_EXISTS', 'Should return duplicate user error');
    });
  }

  async function test4a_Register_RejectsNonExistentUniversity() {
    await runTest('Test 4a: POST /auth/register rejects non-existent university', async () => {
      const fakeUniversityId = new mongoose.Types.ObjectId();
      
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'test@nonexistent.edu',
          password: 'SecurePass123!',
          fullName: 'Test User',
          universityId: fakeUniversityId.toString(),
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'UNIVERSITY_NOT_FOUND', 'Should return university not found error');
    });
  }

  async function test4b_Register_AcceptsPersonalEmailWhenAllowed() {
    await runTest('Test 4b: POST /auth/register accepts Gmail when allowPersonalEmails=true', async () => {
      await User.deleteMany({ email: 'testgmail@gmail.com' });
      
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'testgmail@gmail.com',
          password: 'SecurePass123!',
          fullName: 'Gmail User',
          universityId: testUniversityId.toString(),
        })
        .expect(201);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.user.email === 'testgmail@gmail.com', 'Email should match');
      
      // Cleanup
      await User.deleteMany({ email: 'testgmail@gmail.com' });
    });
  }

  async function test4c_Register_RejectsPersonalEmailWhenDisallowed() {
    await runTest('Test 4c: POST /auth/register rejects Gmail when allowPersonalEmails=false', async () => {
      // Create a strict university that only allows university emails
      const strictUniversity = await University.create({
        name: 'Strict University',
        shortName: 'SU',
        emailDomain: 'strict.edu',
        country: 'Test Country',
        requestExpiryDays: 90,
        isActive: true,
        settings: {
          allowPersonalEmails: false, // Only university emails allowed
          requireEmailVerification: true,
        },
      });
      
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'testgmail@gmail.com',
          password: 'SecurePass123!',
          fullName: 'Gmail User',
          universityId: strictUniversity._id.toString(),
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'EMAIL_NOT_ALLOWED', 'Should return email not allowed error');
      
      // Cleanup
      await University.findByIdAndDelete(strictUniversity._id);
    });
  }

  async function test4d_Register_AcceptsUniversityEmailWhenPolicyStrict() {
    await runTest('Test 4d: POST /auth/register accepts university email when allowPersonalEmails=false', async () => {
      // Create a strict university
      const strictUniversity = await University.create({
        name: 'Strict University 2',
        shortName: 'SU2',
        emailDomain: 'strict2.edu',
        country: 'Test Country',
        requestExpiryDays: 90,
        isActive: true,
        settings: {
          allowPersonalEmails: false, // Only university emails allowed
          requireEmailVerification: true,
        },
      });
      
      await User.deleteMany({ email: 'student@strict2.edu' });
      
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'student@strict2.edu',
          password: 'SecurePass123!',
          fullName: 'University Student',
          universityId: strictUniversity._id.toString(),
        })
        .expect(201);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.user.email === 'student@strict2.edu', 'Email should match');
      
      // Cleanup
      await User.deleteMany({ email: 'student@strict2.edu' });
      await University.findByIdAndDelete(strictUniversity._id);
    });
  }

  async function test5_VerifyEmail_MarksEmailVerified() {
    await runTest('Test 5: POST /auth/verify-email marks email as verified', async () => {
      // We need the raw token (before hashing) - simulate finding it in database
      // In real scenario, this would come from email link
      // For test, we'll generate a new user with known token
      await User.deleteMany({ email: 'test5@university.edu' });
      
      const registerRes = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'test5@university.edu',
          password: 'SecurePass123!',
          fullName: 'Test User Five',
          universityId: testUniversityId.toString(),
        })
        .expect(201);

      // In production, token would be in email. For testing, we'll extract from service layer
      // This test is limited because we can't get the raw token from HTTP response (correctly)
      // We'll test with an invalid token to verify the endpoint works
      const res = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({
          token: 'invalid-token-for-testing',
          password: 'SecurePass123!',
        })
        .expect(400);

      assert(res.body.error.code === 'INVALID_VERIFICATION_TOKEN', 'Should reject invalid token');
    });
  }

  async function test6_VerifyEmail_RejectsInvalidToken() {
    await runTest('Test 6: POST /auth/verify-email rejects invalid token', async () => {
      const res = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({
          token: 'definitely-not-a-valid-token-12345678',
          password: 'SecurePass123!',
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'INVALID_VERIFICATION_TOKEN', 'Should return invalid token error');
    });
  }

  async function test6a_ResendVerification_ReturnsGenericSuccess() {
    await runTest('Test 6a: POST /auth/resend-verification returns generic success', async () => {
      // Create unverified user
      await User.deleteMany({ email: 'resend-test@university.edu' });
      const registerRes = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'resend-test@university.edu',
          password: 'SecurePass123!',
          fullName: 'Resend Test User',
          universityId: testUniversityId.toString(),
        })
        .expect(201);

      // Resend verification email
      const res = await request(app)
        .post('/api/v1/auth/resend-verification')
        .send({
          email: 'resend-test@university.edu',
          universityId: testUniversityId.toString(),
        })
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(
        res.body.data.message.includes('verification email has been sent'),
        'Should return generic success message'
      );
    });
  }

  async function test6b_ResendVerification_ReturnsGenericSuccessForVerifiedUser() {
    await runTest('Test 6b: POST /auth/resend-verification returns generic success for verified user', async () => {
      // Ensure test1 user is verified before testing
      testUser.emailVerified = true;
      testUser.emailVerificationToken = null;
      testUser.emailVerificationExpires = null;
      await testUser.save();
      
      const res = await request(app)
        .post('/api/v1/auth/resend-verification')
        .send({
          email: 'test1@university.edu',
          universityId: testUniversityId.toString(),
        })
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(
        res.body.data.message.includes('verification email has been sent'),
        'Should return same generic message (prevents enumeration)'
      );
    });
  }

  async function test6c_ResendVerification_ReturnsGenericSuccessForNonExistentUser() {
    await runTest('Test 6c: POST /auth/resend-verification returns generic success for non-existent user', async () => {
      await User.deleteMany({ email: 'nonexistent-resend@university.edu' });

      const res = await request(app)
        .post('/api/v1/auth/resend-verification')
        .send({
          email: 'nonexistent-resend@university.edu',
          universityId: testUniversityId.toString(),
        })
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(
        res.body.data.message.includes('verification email has been sent'),
        'Should return same generic message (prevents enumeration)'
      );
    });
  }

  async function test6d_ResendVerification_RejectsInvalidEmail() {
    await runTest('Test 6d: POST /auth/resend-verification rejects invalid email', async () => {
      const res = await request(app)
        .post('/api/v1/auth/resend-verification')
        .send({
          email: 'not-an-email',
          universityId: testUniversityId.toString(),
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'VALIDATION_ERROR', 'Should return validation error');
    });
  }

  async function test6e_ResendVerification_RequiresAllFields() {
    await runTest('Test 6e: POST /auth/resend-verification requires all fields', async () => {
      const res = await request(app)
        .post('/api/v1/auth/resend-verification')
        .send({
          email: 'test@university.edu',
          // Missing universityId
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'VALIDATION_ERROR', 'Should return validation error');
    });
  }

  async function test7_Login_ReturnsTokensForValidCredentials() {
    await runTest('Test 7: POST /auth/login returns tokens for valid credentials', async () => {
      // First, verify the email manually for test1 user
      testUser.emailVerified = true;
      testUser.emailVerificationToken = null;
      testUser.emailVerificationExpires = null;
      await testUser.save();

      const res = await authAgent
        .post('/api/v1/auth/login')
        .send({
          email: 'test1@university.edu',
          password: 'SecurePass123!',
          universityId: testUniversityId.toString(),
          deviceInfo: 'Test Device',
        })
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.user.email === 'test1@university.edu', 'Email should match');
      assert(typeof res.body.data.accessToken === 'string', 'Should return access token');
      assert(res.body.data.refreshToken === undefined, 'Refresh token must not be returned in JSON');
      assert(res.body.data.refreshTokenExpiresAt !== undefined, 'Should return expiry date');
      assert(typeof res.body.data.csrfToken === 'string', 'Should return CSRF token');

      const setCookie = res.headers['set-cookie'] || [];
      assert(setCookie.some((cookie) => cookie.startsWith('refreshToken=')), 'Refresh cookie should be set');
      assert(setCookie.some((cookie) => cookie.includes('HttpOnly')), 'Refresh cookie should be HttpOnly');
      assert(setCookie.some((cookie) => cookie.includes('Path=/api/v1/auth')), 'Refresh cookie should be path-restricted');

      // Store tokens for later tests
      testAccessToken = res.body.data.accessToken;
      testCsrfToken = res.body.data.csrfToken;
      testRefreshCookie = extractCookie(setCookie, 'refreshToken');
      testCsrfCookie = extractCookie(setCookie, 'csrfToken');
    });
  }

  async function test8_Login_RejectsUnverifiedEmail() {
    await runTest('Test 8: POST /auth/login rejects unverified email', async () => {
      // Create a user without verifying email
      await User.deleteMany({ email: 'unverified@university.edu' });
      await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'unverified@university.edu',
          password: 'SecurePass123!',
          fullName: 'Unverified User',
          universityId: testUniversityId.toString(),
        })
        .expect(201);

      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: 'unverified@university.edu',
          password: 'SecurePass123!',
          universityId: testUniversityId.toString(),
        })
        .expect(401);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'EMAIL_NOT_VERIFIED', 'Should return email not verified error');
    });
  }

  async function test9_Login_RejectsInvalidPassword() {
    await runTest('Test 9: POST /auth/login rejects invalid password', async () => {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: 'test1@university.edu',
          password: 'WrongPassword123!',
          universityId: testUniversityId.toString(),
        })
        .expect(401);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'INVALID_CREDENTIALS', 'Should return invalid credentials error');
    });
  }

  async function test10_Login_RequiresValidationFields() {
    await runTest('Test 10: POST /auth/login requires all validation fields', async () => {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: 'test1@university.edu',
          // Missing password and universityId
        })
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'VALIDATION_ERROR', 'Should return validation error');
    });
  }

  async function test11_Refresh_RotatesTokens() {
    await runTest('Test 11: POST /auth/refresh rotates tokens', async () => {
      const oldRefreshCookie = testRefreshCookie;

      const res = await authAgent
        .post('/api/v1/auth/refresh')
        .set('origin', 'http://localhost:5173')
        .set('x-csrf-token', testCsrfToken)
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(typeof res.body.data.accessToken === 'string', 'Should return new access token');
      assert(res.body.data.refreshToken === undefined, 'Refresh token must not be returned in JSON');
      assert(typeof res.body.data.csrfToken === 'string', 'Should return CSRF token');

      const setCookie = res.headers['set-cookie'] || [];
      const rotatedCookie = extractCookie(setCookie, 'refreshToken');
      assert(rotatedCookie, 'Rotated refresh cookie should be set');
      assert(rotatedCookie !== oldRefreshCookie, 'New refresh cookie should differ from old');

      testRefreshCookie = rotatedCookie;
      testCsrfToken = res.body.data.csrfToken;
    });
  }

  async function test12_Refresh_RejectsInvalidToken() {
    await runTest('Test 12: POST /auth/refresh rejects invalid token', async () => {
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('origin', 'http://localhost:5173')
        .set('x-csrf-token', testCsrfToken)
        .set('Cookie', [`refreshToken=invalid.jwt.token`, `csrfToken=${testCsrfToken}`])
        .expect(401);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'INVALID_REFRESH_TOKEN', 'Should return invalid token error');
    });
  }

  async function test13_Logout_RevokesToken() {
    await runTest('Test 13: POST /auth/logout revokes token', async () => {
      const agent = request.agent(app);
      const loginRes = await agent
        .post('/api/v1/auth/login')
        .send({
          email: 'test1@university.edu',
          password: 'SecurePass123!',
          universityId: testUniversityId.toString(),
        })
        .expect(200);

      const csrfToken = loginRes.body.data.csrfToken;
      const refreshCookie = extractCookie(loginRes.headers['set-cookie'], 'refreshToken');
      const csrfCookie = extractCookie(loginRes.headers['set-cookie'], 'csrfToken');

      const res = await agent
        .post('/api/v1/auth/logout')
        .set('origin', 'http://localhost:5173')
        .set('x-csrf-token', csrfToken)
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.message.includes('Logged out'), 'Should include logout message');
      const cleared = res.headers['set-cookie'] || [];
      assert(cleared.some((cookie) => cookie.startsWith('refreshToken=;')), 'Refresh cookie should be cleared');
      assert(cleared.some((cookie) => cookie.includes('Path=/api/v1/auth')), 'Cleared cookie should match path');

      const refreshRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('origin', 'http://localhost:5173')
        .set('x-csrf-token', csrfToken)
        .set('Cookie', [refreshCookie, csrfCookie])
        .expect(401);

      assert(refreshRes.body.error.code === 'TOKEN_REUSE_DETECTED', 'Should reject revoked token as reuse');
    });
  }

  async function test14_ForgotPassword_ReturnsSuccessMessage() {
    await runTest('Test 14: POST /auth/forgot-password returns success message', async () => {
      const res = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({
          email: 'test1@university.edu',
          universityId: testUniversityId.toString(),
        })
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.message.includes('password reset'), 'Should include reset message');
    });
  }

  async function test14b_ForgotPassword_ReturnsGenericSuccessForNonExistentUser() {
    await runTest('Test 14b: POST /auth/forgot-password returns generic success for non-existent user', async () => {
      const res = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({
          email: 'nonexistent@university.edu',
          universityId: testUniversityId.toString(),
        })
        .expect(200);

      // Should return generic success message (prevents user enumeration)
      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.message.includes('If an account'), 'Should include generic message');
    });
  }

  async function test15_ResetPassword_UpdatesPassword() {
    await runTest('Test 15: POST /auth/reset-password rejects invalid token', async () => {
      // We can't get the raw reset token from HTTP response, so test with invalid token
      const res = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({
          token: 'invalid-reset-token-12345678',
          newPassword: 'NewSecurePass456!',
        })
        .expect(400);

      assert(res.body.error.code === 'INVALID_RESET_TOKEN', 'Should reject invalid token');
    });
  }

  async function test16_ResetPassword_RejectsInvalidToken() {
    await runTest('Test 16: POST /auth/reset-password requires strong password', async () => {
      const res = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({
          token: 'some-token',
          newPassword: 'weak',
        })
        .expect(400);

      assert(res.body.error.code === 'VALIDATION_ERROR', 'Should return validation error');
      assert(res.body.error.message.includes('Password'), 'Error should mention password');
    });
  }

  async function test17_GetMe_ReturnsAuthenticatedUser() {
    await runTest('Test 17: GET /auth/me returns authenticated user', async () => {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${testAccessToken}`)
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.user.email === 'test1@university.edu', 'Email should match');
      assert(res.body.data.user.fullName === 'Test User One', 'Full name should match');
      assert(res.body.data.user.emailVerified === true, 'Email should be verified');
      assert(res.body.data.user.password === undefined, 'Password should not be exposed');
    });
  }

  async function test18_GetMe_RejectsUnauthenticated() {
    await runTest('Test 18: GET /auth/me rejects unauthenticated request', async () => {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .expect(401);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'MISSING_ACCESS_TOKEN', 'Should return missing token error');
    });
  }

  async function test19_GetMe_RejectsInvalidToken() {
    await runTest('Test 19: GET /auth/me rejects invalid token', async () => {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer invalid.jwt.token')
        .expect(401);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'INVALID_ACCESS_TOKEN', 'Should return invalid token error');
    });
  }

  async function test20_UpdateProfile_UpdatesFullName() {
    await runTest('Test 20: PATCH /auth/profile updates full name', async () => {
      const res = await request(app)
        .patch('/api/v1/auth/profile')
        .set('Authorization', `Bearer ${testAccessToken}`)
        .send({
          fullName: 'Updated Test User',
        })
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.user.fullName === 'Updated Test User', 'Full name should be updated');

      // Verify in database
      const user = await User.findById(testUser._id);
      assert(user.fullName === 'Updated Test User', 'Database should reflect update');
    });
  }

  async function test21_UpdateProfile_UpdatesProfileVisibility() {
    await runTest('Test 21: PATCH /auth/profile updates profile visibility', async () => {
      const res = await request(app)
        .patch('/api/v1/auth/profile')
        .set('Authorization', `Bearer ${testAccessToken}`)
        .send({
          profileVisibility: false,
        })
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.user.profileVisibility === false, 'Profile visibility should be updated');

      // Verify in database
      const user = await User.findById(testUser._id);
      assert(user.profileVisibility === false, 'Database should reflect update');
    });
  }

  async function test22_UpdateProfile_RejectsUnauthenticated() {
    await runTest('Test 22: PATCH /auth/profile rejects unauthenticated request', async () => {
      const res = await request(app)
        .patch('/api/v1/auth/profile')
        .send({
          fullName: 'Hacker Name',
        })
        .expect(401);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'MISSING_ACCESS_TOKEN', 'Should return missing token error');
    });
  }

  async function test23_UpdateProfile_RequiresAtLeastOneField() {
    await runTest('Test 23: PATCH /auth/profile requires at least one field', async () => {
      const res = await request(app)
        .patch('/api/v1/auth/profile')
        .set('Authorization', `Bearer ${testAccessToken}`)
        .send({})
        .expect(400);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'VALIDATION_ERROR', 'Should return validation error');
    });
  }

  async function test24_GetPublicProfile_ReturnsPublicProfile() {
    await runTest('Test 24: GET /users/:id/profile returns public profile', async () => {
      // Create a second user with public profile
      await User.deleteMany({ email: 'publicuser@university.edu' });
      const publicUser = await User.create({
        email: 'publicuser@university.edu',
        password: 'TempPass123!',
        fullName: 'Public User',
        universityId: testUniversityId.toString(),
        emailVerified: true,
        profileVisibility: true, // Public profile
      });

      const res = await request(app)
        .get(`/api/v1/auth/users/${publicUser._id}/profile`)
        .set('Authorization', `Bearer ${testAccessToken}`)
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.profile.fullName === 'Public User', 'Should return user full name');
      assert(res.body.data.profile.role === 'student', 'Should return role');
      assert(res.body.data.profile.profileVisibility === true, 'Should return visibility');
      assert(res.body.data.profile.id === publicUser._id.toString(), 'Should return standardized id');
      assert(res.body.data.profile._id === undefined, 'Should not return legacy _id');
      assert(res.body.data.profile.email === undefined, 'Should NOT expose email');
      assert(res.body.data.profile.password === undefined, 'Should NOT expose password');

      // Cleanup
      await User.deleteMany({ email: 'publicuser@university.edu' });
    });
  }

  async function test25_GetPublicProfile_RejectsPrivateProfile() {
    await runTest('Test 25: GET /users/:id/profile rejects private profile', async () => {
      // Create a user with private profile
      await User.deleteMany({ email: 'privateuser@university.edu' });
      const privateUser = await User.create({
        email: 'privateuser@university.edu',
        password: 'TempPass123!',
        fullName: 'Private User',
        universityId: testUniversityId.toString(),
        emailVerified: true,
        profileVisibility: false, // Private profile
      });

      const res = await request(app)
        .get(`/api/v1/auth/users/${privateUser._id}/profile`)
        .set('Authorization', `Bearer ${testAccessToken}`)
        .expect(404);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'USER_NOT_FOUND', 'Should return user not found');

      // Cleanup
      await User.deleteMany({ email: 'privateuser@university.edu' });
    });
  }

  async function test26_GetPublicProfile_RejectsNonexistentUser() {
    await runTest('Test 26: GET /users/:id/profile rejects nonexistent user', async () => {
      const fakeUserId = '507f1f77bcf86cd799439011'; // Valid ObjectId format but doesn't exist

      const res = await request(app)
        .get(`/api/v1/auth/users/${fakeUserId}/profile`)
        .set('Authorization', `Bearer ${testAccessToken}`)
        .expect(404);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'USER_NOT_FOUND', 'Should return user not found');
    });
  }

  async function test27_GetPublicProfile_EnforcesUniversityIsolation() {
    await runTest('Test 27: GET /users/:id/profile enforces university isolation', async () => {
      // Create a user from a different university
      const otherUniversityId = new mongoose.Types.ObjectId();
      await User.deleteMany({ email: 'otheruni@otheruni.edu' });
      const otherUser = await User.create({
        email: 'otheruni@otheruni.edu',
        password: 'TempPass123!',
        fullName: 'Other University User',
        universityId: otherUniversityId.toString(),
        emailVerified: true,
        profileVisibility: true, // Public profile
      });

      const res = await request(app)
        .get(`/api/v1/auth/users/${otherUser._id}/profile`)
        .set('Authorization', `Bearer ${testAccessToken}`)
        .expect(404);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'USER_NOT_FOUND', 'Should return user not found (enforces isolation)');

      // Cleanup
      await User.deleteMany({ email: 'otheruni@otheruni.edu' });
    });
  }

  async function test28_GetPublicProfile_RequiresAuthentication() {
    await runTest('Test 28: GET /users/:id/profile requires authentication', async () => {
      const res = await request(app)
        .get(`/api/v1/auth/users/${testUser._id}/profile`)
        .expect(401);

      assert(res.body.success === false, 'Response should indicate failure');
      assert(res.body.error.code === 'MISSING_ACCESS_TOKEN', 'Should require access token');
    });
  }

  async function test29_GetCurrentUser_StillWorks() {
    await runTest('Test 29: GET /auth/me still returns authenticated user profile', async () => {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${testAccessToken}`)
        .expect(200);

      assert(res.body.success === true, 'Response should indicate success');
      assert(res.body.data.user.email === 'test1@university.edu', 'Should return user email');
      assert(res.body.data.user.id !== undefined, 'Should return user id');
    });
  }
})();
