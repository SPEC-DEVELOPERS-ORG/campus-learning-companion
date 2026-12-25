import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { pathToFileURL } from 'url';
import { University } from './src/modules/academic/university.model.js';
import { Department } from './src/modules/academic/department.model.js';
import { Term } from './src/modules/academic/term.model.js';
import { Course } from './src/modules/academic/course.model.js';
import { Curriculum } from './src/modules/academic/curriculum.model.js';
import { User } from './src/modules/auth/user.model.js';
import { RefreshToken } from './src/modules/auth/refreshToken.model.js';
import { RefreshTokenFamily } from './src/modules/auth/refreshTokenFamily.model.js';
import { Request } from './src/modules/request/request.model.js';
import { RequestVote } from './src/modules/request/requestVote.model.js';
import { ActivityLog } from './src/shared/models/activityLog.model.js';

dotenv.config();

/**
 * Destructive WIPE order: dependent records must be deleted before the
 * documents they reference.
 */
export const WIPE_ORDER = Object.freeze([
  RequestVote,
  Request,
  Curriculum,
  Course,
  Term,
  Department,
  RefreshToken,
  RefreshTokenFamily,
  ActivityLog,
  User,
  University,
]);

/**
 * Extract database name and host from URI for logging (without credentials).
 */
export function getDatabaseIdentity(uri) {
  try {
    const url = new URL(uri);
    const host = url.hostname + (url.port ? ':' + url.port : '');
    const dbName = decodeURIComponent(url.pathname.slice(1));
    return { host, dbName };
  } catch {
    return { host: 'unknown', dbName: 'unknown' };
  }
}

/**
 * Resolve seed mode.
 * - 'empty' (default): requires an empty database
 * - 'continue': non-destructive continuation that upserts only missing fixtures
 * - 'wipe': explicit destructive reset (development only)
 */
export function resolveSeedMode(seedForce) {
  if (seedForce === 'WIPE') {
    return 'wipe';
  }
  if (seedForce === 'CONTINUE') {
    return 'continue';
  }
  if (seedForce === 'empty' || !seedForce) {
    return 'empty';
  }
  throw new Error(
    `Invalid SEED_FORCE value: "${seedForce}". Must be "empty", "CONTINUE", or "WIPE".`
  );
}

/**
 * Validate seed environment and return target + mode.
 */
export function resolveSeedTarget({ nodeEnv, mongoUri, seedForce }) {
  if (nodeEnv !== 'development') {
    throw new Error('Seed script can only run in NODE_ENV=development');
  }
  if (!mongoUri) {
    throw new Error('MONGODB_URI not configured');
  }

  let url;
  try {
    url = new URL(mongoUri);
  } catch {
    throw new Error('MONGODB_URI is not a valid MongoDB URI');
  }

  const allowedSeedHosts = new Set(['localhost', '127.0.0.1', '::1']);
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!allowedSeedHosts.has(hostname)) {
    throw new Error(
      `Host "${hostname || 'unknown'}" is not an allowed local development host. Refusing to seed.`
    );
  }

  const { host, dbName } = getDatabaseIdentity(mongoUri);
  if (!dbName || (!dbName.includes('dev') && !dbName.includes('test'))) {
    throw new Error(`Database name "${dbName}" does not contain "dev" or "test". Refusing to seed.`);
  }
  if (dbName.includes('/') || dbName.includes('\\') || /(^|[-_.])(prod|production|live|main|master)([-_.]|$)|campus[-_]learning[-_]companion/i.test(dbName)) {
    throw new Error(
      `Database name "${dbName}" contains a production indicator. Refusing to seed.`
    );
  }

  const seedMode = resolveSeedMode(seedForce);
  return { mongoUri, host, dbName, seedMode };
}

/**
 * Decide whether seeding may proceed based on database contents and mode.
 */
export function assertDatabaseState({ universityCount, userCount, seedMode }) {
  if (seedMode === 'empty' && (universityCount > 0 || userCount > 0)) {
    throw new Error(
      'Database is not empty. Normal seed mode requires an empty database. ' +
      'If a previous seed was interrupted, run SEED_FORCE=CONTINUE node seed-dev.js ' +
      'to finish adding missing fixture records without deleting existing data. ' +
      'Use SEED_FORCE=WIPE only for an explicit destructive reset (DEVELOPMENT ONLY).'
    );
  }
}

export function formatUniversityIdLine(university) {
  return `University ID (${university.name}): ${university._id.toString()}`;
}

