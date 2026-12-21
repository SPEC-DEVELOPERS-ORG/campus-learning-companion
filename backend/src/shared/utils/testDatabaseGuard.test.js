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

import { validateTestDatabase, getTestDatabaseUri, verifyGuardWorks } from './testDatabaseGuard.js';

let testCount = 0;
let passCount = 0;
let failCount = 0;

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
    validateTestDatabase('mongodb://localhost/campus-test', undefined);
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
    if (!error.message.includes('must contain \'test\'')) {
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
    // Could be caught by either database name check or hostname check
    if (!error.message.includes('must contain \'test\'') && !error.message.includes('production hostname')) {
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

runTest('Accepts valid test database (simple)', () => {
  validateTestDatabase('mongodb://localhost/campus-learning-test', 'test');
});

runTest('Accepts valid test database (with port)', () => {
  validateTestDatabase('mongodb://localhost:27017/campus-learning-test', 'test');
});

runTest('Accepts test database with query params', () => {
  validateTestDatabase('mongodb://localhost:27017/campus-test?retryWrites=true', 'test');
});

runTest('Accepts test database with authentication', () => {
  validateTestDatabase('mongodb://user:pass@localhost:27017/my-test-db', 'test');
});

runTest('Accepts MongoDB Atlas test cluster', () => {
  validateTestDatabase('mongodb+srv://user:pass@test.cluster.mongodb.net/test-db', 'test');
});

runTest('Accepts test database (case insensitive)', () => {
  validateTestDatabase('mongodb://localhost/campus-TEST', 'test');
});

runTest('Accepts test database with underscores', () => {
  validateTestDatabase('mongodb://localhost/campus_learning_test', 'test');
});

// === UTILITY FUNCTION TESTS ===

runTest('getTestDatabaseUri returns default when no URI provided', () => {
  const uri = getTestDatabaseUri();
  if (!uri.includes('campus-learning-test')) {
    throw new Error('Should return default test URI');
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

runTest('getTestDatabaseUri accepts valid URI', () => {
  const uri = getTestDatabaseUri('mongodb://localhost/my-test-db');
  if (uri !== 'mongodb://localhost/my-test-db') {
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
