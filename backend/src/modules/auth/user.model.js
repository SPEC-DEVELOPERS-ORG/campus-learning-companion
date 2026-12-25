import mongoose from 'mongoose';
import argon2 from 'argon2';
import crypto from 'crypto';
import { ROLES } from '../../shared/constants/roles.js';

/**
 * User schema for Authentication & Profile module.
 *
 * Security principles:
 * - University isolation enforced via compound unique index (universityId + email)
 * - Password hashed with argon2id (never stored in plaintext)
 * - Verification and reset tokens stored as hashes (never plaintext)
 * - Email verification required before full access
 * - Profile visibility controls public/private fields
 * - Private tokens never exposed in toJSON
 *
 * @module User
 */

const accountDeletionRequestSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'cancelled'],
      default: 'pending',
      required: true,
    },
    reason: {
      type: String,
      trim: true,
      maxlength: [500, 'Reason cannot exceed 500 characters'],
      default: null,
    },
    requestedAt: {
      type: Date,
      required: true,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters'],
      maxlength: [100, 'Full name cannot exceed 100 characters'],
    },

    email: {
      type: String,
      required: [true, 'Email is required'],
      lowercase: true,
      trim: true,
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        'Please provide a valid email address',
      ],
      // Unique constraint enforced by compound index with universityId (see below)
    },

    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [8, 'Password must be at least 8 characters'],
      select: false, // Never include password in queries by default
    },

    role: {
      type: String,
      enum: {
        values: Object.values(ROLES),
        message: '{VALUE} is not a valid role',
      },
      default: ROLES.STUDENT,
      required: true,
      // IMPORTANT: During registration, the auth service MUST explicitly set role to ROLES.STUDENT.
      // Never trust a client-provided role value. Only admins can assign moderator/admin roles.
    },

    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: [true, 'University ID is required'],
      // This field is NEVER trusted from client requests in protected routes.
      // It must come from the authenticated token context (req.user.universityId).
    },

    emailVerified: {
      type: Boolean,
      default: false,
      required: true,
    },

    emailVerificationToken: {
      type: String,
      default: null,
      select: false, // Private token hash, never expose in queries
      // SECURITY: This field stores a HASHED token, not plaintext.
      // The auth service must:
      // 1. Generate a random token (crypto.randomBytes)
      // 2. Hash it with crypto.createHash('sha256')
      // 3. Store the hash here
      // 4. Send the plaintext token to the user's email
      // 5. When verifying, hash the received token and compare
    },

    emailVerificationExpires: {
      type: Date,
      default: null,
      select: false,
    },

    emailVerificationPendingToken: {
      type: String,
      default: null,
      select: false,
    },

    emailVerificationPendingExpires: {
      type: Date,
      default: null,
      select: false,
    },

    passwordResetToken: {
      type: String,
      default: null,
      select: false, // Private token hash, never expose in queries
      // SECURITY: This field stores a HASHED token, not plaintext.
      // The auth service must:
      // 1. Generate a random token (crypto.randomBytes)
      // 2. Hash it with crypto.createHash('sha256')
      // 3. Store the hash here
      // 4. Send the plaintext token to the user's email
      // 5. When verifying, hash the received token and compare
    },

    passwordResetExpires: {
      type: Date,
      default: null,
      select: false,
    },

    passwordResetPendingToken: {
      type: String,
      default: null,
      select: false,
    },

    passwordResetPendingExpires: {
      type: Date,
      default: null,
      select: false,
    },

    profileVisibility: {
      type: Boolean,
      default: true,
      required: true,
      // true = profile is visible to other university members
      // false = profile is hidden (only visible to self and admins)
    },

    tokenVersion: {
      type: Number,
      default: 0,
      min: [0, 'Token version cannot be negative'],
      // Incremented on password reset to invalidate all previously issued
      // access and refresh tokens for this user.
    },

    mfaEnabled: {
      type: Boolean,
      default: false,
      required: true,
    },

    mfaSecret: {
      type: String,
      default: null,
      select: false,
    },

    mfaPendingSecret: {
      type: String,
      default: null,
      select: false,
    },

    mfaRecoveryCodes: {
      type: [String],
      default: [],
      select: false,
    },

    mfaEnabledAt: {
      type: Date,
      default: null,
    },

    mfaLastUsedTimeStep: {
      type: Number,
      default: -1,
      select: false,
    },

    accountDeletionRequest: {
      type: accountDeletionRequestSchema,
      default: null,
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt automatically
    collection: 'users',
  }
);

// ============================================================================
// INDEXES
// ============================================================================

/**
 * Compound unique index: email is unique within a university.
 * This enforces university isolation at the database level.
 *
 * Example:
 * - fuad@ju.edu.et at Jimma University (universityId=A) ✓
 * - fuad@ju.edu.et at Addis Ababa University (universityId=B) ✓
 * - fuad@ju.edu.et at Jimma University (universityId=A) again ✗ (duplicate)
 */
userSchema.index({ universityId: 1, email: 1 }, { unique: true });

/**
 * Partial index for email verification token lookup.
 * Only indexes documents where emailVerificationToken is a string.
 * Used when user clicks verification link.
 */
