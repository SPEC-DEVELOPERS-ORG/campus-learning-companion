# Authentication API Contract
**Version**: 2.2 - FINAL INTEGRATION CHECK
**Last Updated**: Dec 23, 2026
**Backend Lead**: Fuad.S  
**Frontend Lead**: Sudeys.K  

## Implementation Status

✅ **FULLY IMPLEMENTED AND TESTED**
- All core HTTP endpoints operational
- Request validation (Zod schemas)
- JWT authentication middleware
- Role-based authorization (`student`, `moderator`, `admin`)
- Automated model, service, and HTTP integration tests covering auth lifecycle, cookies/CSRF, roles, public profiles, and MFA (run `bash backend/run-all-tests.sh`)

## Recent Changes (v2.2)

**Security Fixes**:
1. ✅ **User Enumeration Fix**: `POST /auth/forgot-password` returns generic success for non-existent emails.
2. ✅ **ID Field Standardization**: `GET /auth/me` and `PATCH /auth/profile` return `"id"` instead of `"_id"`.
3. ✅ **Refresh Transport**: Refresh tokens use HttpOnly cookies; JSON refresh tokens are no longer returned.
4. ✅ **CSRF Protection**: `POST /auth/refresh` and `POST /auth/logout` require `X-CSRF-Token` and an allowed origin.
5. ✅ **Admin MFA**: Admin login requires TOTP MFA enrollment/verification before access or refresh tokens are issued.
6. ✅ **Refresh Cookie Preservation**: Definitive 401 refresh failures clear the refresh cookie; transient/5xx failures preserve it.

## Current Implementation Limitations

⚠️ **KNOWN LIMITATIONS AND NOTES**:

1. **Email Delivery**: Email delivery uses Resend when configured. In test mode it uses the mock adapter.

2. **University Discovery and `universityId`**: Registration and login still require an explicit `universityId`. Use `POST /auth/check-email` to obtain eligible universities for an email address. Discovery returns active exact `emailDomain` matches first, followed by other active universities that explicitly opt into `settings.allowPersonalEmails=true` (default `false`). Clients should not treat discovery as the only valid source of `universityId`; users must be able to choose another university whose policy accepts their address when their account is held there. Registration, email verification, and login validate the selected university's `isEmailAllowed()` policy (`allowPersonalEmails=true` accepts any email; `false` requires an exact `emailDomain` match).

3. **Rate Limiting**: Rate limiting is enforced with express-rate-limit on authentication and sensitive endpoints.

4. **HttpOnly Cookies**: Refresh tokens are transported in HttpOnly cookies. Access tokens remain in JSON and should be kept in memory. CSRF protection (double-submit cookie + origin check) is required for cookie-authenticated state-changing requests (`/auth/refresh`, `/auth/logout`).

---

## Base URL
- **Development**: `http://localhost:5000/api/v1`
- **Production**: Configure via `PORT` environment variable (default: 5000)

## CORS and Credentials

**CORS Configuration** (backend):
```javascript
{
  origin: [
    process.env.CLIENT_URL || 'http://localhost:5173',
    process.env.DASHBOARD_URL || 'http://localhost:5174'
  ],
  credentials: true
}
```

**CORS and credentials**:
- Backend allows `CLIENT_URL` (default `http://localhost:5173`) and `DASHBOARD_URL` (default `http://localhost:5174`) with `credentials: true`.
- Send `credentials: 'include'` (fetch) or `withCredentials: true` (Axios) on login, MFA completion, CSRF-token retrieval, refresh, and logout so cookies are stored and sent.
- Refresh/logout also require `X-CSRF-Token` and an allowed `Origin` or `Referer` (see CSRF section).
- Access tokens are returned in JSON; keep them in memory only.

---

## Response Format

**Success Response**:
```json
{
  "success": true,
  "data": {
    // Endpoint-specific data
  }
}
```

**Error Response**:
```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable error message"
  }
}
```

**Important**: HTTP status code is ONLY in `response.status`, NOT in the error body.

---

## User Object Format

⚠️ **KNOWN INCONSISTENCY**: Different endpoints return different user object formats.

**Format A** (register, login, verify-email, reset-password):
```json
{
  "id": "507f1f77bcf86cd799439011",
  "email": "student@ju2.edu.et",
  "fullName": "Ahmed Ibrahim",
  "role": "student",
  "universityId": "507f1f77bcf86cd799439011",
  "emailVerified": true
}
```
- Uses `"id"` field (lowercase string)
- Minimal fields

**Format B** (GET /auth/me, PATCH /auth/profile):
```json
{
  "id": "507f1f77bcf86cd799439011",
  "fullName": "Ahmed Ibrahim",
  "email": "student@ju2.edu.et",
  "role": "student",
  "universityId": "507f1f77bcf86cd799439011",
  "emailVerified": true,
  "profileVisibility": true,
  "mfaEnabled": false,
  "createdAt": "2024-12-01T10:00:00.000Z",
  "updatedAt": "2024-12-15T14:30:00.000Z"
}
```
- Uses `"id"` field (consistent with Format A)
- Includes timestamps, profileVisibility, and mfaEnabled

**Frontend Note**: All user objects now consistently use `"id"` field (changed from `"_id"` to standardize API responses).

---

## Password Validation Rules

All password fields (registration, reset) must satisfy:
- **Minimum 8 characters**
- **At least one uppercase letter** [A-Z]
- **At least one lowercase letter** [a-z]
- **At least one number** [0-9]
- **At least one special character** (not alphanumeric)

Example valid password: `SecurePass123!`

---

## Authentication Endpoints

### 0. POST `/auth/check-email`

Discover active universities eligible for an email address before registration/login.

