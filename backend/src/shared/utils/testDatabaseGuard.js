/**
 * TEST DATABASE SAFETY GUARD
 * 
 * Prevents tests from connecting to or destroying production databases.
 * 
 * SAFETY REQUIREMENTS:
 * 1. NODE_ENV must be 'test'
 * 2. Database URI must contain 'test' in the database name
 * 3. Database URI must not contain production indicators
 * 
 * USAGE:
 * Import and call before mongoose.connect() in test files:
 * 
 *   import { validateTestDatabase } from '../../shared/utils/testDatabaseGuard.js';
 *   
 *   validateTestDatabase(databaseUri);
 *   await mongoose.connect(databaseUri);
 * 
 * @module testDatabaseGuard
 */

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

  // Requirement 3: Extract database name from URI
  const dbName = extractDatabaseName(uri);
  
  if (!dbName) {
    throw new Error('TEST DATABASE GUARD: Could not extract database name from URI');
  }

  // Requirement 4: Reject production-looking database names FIRST (before checking for 'test')
  const productionIndicators = [
    'prod', 'production', 'live', 'main', 'master',
    'campus-learning-companion', // Production project name
    'campus_learning_companion',
    'clc-prod', 'clc-production'
  ];

  const lowerDbName = dbName.toLowerCase();
  for (const indicator of productionIndicators) {
    if (lowerDbName.includes(indicator)) {
      throw new Error(
        `TEST DATABASE GUARD: Database name contains production indicator '${indicator}' (name: ${dbName}). ` +
        `Test databases must not use production naming patterns.`
      );
    }
  }

  // Requirement 5: Database name must contain 'test' (case-insensitive)
  if (!lowerDbName.includes('test')) {
    throw new Error(
      `TEST DATABASE GUARD: Database name must contain 'test' (found: ${dbName}). ` +
      `This prevents accidental connection to production databases.`
    );
  }

  // Requirement 6: Reject production-looking hostnames
  const productionHosts = [
    'prod.', 'production.', 'live.', 'api.',
  ];

  const lowerUri = uri.toLowerCase();
  for (const host of productionHosts) {
    if (lowerUri.includes(host)) {
      throw new Error(
        `TEST DATABASE GUARD: URI contains production hostname pattern '${host}' (name: ${dbName}). ` +
        `This may indicate a production cluster.`
      );
    }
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
    // Parse URI properly to handle path normalization
    const url = new URL(uri);
    
    // Get pathname and remove leading slash
    let pathname = url.pathname.substring(1);
    
    // Decode URL encoding (prevents %70roduction bypass)
    pathname = decodeURIComponent(pathname);
    
    // Normalize path to prevent ../production bypass
    // Split by / and filter out empty, '.', and '..' segments
    const segments = pathname.split('/').filter(seg => seg && seg !== '.' && seg !== '..');
    
    if (segments.length === 0) {
      return null;
    }
    
    // Take the first valid segment as database name
    const dbName = segments[0];
    
    return dbName || null;
  } catch (error) {
    // If URL parsing fails, return null
    return null;
  }
}

/**
 * Get a safe test database URI.
 * Uses provided URI if valid, otherwise returns default test URI.
 * 
 * @param {string} [providedUri] - Optional MongoDB URI
 * @returns {string} Validated test database URI
 */
export function getTestDatabaseUri(providedUri) {
  const defaultTestUri = 'mongodb://localhost:27017/campus-learning-test';
  const uri = providedUri || defaultTestUri;
  
  // Validate before returning
  validateTestDatabase(uri);
  
  return uri;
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
    if (!err.message.includes('must contain \'test\'')) return false;
  }

  // Test 3: Should accept valid test database
  try {
    validateTestDatabase('mongodb://localhost/campus-learning-test', 'test');
  } catch (err) {
    return false; // Should not have thrown
  }

  return true;
}
