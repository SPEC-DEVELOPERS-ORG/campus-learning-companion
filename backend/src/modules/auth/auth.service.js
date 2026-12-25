/**
 * AUTH SERVICE
 * Business logic for authentication operations.
 *
 * SECURITY PRINCIPLES:
 * 1. JWT Access Token: Short-lived (15m), stateless, carries { userId, role, universityId }
 * 2. JWT Refresh Token: Long-lived (7d), stateful (stored in DB), supports rotation
 * 3. Token Family: UUID tracking for detecting token reuse attacks
 * 4. University Isolation: All tokens scoped to user's universityId
 * 5. Email/Password Reset Tokens: SHA-256 hashed in database
 *
 * TOKEN ROTATION FLOW:
 * 1. Client sends refresh token to /refresh
 * 2. Service validates token and finds entry in DB
 * 3. If token already used (isRevoked), revoke entire family (reuse attack)
 * 4. If valid, mark current token as used, issue new refresh token in same family
 * 5. Return new access + refresh token pair
 *
 * DEPENDENCIES:
 * - User model (password hashing, token generation, profile methods)
 * - RefreshToken model (token rotation, family tracking, reuse detection)
 * - jsonwebtoken (JWT signing and verification)
 * - crypto (SHA-256 hashing for email/password tokens)
 */

import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import argon2 from 'argon2';
import { User } from './user.model.js';
import { RefreshToken } from './refreshToken.model.js';
import { RefreshTokenFamily } from './refreshTokenFamily.model.js';
import { University } from '../academic/university.model.js';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/AppError.js';
import { logger } from '../../shared/utils/logger.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { ROLES } from '../../shared/constants/roles.js';
import {
  ACTIVITY_ACTIONS,
  recordActivity,
  recordActivityBestEffort,
  sanitizeDiagnosticRequestId,
  sanitizeDiagnosticUniversityId,
} from '../../shared/services/activityLog.service.js';
import {
  buildOtpauthUrl,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotp,
} from './totp.js';
import { decryptMfaSecret, encryptMfaSecret } from './mfa.crypto.js';

const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$jO3W87675zwu+QBnHn53Rg$F/LYlWln5Iw8/+rqmucHTlseJifyZRIYKUKRozhBX8M';

/**
 * Return active universities that allow this email address.
 * Used for simplified authentication flow where users don't manually enter universityId.
 *
 * @param {string} email - User email address
 * @returns {Promise<{ universities: Array<Object> }>}
 *
 * SECURITY:
 * - Response depends only on university domain policy, never on account existence
 * - Prevents user/account enumeration via this endpoint
 */
export async function checkEmail(email) {
  const allowedUniversities = await University.findByEmailDomain(email);

  return {
    universities: allowedUniversities.map(uni => ({
      id: uni._id.toString(),
      name: uni.name,
      shortName: uni.shortName,
      logo: uni.logo,
    })),
  };
}

/**
 * Register a new user and generate email verification token.
 *
 * @param {Object} data - Registration data
 * @param {string} data.email - User email (university-scoped)
 * @param {string} data.password - Plain text password (will be hashed)
 * @param {string} data.fullName - User full name
 * @param {string} data.universityId - University ObjectId
 * @returns {Promise<{ user: Object, verificationToken: string }>}
 * @throws {AppError} 400 - If email already exists or not allowed by university policy
 *
 * SECURITY:
 * - Enforces university email policy (allowPersonalEmails setting)
 * - Password hashed with Argon2id before storage
 * - Email verification token stored as SHA-256 hash
 * - Return raw token to caller (for email sending)
 */
export async function register({ email, password, fullName, universityId }) {
  // Check if user already exists (university-scoped unique index enforces this)
  const existingUser = await User.findOne({ email, universityId });
  if (existingUser) {
    throw new AppError(
      'User with this email already exists in this university',
      HTTP_STATUS.BAD_REQUEST,
      'USER_ALREADY_EXISTS'
    );
  }

  // Verify university exists and email is allowed by university policy
  const university = await University.findById(universityId);
  if (!university || !university.isActive) {
    throw new AppError(
      'University not found',
      HTTP_STATUS.BAD_REQUEST,
      'UNIVERSITY_NOT_FOUND'
    );
  }

  if (!university.isEmailAllowed(email)) {
    throw new AppError(
      `This university requires a ${university.emailDomain} email address`,
      HTTP_STATUS.BAD_REQUEST,
      'EMAIL_NOT_ALLOWED'
    );
  }

  // Re-check admission immediately before the write so a university that
  // closes enrollment cannot accept a registration that started earlier.
  const universityStillOpen = await University.findById(universityId);
  if (!universityStillOpen || !universityStillOpen.isActive) {
    throw new AppError(
      'University not found',
      HTTP_STATUS.BAD_REQUEST,
      'UNIVERSITY_NOT_FOUND'
    );
  }
  if (!universityStillOpen.isEmailAllowed(email)) {
    throw new AppError(
      `This university requires a ${universityStillOpen.emailDomain} email address`,
      HTTP_STATUS.BAD_REQUEST,
      'EMAIL_NOT_ALLOWED'
    );
  }

  // Generate email verification token (random 32-byte hex)
  const verificationToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = User.hashToken(verificationToken);

  // Create user with hashed password and hashed token
  const user = new User({
    email,
    password, // Will be hashed by pre-save hook
    fullName,
    role: ROLES.STUDENT, // Never trust a client-provided role
    universityId,
    emailVerificationToken: tokenHash,
    emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
  });

  try {
    await user.save();
  } catch (err) {
    if (err && err.code === 11000) {
      throw new AppError(
        'User with this email already exists in this university',
        HTTP_STATUS.BAD_REQUEST,
        'USER_ALREADY_EXISTS'
      );
    }
    throw err;
  }

  // Return user and raw token (caller will send via email)
  return {
    user: {
      id: user._id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      universityId: user.universityId,
      emailVerified: user.emailVerified,
    },
    verificationToken,
  };
}

/**
 * Verify user email with verification token.
 *
 * @param {string} token - Raw verification token from email link
 * @returns {Promise<Object>} User object
 * @throws {AppError} 400 - If token invalid or expired
 *
 * SECURITY:
 * - Token hash comparison (constant-time via MongoDB query)
 * - Token expiry enforcement
 * - Token cleared after successful verification
 * - Atomic update prevents race conditions (e.g., multiple simultaneous verifications)
 */
export async function verifyEmail(token, { password } = {}) {
  if (!password) {
    throw new AppError(
      'A password is required to complete email verification',
      HTTP_STATUS.BAD_REQUEST,
      'PASSWORD_REQUIRED'
    );
  }

  const tokenHash = User.hashToken(token);
  // The mailbox owner chooses the credential at redemption time. This prevents
  // a registration submitter from choosing a password for someone else's email.
  const hashedPassword = await User.hashPassword(password);

  // Look up the user by token (read-only) so the university policy can be
  // enforced before the token is consumed.
  const tokenCandidate = await User.findOne(
    { emailVerificationToken: tokenHash },
    'universityId email'
  );
  if (!tokenCandidate) {
    throw new AppError(
      'Invalid or expired verification token',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_VERIFICATION_TOKEN'
    );
  }

  const candidateUniversity = await University.findById(tokenCandidate.universityId);
  if (!candidateUniversity || !candidateUniversity.isActive) {
    throw new AppError(
      'University not found',
      HTTP_STATUS.BAD_REQUEST,
      'UNIVERSITY_NOT_FOUND'
    );
  }
  if (!candidateUniversity.isEmailAllowed(tokenCandidate.email)) {
    throw new AppError(
      `This university requires a ${candidateUniversity.emailDomain} email address`,
      HTTP_STATUS.BAD_REQUEST,
      'EMAIL_NOT_ALLOWED'
    );
  }

  // Atomically verify email, replace the credential, and clear token
  // Prevents race conditions where multiple requests could verify simultaneously
  const user = await User.findOneAndUpdate(
    {
      emailVerificationToken: tokenHash,
      emailVerificationExpires: { $gt: new Date() },
      emailVerified: false, // Only verify once
    },
    {
      $set: {
        emailVerified: true,
        password: hashedPassword,
      },
      $unset: {
        emailVerificationToken: 1,
        emailVerificationExpires: 1,
        emailVerificationPendingToken: 1,
        emailVerificationPendingExpires: 1,
        passwordResetToken: 1,
        passwordResetExpires: 1,
        passwordResetPendingToken: 1,
        passwordResetPendingExpires: 1,
      },
    },
    {
      new: true, // Return updated document
      runValidators: false // Skip validators for performance
    }
  );

  if (!user) {
    throw new AppError(
      'Invalid or expired verification token',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_VERIFICATION_TOKEN'
    );
  }

  const university = await University.findById(user.universityId);
  if (!university || !university.isActive) {
    throw new AppError(
      'University not found',
      HTTP_STATUS.BAD_REQUEST,
      'UNIVERSITY_NOT_FOUND'
    );
  }
  if (!university.isEmailAllowed(user.email)) {
    throw new AppError(
      `This university requires a ${university.emailDomain} email address`,
      HTTP_STATUS.BAD_REQUEST,
      'EMAIL_NOT_ALLOWED'
    );
  }

  return {
    id: user._id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    universityId: user.universityId,
    emailVerified: user.emailVerified,
  };
}