**HTTP Method**: POST
**Route**: `/api/v1/auth/check-email`
**Authentication**: None (public)

**Request Headers**:
```
Content-Type: application/json
```

**Request Body**:
```json
{
  "email": "student@ju.edu.et"
}
```

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "universities": [
      {
        "id": "674a8f9e1234567890abcdef",
        "name": "Jimma University",
        "shortName": "JU",
        "logo": "https://example.com/ju-logo.png"
      }
    ]
  }
}
```

**Semantics**:
- Response depends only on active university domain policy, never on whether an account exists.
- Active universities with an exact matching `emailDomain` are returned first.
- All other active universities with `settings.allowPersonalEmails=true` are also returned (deduplicated). `allowPersonalEmails` defaults to `false` and must be explicitly opted into.
- Exact domain matches are admitted regardless of `allowPersonalEmails` (registration's `isEmailAllowed()` accepts an exact `emailDomain` match even when `allowPersonalEmails=false`); `allowPersonalEmails=true` additionally admits any email address.
- Each eligible university returns `id`, `name`, `shortName` (if set), and `logo` (if set).
- `id` is the value to pass as `universityId` to `/auth/register` and `/auth/login`.
- Error: `400 VALIDATION_ERROR` for an invalid email.

---

### 1. POST `/auth/register`

Register a new user account.

**HTTP Method**: POST  
**Route**: `/api/v1/auth/register`  
**Authentication**: None (public)  

**Request Headers**:
```
Content-Type: application/json
```

**Request Body**:
```json
{
  "email": "student@ju2.edu.et",
  "password": "SecurePass123!",
  "fullName": "Ahmed Ibrahim",
  "universityId": "674a8f9e1234567890abcdef"
}
```

**Required Fields**:
- `email` - Valid email format, will be lowercase
- `password` - Must meet password validation rules
- `fullName` - 2-100 characters
- `universityId` - Valid 24-character hex ObjectId

**Success Response** (201 Created):
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "674a8f9e1234567890abcdef",
      "email": "student@ju2.edu.et",
      "fullName": "Ahmed Ibrahim",
      "role": "student",
      "universityId": "674a8f9e1234567890abcdef",
      "emailVerified": false
    },
    "emailSent": true,
    "message": "Registration successful. Please check your email to verify your account."
  }
}
```

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 400 | `VALIDATION_ERROR` | Invalid email, weak password, missing fields, invalid universityId format |
| 400 | `USER_ALREADY_EXISTS` | Email already registered in this university |

**Example Error**:
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "body.password: Password must contain at least one uppercase letter"
  }
}
```

**Limitations**:
- Verification email delivery requires Resend configuration; tests use the mock adapter.
- If delivery fails, `emailSent` is `false` and the response asks the user to request a new verification email; the account still exists.
- ⚠️ `universityId` is required; obtain eligible IDs from `POST /auth/check-email`.
- The backend does not select or rewrite `universityId` from the email domain during registration.

---

### 2. POST `/auth/verify-email`

Verify user email with token from email link.

**HTTP Method**: POST  
**Route**: `/api/v1/auth/verify-email`  
**Authentication**: None (public)  

**Request Headers**:
```
Content-Type: application/json
```

**Request Body**:
```json
{
  "token": "a3c5e9f2b8d4c6e8f0a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e4f6a8b0c2d4e6",
  "password": "SecurePass123!"
}
```

**Required Fields**:
- `token` - 64-character hex string from verification email
- `password` - New password meeting password validation rules; this is set when the mailbox owner redeems the link and replaces any password supplied during registration

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "674a8f9e1234567890abcdef",
      "email": "student@ju2.edu.et",
      "fullName": "Ahmed Ibrahim",
      "role": "student",
      "universityId": "674a8f9e1234567890abcdef",
      "emailVerified": true
    },
    "message": "Email verified successfully. You can now log in."
  }
}
```

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 400 | `VALIDATION_ERROR` | Token/password missing, password weak, or invalid format |
| 400 | `INVALID_VERIFICATION_TOKEN` | Token invalid, expired, or already used |

**Notes**:
- Token valid for 24 hours after registration
- Token is single-use (deleted after verification)
- Redemption sets the password chosen by the mailbox owner; the registration submitter's password is not activated
- The university admission policy is re-checked at verification
- After verification, user can login with the password set during verification

**Limitations**:
- In tests, capture `verificationToken` from the service return value; the database stores only its hash.

---

### 3. POST `/auth/login`

Authenticate user and issue access + refresh tokens.

**HTTP Method**: POST  
**Route**: `/api/v1/auth/login`  
**Authentication**: None (public)  

**Request Headers**:
```
Content-Type: application/json
```

**Request Body**:
```json
{
  "email": "student@ju2.edu.et",
  "password": "SecurePass123!",
  "universityId": "674a8f9e1234567890abcdef",
  "deviceInfo": "Chrome 120 on macOS"
}
```

**Required Fields**:
- `email` - User email
- `password` - User password
- `universityId` - University ObjectId (for isolation)

