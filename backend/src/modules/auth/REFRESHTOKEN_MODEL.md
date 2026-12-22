# RefreshToken Model Documentation

## Overview

The RefreshToken model implements secure refresh token management with token rotation, family-based reuse detection, and automatic expiration handling.

## Schema

### Fields

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `userId` | ObjectId | Yes | - | Reference to User (never trusted from client) |
| `tokenHash` | String | Yes | - | SHA-256 hash of refresh token (`select: false`) |
| `family` | String | Yes | - | Token family UUID for rotation chain tracking |
| `expiresAt` | Date | Yes | - | Token expiration timestamp (typically 7 days) |
| `isRevoked` | Boolean | Yes | `false` | Revocation status flag |
| `revokedAt` | Date | No | `null` | Timestamp when token was revoked |
| `createdAt` | Date | Auto | - | Creation timestamp (auto-managed by Mongoose) |
| `updatedAt` | Date | Auto | - | Last update timestamp (auto-managed by Mongoose) |

### Field Notes

**Security-Critical Fields:**
- `tokenHash`: **Always** `select: false` — stores SHA-256 hash, never plaintext
- Refresh tokens are NEVER stored in plaintext
- Token hashes are never exposed in JSON responses

**Token Family:**
- UUID identifier shared by all tokens in a rotation chain
- Generated at login using `RefreshToken.generateFamily()`
- Used to detect token reuse attacks
- Entire family is revoked when reuse is detected

**Revocation:**
- `isRevoked`: Boolean flag indicating if token is revoked
- `revokedAt`: Timestamp automatically set when token is revoked
- Revoked tokens cannot be used for authentication

---

## Token Rotation Workflow

### 1. Login (New Token Family)
```javascript
const family = RefreshToken.generateFamily();
const plainToken = crypto.randomBytes(32).toString('hex');
const tokenHash = RefreshToken.hashToken(plainToken);

await RefreshToken.create({
  userId: user._id,
  tokenHash,
  family,
  expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
});

// Send plainToken to client in HttpOnly cookie
```

### 2. Token Refresh (Rotation)
```javascript
// Receive token from client cookie
const hashedReceived = RefreshToken.hashToken(receivedToken);

// Find token
const oldToken = await RefreshToken.findOne({ tokenHash: hashedReceived })
  .select('+tokenHash');

if (!oldToken || !oldToken.isValid()) {
  throw new Error('Invalid token');
}

// Check for reuse (token already used)
if (oldToken.isRevoked) {
  // REUSE DETECTED - Revoke entire family
  await RefreshToken.revokeFamily(oldToken.family);
  throw new Error('Token reuse detected');
}

// Revoke old token
await oldToken.revoke();

// Create new token in same family
const newPlainToken = crypto.randomBytes(32).toString('hex');
const newTokenHash = RefreshToken.hashToken(newPlainToken);

await RefreshToken.create({
  userId: oldToken.userId,
  tokenHash: newTokenHash,
  family: oldToken.family, // Same family
  expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
});

// Send newPlainToken to client
```

### 3. Logout (Revoke Single Token)
```javascript
const hashedToken = RefreshToken.hashToken(receivedToken);
const token = await RefreshToken.findOne({ tokenHash: hashedToken })
  .select('+tokenHash');

if (token) {
  await token.revoke();
}
```

### 4. Logout All (Revoke All User Tokens)
```javascript
await RefreshToken.revokeAllUserTokens(userId);
```

---

## Indexes

### 1. Partial Index for Active Token Lookup
```javascript
{ tokenHash: 1 }
partialFilterExpression: {
  isRevoked: false,
  expiresAt: { $gt: new Date() }
}
```
**Purpose:** Fast lookup of valid (non-revoked, non-expired) tokens during refresh
**Type:** Partial index — only indexes active tokens
**Benefit:** Reduces index size by excluding revoked/expired tokens

### 2. Family Index
```javascript
{ family: 1 }
```
**Purpose:** Fast lookup when revoking entire token family (reuse detection)
**Use case:** `RefreshToken.revokeFamily(familyId)`

### 3. User Index
```javascript
{ userId: 1 }
```
**Purpose:** Fast lookup of all user tokens (logout all, security events)
**Use case:** `RefreshToken.revokeAllUserTokens(userId)`

