import mongoose from 'mongoose';
import { University } from './src/modules/academic/university.model.js';
import { User } from './src/modules/auth/user.model.js';
import dotenv from 'dotenv';

dotenv.config();

async function seed() {
  try {
    // SAFETY: Prevent production data destruction
    if (process.env.NODE_ENV !== 'development') {
      console.error('❌ Seed script can only run in NODE_ENV=development');
      process.exit(1);
    }

    const dbUri = process.env.MONGODB_URI;
    if (!dbUri) {
      console.error('❌ MONGODB_URI not configured');
      process.exit(1);
    }

    // SAFETY: Verify database name contains 'dev' or 'test'
    const dbName = new URL(dbUri).pathname.slice(1);
    if (!dbName.includes('dev') && !dbName.includes('test')) {
      console.error(`❌ Database name "${dbName}" does not contain "dev" or "test". Refusing to seed.`);
      process.exit(1);
    }

    await mongoose.connect(dbUri);
    console.log('✅ Connected to MongoDB');

    // Clear existing data (dev only!)
    if (process.env.NODE_ENV === 'development') {
      await University.deleteMany({});
      await User.deleteMany({});
      console.log('✅ Cleared existing data');
    }

    // Create universities
    const universities = await University.insertMany([
      {
        name: 'Jimma University',
        shortName: 'JU',
        emailDomain: 'ju.edu.et', // Canonical field
        country: 'Ethiopia',
        website: 'https://www.ju.edu.et',
        requestExpiryDays: 90,
        isActive: true,
        settings: {
          allowPersonalEmails: true, // Allow Gmail, Yahoo, etc.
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
    ]);

    console.log('✅ Created universities:', universities.map(u => u.name));

    // Create test users
    const jimmaUniversity = universities[0];
    
    const testUser = new User({
      email: 'test@gmail.com',
      password: 'Password123!', // Will be hashed automatically
      fullName: 'Test User',
      universityId: jimmaUniversity._id,
      role: 'student',
      emailVerified: true, // Skip verification for dev
    });
    
    await testUser.save();
    console.log('✅ Created test user: test@gmail.com');

    const testAdmin = new User({
      email: 'admin@gmail.com',
      password: 'Password123!',
      fullName: 'Test Admin',
      universityId: jimmaUniversity._id,
      role: 'admin',
      emailVerified: true,
    });
    
    await testAdmin.save();
    console.log('✅ Created test admin: admin@gmail.com');

    console.log('\n📋 TEST CREDENTIALS:');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('University ID:', jimmaUniversity._id.toString());
    console.log('University Name:', jimmaUniversity.name);
    console.log('\nStudent Account:');
    console.log('  Email: test@gmail.com');
    console.log('  Password: Password123!');
    console.log('\nAdmin Account:');
    console.log('  Email: admin@gmail.com');
    console.log('  Password: Password123!');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    await mongoose.disconnect();
    console.log('✅ Seed complete');
  } catch (error) {
    console.error('❌ Seed failed:', error);
    process.exit(1);
  }
}

seed();
