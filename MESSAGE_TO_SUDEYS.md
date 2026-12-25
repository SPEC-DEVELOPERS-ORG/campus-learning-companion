# Backend Authentication Contract for Frontend Integration

Hey Sudeys,

The backend authentication layer is now implemented and the refresh-token transport has moved to an HttpOnly cookie. Please use this contract for the frontend integration. I have not changed your frontend code.

## Base URL and CORS

- Base URL: `/api/v1`
- Development API: `http://localhost:5000/api/v1`
- All requests that need the refresh cookie must use `credentials: 'include'`.
- Backend CORS allows `CLIENT_URL` and `DASHBOARD_URL` with credentials enabled.

## Response Envelopes

Success:

```json
{
  "success": true,
  "data": {}
}
```

Error:

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message"
  }
}
```

The HTTP status is in the response status, not in the error body.

## Token Handling

- Access token is returned in JSON. Keep it in memory only.
- Refresh token is set by the backend as an HttpOnly cookie named `refreshToken`.
- Never read, store or send the refresh token from JavaScript.
- Do not store refresh tokens in localStorage or sessionStorage.
- Refresh cookie path: `/api/v1/auth`.
- Refresh cookie is `SameSite=Lax` in development and `SameSite=None; Secure` in production.
- Access token lifetime: 15 minutes.
- Refresh token lifetime: 7 days.

## CSRF

Cookie-authenticated state-changing requests require CSRF protection:

- Call `GET /api/v1/auth/csrf-token` to obtain a token and the readable `csrfToken` cookie.
- Send the token in the `X-CSRF-Token` header.
- Required for `POST /api/v1/auth/refresh` and `POST /api/v1/auth/logout`.
- The browser must send an allowed `Origin` or `Referer`.
- Login, refresh, and MFA completion responses return a `csrfToken` value. Logout clears both cookies.

## Endpoints

### `POST /auth/check-email`

Request:

```json
{ "email": "student@ju.edu.et" }
```

Response:

```json
{
  "success": true,
  "data": {
    "universities": [
      { "id": "...", "name": "Jimma University", "shortName": "JU", "logo": null }
    ]
  }
}
```

There is no `exists` flag. The endpoint returns universities allowed for the email domain.

### `POST /auth/register`

Request:

```json
{
  "email": "student@ju.edu.et",
  "password": "SecurePass123!",
  "fullName": "Ahmed Ibrahim",
  "universityId": "..."
}
```

Response: `201` with `{ user, message }`. No session is issued until email is verified and the user logs in.

### `POST /auth/verify-email`

Request: `{ "token": "...", "password": "SecurePass123!" }`

The mailbox owner sets the password when redeeming the link; it replaces any password supplied during registration.

Response: `{ user, message }`

### `POST /auth/resend-verification`

Request: `{ "email": "...", "universityId": "..." }`

Response is generic whether or not the account exists.

### `POST /auth/login`

Request:

```json
{
  "email": "student@ju.edu.et",
  "password": "SecurePass123!",
  "universityId": "...",
  "deviceInfo": "Chrome on macOS"
}
```

`deviceInfo` is optional.

Normal student/moderator response (`200`):

```json
{
  "success": true,
  "data": {
    "user": {},
    "accessToken": "...",
    "refreshTokenExpiresAt": "...",
    "csrfToken": "..."
  }
}
```

The response also sets the HttpOnly `refreshToken` cookie.

Admin without MFA enrolled:

```json
{
  "success": true,
  "data": {
    "user": {},
    "mfaEnrollmentRequired": true,
    "mfaToken": "..."
  }
}
```

Admin with MFA enabled:

```json
{
  "success": true,
  "data": {
    "user": {},
    "mfaRequired": true,
    "mfaToken": "..."
  }
}
```

No access token or refresh cookie is issued until MFA is completed.

### `GET /auth/csrf-token`

Response: `{ "csrfToken": "..." }` and sets the readable `csrfToken` cookie.

### `POST /auth/refresh`

Requires the refresh cookie and CSRF header. No request body.

Response:

```json
{
  "success": true,
  "data": {
    "accessToken": "...",
    "refreshTokenExpiresAt": "...",
    "csrfToken": "..."
  }
}
```

The refresh cookie is rotated. Reusing an old refresh token revokes the whole family and returns `TOKEN_REUSE_DETECTED`.

### `POST /auth/logout`

Requires the refresh cookie and CSRF header. Clears the refresh and CSRF cookies. Logout is idempotent.

### `POST /auth/forgot-password`

Request: `{ "email": "...", "universityId": "..." }`

Response is generic to prevent account enumeration.

### `POST /auth/reset-password`

Request: `{ "token": "...", "newPassword": "..." }`

All refresh sessions are revoked and cookies are cleared.

### `GET /auth/me`

Requires `Authorization: Bearer <accessToken>`.

### `PATCH /auth/profile`

Requires Bearer access token.

Request: `{ "fullName": "...", "profileVisibility": true }` (at least one field).

### `GET /auth/users/:id/profile`

Requires Bearer access token. Returns the public profile for the same university.

### `POST /auth/change-password`

Requires Bearer access token.

Request:

```json
{
  "currentPassword": "SecurePass123!",
  "newPassword": "NewSecurePass123!"
}
```

On success, all sessions are revoked and cookies are cleared. The frontend must clear local auth state and redirect to login.

### Account deletion request

These endpoints are non-destructive and require Bearer access token.

- `POST /auth/account-deletion-request` with `{ "confirmation": "DELETE_MY_ACCOUNT", "reason": "optional" }` → `201 { request, message }`
- `GET /auth/account-deletion-request` → `{ request }` or `{ request: null }`
- `DELETE /auth/account-deletion-request` → cancels a pending request

Request shape:

```json
{
  "status": "pending",
  "reason": "optional",
  "requestedAt": "...",
  "cancelledAt": null
}
```

No account is deleted by these endpoints. Duplicate pending requests return `ACCOUNT_DELETION_ALREADY_PENDING`.

### Admin MFA

- `POST /auth/mfa/enroll` with `{ "mfaToken": "..." }` → `{ secret, otpauthUrl }`
- `POST /auth/mfa/enroll/verify` with `{ "mfaToken": "...", "code": "123456", "deviceInfo": "optional" }` → `{ user, accessToken, refreshTokenExpiresAt, csrfToken, recoveryCodes }`
- `POST /auth/mfa/verify` with `{ "mfaToken": "...", "code": "123456" }` or `{ "mfaToken": "...", "recoveryCode": "..." }` → `{ user, accessToken, refreshTokenExpiresAt, csrfToken }`
- `GET /auth/mfa/status` (Bearer) → `{ enabled, recoveryCodesRemaining }`
- `POST /auth/mfa/disable` (Bearer) with `{ "password": "...", "code": "..." }` or recovery code
- `POST /auth/mfa/recovery-codes/regenerate` (Bearer) with password and TOTP/recovery code → `{ recoveryCodes }`

Recovery codes are shown once. Store them only in the user’s secure offline location. The backend stores hashes only.

## Error Codes to Handle

- `VALIDATION_ERROR` (400)
- `INVALID_CURRENT_PASSWORD` (400)
- `NEW_PASSWORD_SAME_AS_CURRENT` (400)
- `ACCOUNT_DELETION_ALREADY_PENDING` (409)
- `ACCOUNT_DELETION_NOT_PENDING` (400)
- `INVALID_CREDENTIALS` (401)
- `EMAIL_NOT_VERIFIED` (401)
- `INVALID_ACCESS_TOKEN` (401)
- `INVALID_REFRESH_TOKEN` (401)
- `MISSING_REFRESH_TOKEN` (401)
- `TOKEN_REVOKED` (401)
- `TOKEN_REUSE_DETECTED` (401)
- `MFA_REQUIRED` (401)
- `MFA_ENROLLMENT_REQUIRED` (401)
- `INVALID_MFA_TOKEN` (401)
- `INVALID_MFA_CODE` (401)
- `MFA_CODE_REPLAYED` (401)
- `CSRF_TOKEN_MISSING` (403)
- `CSRF_TOKEN_INVALID` (403)
- `CSRF_ORIGIN_INVALID` (403)
- `CORS_ORIGIN_NOT_ALLOWED` (403)
- `USER_NOT_FOUND` (404)
- `RATE_LIMIT_EXCEEDED` (429)

## Frontend Requirements

- Keep the access token in memory only.
- Use `credentials: 'include'`.
- Fetch and send CSRF tokens for refresh/logout.
- Use a single-flight refresh handler and avoid refresh loops.
- Clear auth state on `TOKEN_REVOKED`, `TOKEN_REUSE_DETECTED`, `EMAIL_NOT_VERIFIED`, `USER_NOT_FOUND`, or MFA-required errors.
- Handle the Admin MFA enrollment and verification challenges.
- Preserve the existing registration and university discovery behavior.

## Pending Coordination

- Database contract approval for the `refreshtokenfamilies` collection is still required from Wezir/mentor.
- Frontend integration is pending your implementation. I have not modified your branch.

Thanks,
Fuad