export function formatCreatedAccountCredentialLines(result, password) {
  if (!result?.created) {
    return [];
  }

  const accountType = result.user.role === 'admin' ? 'Admin' : 'Student';
  return [
    `New ${accountType} account: ${result.user.email}`,
    `  Password: ${password}`,
  ];
}

async function seed() {
  try {
    const { mongoUri: dbUri, host, dbName: targetDbName, seedMode } = resolveSeedTarget({
      nodeEnv: process.env.NODE_ENV,
      mongoUri: process.env.MONGODB_URI,
      seedForce: process.env.SEED_FORCE,
    });

    // Log database identity (never credentials)
    console.log(`📍 Target database: ${targetDbName} on ${host}`);
    console.log(`🔒 Seed mode: ${seedMode}`);

    await mongoose.connect(dbUri);
    console.log('✅ Connected to MongoDB');

    // Check database state before any destructive operation
    const universityCount = await University.countDocuments({});
    const userCount = await User.countDocuments({});
    console.log(`📊 Current state: ${universityCount} universities, ${userCount} users`);

    assertDatabaseState({ universityCount, userCount, seedMode });

    if (seedMode === 'empty') {
      console.log('✅ Database is empty - proceeding with seed');
    } else if (seedMode === 'wipe') {
      // Explicit wipe mode: log warning and proceed
      console.warn('⚠️  WIPE MODE: Destructive seeding enabled. All existing data will be deleted.');
      console.warn('⚠️  This operation cannot be undone.');
      // Clear dependent records before their parents to avoid orphaned data.
      for (const Model of WIPE_ORDER) {
        await Model.deleteMany({});
      }
      console.log('✅ Cleared existing data');
    }

    // Create (or, in continue mode, preserve existing) fixture universities
    const universityFixtures = [
      {
        name: 'Jimma University',
        shortName: 'JU',
        emailDomain: 'ju.edu.et', // Canonical field
        country: 'Ethiopia',
        website: 'https://www.ju.edu.et',
        requestExpiryDays: 90,
        isActive: true,
        settings: {
          allowPersonalEmails: true, // Development-only opt-in for fixture accounts
          requireEmailVerification: false, // For dev testing
        },
      },
      {
        name: 'Addis Ababa University',
        shortName: 'AAU',
        emailDomain: 'aau.edu.et', // Canonical field
        country: 'Ethiopia',
        website: 'https://www.aau.edu.et',
        requestExpiryDays: 90,
        isActive: true,
        settings: {
          allowPersonalEmails: true,
          requireEmailVerification: false,
        },
      },
    ];

    const universities = [];
    for (const fixture of universityFixtures) {
      if (seedMode === 'continue') {
        const university = await University.findOneAndUpdate(
          { emailDomain: fixture.emailDomain },
          { $setOnInsert: fixture },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        universities.push(university);
      } else {
        universities.push(await University.create(fixture));
      }
    }

    console.log(
      seedMode === 'continue'
        ? '✅ Ensured fixture universities:'
        : '✅ Created universities:',
      universities.map((u) => u.name)
    );

    const jimmaUniversity = universities[0];
    console.log(formatUniversityIdLine(jimmaUniversity));
    const fixturePassword = 'Password123!';

    async function ensureFixtureUser(fixture) {
      if (seedMode === 'continue') {
        const existing = await User.findOne({
          email: fixture.email,
          universityId: fixture.universityId,
        });
        if (existing) {
          return { user: existing, created: false };
        }
      }
      const user = await User.create(fixture);
      return { user, created: true };
    }

    // Create test users
    const testUserResult = await ensureFixtureUser({
      email: 'test@gmail.com',
      password: fixturePassword, // Will be hashed automatically
      fullName: 'Test User',
      universityId: jimmaUniversity._id,
      role: 'student',
      emailVerified: true, // Skip verification for dev
    });
    console.log(`✅ Ensured test user: ${testUserResult.user.email}`);
    for (const line of formatCreatedAccountCredentialLines(testUserResult, fixturePassword)) {
      console.log(line);
    }

    const testAdminResult = await ensureFixtureUser({
      email: 'admin@gmail.com',
      password: fixturePassword,
      fullName: 'Test Admin',
      universityId: jimmaUniversity._id,
      role: 'admin',
      emailVerified: true,
    });
    console.log(`✅ Ensured test admin: ${testAdminResult.user.email}`);
    for (const line of formatCreatedAccountCredentialLines(testAdminResult, fixturePassword)) {
      console.log(line);
    }

    await mongoose.disconnect();
    console.log('✅ Seed complete');
  } catch (error) {
    console.error('❌ Seed failed:', error);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed();
}
