/**
 * University Model Tests
 * 
 * Tests for the canonical Phase 1 University schema and authentication extensions.
 * 
 * IMPORTANT: These tests validate schema structure without database connection.
 * Integration tests with MongoDB require the test database guard.
 */

import { University } from './university.model.js';
import { ROLES } from '../../shared/constants/roles.js';

console.log('\n========================================');
console.log('UNIVERSITY MODEL TESTS');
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

// ============================================================================
// CANONICAL SCHEMA TESTS (Phase 1 Contract)
// ============================================================================

console.log('--- Canonical Schema Fields ---\n');

// Test 1: name field configuration
const nameField = University.schema.path('name');
assert(
  nameField.isRequired === true &&
  nameField.options.trim === true &&
  nameField.options.minlength[0] === 2 &&
  nameField.options.maxlength[0] === 200,
  'name field has correct configuration (required, trim, min 2, max 200)'
);

// Test 2: name field does NOT have unique constraint
assert(
  !nameField.options.unique,
  'name field is not unique (Wezir contract)'
);

// Test 3: emailDomain field configuration
const emailDomainField = University.schema.path('emailDomain');
assert(
  emailDomainField.isRequired === true &&
  emailDomainField.options.lowercase === true &&
  emailDomainField.options.trim === true,
  'emailDomain field has correct configuration (required, lowercase, trim)'
);

// Test 4: emailDomain has validation regex
assert(
  emailDomainField.options.match &&
  emailDomainField.options.match[0] instanceof RegExp,
  'emailDomain has regex validation'
);

// Test 5: requestExpiryDays field configuration
const requestExpiryDaysField = University.schema.path('requestExpiryDays');
assert(
  requestExpiryDaysField.defaultValue === 90 &&
  requestExpiryDaysField.options.min[0] === 1,
  'requestExpiryDays has default 90 and min 1'
);

// Test 6: isActive field configuration
const isActiveField = University.schema.path('isActive');
assert(
  isActiveField.defaultValue === true,
  'isActive defaults to true'
);

// Test 7: timestamps configuration
assert(
  University.schema.options.timestamps === true,
  'timestamps are enabled'
);

// Test 8: collection name
assert(
  University.schema.options.collection === 'universities',
  'collection name is "universities"'
);

// ============================================================================
// OPTIONAL AUTHENTICATION EXTENSIONS
// ============================================================================

console.log('\n--- Authentication Extensions ---\n');

// Test 9: shortName is optional
const shortNameField = University.schema.path('shortName');
assert(
  !shortNameField.isRequired && shortNameField.options.maxlength[0] === 50,
  'shortName is optional with max 50 chars'
);

// Test 10: country is optional
const countryField = University.schema.path('country');
assert(
  !countryField.isRequired && countryField.options.maxlength[0] === 100,
  'country is optional with max 100 chars'
);

// Test 11: website is optional with validation
const websiteField = University.schema.path('website');
assert(
  !websiteField.isRequired && websiteField.options.match,
  'website is optional with URL validation'
);

// Test 12: logo is optional
const logoField = University.schema.path('logo');
assert(
  !logoField.isRequired && logoField.options.trim === true,
  'logo is optional and trimmed'
);

// Test 13: settings.allowPersonalEmails defaults to false (opt-in)
const allowPersonalEmailsField = University.schema.path('settings.allowPersonalEmails');
assert(
  allowPersonalEmailsField.defaultValue === false,
  'settings.allowPersonalEmails defaults to false (opt-in)'
);

// Test 14: settings.requireEmailVerification defaults to true
const requireEmailVerificationField = University.schema.path('settings.requireEmailVerification');
assert(
  requireEmailVerificationField.defaultValue === true,
  'settings.requireEmailVerification defaults to true'
);

// Test 15: settings.allowedRoles uses ROLES constant
const allowedRolesField = University.schema.path('settings.allowedRoles');
const allowedRolesEnum = allowedRolesField.options.enum.values;
assert(
  allowedRolesEnum.includes(ROLES.STUDENT) &&
  allowedRolesEnum.includes(ROLES.MODERATOR) &&
  allowedRolesEnum.includes(ROLES.ADMIN) &&
  allowedRolesEnum.length === 3,
  'settings.allowedRoles enum matches ROLES constant'
);

// Test 16: settings.allowedRoles default value
const allowedRolesDefault = allowedRolesField.defaultValue;
const defaultIsValid = typeof allowedRolesDefault === 'function' || 
  (Array.isArray(allowedRolesDefault) &&
   allowedRolesDefault.includes(ROLES.STUDENT) &&
   allowedRolesDefault.includes(ROLES.MODERATOR));
assert(
  defaultIsValid,
  'settings.allowedRoles has default value configured'
);

// ============================================================================
// INDEXES
// ============================================================================