**Optional Fields**:
- `deviceInfo` - Device/browser identifier (for token tracking)

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "674a8f9e1234567890abcdef",
      "email": "student@ju2.edu.et",
      "fullName": "Ahmed Ibrahim",
      "role": "student",
      "universityId": "674a8f9e1234567890abcdef",
      "emailVerified": true
    },
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshTokenExpiresAt": "2024-12-25T10:30:00.000Z",
    "csrfToken": "csrf-token-value"
  }
}
```

**Token Details**:
- **accessToken**: JWT, 15-minute lifetime, includes `userId`, `role`, `universityId` plus token-version, family, and MFA claims used for immediate revocation
- **refreshToken**: JWT, 7-day lifetime, delivered as an HttpOnly cookie and stored hashed in the database with rotation support
- **refreshTokenExpiresAt**: ISO 8601 timestamp
- **csrfToken**: CSRF token returned in JSON and set in the readable `csrfToken` cookie

**Admin MFA**:
- For `role: "admin"`, `/auth/login` does not issue tokens.
- It returns `200` with `{ user, mfaRequired, mfaEnrollmentRequired, mfaToken }`.
- Complete enrollment via `/auth/mfa/enroll` and `/auth/mfa/enroll/verify`, or login via `/auth/mfa/verify`; those endpoints set the refresh cookie and return `csrfToken`.

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 400 | `VALIDATION_ERROR` | Missing or invalid fields |
| 401 | `INVALID_CREDENTIALS` | Wrong email or password |
| 401 | `EMAIL_NOT_VERIFIED` | Email verification required before login |

**Security**:
- Password verified with Argon2id
- Email verification enforced
- Refresh token rotation enabled
- Token family tracking for reuse detection

**Limitations**:
- ⚠️ `universityId` required; use `POST /auth/check-email` to discover eligible universities

---

### 4. POST `/auth/refresh`

Rotate refresh token and issue new access token.

**HTTP Method**: POST
**Route**: `/api/v1/auth/refresh`
**Authentication**: None (requires valid HttpOnly `refreshToken` cookie plus CSRF)

**Request Headers**:
```
Origin: http://localhost:5173        (or Referer; required outside test env)
X-CSRF-Token: <csrfToken>
Cookie: refreshToken=<cookie>; csrfToken=<cookie>
```

**Request Body**: None. The refresh token is read from the HttpOnly `refreshToken` cookie.

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshTokenExpiresAt": "2024-12-25T10:30:00.000Z",
    "csrfToken": "csrf-token-value"
  }
}
```
Success sets a newly rotated `refreshToken` cookie and returns the existing valid CSRF token (or issues one if missing/invalid).

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 401 | `MISSING_REFRESH_TOKEN` | No `refreshToken` cookie was sent |
| 401 | `INVALID_REFRESH_TOKEN` | Token malformed, bad signature, or expired JWT |
| 401 | `REFRESH_TOKEN_NOT_FOUND` | Token not found in database |
| 401 | `REFRESH_TOKEN_EXPIRED` | Stored token is expired |
| 401 | `TOKEN_REUSE_DETECTED` | Token already used - all tokens in family revoked |
| 401 | `TOKEN_USER_MISMATCH` | Token user does not match payload |
| 401 | `TOKEN_REVOKED` | Session invalidated (password change/reset, version mismatch) |
| 401 | `USER_NOT_FOUND` | Account no longer exists |
| 401 | `MFA_ENROLLMENT_REQUIRED` / `MFA_REQUIRED` | Admin account requires MFA |
| 403 | `CSRF_TOKEN_MISSING` / `CSRF_TOKEN_INVALID` / `CSRF_ORIGIN_REQUIRED` / `CSRF_ORIGIN_INVALID` | CSRF or origin check failed |
| 500 | `INTERNAL_ERROR` | Unexpected server/infrastructure failure (generic message) |

**Refresh Cookie Behavior**:
| Refresh result | Cookie behavior |
|---|---|
| Successful refresh | Set rotated `refreshToken` cookie |
| Invalid, expired, revoked, not found, or reused token (definitive 401) | Clear `refreshToken` cookie |
| Transient database/infrastructure or unexpected 5xx failure | Preserve existing `refreshToken` cookie |

**Security Behavior**:
- Old refresh token is atomically claimed/revoked after successful refresh
- New refresh token issued in the same "family" (UUID)
- **Reuse detection**: If a revoked token is used again, entire family is revoked
- Access token carries `familyId` and `tokenVersion`; family revocation or token-version change invalidates it immediately
- Implements sliding window expiry (new token = fresh 7 days)
- If a 5xx occurs after the old token was claimed, the preserved cookie may be treated as reuse on a later retry and force re-login (fails closed)

**Usage**:
- Call before access token expires (recommend ~13-minute mark)
- The rotated refresh token is returned only as an updated HttpOnly cookie
- If `TOKEN_REUSE_DETECTED` or another definitive 401 occurs, force user to re-login
- On a 5xx, avoid clearing the user's session immediately; retry or surface a temporary error

---

### 5. POST `/auth/logout`

Revoke the current device session (refresh-token family) and clear auth cookies.

**HTTP Method**: POST
**Route**: `/api/v1/auth/logout`
**Authentication**: None (requires CSRF; uses HttpOnly `refreshToken` cookie when present)

**Request Headers**:
```
Origin: http://localhost:5173        (or Referer; required outside test env)
X-CSRF-Token: <csrfToken>
Cookie: refreshToken=<cookie>; csrfToken=<cookie>
```

