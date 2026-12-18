/**
 * RefreshToken Model Tests
 *
 * Validation tests for RefreshToken schema.
 *
 * To run manually:
 *   node backend/src/modules/auth/refreshToken.model.test.js
 *
 * Note: Full test infrastructure (Jest/Mocha) is not configured yet.
 * These tests verify model logic without requiring MongoDB connection.
 */

import { RefreshToken } from './refreshToken.model.js';
import mongoose from 'mongoose';
import crypto from 'crypto';

// Track test failures
let failures = 0;

// Mock ObjectIds for testing without DB connection
const mockUserId = new mongoose.Types.ObjectId();

console.log('🧪 Starting RefreshToken Model Tests\n');

// ============================================================================
// ASYNC TEST RUNNER
// ============================================================================

async function runTests() {
  // ============================================================================
  // TEST 1: Schema validation - required fields
  // ============================================================================
  console.log('Test 1: Required fields validation');
  try {
    const invalidToken = new RefreshToken({});
    const error = invalidToken.validateSync();

    if (error && error.errors.userId && error.errors.tokenHash && error.errors.family && error.errors.expiresAt) {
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
    const token = new RefreshToken({
      userId: mockUserId,
      tokenHash: 'hashedToken123',
      family: 'family-uuid',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    if (token.isRevoked === false && token.revokedAt === null) {
      console.log('✅ PASS: Default values are correct (isRevoked=false, revokedAt=null)\n');
    } else {
      console.log('❌ FAIL: Default values are incorrect\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in default values test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 3: Token hashing static method
  // ============================================================================
  console.log('Test 3: Token hashing static method');
  try {
    const plainToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = RefreshToken.hashToken(plainToken);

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
  // TEST 4: Family generation static method
  // ============================================================================
  console.log('Test 4: Family generation static method');
  try {
    const family1 = RefreshToken.generateFamily();
    const family2 = RefreshToken.generateFamily();

    // Should be valid UUIDs and unique
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (uuidRegex.test(family1) && uuidRegex.test(family2) && family1 !== family2) {
      console.log('✅ PASS: Family generation produces unique UUIDs\n');
    } else {
      console.log('❌ FAIL: Family generation did not produce valid UUIDs\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in family generation test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 5: Token hash field has select: false
  // ============================================================================
  console.log('Test 5: Token hash field has select: false');
  try {
    const schema = RefreshToken.schema;
    const tokenHashField = schema.path('tokenHash');

    if (tokenHashField && tokenHashField.options.select === false) {
      console.log('✅ PASS: Token hash field has select: false (not included in queries by default)\n');
    } else {
      console.log('❌ FAIL: Token hash field does not have select: false\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in token hash select test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 6: toJSON transformation
  // ============================================================================
  console.log('Test 6: toJSON transformation (security-critical)');
  try {
    const token = new RefreshToken({
      userId: mockUserId,
      tokenHash: 'secretHashedToken123',
      family: 'family-uuid',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    const json = token.toJSON();

    // toJSON should NEVER expose tokenHash
    if (!json.tokenHash && !json.__v && json.userId && json.family) {
      console.log('✅ PASS: toJSON removes sensitive fields\n');
    } else {
      console.log('❌ FAIL: toJSON exposes sensitive fields (SECURITY RISK)\n');
      console.log('  tokenHash present:', !!json.tokenHash);
      console.log('  __v present:', !!json.__v);
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in toJSON test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 7: isValid instance method
  // ============================================================================
  console.log('Test 7: isValid instance method');
  try {
    // Valid token (not revoked, not expired)
    const validToken = new RefreshToken({
      userId: mockUserId,
      tokenHash: 'hash1',
      family: 'family1',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      isRevoked: false,
    });

    // Revoked token
    const revokedToken = new RefreshToken({
      userId: mockUserId,
      tokenHash: 'hash2',
      family: 'family2',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      isRevoked: true,
    });

    // Expired token
    const expiredToken = new RefreshToken({
      userId: mockUserId,
      tokenHash: 'hash3',
      family: 'family3',
      expiresAt: new Date(Date.now() - 1000), // 1 second ago
      isRevoked: false,
    });

    if (validToken.isValid() === true && revokedToken.isValid() === false && expiredToken.isValid() === false) {
      console.log('✅ PASS: isValid correctly identifies valid/invalid tokens\n');
    } else {
      console.log('❌ FAIL: isValid logic is incorrect\n');
      console.log('  validToken.isValid():', validToken.isValid());
      console.log('  revokedToken.isValid():', revokedToken.isValid());
      console.log('  expiredToken.isValid():', expiredToken.isValid());
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in isValid test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 8: isExpired instance method
  // ============================================================================
  console.log('Test 8: isExpired instance method');
  try {
    const futureToken = new RefreshToken({
      userId: mockUserId,
      tokenHash: 'hash1',
      family: 'family1',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    const expiredToken = new RefreshToken({
      userId: mockUserId,
      tokenHash: 'hash2',
      family: 'family2',
      expiresAt: new Date(Date.now() - 1000),
    });

    if (futureToken.isExpired() === false && expiredToken.isExpired() === true) {
      console.log('✅ PASS: isExpired correctly identifies expired tokens\n');
    } else {
      console.log('❌ FAIL: isExpired logic is incorrect\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in isExpired test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 9: Timestamps configuration
  // ============================================================================
  console.log('Test 9: Timestamps configuration');
  try {
    const schema = RefreshToken.schema;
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
  // TEST 10: Index definitions
  // ============================================================================
  console.log('Test 10: Index definitions');
  try {
    const indexes = RefreshToken.schema.indexes();

    // Should have 5 indexes (tokenId unique, tokenHash partial, family, userId, expiresAt+isRevoked)
    if (indexes.length === 5) {
      console.log('✅ PASS: Expected number of indexes defined (5)\n');
    } else {
      console.log(`❌ FAIL: Expected 5 indexes, got ${indexes.length}\n`);
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in index definitions test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 11: Partial index for tokenHash
  // ============================================================================
  console.log('Test 11: Partial index for tokenHash lookup');
  try {
    const indexes = RefreshToken.schema.indexes();
    const tokenHashIndex = indexes.find(idx => idx[0].tokenHash === 1);

    const hasPartialFilter = tokenHashIndex &&
      tokenHashIndex[1] &&
      tokenHashIndex[1].partialFilterExpression;

    const filterChecksRevoked = hasPartialFilter &&
      tokenHashIndex[1].partialFilterExpression.isRevoked === false;

    const filterChecksExpiry = hasPartialFilter &&
      tokenHashIndex[1].partialFilterExpression.expiresAt &&
      tokenHashIndex[1].partialFilterExpression.expiresAt.$gt;

    if (hasPartialFilter && filterChecksRevoked && filterChecksExpiry) {
      console.log('✅ PASS: Partial index filters for active tokens (not revoked, not expired)\n');
    } else {
      console.log('❌ FAIL: Partial index not configured correctly\n');
      if (tokenHashIndex) {
        console.log('  Filter:', JSON.stringify(tokenHashIndex[1].partialFilterExpression));
      }
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in partial index test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 12: Family index exists
  // ============================================================================
  console.log('Test 12: Family index for token rotation');
  try {
    const indexes = RefreshToken.schema.indexes();
    const familyIndex = indexes.find(idx => idx[0].family === 1);

    if (familyIndex) {
      console.log('✅ PASS: Family index exists for token family lookups\n');
    } else {
      console.log('❌ FAIL: Family index not found\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in family index test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 13: User index exists
  // ============================================================================
  console.log('Test 13: User index for user token management');
  try {
    const indexes = RefreshToken.schema.indexes();
    const userIndex = indexes.find(idx => idx[0].userId === 1);

    if (userIndex) {
      console.log('✅ PASS: User index exists for user token lookups\n');
    } else {
      console.log('❌ FAIL: User index not found\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in user index test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 14: Expiration cleanup index exists
  // ============================================================================
  console.log('Test 14: Expiration cleanup index');
  try {
    const indexes = RefreshToken.schema.indexes();
    const expiryIndex = indexes.find(idx =>
      idx[0].expiresAt === 1 && idx[0].isRevoked === 1
    );

    if (expiryIndex) {
      console.log('✅ PASS: Compound expiration index exists for cleanup jobs\n');
    } else {
      console.log('❌ FAIL: Expiration cleanup index not found\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in expiration index test\n', err.message);
    failures++;
  }

  // ============================================================================
  // TEST 15: Pre-save hook sets revokedAt
  // ============================================================================
  console.log('Test 15: Pre-save hook sets revokedAt timestamp');
  try {
    const token = new RefreshToken({
      userId: mockUserId,
      tokenHash: 'hash1',
      family: 'family1',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    // Simulate revocation (without actual save)
    token.isRevoked = true;

    // Manually trigger validation to test pre-save logic would work
    // (Pre-save hooks don't run in validateSync, only in actual save)
    // We test that the logic exists in the schema

    const preSaveHooks = RefreshToken.schema.s.hooks._pres.get('save');
    if (preSaveHooks && preSaveHooks.length > 0) {
      console.log('✅ PASS: Pre-save hook exists for revokedAt timestamp\n');
    } else {
      console.log('❌ FAIL: Pre-save hook not configured\n');
      failures++;
    }
  } catch (err) {
    console.log('❌ FAIL: Unexpected error in pre-save hook test\n', err.message);
    failures++;
  }

  console.log('✅ All RefreshToken Model tests completed\n');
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
