# Message to Frontend Team - Backend Ready for Integration

Hi team! 👋

Great news - the backend is fully set up and running. The authentication, CSRF/cookie, role, and MFA test suites pass. The API is ready for integration.

## ✅ Backend is Running

- **URL**: `http://localhost:5000`
- **API Base**: `http://localhost:5000/api/v1`
- **Health Check**: `http://localhost:5000/health`
- **Status**: ✅ All systems operational

---

## 🎯 YES - You Can Use Normal Email Authentication!

**Users don't need to know their university's ObjectId.** We've implemented a simplified email-first flow that discovers eligible universities from the email address.

### How It Works:

1. **User enters email** → Frontend calls `POST /auth/check-email`
2. **Backend discovers eligible active universities**:
   - Active exact `emailDomain` matches are returned first.
   - Other active universities that explicitly opt into `settings.allowPersonalEmails=true` are also returned (default is `false`).
   - Always provide an independent university selection path; discovery is a helper, not an authorization decision or a complete account lookup.
3. **User selects university** → (auto-select if only one, with a way to choose another valid university)
4. **Complete auth** → Register or login with the returned `universityId`

Registration, email verification, and login validate the selected university's policy (`allowPersonalEmails=true` accepts any email; `false` requires an exact `emailDomain` match). Verification requires the mailbox owner to choose a password: `POST /auth/verify-email` accepts `{ token, password }`.

**This supports:**
- ✅ Personal emails (Gmail, Yahoo, Outlook, etc.)
- ✅ University emails (@ju.edu.et, @aau.edu.et)
- ✅ Multi-university accounts (same email, different universities)
- ✅ Security (prevents account enumeration)

---

## 📋 Test Credentials

### University
- **ID**: Use the Jimma University `id` printed by `backend/seed-dev.js` when seeding, or select the **Jimma University** entry's `id` returned by `POST /api/v1/auth/check-email` (do not treat other eligible university IDs as interchangeable)
- **Name**: Jimma University
- **Allows personal emails**: Yes

### Student Account
- **Email**: `test@gmail.com`
- **Password**: `Password123!`
- **Role**: `student`

### Admin Account
- **Email**: `admin@gmail.com`
- **Password**: `Password123!`
- **Role**: `admin`

---

## 🚀 Quick Integration Examples

### 1. Check Email (New Simplified Flow)

```javascript
const response = await fetch('http://localhost:5000/api/v1/auth/check-email', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'test@gmail.com' })
});

const { data } = await response.json();
const { universities } = data;

// universities: [{ id, name, shortName?, logo? }]
// Use university.id as universityId for /register and /login
```

**Try it now:**
```bash
curl -X POST http://localhost:5000/api/v1/auth/check-email \
  -H "Content-Type: application/json" \
  -d '{"email": "test@gmail.com"}'
```

### 2. Login

```javascript
// Use UNIVERSITY_ID printed by backend/seed-dev.js or returned by check-email
const response = await fetch('http://localhost:5000/api/v1/auth/login', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'test@gmail.com',
    password: 'Password123!',
    universityId: '<UNIVERSITY_ID>'
  })
});

const { data } = await response.json();
const { user, accessToken, csrfToken } = data;

// Keep the access token in memory. The backend sets the HttpOnly refresh cookie.
// Never store the refresh token in localStorage or sessionStorage.
setAccessToken(accessToken);
setCsrfToken(csrfToken);
```

**Try it now:**
```bash
curl -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@gmail.com",
    "password": "Password123!",
    "universityId": "<UNIVERSITY_ID>"
  }'
```

### 3. Register New User

```javascript
// Use UNIVERSITY_ID printed by backend/seed-dev.js or returned by check-email
const response = await fetch('http://localhost:5000/api/v1/auth/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'newuser@gmail.com',
    password: 'SecurePassword123!',
    fullName: 'New User',
    universityId: '<UNIVERSITY_ID>'
  })
});

const { data } = await response.json();
const { user, message } = data;
```