**Request Body**: None.

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "message": "Logged out successfully"
  }
}
```

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 403 | `CSRF_TOKEN_MISSING` / `CSRF_TOKEN_INVALID` / `CSRF_ORIGIN_REQUIRED` / `CSRF_ORIGIN_INVALID` | CSRF or origin check failed before controller |
| 500 | `INTERNAL_ERROR` | Unexpected server failure; cookies are preserved so the client can retry server-side revocation |

**Behavior**:
- When a valid refresh token cookie is present, revokes the entire token family for that device session.
- Missing, invalid, expired, or unknown refresh tokens still return `200` ("Logged out successfully") and clear cookies.
- Clears both `refreshToken` (HttpOnly) and `csrfToken` cookies after successful logout, no cookie, or a definitive 401 token rejection. Transient/5xx failures preserve cookies so logout can be retried.
- If family revocation fails before committing, the session may remain usable until revoked or it expires; retrying logout with the preserved cookie completes revocation.
- Revoking the family also invalidates access tokens carrying that `familyId` on their next authenticated request (`TOKEN_REVOKED`).
- Other devices use separate families and remain logged in.
- After a successful logout (or a definitive failure such as a 401 token rejection), the frontend should clear in-memory access/CSRF tokens and redirect to login.
- On a failed logout (e.g. a transient 5xx where the backend preserved the refresh cookie), show the error and allow retry; do not redirect or clear auth state before a definitive outcome.

---

### 6. POST `/auth/forgot-password`

Request password reset token.

**HTTP Method**: POST  
**Route**: `/api/v1/auth/forgot-password`  
**Authentication**: None (public)  

**Request Headers**:
```
Content-Type: application/json
```

**Request Body**:
```json
{
  "email": "student@ju2.edu.et",
  "universityId": "674a8f9e1234567890abcdef"
}
```

**Required Fields**:
- `email` - User email
- `universityId` - University ObjectId

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "message": "If an account with that email exists, password reset instructions have been sent."
  }
}
```

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 400 | `VALIDATION_ERROR` | Missing or invalid fields |

**Security**:
- Always returns success (does not leak user existence)
- Reset token valid for 15 minutes
- Token stored as SHA-256 hash in database

**Limitations**:
- Reset email delivery uses Resend when configured; in tests capture `resetToken` from the service return value.
- `universityId` is required by the endpoint.

---

### 7. POST `/auth/reset-password`

Reset password with token from email link.

**HTTP Method**: POST  
**Route**: `/api/v1/auth/reset-password`  
**Authentication**: None (public)  

**Request Headers**:
```
Content-Type: application/json
```

**Request Body**:
```json
{
  "token": "a3c5e9f2b8d4c6e8f0a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e4f6a8b0c2d4e6",
  "newPassword": "NewSecurePass456!"
}
```

**Required Fields**:
- `token` - 64-character hex string from reset email
- `newPassword` - Must meet password validation rules

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "674a8f9e1234567890abcdef",
      "email": "student@ju2.edu.et",
      "fullName": "Ahmed Ibrahim",
      "role": "student",
      "universityId": "674a8f9e1234567890abcdef"
    },
    "message": "Password reset successful. Please log in with your new password."
  }
}
```

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 400 | `VALIDATION_ERROR` | Token missing, password weak, or invalid format |
| 400 | `INVALID_RESET_TOKEN` | Token invalid, expired, or already used |

**Security Behavior**:
- **All refresh tokens for this user are revoked** (all devices logged out)
- `tokenVersion` is incremented, so existing access tokens are rejected on their next request (`TOKEN_REVOKED`)
- User must re-login on all devices with new password
- Token is single-use (cleared after reset)
- Password hashed with Argon2id
- `refreshToken` and `csrfToken` cookies are cleared on success

**Notes**:
- Token valid for 15 minutes
- After reset, redirect user to login page

---

### 8. GET `/auth/me`

Get current authenticated user profile.

**HTTP Method**: GET  
**Route**: `/api/v1/auth/me`  
**Authentication**: Required (Bearer token)  

**Request Headers**:
```
Authorization: Bearer <accessToken>
Content-Type: application/json
```

**Request Body**: None

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "674a8f9e1234567890abcdef",
      "fullName": "Ahmed Ibrahim",
      "email": "student@ju2.edu.et",
      "role": "student",
      "universityId": "674a8f9e1234567890abcdef",
      "emailVerified": true,
      "profileVisibility": true,
      "mfaEnabled": false,
      "createdAt": "2024-12-01T10:00:00.000Z",
      "updatedAt": "2024-12-15T14:30:00.000Z"
    }
  }
}
```

**User Object Fields** (Format B):
- `id` - User ID
- `fullName` - User's full name
- `email` - User's email
- `role` - User role: `"student"`, `"moderator"`, or `"admin"`
- `universityId` - University ObjectId
- `emailVerified` - Boolean: true if email verified
- `profileVisibility` - Boolean: true = visible to others, false = hidden
- `mfaEnabled` - Boolean: whether MFA is enabled
- `createdAt` - Account creation timestamp (ISO 8601)
- `updatedAt` - Last update timestamp (ISO 8601)

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 401 | `MISSING_ACCESS_TOKEN` | No Authorization header or invalid format |
| 401 | `INVALID_ACCESS_TOKEN` | Token malformed, signature invalid, or expired |
| 401 | `TOKEN_REVOKED` | Session invalidated (password change/reset, family revoked, version mismatch) |
| 401 | `EMAIL_NOT_VERIFIED` | Email verification required |
| 401 | `MFA_ENROLLMENT_REQUIRED` / `MFA_REQUIRED` | Admin MFA required |
| 404 | `USER_NOT_FOUND` | User no longer exists (account deleted) |

**Usage**:
- Call on app load to verify authentication
- Use to display current user info
- Returns full profile from token's `userId`

**Token Lifetime**:
- Access token expires in 15 minutes
- Call `/auth/refresh` before expiry to get new token

---

### 9. PATCH `/auth/profile`

Update current authenticated user profile.

**HTTP Method**: PATCH  
**Route**: `/api/v1/auth/profile`  
**Authentication**: Required (Bearer token)  

**Request Headers**:
```
Authorization: Bearer <accessToken>
Content-Type: application/json
```

**Request Body** (all fields optional, at least one required):
```json
{
  "fullName": "Ahmed Mohamed Ibrahim",
  "profileVisibility": false
}
```