/**
 * Authenticate user and issue access + refresh tokens.
 *
 * @param {Object} data - Login credentials
 * @param {string} data.email - User email
 * @param {string} data.password - Plain text password
 * @param {string} data.universityId - University ObjectId (for isolation)
 * @param {string} [data.deviceInfo] - Optional device identifier (for token tracking)
 * @returns {Promise<{ user: Object, accessToken: string, refreshToken: string }>}
 * @throws {AppError} 401 - If credentials invalid or email not verified
 *
 * SECURITY:
 * - University-scoped authentication (email+universityId)
 * - Argon2id password verification
 * - Email verification enforcement
 * - Token family created for refresh token rotation
 */
export async function login({ email, password, universityId, deviceInfo }, activityContext = {}) {
  // Find user by email and university
  const user = await User.findOne({ email, universityId }).select('+password');
  if (!user) {
    // Perform a dummy Argon2 verification so missing accounts are not
    // distinguishable from wrong passwords by response timing.
    try {
      await argon2.verify(DUMMY_PASSWORD_HASH, password);
    } catch {
      // Ignore dummy verification errors and return the generic auth error below.
    }
    logger.warn('Authentication failed for unknown account', {
      event: 'AUTH_LOGIN_UNKNOWN_USER',
      reason: 'INVALID_CREDENTIALS',
      universityId: sanitizeDiagnosticUniversityId(universityId),
      requestId: sanitizeDiagnosticRequestId(activityContext?.requestId),
    });
    throw new AppError('Invalid credentials', HTTP_STATUS.UNAUTHORIZED, 'INVALID_CREDENTIALS');
  }

  // Verify password
  const isPasswordValid = await user.verifyPassword(password);
  if (!isPasswordValid) {
    recordActivityBestEffort({
      universityId: user.universityId,
      actorUserId: user._id,
      action: ACTIVITY_ACTIONS.LOGIN_FAILED,
      targetType: 'User',
      targetId: user._id,
      reason: 'INVALID_CREDENTIALS',
      context: activityContext,
    });
    throw new AppError('Invalid credentials', HTTP_STATUS.UNAUTHORIZED, 'INVALID_CREDENTIALS');
  }

  // Enforce email verification
  if (!user.emailVerified) {
    recordActivityBestEffort({
      universityId: user.universityId,
      actorUserId: user._id,
      action: ACTIVITY_ACTIONS.LOGIN_FAILED,
      targetType: 'User',
      targetId: user._id,
      reason: 'EMAIL_NOT_VERIFIED',
      context: activityContext,
    });
    throw new AppError(
      'Email not verified. Please verify your email before logging in.',
      HTTP_STATUS.UNAUTHORIZED,
      'EMAIL_NOT_VERIFIED'
    );
  }

  const university = await University.findById(universityId);
  if (!university || !university.isActive) {
    throw new AppError(
      'University not found',
      HTTP_STATUS.BAD_REQUEST,
      'UNIVERSITY_NOT_FOUND'
    );
  }
  if (!university.isEmailAllowed(user.email)) {
    throw new AppError(
      `This university requires a ${university.emailDomain} email address`,
      HTTP_STATUS.BAD_REQUEST,
      'EMAIL_NOT_ALLOWED'
    );
  }

  if (user.role === ROLES.ADMIN) {
    const purpose = user.mfaEnabled ? 'mfa_login' : 'mfa_enrollment';
    return {
      user: {
        id: user._id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        universityId: user.universityId,
        emailVerified: user.emailVerified,
      },
      mfaRequired: user.mfaEnabled,
      mfaEnrollmentRequired: !user.mfaEnabled,
      mfaToken: signMfaToken(user, purpose),
    };
  }

  // Generate token pair (access + refresh)
  const { accessToken, refreshToken, refreshTokenDoc } = await generateTokenPair(user, deviceInfo);

  return {
    user: {
      id: user._id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      universityId: user.universityId,
      emailVerified: user.emailVerified,
    },
    accessToken,
    refreshToken,
    refreshTokenExpiresAt: refreshTokenDoc.expiresAt,
  };
}

/**
 * Rotate refresh token and issue new access token.
 *
 * @param {string} token - Current refresh token (JWT)
 * @returns {Promise<{ accessToken: string, refreshToken: string }>}
 * @throws {AppError} 401 - If token invalid, expired, or reused (family revoked)
 *
 * SECURITY:
 * - Token family tracking for reuse detection
 * - If token already used, revoke entire family (reuse attack)
 * - Mark old token as revoked, issue new token in same family
 * - New token extends expiry (sliding window)
 */
async function recordRefreshTokenFamilyActivity({
  universityId,
  actorUserId,
  action,
  familyId,
  reason,
  context,
}) {
  if (!familyId) {
    return;
  }

  let family;
  try {
    family = await RefreshTokenFamily.findOne({ familyId }).select('_id').lean();
  } catch {
    logger.error('Failed to resolve refresh token family for activity log', {
      event: 'ACTIVITY_FAMILY_LOOKUP_FAILED',
      action,
    });
    return;
  }

  if (!family?._id) {
    return;
  }

  await recordActivity({
    universityId,
    actorUserId,
    action,
    targetType: 'RefreshTokenFamily',
    targetId: family._id,
    reason,
    context,
  });
}

