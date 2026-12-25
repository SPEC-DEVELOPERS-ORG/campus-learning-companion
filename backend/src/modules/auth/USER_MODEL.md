# User Model Documentation

## Overview

The User model is the foundation of the Authentication & Profile module, implementing university-isolated user management with secure password handling, hashed token storage, and profile visibility controls.

## Schema

### Fields

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `fullName` | String | Yes | - | User's full name (2-100 chars) |
| `email` | String | Yes | - | University email (lowercase, validated format) |
| `password` | String | Yes | - | Argon2id hashed password (min 8 chars, `select: false`) |
| `role` | String | Yes | `student` | User role: `student`, `moderator`, or `admin` |
| `universityId` | ObjectId | Yes | - | Reference to University (never trusted from client) |
| `emailVerified` | Boolean | Yes | `false` | Email verification status |
| `emailVerificationToken` | String | No | `null` | SHA-256 hashed verification token (`select: false`) |
| `emailVerificationExpires` | Date | No | `null` | Token expiry (`select: false`) |
| `passwordResetToken` | String | No | `null` | SHA-256 hashed reset token (`select: false`) |
| `passwordResetExpires` | Date | No | `null` | Token expiry (`select: false`) |
| `profileVisibility` | Boolean | Yes | `true` | Profile visibility to other university members |
| `createdAt` | Date | Auto | - | Creation timestamp (auto-managed by Mongoose) |
| `updatedAt` | Date | Auto | - | Last update timestamp (auto-managed by Mongoose) |

### Field Notes

**Security-Critical Fields:**
- `password`: **Always** `select: false` — never included in queries unless explicitly requested with `.select('+password')`
- `emailVerificationToken`: **Always** `select: false` — stores SHA-256 hash, not plaintext
- `passwordResetToken`: **Always** `select: false` — stores SHA-256 hash, not plaintext

**Token Security:**
Verification and reset tokens are **NEVER** stored in plaintext. The model stores SHA-256 hashes.

**Auth service workflow:**
1. Generate: `const plainToken = crypto.randomBytes(32).toString('hex');`
2. Hash: `const hashedToken = User.hashToken(plainToken);`
3. Store: `user.emailVerificationToken = hashedToken; await user.save();`
4. Send: Send `plainToken` to user's email (never store this)
5. Verify: `const hashedReceived = User.hashToken(receivedToken);`
            `const user = await User.findOne({ emailVerificationToken: hashedReceived });`

**University Isolation:**
- `universityId`: This field is **NEVER** trusted from client requests in protected routes
- It **MUST** come from the authenticated token context (`req.user.universityId`)
- The university scope middleware will enforce this in all protected routes

**Role Assignment:**
- Registration **MUST** explicitly set `role: ROLES.STUDENT`
- **NEVER** trust client-provided role values
- Only admins can assign moderator/admin roles through dedicated endpoints

## Indexes

### 1. Compound Unique Index (University Isolation)
```javascript
{ universityId: 1, email: 1 } (unique)
```
**Purpose:** Enforces email uniqueness within a university, allowing the same email across different universities.

**Example:**
- ✅ `fuad@ju.edu.et` at Jimma University (universityId=A)
- ✅ `fuad@ju.edu.et` at Addis Ababa University (universityId=B)
- ❌ `fuad@ju.edu.et` at Jimma University (universityId=A) again → **Duplicate error**

### 2. Email Verification Token Index (Partial)
```javascript
{ emailVerificationToken: 1 }
partialFilterExpression: { emailVerificationToken: { $type: 'string' } }
```
**Purpose:** Fast lookup when user clicks email verification link.
**Type:** Partial index — only indexes documents where token is a string.
**Benefit:** Excludes null values entirely from the index, improving efficiency.

### 3. Password Reset Token Index (Partial)
```javascript
{ passwordResetToken: 1 }
partialFilterExpression: { passwordResetToken: { $type: 'string' } }
```
**Purpose:** Fast lookup when user clicks password reset link.
**Type:** Partial index — only indexes documents where token is a string.
**Benefit:** Excludes null values entirely from the index, improving efficiency.

### 4. University + Role Index
```javascript
{ universityId: 1, role: 1 }
```
**Purpose:** Efficient queries for listing/filtering users by role within a university.

## Instance Methods

### `User.hashToken(token)` (Static Method)
Hashes a token using SHA-256 for secure storage.

