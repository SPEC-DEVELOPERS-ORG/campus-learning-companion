/**
 * AUTH CONTROLLER
 * HTTP request handlers for authentication endpoints.
 *
 * Controllers handle HTTP concerns only:
 * - Extract data from req.validated (populated by validate middleware)
 * - Call service functions (business logic)
 * - Format responses with sendSuccess()
 * - Let error handler middleware catch service errors
 *
 * Note: All async controller functions are wrapped to pass errors to next()
 * Note: req.validated is populated by the validate middleware
 */

import * as authService from './auth.service.js';
import * as emailService from '../../shared/services/email.service.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { AppError } from '../../shared/errors/AppError.js';

/**
 * Async handler wrapper to catch errors and pass to Express error handler.
 */
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * POST /auth/check-email
 * Check if email exists and return associated universities.
 * Used for simplified authentication flow.
 */
export const checkEmail = asyncHandler(async (req, res) => {
  const { email } = req.validated.body;

  const result = await authService.checkEmail(email);

  return sendSuccess(res, result);
});

/**
 * POST /auth/register
 * Register a new user account.
 */
export const register = asyncHandler(async (req, res) => {
  const { email, password, fullName, universityId } = req.validated.body;

  const result = await authService.register({
    email,
    password,
    fullName,
    universityId,
  });

  // Send verification email (async, don't block response)
  const emailResult = await emailService.sendVerificationEmail({
    email: result.user.email,
    fullName: result.user.fullName,
    verificationToken: result.verificationToken,
  });

  // If email fails, we still return success but log the error
  // User can retry verification email later
  if (!emailResult.success) {
    console.error(`[Auth] Failed to send verification email to ${email}`);
  }

  return sendSuccess(
    res,
    {
      user: result.user,
      message: 'Registration successful. Please check your email to verify your account.',
    },
    HTTP_STATUS.CREATED
  );
});

/**
 * POST /auth/verify-email
 * Verify user email with token from email link.
 */
export const verifyEmail = asyncHandler(async (req, res) => {
  const { token } = req.validated.body;

  const user = await authService.verifyEmail(token);

  return sendSuccess(res, {
    user,
    message: 'Email verified successfully. You can now log in.',
  });
});

/**
 * POST /auth/login
 * Authenticate user and issue tokens.
 */
export const login = asyncHandler(async (req, res) => {
  const { email, password, universityId, deviceInfo } = req.validated.body;

  const result = await authService.login({
    email,
    password,
    universityId,
    deviceInfo,
  });

  return sendSuccess(res, result);
});

/**
 * POST /auth/refresh
 * Rotate refresh token and issue new access token.
 */
export const refresh = asyncHandler(async (req, res) => {
  const { refreshToken } = req.validated.body;

  const result = await authService.refresh(refreshToken);

  return sendSuccess(res, result);
});

/**
 * POST /auth/logout
 * Revoke refresh token (logout from current device).
 */
export const logout = asyncHandler(async (req, res) => {
  const { refreshToken } = req.validated.body;

  await authService.logout(refreshToken);

  return sendSuccess(res, {
    message: 'Logged out successfully',
  });
});

/**
 * POST /auth/resend-verification
 * Resend email verification token.
 */
export const resendVerificationEmail = asyncHandler(async (req, res) => {
  const { email, universityId } = req.validated.body;

  const result = await authService.resendVerification({ email, universityId });

  // Send verification email only if user exists and is unverified
  if (result.user && result.verificationToken) {
    const emailResult = await emailService.resendVerificationEmail({
      email: result.user.email,
      fullName: result.user.fullName,
      verificationToken: result.verificationToken,
    });

    // Log email failure but still return generic success
    if (!emailResult.success) {
      console.error(`[Auth] Failed to resend verification email to ${email}`);
    }
  }

  // Always return generic success (prevents user enumeration)
  return sendSuccess(res, {
    message: 'If an unverified account with that email exists, a verification email has been sent.',
  });
});

/**
 * POST /auth/forgot-password
 * Request password reset token.
 */
export const forgotPassword = asyncHandler(async (req, res) => {
  const { email, universityId } = req.validated.body;

  const result = await authService.forgotPassword({ email, universityId });

  // Send reset email only if user exists
  if (result.user && result.resetToken) {
    const emailResult = await emailService.sendPasswordResetEmail({
      email: result.user.email,
      fullName: result.user.fullName,
      resetToken: result.resetToken,
    });

    // Log email failure but still return generic success
    if (!emailResult.success) {
      console.error(`[Auth] Failed to send password reset email to ${email}`);
    }
  }

  // Always return generic success (prevents user enumeration)
  return sendSuccess(res, {
    message: 'If an account with that email exists, password reset instructions have been sent.',
  });
});

/**
 * POST /auth/reset-password
 * Reset password with token from email link.
 */
export const resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.validated.body;

  const user = await authService.resetPassword({ token, newPassword });

  // Send password changed notification (async, don't block response)
  const emailResult = await emailService.sendPasswordChangedNotification({
    email: user.email,
    fullName: user.fullName,
  });

  // Log email failure but still return success
  if (!emailResult.success) {
    console.error(`[Auth] Failed to send password changed notification to ${user.email}`);
  }

  return sendSuccess(res, {
    user,
    message: 'Password reset successful. Please log in with your new password.',
  });
});

/**
 * GET /auth/me
 * Get current authenticated user profile.
 * Requires: authMiddleware (req.user set)
 */
export const getCurrentUser = asyncHandler(async (req, res) => {
  const { userId } = req.user; // Set by authMiddleware

  const user = await authService.getCurrentUser(userId);

  return sendSuccess(res, { user });
});

/**
 * GET /users/:id/profile
 * Get public profile for a user.
 * Requires: authMiddleware (req.user set)
 */
export const getPublicProfile = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  const { universityId } = req.user; // Set by authMiddleware

  const profile = await authService.getPublicProfile(id, universityId);

  return sendSuccess(res, { profile });
});

/**
 * PATCH /auth/profile
 * Update current authenticated user profile.
 * Requires: authMiddleware (req.user set)
 */
export const updateProfile = asyncHandler(async (req, res) => {
  const { userId } = req.user; // Set by authMiddleware
  const updates = req.validated.body;

  const user = await authService.updateProfile(userId, updates);

  return sendSuccess(res, { user });
});

export const authController = {
  checkEmail,
  register,
  verifyEmail,
  resendVerificationEmail,
  login,
  refresh,
  logout,
  forgotPassword,
  resetPassword,
  getCurrentUser,
  getPublicProfile,
  updateProfile,
};