**Allowed Fields**:
- `fullName` - String, 2-100 characters (optional)
- `profileVisibility` - Boolean: true or false (optional)

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "674a8f9e1234567890abcdef",
      "fullName": "Ahmed Mohamed Ibrahim",
      "email": "student@ju2.edu.et",
      "role": "student",
      "universityId": "674a8f9e1234567890abcdef",
      "emailVerified": true,
      "profileVisibility": false,
      "createdAt": "2024-12-01T10:00:00.000Z",
      "updatedAt": "2024-12-15T15:00:00.000Z"
    }
  }
}
```

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 400 | `VALIDATION_ERROR` | No fields provided, invalid fullName length, or invalid profileVisibility type |
| 401 | `MISSING_ACCESS_TOKEN` | No Authorization header |
| 401 | `INVALID_ACCESS_TOKEN` | Token invalid or expired |
| 404 | `USER_NOT_FOUND` | User no longer exists |

**Immutable Fields** (cannot be changed via this endpoint):
- `email` - Email changes are not currently supported
- `password` - Use password reset or change-password flow
- `role` - Admin-only operation
- `universityId` - Immutable
- `emailVerified` - Immutable

**Notes**:
- Only the authenticated user can update their own profile
- `updatedAt` timestamp updated automatically

---

### 10. GET `/auth/users/:id/profile`

Get a user's public profile. The authenticated user's own profile is served by `GET /auth/me`.

**HTTP Method**: GET
**Route**: `/api/v1/auth/users/:id/profile`
**Authentication**: Required (Bearer token)

**Path Parameter**:
- `id` - User ObjectId (24-character hex string); validated as an ObjectId

**Success Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "profile": {
      "id": "674a8f9e1234567890abcdef",
      "fullName": "Ahmed Ibrahim",
      "role": "student",
      "universityId": "674a8f9e1234567890abcdef",
      "profileVisibility": true,
      "createdAt": "2024-12-01T10:00:00.000Z"
    }
  }
}
```

**Authorization and Privacy**:
- Requires a valid Bearer access token.
- Target user must belong to the requesting user's university; cross-university requests return `404 USER_NOT_FOUND`.
- Target user must have `profileVisibility: true`; private profiles return `404 USER_NOT_FOUND`.
- Never exposes `email`, password, tokens, or MFA fields.

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 400 | `VALIDATION_ERROR` | `:id` is not a valid ObjectId |
| 401 | `MISSING_ACCESS_TOKEN` / `INVALID_ACCESS_TOKEN` / `TOKEN_REVOKED` | Missing or invalid Bearer token |
| 404 | `USER_NOT_FOUND` | User not found, different university, or profile is private |

---

## Additional Authentication Endpoints

| Method | Path | Auth | Request body | Success data |
|---|---|---|---|---|
| POST | `/auth/check-email` | none | `{ email }` | `{ universities: [{ id, name, shortName?, logo? }] }` |
| GET | `/auth/users/:id/profile` | Bearer | none | `{ profile }` |
| POST | `/auth/change-password` | Bearer | `{ currentPassword, newPassword }` | `{ message }`; revokes sessions and clears cookies |
| POST | `/auth/account-deletion-request` | Bearer | `{ confirmation: "DELETE_MY_ACCOUNT", reason? }` | `201 { request, message }` |
| GET | `/auth/account-deletion-request` | Bearer | none | `{ request }` or `{ request: null }` |
| DELETE | `/auth/account-deletion-request` | Bearer | none | `{ request, message }` |
| GET | `/auth/csrf-token` | none | none | `{ csrfToken }` plus readable CSRF cookie |
| POST | `/auth/mfa/enroll` | MFA temp token | `{ mfaToken }` | `{ secret, otpauthUrl }` |
| POST | `/auth/mfa/enroll/verify` | MFA temp token | `{ mfaToken, code, deviceInfo? }` | `{ user, accessToken, refreshTokenExpiresAt, csrfToken, recoveryCodes }` |
| POST | `/auth/mfa/verify` | MFA temp token | `{ mfaToken, code? , recoveryCode?, deviceInfo? }` | `{ user, accessToken, refreshTokenExpiresAt, csrfToken }` |
| GET | `/auth/mfa/status` | Bearer | none | `{ enabled, recoveryCodesRemaining }` |
| POST | `/auth/mfa/disable` | Bearer or MFA temp token | `{ password, code? , recoveryCode? , mfaToken? }` | `{ message }` |
| POST | `/auth/mfa/recovery-codes/regenerate` | Bearer | `{ password, code }` | `{ recoveryCodes }` |

`code` is required for recovery-code regeneration and must be a current TOTP code; recovery codes cannot authorize regeneration. `code` or `recoveryCode` is required for MFA verification and disable. Recovery codes are returned once and are stored only as hashes. An administrator relying only on recovery codes can disable MFA and re-enroll rather than replace the set.

`POST /auth/mfa/disable` accepts either a Bearer session or a login-issued MFA temp token (`mfaToken` in the body, no Bearer required). When using the temp token, omit the `Authorization` header even if an older access token remains in memory (for example, `skipAuth: true` in the API client below); otherwise the optional auth middleware will try that Bearer token first. The temp-token path validates token version, active university, verified email, Admin role, active MFA, and password before consuming a TOTP step or recovery code. Disabling increments `tokenVersion` and revokes all sessions, which also invalidates the temp token.

Cookie attributes:
- `refreshToken`: `HttpOnly`; `Path=/api/v1/auth`; `SameSite=Lax` in development and `SameSite=None; Secure` in production; expiry follows the refresh token.
- `csrfToken`: readable (not `HttpOnly`); same `Path=/api/v1/auth`, `SameSite`, and `Secure` rules; session cookie (no `Max-Age`).