export async function refresh(token, activityContext = {}) {
  // Verify JWT signature and extract payload
  let payload;
  try {
    payload = jwt.verify(token, env.jwtRefreshSecret);
  } catch (err) {
    throw new AppError('Invalid or expired refresh token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_REFRESH_TOKEN');
  }

  const { jti: tokenId, userId, universityId, mfaVerified: claimMfaVerified } = payload;
  if (!tokenId || !userId || !universityId) {
    throw new AppError('Invalid or expired refresh token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_REFRESH_TOKEN');
  }

  const claimVersion = parseTokenVersionClaim(payload.tkv);
  if (claimVersion === null) {
    throw new AppError('Invalid or expired refresh token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_REFRESH_TOKEN');
  }

  // Check the university before claiming the token so a transient lookup
  // failure leaves the session and refresh token usable. Revoke the family
  // only when the university is definitely missing or inactive.
  try {
    await assertUniversityActive(universityId);
  } catch (error) {
    if (error instanceof AppError && error.code === 'UNIVERSITY_NOT_FOUND') {
      const existingToken = await RefreshToken.findOne({ tokenId });
      if (existingToken) {
        await RefreshToken.revokeFamily(existingToken.family, existingToken.userId);
      }
    }
    throw error;
  }

  // Atomically claim the refresh token (prevents race conditions)
  // Uses findOneAndUpdate to ensure only one concurrent request can claim the token
  const tokenDoc = await RefreshToken.findOneAndUpdate(
    {
      tokenId,
      isRevoked: false,
      expiresAt: { $gt: new Date() }
    },
    {
      $set: {
        isRevoked: true,
        revokedAt: new Date()
      }
    },
    {
      new: false // Return the document before update
    }
  );

  // If no document found, token was already used, expired, or doesn't exist
  if (!tokenDoc) {
    // Try to find the token to determine the specific error
    const existingToken = await RefreshToken.findOne({ tokenId });

    if (!existingToken) {
      throw new AppError('Refresh token not found', HTTP_STATUS.UNAUTHORIZED, 'REFRESH_TOKEN_NOT_FOUND');
    }

    if (existingToken.isRevoked) {
      // Token was already used - reuse attack detected
      await RefreshToken.revokeFamily(existingToken.family, existingToken.userId);
      await recordRefreshTokenFamilyActivity({
        universityId: payload.universityId,
        actorUserId: existingToken.userId,
        action: ACTIVITY_ACTIONS.TOKEN_REUSE_DETECTED,
        familyId: existingToken.family,
        reason: 'REVOKED_TOKEN_REUSE',
        context: activityContext,
      });
      throw new AppError(
        'Token reuse detected. All tokens in this family have been revoked.',
        HTTP_STATUS.UNAUTHORIZED,
        'TOKEN_REUSE_DETECTED'
      );
    }

    if (existingToken.isExpired()) {
      throw new AppError('Refresh token expired', HTTP_STATUS.UNAUTHORIZED, 'REFRESH_TOKEN_EXPIRED');
    }

    // Fallback error
    throw new AppError('Refresh token not valid', HTTP_STATUS.UNAUTHORIZED, 'INVALID_REFRESH_TOKEN');
  }

  // Authoritative family check: a revoked (or missing) family invalidates all tokens.
  const familyActive = await RefreshTokenFamily.isActive(tokenDoc.family);
  if (!familyActive) {
    await RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId);
    await recordRefreshTokenFamilyActivity({
      universityId: payload.universityId,
      actorUserId: tokenDoc.userId,
      action: ACTIVITY_ACTIONS.TOKEN_REUSE_DETECTED,
      familyId: tokenDoc.family,
      reason: 'FAMILY_REVOKED',
      context: activityContext,
    });
    throw new AppError(
      'Token reuse detected. All tokens in this family have been revoked.',
      HTTP_STATUS.UNAUTHORIZED,
      'TOKEN_REUSE_DETECTED'
    );
  }

  const user = await User.findById(tokenDoc.userId);

  // Handle case where user no longer exists (deleted account)
  if (!user) {
    await RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId);
    throw new AppError('User account no longer exists', HTTP_STATUS.UNAUTHORIZED, 'USER_NOT_FOUND');
  }

  if (user._id.toString() !== userId || user.universityId.toString() !== universityId) {
    await RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId);
    throw new AppError('Token user mismatch', HTTP_STATUS.UNAUTHORIZED, 'TOKEN_USER_MISMATCH');
  }

  const currentVersion = normalizeStoredTokenVersion(user.tokenVersion);
  const snapshotVersion = normalizeStoredTokenVersion(tokenDoc.tokenVersion);
  if (claimVersion !== currentVersion || snapshotVersion !== currentVersion) {
    await RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId);
    throw new AppError(
      'Session has been invalidated. Please log in again.',
      HTTP_STATUS.UNAUTHORIZED,
      'TOKEN_REVOKED'
    );
  }

  if (user.role === ROLES.ADMIN) {
    if (!user.mfaEnabled) {
      await RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId);
      throw new AppError(
        'MFA enrollment is required for Admin accounts.',
        HTTP_STATUS.UNAUTHORIZED,
        'MFA_ENROLLMENT_REQUIRED'
      );
    }

    if (claimMfaVerified !== true || tokenDoc.mfaVerified !== true) {
      await RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId);
      throw new AppError(
        'MFA verification is required for Admin accounts.',
        HTTP_STATUS.UNAUTHORIZED,
        'MFA_REQUIRED'
      );
    }
  }

  // Generate new token pair in same family
  // Token is already marked as revoked by the atomic update above
  const { accessToken, refreshToken: newRefreshToken, refreshTokenDoc } = await generateTokenPair(
    user,
    tokenDoc.deviceInfo,
    tokenDoc.family, // Reuse same family
    { mfaVerified: user.role === ROLES.ADMIN }
  );

  // Re-check family after successor creation to narrow the race window with revocation.
  const familyStillActive = await RefreshTokenFamily.isActive(tokenDoc.family);
  if (!familyStillActive) {
    await RefreshToken.updateOne(
      { _id: refreshTokenDoc._id },
      { $set: { isRevoked: true, revokedAt: new Date() } }
    );
    await recordRefreshTokenFamilyActivity({
      universityId: payload.universityId,
      actorUserId: tokenDoc.userId,
      action: ACTIVITY_ACTIONS.TOKEN_REUSE_DETECTED,
      familyId: tokenDoc.family,
      reason: 'FAMILY_REVOKED_DURING_ROTATION',
      context: activityContext,
    });
    throw new AppError(
      'Token reuse detected. All tokens in this family have been revoked.',
      HTTP_STATUS.UNAUTHORIZED,
      'TOKEN_REUSE_DETECTED'
    );
  }

  await recordRefreshTokenFamilyActivity({
    universityId: payload.universityId,
    actorUserId: tokenDoc.userId,
    action: ACTIVITY_ACTIONS.TOKEN_REFRESHED,
    familyId: tokenDoc.family,
    context: activityContext,
  });

  return {
    accessToken,
    refreshToken: newRefreshToken,
    refreshTokenExpiresAt: refreshTokenDoc.expiresAt,
  };
}

/**
 * Logout user by revoking the refresh-token session (family).
 *
 * @param {string} token - Refresh token identifying the session
 * @returns {Promise<void>}
 * @throws {AppError} 401 - If token not found
 *
 * SECURITY:
 * - Revokes the whole token family for this device session, not just the
 *   presented credential. Rotation issues a successor token, so revoking only
 *   the presented token would leave the active successor usable.
 * - Other devices use separate families and remain logged in.
 */
export async function logout(token, activityContext = {}) {
  // Verify JWT signature
  let payload;
  try {
    payload = jwt.verify(token, env.jwtRefreshSecret);
  } catch (err) {
    throw new AppError('Invalid refresh token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_REFRESH_TOKEN');
  }

  const { jti: tokenId } = payload;

  // Find token
  const tokenDoc = await RefreshToken.findOne({ tokenId });
  if (!tokenDoc) {
    throw new AppError('Refresh token not found', HTTP_STATUS.UNAUTHORIZED, 'REFRESH_TOKEN_NOT_FOUND');
  }

  // End the session: revoke the family so the rotated successor is invalidated too.
  await RefreshToken.revokeFamily(tokenDoc.family, tokenDoc.userId);

  await recordRefreshTokenFamilyActivity({
    universityId: payload.universityId,
    actorUserId: tokenDoc.userId,
    action: ACTIVITY_ACTIONS.LOGOUT,
    familyId: tokenDoc.family,
    context: activityContext,
  });
}

/**
 * Resend email verification token.
 *
 * @param {Object} data
 * @param {string} data.email - User email
 * @param {string} data.universityId - University ObjectId
 * @returns {Promise<{ user: Object, verificationToken: string }>}
 *
 * SECURITY:
 * - Token stored as SHA-256 hash
 * - Return raw token to caller (for email sending)
 * - Token expires in 24 hours
 * - Returns generic success for all emails (prevents user enumeration)
 * - Only generates token for unverified users
 * - Invalidates previous verification token
 */
/**
 * Build a filter matching the observed credential generation.
 *
 * Legacy records without tokenVersion are treated as version 0.
 *
 * @param {*} value - Observed tokenVersion
 * @returns {Object} MongoDB filter fragment
 */
function buildTokenVersionFilter(value) {
  const version = normalizeStoredTokenVersion(value);
  if (version === 0) {
    return {
      $or: [
        { tokenVersion: 0 },
        { tokenVersion: null },
        { tokenVersion: { $exists: false } },
      ],
    };
  }
  return { tokenVersion: version };
}

/**
 * Stage a newly generated delivery token while leaving the previously
 * delivered token active until delivery succeeds.
 *
 * Staging is conditional on the observed active token and credential
 * generation. If the token or credential generation changed meanwhile,
 * this request must not replace or resurrect anything.
 *
 * @param {Object} user - User document observed before token generation
 * @param {string} tokenHash - Hash of the new token
 * @param {Date} expires - Expiry for the new token
 * @param {string} tokenField - Active token hash field
 * @param {string} pendingTokenField - Pending token hash field
 * @param {string} pendingExpiresField - Pending expiry field
 * @returns {Promise<boolean>} Whether the token was staged
 */
