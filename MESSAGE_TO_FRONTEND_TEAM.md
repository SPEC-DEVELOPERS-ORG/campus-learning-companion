# Message to Frontend Team - Backend Ready for Integration

Hi team! 👋

Great news - the backend is fully set up and running. All 403 backend tests are passing and the API is ready for integration.

## ✅ Backend is Running

- **URL**: `http://localhost:5000`
- **API Base**: `http://localhost:5000/api/v1`
- **Health Check**: `http://localhost:5000/health`
- **Status**: ✅ All systems operational

---

## 🎯 YES - You Can Use Normal Email Authentication!

**You don't need to manually enter universityId!** We've implemented a simplified email-first flow that automatically determines universities from email addresses.

### How It Works:

1. **User enters email** → Frontend calls `/check-email`
2. **Backend returns universities allowed for the email domain**
3. **User selects university** → (auto-select if only one)
4. **Complete auth** → Register or login with the universityId

**This supports:**
- ✅ Personal emails (Gmail, Yahoo, Outlook, etc.)
- ✅ University emails (@ju.edu.et, @aau.edu.et)
- ✅ Multi-university accounts (same email, different universities)
- ✅ Security (prevents account enumeration)

---

## 📋 Test Credentials

### University
- **ID**: `6b290ede6cea439ead2a3c2f`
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

// universities: [{ id: "6b290ede6cea439ead2a3c2f", name: "Jimma University", shortName: "JU" }]
```

**Try it now:**
```bash
curl -X POST http://localhost:5000/api/v1/auth/check-email \
  -H "Content-Type: application/json" \
  -d '{"email": "test@gmail.com"}'
```

### 2. Login

```javascript
// After getting universityId from check-email
const response = await fetch('http://localhost:5000/api/v1/auth/login', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'test@gmail.com',
    password: 'Password123!',
    universityId: '6b290ede6cea439ead2a3c2f'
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
    "universityId": "6b290ede6cea439ead2a3c2f"
  }'
```

### 3. Register New User

```javascript
// After getting universityId from check-email
const response = await fetch('http://localhost:5000/api/v1/auth/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'newuser@gmail.com',
    password: 'SecurePassword123!',
    fullName: 'New User',
    universityId: '6b290ede6cea439ead2a3c2f'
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
    "universityId": "6b290ede6cea439ead2a3c2f"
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
  -d '{"email":"test@gmail.com","password":"Password123!","universityId":"6b290ede6cea439ead2a3c2f"}' \
  | jq -r '.data.accessToken')

# Then use token
curl -X GET http://localhost:5000/api/v1/auth/me \
  -H "Authorization: Bearer $TOKEN"
```

### 5. Refresh Token

```javascript
const csrfToken = getCsrfToken();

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
2. Call /check-email
   ↓
3. If no universities are allowed → Show "No universities allow this email domain"
   If 1 university → Auto-select, continue to form
   If multiple → Show university selector
   ↓
4. User fills: fullName, password
   ↓
5. Call /register with universityId
   ↓
6. Show "Check your email to verify your account" → user verifies → go to login
```

### Login Flow

```
1. User enters email
   ↓
2. Call /check-email
   ↓
3. If no universities are allowed → Show "No universities allow this email domain"
   If 1 university → Auto-select, continue
   If multiple → Show university selector
   ↓
4. User enters password
   ↓
5. Call /login with universityId
   ↓
6. Store tokens → Redirect to dashboard
```

---

## 🔐 Security Features Implemented

✅ **5 Critical Security Fixes** (from CodeRabbit review):
1. HTML injection prevention in emails
2. Token rotation race condition fixed
3. Password reset race condition fixed
4. URI parsing bypass prevention
5. Test database guard with strict validation

✅ **Other Security Measures**:
- Password hashing with Argon2id
- JWT access tokens (15min expiry)
- JWT refresh tokens (7d expiry, stored in DB)
- Token family tracking (detects token reuse attacks)
- Rate limiting (5 login attempts per 15min)
- Account enumeration prevention
- CORS configured for localhost:5173
- University-scoped authentication

---

## 🧪 Testing

### Manual Testing
Use the curl commands above or import this Postman collection:

**Base URL**: `http://localhost:5000/api/v1`

**Collection**:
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
          "raw": "{\"email\": \"test@gmail.com\", \"password\": \"Password123!\", \"universityId\": \"6b290ede6cea439ead2a3c2f\"}"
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
Backend has 403 passing tests. Run `bash backend/run-all-tests.sh` for the complete suite.

---

## ⚠️ Important Notes

### Email Verification
Email verification is enforced before login. In test mode the email adapter is mocked; capture the raw `verificationToken` from the service result (e.g. `authService.register()` / `resendVerification()`) during tests. The database stores only the token hash, so it cannot be used directly.

For real delivery, configure `RESEND_API_KEY`, `EMAIL_FROM`, and `EMAIL_FROM_NAME` in `backend/.env`.

### Rate Limiting
Rate limiting is enabled. Limits are configurable through the `RATE_LIMIT_*` environment variables.

### Token Storage
**Keep the access token in memory only.** The backend manages the HttpOnly refresh cookie. Never store refresh tokens in browser storage. Send `X-CSRF-Token` for refresh/logout.

### CORS
Backend accepts requests from:
- `http://localhost:5173` (frontend)
- `http://localhost:5174` (dashboard)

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

Use the test university ID: `6b290ede6cea439ead2a3c2f`

Or get it from:
```bash
curl http://localhost:5000/api/v1/auth/check-email \
  -H "Content-Type: application/json" \
  -d '{"email": "test@gmail.com"}'
```

### "Invalid credentials"

Use test credentials:
- Email: `test@gmail.com`
- Password: `Password123!`

### "Token expired"

Access tokens expire after 15 minutes. Use refresh token:
```javascript
const response = await fetch('http://localhost:5000/api/v1/auth/refresh', {
  method: 'POST',
  credentials: 'include',
  headers: { 'X-CSRF-Token': getCsrfToken() }
});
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
✅ Email-first authentication implemented
✅ Personal emails (Gmail, etc.) supported
✅ No manual universityId entry needed
✅ 403 tests passing
✅ Security hardened (5 critical fixes)
✅ Ready for frontend integration

**You can continue working on the login UI!** All endpoints are live and tested. 🚀

Let me know if you need anything else!

---

**Happy coding!** 💻✨
