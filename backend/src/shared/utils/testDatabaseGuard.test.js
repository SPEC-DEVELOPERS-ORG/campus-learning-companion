/**
 * TEST DATABASE GUARD TESTS
 * 
 * Verifies that the test database safety guard correctly rejects
 * production-looking configurations and accepts valid test configurations.
 * 
 * RUN: NODE_ENV=test node backend/src/shared/utils/testDatabaseGuard.test.js
 * 
 * Note: This test file sets NODE_ENV=test internally to test default parameter behavior.
 */

// Set NODE_ENV=test for this test file to test default parameter behavior
process.env.NODE_ENV = 'test';

import {
  validateTestDatabase,
  getTestDatabaseUri,
  verifyGuardWorks,
  generateTestRunId,
  buildTestDatabaseUri,
} from './testDatabaseGuard.js';

const RUN_ID = '123e4567-e89b-42d3-a456-426614174000';
const VALID_URI = `mongodb://localhost:27017/campus-learning-test-${RUN_ID}`;

let testCount = 0;
let passCount = 0;
let failCount = 0;

function assertThrowsGuard(uri, pattern) {
  let threw = false;
  try {
    validateTestDatabase(uri, 'test');
  } catch (error) {
    threw = true;
    if (!pattern.test(error.message)) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
}

function runTest(description, testFn) {
  testCount++;
  try {
    testFn();
    console.log(`✓ Test ${testCount}: ${description}`);
    passCount++;
  } catch (error) {
    console.error(`✗ Test ${testCount}: ${description}`);
    console.error(`  Error: ${error.message}`);
    failCount++;
  }
}

console.log('🧪 Starting Test Database Guard Tests\n');

// === REJECTION TESTS (should throw errors) ===

runTest('Rejects when NODE_ENV is not test', () => {
  let threw = false;
  try {
    validateTestDatabase('mongodb://localhost/campus-test', 'production');
  } catch (error) {
    threw = true;
    if (!error.message.includes('NODE_ENV=test')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

runTest('Uses default NODE_ENV when undefined passed', () => {
  // When undefined is explicitly passed, default parameter takes over
  // So it will use process.env.NODE_ENV
  // In this test environment, NODE_ENV=test, so it should PASS validation
  try {
    validateTestDatabase(VALID_URI, undefined);
    // Should succeed because default kicks in and NODE_ENV=test in this process
  } catch (error) {
    throw new Error('Should not have thrown error when undefined triggers default: ' + error.message);
  }
});

runTest('Rejects database name without "test"', () => {
  let threw = false;
  try {
    validateTestDatabase('mongodb://localhost/campus-learning', 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('campus-learning-test-<UUID>')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

runTest('Rejects test database without UUID run identifier', () => {
  let threw = false;
  try {
    validateTestDatabase('mongodb://localhost:27017/campus-learning-test', 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('campus-learning-test-<UUID>')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

runTest('Rejects production database name', () => {
  let threw = false;
  try {
    validateTestDatabase('mongodb://localhost/campus-production', 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('production indicator')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

runTest('Rejects database name with "prod"', () => {
  let threw = false;
  try {
    validateTestDatabase('mongodb://localhost/campus-prod-test', 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('production indicator')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

runTest('Rejects database name with "live"', () => {
  let threw = false;
  try {
    validateTestDatabase('mongodb://localhost/campus-live-test', 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('production indicator')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

runTest('Rejects MongoDB Atlas production cluster', () => {
  let threw = false;
  try {
    // Database name without 'test' will be caught first
    validateTestDatabase('mongodb+srv://user:pass@prod.cluster.mongodb.net/mydb', 'test');
  } catch (error) {
    threw = true;
    if (
      !error.message.includes('campus-learning-test-<UUID>') &&
      !error.message.includes('not an allowed test host')
    ) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

runTest('Rejects empty URI', () => {
  let threw = false;
  try {
    validateTestDatabase('', 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('URI is required')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

runTest('Rejects null URI', () => {
  let threw = false;
  try {
    validateTestDatabase(null, 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('URI is required')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error');
});

// === ACCEPTANCE TESTS (should NOT throw errors) ===

runTest('Accepts valid test database with UUID run id (simple)', () => {
  validateTestDatabase(VALID_URI, 'test');
});

runTest('Accepts valid test database with UUID run id (with port)', () => {
  validateTestDatabase(`mongodb://localhost:27017/campus-learning-test-${RUN_ID}`, 'test');
});

runTest('Accepts test database with UUID run id and query params', () => {
  validateTestDatabase(`mongodb://localhost:27017/campus-learning-test-${RUN_ID}?retryWrites=true`, 'test');
});

runTest('Accepts test database with UUID run id and authentication', () => {
  validateTestDatabase(`mongodb://user:pass@localhost:27017/campus-learning-test-${RUN_ID}`, 'test');
});

runTest('Rejects remote Atlas host by default even with valid database name', () => {
  let threw = false;
  try {
    validateTestDatabase(`mongodb+srv://user:pass@test.cluster.mongodb.net/campus-learning-test-${RUN_ID}`, 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('not an allowed test host')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error for remote host');
});

runTest('Accepts remote host only when explicitly allowlisted', () => {
  process.env.TEST_DB_ALLOWED_HOSTS = 'test.cluster.mongodb.net';
  try {
    validateTestDatabase(`mongodb+srv://user:pass@test.cluster.mongodb.net/campus-learning-test-${RUN_ID}`, 'test');
  } finally {
    delete process.env.TEST_DB_ALLOWED_HOSTS;
  }
});

runTest('Rejects non-UUID 36-character suffix', () => {
  let threw = false;
  try {
    validateTestDatabase('mongodb://localhost:27017/campus-learning-test-zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz', 'test');
  } catch (error) {
    threw = true;
    if (!error.message.includes('campus-learning-test-<UUID>')) {
      throw new Error('Wrong error message: ' + error.message);
    }
  }
  if (!threw) throw new Error('Should have thrown error for non-UUID suffix');
});

runTest('Rejects nested or traversal database paths', () => {
  assertThrowsGuard(`mongodb://localhost:27017/campus-learning-test-${RUN_ID}/extra`, /Could not extract database name/);
  assertThrowsGuard(`mongodb://localhost:27017/campus-learning-test-${RUN_ID}%2Fprod`, /Could not extract database name/);
  assertThrowsGuard(
    `mongodb://localhost:27017/campus-learning-test-${RUN_ID}/../production`,
    /production indicator|Could not extract database name/
  );
});

runTest('Rejects invalid URI and unsupported schemes', () => {
  assertThrowsGuard('not-a-mongodb-uri', /Could not parse database URI/);
  assertThrowsGuard(`http://localhost:27017/campus-learning-test-${RUN_ID}`, /mongodb:\/\/ or mongodb\+srv:\/\//);
});

// === UTILITY FUNCTION TESTS ===

runTest('generateTestRunId returns a valid UUID', () => {
  const id = generateTestRunId();
  if (!/^[a-f0-9-]{36}$/.test(id)) {
    throw new Error('Run ID should be a UUID: ' + id);
  }
});

runTest('buildTestDatabaseUri builds a validated URI', () => {
  const uri = buildTestDatabaseUri('mongodb://localhost:27017', RUN_ID);
  if (uri !== `mongodb://localhost:27017/campus-learning-test-${RUN_ID}`) {
    throw new Error('Unexpected URI: ' + uri);
  }
  validateTestDatabase(uri, 'test');
});

runTest('getTestDatabaseUri returns a default with UUID when no URI provided', () => {
  const uri = getTestDatabaseUri();
  if (!/^mongodb:\/\/localhost:27017\/campus-learning-test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uri)) {
    throw new Error('Should return default test URI with UUID: ' + uri);
  }
});

runTest('getTestDatabaseUri validates provided URI', () => {
  let threw = false;
  try {
    getTestDatabaseUri('mongodb://localhost/production-db');
  } catch (error) {
    threw = true;
  }
  if (!threw) throw new Error('Should have thrown error for invalid URI');
});

runTest('getTestDatabaseUri accepts valid URI with UUID', () => {
  const uri = getTestDatabaseUri(VALID_URI);
  if (uri !== VALID_URI) {
    throw new Error('Should return validated URI');
  }
});

runTest('verifyGuardWorks returns true', () => {
  const result = verifyGuardWorks();
  if (result !== true) {
    throw new Error('Guard self-verification failed');
  }
});

// === SUMMARY ===

console.log('\n' + '='.repeat(50));
console.log(`Total Tests: ${testCount}`);
console.log(`✓ Passed: ${passCount}`);
console.log(`✗ Failed: ${failCount}`);
console.log('='.repeat(50));

if (failCount > 0) {
  console.error('\n❌ Some tests failed');
  process.exit(1);
} else {
  console.log('\n✅ All test database guard tests passed');
  process.exit(0);
}
