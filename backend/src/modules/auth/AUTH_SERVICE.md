# Auth Service Documentation

**Module**: Authentication & Profile
**File**: `auth.service.js`
**Developer**: Fuad.S (Engineering Lead)
**Status**: ✅ Complete (20/20 tests passing)

---

## Overview

The Auth Service provides business logic for all authentication operations in the Campus Learning Companion. It acts as an intermediary between HTTP controllers and database models (User, RefreshToken), enforcing security policies, token management, and university-scoped access control.

**Core Responsibilities:**
- User registration with email verification
- Login/logout with JWT access + refresh tokens
- Token rotation with reuse detection
- Password reset workflow
- University-scoped authentication
- Security enforcement (email verification, password hashing)

---

## Architecture

```
┌─────────────────┐
│ auth.controller │  ← HTTP layer (req/res handling)
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  auth.service   │  ← Business logic (this file)
└────────┬────────┘
         │
         ▼
┌──────────┬──────────┐
│   User   │ RefreshToken │  ← Data models
└──────────┴──────────┘
```

**Key Design Patterns:**
1. **Token Pair System**: Short-lived access token (15m) + long-lived refresh token (7d)
2. **Token Rotation**: Each refresh operation rotates the refresh token
3. **Family Tracking**: All rotated tokens share a family ID for reuse detection
4. **University Isolation**: All operations scoped to user's universityId
5. **Stateless Access / Stateful Refresh**: Access tokens are stateless JWTs, refresh tokens stored in DB

---

## Security Principles

### 1. Password Security
- **Algorithm**: Argon2id (memory-hard, GPU-resistant)
- **Config**: memoryCost=19456, timeCost=2, parallelism=1
- **Storage**: Never plaintext, hashed by User model pre-save hook
- **Verification**: Constant-time comparison via argon2.verify()

### 2. Token Security
- **Email/Password Tokens**: SHA-256 hashed, 32-byte random (64 hex chars)
- **JWT Access Token**: HS256, 15m expiry, carries {userId, role, universityId}
- **JWT Refresh Token**: HS256, 7d expiry, includes jti claim (UUID)
- **Refresh Token Storage**: SHA-256 hash + metadata in database

### 3. Token Rotation & Reuse Detection
```
Login → Token Family Created (UUID)
  ↓
Refresh #1 → Old token revoked, new token issued (same family)
  ↓
Refresh #2 → Old token revoked, new token issued (same family)
  ↓
Reuse of old token → ENTIRE FAMILY REVOKED (security breach detected)
```

### 4. University Isolation
- **Login**: Requires email + password + universityId
- **Token Payload**: Access token carries universityId
- **Middleware**: Will verify universityId matches token scope
- **Data Access**: All queries scoped to user's university

---

## API Functions

### `register({ email, password, fullName, universityId })`
**Purpose**: Create new user with email verification token.

**Input:**
```javascript
{
  email: "fuad@ju.edu.et",
  password: "SecurePass123!",
  fullName: "Fuad S.",
  universityId: "60f7b3b3e4b0c8d8e8e8e8e8"
}
```

**Output:**
```javascript
{
  user: {
    id: "...",
    email: "fuad@ju.edu.et",
    fullName: "Fuad S.",
    role: "student",
    universityId: "...",
    emailVerified: false
  },
  verificationToken: "a1b2c3..." // 64-char hex (send via email)
}
```

**Security:**
- Password hashed with Argon2id before storage
- Verification token stored as SHA-256 hash
- Raw token returned to caller (must be sent via email)
- University-scoped unique index enforces email uniqueness per university

**Errors:**
- `USER_ALREADY_EXISTS` (400) - Email exists in this university

---

### `verifyEmail(token)`
**Purpose**: Verify user email with token from email link.

**Input:** Raw verification token (64-char hex string)

**Output:**
```javascript
{
  id: "...",
  email: "fuad@ju.edu.et",
  fullName: "Fuad S.",
  role: "student",
  universityId: "...",
  emailVerified: true
}
```

**Security:**
- Token hashed and compared via MongoDB query (constant-time)
- Token expiry enforced (24 hours from registration)
- Token cleared after successful verification (single-use)