async function stageDeliveryToken(
  user,
  tokenHash,
  expires,
  tokenField,
  pendingTokenField,
  pendingExpiresField
) {
  const observedToken = user[tokenField] ?? null;
  const result = await User.updateOne(
    {
      _id: user._id,
      [tokenField]: observedToken,
      ...buildTokenVersionFilter(user.tokenVersion),
    },
    {
      $set: {
        [pendingTokenField]: tokenHash,
        [pendingExpiresField]: expires,
      },
    }
  );
  return result.matchedCount === 1;
}

/**
 * Promote a delivered token to active.
 *
 * Activation is conditional on the credential generation (and any extra
 * predicate), so a reset/credential change that happened during delivery
 * cannot be undone by this request. The previous active token remains
 * untouched on failure.
 *
 * @param {Object} user - User document observed before token generation
 * @param {string} tokenHash - Hash of the delivered token
 * @param {Date} expires - Expiry for the delivered token
 * @param {string} tokenField - Active token hash field
 * @param {string} expiresField - Active expiry field
 * @param {string} pendingTokenField - Pending token hash field
 * @param {string} pendingExpiresField - Pending expiry field
 * @param {Object} [extraFilter={}] - Additional activation conditions
 * @returns {Promise<boolean>} Whether the token was activated
 */
async function activateDeliveredToken(
  user,
  tokenHash,
  expires,
  tokenField,
  expiresField,
  pendingTokenField,
  pendingExpiresField,
  extraFilter = {}
) {
  const activation = await User.updateOne(
    {
      _id: user._id,
      ...extraFilter,
      ...buildTokenVersionFilter(user.tokenVersion),
    },
    {
      $set: {
        [tokenField]: tokenHash,
        [expiresField]: expires,
      },
    }
  );

  try {
    await User.updateOne(
      { _id: user._id, [pendingTokenField]: tokenHash },
      { $unset: { [pendingTokenField]: 1, [pendingExpiresField]: 1 } }
    );
  } catch (cleanupError) {
    console.error(
      `Failed to clear pending ${pendingTokenField}:`,
      cleanupError?.message || cleanupError
    );
  }

  return activation.matchedCount === 1;
}

/**
 * Roll back a failed delivery by discarding only this request's staged
 * token. The previously delivered active token is never rewritten, so a
 * consumed reset link cannot be restored.
 *
 * Rollback is conditional on the staged token and credential generation.
 * Rollback failures are logged; the generic response is preserved.
 *
 * @param {Object} user - User document observed before token generation
 * @param {string} tokenHash - Hash of the staged token to discard
 * @param {string} pendingTokenField - Pending token hash field
 * @param {string} pendingExpiresField - Pending expiry field
 */
async function discardPendingDeliveryToken(
  user,
  tokenHash,
  pendingTokenField,
  pendingExpiresField
) {
  try {
    await User.updateOne(
      {
        _id: user._id,
        [pendingTokenField]: tokenHash,
        ...buildTokenVersionFilter(user.tokenVersion),
      },
      { $unset: { [pendingTokenField]: 1, [pendingExpiresField]: 1 } }
    );
  } catch (rollbackError) {
    console.error(
      `Failed to discard pending ${pendingTokenField}:`,
      rollbackError?.message || rollbackError
    );
  }
}

export async function resendVerification({ email, universityId, deliver }) {
  const user = await User.findOne({ email, universityId }).select(
    '+emailVerificationToken +emailVerificationExpires'
  );

  // Always return success to prevent user enumeration
  // If user doesn't exist OR already verified, we still return success but don't send email
  if (!user || user.emailVerified) {
    return {
      user: null,
      verificationToken: null,
    };
  }

  // Generate new email verification token
  const verificationToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = User.hashToken(verificationToken);
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

  const staged = await stageDeliveryToken(
    user,
    tokenHash,
    expires,
    'emailVerificationToken',
    'emailVerificationPendingToken',
    'emailVerificationPendingExpires'
  );
  if (!staged) {
    return {
      user: {
        id: user._id,
        email: user.email,
        fullName: user.fullName,
      },
      verificationToken: null,
    };
  }

  if (typeof deliver === 'function') {
    let delivery;
    try {
      delivery = await deliver({
        email: user.email,
        fullName: user.fullName,
        verificationToken,
      });
    } catch (error) {
      delivery = { success: false, error: error?.message };
    }

    if (!delivery?.success) {
      await discardPendingDeliveryToken(
        user,
        tokenHash,
        'emailVerificationPendingToken',
        'emailVerificationPendingExpires'
      );
      return {
        user: {
          id: user._id,
          email: user.email,
          fullName: user.fullName,
        },
        verificationToken: null,
        deliveryFailed: true,
      };
    }
  }

  const activated = await activateDeliveredToken(
    user,
    tokenHash,
    expires,
    'emailVerificationToken',
    'emailVerificationExpires',
    'emailVerificationPendingToken',
    'emailVerificationPendingExpires',
    { emailVerified: false }
  );

  return {
    user: {
      id: user._id,
      email: user.email,
      fullName: user.fullName,
    },
    verificationToken: activated ? verificationToken : null,
  };
}

/**
 * Generate password reset token.
 *
 * @param {Object} data
 * @param {string} data.email - User email
 * @param {string} data.universityId - University ObjectId
 * @returns {Promise<{ user: Object, resetToken: string }>}
 *
 * SECURITY:
 * - Token stored as SHA-256 hash
 * - Return raw token to caller (for email sending)
 * - Token expires in 15 minutes
 * - Returns generic success for all emails (prevents user enumeration)
 */
export async function forgotPassword({ email, universityId, deliver }) {
  const user = await User.findOne({ email, universityId }).select(
    '+passwordResetToken +passwordResetExpires'
  );

  // Always return success to prevent user enumeration
  // If user doesn't exist, we still return success but don't store token
  if (!user) {
    // Return generic success without token (email service will handle silently)
    return {
      user: null,
      resetToken: null,
    };
  }

  // Generate password reset token
  const resetToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = User.hashToken(resetToken);
  const expires = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

  const staged = await stageDeliveryToken(
    user,
    tokenHash,
    expires,
    'passwordResetToken',
    'passwordResetPendingToken',
    'passwordResetPendingExpires'
  );
  if (!staged) {
    return {
      user: {
        id: user._id,
        email: user.email,
        fullName: user.fullName,
      },
      resetToken: null,
    };
  }

  if (typeof deliver === 'function') {
    let delivery;
    try {
      delivery = await deliver({
        email: user.email,
        fullName: user.fullName,
        resetToken,
      });
    } catch (error) {
      delivery = { success: false, error: error?.message };
    }

    if (!delivery?.success) {
      await discardPendingDeliveryToken(
        user,
        tokenHash,
        'passwordResetPendingToken',
        'passwordResetPendingExpires'
      );
      return {
        user: {
          id: user._id,
          email: user.email,
          fullName: user.fullName,
        },
        resetToken: null,
        deliveryFailed: true,
      };
    }
  }

  const activated = await activateDeliveredToken(
    user,
    tokenHash,
    expires,
    'passwordResetToken',
    'passwordResetExpires',
    'passwordResetPendingToken',
    'passwordResetPendingExpires'
  );

  return {
    user: {
      id: user._id,
      email: user.email,
      fullName: user.fullName,
    },
    resetToken: activated ? resetToken : null,
  };
}

/**
 * Reset password with reset token.
 *
 * @param {Object} data
 * @param {string} data.token - Raw reset token from email link
 * @param {string} data.newPassword - New plain text password (will be hashed)
 * @returns {Promise<Object>} User object
 * @throws {AppError} 400 - If token invalid or expired
 *
 * SECURITY:
 * - Atomic token consumption and password update (prevents race conditions)
 * - Token hash comparison
 * - Token expiry enforcement
 * - Password hashed with Argon2id
 * - Revoke all refresh tokens (force re-login on all devices)
 */