---

## CSRF Contract

### Bootstrap
- `GET /api/v1/auth/csrf-token` requires no authentication and returns `{ success: true, data: { csrfToken } }`.
- The same token is set in the readable `csrfToken` cookie. The endpoint reuses an existing valid cookie token or generates a new one.
- Because the cookie path is `/api/v1/auth`, frontend pages should use the JSON response (or the `csrfToken` returned by login/MFA/refresh) rather than relying on `document.cookie`.
- `POST /auth/login` and successful MFA completion rotate and return a new `csrfToken`; successful refresh returns the current valid token (or creates one if missing).

### Enforcement
- `POST /auth/refresh` and `POST /auth/logout` run CSRF protection.
- Both require the `csrfToken` cookie and a matching `X-CSRF-Token` header (HMAC-validated double-submit token).
- Both require an allowed `Origin` or `Referer` (`CLIENT_URL` or `DASHBOARD_URL`). A malformed `Referer` with no `Origin` yields no parsed origin: outside test mode this returns `403 CSRF_ORIGIN_REQUIRED`, while in `NODE_ENV=test` the origin check passes; a present disallowed origin is always rejected.
- Missing CSRF data returns `403 CSRF_TOKEN_MISSING`; mismatch/invalid token returns `403 CSRF_TOKEN_INVALID`; missing `Origin` and missing or malformed `Referer` outside test mode returns `403 CSRF_ORIGIN_REQUIRED`; disallowed origin returns `403 CSRF_ORIGIN_INVALID` (or `CORS_ORIGIN_NOT_ALLOWED` at CORS layer).
- CSRF failures occur before controller logic and do not clear the refresh cookie.

---

## Roles and Authorization

Canonical roles (`ROLES`): `student`, `moderator`, `admin`.

- `requireRole` implements the approved hierarchy (DEC-02/03/16): `admin` inherits `moderator` permissions; `moderator` does **not** inherit `admin` permissions; `student` has no elevated permissions.
- Missing/incomplete auth context fails closed with `401 UNAUTHENTICATED`; unauthorized role fails with `403 FORBIDDEN`.
- Authentication/Profile endpoints in this contract require authentication only (no role restriction), except Admin-only MFA management rules and registration always assigning `student`.
- Academic Structure mutation routes (`POST`/`PATCH`/`DELETE` universities, departments, courses, curriculum, terms) are enforced with `requireRole('admin')` on the backend; `POST /api/v1/universities` is deferred and returns `403 FORBIDDEN`.
- Request fulfillment (`POST /api/v1/requests/:id/fulfill`) is enforced with `requireRole('moderator', 'admin')`.
- Other Request Center operations require authentication and university scope; university scope is derived from the verified access token, never from client input.

---

## Error Code Reference

**400 Bad Request**:
- `VALIDATION_ERROR` - Invalid request body, missing fields, or format errors
- `USER_ALREADY_EXISTS` - Email already registered in university
- `EMAIL_NOT_ALLOWED` - Email not permitted by the selected university's policy
- `UNIVERSITY_NOT_FOUND` - University missing or inactive
- `INVALID_VERIFICATION_TOKEN` - Email verification token invalid/expired
- `INVALID_RESET_TOKEN` - Password reset token invalid/expired
- `INVALID_CURRENT_PASSWORD` - Current password is incorrect
- `NEW_PASSWORD_SAME_AS_CURRENT` - New password matches the current password
- `ACCOUNT_DELETION_NOT_PENDING` - No pending account deletion request exists

**401 Unauthorized**:
- `INVALID_CREDENTIALS` - Wrong email or password
- `EMAIL_NOT_VERIFIED` - Email verification required before login
- `MISSING_ACCESS_TOKEN` - No Authorization header
- `INVALID_ACCESS_TOKEN` - Access token malformed, invalid signature, or expired
- `INVALID_REFRESH_TOKEN` - Refresh token malformed or invalid
- `REFRESH_TOKEN_NOT_FOUND` - Refresh token not in database
- `REFRESH_TOKEN_EXPIRED` - Refresh token expired
- `TOKEN_REUSE_DETECTED` - Refresh token already used - ALL family tokens revoked
- `TOKEN_USER_MISMATCH` - Token user mismatch
- `AUTHENTICATION_REQUIRED` - Authentication required (middleware)
- `AUTHENTICATION_FAILED` - Authentication failed (unexpected error)
- `MISSING_REFRESH_TOKEN` - Refresh cookie is missing
- `TOKEN_REVOKED` - Session has been invalidated
- `MFA_REQUIRED` - Admin MFA verification is required
- `MFA_ENROLLMENT_REQUIRED` - Admin MFA enrollment is required
- `INVALID_MFA_TOKEN` - MFA challenge token is invalid or expired
- `INVALID_MFA_CODE` - MFA code or recovery code is invalid
- `MFA_CODE_REPLAYED` - MFA code has already been used

**403 Forbidden**:
- `FORBIDDEN` - Insufficient permissions (role-based)
- `CSRF_TOKEN_MISSING` - CSRF token or cookie is missing
- `CSRF_TOKEN_INVALID` - CSRF token is invalid
- `CSRF_ORIGIN_REQUIRED` - Missing `Origin` and missing or malformed `Referer` outside test mode
- `CSRF_ORIGIN_INVALID` - Origin/Referer is not allowed
- `CORS_ORIGIN_NOT_ALLOWED` - CORS origin is not allowed

**404 Not Found**:
- `USER_NOT_FOUND` - User does not exist

**409 Conflict**:
- `ACCOUNT_DELETION_ALREADY_PENDING` - Another account deletion request is pending
- `PASSWORD_CHANGE_CONFLICT` - Concurrent password change detected