**Errors:**
- `INVALID_VERIFICATION_TOKEN` (400) - Token invalid, expired, or already used

---

### `login({ email, password, universityId, deviceInfo? })`
**Purpose**: Authenticate user and issue access + refresh tokens.

**Input:**
```javascript
{
  email: "fuad@ju.edu.et",
  password: "SecurePass123!",
  universityId: "60f7b3b3e4b0c8d8e8e8e8e8",
  deviceInfo: "Chrome on Windows" // optional
}
```

**Output:**
```javascript
{
  user: { id, email, fullName, role, universityId, emailVerified },
  accessToken: "eyJhbGc...",  // JWT, 15m expiry
  refreshToken: "eyJhbGc...", // JWT, 7d expiry
  refreshTokenExpiresAt: "2025-01-10T12:00:00Z"
}
```

**Security:**
- University-scoped authentication (email+universityId)
- Argon2id password verification (constant-time)
- Email verification enforced (must verify before login)
- Token family created for refresh token rotation
- Device info stored for security auditing

**Errors:**
- `INVALID_CREDENTIALS` (401) - Email/password incorrect or user not found
- `EMAIL_NOT_VERIFIED` (401) - User must verify email first

---

### `refresh(token)`
**Purpose**: Rotate refresh token and issue new access token.

**Input:** Current refresh token (JWT string)

**Output:**
```javascript
{
  accessToken: "eyJhbGc...",  // New JWT
  refreshToken: "eyJhbGc...", // New JWT (rotated)
  refreshTokenExpiresAt: "2025-01-10T12:00:00Z"
}
```

**Security Flow:**
1. Verify JWT signature and extract payload
2. Find token in database by tokenId (jti claim)
3. If token already revoked → revoke ENTIRE FAMILY (reuse attack detected)
4. If token expired → revoke token and throw error
5. If token valid → revoke old token, issue new token in same family
6. New token extends expiry (sliding window)

**Errors:**
- `INVALID_REFRESH_TOKEN` (401) - JWT signature invalid or malformed
- `REFRESH_TOKEN_NOT_FOUND` (401) - Token not in database
- `TOKEN_REUSE_DETECTED` (401) - Old token reused, entire family revoked
- `REFRESH_TOKEN_EXPIRED` (401) - Token expired
- `TOKEN_USER_MISMATCH` (401) - Token userId/universityId mismatch

---

### `logout(token)`
**Purpose**: Revoke refresh token (logout from single device).

**Input:** Refresh token to revoke (JWT string)

**Output:** `void` (no return value)

**Security:**
- Revokes single token only (not entire family)
- Allows user to logout from one device without affecting others
- Access token remains valid until expiry (stateless)

**Errors:**
- `INVALID_REFRESH_TOKEN` (401) - JWT invalid
- `REFRESH_TOKEN_NOT_FOUND` (401) - Token not in database

---

### `forgotPassword({ email, universityId })`
**Purpose**: Generate password reset token.

**Input:**
```javascript
{
  email: "fuad@ju.edu.et",
  universityId: "60f7b3b3e4b0c8d8e8e8e8e8"
}
```

**Output:**
```javascript
{
  user: { id, email, fullName },
  resetToken: "a1b2c3..." // 64-char hex (send via email)
}
```

**Security:**
- Token stored as SHA-256 hash
- Raw token returned to caller (must be sent via email)
- Token expires in 15 minutes
- University-scoped (prevents cross-university password reset)

**Errors:**
- `USER_NOT_FOUND` (404) - Email not found in this university

---

### `resetPassword({ token, newPassword })`
**Purpose**: Reset password with token from email link.

**Input:**
```javascript
{
  token: "a1b2c3...", // Raw token from email
  newPassword: "NewSecurePass123!"
}
```

**Output:**
```javascript
{
  id: "...",
  email: "fuad@ju.edu.et",
  fullName: "Fuad S.",
  role: "student",
  universityId: "..."
}
```

**Security:**
- Token hashed and compared via MongoDB query
- Token expiry enforced (15 minutes from request)
- Token cleared after successful reset (single-use)
- Password hashed with Argon2id before storage
- **ALL refresh tokens revoked** (force re-login on all devices)