**Try it now:**
```bash
curl -X POST http://localhost:5000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "newuser@gmail.com",
    "password": "SecurePassword123!",
    "fullName": "New User",
    "universityId": "<UNIVERSITY_ID>"
  }'
```

### 4. Get Current User (Protected Route)

```javascript
const accessToken = getAccessToken(); // from in-memory auth state

const response = await fetch('http://localhost:5000/api/v1/auth/me', {
  headers: {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  }
});

const { data } = await response.json();
const { user } = data;
```

**Try it now:**
```bash
# First login to get token
TOKEN=$(curl -s -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@gmail.com","password":"Password123!","universityId":"<UNIVERSITY_ID>"}' \
  | jq -r '.data.accessToken')

# Then use token
curl -X GET http://localhost:5000/api/v1/auth/me \
  -H "Authorization: Bearer $TOKEN"
```

### 5. Refresh Token

```javascript
const csrfToken = getCsrfToken(); // from login/refresh response or GET /auth/csrf-token

const response = await fetch('http://localhost:5000/api/v1/auth/refresh', {
  method: 'POST',
  credentials: 'include',
  headers: { 'X-CSRF-Token': csrfToken }
});

const { data } = await response.json();
const { accessToken: newAccessToken, csrfToken: newCsrfToken } = data;

// Update only the in-memory access token and CSRF token.
setAccessToken(newAccessToken);
setCsrfToken(newCsrfToken);
```

- Refresh and logout require the `csrfToken` cookie plus matching `X-CSRF-Token` header, and an allowed `Origin` or `Referer` (the browser sends `Origin` automatically).
- After a page reload, call `GET /api/v1/auth/csrf-token` with `credentials: 'include'` to obtain `csrfToken` in JSON. Do not rely on `document.cookie`, because the CSRF cookie path is `/api/v1/auth`.
- On a successful refresh the backend sets a rotated HttpOnly `refreshToken` cookie. On definitive 401 failures it clears that cookie. On transient/5xx failures it preserves the existing cookie, so only force logout on definitive 401 responses.

### 6. Public Profile

Own profile (authenticated):

```javascript
const response = await fetch('http://localhost:5000/api/v1/auth/me', {
  headers: { Authorization: `Bearer ${getAccessToken()}` }
});
const { data } = await response.json();
const { user } = data;
```

Other users' public profiles (authenticated, same university, public visibility only):

```javascript
const response = await fetch(
  `http://localhost:5000/api/v1/auth/users/${userId}/profile`,
  { headers: { Authorization: `Bearer ${getAccessToken()}` } }
);
const { data } = await response.json();
// data.profile: { id, fullName, role, universityId, profileVisibility, createdAt }
```

Cross-university or private profiles return `404 USER_NOT_FOUND` (same response as a missing user).

---

## 📚 Complete Documentation

1. **[BACKEND_SETUP_GUIDE.md](./BACKEND_SETUP_GUIDE.md)** - Setup instructions (if you need to run backend locally)
2. **[SIMPLIFIED_AUTH_GUIDE.md](./SIMPLIFIED_AUTH_GUIDE.md)** - Email-first authentication flow
3. **[AUTH_API_CONTRACT.md](./AUTH_API_CONTRACT.md)** - Complete API reference

---

## 🔗 Available Endpoints

### Authentication
- `POST /api/v1/auth/check-email` - Get universities allowed for the email domain
- `POST /api/v1/auth/register` - Register new user
- `POST /api/v1/auth/login` - Login user
- `POST /api/v1/auth/refresh` - Refresh access token
- `POST /api/v1/auth/logout` - Logout user
- `POST /api/v1/auth/verify-email` - Verify email
- `POST /api/v1/auth/resend-verification` - Resend verification email
- `POST /api/v1/auth/forgot-password` - Request password reset
- `POST /api/v1/auth/reset-password` - Reset password
- `GET /api/v1/auth/me` - Get current user (requires auth)
- `PATCH /api/v1/auth/profile` - Update profile (requires auth)
- `GET /api/v1/auth/users/:id/profile` - Get public profile (requires auth)
- `POST /api/v1/auth/change-password` - Change current user's password (requires auth)
- `POST /api/v1/auth/account-deletion-request` - Request account deletion (requires auth)
- `GET /api/v1/auth/account-deletion-request` - Get account deletion request status (requires auth)
- `DELETE /api/v1/auth/account-deletion-request` - Cancel account deletion request (requires auth)
- `GET /api/v1/auth/csrf-token` - Get a CSRF token for refresh/logout
- `POST /api/v1/auth/mfa/enroll` - Start Admin MFA enrollment
- `POST /api/v1/auth/mfa/enroll/verify` - Confirm Admin MFA enrollment
- `POST /api/v1/auth/mfa/verify` - Complete Admin MFA login
- `GET /api/v1/auth/mfa/status` - Get MFA status (requires auth)
- `POST /api/v1/auth/mfa/disable` - Disable MFA (requires auth)
- `POST /api/v1/auth/mfa/recovery-codes/regenerate` - Regenerate recovery codes (requires auth)

---

## 🎨 Recommended Frontend Flow

### Registration Flow

```
1. User enters email
   ↓
