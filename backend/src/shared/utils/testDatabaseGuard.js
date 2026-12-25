/**
 * TEST DATABASE SAFETY GUARD
 *
 * Prevents tests from connecting to or destroying production databases.
 *
 * SAFETY REQUIREMENTS:
 * 1. NODE_ENV must be 'test'
 * 2. Database URI must contain 'test' in the database name AND a UUID run identifier
 * 3. Database URI must not contain production indicators
 *
 * USAGE:
 * Import and call before mongoose.connect() in test files:
 *
 *   import { validateTestDatabase, getTestDatabaseUri } from '../../shared/utils/testDatabaseGuard.js';
 *   
 *   // In test runner (run-all-tests.sh), generate RUN_ID once and set MONGODB_URI
 *   // Then in test files:
 *   const uri = getTestDatabaseUri(); // Uses MONGODB_URI env var with RUN_ID
 *   validateTestDatabase(uri);
 *   await mongoose.connect(uri);
 *
 * @module testDatabaseGuard
 */

import crypto from 'crypto';

const TEST_RUN_ID_PATTERN =
  /^campus-learning-test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_ALLOWED_HOSTS = Object.freeze(['localhost', '127.0.0.1', '::1']);
const PRODUCTION_NAME_PATTERN =
  /(^|[-_.])(prod|production|live|main|master)([-_.]|$)|campus[-_]learning[-_]companion|clc[-_](prod|production)/i;

function getAllowedTestHosts() {
  const configured = (process.env.TEST_DB_ALLOWED_HOSTS || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_HOSTS, ...configured]);
}

function normalizeHostname(hostname) {
  return String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
}

/**
 * Generate a unique test run ID (UUID v4).
 * Called once per test run in run-all-tests.sh
 *
 * @returns {string} Unique run ID
 */
export function generateTestRunId() {
  return crypto.randomUUID();
}

/**
 * Build a test database URI with the given run ID.
 *
 * @param {string} baseUri - Base MongoDB URI (e.g., mongodb://localhost:27017)
 * @param {string} runId - Test run ID from generateTestRunId()
 * @returns {string} Complete test database URI
 */
export function buildTestDatabaseUri(baseUri, runId) {
  const url = new URL(baseUri);
  url.pathname = `/campus-learning-test-${runId}`;
  return url.toString();
}

/**
 * Validate that database URI is safe for testing.
 * Throws error if URI appears to be production.
 *
 * @param {string} uri - MongoDB connection URI
 * @param {string} [nodeEnv] - Node environment (defaults to process.env.NODE_ENV)
 * @throws {Error} If environment or URI is unsafe for testing
 */
export function validateTestDatabase(uri, nodeEnv = process.env.NODE_ENV) {
  // Requirement 1: Must be in test mode
  if (!nodeEnv || nodeEnv !== 'test') {
    throw new Error(
      `TEST DATABASE GUARD: Tests must run with NODE_ENV=test (current: ${nodeEnv || 'undefined'})`
    );
  }

  // Requirement 2: URI must be provided
  if (!uri || typeof uri !== 'string') {
    throw new Error('TEST DATABASE GUARD: Database URI is required');
  }

  // Requirement 3: Parse URI and allow only supported MongoDB protocols
  let parsedUrl;
  try {
    parsedUrl = new URL(uri);
  } catch {
    throw new Error('TEST DATABASE GUARD: Could not parse database URI');
  }

  if (!['mongodb:', 'mongodb+srv:'].includes(parsedUrl.protocol)) {
    throw new Error('TEST DATABASE GUARD: Database URI must use mongodb:// or mongodb+srv://');
  }

  // Requirement 4: Only allow explicitly safe test hosts (loopback by default)
  const hostname = normalizeHostname(parsedUrl.hostname);
  const allowedHosts = getAllowedTestHosts();
  if (!hostname || !allowedHosts.has(hostname)) {
    throw new Error(
      `TEST DATABASE GUARD: Host '${hostname || 'unknown'}' is not an allowed test host. ` +
      `Allowed hosts: ${[...allowedHosts].join(', ')}.`
    );
  }

  // Requirement 5: Extract database name from URI
  const dbName = extractDatabaseName(uri);
  
  if (!dbName) {
    throw new Error('TEST DATABASE GUARD: Could not extract database name from URI');
  }

  // Requirement 6: Reject production-looking database names FIRST (before checking for 'test')
  if (PRODUCTION_NAME_PATTERN.test(dbName)) {
    throw new Error(
      `TEST DATABASE GUARD: Database name contains production indicator (name: ${dbName}). ` +
      `Test databases must not use production naming patterns.`
    );
  }

  // Requirement 7: Database name must match test pattern with UUID run ID
  if (!TEST_RUN_ID_PATTERN.test(dbName)) {
    throw new Error(
      `TEST DATABASE GUARD: Database name must match pattern 'campus-learning-test-<UUID>' (found: ${dbName}). ` +
      `This prevents accidental connection to shared or production databases. ` +
      `Use generateTestRunId() and buildTestDatabaseUri() in your test runner.`
    );
  }

  // All checks passed
  console.log(`✓ Test database validation passed: ${dbName}`);
}