export async function resetPassword({ token, newPassword }, activityContext = {}) {
  const tokenHash = User.hashToken(token);

  // Hash the new password first (outside of transaction)
  const hashedPassword = await User.hashPassword(newPassword);

  // Atomically consume the reset token and update password
  // This prevents race conditions where two resets could both succeed
  const user = await User.findOneAndUpdate(
    {
      passwordResetToken: tokenHash,
      passwordResetExpires: { $gt: new Date() }
    },
    {
      $set: {
        password: hashedPassword  // Pre-hashed password
      },
      $inc: {
        tokenVersion: 1 // Invalidate all previously issued access + refresh tokens
      },
      $unset: {
        passwordResetToken: 1,
        passwordResetExpires: 1,
        passwordResetPendingToken: 1,
        passwordResetPendingExpires: 1
      }
    },
    {
      new: true,  // Return updated document
      runValidators: false  // Skip validators since we pre-hashed
    }
  );

  if (!user) {
    throw new AppError(
      'Invalid or expired reset token',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_RESET_TOKEN'
    );
  }

  // Revoke all refresh tokens for this user (force re-login on all devices)
  await RefreshToken.revokeAllUserTokens(user._id, {
    beforeTokenVersion: normalizeStoredTokenVersion(user.tokenVersion),
  });

  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.PASSWORD_RESET_COMPLETED,
    targetType: 'User',
    targetId: user._id,
    context: activityContext,
  });

  return {
    id: user._id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    universityId: user.universityId,
  };
}

export async function changePassword(
  { userId, currentPassword, newPassword },
  activityContext = {}
) {
  const user = await User.findById(userId).select('+password');
  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  const isCurrentPasswordValid = await user.verifyPassword(currentPassword);
  if (!isCurrentPasswordValid) {
    throw new AppError(
      'Current password is incorrect',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_CURRENT_PASSWORD'
    );
  }

  if (newPassword === currentPassword) {
    throw new AppError(
      'New password must differ from the current password',
      HTTP_STATUS.BAD_REQUEST,
      'NEW_PASSWORD_SAME_AS_CURRENT'
    );
  }

  const hashedPassword = await User.hashPassword(newPassword);
  const updatedUser = await User.findOneAndUpdate(
    { _id: user._id, password: user.password },
    {
      $set: { password: hashedPassword },
      $inc: { tokenVersion: 1 },
      // Invalidate any outstanding password-reset link for this account.
      $unset: {
        passwordResetToken: 1,
        passwordResetExpires: 1,
        passwordResetPendingToken: 1,
        passwordResetPendingExpires: 1,
      },
    },
    {
      new: true,
      runValidators: false,
    }
  );

  if (!updatedUser) {
    throw new AppError(
      'Password could not be changed. Please try again.',
      HTTP_STATUS.CONFLICT,
      'PASSWORD_CHANGE_CONFLICT'
    );
  }

  await RefreshToken.revokeAllUserTokens(updatedUser._id, {
    beforeTokenVersion: normalizeStoredTokenVersion(updatedUser.tokenVersion),
  });

  await recordActivity({
    universityId: updatedUser.universityId,
    actorUserId: updatedUser._id,
    action: ACTIVITY_ACTIONS.PASSWORD_CHANGED,
    targetType: 'User',
    targetId: updatedUser._id,
    context: activityContext,
  });

  return {
    id: updatedUser._id,
    email: updatedUser.email,
    fullName: updatedUser.fullName,
    role: updatedUser.role,
    universityId: updatedUser.universityId,
  };
}

export async function requestAccountDeletion(
  { userId, reason },
  activityContext = {}
) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  if (user.accountDeletionRequest?.status === 'pending') {
    throw new AppError(
      'An account deletion request is already pending',
      HTTP_STATUS.CONFLICT,
      'ACCOUNT_DELETION_ALREADY_PENDING'
    );
  }

  user.accountDeletionRequest = {
    status: 'pending',
    reason: reason || null,
    requestedAt: new Date(),
    cancelledAt: null,
  };
  await user.save();

  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.ACCOUNT_DELETION_REQUESTED,
    targetType: 'User',
    targetId: user._id,
    context: activityContext,
  });

  return formatAccountDeletionRequest(user.accountDeletionRequest);
}

export async function getAccountDeletionRequest(userId) {
  const user = await User.findById(userId).select('accountDeletionRequest');
  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  return formatAccountDeletionRequest(user.accountDeletionRequest);
}

export async function cancelAccountDeletionRequest(userId, activityContext = {}) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  if (user.accountDeletionRequest?.status !== 'pending') {
    throw new AppError(
      'No pending account deletion request exists',
      HTTP_STATUS.BAD_REQUEST,
      'ACCOUNT_DELETION_NOT_PENDING'
    );
  }

  user.accountDeletionRequest.status = 'cancelled';
  user.accountDeletionRequest.cancelledAt = new Date();
  await user.save();

  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.ACCOUNT_DELETION_REQUEST_CANCELLED,
    targetType: 'User',
    targetId: user._id,
    context: activityContext,
  });

  return formatAccountDeletionRequest(user.accountDeletionRequest);
}

function formatAccountDeletionRequest(request) {
  if (!request) {
    return null;
  }

  return {
    status: request.status,
    reason: request.reason || null,
    requestedAt: request.requestedAt,
    cancelledAt: request.cancelledAt || null,
  };
}

function signMfaToken(user, purpose) {
  return jwt.sign(
    {
      userId: user._id.toString(),
      purpose,
      tkv: normalizeStoredTokenVersion(user.tokenVersion),
    },
    env.jwtAccessSecret,
    { expiresIn: env.mfaTokenExpiresIn }
  );
}

function assertMfaTokenVersion(user, payload) {
  if (!Number.isInteger(payload.tkv) || payload.tkv !== normalizeStoredTokenVersion(user.tokenVersion)) {
    throw new AppError('Invalid or expired MFA token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_TOKEN');
  }
}

function verifyMfaToken(token, expectedPurpose) {
  let payload;
  try {
    payload = jwt.verify(token, env.jwtAccessSecret);
  } catch {
    throw new AppError('Invalid or expired MFA token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_TOKEN');
  }

  if (!payload?.userId || payload.purpose !== expectedPurpose) {
    throw new AppError('Invalid or expired MFA token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_TOKEN');
  }

  return payload;
}

function mfaUserResponse(user) {
  return {
    id: user._id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    universityId: user.universityId,
    emailVerified: user.emailVerified,
    mfaEnabled: user.mfaEnabled,
  };
}

async function recordMfaFailure(user, reason, activityContext) {
  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.MFA_VERIFICATION_FAILED,
    targetType: 'User',
    targetId: user._id,
    reason,
    context: activityContext,
  });
}