**500 Internal Server Error**:
- `INTERNAL_ERROR` - Unexpected server failure; message is generic for unexpected errors

---

## Frontend Integration Checklist

### Setup

- [ ] Configure base URL: `http://localhost:5000/api/v1` (development)
- [ ] Set `credentials: 'include'` (or `withCredentials: true`) for login, MFA completion, csrf-token retrieval, refresh, and logout
- [ ] Handle CORS by ensuring frontend origin is in backend's allowed origins

### Token Management

- [ ] Store access token in memory (React state/context, NOT localStorage)
- [ ] Never store the refresh token in JavaScript storage; it is an HttpOnly cookie
- [ ] Obtain the CSRF token from `GET /auth/csrf-token` (JSON) or from login/MFA/refresh responses; send `X-CSRF-Token` on refresh/logout
- [ ] Implement single-flight automatic token refresh:
  - Call `/auth/refresh` before the access token expires
  - Update the in-memory access token and CSRF token from the response
  - Coordinate refresh across browser tabs with `BroadcastChannel` or `navigator.locks`, not only an in-memory promise
  - If refresh or logout returns `CSRF_TOKEN_INVALID` or `CSRF_TOKEN_MISSING`, fetch a fresh token from `GET /auth/csrf-token` and retry once
- [ ] Clear auth state on logout
- [ ] On definitive refresh 401 codes (`INVALID_REFRESH_TOKEN`, `TOKEN_REUSE_DETECTED`, `TOKEN_REVOKED`, `USER_NOT_FOUND`, etc.), force re-login and clear state
- [ ] On refresh 5xx or `503 AUTH_SERVICE_UNAVAILABLE` from protected routes, do not assume the session is invalid and do not force refresh; the backend preserves the refresh cookie
- [ ] On authentication failures (`TOKEN_REVOKED`, `TOKEN_REUSE_DETECTED`, `EMAIL_NOT_VERIFIED`, or `USER_NOT_FOUND` from a session endpoint such as `/auth/me`), force re-login and clear state
- [ ] Treat `USER_NOT_FOUND` from a public-profile request (`GET /auth/users/:id/profile`) as a profile-not-found error; do not clear the requester's valid session
- [ ] Treat `AUTH_SERVICE_UNAVAILABLE` from protected routes as a temporary service error (not a credential failure); show a retry state and keep the session
- [ ] After password change/reset, any session created with the new password must survive cleanup; only older credential generations are revoked

### API Client Setup