**Parameters:**
- `token` (String): Plaintext token to hash

**Returns:** `String` — SHA-256 hash (64 hex characters)

**Usage:**
```javascript
const plainToken = crypto.randomBytes(32).toString('hex');
const hashedToken = User.hashToken(plainToken);
user.emailVerificationToken = hashedToken;
await user.save();
// Send plainToken to user's email, never store it
```

**Token Verification:**
```javascript
const hashedReceived = User.hashToken(receivedToken);
const user = await User.findOne({
  emailVerificationToken: hashedReceived,
  emailVerificationExpires: { $gt: Date.now() }
});
```

### `hashPassword(password)`
Hashes a plaintext password using argon2id.

**Parameters:**
- `password` (String): Plaintext password to hash

**Returns:** `Promise<String>` — Hashed password

**Usage:**
```javascript
const hashedPassword = await user.hashPassword('mySecretPassword123');
```

**Configuration:**
- Algorithm: `argon2id`
- Memory cost: 19456 KiB (19 MiB)
- Time cost: 2 iterations
- Parallelism: 1

### `verifyPassword(candidatePassword)`
Verifies a plaintext password against the stored hash.

**Parameters:**
- `candidatePassword` (String): Plaintext password to verify

**Returns:** `Promise<Boolean>` — `true` if password matches, `false` otherwise

**Usage:**
```javascript
const isValid = await user.verifyPassword('userProvidedPassword');
if (isValid) {
  // Password is correct
}
```

### `getPublicProfile()`
Returns public profile fields safe for display to other users.

**⚠️ AUTHORIZATION REQUIRED:**
Caller **MUST** enforce authorization before returning this profile:
- If `profileVisibility` is `false`, only return to the user themselves or admins
- Always check that the requesting user is from the same university
- Never expose profiles across university boundaries

**Returns:** `Object` with public fields only

**Included fields:**
- `_id`, `fullName`, `role`, `universityId`, `profileVisibility`, `createdAt`

**Excluded fields:**
- `email`, `password`, `emailVerified`, tokens, `updatedAt`

**Usage:**
```javascript
const user = await User.findById(userId);

// ENFORCE AUTHORIZATION FIRST
if (!user.profileVisibility && req.user.userId !== userId && req.user.role !== 'admin') {
  throw new AppError('Profile is hidden', 403, 'PROFILE_HIDDEN');
}
if (user.universityId.toString() !== req.user.universityId.toString()) {
  throw new AppError('Unauthorized', 403, 'UNAUTHORIZED');
}

const publicProfile = user.getPublicProfile();
res.json({ success: true, data: publicProfile });
```

### `getAuthProfile()`
Returns authenticated user profile (includes email but no tokens).

**Returns:** `Object` with authenticated user fields

**Included fields:**
- `_id`, `fullName`, `email`, `role`, `universityId`, `emailVerified`, `profileVisibility`, `createdAt`, `updatedAt`

**Excluded fields:**
- `password`, `emailVerificationToken`, `passwordResetToken`

**Usage:**
```javascript
const authProfile = user.getAuthProfile();
// Safe to return to the authenticated user themselves
res.json({ success: true, data: authProfile });
```

## Middleware Hooks

### Pre-save Hook: Password Hashing
Automatically hashes the password before saving if it has been modified.

**Trigger:** Runs before `user.save()`

**Behavior:**
- If password is NOT modified → skip hashing
- If password IS modified → hash with argon2id

**Example:**
```javascript
const user = new User({ fullName: 'Fuad', email: 'fuad@ju.edu.et', password: 'plaintext', universityId });
await user.save(); // Password is automatically hashed before saving
```

### toJSON Transformation
Automatically removes sensitive fields when user is serialized to JSON.

**Trigger:** Runs when `res.json(user)` or `JSON.stringify(user)` is called

**Removed fields:**
- `password`
- `emailVerificationToken`
- `emailVerificationExpires`
- `passwordResetToken`
- `passwordResetExpires`
- `__v` (Mongoose version key)

**Example:**
```javascript
const user = await User.findById(userId);
res.json({ success: true, data: user }); // Sensitive fields automatically removed
```

## Security Principles

### 1. Never Store Plaintext Passwords
✅ **DO:** Use pre-save hook to automatically hash passwords with argon2id
❌ **DON'T:** Store raw passwords in the database