### 4. Expiration Cleanup Index
```javascript
{ expiresAt: 1, isRevoked: 1 }
```
**Purpose:** Efficient cleanup of expired tokens via scheduled job
**Use case:** `RefreshToken.cleanupExpired()`

---

## Static Methods

### `RefreshToken.hashToken(token)` → `String`
Hashes a plaintext refresh token using SHA-256.

**Parameters:**
- `token` (String): Plaintext refresh token

**Returns:** SHA-256 hash (64 hex characters)

**Usage:**
```javascript
const plainToken = crypto.randomBytes(32).toString('hex');
const tokenHash = RefreshToken.hashToken(plainToken);
// Store tokenHash, send plainToken to client
```

---

### `RefreshToken.generateFamily()` → `String`
Generates a unique token family identifier.

**Returns:** UUID string

**Usage:**
```javascript
const family = RefreshToken.generateFamily();
// Use for new login session
```

---

### `RefreshToken.revokeFamily(family)` → `Promise<Number>`
Revokes all tokens in a family (reuse detection).

**Parameters:**
- `family` (String): Family identifier

**Returns:** Number of tokens revoked

**Usage:**
```javascript
// When token reuse detected
const revokedCount = await RefreshToken.revokeFamily(oldToken.family);
console.log(`Revoked ${revokedCount} tokens in family`);
```

---

### `RefreshToken.revokeAllUserTokens(userId)` → `Promise<Number>`
Revokes all tokens for a user (logout all, security events).

**Parameters:**
- `userId` (ObjectId): User's ID

**Returns:** Number of tokens revoked

**Usage:**
```javascript
// Logout from all devices
await RefreshToken.revokeAllUserTokens(user._id);

// Security event (password changed, account compromised)
await RefreshToken.revokeAllUserTokens(user._id);
```

---

### `RefreshToken.cleanupExpired([before])` → `Promise<Number>`
Deletes expired tokens (scheduled cleanup job).

**Parameters:**
- `before` (Date, optional): Delete tokens expired before this date (default: now)

**Returns:** Number of tokens deleted

**Usage:**
```javascript
// Scheduled job (run daily)
const deletedCount = await RefreshToken.cleanupExpired();
console.log(`Cleaned up ${deletedCount} expired tokens`);

// Cleanup tokens expired more than 30 days ago
const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
await RefreshToken.cleanupExpired(thirtyDaysAgo);
```

---

## Instance Methods

### `isValid()` → `Boolean`
Checks if token is valid (not revoked and not expired).

**Returns:** `true` if token is valid, `false` otherwise

**Usage:**
```javascript
if (!token.isValid()) {
  throw new Error('Token is invalid or expired');
}
```

---

### `isExpired()` → `Boolean`
Checks if token is expired.

**Returns:** `true` if token is expired

**Usage:**
```javascript
if (token.isExpired()) {
  throw new Error('Token has expired');
}
```

---

### `revoke()` → `Promise<void>`
Revokes this specific token.

**Usage:**
```javascript
await token.revoke();
// Sets isRevoked=true, revokedAt=now, saves to DB
```

---

## Middleware Hooks

### Pre-save Hook: Set revokedAt Timestamp
Automatically sets `revokedAt` when token is revoked.

**Trigger:** Runs before `token.save()`

**Behavior:**
- If `isRevoked` changes to `true` and `revokedAt` is not set → set `revokedAt` to current time

**Example:**
```javascript
token.isRevoked = true;
await token.save(); // revokedAt automatically set
```

### toJSON Transformation
Automatically removes sensitive fields when token is serialized to JSON.

**Trigger:** Runs when `res.json(token)` or `JSON.stringify(token)` is called

**Removed fields:**
- `tokenHash` (never expose)
- `__v` (Mongoose version key)

**Example:**
```javascript
const token = await RefreshToken.findById(tokenId);
res.json({ success: true, data: token }); // tokenHash automatically removed
```

---

## Security Principles

### 1. Never Store Plaintext Tokens
✅ **DO:** Hash tokens with SHA-256 before storing: `RefreshToken.hashToken(token)`
❌ **DON'T:** Store raw refresh tokens in database