userSchema.index(
  { emailVerificationToken: 1 },
  {
    partialFilterExpression: {
      emailVerificationToken: { $type: 'string' },
    },
  }
);

/**
 * Partial index for password reset token lookup.
 * Only indexes documents where passwordResetToken is a string.
 * Used when user clicks password reset link.
 */
userSchema.index(
  { passwordResetToken: 1 },
  {
    partialFilterExpression: {
      passwordResetToken: { $type: 'string' },
    },
  }
);

/**
 * Index for university-scoped queries.
 * Used when listing/searching users within a university.
 */
userSchema.index({ universityId: 1, role: 1 });

// ============================================================================
// INSTANCE METHODS
// ============================================================================

/**
 * Hash a token using SHA-256 for secure storage.
 * This is a STATIC method - call it as User.hashToken(token).
 *
 * Token generation and verification workflow:
 * 1. Generate: const plainToken = crypto.randomBytes(32).toString('hex');
 * 2. Hash: const hashedToken = User.hashToken(plainToken);
 * 3. Store: user.emailVerificationToken = hashedToken; await user.save();
 * 4. Send: Send plainToken to user's email (never store this)
 * 5. Verify: const hashedReceived = User.hashToken(receivedToken);
 *           const user = await User.findOne({ emailVerificationToken: hashedReceived });
 *
 * @param {string} token - Plaintext token to hash
 * @returns {string} SHA-256 hash of the token
 */
userSchema.statics.hashToken = function (token) {
  return crypto.createHash('sha256').update(token).digest('hex');
};

/**
 * Hash password using argon2id.
 * This is a STATIC method - call it as User.hashPassword(password).
 * Used when password needs to be hashed outside of the save hook.
 *
 * @param {string} password - Plaintext password
 * @returns {Promise<string>} Hashed password
 */
userSchema.statics.hashPassword = async function (password) {
  return await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456, // 19 MiB
    timeCost: 2,
    parallelism: 1,
  });
};

/**
 * Hash password using argon2id before saving to database.
 *
 * @param {string} password - Plaintext password
 * @returns {Promise<string>} Hashed password
 */
userSchema.methods.hashPassword = async function (password) {
  return await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456, // 19 MiB
    timeCost: 2,
    parallelism: 1,
  });
};

/**
 * Verify password against stored hash using argon2.
 *
 * @param {string} candidatePassword - Plaintext password to verify
 * @returns {Promise<boolean>} True if password matches
 */
userSchema.methods.verifyPassword = async function (candidatePassword) {
  try {
    return await argon2.verify(this.password, candidatePassword);
  } catch (err) {
    return false;
  }
};

/**
 * Get public profile fields (safe for display to other users).
 * Never exposes email, password, or private tokens.
 *
 * IMPORTANT: Caller MUST enforce authorization before returning this profile:
 * - If profileVisibility is false, only return to the user themselves or admins
 * - Always check that the requesting user is from the same university
 * - Never expose profiles across university boundaries
 *
 * @returns {object} Public profile fields
 */
userSchema.methods.getPublicProfile = function () {
  return {
    id: this._id,
    fullName: this.fullName,
    role: this.role,
    universityId: this.universityId,
    profileVisibility: this.profileVisibility,
    createdAt: this.createdAt,
  };
};

/**
 * Get authenticated user profile (includes own email but no private tokens).
 * Used for /me endpoint.
 *
 * @returns {object} Authenticated user profile
 */
userSchema.methods.getAuthProfile = function () {
  return {
    id: this._id,
    fullName: this.fullName,
    email: this.email,
    role: this.role,
    universityId: this.universityId,
    emailVerified: this.emailVerified,
    profileVisibility: this.profileVisibility,
    mfaEnabled: this.mfaEnabled,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

// ============================================================================
// MIDDLEWARE HOOKS
// ============================================================================

/**
 * Pre-save hook: Hash password if it has been modified.
 * This runs automatically before every user.save().
 */
userSchema.pre('save', async function (next) {
  // Only hash the password if it has been modified (or is new)
  if (!this.isModified('password')) {
    return next();
  }

  try {
    this.password = await this.hashPassword(this.password);
    next();
  } catch (err) {
    next(err);
  }
});

/**
 * Transform output: Remove password and private tokens from JSON responses.
 * This runs automatically when user is converted to JSON (res.json()).
 */
userSchema.methods.toJSON = function () {
  const userObject = this.toObject();

  // Remove sensitive fields that should NEVER be exposed
  delete userObject.password;
  delete userObject.emailVerificationToken;
  delete userObject.emailVerificationExpires;
  delete userObject.emailVerificationPendingToken;
  delete userObject.emailVerificationPendingExpires;
  delete userObject.passwordResetToken;
  delete userObject.passwordResetExpires;
  delete userObject.passwordResetPendingToken;
  delete userObject.passwordResetPendingExpires;
  delete userObject.tokenVersion;
  delete userObject.mfaSecret;
  delete userObject.mfaPendingSecret;
  delete userObject.mfaRecoveryCodes;
  delete userObject.mfaLastUsedTimeStep;
  delete userObject.__v;

  return userObject;
};

// ============================================================================
// MODEL EXPORT
// ============================================================================

export const User = mongoose.model('User', userSchema);