2. Call POST /check-email
   ↓
3. If no universities are allowed → Show "No universities allow this email domain"
   If 1 university → Auto-select, continue to form
   If multiple → Show university selector
   ↓
4. User fills: fullName, password
   ↓
5. Call POST /register with the selected universityId
   ↓
6. Show "Check your email to verify your account" → user verifies → go to login
```

### Login Flow

```
1. User enters email
   ↓
2. Call POST /check-email
   ↓
3. If no universities are allowed → Show "No universities allow this email domain"
   If 1 university → Auto-select, continue
   If multiple → Show university selector
   ↓
4. User enters password
   ↓
5. Call POST /login with universityId and credentials: 'include'
   ↓
6. Store accessToken and csrfToken in memory → Redirect to dashboard
   (Admin accounts receive mfaToken instead and must complete MFA)
```

---

## 🔐 Security Features Implemented

✅ **Security Measures**:
- Password hashing with Argon2id
- JWT access tokens (15min expiry, in-memory)
- JWT refresh tokens (7d expiry, SHA-256 hashed in DB, delivered only via HttpOnly cookie)
- Token family tracking (detects token reuse attacks and revokes the family)
- CSRF protection on refresh/logout (`csrfToken` cookie + `X-CSRF-Token` + allowed origin)
- Admin MFA (TOTP enrollment/verification required for admin sessions)
- Role hierarchy enforced on backend (`admin` inherits `moderator`; `moderator` does not inherit `admin`) per DEC-02/03/16
- Rate limiting on authentication and sensitive endpoints
- Account enumeration prevention
- CORS configured for `CLIENT_URL` (default `http://localhost:5173`) and `DASHBOARD_URL` (default `http://localhost:5174`)
- University-scoped authentication and profile isolation

---

## 🧪 Testing

### Manual Testing
Use the curl commands above or import this Postman collection:

**Base URL**: `http://localhost:5000/api/v1`

**Collection** (replace `<UNIVERSITY_ID>` with the ID printed by `backend/seed-dev.js` or returned by `POST /api/v1/auth/check-email`):
```json
{
  "info": { "name": "Campus Learning Companion Auth" },
  "item": [
    {
      "name": "Check Email",
      "request": {
        "method": "POST",
        "url": "{{baseUrl}}/auth/check-email",
        "body": {
          "mode": "raw",
          "raw": "{\"email\": \"test@gmail.com\"}"
        }
      }
    },
    {
      "name": "Login",
      "request": {
        "method": "POST",
        "url": "{{baseUrl}}/auth/login",
        "body": {
          "mode": "raw",
          "raw": "{\"email\": \"test@gmail.com\", \"password\": \"Password123!\", \"universityId\": \"<UNIVERSITY_ID>\"}"
        }
      }
    }
  ],
  "variable": [
    { "key": "baseUrl", "value": "http://localhost:5000/api/v1" }
  ]
}
```