### 2. Never Store Plaintext Tokens
✅ **DO:** Hash tokens with SHA-256 before storing: `User.hashToken(plainToken)`
❌ **DON'T:** Store verification or reset tokens in plaintext

**Correct token workflow:**
```javascript
// Generate and store
const plainToken = crypto.randomBytes(32).toString('hex');
user.emailVerificationToken = User.hashToken(plainToken);
user.emailVerificationExpires = Date.now() + 24 * 60 * 60 * 1000; // 24 hours
await user.save();
// Send plainToken to email (never store it)

// Verify
const hashedReceived = User.hashToken(receivedToken);
const user = await User.findOne({
  emailVerificationToken: hashedReceived,
  emailVerificationExpires: { $gt: Date.now() }
});
```

### 3. Never Trust Client-Supplied `universityId`
✅ **DO:** Always use `req.user.universityId` from authenticated token
❌ **DON'T:** Accept `universityId` from request body/params in protected routes

### 4. Never Trust Client-Supplied `role`
✅ **DO:** Registration MUST explicitly set `role: ROLES.STUDENT`
❌ **DON'T:** Accept role from client during registration

**Correct registration:**
```javascript
const user = new User({
  fullName: req.body.fullName,
  email: req.body.email,
  password: req.body.password,
  universityId: validatedUniversityId,
  role: ROLES.STUDENT, // Explicitly set, never from client
});
```

### 5. Enforce Profile Visibility Authorization
✅ **DO:** Check `profileVisibility` and university scope before returning profiles
❌ **DON'T:** Return `getPublicProfile()` without authorization checks

**Correct profile retrieval:**
```javascript
if (!user.profileVisibility && req.user.userId !== userId && req.user.role !== 'admin') {
  throw new AppError('Profile is hidden', 403, 'PROFILE_HIDDEN');
}
if (user.universityId.toString() !== req.user.universityId.toString()) {
  throw new AppError('Unauthorized', 403, 'UNAUTHORIZED');
}
```

### 6. Use Partial Indexes for Token Fields
✅ **DO:** Use partial indexes with `partialFilterExpression` for optional token fields
❌ **DON'T:** Use sparse indexes (less efficient for null-heavy fields)

### 7. Use `select: false` for Sensitive Fields
✅ **DO:** Always mark password and tokens with `select: false` in schema
❌ **DON'T:** Include sensitive fields in queries unless explicitly needed with `.select('+password')`

### 3. Never Trust Client-Supplied `universityId`
✅ **DO:** Always use `req.user.universityId` from authenticated token
❌ **DON'T:** Accept `universityId` from request body/params in protected routes

### 4. Enforce Email Uniqueness Per University
✅ **DO:** Use compound unique index `{universityId, email}`
❌ **DON'T:** Use global email uniqueness (breaks multi-university support)

### 5. Use `select: false` for Password Field
✅ **DO:** Always mark password with `select: false` in schema
❌ **DON'T:** Include password in queries unless explicitly needed with `.select('+password')`

## Usage Examples

### Create a New User
```javascript
import { User } from './user.model.js';

const user = new User({
  fullName: 'Fuad Said',
  email: 'fuad@ju.edu.et',
  password: 'securePassword123', // Will be hashed automatically on save
  role: 'student',
  universityId: jimmaUniversityId,
});

await user.save(); // Password hashed, emailVerified defaults to false
```

### Find User by Email (Within University)
```javascript
// CORRECT: Include universityId to enforce isolation
const user = await User.findOne({
  universityId: req.user.universityId, // From authenticated token
  email: 'fuad@ju.edu.et',
});

// WRONG: No universityId → can leak data across universities
const user = await User.findOne({ email: 'fuad@ju.edu.et' }); // ❌ SECURITY RISK
```

### Verify Password During Login
```javascript
// The login route is public - req.user is not populated yet.
// Use the validated universityId from the login input instead.
const user = await User.findOne({
  universityId: validatedBody.universityId,
  email: validatedBody.email
}).select('+password'); // Explicitly include password for verification

if (!user) {
  throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
}

const isValid = await user.verifyPassword(validatedBody.password);
if (!isValid) {
  throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
}

// Password is correct, proceed with login
```