**Errors:**
- `INVALID_RESET_TOKEN` (400) - Token invalid, expired, or already used

---

### `verifyAccessToken(token)`
**Purpose**: Verify and decode access token (for middleware).

**Input:** JWT access token string

**Output:**
```javascript
{
  userId: "60f7b3b3e4b0c8d8e8e8e8e8",
  role: "student",
  universityId: "60f7b3b3e4b0c8d8e8e8e8e8"
}
```

**Security:**
- Verifies JWT signature with access secret
- Returns decoded payload for middleware to attach to req.user
- Stateless validation (no database lookup)

**Errors:**
- `INVALID_ACCESS_TOKEN` (401) - JWT signature invalid or expired

---

## Internal Helpers

### `generateTokenPair(user, deviceInfo, family?)`
**Purpose**: Generate JWT access + refresh token pair.

**Parameters:**
- `user` - User document from database
- `deviceInfo` - Optional device identifier
- `family` - Optional family ID (for rotation, reuse existing)

**Returns:**
```javascript
{
  accessToken: "eyJhbGc...",
  refreshToken: "eyJhbGc...",
  refreshTokenDoc: { tokenId, family, expiresAt, ... }
}
```

**Implementation:**
1. Generate access token (JWT with userId, role, universityId)
2. Generate refresh token (JWT with jti, userId, universityId)
3. Store refresh token in database with SHA-256 hash
4. Use provided family or create new UUID
5. Return token pair and database document

---

### Refresh token expiry

Refresh-token database expiry is derived from the signed JWT `exp` claim, so it always matches the token that was issued.

---

## Environment Variables

Required in `.env`:

```env
# JWT Configuration
JWT_ACCESS_SECRET=<random-string-min-32-chars>
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_SECRET=<different-random-string-min-32-chars>
JWT_REFRESH_EXPIRES_IN=7d
```

**Security Requirements:**
- Access and refresh secrets MUST be different
- Minimum 32 characters, random, high-entropy
- Never commit secrets to version control
- Rotate secrets periodically (requires re-login for all users)

---

## Error Codes

| Code | Status | Description |
|------|--------|-------------|
| `USER_ALREADY_EXISTS` | 400 | Email exists in this university |
| `INVALID_VERIFICATION_TOKEN` | 400 | Email verification token invalid/expired |
| `INVALID_RESET_TOKEN` | 400 | Password reset token invalid/expired |
| `INVALID_CREDENTIALS` | 401 | Email/password incorrect |
| `EMAIL_NOT_VERIFIED` | 401 | User must verify email before login |
| `INVALID_REFRESH_TOKEN` | 401 | Refresh token JWT invalid |
| `REFRESH_TOKEN_NOT_FOUND` | 401 | Refresh token not in database |
| `TOKEN_REUSE_DETECTED` | 401 | Old token reused, family revoked |
| `REFRESH_TOKEN_EXPIRED` | 401 | Refresh token expired |
| `TOKEN_USER_MISMATCH` | 401 | Token user/university mismatch |
| `INVALID_ACCESS_TOKEN` | 401 | Access token JWT invalid |
| `USER_NOT_FOUND` | 404 | User not found in this university |

---

## Usage Examples

### Complete Registration → Verification → Login Flow

```javascript
// 1. Register user
const { user, verificationToken } = await authService.register({
  email: 'fuad@ju.edu.et',
  password: 'SecurePass123!',
  fullName: 'Fuad S.',
  universityId: juUniversityId,
});
// Send verificationToken via email to user

// 2. User clicks email link with token
const verifiedUser = await authService.verifyEmail(verificationToken);
// User email now verified

// 3. User logs in
const { user, accessToken, refreshToken } = await authService.login({
  email: 'fuad@ju.edu.et',
  password: 'SecurePass123!',
  universityId: juUniversityId,
  deviceInfo: 'Chrome on Windows',
});
// Return accessToken in JSON, refreshToken in HttpOnly cookie
```

### Token Refresh Flow

```javascript
// Access token expired, client sends refresh token
const { accessToken, refreshToken: newRefreshToken } =
  await authService.refresh(oldRefreshToken);

// Return new tokens to client
// Old refresh token now revoked, new token active
```