async function verifyMfaCode(user, { code, recoveryCode }, activityContext = {}) {
  if (recoveryCode) {
    const hash = hashRecoveryCode(recoveryCode);
    const result = await User.updateOne(
      {
        _id: user._id,
        ...buildTokenVersionFilter(user.tokenVersion),
        mfaRecoveryCodes: hash,
      },
      { $pull: { mfaRecoveryCodes: hash } }
    );

    if (result.modifiedCount !== 1) {
      await recordMfaFailure(user, 'RECOVERY_CODE_INVALID', activityContext);
      throw new AppError('Invalid MFA code', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_CODE');
    }

    return 'recovery';
  }

  if (!code || !user.mfaSecret) {
    await recordMfaFailure(user, 'TOTP_MISSING', activityContext);
    throw new AppError('Invalid MFA code', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_CODE');
  }

  const timeStep = verifyTotp(decryptMfaSecret(user.mfaSecret), code);
  if (timeStep === null) {
    await recordMfaFailure(user, 'TOTP_INVALID', activityContext);
    throw new AppError('Invalid MFA code', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_CODE');
  }

  const claimed = await User.findOneAndUpdate(
    {
      _id: user._id,
      $and: [
        buildTokenVersionFilter(user.tokenVersion),
        {
          $or: [
            { mfaLastUsedTimeStep: { $lt: timeStep } },
            { mfaLastUsedTimeStep: null },
            { mfaLastUsedTimeStep: { $exists: false } },
          ],
        },
      ],
    },
    { $set: { mfaLastUsedTimeStep: timeStep } },
    { new: true }
  );

  if (!claimed) {
    await recordMfaFailure(user, 'TOTP_REPLAYED', activityContext);
    throw new AppError('MFA code has already been used', HTTP_STATUS.UNAUTHORIZED, 'MFA_CODE_REPLAYED');
  }

  user.mfaLastUsedTimeStep = timeStep;
  return 'totp';
}

export async function startMfaEnrollment({ mfaToken }, activityContext = {}) {
  const payload = verifyMfaToken(mfaToken, 'mfa_enrollment');
  const user = await User.findById(payload.userId);

  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  assertMfaTokenVersion(user, payload);

  if (user.role !== ROLES.ADMIN) {
    throw new AppError('MFA enrollment is only available for Admin accounts', HTTP_STATUS.FORBIDDEN, 'MFA_NOT_ALLOWED');
  }

  if (user.mfaEnabled) {
    throw new AppError('MFA is already enabled', HTTP_STATUS.BAD_REQUEST, 'MFA_ALREADY_ENABLED');
  }

  const secret = generateTotpSecret();
  user.mfaPendingSecret = encryptMfaSecret(secret);
  await user.save();

  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.MFA_ENROLLMENT_STARTED,
    targetType: 'User',
    targetId: user._id,
    context: activityContext,
  });

  return {
    secret,
    otpauthUrl: buildOtpauthUrl({
      secret,
      accountName: user.email,
      issuer: env.mfaIssuer,
    }),
  };
}

export async function confirmMfaEnrollment(
  { mfaToken, code, deviceInfo },
  activityContext = {}
) {
  const payload = verifyMfaToken(mfaToken, 'mfa_enrollment');
  const user = await User.findById(payload.userId).select(
    '+mfaPendingSecret +mfaRecoveryCodes +mfaLastUsedTimeStep'
  );

  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  assertMfaTokenVersion(user, payload);

  // Check the university is still active before the enrollment code is
  // verified and credentials are issued.
  await assertUniversityActiveForUser(user);

  if (!user.emailVerified) {
    throw new AppError(
      'Email not verified. Please verify your email before enrolling in MFA.',
      HTTP_STATUS.UNAUTHORIZED,
      'EMAIL_NOT_VERIFIED'
    );
  }

  if (user.role !== ROLES.ADMIN) {
    throw new AppError('MFA enrollment is only available for Admin accounts', HTTP_STATUS.FORBIDDEN, 'MFA_NOT_ALLOWED');
  }

  if (user.mfaEnabled) {
    throw new AppError('MFA is already enabled', HTTP_STATUS.BAD_REQUEST, 'MFA_ALREADY_ENABLED');
  }

  if (!user.mfaPendingSecret) {
    throw new AppError('MFA enrollment has not been started', HTTP_STATUS.BAD_REQUEST, 'MFA_ENROLLMENT_NOT_STARTED');
  }

  const secret = decryptMfaSecret(user.mfaPendingSecret);
  const timeStep = verifyTotp(secret, code);
  if (timeStep === null) {
    await recordMfaFailure(user, 'ENROLLMENT_TOTP_INVALID', activityContext);
    throw new AppError('Invalid MFA code', HTTP_STATUS.BAD_REQUEST, 'INVALID_MFA_CODE');
  }

  const recoveryCodes = generateRecoveryCodes();

  // Atomically enable MFA and bump the token version. Exactly one concurrent
  // enrollment can win this compare-and-set, so a session can never be issued
  // from a stale enrollment state after another request invalidated it.
  const updatedUser = await User.findOneAndUpdate(
    {
      _id: user._id,
      mfaEnabled: false,
      mfaPendingSecret: user.mfaPendingSecret,
      tokenVersion: normalizeStoredTokenVersion(user.tokenVersion),
    },
    {
      $set: {
        mfaEnabled: true,
        mfaSecret: user.mfaPendingSecret,
        mfaPendingSecret: null,
        mfaRecoveryCodes: recoveryCodes.map(hashRecoveryCode),
        mfaEnabledAt: new Date(),
        mfaLastUsedTimeStep: timeStep,
      },
      $inc: { tokenVersion: 1 },
    },
    { new: true }
  );

  if (!updatedUser) {
    throw new AppError(
      'MFA enrollment could not be completed. Please restart enrollment.',
      HTTP_STATUS.CONFLICT,
      'MFA_ENROLLMENT_CONFLICT'
    );
  }

  await RefreshToken.revokeAllUserTokens(updatedUser._id, {
    beforeTokenVersion: normalizeStoredTokenVersion(updatedUser.tokenVersion),
  });

  const { accessToken, refreshToken, refreshTokenDoc } = await generateTokenPair(
    updatedUser,
    deviceInfo,
    undefined,
    { mfaVerified: true }
  );

  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.MFA_ENABLED,
    targetType: 'User',
    targetId: user._id,
    context: activityContext,
  });

  return {
    user: mfaUserResponse(updatedUser),
    accessToken,
    refreshToken,
    refreshTokenExpiresAt: refreshTokenDoc.expiresAt,
    recoveryCodes,
  };
}

export async function verifyMfaLogin(
  { mfaToken, code, recoveryCode, deviceInfo },
  activityContext = {}
) {
  const payload = verifyMfaToken(mfaToken, 'mfa_login');
  const user = await User.findById(payload.userId).select(
    '+mfaSecret +mfaRecoveryCodes +mfaLastUsedTimeStep'
  );

  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  assertMfaTokenVersion(user, payload);

  // Check the university is still active before any MFA factor is
  // consumed or credentials are issued.
  await assertUniversityActiveForUser(user);

  if (!user.emailVerified) {
    throw new AppError(
      'Email not verified. Please verify your email before completing MFA.',
      HTTP_STATUS.UNAUTHORIZED,
      'EMAIL_NOT_VERIFIED'
    );
  }

  if (user.role !== ROLES.ADMIN) {
    throw new AppError('MFA is only required for Admin accounts', HTTP_STATUS.FORBIDDEN, 'MFA_NOT_ALLOWED');
  }

  if (!user.mfaEnabled || !user.mfaSecret) {
    throw new AppError('MFA is not enabled', HTTP_STATUS.BAD_REQUEST, 'MFA_NOT_ENABLED');
  }

  let method;
  let tokenPair;

  if (recoveryCode) {
    const hash = hashRecoveryCode(recoveryCode);
    const hasRecoveryCode = await User.exists({
      _id: user._id,
      mfaRecoveryCodes: hash,
    });

    if (!hasRecoveryCode) {
      await recordMfaFailure(user, 'RECOVERY_CODE_INVALID', activityContext);
      throw new AppError('Invalid MFA code', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_CODE');
    }

    // Issue the session before consuming the recovery code so a transient
    // issuance failure cannot consume the administrator's last usable factor.
    tokenPair = await generateTokenPair(user, deviceInfo, undefined, { mfaVerified: true });

    const consumed = await User.updateOne(
      {
        _id: user._id,
        ...buildTokenVersionFilter(user.tokenVersion),
        mfaRecoveryCodes: hash,
      },
      { $pull: { mfaRecoveryCodes: hash } }
    );

    if (consumed.modifiedCount !== 1) {
      await RefreshToken.revokeFamily(tokenPair.refreshTokenDoc.family, user._id);
      await recordMfaFailure(user, 'RECOVERY_CODE_INVALID', activityContext);
      throw new AppError('Invalid MFA code', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_CODE');
    }

    method = 'recovery';
  } else {
    method = await verifyMfaCode(user, { code }, activityContext);
    tokenPair = await generateTokenPair(user, deviceInfo, undefined, { mfaVerified: true });
  }

  const { accessToken, refreshToken, refreshTokenDoc } = tokenPair;

  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.MFA_VERIFICATION_SUCCEEDED,
    targetType: 'User',
    targetId: user._id,
    context: activityContext,
  });

  if (method === 'recovery') {
    await recordActivity({
      universityId: user.universityId,
      actorUserId: user._id,
      action: ACTIVITY_ACTIONS.MFA_RECOVERY_CODE_USED,
      targetType: 'User',
      targetId: user._id,
      context: activityContext,
    });
  }

  return {
    user: mfaUserResponse(user),
    accessToken,
    refreshToken,
    refreshTokenExpiresAt: refreshTokenDoc.expiresAt,
  };
}

export async function getMfaStatus(userId) {
  const user = await User.findById(userId).select('mfaEnabled +mfaRecoveryCodes');
  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  return {
    enabled: user.mfaEnabled,
    recoveryCodesRemaining: user.mfaRecoveryCodes?.length || 0,
  };
}