console.log('\n--- Indexes ---\n');

// Test 17: emailDomain has unique index
const indexes = University.schema.indexes();
const emailDomainIndex = indexes.find(idx => idx[0].emailDomain === 1);
assert(
  emailDomainIndex && emailDomainIndex[1].unique === true,
  'emailDomain has unique index (canonical contract)'
);

// Test 18: name has non-unique index
const nameIndex = indexes.find(idx => idx[0].name === 1 && !(idx[0]['$**']));
assert(
  nameIndex && !nameIndex[1].unique,
  'name has non-unique index'
);

// Test 19: isActive has index
const isActiveIndex = indexes.find(idx => idx[0].isActive === 1);
assert(
  isActiveIndex !== undefined,
  'isActive has index'
);

// Test 20: text index exists
const textIndex = indexes.find(idx => idx[0].name === 'text' && idx[0].shortName === 'text');
assert(
  textIndex !== undefined,
  'text index on name and shortName exists'
);

// ============================================================================
// INSTANCE METHODS
// ============================================================================

console.log('\n--- Instance Methods ---\n');

// Test 21: getPublicInfo method exists
assert(
  typeof University.schema.methods.getPublicInfo === 'function',
  'getPublicInfo method exists'
);

// Test 22: isEmailAllowed method exists
assert(
  typeof University.schema.methods.isEmailAllowed === 'function',
  'isEmailAllowed method exists'
);

// Test 23: isEmailAllowed allows personal emails when setting enabled
const mockUniversityWithPersonal = {
  emailDomain: 'ju.edu.et',
  settings: { allowPersonalEmails: true },
};
const allowsGmail = University.schema.methods.isEmailAllowed.call(
  mockUniversityWithPersonal,
  'test@gmail.com'
);
assert(
  allowsGmail === true,
  'isEmailAllowed returns true for Gmail when allowPersonalEmails=true'
);

// Test 24: isEmailAllowed rejects personal emails when setting disabled
const mockUniversityNoPersonal = {
  emailDomain: 'ju.edu.et',
  settings: { allowPersonalEmails: false },
};
const rejectsGmail = University.schema.methods.isEmailAllowed.call(
  mockUniversityNoPersonal,
  'test@gmail.com'
);
assert(
  rejectsGmail === false,
  'isEmailAllowed returns false for Gmail when allowPersonalEmails=false'
);

// Test 25: isEmailAllowed matches university email domain
const matchesDomain = University.schema.methods.isEmailAllowed.call(
  mockUniversityNoPersonal,
  'test@ju.edu.et'
);
assert(
  matchesDomain === true,
  'isEmailAllowed returns true for matching university domain'
);

// Test 26: isEmailAllowed rejects non-matching university domain
const rejectsWrongDomain = University.schema.methods.isEmailAllowed.call(
  mockUniversityNoPersonal,
  'test@aau.edu.et'
);
assert(
  rejectsWrongDomain === false,
  'isEmailAllowed returns false for non-matching university domain'
);

// ============================================================================
// STATIC METHODS
// ============================================================================

console.log('\n--- Static Methods ---\n');

// Test 27: findByEmailDomain method exists
assert(
  typeof University.findByEmailDomain === 'function',
  'findByEmailDomain static method exists'
);

// ============================================================================
// toJSON TRANSFORMATION
// ============================================================================

console.log('\n--- toJSON Transformation ---\n');

// Test 28: toJSON transformation configured
assert(
  typeof University.schema.options.toJSON.transform === 'function',
  'toJSON transformation is configured'
);

// Test 29: toJSON transforms _id to id
const mockDoc = { _id: '123', name: 'Test', __v: 0 };
const mockRet = { name: 'Test', __v: 0, _id: '123' };
University.schema.options.toJSON.transform(mockDoc, mockRet);
assert(
  mockRet.id === '123' && !mockRet._id && mockRet.__v === undefined,
  'toJSON transforms _id to id and removes __v'
);

// ============================================================================
// FIELD REMOVALS (Verify no conflicts with Wezir contract)
// ============================================================================

console.log('\n--- Schema Conflicts Check ---\n');

// Test 30: emailDomains (plural) does not exist
const emailDomainsField = University.schema.path('emailDomains');
assert(
  emailDomainsField === undefined,
  'emailDomains (plural) field does not exist - uses canonical emailDomain'
);

// Test 31: name does not have unique constraint
const nameUniqueness = University.schema.path('name').options.unique;
assert(
  !nameUniqueness,
  'name field does not have unique constraint (allows multiple names)'
);

// ============================================================================
// RESULTS
// ============================================================================

console.log('\n========================================');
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

console.log('✅ All University Model tests PASSED\n');
console.log('Note: These tests validate schema structure without database connection.');
console.log('Integration tests with MongoDB require the test database guard.\n');
