import assert from 'assert';
import {
  getDatabaseIdentity,
  resolveSeedMode,
  resolveSeedTarget,
  assertDatabaseState,
  formatCreatedAccountCredentialLines,
  formatUniversityIdLine,
  WIPE_ORDER,
} from './seed-dev.js';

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

test('getDatabaseIdentity strips credentials and query string', () => {
  const id = getDatabaseIdentity('mongodb://user:secret@localhost:27017/campus-dev?retryWrites=true');
  assert.strictEqual(id.host, 'localhost:27017');
  assert.strictEqual(id.dbName, 'campus-dev');
});

test('resolveSeedMode defaults to empty when unset', () => {
  assert.strictEqual(resolveSeedMode(undefined), 'empty');
  assert.strictEqual(resolveSeedMode(''), 'empty');
  assert.strictEqual(resolveSeedMode('empty'), 'empty');
});

test('resolveSeedMode requires exact WIPE for destructive mode', () => {
  assert.strictEqual(resolveSeedMode('WIPE'), 'wipe');
  assert.throws(() => resolveSeedMode('wipe'), /Invalid SEED_FORCE/);
  assert.throws(() => resolveSeedMode('force'), /Invalid SEED_FORCE/);
});

test('resolveSeedMode supports documented non-destructive continuation', () => {
  assert.strictEqual(resolveSeedMode('CONTINUE'), 'continue');
  assert.doesNotThrow(() =>
    assertDatabaseState({ universityCount: 3, userCount: 5, seedMode: 'continue' })
  );
});

test('resolveSeedTarget rejects non-development NODE_ENV', () => {
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'production', mongoUri: 'mongodb://localhost/dev-db' }),
    /NODE_ENV=development/
  );
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'test', mongoUri: 'mongodb://localhost/dev-db' }),
    /NODE_ENV=development/
  );
});

test('resolveSeedTarget rejects missing MONGODB_URI', () => {
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'development', mongoUri: '' }),
    /MONGODB_URI not configured/
  );
});

test('resolveSeedTarget rejects databases without dev/test in name', () => {
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'development', mongoUri: 'mongodb://localhost/campus-learning-companion' }),
    /does not contain "dev" or "test"/
  );
});

test('resolveSeedTarget rejects production-looking and non-local databases', () => {
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'development', mongoUri: 'mongodb://localhost/campus-prod-test' }),
    /production indicator/
  );
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'development', mongoUri: 'mongodb://localhost/campus-learning-companion-dev' }),
    /production indicator/
  );
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'development', mongoUri: 'mongodb://localhost/prod-dev-backup' }),
    /production indicator/
  );
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'development', mongoUri: 'mongodb://localhost/devices-prod' }),
    /production indicator/
  );
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'development', mongoUri: 'mongodb+srv://user:pass@prod.cluster.mongodb.net/campus-dev' }),
    /allowed local development host/
  );
  assert.throws(
    () => resolveSeedTarget({ nodeEnv: 'development', mongoUri: 'mongodb://example.com/campus-dev' }),
    /allowed local development host/
  );
});

test('resolveSeedTarget accepts development database', () => {
  const target = resolveSeedTarget({
    nodeEnv: 'development',
    mongoUri: 'mongodb://localhost:27017/campus-dev',
    seedForce: undefined,
  });
  assert.strictEqual(target.dbName, 'campus-dev');
  assert.strictEqual(target.host, 'localhost:27017');
  assert.strictEqual(target.seedMode, 'empty');
});

test('assertDatabaseState refuses non-empty database in default mode', () => {
  assert.throws(
    () => assertDatabaseState({ universityCount: 1, userCount: 0, seedMode: 'empty' }),
    /not empty/
  );
  assert.throws(
    () => assertDatabaseState({ universityCount: 0, userCount: 2, seedMode: 'empty' }),
    /not empty/
  );
});

test('assertDatabaseState allows empty database in default mode', () => {
  assert.doesNotThrow(() =>
    assertDatabaseState({ universityCount: 0, userCount: 0, seedMode: 'empty' })
  );
});

test('assertDatabaseState allows non-empty database only in WIPE mode', () => {
  assert.doesNotThrow(() =>
    assertDatabaseState({ universityCount: 3, userCount: 5, seedMode: 'wipe' })
  );
});

test('seed credential formatter prints passwords only for newly created accounts', () => {
  const createdLines = formatCreatedAccountCredentialLines(
    {
      created: true,
      user: { email: 'admin@gmail.com', role: 'admin' },
    },
    'Password123!'
  );
  assert.ok(createdLines.some((line) => line.includes('Admin')));
  assert.ok(createdLines.some((line) => line.includes('admin@gmail.com')));
  assert.ok(createdLines.some((line) => line.includes('Password123!')));

  assert.deepStrictEqual(
    formatCreatedAccountCredentialLines(
      {
        created: false,
        user: { email: 'existing@gmail.com', role: 'student' },
      },
      'Password123!'
    ),
    []
  );
});

test('seed university formatter always includes the university ID', () => {
  const line = formatUniversityIdLine({
    name: 'Jimma University',
    _id: '507f1f77bcf86cd799439011',
  });
  assert.ok(line.includes('Jimma University'));
  assert.ok(line.includes('507f1f77bcf86cd799439011'));
});

test('WIPE_ORDER deletes dependent records before their parents', () => {
  const names = WIPE_ORDER.map((Model) => Model.modelName);
  const indexOf = (name) => {
    const index = names.indexOf(name);
    assert.notStrictEqual(index, -1, `${name} must be part of WIPE_ORDER`);
    return index;
  };

  const dependencies = [
    ['RequestVote', 'Request'],
    ['RequestVote', 'User'],
    ['Request', 'Course'],
    ['Request', 'User'],
    ['Request', 'University'],
    ['Curriculum', 'Department'],
    ['Curriculum', 'Course'],
    ['Curriculum', 'University'],
    ['Course', 'University'],
    ['Term', 'University'],
    ['Department', 'University'],
    ['RefreshToken', 'User'],
    ['RefreshTokenFamily', 'User'],
    ['ActivityLog', 'User'],
    ['ActivityLog', 'University'],
    ['User', 'University'],
  ];

  for (const [child, parent] of dependencies) {
    assert.ok(
      indexOf(child) < indexOf(parent),
      `${child} must be deleted before ${parent}`
    );
  }
});

console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