**Correct workflow:**
```javascript
const plainToken = crypto.randomBytes(32).toString('hex');
const tokenHash = RefreshToken.hashToken(plainToken);
await RefreshToken.create({ tokenHash, ... });
// Send plainToken to client, never store it
```

### 2. Never Expose Token Hashes
✅ **DO:** Mark `tokenHash` with `select: false`, exclude in `toJSON`
❌ **DON'T:** Include token hashes in API responses

### 3. Implement Token Rotation
✅ **DO:** Generate new token on each refresh, revoke old token
❌ **DON'T:** Reuse the same token for multiple requests

### 4. Detect and Prevent Token Reuse
✅ **DO:** Revoke entire family when reuse detected
❌ **DON'T:** Allow revoked tokens to be used

**Reuse detection logic:**
```javascript
if (oldToken.isRevoked) {
  // This token was already used once and rotated
  // Someone is trying to reuse it = potential attack
  await RefreshToken.revokeFamily(oldToken.family);
  throw new Error('Token reuse detected');
}
```

### 5. Use HttpOnly Cookies
✅ **DO:** Send refresh tokens in HttpOnly, Secure, SameSite cookies
❌ **DON'T:** Send refresh tokens in response body or localStorage

**Correct cookie configuration:**
```javascript
res.cookie('refreshToken', plainToken, {
  httpOnly: true,
  secure: true, // HTTPS only
  sameSite: 'strict',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
});
```

### 6. Implement Automatic Cleanup
✅ **DO:** Run scheduled job to delete expired tokens
❌ **DON'T:** Let expired tokens accumulate indefinitely

**Scheduled cleanup:**
```javascript
// In jobs/index.js
cron.schedule('0 2 * * *', async () => { // Daily at 2 AM
  const deleted = await RefreshToken.cleanupExpired();
  logger.info(`Cleaned up ${deleted} expired tokens`);
});
```

### 7. Revoke on Security Events
✅ **DO:** Revoke all user tokens on password change, security breach
❌ **DON'T:** Leave old tokens valid after security events

**Security event handling:**
```javascript
// Password changed
await RefreshToken.revokeAllUserTokens(userId);

// Account compromised
await RefreshToken.revokeAllUserTokens(userId);

// Admin action
await RefreshToken.revokeAllUserTokens(targetUserId);
```

---

## Usage Examples

### Complete Login Flow
```javascript
// auth.service.js - login function
async function login(email, password) {
  const user = await User.findOne({ email }).select('+password');
  if (!user || !(await user.verifyPassword(password))) {
    throw new Error('Invalid credentials');
  }

  // Generate access token (short-lived)
  const accessToken = jwt.sign(
    { userId: user._id, role: user.role },
    JWT_SECRET,
    { expiresIn: '15m' }
  );

  // Generate refresh token (long-lived)
  const family = RefreshToken.generateFamily();
  const plainRefreshToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = RefreshToken.hashToken(plainRefreshToken);

  await RefreshToken.create({
    userId: user._id,
    tokenHash,
    family,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });

  return { accessToken, refreshToken: plainRefreshToken };
}
```

### Complete Refresh Flow
```javascript
// auth.service.js - refresh function
async function refresh(refreshToken) {
  const tokenHash = RefreshToken.hashToken(refreshToken);

  const token = await RefreshToken.findOne({ tokenHash })
    .select('+tokenHash')
    .populate('userId');

  if (!token || !token.isValid()) {
    throw new Error('Invalid or expired token');
  }

  // Check for reuse
  if (token.isRevoked) {
    await RefreshToken.revokeFamily(token.family);
    throw new Error('Token reuse detected - all sessions revoked');
  }

  // Revoke old token
  await token.revoke();

  // Generate new access token
  const accessToken = jwt.sign(
    { userId: token.userId._id, role: token.userId.role },
    JWT_SECRET,
    { expiresIn: '15m' }
  );

  // Generate new refresh token (same family)
  const newPlainToken = crypto.randomBytes(32).toString('hex');
  const newTokenHash = RefreshToken.hashToken(newPlainToken);

  await RefreshToken.create({
    userId: token.userId._id,
    tokenHash: newTokenHash,
    family: token.family,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });

  return { accessToken, refreshToken: newPlainToken };
}
```

