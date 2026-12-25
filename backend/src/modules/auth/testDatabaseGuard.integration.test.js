/**
 * TEST DATABASE GUARD INTEGRATION TEST
 * 
 * Demonstrates that the test database guard protects authentication tests
 * from connecting to production databases.
 * 
 * This test verifies the guard by:
 * 1. Attempting to run tests with production-looking database names
 * 2. Attempting to run tests in non-test environments
 * 3. Verifying tests succeed with valid test configurations
 * 
 * RUN: NODE_ENV=test node backend/src/modules/auth/testDatabaseGuard.integration.test.js
 */

import { spawn } from 'child_process';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { dropTestDatabase } from '../../shared/utils/testDatabaseGuard.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

let testCount = 0;
let passCount = 0;
let failCount = 0;

function runTest(description, testFn) {
  return new Promise((resolve) => {
    testCount++;
    testFn()
      .then(() => {
        console.log(`✓ Test ${testCount}: ${description}`);
        passCount++;
        resolve();
      })
      .catch((error) => {
        console.error(`✗ Test ${testCount}: ${description}`);
        console.error(`  Error: ${error.message}`);
        failCount++;
        resolve();
      });
  });
}

function runTestFile(filePath, env, expectedToFail = false) {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [filePath], {
      env: { ...process.env, ...env },
      cwd: join(__dirname, '..', '..', '..'),
    });

    let output = '';
    let errorOutput = '';

    child.stdout.on('data', (data) => {
      output += data.toString();
    });

    child.stderr.on('data', (data) => {
      errorOutput += data.toString();
    });

    child.on('close', (code) => {
      if (expectedToFail) {
        // Should fail (guard rejected)
        if (code !== 0 && (output.includes('TEST DATABASE GUARD') || errorOutput.includes('TEST DATABASE GUARD'))) {
          resolve({ success: true, output, errorOutput });
        } else {
          reject(new Error('Test should have been rejected by guard but passed or failed differently'));
        }
      } else {
        // Should succeed
        if (code === 0) {
          resolve({ success: true, output, errorOutput });
        } else {
          reject(new Error(`Test failed with code ${code}: ${errorOutput}`));
        }
      }
    });

    // Timeout after 30 seconds
    setTimeout(() => {
      child.kill();
      reject(new Error('Test timed out after 30 seconds'));
    }, 30000);
  });
}

console.log('🧪 Starting Test Database Guard Integration Tests\n');
console.log('These tests verify that authentication tests are protected from production databases.\n');

(async function runTests() {
  const testFilePath = join(__dirname, 'auth.service.test.js');

  // Test 1: Reject production database name
  await runTest('Rejects production database (campus-production)', async () => {
    await runTestFile(testFilePath, {
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://localhost/campus-production',
    }, true);
  });

  // Test 2: Reject database with 'prod' indicator
  await runTest('Rejects database with prod indicator (myapp-prod-test)', async () => {
    await runTestFile(testFilePath, {
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://localhost/myapp-prod-test',
    }, true);
  });

  // Test 3: Reject database without 'test' in name
  await runTest('Rejects database without test in name (campus-learning)', async () => {
    await runTestFile(testFilePath, {
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://localhost/campus-learning',
    }, true);
  });

  // Test 4: Reject non-test environment
  await runTest('Rejects non-test NODE_ENV (development)', async () => {
    await runTestFile(testFilePath, {
      NODE_ENV: 'development',
      MONGODB_URI: 'mongodb://localhost/campus-learning-test',
    }, true);
  });

  // Test 5: Reject test database without UUID run identifier
  await runTest('Rejects test database without UUID run ID (campus-learning-test)', async () => {
    await runTestFile(testFilePath, {
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://localhost:27017/campus-learning-test',
    }, true);
  });

  // Test 6: Accept valid test configuration and clean up the isolated database
  const validRunId = crypto.randomUUID();
  const validTestUri = `mongodb://localhost:27017/campus-learning-test-${validRunId}`;
  await runTest('Accepts valid test configuration (NODE_ENV=test, campus-learning-test-UUID)', async () => {
    await runTestFile(testFilePath, {
      NODE_ENV: 'test',
      MONGODB_URI: validTestUri,
    }, false);
  });
  await dropTestDatabase(validTestUri, 'test').catch((error) => {
    console.error(`Failed to clean up spawned test database: ${error.message}`);
    failCount++;
  });

  // Summary
  console.log('\n' + '='.repeat(60));
  console.log(`Total Integration Tests: ${testCount}`);
  console.log(`✓ Passed: ${passCount}`);
  console.log(`✗ Failed: ${failCount}`);
  console.log('='.repeat(60));

  if (failCount > 0) {
    console.error('\n❌ Some integration tests failed');
    process.exit(1);
  } else {
    console.log('\n✅ All test database guard integration tests passed');
    console.log('\n🛡️  Production databases are protected from test execution.');
    process.exit(0);
  }
})();
