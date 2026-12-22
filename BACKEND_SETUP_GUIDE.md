# Backend Setup Guide for Frontend Team

## Quick Start

### 1. Prerequisites

- **Node.js**: v18+ (check: `node --version`)
- **MongoDB**: v6+ running locally or Atlas connection string
- **Git**: Latest version

### 2. Install MongoDB (if not installed)

**macOS:**
```bash
brew tap mongodb/brew
brew install mongodb-community@7.0
brew services start mongodb-community@7.0

# Verify it's running
mongosh --eval "db.version()"
```

**Windows:**
Download from [mongodb.com/try/download/community](https://www.mongodb.com/try/download/community)

**Ubuntu/Linux:**
```bash
wget -qO - https://www.mongodb.org/static/pgp/server-7.0.asc | sudo apt-key add -
echo "deb [ arch=amd64,arm64 ] https://repo.mongodb.org/apt/ubuntu jammy/mongodb-org/7.0 multiverse" | sudo tee /etc/apt/sources.list.d/mongodb-org-7.0.list
sudo apt update
sudo apt install -y mongodb-org
sudo systemctl start mongod
```

### 3. Backend Setup

```bash
cd backend

# Install dependencies
npm install

# Create .env file
cp .env.example .env
```

### 4. Configure Environment Variables

Edit `backend/.env`:

```env
# Server
PORT=5000
NODE_ENV=development

# Database - Local MongoDB
MONGODB_URI=mongodb://localhost:27017/campus-learning-dev

# Authentication - Generate secrets with: openssl rand -base64 32
JWT_ACCESS_SECRET=your_access_secret_here_min_32_chars
JWT_REFRESH_SECRET=your_refresh_secret_here_min_32_chars
COOKIE_SECRET=your_cookie_secret_here_min_32_chars
CSRF_SECRET=your_csrf_secret_here_min_32_chars
MFA_ENCRYPTION_KEY=your_mfa_encryption_key_here_min_32_chars

# Frontend URLs
CLIENT_URL=http://localhost:5173
DASHBOARD_URL=http://localhost:5174

# Email (Optional for now - emails won't send but API will work)
RESEND_API_KEY=re_placeholder
EMAIL_FROM=noreply@example.com
EMAIL_FROM_NAME=Campus Learning Companion
APP_URL=http://localhost:5173
```

**Generate Secure Secrets:**
```bash
# Run this 3 times to get 3 different secrets
openssl rand -base64 32
```

### 5. Seed the Database

Create `backend/seed-dev.js`:

```javascript
import mongoose from 'mongoose';
import { University } from './src/modules/academic/university.model.js';
import { User } from './src/modules/auth/user.model.js';
import dotenv from 'dotenv';

dotenv.config();

async function seed() {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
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
        emailDomains: ['ju.edu.et', 'ju2.edu.et'],
        country: 'Ethiopia',
        website: 'https://www.ju.edu.et',
        isActive: true,
        settings: {
          allowPersonalEmails: true, // Allow Gmail, Yahoo, etc.
          requireEmailVerification: false, // For dev testing
          allowedRoles: ['student', 'instructor'],
        },
      },
      {
        name: 'Addis Ababa University',
        shortName: 'AAU',
        emailDomains: ['aau.edu.et'],
        country: 'Ethiopia',
        website: 'https://www.aau.edu.et',
        isActive: true,
        settings: {
          allowPersonalEmails: true,
          requireEmailVerification: false,
          allowedRoles: ['student', 'instructor'],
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

    const testInstructor = new User({
      email: 'instructor@gmail.com',
      password: 'Password123!',
      fullName: 'Test Instructor',
      universityId: jimmaUniversity._id,
      role: 'instructor',
      emailVerified: true,
    });

    await testInstructor.save();
    console.log('✅ Created test instructor: instructor@gmail.com');

    console.log('\n📋 TEST CREDENTIALS:');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('University ID:', jimmaUniversity._id.toString());
    console.log('University Name:', jimmaUniversity.name);
    console.log('\nStudent Account:');
    console.log('  Email: test@gmail.com');
    console.log('  Password: Password123!');
    console.log('\nInstructor Account:');
    console.log('  Email: instructor@gmail.com');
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
```

Run the seed script:
```bash
node seed-dev.js
```

**Save the university ID** printed in the output - you'll need it for testing.

### 6. Start the Backend

```bash
npm run dev
```

You should see:
```
✅ MongoDB Connected: campus-learning-dev
✅ Server running on port 5000
```

### 7. Test the API

```bash
# Health check
curl http://localhost:5000/health

# Check email endpoint (new simplified flow)
curl -X POST http://localhost:5000/api/v1/auth/check-email \
  -H "Content-Type: application/json" \
  -d '{"email": "test@gmail.com"}'

# Login
curl -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@gmail.com",
    "password": "Password123!",
    "universityId": "PASTE_UNIVERSITY_ID_HERE"
  }'
```

---

## Simplified Email-First Authentication

✅ **YES, you can use normal email authentication** instead of requiring universityId upfront!

The new `/check-email` endpoint eliminates manual universityId entry. Here's how it works:

### Registration Flow

```javascript
// Step 1: User enters email
const email = 'john@gmail.com';

// Step 2: Get universities allowed for this email domain
const response = await fetch('http://localhost:5000/api/v1/auth/check-email', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email })
});

const { universities } = await response.json();

if (universities.length === 0) {
  showError('No universities allow this email domain.');
  return;
}

// Step 3: Select university (auto-select if only one)
const selectedUniversityId = universities.length === 1
  ? universities[0].id
  : await showUniversitySelector(universities);

// Step 4: Complete registration with universityId
await fetch('http://localhost:5000/api/v1/auth/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email,
    password,
    fullName,
    universityId: selectedUniversityId
  })
});
```

### Login Flow

```javascript
// Step 1: User enters email
const email = 'test@gmail.com';

// Step 2: Get universities allowed for this email domain
const response = await fetch('http://localhost:5000/api/v1/auth/check-email', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email })
});

const { universities } = await response.json();

if (universities.length === 0) {
  showError('No universities allow this email domain.');
  return;
}

// Step 3: Select university (auto-select if only one)
const selectedUniversityId = universities.length === 1
  ? universities[0].id
  : await showUniversitySelector(universities);

// Step 4: Login with universityId
await fetch('http://localhost:5000/api/v1/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email,
    password,
    universityId: selectedUniversityId
  })
});
```

**Benefits:**
- ✅ No manual ObjectId entry
- ✅ Supports personal emails (Gmail, Yahoo, etc.)
- ✅ Prevents account enumeration
- ✅ Multi-university support

**See full integration guide:** [SIMPLIFIED_AUTH_GUIDE.md](./SIMPLIFIED_AUTH_GUIDE.md)

---

## API Endpoints

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/auth/check-email` | Get universities allowed for the email domain |
| POST | `/api/v1/auth/register` | Register new user |
| POST | `/api/v1/auth/login` | Login user |
| POST | `/api/v1/auth/refresh` | Refresh access token (cookie + CSRF) |
| POST | `/api/v1/auth/logout` | Logout user (cookie + CSRF) |
| POST | `/api/v1/auth/verify-email` | Verify email |
| POST | `/api/v1/auth/resend-verification` | Resend verification email |
| POST | `/api/v1/auth/forgot-password` | Request password reset |
| POST | `/api/v1/auth/reset-password` | Reset password |
| GET | `/api/v1/auth/me` | Get current user |
| PATCH | `/api/v1/auth/profile` | Update profile |
| GET | `/api/v1/auth/users/:id/profile` | Get public profile |
| POST | `/api/v1/auth/change-password` | Change password |
| POST | `/api/v1/auth/account-deletion-request` | Request account deletion |
| GET | `/api/v1/auth/account-deletion-request` | Get deletion request |
| DELETE | `/api/v1/auth/account-deletion-request` | Cancel deletion request |
| GET | `/api/v1/auth/csrf-token` | Get CSRF token |
| POST | `/api/v1/auth/mfa/enroll` | Start Admin MFA enrollment |
| POST | `/api/v1/auth/mfa/enroll/verify` | Confirm Admin MFA enrollment |
| POST | `/api/v1/auth/mfa/verify` | Complete Admin MFA login |
| GET | `/api/v1/auth/mfa/status` | Get MFA status |
| POST | `/api/v1/auth/mfa/disable` | Disable MFA |
| POST | `/api/v1/auth/mfa/recovery-codes/regenerate` | Regenerate recovery codes |

### Full Contract

See [AUTH_API_CONTRACT.md](./AUTH_API_CONTRACT.md) for detailed request/response schemas.

---

## Testing with Frontend

### CORS Configuration

The backend is already configured to accept requests from:
- `http://localhost:5173` (frontend)
- `http://localhost:5174` (dashboard)

### Authentication Headers

**After login, include JWT in protected requests:**

```javascript
const token = getAccessToken(); // from in-memory auth state

fetch('http://localhost:5000/api/v1/auth/me', {
  headers: {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json'
  }
});
```

### Token Refresh Flow

```javascript
const response = await fetch('http://localhost:5000/api/v1/auth/refresh', {
  method: 'POST',
  credentials: 'include',
  headers: { 'X-CSRF-Token': getCsrfToken() }
});

const { accessToken } = await response.json();

// Keep the access token in memory only. The refresh token stays in the
// backend-managed HttpOnly cookie and must never be stored in browser storage.
setAccessToken(accessToken);
```

---

## Troubleshooting

### "Cannot connect to MongoDB"

**Check if MongoDB is running:**
```bash
# macOS
brew services list | grep mongodb

# Linux
sudo systemctl status mongod

# Or try connecting directly
mongosh
```

**Start MongoDB:**
```bash
# macOS
brew services start mongodb-community@7.0

# Linux
sudo systemctl start mongod
```

### "JWT secret must be at least 32 characters"

Generate new secrets:
```bash
openssl rand -base64 32
```

Add them to `backend/.env`:
```env
JWT_ACCESS_SECRET=<generated-secret-1>
JWT_REFRESH_SECRET=<generated-secret-2>
COOKIE_SECRET=<generated-secret-3>
```

### "University ID not found"

Run the seed script again:
```bash
node seed-dev.js
```

Copy the university ID from the output.

### Port 5000 already in use

Change the port in `backend/.env`:
```env
PORT=5001
```

Update your frontend API URL accordingly.

### Email verification blocking registration

The seed script creates users with `emailVerified: true`. If you register new users through the API and verification is required, you'll need to:

1. **Disable verification for dev** (already done in seed script):
   ```javascript
   settings: {
     requireEmailVerification: false
   }
   ```

2. **Or configure Resend** (optional):
   - Sign up at [resend.com](https://resend.com)
   - Get API key
   - Add to `.env`: `RESEND_API_KEY=re_your_key`

---

## Database Access

**View data with MongoDB Compass:**
- Download: [mongodb.com/products/compass](https://www.mongodb.com/products/compass)
- Connect to: `mongodb://localhost:27017`
- Database: `campus-learning-dev`
- Collections: `users`, `universities`, `refreshtokens`, `refreshtokenfamilies`

**Or use mongosh CLI:**
```bash
mongosh
use campus-learning-dev
db.users.find().pretty()
db.universities.find().pretty()
```

---

## Test Credentials Summary

After running the seed script, use these credentials:

**University:**
- ID: (printed by seed script)
- Name: Jimma University
- Allows personal emails: Yes

**Student Account:**
- Email: `test@gmail.com`
- Password: `Password123!`
- Role: `student`

**Instructor Account:**
- Email: `instructor@gmail.com`
- Password: `Password123!`
- Role: `instructor`

---

## Rate Limiting (Development)

Rate limiting is **disabled in development** for easier testing. In production, the following limits apply:

- `/auth/login`: 5 requests per 15 minutes
- `/auth/register`: 3 requests per 15 minutes
- `/auth/resend-verification`: 5 requests per 60 minutes
- `/auth/forgot-password`: 3 requests per 15 minutes
- `/auth/refresh`: 10 requests per 15 minutes

---

## Need Help?

1. **Check logs** - Backend prints detailed error messages
2. **Review contract** - [AUTH_API_CONTRACT.md](./AUTH_API_CONTRACT.md)
3. **Check implementation guide** - [SIMPLIFIED_AUTH_GUIDE.md](./SIMPLIFIED_AUTH_GUIDE.md)
4. **Contact backend team** - Fuad.S

---

## Next Steps

1. ✅ Install MongoDB
2. ✅ Configure `.env`
3. ✅ Run seed script
4. ✅ Start backend
5. ✅ Test with curl/Postman
6. ✅ Integrate with frontend
7. ✅ Continue login UI implementation

Happy coding! 🚀