export async function disableMfa(
  { userId, mfaToken, password, code, recoveryCode },
  activityContext = {}
) {
  let user;
  let requireCredentialGeneration = false;
  const selectFields =
    '+password +mfaSecret +mfaRecoveryCodes +mfaLastUsedTimeStep +mfaEnabledAt';

  if (userId) {
    user = await User.findById(userId).select(selectFields);
    if (!user) {
      throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
    }
  } else if (mfaToken) {
    const payload = verifyMfaToken(mfaToken, 'mfa_login');
    user = await User.findById(payload.userId).select(selectFields);
    if (!user) {
      throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
    }

    assertMfaTokenVersion(user, payload);
    await assertUniversityActiveForUser(user);

    if (!user.emailVerified) {
      throw new AppError(
        'Email not verified. Please verify your email before completing MFA.',
        HTTP_STATUS.UNAUTHORIZED,
        'EMAIL_NOT_VERIFIED'
      );
    }
    if (user.role !== ROLES.ADMIN) {
      throw new AppError(
        'MFA is only required for Admin accounts',
        HTTP_STATUS.FORBIDDEN,
        'MFA_NOT_ALLOWED'
      );
    }
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new AppError('MFA is not enabled', HTTP_STATUS.BAD_REQUEST, 'MFA_NOT_ENABLED');
    }

    // A login-issued MFA token belongs to a credential generation. Disabling
    // must not consume a factor or act on credentials after a reset/password
    // change or another MFA disable.
    requireCredentialGeneration = true;
  } else {
    throw new AppError(
      'Access token is required',
      HTTP_STATUS.UNAUTHORIZED,
      'MISSING_ACCESS_TOKEN'
    );
  }

  const isPasswordValid = await user.verifyPassword(password);
  if (!isPasswordValid) {
    throw new AppError('Current password is incorrect', HTTP_STATUS.BAD_REQUEST, 'INVALID_CURRENT_PASSWORD');
  }

  if (!user.mfaEnabled) {
    await RefreshToken.revokeAllUserTokens(user._id);
    return {
      message: 'MFA disabled successfully. Enroll again before the next Admin login.',
    };
  }

  const credentialGenerationFilter = requireCredentialGeneration
    ? buildTokenVersionFilter(user.tokenVersion)
    : {};

  let revokeBeforeVersion;

  if (recoveryCode) {
    const hash = hashRecoveryCode(recoveryCode);
    const updated = await User.findOneAndUpdate(
      {
        _id: user._id,
        ...credentialGenerationFilter,
        ...buildTokenVersionFilter(user.tokenVersion),
        mfaEnabled: true,
        mfaEnabledAt: user.mfaEnabledAt,
        mfaRecoveryCodes: hash,
      },
      {
        $set: {
          mfaEnabled: false,
          mfaSecret: null,
          mfaPendingSecret: null,
          mfaRecoveryCodes: [],
          mfaEnabledAt: null,
          mfaLastUsedTimeStep: -1,
        },
        $inc: { tokenVersion: 1 },
      },
      { new: true }
    );

    if (!updated) {
      await recordActivity({
        universityId: user.universityId,
        actorUserId: user._id,
        action: ACTIVITY_ACTIONS.MFA_VERIFICATION_FAILED,
        targetType: 'User',
        targetId: user._id,
        context: activityContext,
        reason: 'RECOVERY_CODE_INVALID',
      });
      throw new AppError('Invalid MFA code or recovery code', HTTP_STATUS.UNAUTHORIZED, 'INVALID_MFA_CODE');
    }
    revokeBeforeVersion = normalizeStoredTokenVersion(updated.tokenVersion);
  } else {
    await verifyMfaCode(user, { code }, activityContext);
    const disableResult = await User.updateOne(
      {
        _id: user._id,
        ...credentialGenerationFilter,
        mfaEnabled: true,
        mfaEnabledAt: user.mfaEnabledAt,
      },
      {
        $set: {
          mfaEnabled: false,
          mfaSecret: null,
          mfaPendingSecret: null,
          mfaRecoveryCodes: [],
          mfaEnabledAt: null,
          mfaLastUsedTimeStep: -1,
        },
        $inc: { tokenVersion: 1 },
      }
    );

    if (disableResult.matchedCount === 0) {
      throw new AppError('MFA is not enabled', HTTP_STATUS.BAD_REQUEST, 'MFA_NOT_ENABLED');
    }
    revokeBeforeVersion = normalizeStoredTokenVersion(user.tokenVersion) + 1;
  }

  await RefreshToken.revokeAllUserTokens(user._id, {
    beforeTokenVersion: revokeBeforeVersion,
  });

  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.MFA_DISABLED,
    targetType: 'User',
    targetId: user._id,
    context: activityContext,
  });

  return {
    message: 'MFA disabled successfully. Enroll again before the next Admin login.',
  };
}

export async function regenerateMfaRecoveryCodes(
  { userId, password, code },
  activityContext = {}
) {
  const user = await User.findById(userId).select(
    '+password +mfaSecret +mfaRecoveryCodes +mfaLastUsedTimeStep'
  );

  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  if (!user.mfaEnabled) {
    throw new AppError('MFA is not enabled', HTTP_STATUS.BAD_REQUEST, 'MFA_NOT_ENABLED');
  }

  const isPasswordValid = await user.verifyPassword(password);
  if (!isPasswordValid) {
    throw new AppError('Current password is incorrect', HTTP_STATUS.BAD_REQUEST, 'INVALID_CURRENT_PASSWORD');
  }

  await verifyMfaCode(user, { code }, activityContext);

  const recoveryCodes = generateRecoveryCodes();

  // Regenerate only if the observed MFA enrollment is still the current
  // one; a newer enrollment must not be overwritten.
  const updated = await User.findOneAndUpdate(
    {
      _id: user._id,
      mfaEnabled: true,
      mfaSecret: user.mfaSecret,
    },
    {
      $set: { mfaRecoveryCodes: recoveryCodes.map(hashRecoveryCode) },
    }
  );

  if (!updated) {
    throw new AppError(
      'MFA enrollment changed. Please retry recovery code regeneration.',
      HTTP_STATUS.CONFLICT,
      'MFA_ENROLLMENT_CONFLICT'
    );
  }

  await recordActivity({
    universityId: user.universityId,
    actorUserId: user._id,
    action: ACTIVITY_ACTIONS.MFA_RECOVERY_CODES_REGENERATED,
    targetType: 'User',
    targetId: user._id,
    context: activityContext,
  });

  return { recoveryCodes };
}

/**
 * Generate JWT access + refresh token pair.
 *
 * @param {Object} user - User document from database
 * @param {string} [deviceInfo] - Optional device identifier
 * @param {string} [family] - Optional family ID (for rotation, reuse existing family)
 * @returns {Promise<{ accessToken: string, refreshToken: string, refreshTokenDoc: Object }>}
 *
 * SECURITY:
 * - Access token: Short-lived (15m), stateless, carries { userId, role, universityId }
 * - Refresh token: Long-lived (7d), stateful (DB entry), supports rotation
 * - Refresh token stored with SHA-256 hash in database
 * - Family ID tracked for reuse detection
 */
