# Authentication API Contract
**Version**: 2.1 - SECURITY IMPROVEMENTS  
**Last Updated**: Dec 22, 2026
**Backend Lead**: Fuad.S  
**Frontend Lead**: Sudeys.K  

## Implementation Status

✅ **FULLY IMPLEMENTED AND TESTED**
- All core HTTP endpoints operational
- Request validation (Zod schemas)
- JWT authentication middleware
- Role-based authorization
- 403 tests passing (models, services, HTTP integration)

## Recent Changes (v2.1)

**Security Fixes**:
1. ✅ **User Enumeration Fix**: `POST /auth/forgot-password` returns generic success for non-existent emails.
2. ✅ **ID Field Standardization**: `GET /auth/me` and `PATCH /auth/profile` return `"id"` instead of `"_id"`.
3. ✅ **Refresh Transport**: Refresh tokens use HttpOnly cookies; JSON refresh tokens are no longer returned.
4. ✅ **CSRF Protection**: `POST /auth/refresh` and `POST /auth/logout` require `X-CSRF-Token` and an allowed origin.
5. ✅ **Admin MFA**: Admin login requires TOTP MFA enrollment/verification before access or refresh tokens are issued.

## Current Implementation Limitations

⚠️ **KNOWN LIMITATIONS AND NOTES**:

1. **Email Delivery**: Email delivery uses Resend when configured. In test mode it uses the mock adapter.

2. **University Email Domain Validation**: Registration and login require a `universityId` parameter. The backend cannot yet derive university from email domain (blocked on Wezir's University model implementation). This means:
   - Frontend must collect `universityId` from users during registration
   - Users cannot self-register without knowing their university's ObjectId
   - Planned: Automatic domain-to-university lookup (e.g., `@ju2.edu.et` → Jimma University)

3. **Rate Limiting**: Rate limiting is enforced with express-rate-limit on authentication and sensitive endpoints.

4. **HttpOnly Cookies**: Refresh tokens are transported in HttpOnly cookies. Access tokens remain in JSON and should be kept in memory. CSRF protection (double-submit cookie + origin check) is required for cookie-authenticated state-changing requests.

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

**Frontend Configuration**:
- Development: `http://localhost:5173` is allowed by default
- Production: Set `CLIENT_URL` environment variable on backend to match frontend origin
- **Current state**: Refresh tokens are HttpOnly cookies; access tokens are returned in JSON.
- **Set** `credentials: 'include'` (fetch) or `withCredentials: true` (Axios) for login, MFA completion, CSRF-token retrieval, refresh, and logout so cookies are stored and sent.
- Cross-origin cookie flows also require `X-CSRF-Token` on refresh/logout (see CSRF sections).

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
  "createdAt": "2024-12-01T10:00:00.000Z",
  "updatedAt": "2024-12-15T14:30:00.000Z"
}
```
- Uses `"id"` field (consistent with Format A)
- Includes timestamps and profileVisibility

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
- ⚠️ `universityId` is required (domain validation not implemented)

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
  "token": "a3c5e9f2b8d4c6e8f0a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e4f6a8b0c2d4e6"
}
```

**Required Fields**:
- `token` - 64-character hex string from verification email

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
| 400 | `VALIDATION_ERROR` | Token missing or invalid format |
| 400 | `INVALID_VERIFICATION_TOKEN` | Token invalid, expired, or already used |

**Notes**:
- Token valid for 24 hours after registration
- Token is single-use (deleted after verification)
- After verification, user can login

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
- **accessToken**: JWT, 15-minute lifetime, payload: `{ userId, role, universityId }`
- **refreshToken**: JWT, 7-day lifetime, delivered as an HttpOnly cookie and stored in the database with rotation support
- **refreshTokenExpiresAt**: ISO 8601 timestamp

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
- ⚠️ `universityId` required (domain validation not implemented)

---

### 4. POST `/auth/refresh`

Rotate refresh token and issue new access token.

**HTTP Method**: POST  
**Route**: `/api/v1/auth/refresh`  
**Authentication**: None (public, but requires valid refresh token)  

**Request Headers**:
```
Content-Type: application/json
```

**Request Body**: None. The refresh token is read from the HttpOnly `refreshToken` cookie.

**Required Headers**:
- `X-CSRF-Token` - CSRF token from `/auth/csrf-token`
- `Origin` or `Referer` - Must match an allowed frontend origin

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

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 400 | `VALIDATION_ERROR` | Missing refresh token |
| 401 | `INVALID_REFRESH_TOKEN` | Token malformed or signature invalid |
| 401 | `REFRESH_TOKEN_NOT_FOUND` | Token not found in database (deleted/never existed) |
| 401 | `REFRESH_TOKEN_EXPIRED` | Token expired |
| 401 | `TOKEN_REUSE_DETECTED` | Token already used - ALL tokens in family revoked |
| 401 | `TOKEN_USER_MISMATCH` | Token user doesn't match payload |

