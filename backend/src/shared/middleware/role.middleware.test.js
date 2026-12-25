import assert from 'assert';
import { ROLES } from '../constants/roles.js';
import { requireRole, getEffectiveRoles } from './role.middleware.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`✗ ${name}`);
    console.error(`  ${err.message}`);
    failed++;
  }
}

function runRequireRole(allowedRoles, user) {
  let error = null;
  let called = false;
  const req = user ? { user } : {};
  requireRole(...allowedRoles)(req, {}, (err) => {
    error = err || null;
    called = true;
  });
  assert.strictEqual(called, true, 'Middleware must call next exactly once');
  return error;
}

test('Admin inherits Moderator permissions (DEC-02/03/16)', () => {
  const error = runRequireRole([ROLES.MODERATOR], {
    userId: 'u1',
    role: ROLES.ADMIN,
    universityId: 'univ1',
  });
  assert.strictEqual(error, null);
});

test('Moderator is allowed on moderator routes but denied admin-only routes', () => {
  const allowed = runRequireRole([ROLES.MODERATOR], {
    userId: 'u2',
    role: ROLES.MODERATOR,
    universityId: 'univ1',
  });
  assert.strictEqual(allowed, null);

  const denied = runRequireRole([ROLES.ADMIN], {
    userId: 'u2',
    role: ROLES.MODERATOR,
    universityId: 'univ1',
  });
  assert.strictEqual(denied.statusCode, 403);
  assert.strictEqual(denied.code, 'FORBIDDEN');
});

test('Student is denied moderator and admin routes', () => {
  const moderatorDenied = runRequireRole([ROLES.MODERATOR], {
    userId: 'u3',
    role: ROLES.STUDENT,
    universityId: 'univ1',
  });
  assert.strictEqual(moderatorDenied.statusCode, 403);

  const adminDenied = runRequireRole([ROLES.ADMIN], {
    userId: 'u3',
    role: ROLES.STUDENT,
    universityId: 'univ1',
  });
  assert.strictEqual(adminDenied.statusCode, 403);
});

test('Admin is allowed on admin routes and explicit multi-role routes', () => {
  assert.strictEqual(
    runRequireRole([ROLES.ADMIN], { userId: 'u4', role: ROLES.ADMIN, universityId: 'u' }),
    null
  );
  assert.strictEqual(
    runRequireRole([ROLES.MODERATOR, ROLES.ADMIN], {
      userId: 'u4',
      role: ROLES.ADMIN,
      universityId: 'u',
    }),
    null
  );
});

test('Missing or incomplete auth context fails closed with 401', () => {
  const missing = runRequireRole([ROLES.MODERATOR], null);
  assert.strictEqual(missing.statusCode, 401);
  assert.strictEqual(missing.code, 'UNAUTHENTICATED');

  const missingRole = runRequireRole([ROLES.MODERATOR], {
    userId: 'u5',
    universityId: 'univ1',
  });
  assert.strictEqual(missingRole.statusCode, 401);

  const missingUser = runRequireRole([ROLES.MODERATOR], {
    role: ROLES.ADMIN,
    universityId: 'univ1',
  });
  assert.strictEqual(missingUser.statusCode, 401);
});

test('Unknown roles fail closed', () => {
  const error = runRequireRole([ROLES.MODERATOR], {
    userId: 'u6',
    role: 'superuser',
    universityId: 'univ1',
  });
  assert.strictEqual(error.statusCode, 403);
  assert.deepStrictEqual(getEffectiveRoles('superuser'), []);
});

test('Empty allowedRoles list fails closed', () => {
  const error = runRequireRole([], {
    userId: 'u7',
    role: ROLES.ADMIN,
    universityId: 'univ1',
  });
  assert.strictEqual(error.statusCode, 403);
});

console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