### Automated Testing
Run `bash backend/run-all-tests.sh` for the complete backend suite (it reports per-suite and final pass/fail counts).

---

## ⚠️ Important Notes

### Email Verification
Email verification is enforced before login. In test mode the email adapter is mocked; capture the raw `verificationToken` from the service result (e.g. `authService.register()` / `resendVerification()`) during tests. The database stores only the token hash, so it cannot be used directly.

For real delivery, configure `RESEND_API_KEY`, `EMAIL_FROM`, and `EMAIL_FROM_NAME` in `backend/.env`.

### Rate Limiting
Rate limiting is enabled. Limits are configurable through the `RATE_LIMIT_*` environment variables.

### Token Storage and CSRF
- **Keep the access token in memory only.** Never store access or refresh tokens in `localStorage` or `sessionStorage`.
- The backend manages the HttpOnly `refreshToken` cookie (`Path=/api/v1/auth`). Use `credentials: 'include'` on login, MFA completion, CSRF-token retrieval, refresh, and logout.
- Obtain `csrfToken` from the login/MFA/refresh JSON response or from `GET /api/v1/auth/csrf-token` (JSON). Send `X-CSRF-Token` on `/auth/refresh` and `/auth/logout`. Do not rely on reading the `csrfToken` cookie with `document.cookie` because its path is `/api/v1/auth`.
- Refresh and logout also require an allowed `Origin` or `Referer`; browsers send `Origin` automatically for these cross-origin requests.
- Refresh cookie behavior: success sets a rotated cookie; definitive 401 failures clear it; transient/5xx failures preserve it (do not force logout on 5xx).

### CORS
Backend accepts credentialed requests from:
- `http://localhost:5173` (frontend, `CLIENT_URL`)
- `http://localhost:5174` (dashboard, `DASHBOARD_URL`)

If you use a different port, update `backend/.env`:
```env
CLIENT_URL=http://localhost:YOUR_PORT
```

---

## 🐛 Troubleshooting

### "Network Error" or "ECONNREFUSED"

**Backend not running.** Start it:
```bash
cd backend
npm run dev
```

### "Invalid universityId"

Use the Jimma University `id` printed when you run `backend/seed-dev.js`, or select the **Jimma University** entry's `id` from:
```bash
curl -X POST http://localhost:5000/api/v1/auth/check-email \
  -H "Content-Type: application/json" \
  -d '{"email": "test@gmail.com"}'
```

### "Invalid credentials"

Use test credentials:
- Email: `test@gmail.com`
- Password: `Password123!`

### "Token expired"

Access tokens expire after 15 minutes. Get a CSRF token if you do not already have one, then refresh:
```javascript
const csrfRes = await fetch('http://localhost:5000/api/v1/auth/csrf-token', {
  credentials: 'include'
});
const { data: { csrfToken } } = await csrfRes.json();

const response = await fetch('http://localhost:5000/api/v1/auth/refresh', {
  method: 'POST',
  credentials: 'include',
  headers: { 'X-CSRF-Token': csrfToken }
});
const { data } = await response.json();
```

---

## 📞 Need Help?

- **Backend Lead**: Fuad.S
- **Documentation**: See files linked above
- **Backend Logs**: `backend/backend-server.log`
- **Database**: MongoDB at `mongodb://localhost:27017/campus-learning-dev`

---

## 🎉 Summary

✅ Backend running on `http://localhost:5000`
✅ MongoDB seeded with test data
✅ Email-first university discovery implemented (`POST /auth/check-email`)
✅ Personal emails (Gmail, etc.) supported per university policy
✅ Users select a discovered university instead of manually entering ObjectIds
✅ Authentication, CSRF/cookie, role, public-profile, and MFA test suites pass (`bash backend/run-all-tests.sh`)
✅ Security hardened (Argon2id, HttpOnly refresh cookie, CSRF, rotation/reuse detection, Admin MFA)
✅ Ready for frontend integration

**You can continue working on the login UI!** All endpoints are live and tested. 🚀

Let me know if you need anything else!

---

**Happy coding!** 💻✨