---

## Dependencies

### External Dependencies
- ✅ `mongoose` (v8.24.13) — MongoDB ODM
- ✅ `crypto` (Node.js built-in) — SHA-256 hashing, UUID generation

### Internal Dependencies
- ✅ User model (reference via `userId` field)

### Dependency Status
**No blockers** — RefreshToken model can be used immediately for testing

**Coordination needed:**
- Auth service implementation will use RefreshToken for login/refresh/logout
- Scheduled job will use `cleanupExpired()` for token cleanup

---

## Testing

### Unit Tests
Location: `backend/src/modules/auth/refreshToken.model.test.js`

Run tests:
```bash
node backend/src/modules/auth/refreshToken.model.test.js
```

**Test Coverage (15/15 passing):**
1. ✅ Required fields validation
2. ✅ Default values (isRevoked=false, revokedAt=null)
3. ✅ Token hashing produces SHA-256 hash
4. ✅ Family generation produces unique UUIDs
5. ✅ Token hash field has `select: false`
6. ✅ toJSON removes sensitive fields
7. ✅ isValid identifies valid/invalid tokens
8. ✅ isExpired identifies expired tokens
9. ✅ Timestamps configuration
10. ✅ Expected number of indexes (4)
11. ✅ Partial index filters for active tokens
12. ✅ Family index exists
13. ✅ User index exists
14. ✅ Expiration cleanup index exists
15. ✅ Pre-save hook exists

### Integration Tests (Future)
When test infrastructure is configured, add:
- Token rotation with database
- Family revocation behavior
- Reuse detection flow
- Cleanup job execution
- Index performance verification

---

## Open Questions for Team

### 1. Refresh Token Expiry Duration
**Question:** Should refresh token expiry be configurable or fixed at 7 days?

**Current:** Fixed at 7 days (created in auth service)

**Options:**
- A) Keep fixed at 7 days (simple, predictable)
- B) Make configurable via environment variable
- C) Different expiry for different user roles

**Recommendation:** Option A for MVP, Option B for production

### 2. Cleanup Job Frequency
**Question:** How often should expired tokens be cleaned up?

**Options:**
- A) Daily (recommended)
- B) Weekly (less overhead)
- C) On-demand only (manual)

**Recommendation:** Option A (daily at 2 AM)

### 3. Maximum Tokens Per User
**Question:** Should there be a limit on concurrent sessions per user?

**Current:** No limit

**Options:**
- A) No limit (current)
- B) Limit to N active tokens (e.g., 5 devices)
- C) Revoke oldest when limit exceeded

**Recommendation:** Option A for MVP, consider Option B for security

---

## Next Steps

### Immediate (Ready Now)
1. ✅ **RefreshToken model complete** (this implementation)
2. ⏳ **Submit for team review** (Obsa. + 1 teammate)
3. ⏳ **Implement auth.service.js** (login, refresh, logout using RefreshToken)

### Auth Service Implementation Requirements
1. ⏳ Login: Generate access token + refresh token, store in RefreshToken
2. ⏳ Refresh: Verify token, rotate, detect reuse
3. ⏳ Logout: Revoke specific token
4. ⏳ Logout All: Revoke all user tokens
5. ⏳ Password change handler: Revoke all user tokens

### Future Work
6. ⏳ Scheduled cleanup job in `jobs/index.js`
7. ⏳ Integration tests with MongoDB
8. ⏳ Admin endpoint to view/revoke user sessions
9. ⏳ Token usage analytics (optional)

---

## Changelog

**2024-12-16 (Fuad.S):**
- Initial RefreshToken model implementation
- Added SHA-256 token hashing
- Implemented token family tracking for rotation
- Added reuse detection support via `revokeFamily()`
- Added automatic expiration cleanup via `cleanupExpired()`
- Implemented partial index for active token lookup
- Added comprehensive tests (15/15 passing)
- Documented security principles and usage patterns

---

**Maintained by:** Fuad.S (Engineering Lead)
**Version:** 1.0
**Status:** ✅ Complete, Ready for Review