**Security Behavior**:
- Old refresh token is **revoked** after successful refresh
- New refresh token issued in same "family" (UUID)
- **Reuse detection**: If revoked token used again, entire family revoked (all devices logged out)
- Implements sliding window expiry (new token = fresh 7 days)

**Usage**:
- Call before access token expires (recommend ~13-minute mark)
- The rotated refresh token is returned only as an updated HttpOnly cookie
- If `TOKEN_REUSE_DETECTED`, force user to re-login

---

### 5. POST `/auth/logout`

Revoke refresh token (logout from current device).

**HTTP Method**: POST  
**Route**: `/api/v1/auth/logout`  
**Authentication**: None (public, but requires refresh token)  

**Request Headers**:
```
Content-Type: application/json
```

**Request Body**: None. The refresh token is read from the HttpOnly `refreshToken` cookie.

**Required Headers**:
- `X-CSRF-Token` - CSRF token from `/auth/csrf-token`
- `Origin` or `Referer` - Must match an allowed frontend origin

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
| 400 | `VALIDATION_ERROR` | Missing refresh token |
| 401 | `INVALID_REFRESH_TOKEN` | Token malformed or invalid |
| 401 | `REFRESH_TOKEN_NOT_FOUND` | Token not found in database |

**Notes**:
- Only revokes **this device's** refresh token
- Other devices remain logged in
- Access token remains valid until expiry (15 minutes)
- Frontend should clear local tokens and redirect to login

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
- User must re-login on all devices with new password
- Token is single-use (deleted after reset)
- Password hashed with Argon2id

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
- `createdAt` - Account creation timestamp (ISO 8601)
- `updatedAt` - Last update timestamp (ISO 8601)

**Error Responses**:
| Status | Error Code | Description |
|--------|------------|-------------|
| 401 | `MISSING_ACCESS_TOKEN` | No Authorization header or invalid format |
| 401 | `INVALID_ACCESS_TOKEN` | Token malformed, signature invalid, or expired |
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

## Additional Authentication Endpoints

| Method | Path | Auth | Request body | Success data |
|---|---|---|---|---|
| POST | `/auth/change-password` | Bearer | `{ currentPassword, newPassword }` | `{ message }`; revokes sessions and clears cookies |
| POST | `/auth/account-deletion-request` | Bearer | `{ confirmation: "DELETE_MY_ACCOUNT", reason? }` | `201 { request, message }` |
| GET | `/auth/account-deletion-request` | Bearer | none | `{ request }` or `{ request: null }` |
| DELETE | `/auth/account-deletion-request` | Bearer | none | `{ request, message }` |
| GET | `/auth/csrf-token` | none | none | `{ csrfToken }` plus readable CSRF cookie |
| POST | `/auth/mfa/enroll` | MFA temp token | `{ mfaToken }` | `{ secret, otpauthUrl }` |
| POST | `/auth/mfa/enroll/verify` | MFA temp token | `{ mfaToken, code, deviceInfo? }` | `{ user, accessToken, refreshTokenExpiresAt, csrfToken, recoveryCodes }` |
| POST | `/auth/mfa/verify` | MFA temp token | `{ mfaToken, code? , recoveryCode?, deviceInfo? }` | `{ user, accessToken, refreshTokenExpiresAt, csrfToken }` |
| GET | `/auth/mfa/status` | Bearer | none | `{ enabled, recoveryCodesRemaining }` |
| POST | `/auth/mfa/disable` | Bearer | `{ password, code? , recoveryCode? }` | `{ message }` |
| POST | `/auth/mfa/recovery-codes/regenerate` | Bearer | `{ password, code? , recoveryCode? }` | `{ recoveryCodes }` |

`code` or `recoveryCode` is required for MFA verification, disable, and recovery-code regeneration. Recovery codes are returned once and are stored only as hashes.

Refresh cookie attributes: `HttpOnly`; `Path=/api/v1/auth`; `SameSite=Lax` in development and `SameSite=None; Secure` in production; expiry follows the refresh token.

---

## Error Code Reference

**400 Bad Request**:
- `VALIDATION_ERROR` - Invalid request body, missing fields, or format errors
- `USER_ALREADY_EXISTS` - Email already registered in university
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
- `CSRF_ORIGIN_INVALID` - Origin/Referer is not allowed
- `CORS_ORIGIN_NOT_ALLOWED` - CORS origin is not allowed

**404 Not Found**:
- `USER_NOT_FOUND` - User does not exist

**409 Conflict**:
- `ACCOUNT_DELETION_ALREADY_PENDING` - Another account deletion request is pending
- `PASSWORD_CHANGE_CONFLICT` - Concurrent password change detected