```javascript
// Axios interceptor example
// Use paths relative to the configured base URL (`http://localhost:5000/api/v1`).
const api = axios.create({
  baseURL: 'http://localhost:5000/api/v1',
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const accessToken = getAccessToken(); // from context/state
  if (accessToken && !config.skipAuth) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

// MFA temp-token requests skip the Bearer header (for example, when an older
// access token is still held in memory while MFA is being disabled).
async function disableMfa({ mfaToken, password, recoveryCode }) {
  const response = await api.post(
    '/auth/mfa/disable',
    { mfaToken, password, recoveryCode },
    { skipAuth: true }
  );

  clearTokens();
  clearAuthState();
  redirectToLogin();
  return response;
}

const CSRF_RETRY_CODES = new Set(['CSRF_TOKEN_INVALID', 'CSRF_TOKEN_MISSING']);

async function fetchCsrfToken() {
  const csrfRes = await api.get('/auth/csrf-token', { withCredentials: true });
  const csrfToken = csrfRes.data.data.csrfToken;
  setCsrfToken(csrfToken);
  return csrfToken;
}

// Use for CSRF-protected cookie requests (`/auth/refresh`, `/auth/logout`).
// On a CSRF error, fetch a fresh token and retry once only.
async function postWithCsrfRetry(url, body = {}, config = {}) {
  const send = (csrfToken) =>
    api.post(url, body, {
      ...config,
      withCredentials: true,
      headers: { ...(config.headers || {}), 'X-CSRF-Token': csrfToken },
    });

  let csrfToken = getCsrfToken();
  if (!csrfToken) {
    csrfToken = await fetchCsrfToken();
  }

  try {
    return await send(csrfToken);
  } catch (error) {
    if (!CSRF_RETRY_CODES.has(error.response?.data?.error?.code)) {
      throw error;
    }
    const freshCsrfToken = await fetchCsrfToken();
    return send(freshCsrfToken);
  }
}

let refreshPromise = null;

function refreshSession() {
  if (!refreshPromise) {
    const performRefresh = async () => {
      // getCsrfToken() returns the in-memory token from login/MFA/refresh responses.
      // Do not read the csrfToken cookie via document.cookie: its path is /api/v1/auth,
      // so frontend pages at `/` cannot access it.
      const { data } = await postWithCsrfRetry('/auth/refresh');

      setAccessToken(data.data.accessToken);
      setCsrfToken(data.data.csrfToken);
      return data.data;
    };

    const runRefresh = () => {
      // Coordinate across tabs sharing the HttpOnly refresh cookie.
      if (!navigator.locks) {
        return performRefresh();
      }
      return navigator.locks.request('nexora-auth-refresh', performRefresh);
    };

    refreshPromise = Promise.resolve()
      .then(runRefresh)
      .finally(() => {
        refreshPromise = null;
      });
  }

  return refreshPromise;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (
      error.response?.status === 401 &&
      error.response?.data?.error?.code === 'INVALID_ACCESS_TOKEN' &&
      !originalRequest._retry
    ) {
      originalRequest._retry = true;

      try {
        const refreshed = await refreshSession();
        originalRequest.headers.Authorization = `Bearer ${refreshed.accessToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        if (refreshError.response?.status === 401) {
          // Definitive auth failure: redirect to login
          clearTokens();
          redirectToLogin();
        }
        return Promise.reject(refreshError);
      }
    }

    if (error.response?.status === 503 && error.response?.data?.error?.code === 'AUTH_SERVICE_UNAVAILABLE') {
      // Temporary auth backend failure: keep the current session and surface a retry state.
      return Promise.reject(error);
    }

    return Promise.reject(error);
  }
);
```

### User Object Normalization

```javascript
// Normalize user object from different endpoints
function normalizeUser(user) {
  return {
    id: user.id || user._id,  // Handle inconsistency
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    universityId: user.universityId,
    emailVerified: user.emailVerified,
    profileVisibility: user.profileVisibility ?? true,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
```

### Registration Flow

1. User enters email; call `POST /auth/check-email` to get eligible universities
2. Select/auto-select `universityId`, then collect password and fullName. Always provide an independent university selection path if the user's valid university is not in the discovery results (for example, another university that accepts personal email or already holds the account).
3. Validate password client-side (8+ chars, uppercase, lowercase, number, special)
4. POST `/auth/register` with email, password, fullName, universityId
5. On success: show "Check your email" when `emailSent` is true; if `emailSent` is false, tell the user delivery failed and offer `/auth/resend-verification`
6. Verification link opens `/verify-email?token=...`, asks the mailbox owner to choose a password, then POSTs `/auth/verify-email` with `{ token, password }`
7. In tests, capture the verification token from the service return value; never extract raw tokens from logs

### Login Flow

1. User enters email; call `POST /auth/check-email` to get eligible universities
2. Select/auto-select `universityId`, then collect password
3. POST `/auth/login` with `credentials: 'include'`
4. On success:
   - Store `accessToken` in memory
   - Do not store the refresh token; it is set as an HttpOnly cookie
   - Store the `csrfToken` from the response for refresh/logout
   - Set a single-flight refresh timer
   - Redirect to dashboard
5. Admin accounts receive `mfaToken` with `mfaRequired`/`mfaEnrollmentRequired` instead of tokens; complete MFA enrollment/verification
6. On `EMAIL_NOT_VERIFIED`: Show message, provide re-verification option

### Protected Routes

1. Check for access token in state/context
2. If missing/expired: Call `/auth/refresh` with `credentials: 'include'` and the `X-CSRF-Token` header
3. On refresh 401: Redirect to login; on 5xx: keep session state and surface a temporary error/retry
4. On first load: obtain a CSRF token if needed, call `/auth/refresh` to bootstrap access token, then call `GET /auth/me` to load user data
5. Own profile: `GET /auth/me`; other users' public profiles: `GET /auth/users/:id/profile`

### Logout Flow

1. POST `/auth/logout` with `credentials: 'include'` and `X-CSRF-Token`
2. On success (or a definitive failure such as a 401 token rejection), clear access token from memory
3. Clear the CSRF token from memory
4. Cancel refresh timer
5. Clear auth context
6. Redirect to login page
On a failed logout (e.g. a transient 5xx where the backend preserved the refresh cookie), show the error and allow retry; do not redirect or clear auth state before a definitive outcome.

---

## Testing Endpoints

### Manual Testing with curl

```bash
# Register
curl -X POST http://localhost:5000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email":"test@ju2.edu.et",
    "password":"SecurePass123!",
    "fullName":"Test User",
    "universityId":"507f1f77bcf86cd799439011"
  }'

# Login
curl -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email":"test@ju2.edu.et",
    "password":"SecurePass123!",
    "universityId":"507f1f77bcf86cd799439011"
  }'

# Get current user (replace TOKEN with accessToken from login)
curl -X GET http://localhost:5000/api/v1/auth/me \
  -H "Authorization: Bearer TOKEN"

# Update profile
curl -X PATCH http://localhost:5000/api/v1/auth/profile \
  -H "Authorization: Bearer TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "fullName":"Updated Name"
  }'

# Refresh token (cookie jar must contain the HttpOnly refreshToken cookie)
curl -X POST http://localhost:5000/api/v1/auth/refresh \
  -b cookies.txt -c cookies.txt \
  -H "Origin: http://localhost:5173" \
  -H "X-CSRF-Token: CSRF_TOKEN"

# Logout
curl -X POST http://localhost:5000/api/v1/auth/logout \
  -b cookies.txt -c cookies.txt \
  -H "Origin: http://localhost:5173" \
  -H "X-CSRF-Token: CSRF_TOKEN"
```

### Automated Tests

Backend test runner: `bash backend/run-all-tests.sh` (sets `NODE_ENV=test`, an isolated `campus-learning-test-<UUID>` database, and test secrets). The runner reports per-suite pass/fail counts and a final summary.

Run tests:
```bash
bash backend/run-all-tests.sh
```

Running a suite file directly (for example `node src/modules/auth/auth.service.test.js`) requires the same isolation: `NODE_ENV=test` and a `campus-learning-test-<UUID>` MongoDB URI. The test-database guard rejects development configuration.

---

## Future Enhancements

The following features are planned but NOT implemented:

1. **OAuth**: Social login (Google, GitHub, etc.)
2. **Session Management**: View and revoke individual active sessions
3. **Additional Email Delivery**: Providers/fallbacks beyond Resend configuration
4. **Automatic University Selection**: Stricter cross-university email-domain precedence/selection flow (requires team approval)

---

## Questions or Issues?

**Backend Lead**: Fuad.S  
**Coordination**: Raise in team channel or create GitHub issue

**Contract Version**: 2.2
**Last Verified**: Dec 23, 2026
**All documented endpoints**: Implemented and covered by automated tests