async function generateTokenPair(user, deviceInfo, family, { mfaVerified = false } = {}) {
  const userId = user._id.toString();
  const universityId = user.universityId.toString();
  const role = user.role;
  const tokenVersion = normalizeStoredTokenVersion(user.tokenVersion);
  const familyId = family || crypto.randomUUID();
  const requiresMfa = role === ROLES.ADMIN;

  if (requiresMfa && !user.mfaEnabled) {
    throw new AppError(
      'MFA enrollment is required for Admin accounts.',
      HTTP_STATUS.UNAUTHORIZED,
      'MFA_ENROLLMENT_REQUIRED'
    );
  }

  if (requiresMfa && !mfaVerified) {
    throw new AppError(
      'MFA verification is required for Admin accounts.',
      HTTP_STATUS.UNAUTHORIZED,
      'MFA_REQUIRED'
    );
  }

  const mfaClaim = requiresMfa;

  // Ensure the authoritative family document exists and is not revoked.
  const familyDoc = await RefreshTokenFamily.ensureFamily(familyId, user._id);
  if (!familyDoc || familyDoc.revokedAt) {
    throw new AppError(
      'Token reuse detected. All tokens in this family have been revoked.',
      HTTP_STATUS.UNAUTHORIZED,
      'TOKEN_REUSE_DETECTED'
    );
  }

  // Generate access token (short-lived, stateless; familyId enables revocation checks)
  const accessToken = jwt.sign(
    { userId, role, universityId, tkv: tokenVersion, familyId, mfaVerified: mfaClaim },
    env.jwtAccessSecret,
    { expiresIn: env.jwtAccessExpiresIn } // 15m
  );

  // Generate refresh token (long-lived, stateful)
  const tokenId = crypto.randomUUID(); // jti claim
  const refreshToken = jwt.sign(
    { jti: tokenId, userId, universityId, tkv: tokenVersion, mfaVerified: mfaClaim },
    env.jwtRefreshSecret,
    { expiresIn: env.jwtRefreshExpiresIn } // 7d
  );

  // Store refresh token in database with SHA-256 hash
  const tokenHash = RefreshToken.hashToken(refreshToken);
  const refreshPayload = jwt.decode(refreshToken);
  if (!refreshPayload?.exp) {
    throw new Error('Refresh token is missing an expiry claim');
  }

  const refreshTokenDoc = await RefreshToken.create({
    tokenId,
    tokenHash,
    userId,
    family: familyId, // Reuse family or create new
    tokenVersion,
    mfaVerified: mfaClaim,
    expiresAt: new Date(refreshPayload.exp * 1000),
    deviceInfo: deviceInfo || 'unknown',
  });

  return { accessToken, refreshToken, refreshTokenDoc };
}

/**
 * Verify and decode access token (for middleware).
 *
 * @param {string} token - JWT access token
 * @returns {Promise<{ userId: string, role: string, universityId: string }>}
 * @throws {AppError} 401 - If token invalid or expired
 *
 * SECURITY:
 * - Verifies JWT signature with access secret
 * - Returns decoded payload for middleware to attach to req.user
 */
export async function verifyAccessToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, env.jwtAccessSecret);
  } catch (err) {
    throw new AppError('Invalid or expired access token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_ACCESS_TOKEN');
  }

  if (payload.purpose) {
    throw new AppError('Invalid or expired access token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_ACCESS_TOKEN');
  }

  const { userId, role, universityId, familyId } = payload;
  if (!userId || !role || !universityId) {
    throw new AppError('Invalid or expired access token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_ACCESS_TOKEN');
  }

  if (familyId !== undefined && (typeof familyId !== 'string' || !familyId.trim())) {
    throw new AppError('Invalid or expired access token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_ACCESS_TOKEN');
  }

  const claimVersion = parseTokenVersionClaim(payload.tkv);
  if (claimVersion === null) {
    throw new AppError('Invalid or expired access token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_ACCESS_TOKEN');
  }

  const user = await User.findById(userId).select(
    'tokenVersion emailVerified role universityId mfaEnabled'
  );
  if (!user) {
    throw new AppError('Invalid or expired access token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_ACCESS_TOKEN');
  }

  if (normalizeStoredTokenVersion(user.tokenVersion) !== claimVersion) {
    throw new AppError(
      'Access token has been revoked. Please log in again.',
      HTTP_STATUS.UNAUTHORIZED,
      'TOKEN_REVOKED'
    );
  }

  if (
    user.universityId.toString() !== String(universityId) ||
    user.role !== role
  ) {
    throw new AppError(
      'Access token has been revoked. Please log in again.',
      HTTP_STATUS.UNAUTHORIZED,
      'TOKEN_REVOKED'
    );
  }

  if (!user.emailVerified) {
    throw new AppError(
      'Email not verified. Please verify your email before accessing protected resources.',
      HTTP_STATUS.UNAUTHORIZED,
      'EMAIL_NOT_VERIFIED'
    );
  }

  if (user.role === ROLES.ADMIN) {
    if (!user.mfaEnabled) {
      throw new AppError(
        'MFA enrollment is required for Admin accounts.',
        HTTP_STATUS.UNAUTHORIZED,
        'MFA_ENROLLMENT_REQUIRED'
      );
    }

    if (payload.mfaVerified !== true) {
      throw new AppError(
        'MFA verification is required for Admin accounts.',
        HTTP_STATUS.UNAUTHORIZED,
        'MFA_REQUIRED'
      );
    }
  }

  if (familyId) {
    const familyActive = await RefreshTokenFamily.isActive(familyId);
    if (!familyActive) {
      throw new AppError(
        'Access token has been revoked. Please log in again.',
        HTTP_STATUS.UNAUTHORIZED,
        'TOKEN_REVOKED'
      );
    }
  }

  return { userId, role, universityId };
}

/**
 * Get current authenticated user profile.
 *
 * @param {string} userId - User ObjectId from verified access token
 * @returns {Promise<Object>} User profile
 * @throws {AppError} 404 - If user not found
 *
 * SECURITY:
 * - Only returns data for the authenticated user (from token)
 * - Uses getAuthProfile() method which includes all profile fields
 */
export async function getCurrentUser(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  return user.getAuthProfile();
}

/**
 * Update current authenticated user profile.
 *
 * @param {string} userId - User ObjectId from verified access token
 * @param {Object} updates - Profile updates
 * @param {string} [updates.fullName] - New full name
 * @param {boolean} [updates.profileVisibility] - New visibility setting
 * @returns {Promise<Object>} Updated user profile
 * @throws {AppError} 404 - If user not found
 *
 * SECURITY:
 * - Only allows updating own profile (userId from token)
 * - Only allows updating fullName and profileVisibility
 * - Cannot change email, password, role, or universityId through this endpoint
 */
export async function updateProfile(userId, updates) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  // Apply allowed updates
  if (updates.fullName !== undefined) {
    user.fullName = updates.fullName;
  }
  if (updates.profileVisibility !== undefined) {
    user.profileVisibility = updates.profileVisibility;
  }

  await user.save();

  return user.getAuthProfile();
}

/**
 * Get public profile for a user by ID.
 *
 * @param {string} targetUserId - User ObjectId to retrieve
 * @param {string} requestingUniversityId - University ID of requesting user
 * @returns {Promise<Object>} User public profile
 * @throws {AppError} 404 - If user not found or profile is private
 *
 * SECURITY:
 * - Only returns profiles from the same university (multi-tenancy)
 * - Respects profileVisibility setting
 * - Uses getPublicProfile() method which excludes sensitive fields
 */
export async function getPublicProfile(targetUserId, requestingUniversityId) {
  const user = await User.findById(targetUserId);
  
  if (!user) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  // Enforce university isolation - users can only view profiles from their own university
  if (user.universityId.toString() !== requestingUniversityId) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  // Enforce profile visibility - private profiles cannot be accessed
  if (!user.profileVisibility) {
    throw new AppError('User not found', HTTP_STATUS.NOT_FOUND, 'USER_NOT_FOUND');
  }

  return user.getPublicProfile();
}

/**
 * Assert the user's university still exists and is active.
 *
 * Used on credential-issuing paths (e.g. verifyMfaLogin) before any MFA
 * factor is consumed.
 *
 * @param {Object} user - User document (needs universityId)
 * @throws {AppError} 400 UNIVERSITY_NOT_FOUND
 */
async function assertUniversityActive(universityId) {
  const university = await University.findById(universityId);
  if (!university || !university.isActive) {
    throw new AppError('University not found', HTTP_STATUS.BAD_REQUEST, 'UNIVERSITY_NOT_FOUND');
  }
}

async function assertUniversityActiveForUser(user) {
  await assertUniversityActive(user.universityId);
}

/**
 * Normalize a stored tokenVersion (missing values on legacy records = 0).
 *
 * @param {*} value
 * @returns {number}
 */
function normalizeStoredTokenVersion(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * Parse tokenVersion claim from a JWT payload.
 * Missing claim is treated as 0 for legacy tokens; invalid claims are rejected.
 *
 * @param {*} value
 * @returns {number|null} Normalized version or null if invalid
 */
function parseTokenVersionClaim(value) {
  if (value === undefined || value === null) {
    return 0;
  }
  if (!Number.isInteger(value) || value < 0) {
    return null;
  }
  return value;
}
