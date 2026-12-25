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

The development seeder ships with the repo at `backend/seed-dev.js`. Run it from `backend/`:

```bash
node seed-dev.js                        # requires an empty database
SEED_FORCE=CONTINUE node seed-dev.js    # non-destructive continuation after an interrupted seed
SEED_FORCE=WIPE node seed-dev.js        # explicit destructive wipe (development only)
```

It only runs with `NODE_ENV=development`, against a local MongoDB host, and a database whose name contains `dev` or `test`. Without `SEED_FORCE` (empty mode), the guard checks only `User` and `University` counts and refuses to run if either collection already contains records; other collections are not inspected by this guard. It creates Jimma University and Addis Ababa University plus `test@gmail.com` (student) and `admin@gmail.com` (admin), both with password `Password123!` and already-verified email addresses.

If a normal seed is interrupted after creating some fixture records, rerun with `SEED_FORCE=CONTINUE node seed-dev.js`. Continue mode preserves all existing data, adds only missing fixture universities/users, and does not delete academic, request, or activity records. `SEED_FORCE=WIPE` is destructive and cannot restore deleted records or original IDs. Fixture universities explicitly set `allowPersonalEmails: true` for the Gmail fixture accounts; other universities default to `false` (opt-in).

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

const { data } = await response.json();
const { universities } = data;

// Discovery lists exact-domain matches first and also includes universities that
// explicitly opt into personal-email enrollment. It is not the only valid source
// of universityId: always offer an independent selection path (for example manual
// selection when the user's account/university is not listed).
if (universities.length === 0) {
  showError('No universities are listed for this address. You can still choose a university that accepts it.');
}

// Step 3: Select university (auto-select if only one, with an option to choose another)
const selectedUniversityId = await selectUniversity(universities);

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

const { data } = await response.json();
const { universities } = data;

// Same discovery caveat as registration: discovery is a helper, not an
// authorization decision, and users need an independent way to choose a valid
// university if the list omits it.
if (universities.length === 0) {
  showError('No universities are listed for this address. You can still choose a university that accepts it.');
}

// Step 3: Select university (auto-select if only one, with an option to choose another)
const selectedUniversityId = await selectUniversity(universities);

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

const { accessToken } = (await response.json()).data;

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

If the database is empty, run the seed script:
```bash
node seed-dev.js
```

If a previous seed was interrupted and the database has partial fixtures, continue non-destructively instead of wiping:
```bash
SEED_FORCE=CONTINUE node seed-dev.js
```

Copy the university ID from the output.

### Port 5000 already in use

Change the port in `backend/.env`:
```env
PORT=5001
```

Update your frontend API URL accordingly.

### Email verification blocking registration

The seed script creates users with `emailVerified: true`. New users registered through the API start unverified, and login rejects unverified accounts regardless of university settings (`settings.requireEmailVerification` does not bypass this check). To work with freshly registered users:

1. **Use the verified seed accounts** (`test@gmail.com` / `admin@gmail.com`), or
2. **Configure email delivery** and complete verification:
   - Sign up at [resend.com](https://resend.com)
   - Get an API key
   - Add to `.env`: `RESEND_API_KEY=re_your_key`
   - Set `APP_URL` to the frontend that serves `/verify-email` and `/reset-password` (the bundled pages redeem the token and set the password)
   - Verification requires the mailbox owner to set a password when redeeming the link: `POST /api/v1/auth/verify-email` with `{ token, password }`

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

**Admin Account:**
- Email: `admin@gmail.com`
- Password: `Password123!`
- Role: `admin`

---

## Rate Limiting (Development)

Rate limiting is active in development as well as production. Default limits (configurable via `RATE_LIMIT_<NAME>_MAX` and `RATE_LIMIT_<NAME>_WINDOW_MIN` environment variables):

- `/auth/login`: 5 requests per 15 minutes
- `/auth/register`: 5 requests per 60 minutes
- `/auth/refresh`: 10 requests per 15 minutes
- `/auth/verify-email`: 5 requests per 15 minutes
- `/auth/resend-verification`: 5 requests per 60 minutes
- `/auth/forgot-password`: 5 requests per 60 minutes
- `/auth/reset-password`: 5 requests per 60 minutes

In test mode the limiter keys on the request payload (email/token) instead of IP so suites stay isolated.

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
