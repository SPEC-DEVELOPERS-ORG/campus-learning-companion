import mongoose from 'mongoose';
import crypto from 'crypto';
import { RefreshTokenFamily } from './refreshTokenFamily.model.js';

/**
 * RefreshToken schema for Authentication module.
 *
 * Security principles:
 * - Refresh tokens stored as SHA-256 hashes (never plaintext)
 * - Token family tracking for reuse detection
 * - Automatic expiration support
 * - Revocation tracking with timestamp
 * - Efficient cleanup via indexes
 *
 * Token rotation workflow:
 * 1. User logs in → create new token family
 * 2. Client uses refresh token → rotate to new token in same family
 * 3. If reused token detected → revoke entire family
 * 4. On logout → revoke specific token
 *
 * @module RefreshToken
 */

const refreshTokenSchema = new mongoose.Schema(
  {
    tokenId: {
      type: String,
      required: [true, 'Token ID is required'],
      // JWT ID (jti claim) - unique identifier for this specific token.
      // Used for efficient token lookup during refresh/logout operations.
      // Format: UUID generated at token creation.
      // Unique index defined below in schema.index()
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User ID is required'],
      // This field references the authenticated user.
      // Never trusted from client requests.
    },

    tokenHash: {
      type: String,
      required: [true, 'Token hash is required'],
      select: false, // Never include token hash in queries by default
      // SECURITY: This field stores a HASHED refresh token, not plaintext.
      // The auth service must:
      // 1. Generate a random token (crypto.randomBytes)
      // 2. Hash it with RefreshToken.hashToken()
      // 3. Store the hash here
      // 4. Send the plaintext token to client in HttpOnly cookie
      // 5. When verifying, hash the received token and look up by hash
    },

    family: {
      type: String,
      required: [true, 'Token family is required'],
      // Family identifier for token rotation chain.
      // All tokens in a rotation chain share the same family ID.
      // When reuse is detected, entire family is revoked.
      // Format: UUID or random string generated at login.
    },

    expiresAt: {
      type: Date,
      required: [true, 'Expiration date is required'],
      // Token expiration timestamp.
      // Typically 7 days from creation.
      // Expired tokens should be cleaned up periodically.
    },

    isRevoked: {
      type: Boolean,
      default: false,
      required: true,
      // Revocation flag.
      // Set to true when:
      // - User logs out
      // - Token reuse detected (entire family)
      // - Admin revokes user's sessions
      // - Security event requires token invalidation
    },

    revokedAt: {
      type: Date,
      default: null,
      // Timestamp when token was revoked.
      // Null if token is not revoked.
      // Set automatically when isRevoked changes to true.
    },

    deviceInfo: {
      type: String,
      default: 'unknown',
      // Optional device identifier for tracking token usage.
      // Examples: 'Chrome on Windows', 'Safari on iPhone', 'Mobile App v1.2'
      // Used for security auditing and showing active sessions to users.
    },

    tokenVersion: {
      type: Number,
      default: 0,
      min: [0, 'Token version cannot be negative'],
      // Snapshot of User.tokenVersion at token creation time.
      // Used as defense-in-depth alongside the authoritative User tokenVersion.
    },

    mfaVerified: {
      type: Boolean,
      default: false,
      required: true,
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt automatically
    collection: 'refreshtokens',
  }
);

// ============================================================================
// INDEXES
// ============================================================================

/**
 * Unique index for token ID lookup.
 * Used during refresh and logout operations.
 */
refreshTokenSchema.index({ tokenId: 1 }, { unique: true });

/**
 * Partial index for active token lookup by hash.
 * Only indexes non-revoked, non-expired tokens.
 * Used during token refresh to find valid token.
 */
refreshTokenSchema.index(
  { tokenHash: 1 },
  {
    partialFilterExpression: {
      isRevoked: false,
      expiresAt: { $gt: new Date() },
    },
  }
);

/**
 * Index for token family lookup.
 * Used when revoking entire family on reuse detection.
 */
refreshTokenSchema.index({ family: 1 });

/**
 * Index for user's tokens lookup.
 * Used when revoking all user tokens (logout all, security event).
 */
refreshTokenSchema.index({ userId: 1 });

/**
 * Compound index for expired token cleanup.
 * Used by scheduled job to delete old expired tokens.
 */
refreshTokenSchema.index({ expiresAt: 1, isRevoked: 1 });

// ============================================================================
// STATIC METHODS
// ============================================================================

/**
 * Hash a refresh token using SHA-256 for secure storage.
 * This is a STATIC method - call it as RefreshToken.hashToken(token).
 *
 * Token generation and verification workflow:
 * 1. Generate: const plainToken = crypto.randomBytes(32).toString('hex');
 * 2. Hash: const tokenHash = RefreshToken.hashToken(plainToken);
 * 3. Store: await RefreshToken.create({ userId, tokenHash, family, expiresAt });
 * 4. Send: Send plainToken to client in HttpOnly cookie (never store this)
 * 5. Verify: const hashedReceived = RefreshToken.hashToken(receivedToken);
 *           const token = await RefreshToken.findOne({ tokenHash: hashedReceived });
 *
 * @param {string} token - Plaintext refresh token to hash
 * @returns {string} SHA-256 hash of the token
 */
refreshTokenSchema.statics.hashToken = function (token) {
  return crypto.createHash('sha256').update(token).digest('hex');
};

/**
 * Generate a unique token family identifier.
 * Used when creating a new token family (login).
 *
 * @returns {string} Unique family identifier (UUID format)
 */
refreshTokenSchema.statics.generateFamily = function () {
  return crypto.randomUUID();
};

/**
 * Revoke all tokens in a family.
 * Used when token reuse is detected.
 *
 * @param {string} family - Family identifier
 * @returns {Promise<number>} Number of tokens revoked
 */
refreshTokenSchema.statics.revokeFamily = async function (family, userId) {
  // Authoritative family-level revocation is a single-document atomic write.
  await RefreshTokenFamily.revokeFamily(family, userId);

  // Defense-in-depth: mark individual tokens revoked as well.
  const result = await this.updateMany(
    { family, isRevoked: false },
    {
      $set: {
        isRevoked: true,
        revokedAt: new Date(),
      },
    }
  );
  return result.modifiedCount;
};

/**
 * Revoke all tokens for a user.
 * Used for logout all sessions or security events.
 *
 * @param {ObjectId} userId - User's ID
 * @returns {Promise<number>} Number of tokens revoked
 */
refreshTokenSchema.statics.revokeAllUserTokens = async function (
  userId,
  { beforeTokenVersion } = {}
) {
  const now = new Date();
  const tokenFilter = { userId, isRevoked: false };

  // When called after a credential change, only revoke sessions issued with an
  // older credential generation. Sessions created in the meantime with the new
  // tokenVersion must survive cleanup.
  if (Number.isInteger(beforeTokenVersion)) {
    tokenFilter.$or = [
      { tokenVersion: { $lt: beforeTokenVersion } },
      { tokenVersion: { $exists: false } },
    ];
  }

  // Family discovery must not filter on the per-token isRevoked flag:
  // a family whose tokens were all revoked individually still needs its
  // family document revoked. The version boundary still applies here so
  // families with surviving sessions are not revoked.
  const discoveryFilter = { userId };
  if (Number.isInteger(beforeTokenVersion)) {
    discoveryFilter.$or = [
      { tokenVersion: { $lt: beforeTokenVersion } },
      { tokenVersion: { $exists: false } },
    ];
  }

  const families = await this.distinct('family', discoveryFilter);

  if (families.length > 0) {
    await RefreshTokenFamily.updateMany(
      { familyId: { $in: families }, revokedAt: null },
      { $set: { revokedAt: now } }
    );
  }

  const result = await this.updateMany(tokenFilter, {
    $set: {
      isRevoked: true,
      revokedAt: now,
    },
  });
  return result.modifiedCount;
};

/**
 * Delete expired tokens.
 * Used by scheduled cleanup job.
 *
 * @param {Date} [before=now] - Delete tokens expired before this date
 * @returns {Promise<number>} Number of tokens deleted
 */
refreshTokenSchema.statics.cleanupExpired = async function (before = new Date()) {
  const result = await this.deleteMany({
    expiresAt: { $lt: before },
  });
  return result.deletedCount;
};

// ============================================================================
// INSTANCE METHODS
// ============================================================================

/**
 * Check if token is valid (not revoked and not expired).
 *
 * @returns {boolean} True if token is valid
 */
refreshTokenSchema.methods.isValid = function () {
  return !this.isRevoked && this.expiresAt > new Date();
};

/**
 * Check if token is expired.
 *
 * @returns {boolean} True if token is expired
 */
refreshTokenSchema.methods.isExpired = function () {
  return this.expiresAt <= new Date();
};

/**
 * Revoke this token.
 *
 * @returns {Promise<void>}
 */
refreshTokenSchema.methods.revoke = async function () {
  this.isRevoked = true;
  this.revokedAt = new Date();
  await this.save();
};

// ============================================================================
// MIDDLEWARE HOOKS
// ============================================================================

/**
 * Pre-save hook: Set revokedAt timestamp when token is revoked.
 */
refreshTokenSchema.pre('save', function (next) {
  // If token is being revoked and revokedAt is not set, set it now
  if (this.isModified('isRevoked') && this.isRevoked && !this.revokedAt) {
    this.revokedAt = new Date();
  }
  next();
});

/**
 * Transform output: Remove tokenHash from JSON responses.
 * This runs automatically when token is converted to JSON (res.json()).
 */
refreshTokenSchema.methods.toJSON = function () {
  const tokenObject = this.toObject();

  // Remove sensitive fields that should NEVER be exposed
  delete tokenObject.tokenHash;
  delete tokenObject.__v;

  return tokenObject;
};

// ============================================================================
// MODEL EXPORT
// ============================================================================

export const RefreshToken = mongoose.model('RefreshToken', refreshTokenSchema);
