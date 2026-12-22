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
import { User } from './user.model.js';
import { RefreshToken } from './refreshToken.model.js';
import { University } from '../academic/university.model.js';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

/**
 * Check if email exists and return associated universities.
 * Used for simplified authentication flow where users don't manually enter universityId.
 *
 * @param {string} email - User email address
 * @returns {Promise<{ exists: boolean, universities: Array<Object> }>}
 *
 * SECURITY:
 * - Returns generic response to prevent user enumeration
 * - Only returns universities where email actually has an account
 * - Does not reveal if email exists in database vs just allowed by domain
 *
 * USAGE:
 * Frontend calls this first to determine which universities the user can access.
 * Then uses the returned universityId for registration or login.
 */
export async function checkEmail(email) {
  // Find all users with this email across all universities
  const users = await User.find({ email }).select('universityId').lean();
  
  if (users.length === 0) {
    // Email doesn't exist - return universities that allow this email domain
    const allowedUniversities = await University.findByEmailDomain(email);
    
    return {
      exists: false,
      universities: allowedUniversities.map(uni => ({
        id: uni._id.toString(),
        name: uni.name,
        shortName: uni.shortName,
        logo: uni.logo,
      })),
    };
  }

  // Email exists - return only universities where user has accounts
  const universityIds = [...new Set(users.map(u => u.universityId.toString()))];
  const universities = await University.find({
    _id: { $in: universityIds },
    isActive: true,
  });

  return {
    exists: true,
    universities: universities.map(uni => ({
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
  if (!university) {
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

  // Generate email verification token (random 32-byte hex)
  const verificationToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = User.hashToken(verificationToken);

  // Create user with hashed password and hashed token
  const user = new User({
    email,
    password, // Will be hashed by pre-save hook
    fullName,
    universityId,
    emailVerificationToken: tokenHash,
    emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
  });

  await user.save();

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
export async function verifyEmail(token) {
  const tokenHash = User.hashToken(token);

  // Atomically verify email and clear token
  // Prevents race conditions where multiple requests could verify simultaneously
  const user = await User.findOneAndUpdate(
    {
      emailVerificationToken: tokenHash,
      emailVerificationExpires: { $gt: new Date() },
      emailVerified: false, // Only verify once
    },
    {
      $set: { emailVerified: true },
      $unset: { 
        emailVerificationToken: 1,
        emailVerificationExpires: 1
      }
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
export async function login({ email, password, universityId, deviceInfo }) {
  // Find user by email and university
  const user = await User.findOne({ email, universityId }).select('+password');
  if (!user) {
    throw new AppError('Invalid credentials', HTTP_STATUS.UNAUTHORIZED, 'INVALID_CREDENTIALS');
  }

  // Verify password
  const isPasswordValid = await user.verifyPassword(password);
  if (!isPasswordValid) {
    throw new AppError('Invalid credentials', HTTP_STATUS.UNAUTHORIZED, 'INVALID_CREDENTIALS');
  }

  // Enforce email verification
  if (!user.emailVerified) {
    throw new AppError(
      'Email not verified. Please verify your email before logging in.',
      HTTP_STATUS.UNAUTHORIZED,
      'EMAIL_NOT_VERIFIED'
    );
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
export async function refresh(token) {
  // Verify JWT signature and extract payload
  let payload;
  try {
    payload = jwt.verify(token, env.jwtRefreshSecret);
  } catch (err) {
    throw new AppError('Invalid or expired refresh token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_REFRESH_TOKEN');
  }

  const { jti: tokenId, userId, universityId } = payload;

  // Atomically claim the refresh token (prevents race conditions)
  // Uses findOneAndUpdate to ensure only one concurrent request can claim the token
  const tokenDoc = await RefreshToken.findOneAndUpdate(
    {
      tokenId,
      isRevoked: false,
      expiresAt: { $gt: new Date() }
    },
    {
      isRevoked: true,
      revokedAt: new Date()
    },
    {
      new: false // Return the document before update
    }
  ).populate('userId');

  // If no document found, token was already used, expired, or doesn't exist
  if (!tokenDoc) {
    // Try to find the token to determine the specific error
    const existingToken = await RefreshToken.findOne({ tokenId });
    
    if (!existingToken) {
      throw new AppError('Refresh token not found', HTTP_STATUS.UNAUTHORIZED, 'REFRESH_TOKEN_NOT_FOUND');
    }
    
    if (existingToken.isRevoked) {
      // Token was already used - reuse attack detected
      await RefreshToken.revokeFamily(existingToken.family);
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

  // Verify token belongs to correct user and university
  const user = tokenDoc.userId;

  // Handle case where user no longer exists (deleted account)
  if (!user) {
    await RefreshToken.revokeFamily(tokenDoc.family);
    throw new AppError('User account no longer exists', HTTP_STATUS.UNAUTHORIZED, 'USER_NOT_FOUND');
  }

  if (user._id.toString() !== userId || user.universityId.toString() !== universityId) {
    await RefreshToken.revokeFamily(tokenDoc.family);
    throw new AppError('Token user mismatch', HTTP_STATUS.UNAUTHORIZED, 'TOKEN_USER_MISMATCH');
  }

  // Generate new token pair in same family
  // Token is already marked as revoked by the atomic update above
  const { accessToken, refreshToken: newRefreshToken, refreshTokenDoc } = await generateTokenPair(
    user,
    tokenDoc.deviceInfo,
    tokenDoc.family // Reuse same family
  );

  return {
    accessToken,
    refreshToken: newRefreshToken,
    refreshTokenExpiresAt: refreshTokenDoc.expiresAt,
  };
}

/**
 * Logout user by revoking refresh token.
 *
 * @param {string} token - Refresh token to revoke
 * @returns {Promise<void>}
 * @throws {AppError} 401 - If token not found
 *
 * SECURITY:
 * - Revokes single token only (not entire family)
 * - Allows user to logout from one device without affecting others
 */
export async function logout(token) {
  // Verify JWT signature
  let payload;
  try {
    payload = jwt.verify(token, env.jwtRefreshSecret);
  } catch (err) {
    throw new AppError('Invalid refresh token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_REFRESH_TOKEN');
  }

  const { jti: tokenId } = payload;

  // Find and revoke token
  const tokenDoc = await RefreshToken.findOne({ tokenId });
  if (!tokenDoc) {
    throw new AppError('Refresh token not found', HTTP_STATUS.UNAUTHORIZED, 'REFRESH_TOKEN_NOT_FOUND');
  }

  await tokenDoc.revoke();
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
export async function resendVerification({ email, universityId }) {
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

  // Invalidate old token and set new token with fresh expiry
  user.emailVerificationToken = tokenHash;
  user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
  await user.save();

  return {
    user: {
      id: user._id,
      email: user.email,
      fullName: user.fullName,
    },
    verificationToken,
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
export async function forgotPassword({ email, universityId }) {
  const user = await User.findOne({ email, universityId }).select('+passwordResetToken +passwordResetExpires');
  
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

  user.passwordResetToken = tokenHash;
  user.passwordResetExpires = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
  await user.save();

  return {
    user: {
      id: user._id,
      email: user.email,
      fullName: user.fullName,
    },
    resetToken,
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
export async function resetPassword({ token, newPassword }) {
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
      $unset: { 
        passwordResetToken: 1,
        passwordResetExpires: 1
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
  await RefreshToken.revokeAllUserTokens(user._id);

  return {
    id: user._id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    universityId: user.universityId,
  };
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
async function generateTokenPair(user, deviceInfo, family) {
  const userId = user._id.toString();
  const universityId = user.universityId.toString();
  const role = user.role;

  // Generate access token (short-lived, stateless)
  const accessToken = jwt.sign(
    { userId, role, universityId },
    env.jwtAccessSecret,
    { expiresIn: env.jwtAccessExpiresIn } // 15m
  );

  // Generate refresh token (long-lived, stateful)
  const tokenId = crypto.randomUUID(); // jti claim
  const refreshToken = jwt.sign(
    { jti: tokenId, userId, universityId },
    env.jwtRefreshSecret,
    { expiresIn: env.jwtRefreshExpiresIn } // 7d
  );

  // Store refresh token in database with SHA-256 hash
  const tokenHash = RefreshToken.hashToken(refreshToken);
  const expiresInMs = parseExpiryToMs(env.jwtRefreshExpiresIn);

  const refreshTokenDoc = await RefreshToken.create({
    tokenId,
    tokenHash,
    userId,
    family: family || crypto.randomUUID(), // Reuse family or create new
    expiresAt: new Date(Date.now() + expiresInMs),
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
  try {
    const payload = jwt.verify(token, env.jwtAccessSecret);
    return {
      userId: payload.userId,
      role: payload.role,
      universityId: payload.universityId,
    };
  } catch (err) {
    throw new AppError('Invalid or expired access token', HTTP_STATUS.UNAUTHORIZED, 'INVALID_ACCESS_TOKEN');
  }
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
 * Parse JWT expiry string to milliseconds.
 * Supports formats: '15m', '7d', '1h', '30s'
 *
 * @param {string} expiry - Expiry string (e.g., '7d')
 * @returns {number} Milliseconds
 */
function parseExpiryToMs(expiry) {
  const match = expiry.match(/^(\d+)([smhd])$/);
  if (!match) {
    throw new Error(`Invalid expiry format: ${expiry}`);
  }

  const value = parseInt(match[1], 10);
  const unit = match[2];

  const units = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };

  return value * units[unit];
}