---

## Frontend Integration Checklist

### Setup

- [ ] Configure base URL: `http://localhost:5000/api/v1` (development)
- [ ] Set `credentials: 'include'` (or `withCredentials: true`) for refresh/logout cookie transport
- [ ] Handle CORS by ensuring frontend origin is in backend's allowed origins

### Token Management

- [ ] Store access token in memory (React state/context, NOT localStorage)
- [ ] Never store the refresh token in JavaScript storage; it is an HttpOnly cookie
- [ ] Obtain the CSRF token from `GET /auth/csrf-token` and send `X-CSRF-Token` on refresh/logout
- [ ] Implement single-flight automatic token refresh:
  - Call `/auth/refresh` before the access token expires
  - Update the in-memory access token from the response
- [ ] Clear auth state on logout
- [ ] Handle `TOKEN_REVOKED`, `TOKEN_REUSE_DETECTED`, `EMAIL_NOT_VERIFIED`, and `USER_NOT_FOUND` by forcing re-login and clearing state

### API Client Setup

```javascript
// Axios interceptor example
axios.interceptors.request.use((config) => {
  const accessToken = getAccessToken(); // from context/state
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

axios.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    
    if (error.response?.status === 401 && 
        error.response?.data?.error?.code === 'INVALID_ACCESS_TOKEN' &&
        !originalRequest._retry) {
      originalRequest._retry = true;
      
      try {
        const csrfToken = getCsrfToken(); // from the readable CSRF cookie or /auth/csrf-token
        const { data } = await axios.post(
          '/api/v1/auth/refresh',
          {},
          {
            withCredentials: true,
            headers: { 'X-CSRF-Token': csrfToken },
          }
        );

        setAccessToken(data.data.accessToken);

        originalRequest.headers.Authorization = `Bearer ${data.data.accessToken}`;
        return axios(originalRequest);
      } catch (refreshError) {
        // Refresh failed - redirect to login
        clearTokens();
        redirectToLogin();
        return Promise.reject(refreshError);
      }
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

1. Collect: email, password, fullName, universityId
2. Validate password client-side (8+ chars, uppercase, lowercase, number, special)
3. POST `/auth/register`
4. On success: Show "Check your email" message
5. In tests, capture the verification token from the service return value; never extract raw tokens from logs

### Login Flow

1. Collect: email, password, universityId
2. POST `/auth/login`
3. On success:
   - Store `accessToken` in memory
   - Do not store the refresh token; it is set as an HttpOnly cookie
   - Store the CSRF token for refresh/logout
   - Set a single-flight refresh timer
   - Redirect to dashboard
4. On `EMAIL_NOT_VERIFIED`: Show message, provide re-verification option

### Protected Routes

1. Check for access token in state/context
2. If missing/expired: Call `/auth/refresh` with `credentials: 'include'` and the CSRF header
3. If refresh fails: Redirect to login
4. On first load: Call `GET /auth/me` to verify session and load user data

### Logout Flow

1. POST `/auth/logout` with `credentials: 'include'` and `X-CSRF-Token`
2. Clear access token from memory
3. Clear the CSRF token from memory
4. Cancel refresh timer
5. Clear auth context
6. Redirect to login page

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

Backend test runner: `bash backend/run-all-tests.sh` (sets `NODE_ENV=test`, an isolated `campus-learning-test-<UUID>` database, and test secrets).
- 20 Auth service tests
- 38 HTTP integration tests

Run tests:
```bash
bash backend/run-all-tests.sh
```

Running a suite file directly (for example `node src/modules/auth/auth.service.test.js`) requires the same isolation: `NODE_ENV=test` and a `campus-learning-test-<UUID>` MongoDB URI. The test-database guard rejects development configuration.

---

## Future Enhancements

The following features are planned but NOT implemented:

1. **Email Delivery**: Integrate email service (SendGrid, AWS SES, etc.)
2. **University Domain Validation**: Automatic university lookup from email domain
3. **Rate Limiting**: Implement express-rate-limit with per-IP and per-user limits
4. **HttpOnly Cookies**: Move refresh tokens to httpOnly cookies
5. **CSRF Protection**: Double-submit cookie or synchronizer token pattern
6. **MFA**: Two-factor authentication (TOTP, SMS)
7. **OAuth**: Social login (Google, GitHub, etc.)
8. **Account Recovery**: Security questions, backup codes
9. **Session Management**: View and revoke active sessions
10. **Audit Logging**: Track authentication events

---

## Questions or Issues?

**Backend Lead**: Fuad.S  
**Coordination**: Raise in team channel or create GitHub issue

**Contract Version**: 2.0  
**Last Verified**: Dec 2024  
**All 9 endpoints**: Fully implemented and tested ✅
