/**
 * User Model Tests
 *
 * Basic validation tests for User schema.
 *
 * To run manually:
 *   node backend/src/modules/auth/user.model.test.js
 *
 * Note: Full test infrastructure (Jest/Mocha) is not configured yet.
 * These tests verify model logic without requiring MongoDB connection.
 */

import { User } from './user.model.js';
import { ROLES } from '../../shared/constants/roles.js';
import mongoose from 'mongoose';
import crypto from 'crypto';

// Track test failures
let failures = 0;

// Mock ObjectId for testing without DB connection
const mockUniversityId = new mongoose.Types.ObjectId();

console.log('🧪 Starting User Model Tests\n');

// ============================================================================
// ASYNC TEST RUNNER
// ============================================================================

async function runTests() {
  // ============================================================================
  // TEST 1: Schema validation - required fields
  // ============================================================================
  console.log('Test 1: Required fields validation');
  try {
    const invalidUser = new User({});
    const error = invalidUser.validateSync();

    if (error && error.errors.fullName && error.errors.email && error.errors.password && error.errors.universityId) {
      console.log('✅ PASS: Required fields are enforced\n');
    } else {
      console.log('❌ FAIL: Required field validation is incomplete\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in required fields test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 2: Default values
  // ============================================================================
  console.log('Test 2: Default values');
  try {
    const user = new User({
      fullName: 'Test User',
      email: 'test@ju.edu.et',
      password: 'password123',
      universityId: mockUniversityId,
    });

    if (user.role === ROLES.STUDENT && user.emailVerified === false && user.profileVisibility === true) {
      console.log('✅ PASS: Default values are correct (role=student, emailVerified=false, profileVisibility=true)\n');
    } else {
      console.log('❌ FAIL: Default values are incorrect\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in default values test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 3: Email validation
  // ============================================================================
  console.log('Test 3: Email format validation');
  try {
    const invalidEmailUser = new User({
      fullName: 'Test User',
      email: 'invalid-email',
      password: 'password123',
      universityId: mockUniversityId,
    });
    const error = invalidEmailUser.validateSync();

    if (error && error.errors.email) {
      console.log('✅ PASS: Invalid email format is rejected\n');
    } else {
      console.log('❌ FAIL: Invalid email format was not rejected\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in email validation test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 4: Role enum validation
  // ============================================================================
  console.log('Test 4: Role enum validation');
  try {
    const invalidRoleUser = new User({
      fullName: 'Test User',
      email: 'test@ju.edu.et',
      password: 'password123',
      universityId: mockUniversityId,
      role: 'invalid-role',
    });
    const error = invalidRoleUser.validateSync();

    if (error && error.errors.role) {
      console.log('✅ PASS: Invalid role is rejected\n');
    } else {
      console.log('❌ FAIL: Invalid role was not rejected\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in role validation test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 5: Password hashing
  // ============================================================================
  console.log('Test 5: Password hashing with argon2');
  try {
    const user = new User({
      fullName: 'Test User',
      email: 'test@ju.edu.et',
      password: 'password123',
      universityId: mockUniversityId,
    });

    // Test that hashPassword method exists and works
    const hashedPassword = await user.hashPassword('testPassword');
    if (hashedPassword && hashedPassword.startsWith('$argon2id$') && hashedPassword !== 'testPassword') {
      console.log('✅ PASS: Password is hashed with argon2id\n');
    } else {
      console.log('❌ FAIL: Password hashing did not produce valid argon2id hash\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Password hashing failed\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 6: Password verification
  // ============================================================================
  console.log('Test 6: Password verification');
  try {
    const user = new User({
      fullName: 'Test User',
      email: 'test@ju.edu.et',
      password: 'password123',
      universityId: mockUniversityId,
    });

    // Hash a password
    const hashedPassword = await user.hashPassword('correctPassword');
    user.password = hashedPassword;

    // Test verification with correct password
    const isValidCorrect = await user.verifyPassword('correctPassword');
    const isValidWrong = await user.verifyPassword('wrongPassword');

    if (isValidCorrect === true && isValidWrong === false) {
      console.log('✅ PASS: Password verification works correctly\n');
    } else {
      console.log('❌ FAIL: Password verification logic is incorrect\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in password verification test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 7: Token hashing static method
  // ============================================================================
  console.log('Test 7: Token hashing static method');
  try {
    const plainToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = User.hashToken(plainToken);

    // SHA-256 hash should be 64 hex characters
    if (hashedToken && hashedToken.length === 64 && hashedToken !== plainToken) {
      console.log('✅ PASS: Token hashing produces SHA-256 hash\n');
    } else {
      console.log('❌ FAIL: Token hashing did not produce valid SHA-256 hash\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in token hashing test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 8: Public profile method
  // ============================================================================
  console.log('Test 8: Public profile method');
  try {
    const user = new User({
      fullName: 'Test User',
      email: 'test@ju.edu.et',
      password: 'password123',
      universityId: mockUniversityId,
    });

    const publicProfile = user.getPublicProfile();

    // Public profile should NOT include email, password, or tokens
    if (
      publicProfile.fullName &&
      !publicProfile.email &&
      !publicProfile.password &&
      !publicProfile.emailVerificationToken &&
      !publicProfile.passwordResetToken
    ) {
      console.log('✅ PASS: Public profile excludes sensitive fields\n');
    } else {
      console.log('❌ FAIL: Public profile exposes sensitive fields\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in public profile test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 9: Authenticated profile method
  // ============================================================================
  console.log('Test 9: Authenticated profile method');
  try {
    const user = new User({
      fullName: 'Test User',
      email: 'test@ju.edu.et',
      password: 'password123',
      universityId: mockUniversityId,
    });

    const authProfile = user.getAuthProfile();

    // Auth profile should include email but NOT password or tokens
    if (
      authProfile.email === 'test@ju.edu.et' &&
      !authProfile.password &&
      !authProfile.emailVerificationToken &&
      !authProfile.passwordResetToken
    ) {
      console.log('✅ PASS: Auth profile includes email but excludes sensitive tokens\n');
    } else {
      console.log('❌ FAIL: Auth profile structure is incorrect\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in auth profile test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 10: toJSON transformation
  // ============================================================================
  console.log('Test 10: toJSON transformation (security-critical)');
  try {
    const user = new User({
      fullName: 'Test User',
      email: 'test@ju.edu.et',
      password: 'password123',
      universityId: mockUniversityId,
      emailVerificationToken: 'secret-token-123',
      passwordResetToken: 'secret-reset-456',
    });

    const json = user.toJSON();

    // toJSON should NEVER expose password or private tokens
    if (
      !json.password &&
      !json.emailVerificationToken &&
      !json.passwordResetToken &&
      !json.__v
    ) {
      console.log('✅ PASS: toJSON removes all sensitive fields\n');
    } else {
      console.log('❌ FAIL: toJSON exposes sensitive fields (SECURITY RISK)\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in toJSON test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 11: Password field select: false
  // ============================================================================
  console.log('Test 11: Password field has select: false');
  try {
    const schema = User.schema;
    const passwordField = schema.path('password');

    if (passwordField && passwordField.options.select === false) {
      console.log('✅ PASS: Password field has select: false (not included in queries by default)\n');
    } else {
      console.log('❌ FAIL: Password field does not have select: false\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in password select test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 12: Timestamps configuration
  // ============================================================================
  console.log('Test 12: Timestamps configuration');
  try {
    const schema = User.schema;
    const hasTimestamps = schema.options.timestamps === true;
    const hasCreatedAt = schema.path('createdAt') !== undefined;
    const hasUpdatedAt = schema.path('updatedAt') !== undefined;

    if (hasTimestamps && hasCreatedAt && hasUpdatedAt) {
      console.log('✅ PASS: Timestamps are configured correctly in schema\n');
    } else {
      console.log('❌ FAIL: Timestamps are not configured correctly\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in timestamps test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 13: Partial indexes for tokens
  // ============================================================================
  console.log('Test 13: Partial indexes for tokens with $type: "string"');
  try {
    const indexes = User.schema.indexes();
    const emailVerificationIndex = indexes.find(idx =>
      idx[0].emailVerificationToken === 1
    );
    const passwordResetIndex = indexes.find(idx =>
      idx[0].passwordResetToken === 1
    );

    // Check that partial indexes exist
    const hasEmailIndex = emailVerificationIndex &&
      emailVerificationIndex[1] &&
      emailVerificationIndex[1].partialFilterExpression;
    const hasResetIndex = passwordResetIndex &&
      passwordResetIndex[1] &&
      passwordResetIndex[1].partialFilterExpression;

    // Check that they use $type: 'string'
    const emailFilterUsesType = hasEmailIndex &&
      emailVerificationIndex[1].partialFilterExpression.emailVerificationToken &&
      emailVerificationIndex[1].partialFilterExpression.emailVerificationToken.$type === 'string';
    const resetFilterUsesType = hasResetIndex &&
      passwordResetIndex[1].partialFilterExpression.passwordResetToken &&
      passwordResetIndex[1].partialFilterExpression.passwordResetToken.$type === 'string';

    if (emailFilterUsesType && resetFilterUsesType) {
      console.log('✅ PASS: Partial indexes use $type: "string" filter\n');
    } else {
      console.log('❌ FAIL: Partial indexes do not use correct $type: "string" filter\n');
      console.log('  Email index filter:', JSON.stringify(emailVerificationIndex?.[1]?.partialFilterExpression));
      console.log('  Reset index filter:', JSON.stringify(passwordResetIndex?.[1]?.partialFilterExpression));
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in partial indexes test\n', err.message);
    failures++;
  }

  console.log('✅ All User Model tests completed\n');
  console.log('Note: These tests validate schema structure and methods without database connection.');
  console.log('Integration tests with MongoDB will be added when test infrastructure is configured.\n');
}

// ============================================================================
// RUN TESTS AND HANDLE EXIT CODE
// ============================================================================

runTests()
  .then(() => {
    if (failures > 0) {
      console.log(`❌ ${failures} test(s) FAILED\n`);
      process.exitCode = 1;
    } else {
      console.log('✅ All tests PASSED\n');
      process.exitCode = 0;
    }
  })
  .catch((error) => {
    console.error('❌ Test runner failed:', error);
    process.exitCode = 1;
  });