### Password Reset Flow

```javascript
// 1. User requests password reset
const { user, resetToken } = await authService.forgotPassword({
  email: 'fuad@ju.edu.et',
  universityId: juUniversityId,
});
// Send resetToken via email to user

// 2. User clicks email link with token
const updatedUser = await authService.resetPassword({
  token: resetToken,
  newPassword: 'NewSecurePass123!',
});
// Password updated, all sessions revoked
```

---

## Testing

**Test File**: `auth.service.test.js`
**Coverage**: 20 tests, all passing

**Test Cases:**
1. ✅ Register creates user and returns verification token
2. ✅ Register throws error if email already exists
3. ✅ VerifyEmail marks email as verified with valid token
4. ✅ VerifyEmail throws error with invalid token
5. ✅ Login returns tokens with valid credentials
6. ✅ Login throws error if email not verified
7. ✅ Login throws error with invalid password
8. ✅ Refresh rotates token with valid refresh token
9. ✅ Refresh revokes family on token reuse
10. ✅ Logout revokes token
11. ✅ ForgotPassword generates reset token
12. ✅ ResetPassword updates password and revokes all tokens
13. ✅ VerifyAccessToken decodes valid token
20. ✅ Token rotation maintains same family

**Run Tests:**
```bash
bash backend/run-all-tests.sh
```

This sets `NODE_ENV=test` and an isolated test database. Running a suite file directly (for example `node backend/src/modules/auth/auth.service.test.js`) fails the test-database guard with the normal development configuration.

**Expected Output:**
```
✅ All 20 tests passed
Exit Code: 0
```

---

## Dependencies

**NPM Packages:**
- `jsonwebtoken@9.0.2` - JWT signing and verification
- `argon2@0.41.1` - Password hashing (via User model)
- `crypto` (Node.js built-in) - SHA-256 hashing, random token generation
- `mongoose@8.9.5` - Database models

**Internal Dependencies:**
- `User` model (password hashing, token methods)
- `RefreshToken` model (token storage, rotation, revocation)
- `env` config (JWT secrets, expiry times)
- `AppError` (standardized error handling)
- `HTTP_STATUS` constants

---

## Future Enhancements

**Planned Improvements:**
1. **Multi-factor Authentication (MFA)**
   - TOTP (Time-based One-Time Password)
   - SMS/Email OTP
   - Backup codes

2. **OAuth Integration**
   - Google Sign-In
   - Microsoft/Azure AD (for university SSO)
   - GitHub (for developer accounts)

3. **Session Management UI**
   - List all active sessions (refresh tokens)
   - Revoke individual sessions
   - See last activity per device

4. **Security Enhancements**
   - IP-based rate limiting
   - Suspicious activity detection
   - Automatic session revocation on password change
   - Token fingerprinting (device + IP)

5. **Admin Features**
   - Force logout all users
   - Revoke all tokens for specific user
   - Audit log for authentication events

---

## Coordination Points

**Team Dependencies:**
1. **Wezir.M (Academic/Request Module)**
   - University model integration (universityId validation)
   - University domain verification for email

2. **Sudeys.K (Frontend)**
   - Token storage in localStorage (access) + HttpOnly cookie (refresh)
   - Automatic token refresh on 401 errors
   - Login/logout UI flows

3. **Kalid.B (BuildLab Module)**
   - Shared auth middleware for protecting routes
   - University-scoped resource access

4. **Musab (AI Module)**
   - User context in AI prompts (role, university)
   - University-scoped AI usage limits

---

## Review Checklist

Before submitting for team review:

- [x] All 20 tests passing
- [x] No whitespace issues
- [x] JWT secrets configured
- [x] Token rotation working
- [x] Reuse detection working
- [x] University isolation enforced
- [x] Password hashing verified (Argon2id)
- [x] Email/password tokens hashed (SHA-256)
- [x] Error codes standardized
- [x] Documentation complete
- [ ] Code review by Obsa. (mentor)
- [ ] Code review by 1 teammate

---

**Last Updated**: 2025-01-03
**Version**: 1.0.0
**Status**: Ready for Team Review