### Return Public Profile to Other Users
```javascript
const user = await User.findById(userId);

// Enforce university isolation (multi-tenancy)
if (!user || user.universityId.toString() !== req.user.universityId) {
  throw new AppError('User not found', 404, 'USER_NOT_FOUND');
}

if (!user.profileVisibility) {
  throw new AppError('Profile is hidden', 403, 'PROFILE_HIDDEN');
}

res.json({
  success: true,
  data: user.getPublicProfile() // Safe for other users
});
```

Alternatively, call `authService.getPublicProfile(userId, req.user.universityId)`, which performs the university and visibility checks.

### Return Authenticated Profile to User
```javascript
const user = await User.findById(req.user.userId);

res.json({
  success: true,
  data: user.getAuthProfile() // Includes email but no tokens
});
```

## Validation Rules

### Email Validation
- **Format:** Must match regex `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`
- **Transform:** Automatically converted to lowercase
- **Uniqueness:** Unique within university (compound index with `universityId`)

### Password Validation
- **Minimum length:** 8 characters (enforced by Mongoose schema)
- **Hashing:** Automatically hashed with argon2id on save
- **Storage:** Never stored in plaintext

### Full Name Validation
- **Minimum length:** 2 characters
- **Maximum length:** 100 characters
- **Transform:** Trimmed of whitespace

### Role Validation
- **Allowed values:** `student`, `moderator`, `admin`
- **Default:** `student`
- **Enum:** Enforced by Mongoose schema

## Dependencies on Other Modules

### University Model (Academic Structure Module)
**Owned by:** Wezir.M

**Dependency:**
```javascript
universityId: {
  type: mongoose.Schema.Types.ObjectId,
  ref: 'University',
  required: true,
}
```

**Status:** University model is not yet implemented (placeholder exists)

**Impact:**
- User model can be created and tested now
- Registration endpoint will need University model to validate `universityId`
- Seed script will need to create University first, then Users

**Coordination Required:**
- Confirm University model schema includes at least: `{ _id, name, emailDomain }`
- Agree on how to validate university email domain during registration

## Testing

### Unit Tests
Location: `backend/src/modules/auth/user.model.test.js`

Run tests:
```bash
node backend/src/modules/auth/user.model.test.js
```

**Test Coverage:**
- ✅ Required field validation
- ✅ Default values (role, emailVerified, profileVisibility)
- ✅ Email format validation
- ✅ Role enum validation
- ✅ Password hashing method exists
- ✅ Public profile excludes sensitive fields
- ✅ Auth profile includes email but excludes tokens
- ✅ toJSON removes all sensitive fields
- ✅ Password field has `select: false`
- ⚠️ Timestamps (requires DB save to populate)

### Integration Tests (Future)
When test infrastructure is configured, add:
- University isolation tests (cross-university access prevention)
- Compound unique index enforcement
- Password hashing on save
- Token expiry validation
- Profile visibility enforcement

## Open Questions for Team

1. **University email domain validation:** Should domain validation happen in User model or in auth.service.js?
   - **Recommendation:** Validate in auth.service.js during registration (more flexible)

2. **Admin account creation:** How is the first Admin created for a university?
   - **Options:** Seed script, manual DB insert, or special registration endpoint?

3. **Email verification required:** Should unverified users be allowed to log in?
   - **Recommendation:** Allow login but restrict access to protected routes until verified

4. **Profile visibility enforcement:** Should hidden profiles be completely invisible or just limited?
   - **Current implementation:** Hidden profiles throw 403 error
   - **Alternative:** Show limited fields (name + role) but hide everything else

## Next Steps

1. ✅ **User model implemented** (this file)
2. ⏳ **Wait for University model** from Wezir.M (or create minimal version for testing)
3. ⏳ **Implement RefreshToken model** (for token rotation and family tracking)
4. ⏳ **Implement auth.service.js** (registration, login, token lifecycle)
5. ⏳ **Implement auth.controller.js** (route handlers)
6. ⏳ **Implement auth.routes.js** (mount endpoints)
7. ⏳ **Implement auth.middleware.js** (JWT verification, attach req.user)
8. ⏳ **Implement universityScope.middleware.js** (enforce university isolation)

## Changelog

**2024-12-16 (Fuad.S):**
- Initial User model implementation
- Added argon2id password hashing with pre-save hook
- Added compound unique index for university isolation
- Added public/auth profile methods
- Added toJSON transformation for security
- Added basic validation tests
- Documented schema, security principles, and usage examples
