/**
 * University Model Integration Tests
 * 
 * Tests University model with MongoDB connection.
 * Validates canonical contract, personal email support, and checkEmail flow.
 */

import mongoose from 'mongoose';
import { University } from './university.model.js';
import { User } from '../auth/user.model.js';
import * as authService from '../auth/auth.service.js';
import { validateTestDatabase, getTestDatabaseUri } from '../../shared/utils/testDatabaseGuard.js';

console.log('\n========================================');
console.log('UNIVERSITY MODEL INTEGRATION TESTS');
console.log('========================================\n');

let testsPassed = 0;
let testsFailed = 0;

function assert(condition, testName) {
  if (condition) {
    console.log(`✅ PASS: ${testName}`);
    testsPassed++;
  } else {
    console.error(`❌ FAIL: ${testName}`);
    testsFailed++;
  }
}

async function runTests() {
  try {
    // ========================================================================
    // TEST DATABASE GUARD
    // ========================================================================
    
    console.log('--- Test Database Guard ---\n');
    
    const dbUri = getTestDatabaseUri(process.env.MONGODB_URI);
    
    try {
      validateTestDatabase(dbUri);
      console.log('✅ Test database guard passed\n');
    } catch (error) {
      console.error('❌ Test database guard failed:', error.message);
      process.exit(1);
    }

    // ========================================================================
    // CONNECT TO DATABASE
    // ========================================================================
    
    await mongoose.connect(dbUri);
    console.log('✅ Connected to test database\n');

    // No deleteMany - database is fresh per run

    // ========================================================================
    // CANONICAL SCHEMA TESTS
    // ========================================================================
    
    console.log('--- Canonical Schema Validation ---\n');

    // Test 1: Create university with canonical fields
    const jimma = await University.create({
      name: 'Jimma University',
      emailDomain: 'ju.edu.et',
      requestExpiryDays: 90,
      isActive: true,
      settings: { allowPersonalEmails: true },
    });
    
    assert(
      jimma.name === 'Jimma University' &&
      jimma.emailDomain === 'ju.edu.et' &&
      jimma.requestExpiryDays === 90 &&
      jimma.isActive === true,
      'Create university with canonical fields'
    );

    // Test 2: emailDomain uniqueness constraint
    let duplicateError = null;
    try {
      await University.create({
        name: 'Jimma University Duplicate',
        emailDomain: 'ju.edu.et', // Duplicate
      });
    } catch (error) {
      duplicateError = error;
    }
    
    assert(
      duplicateError && duplicateError.code === 11000,
      'emailDomain uniqueness constraint enforced'
    );

    // Test 3: name does NOT have uniqueness constraint
    const jimma2 = await University.create({
      name: 'Jimma University', // Same name, different domain - should work
      emailDomain: 'ju2.edu.et',
      settings: {
        allowPersonalEmails: true, // Allow personal emails
      },
    });
    
    assert(
      jimma2.name === 'Jimma University' && jimma2.emailDomain === 'ju2.edu.et',
      'name field does not have unique constraint (allows duplicates)'
    );

    // Test 4: requestExpiryDays defaults to 90
    const aau = await University.create({
      name: 'Addis Ababa University',
      emailDomain: 'aau.edu.et',
      settings: { allowPersonalEmails: true },
    });
    
    assert(
      aau.requestExpiryDays === 90,
      'requestExpiryDays defaults to 90'
    );

    // Test 5: requestExpiryDays minimum validation
    let minError = null;
    try {
      await University.create({
        name: 'Invalid University',
        emailDomain: 'invalid.edu.et',
        requestExpiryDays: 0, // Below minimum
      });
    } catch (error) {
      minError = error;
    }
    
    assert(
      minError && minError.name === 'ValidationError',
      'requestExpiryDays minimum 1 enforced'
    );

    // Test 6: isActive defaults to true
    assert(
      aau.isActive === true,
      'isActive defaults to true'
    );

    // Test 7: timestamps created
    assert(
      aau.createdAt instanceof Date && aau.updatedAt instanceof Date,
      'timestamps (createdAt, updatedAt) created'
    );

    // ========================================================================
    // OPTIONAL AUTHENTICATION EXTENSIONS
    // ========================================================================
    
    console.log('\n--- Authentication Extensions ---\n');

    // Test 8: Create university with optional metadata
    const stanford = await University.create({
      name: 'Stanford University',
      emailDomain: 'stanford.edu',
      shortName: 'Stanford',
      country: 'USA',
      website: 'https://www.stanford.edu',
      logo: 'https://example.com/stanford-logo.png',
      requestExpiryDays: 60,
      settings: { allowPersonalEmails: true },
    });
    
    assert(
      stanford.shortName === 'Stanford' &&
      stanford.country === 'USA' &&
      stanford.website === 'https://www.stanford.edu' &&
      stanford.logo === 'https://example.com/stanford-logo.png',
      'Create university with optional metadata'
    );

    // Test 9: settings.allowPersonalEmails defaults to false (opt-in)
    const defaultPolicyUniversity = await University.create({
      name: 'Default Policy University',
      emailDomain: 'default-policy.edu',
    });
    assert(
      defaultPolicyUniversity.settings.allowPersonalEmails === false,
      'settings.allowPersonalEmails defaults to false (opt-in)'
    );
    assert(
      defaultPolicyUniversity.isEmailAllowed('student@default-policy.edu') === true &&
      defaultPolicyUniversity.isEmailAllowed('student@gmail.com') === false,
      'Default policy rejects personal email and accepts institutional domain'
    );

    // Test 10: settings.requireEmailVerification defaults to true
    assert(
      stanford.settings.requireEmailVerification === true,
      'settings.requireEmailVerification defaults to true'
    );

    // Test 11: settings.allowedRoles default value
    assert(
      Array.isArray(stanford.settings.allowedRoles) &&
      stanford.settings.allowedRoles.includes('student') &&
      stanford.settings.allowedRoles.includes('moderator'),
      'settings.allowedRoles defaults to [student, moderator]'
    );

    // Test 12: Create university with allowPersonalEmails=false
    const mit = await University.create({
      name: 'MIT',
      emailDomain: 'mit.edu',
      settings: {
        allowPersonalEmails: false, // Only university emails
      },
    });
    
    assert(
      mit.settings.allowPersonalEmails === false,
      'settings.allowPersonalEmails can be set to false'
    );

    // ========================================================================
    // PERSONAL EMAIL SUPPORT
    // ========================================================================
    
    console.log('\n--- Personal Email Support ---\n');

    // Test 13: isEmailAllowed with personal email (allowPersonalEmails=true)
    assert(
      stanford.isEmailAllowed('test@gmail.com') === true,
      'isEmailAllowed returns true for Gmail when allowPersonalEmails=true'
    );

    // Test 14: isEmailAllowed with personal email (allowPersonalEmails=false)
    assert(
      mit.isEmailAllowed('test@gmail.com') === false,
      'isEmailAllowed returns false for Gmail when allowPersonalEmails=false'
    );

    // Test 15: isEmailAllowed with matching university domain
    assert(
      mit.isEmailAllowed('test@mit.edu') === true,
      'isEmailAllowed returns true for matching university domain'
    );

    // Test 16: isEmailAllowed with non-matching university domain
    assert(
      mit.isEmailAllowed('test@stanford.edu') === false,
      'isEmailAllowed returns false for non-matching university domain'
    );

    // ========================================================================
    // findByEmailDomain (checkEmail support)
    // ========================================================================
    
    console.log('\n--- findByEmailDomain Static Method ---\n');

    // Test 17: Personal email returns universities with allowPersonalEmails=true
    const universitiesForGmail = await University.findByEmailDomain('test@gmail.com');
    const expectedCount = 4; // jimma, jimma2, stanford, aau all allow personal
    assert(
      universitiesForGmail.length === expectedCount &&
      universitiesForGmail.every(u => u.settings.allowPersonalEmails === true),
      `Personal email (Gmail) returns universities with allowPersonalEmails=true (expected ${expectedCount}, got ${universitiesForGmail.length})`
    );

    // Test 18: University email lists matching university first, plus opted-in universities
    const universitiesForMIT = await University.findByEmailDomain('test@mit.edu');
    assert(
      universitiesForMIT.length === expectedCount + 1 &&
      universitiesForMIT[0].emailDomain === 'mit.edu',
      'University email lists matching university first alongside opted-in universities'
    );

    // Test 19: Non-existent domain falls back to personal-email universities
    const universitiesForUnknown = await University.findByEmailDomain('test@unknown.edu');
    assert(
      universitiesForUnknown.length === expectedCount &&
      universitiesForUnknown.every(u => u.settings.allowPersonalEmails === true),
      `Non-existent university domain falls back to allowPersonalEmails=true universities (expected ${expectedCount}, got ${universitiesForUnknown.length})`
    );

    // Test 20: Invalid email returns empty array
    const universitiesForInvalid = await University.findByEmailDomain('invalid-email');
    assert(
      universitiesForInvalid.length === 0,
      'Invalid email format returns empty array'
    );

    // Test 20a: Unlisted personal email provider returns universities with allowPersonalEmails=true
    const universitiesForFastmail = await University.findByEmailDomain('test@fastmail.com');
    assert(
      universitiesForFastmail.length === expectedCount &&
      universitiesForFastmail.every(u => u.settings.allowPersonalEmails === true),
      `Unlisted personal email (fastmail.com) returns same universities as Gmail (expected ${expectedCount}, got ${universitiesForFastmail.length})`
    );

    // Test 20b: Another unlisted personal provider
    const universitiesForTutanota = await University.findByEmailDomain('user@tutanota.com');
    assert(
      universitiesForTutanota.length === expectedCount &&
      universitiesForTutanota.every(u => u.settings.allowPersonalEmails === true),
      `Unlisted personal email (tutanota.com) returns same universities as Gmail (expected ${expectedCount}, got ${universitiesForTutanota.length})`
    );

    // Test 20c: University with allowPersonalEmails=false not included for personal emails
    const universitiesForPersonalEmailAtMIT = await University.findByEmailDomain('test@gmail.com');
    assert(
      !universitiesForPersonalEmailAtMIT.some(u => u.emailDomain === 'mit.edu'),
      'University with allowPersonalEmails=false not returned for personal email'
    );

    // Test 20d: Inactive universities not returned
    // Create inactive university for testing
    const inactiveUni = await University.create({
      name: 'Inactive University',
      emailDomain: 'inactive.edu',
      isActive: false,
      settings: { allowPersonalEmails: true },
    });
    const universitiesForInactive = await University.findByEmailDomain('test@inactive.edu');
    assert(
      !universitiesForInactive.some(u => u.emailDomain === 'inactive.edu') &&
      universitiesForInactive.length === expectedCount &&
      universitiesForInactive.every(u => u.settings.allowPersonalEmails === true && u.isActive),
      'Inactive university domain not matched; falls back to active personal-email universities'
    );
    const universitiesForPersonalAtInactive = await University.findByEmailDomain('test@gmail.com');
    assert(
      !universitiesForPersonalAtInactive.some(u => u._id.equals(inactiveUni._id)),
      'Inactive university not returned for personal emails even with allowPersonalEmails=true'
    );

    // Test 20e: Exact domain matches are listed first, alongside opted-in universities
    const universitiesForStanford = await University.findByEmailDomain('test@stanford.edu');
    assert(
      universitiesForStanford.length === expectedCount &&
      universitiesForStanford[0].emailDomain === 'stanford.edu' &&
      universitiesForStanford.every(u => u.settings.allowPersonalEmails === true),
      'Exact university domain match is listed first alongside opted-in personal-email universities'
    );

    // Test 20f: Empty result when no eligible universities
    // MIT has allowPersonalEmails=false and is the only MIT domain
    // Create a unique non-university domain that no university uses
    const universitiesForUnknownPersonal = await University.findByEmailDomain('test@unknownprovider123.com');
    // Should return universities with allowPersonalEmails=true (not empty)
    assert(
      universitiesForUnknownPersonal.length === expectedCount,
      'Unknown personal email domain returns universities with allowPersonalEmails=true'
    );

    // Test 20g: Anti-enumeration - same result for all unlisted personal providers
    const universitiesForProton = await University.findByEmailDomain('test@proton.me');
    const universitiesForCustom = await University.findByEmailDomain('test@mycustom.email');
    assert(
      universitiesForProton.length === universitiesForCustom.length &&
      universitiesForProton.length === universitiesForFastmail.length &&
      universitiesForProton.length === universitiesForGmail.length,
      'All personal email providers return same university list (anti-enumeration)'
    );

    // ========================================================================
    // INSTANCE METHODS
    // ========================================================================
    
    console.log('\n--- Instance Methods ---\n');

    // Test 21: getPublicInfo returns correct fields
    const publicInfo = stanford.getPublicInfo();
    assert(
      publicInfo.id &&
      publicInfo.name === 'Stanford University' &&
      publicInfo.shortName === 'Stanford' &&
      publicInfo.country === 'USA' &&
      publicInfo.website === 'https://www.stanford.edu' &&
      publicInfo.logo === 'https://example.com/stanford-logo.png' &&
      !publicInfo._id &&
      !publicInfo.emailDomain &&
      !publicInfo.settings,
      'getPublicInfo returns only public fields'
    );

    // ========================================================================
    // toJSON TRANSFORMATION
    // ========================================================================
    
    console.log('\n--- toJSON Transformation ---\n');

    // Test 22: toJSON transforms _id to id
    const json = stanford.toJSON();
    assert(
      json.id && !json._id && json.__v === undefined,
      'toJSON transforms _id to id and removes __v'
    );

    // ========================================================================
    // PERSONAL EMAIL REGISTRATION FLOW
    // ========================================================================
    
    console.log('\n--- Personal Email Registration Flow ---\n');

    // Test 23: User can register with Gmail at Stanford
    const user1 = await User.create({
      email: 'john@gmail.com',
      password: 'Password123!',
      fullName: 'John Doe',
      universityId: stanford._id,
      role: 'student',
      emailVerified: true,
    });
    
    assert(
      user1.email === 'john@gmail.com' && user1.universityId.equals(stanford._id),
      'User can register with Gmail email at university with allowPersonalEmails=true'
    );

    // Test 24: User can register with university email at Stanford
    const user2 = await User.create({
      email: 'jane@stanford.edu',
      password: 'Password123!',
      fullName: 'Jane Smith',
      universityId: stanford._id,
      role: 'student',
      emailVerified: true,
    });
    
    assert(
      user2.email === 'jane@stanford.edu' && user2.universityId.equals(stanford._id),
      'User can register with university email'
    );

    // Test 25: Same Gmail can register at multiple universities
    const user3 = await User.create({
      email: 'john@gmail.com', // Same email as user1
      password: 'Password123!',
      fullName: 'John Doe',
      universityId: jimma._id, // Different university
      role: 'student',
      emailVerified: true,
    });
    
    assert(
      user3.email === 'john@gmail.com' && user3.universityId.equals(jimma._id),
      'Same Gmail can be registered at multiple universities (multi-tenancy)'
    );

    // Test 26: checkEmail does not reveal account existence
    const resultForExistingEmail = await authService.checkEmail('john@gmail.com');
    const expectedPersonalEmailCount = 4; // jimma, jimma2, stanford, aau all allow personal
    assert(
      !Object.prototype.hasOwnProperty.call(resultForExistingEmail, 'exists') &&
      resultForExistingEmail.universities.length === expectedPersonalEmailCount &&
      resultForExistingEmail.universities.every(u => u.id && u.name),
      `checkEmail flow: existing email returns only domain-eligible universities without exists flag (expected ${expectedPersonalEmailCount}, got ${resultForExistingEmail.universities.length})`
    );

    // Test 27: checkEmail discovers universities by domain policy (same for new email)
    const resultForNewEmail = await authService.checkEmail('newuser@gmail.com');
    const resultForUniversityEmail = await authService.checkEmail('jane@stanford.edu');
    assert(
      !Object.prototype.hasOwnProperty.call(resultForNewEmail, 'exists') &&
      resultForNewEmail.universities.length === expectedPersonalEmailCount &&
      resultForNewEmail.universities.every(u => u.id) &&
      resultForUniversityEmail.universities.length === expectedPersonalEmailCount &&
      resultForUniversityEmail.universities[0].name === 'Stanford University',
      'checkEmail flow: university discovery depends only on domain policy'
    );

    // ========================================================================
    // DISCONNECT
    // ========================================================================
    
    await mongoose.disconnect();
    console.log('\n✅ Disconnected from test database\n');

  } catch (error) {
    console.error('\n❌ Test suite failed:', error);
    testsFailed++;
  }

  // ========================================================================
  // RESULTS
  // ========================================================================

  console.log('========================================');
  console.log('TEST SUMMARY');
  console.log('========================================');
  console.log(`✅ Passed: ${testsPassed}`);
  console.log(`❌ Failed: ${testsFailed}`);
  console.log(`📊 Total: ${testsPassed + testsFailed}`);
  console.log('========================================\n');

  if (testsFailed > 0) {
    console.error('⚠️  Some tests failed. Review the output above.');
    process.exit(1);
  }

  console.log('✅ All University Integration tests PASSED\n');
}

runTests();