/**
 * Extract database name from MongoDB URI.
 * Uses proper URI parsing to prevent path traversal attacks.
 *
 * Supports various URI formats:
 * - mongodb://localhost:27017/dbname
 * - mongodb://localhost:27017/dbname?options
 * - mongodb+srv://host/dbname
 * - mongodb+srv://user:pass@host/dbname?options
 *
 * @param {string} uri - MongoDB connection URI
 * @returns {string|null} Database name or null if not found
 */
function extractDatabaseName(uri) {
  try {
    const url = new URL(uri);
    if (url.pathname === '' || url.pathname === '/') {
      return null;
    }
    if (!url.pathname.startsWith('/')) {
      return null;
    }

    const rawPath = url.pathname.slice(1);
    if (!rawPath || rawPath.includes('/') || rawPath.includes('\\')) {
      return null;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      return null;
    }

    if (
      !decoded ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      decoded.includes('\0')
    ) {
      return null;
    }

    return decoded;
  } catch (error) {
    return null;
  }
}

/**
 * Get a safe test database URI.
 * Uses provided URI if valid, otherwise returns default test URI.
 * NOTE: In production test runs, the test runner should set MONGODB_URI with a run ID.
 *
 * @param {string} [providedUri] - Optional MongoDB URI
 * @returns {string} Validated test database URI
 */
export function getTestDatabaseUri(providedUri) {
  if (providedUri) {
    validateTestDatabase(providedUri);
    return providedUri;
  }

  // No URI provided: generate a fresh isolated database name for this run.
  const defaultTestUri = `mongodb://localhost:27017/campus-learning-test-${crypto.randomUUID()}`;
  validateTestDatabase(defaultTestUri);
  return defaultTestUri;
}

/**
 * Safely drop an isolated test database after re-validating the URI.
 * Refuses to drop anything that does not pass validateTestDatabase.
 *
 * @param {string} uri - MongoDB connection URI
 * @param {string} [nodeEnv] - Node environment (defaults to process.env.NODE_ENV)
 */
export async function dropTestDatabase(uri, nodeEnv = process.env.NODE_ENV) {
  validateTestDatabase(uri, nodeEnv);
  const expectedDbName = extractDatabaseName(uri);
  const { default: mongoose } = await import('mongoose');
  const connection = await mongoose.createConnection(uri).asPromise();

  try {
    if (connection.name !== expectedDbName) {
      throw new Error(
        `TEST DATABASE GUARD: Connected database '${connection.name}' does not match validated '${expectedDbName}'`
      );
    }
    await connection.dropDatabase();
  } finally {
    await connection.close();
  }
}

/**
 * Verify test guard is working.
 * Used in test guard's own tests.
 *
 * @returns {boolean} True if guard is functional
 */
export function verifyGuardWorks() {
  // Test 1: Should reject non-test environment
  try {
    validateTestDatabase('mongodb://localhost/campus-test', 'production');
    return false; // Should have thrown
  } catch (err) {
    if (!err.message.includes('NODE_ENV=test')) return false;
  }

  // Test 2: Should reject database without 'test' in name
  try {
    validateTestDatabase('mongodb://localhost/campus-learning', 'test');
    return false; // Should have thrown
  } catch (err) {
    if (!err.message.includes('campus-learning-test-<UUID>')) return false;
  }

  // Test 3: Should reject database without UUID run ID
  try {
    validateTestDatabase('mongodb://localhost/campus-learning-test', 'test');
    return false; // Should have thrown
  } catch (err) {
    if (!err.message.includes('campus-learning-test-<UUID>')) return false;
  }

  // Test 4: Should accept valid test database with UUID
  try {
    validateTestDatabase('mongodb://localhost/campus-learning-test-123e4567-e89b-42d3-a456-426614174000', 'test');
  } catch (err) {
    return false; // Should not have thrown
  }

  return true;
}
